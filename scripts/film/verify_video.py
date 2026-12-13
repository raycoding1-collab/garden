"""Checks on the final encoded film.
    python3 scripts/film/verify_video.py video.mp4 track.json out_dir

* ffprobe: codecs, profile, resolution, frame rate, duration, bit rates
* contact sheets: a frame every 0.5 s, and both sides of every cut
* decoded frames: duplicates, black frames, brightness spikes (outside cuts and fades)
* audio: EBU R128 integrated loudness, loudness range and true peak of the encoded AAC
* sync: the loudness of the waterfall band follows the camera's closeness to the falls
"""
import json, os, subprocess, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont

video, track, out = sys.argv[1:4]
os.makedirs(out, exist_ok=True)
D = json.load(open(track))
shots = D['timeline']['shots']
DUR = D['timeline']['duration']
FPS = D['fps']
report = {}

# --- ffprobe ---
pr = json.loads(subprocess.run(['ffprobe', '-v', 'error', '-show_format', '-show_streams', '-of', 'json', video], capture_output=True, text=True).stdout)
v = next(s for s in pr['streams'] if s['codec_type'] == 'video')
a = next(s for s in pr['streams'] if s['codec_type'] == 'audio')
report['ffprobe'] = {
    'container_duration': float(pr['format']['duration']), 'size_MB': round(int(pr['format']['size']) / 1e6, 2),
    'bitrate_kbps': round(int(pr['format']['bit_rate']) / 1e3),
    'video': {k: v.get(k) for k in ['codec_name', 'profile', 'level', 'width', 'height', 'pix_fmt', 'r_frame_rate', 'avg_frame_rate', 'nb_frames', 'duration', 'color_range']},
    'audio': {k: a.get(k) for k in ['codec_name', 'profile', 'sample_rate', 'channels', 'bit_rate', 'duration']},
}
print(json.dumps(report['ffprobe'], indent=1))

# --- decode small grey frames ---
W, H = 320, 180
raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', video, '-vf', f'scale={W}:{H}', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], capture_output=True).stdout
fr = np.frombuffer(raw, np.uint8).reshape(-1, H, W).astype(np.float32)
n = len(fr)
mean = fr.mean(axis=(1, 2))
diff = np.r_[0, np.abs(np.diff(fr, axis=0)).mean(axis=(1, 2))]
cut_frames = {round(s['start'] * FPS) for s in shots[1:] if s['xfade'] == 0}
fade_in = round(1.4 * FPS) + 2
fade_out = n - round(2.6 * FPS) - 2
body = [i for i in range(fade_in, fade_out)]
dups = [i for i in body if diff[i] < 0.02]
blacks = [i for i in range(n) if mean[i] < 3]
spikes = []
for i in body:
    if i in cut_frames:
        continue
    loc = np.median(diff[max(1, i - 6):i + 7])
    if diff[i] > 2.5 * loc + 1.5:
        spikes.append((i, round(float(diff[i]), 2), round(float(loc), 2)))
report['frames'] = {'decoded': n, 'expected': round(DUR * FPS), 'duplicates_in_body': dups, 'black_frames': blacks[:10] + (['...'] if len(blacks) > 10 else []),
                    'black_count': len(blacks), 'spikes_outside_cuts': spikes, 'cuts_at_frames': sorted(cut_frames),
                    'cut_diffs': {i: round(float(diff[i]), 1) for i in sorted(cut_frames)}}
print(json.dumps(report['frames']))
np.save(f'{out}/luma.npy', np.stack([mean, diff]))

# --- contact sheets ---
font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 14)


def grab(T, w=480):
    p = subprocess.run(['ffmpeg', '-v', 'error', '-ss', f'{T:.4f}', '-i', video, '-frames:v', '1', '-vf', f'scale={w}:-2', '-f', 'image2pipe', '-vcodec', 'png', '-'], capture_output=True).stdout
    from io import BytesIO
    return Image.open(BytesIO(p)).convert('RGB')


