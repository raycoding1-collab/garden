"""Objective checks of the soundtrack: per-shot loudness of the mix and stems, stereo
balance, clicks, true peak, and a spectrogram with the cuts marked.
    python3 scripts/film/audio_report.py track.json mix.wav [stems_dir] out.png"""
import json, sys
import numpy as np
import soundfile as sf
import pyloudnorm as pyln
from scipy import signal
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

track, mixp = sys.argv[1], sys.argv[2]
stems = sys.argv[3] if len(sys.argv) > 4 else None
outp = sys.argv[-1]
D = json.load(open(track))
shots = D['timeline']['shots']
x, sr = sf.read(mixp, always_2d=True)
meter = pyln.Meter(sr)
print(f"mix: {x.shape[0] / sr:.2f} s, {sr} Hz, integrated {meter.integrated_loudness(x):.2f} LUFS")
up = signal.resample_poly(x, 4, 1, axis=0)
print(f"true peak {20 * np.log10(np.abs(up).max()):.2f} dBTP, sample peak {20 * np.log10(np.abs(x).max()):.2f} dBFS")
S = {}
if stems:
    for k in ['falls', 'amb', 'music']:
        S[k], _ = sf.read(f'{stems}/stem_{k}.wav', always_2d=True)


def lufs(seg):
    try:
        v = meter.integrated_loudness(seg)
    except Exception:
        return float('nan')
    return v if np.isfinite(v) else -99


print(f"{'shot':20s} {'mix':>6s} {'L-R dB':>7s} " + ' '.join(f'{k:>6s}' for k in S))
for s in shots:
    a, b = int(s['start'] * sr), int((s['start'] + s['dur']) * sr)
    seg = x[a:b]
    bal = 10 * np.log10((seg[:, 0] ** 2).mean() / (seg[:, 1] ** 2).mean())
    row = f"{s['name']:20s} {lufs(seg):6.1f} {bal:7.2f} " + ' '.join(f"{lufs(S[k][a:b]):6.1f}" for k in S)
    print(row)
# clicks: sample-to-sample jumps far above the local high-frequency level
hp = signal.sosfilt(signal.butter(4, 10000 / (sr / 2), 'highpass', output='sos'), x[:, 0] + x[:, 1])
env = np.sqrt(signal.sosfilt(signal.butter(2, 20 / (sr / 2), output='sos'), hp ** 2).clip(1e-12))
ratio = np.abs(hp) / (env + 1e-6)
cand = np.where((ratio > 14) & (np.abs(hp) > 10 ** (-50 / 20)))[0]
print('click candidates:', len(cand), (cand[:10] / sr).round(3).tolist())
# figure
fig, ax = plt.subplots(3, 1, figsize=(18, 10), sharex=True, gridspec_kw={'height_ratios': [3, 1.3, 1.3]})
f, tt, Z = signal.spectrogram(x.mean(axis=1), sr, nperseg=4096, noverlap=2048)
ax[0].pcolormesh(tt, f, 10 * np.log10(Z + 1e-14), shading='auto', vmin=-130, vmax=-40, cmap='magma')
ax[0].set_yscale('symlog', linthresh=200); ax[0].set_ylim(30, 20000); ax[0].set_ylabel('Hz')
win = int(sr * 0.4)
tl = np.arange(0, x.shape[0] - win, win // 2)
for name, sig in [('mix', x)] + list(S.items()):
    st = [lufs(sig[i:i + win]) if np.abs(sig[i:i + win]).max() > 1e-5 else -70 for i in tl]
    ax[1].plot(tl / sr, st, label=name, lw=1)
ax[1].set_ylim(-60, -5); ax[1].legend(loc='lower left', ncol=4); ax[1].set_ylabel('LUFS 0.4 s')
l = np.sqrt(signal.sosfilt(signal.butter(2, 3 / (sr / 2), output='sos'), x[:, 0] ** 2).clip(1e-12))
r = np.sqrt(signal.sosfilt(signal.butter(2, 3 / (sr / 2), output='sos'), x[:, 1] ** 2).clip(1e-12))
ax[2].plot(np.arange(len(l))[::480] / sr, (20 * np.log10(l / r))[::480], lw=0.8)
ax[2].set_ylabel('L/R dB'); ax[2].set_ylim(-9, 9); ax[2].axhline(0, color='k', lw=0.5)
for a_ in ax:
    for s in shots:
        a_.axvline(s['start'], color='c', lw=0.8)
for s in shots:
    ax[0].text(s['start'] + 0.2, 15000, s['name'], color='w', fontsize=8)
ax[2].set_xlabel('seconds')
plt.tight_layout(); plt.savefig(outp, dpi=80)