def sheet(items, path, cols=6, w=480):
    ims = [(lab, grab(T, w)) for lab, T in items]
    h = ims[0][1].height
    rows = (len(ims) + cols - 1) // cols
    S = Image.new('RGB', (cols * w, rows * (h + 18)), (10, 10, 10))
    d = ImageDraw.Draw(S)
    for k, (lab, im) in enumerate(ims):
        x, y = (k % cols) * w, (k // cols) * (h + 18)
        S.paste(im, (x, y + 18)); d.text((x + 4, y + 1), lab, fill=(230, 230, 230), font=font)
    S.save(path, quality=85)


times = np.arange(0.25, DUR, 0.5)
for page in range(0, len(times), 72):
    sheet([(f'{T:.2f}s', T) for T in times[page:page + 72]], f'{out}/every_half_second_{page // 72 + 1}.jpg', cols=8, w=360)
cuts = []
for s in shots[1:]:
    T = s['start']
    if s['xfade'] > 0:
        cuts += [(f"{s['name']} dissolve {T - 0.03:.2f}", T - 0.03), (f'mid {T + s["xfade"] / 2:.2f}', T + s['xfade'] / 2), (f'end {T + s["xfade"]:.2f}', T + s['xfade'])]
    else:
        cuts += [(f'out {T - 1 / FPS:.3f}', T - 1 / FPS + 0.001), (f"in {s['name']} {T:.3f}", T + 0.001)]
sheet(cuts, f'{out}/cuts.jpg', cols=4, w=480)

# --- audio loudness of the encoded file ---
eb = subprocess.run(['ffmpeg', '-nostats', '-i', video, '-af', 'ebur128=peak=true', '-f', 'null', '-'], capture_output=True, text=True).stderr
summ = eb[eb.rfind('Summary:'):]
vals = {}
for line in summ.splitlines():
    line = line.strip()
    for key in ('I:', 'LRA:', 'Peak:'):
        if line.startswith(key):
            vals[key[:-1]] = line.split(':', 1)[1].strip()
report['loudness'] = vals
print('loudness', vals)

# --- sync: waterfall band level vs closeness to the falls ---
pcm = subprocess.run(['ffmpeg', '-v', 'error', '-i', video, '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], capture_output=True).stdout
x = np.frombuffer(pcm, np.float32)
from scipy import signal
band = signal.sosfilt(signal.butter(4, [300, 2000], 'bandpass', fs=16000, output='sos'), x)
hop = 16000 // FPS
env = np.sqrt(np.convolve(band ** 2, np.ones(hop * 6) / (hop * 6), 'same')[::hop][:n] + 1e-12)
env_db = 20 * np.log10(env)
close = np.zeros(len(D['track']))
for k, row in enumerate(D['track']):
    acc = 0
    for r in row['shots']:
        p = np.array(r['p'], float)
        inside = (p[0] / 70) ** 2 + (p[2] / 50) ** 2 < 1 and p[1] < 9.5 + 32 * max(0, 1 - (p[0] / 70) ** 2 - (p[2] / 50) ** 2) ** 0.72
        for f in D['falls']:
            a_, b_ = np.array(f['top']), np.array(f['impact'])
            s = np.clip(np.dot(p - a_, b_ - a_) / np.dot(b_ - a_, b_ - a_), 0, 1)
            acc += (1 / max(np.linalg.norm(p - (a_ + s * (b_ - a_))), 2)) * (1 if inside else 0.05)
    close[k] = acc / max(len(row['shots']), 1)
m = min(len(env_db), len(close))
mask = np.arange(m) > fade_in
r = np.corrcoef(env_db[:m][mask[:m]], 20 * np.log10(close[:m][mask[:m]] + 1e-3))[0, 1]
report['sync'] = {'corr_waterband_vs_closeness_dB': round(float(r), 3)}
per_shot = []
for s in shots:
    i0, i1 = int(s['start'] * FPS) + 3, int((s['start'] + s['dur']) * FPS) - 3
    i1 = min(i1, m)
    per_shot.append((s['name'], round(float(env_db[i0:i1].mean()), 1), round(float(20 * np.log10(close[i0:i1].mean())), 1)))
report['sync']['per_shot_band_dB_vs_closeness_dB'] = per_shot
print(json.dumps(report['sync']))
json.dump(report, open(f'{out}/report.json', 'w'), indent=1, default=str)
