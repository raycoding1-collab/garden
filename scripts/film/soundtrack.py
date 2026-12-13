"""Original soundtrack for the Lumen Grove film, synthesized from scratch (no samples).

    python3 scripts/film/soundtrack.py track.json out.wav [--seed 11]

track.json comes from scripts/film/track.cjs: the edit's timeline, the camera for every
frame and the waterfall geometry. Layers:
  * seven waterfalls as spatial sources: roar along each fall and splash at its foot,
    gain, brightness and stereo position follow the camera's distance and direction;
    muffled by the glass when the camera is outside
  * ambience: dawn chorus and tropical birds by day, crickets, katydids and frogs by night,
    wind outside, air in the hall, a rush of air through the glass in the farewell
  * score: pad, sub, plucked arpeggios, felt piano and glass bells, written to the cuts
    (every cut falls on a 120 BPM grid offset by 0.8 s)
Mastered to -16 LUFS integrated with true peak below -1 dBTP.
"""
import json
import sys
import numpy as np
from scipy import signal
import soundfile as sf
import pyloudnorm as pyln

SR = 48000
args = sys.argv[1:]
track_path, out_path = args[0], args[1]
SEED = int(args[args.index('--seed') + 1]) if '--seed' in args else 11
rng = np.random.default_rng(SEED)

D = json.load(open(track_path))
FPS = D['fps']
DUR = D['timeline']['duration']
N = int(round(DUR * SR))
t = np.arange(N) / SR
shots = D['timeline']['shots']
falls = D['falls']
F32 = np.float32


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
def sos(kind, f, order=2):
    if kind == 'band':
        return signal.butter(order, [f[0] / (SR / 2), f[1] / (SR / 2)], 'bandpass', output='sos')
    return signal.butter(order, f / (SR / 2), kind, output='sos')


def filt(x, kind, f, order=2):
    return signal.sosfilt(sos(kind, f, order), x).astype(F32)


def white(n):
    return rng.standard_normal(n).astype(F32)


def pink(n):
    X = np.fft.rfft(rng.standard_normal(n))
    fr = np.fft.rfftfreq(n, 1 / SR)
    fr[0] = fr[1]
    X /= np.sqrt(fr)
    x = np.fft.irfft(X, n)
    return (x / np.std(x)).astype(F32)


def brown(n):
    X = np.fft.rfft(rng.standard_normal(n))
    fr = np.fft.rfftfreq(n, 1 / SR)
    fr[0] = fr[1]
    X /= fr
    x = np.fft.irfft(X, n)
    x = filt(x, 'highpass', 20.0)
    return (x / np.std(x)).astype(F32)


def smooth_noise(n, rate, lo=0.0, hi=1.0):
    """slow random modulation (values between lo and hi) with about `rate` changes per second"""
    k = max(4, int(n / SR * rate) + 4)
    pts = rng.random(k)
    xs = np.linspace(0, n, k)
    c = np.interp(np.arange(n), xs, pts)
    c = filt(c, 'lowpass', max(0.05, rate * 0.7), 2)
    c = (c - c.min()) / (np.ptp(c) + 1e-9)
    return (lo + (hi - lo) * c).astype(F32)


def at_frames(vals):
    """per-frame control -> per-sample (linear)"""
    ft = np.arange(len(vals)) / FPS
    return np.interp(t, ft, vals).astype(F32)


def pan_gains(p):
    """constant-power pan, p in [-1, 1]"""
    a = (np.clip(p, -1, 1) + 1) * np.pi / 4
    return np.cos(a).astype(F32), np.sin(a).astype(F32)


def env_adsr(n, a, r, sustain_len=None):
    e = np.ones(n, F32)
    na = max(1, int(a * SR))
    nr = max(1, int(r * SR))
    e[:na] = 0.5 - 0.5 * np.cos(np.linspace(0, np.pi, na))
    if nr < n:
        e[-nr:] *= 0.5 + 0.5 * np.cos(np.linspace(0, np.pi, nr))
    return e


def mtof(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def place(buf, x, start, gain=1.0):
    i = int(round(start * SR))
    if i >= buf.shape[-1] or i + x.shape[-1] <= 0:
        return
    j0 = max(0, -i)
    i0 = max(0, i)
    n = min(x.shape[-1] - j0, buf.shape[-1] - i0)
    buf[..., i0:i0 + n] += gain * x[..., j0:j0 + n]


def reverb_ir(rt60, length, pre=0.02, bright_rt=None, width=1.0, seed=0):
    r = np.random.default_rng(seed)
    n = int(length * SR)
    tt = np.arange(n) / SR
    out = np.zeros((2, n), F32)
    for c in range(2):
        w = r.standard_normal(n)
        dark = filt(w, 'lowpass', 2500.0, 2) * np.exp(-6.91 * tt / rt60)
        br = w * np.exp(-6.91 * tt / (bright_rt or rt60 * 0.45))
        ir = dark * 0.8 + br * 0.35
        ir[: int(pre * SR)] = 0
        # a few early reflections
        for k in range(8):
            d = int((pre + 0.004 + r.random() * 0.06) * SR)
            ir[d] += (r.random() - 0.5) * 2.5 * np.exp(-k * 0.3)
        out[c] = ir
    out /= np.sqrt((out ** 2).sum() / 2)
    m = out.mean(axis=0, keepdims=True)
    return (m + (out - m) * width).astype(F32)


def convolve(x, ir):
    """stereo x (2, n) with stereo ir (2, m) -> (2, n)"""
    return np.stack([signal.fftconvolve(x[c], ir[c])[: x.shape[1]] for c in range(2)]).astype(F32)


# ---------------------------------------------------------------------------
# camera-derived controls
# ---------------------------------------------------------------------------
A_, B_ = 70.0, 50.0


def roof_h(x, z):
    d2 = (x / A_) ** 2 + (z / B_) ** 2
    return 9.5 + 32 * np.maximum(0, 1 - d2) ** 0.72


def inside(p):
    return ((p[0] / A_) ** 2 + (p[2] / B_) ** 2) < 1 and p[1] < roof_h(p[0], p[2])


def shot_weight(row, T):
    s = shots[row['i']]
    x = s['xfade']
    if x > 0 and T < s['start'] + x:
        return np.clip((T - s['start']) / x, 0, 1)
    # outgoing shot during the next one's dissolve
    nxt = row['i'] + 1
    if nxt < len(shots) and shots[nxt]['xfade'] > 0 and T >= shots[nxt]['start']:
        return 1 - np.clip((T - shots[nxt]['start']) / shots[nxt]['xfade'], 0, 1)
    return 1.0


nF = len(D['track'])
NF = len(falls)
f_roar = np.zeros((NF, nF), F32)    # gain of each fall's roar
f_spl = np.zeros((NF, nF), F32)     # gain of the splash at its foot
f_pan = np.zeros((NF, nF), F32)
f_span = np.zeros((NF, nF), F32)    # splash pan
f_bright = np.zeros((NF, nF), F32)  # 0 dark .. 1 bright
c_inside = np.zeros(nF, F32)
c_night = np.zeros(nF, F32)
c_height = np.zeros(nF, F32)
c_speed = np.zeros(nF, F32)
c_out_dawn = np.zeros(nF, F32)
prev_p = None
for fi, fr in enumerate(D['track']):
    T = fr['T']
    rows = fr['shots']
    ws = np.array([shot_weight(r, T) for r in rows], float)
    ws = ws / max(ws.sum(), 1e-9)
    for r, w in zip(rows, ws):
        p = np.array(r['p'], float); tg = np.array(r['t'], float)
        F = tg - p; F /= np.linalg.norm(F)
        R = np.cross(F, [0, 1, 0]); R /= np.linalg.norm(R)
        ins = inside(p)
        c_inside[fi] += w * ins
        c_night[fi] += w * r['night']
        c_height[fi] += w * p[1]
        if not ins and r['night'] < 0.5:
            c_out_dawn[fi] += w
        for k, fl in enumerate(falls):
            a = np.array(fl['top']); b = np.array(fl['impact'])
            ab = b - a
            s = np.clip(np.dot(p - a, ab) / np.dot(ab, ab), 0, 1)
            q = a + s * ab
            d = np.linalg.norm(p - q)
            di = np.linalg.norm(p - b)
            wf = (fl['width'] / 1.3) ** 0.7
            g = wf * 7.0 / max(d, 2.2)
            gs = wf * 5.5 / max(di, 2.0)
            if not ins:
                g *= 0.05; gs *= 0.03
            v = q - p
            az = np.arctan2(np.dot(v, R), np.dot(v, F))
            vi = b - p
            azi = np.arctan2(np.dot(vi, R), np.dot(vi, F))
            br = np.exp(-d / 14.0) * (0.65 if abs(az) > np.pi / 2 else 1.0)
            if not ins:
                br = 0
            f_roar[k, fi] += w * g
            f_spl[k, fi] += w * gs
            f_pan[k, fi] += w * np.sin(az) * 0.9
            f_span[k, fi] += w * np.sin(azi) * 0.9
            f_bright[k, fi] += w * br
    p0 = np.array(rows[-1]['p'])
    c_speed[fi] = 0 if prev_p is None else np.linalg.norm(p0 - prev_p) * FPS
    prev_p = p0
c_speed[0] = c_speed[1]

# the ear does not want the full 1/d range of seven falls: halve the dB range of their
# summed level (the balance and positions between the falls are kept), then set the bed
P = (f_roar ** 2 + (0.8 * f_spl) ** 2).sum(axis=0)
P0 = np.median(P[c_inside > 0.5])
comp = (np.maximum(P, 1e-6) / P0) ** -0.25
FALLS_GAIN = 0.28
f_roar *= comp[None, :] * FALLS_GAIN
f_spl *= comp[None, :] * FALLS_GAIN

inside_s = at_frames(c_inside)
night_s = at_frames(c_night)
height_s = at_frames(c_height)
out_dawn_s = at_frames(c_out_dawn)
day_s = 1 - night_s

# a cut is instant: soften control steps over ~40 ms so nothing clicks
def declick(x, ms=40):
    k = int(SR * ms / 1000)
    w = np.hanning(k * 2 + 1).astype(F32)
    w /= w.sum()
    return np.convolve(x, w, 'same').astype(F32)


inside_s = declick(inside_s)
outside_s = 1 - inside_s
out_dawn_s = declick(out_dawn_s)

# ---------------------------------------------------------------------------
# waterfalls
# ---------------------------------------------------------------------------
print('waterfalls')
falls_mix = np.zeros((2, N), F32)
roar_total = np.zeros(N, F32)
for k in range(NF):
    base = pink(N) * 0.6 + brown(N) * 0.4
    surge = smooth_noise(N, 0.6, 0.75, 1.15) * smooth_noise(N, 3.0, 0.9, 1.08)
    bright = filt(filt(base, 'highpass', 300.0), 'lowpass', 9000.0) * surge
    mid = filt(filt(base, 'highpass', 120.0), 'lowpass', 2200.0) * surge
    dark = filt(base, 'lowpass', 600.0, 2) * surge
    gb = at_frames(f_bright[k])
    g = declick(at_frames(f_roar[k]))
    roar = (bright * gb + mid * (1 - gb) * 0.9 + dark * (0.5 + 0.5 * (1 - gb))) * g
    # splash: dense crackle of droplets + bubble blips near the foot
    dens = (rng.random(N) < 2600 / SR).astype(F32) * rng.standard_normal(N).astype(F32)
    crackle = filt(dens, 'band', (1800.0, 9000.0)) * 3.0
    hiss = filt(white(N), 'band', (2500.0, 11000.0)) * 0.35
    nb = int(DUR * 45)
    bub = np.zeros(N, F32)
    for _ in range(nb):
        L = int(SR * rng.uniform(0.012, 0.04))
        f0 = rng.uniform(700, 3200)
        tt = np.arange(L) / SR
        ph = 2 * np.pi * np.cumsum(f0 * (1 + 0.8 * tt / tt[-1])) / SR
        blip = np.sin(ph) * np.exp(-tt / (L / SR * 0.35))
        place(bub, blip.astype(F32), rng.uniform(0, DUR), rng.uniform(0.05, 0.22))
    splash = (crackle + hiss + bub) * smooth_noise(N, 2.0, 0.7, 1.2)
    gs = declick(at_frames(f_spl[k]))
    gsb = at_frames(np.clip(f_bright[k] * 1.4, 0, 1))
    splash_f = filt(splash, 'lowpass', 2500.0, 2)
    splash = (splash * gsb + splash_f * (1 - gsb)) * gs
    pl, pr = pan_gains(declick(at_frames(f_pan[k]), 80))
    sl, sr = pan_gains(declick(at_frames(f_span[k]), 80))
    falls_mix[0] += roar * pl + splash * sl * 0.8
    falls_mix[1] += roar * pr + splash * sr * 0.8
    roar_total += g + gs * 0.5
    del base, bright, mid, dark, roar, splash, splash_f, crackle, hiss, bub, dens

# the hall's diffuse roar (reverberant field of all the falls together)
room_bed = filt(pink(N), 'lowpass', 900.0, 2) * 0.06 * inside_s + filt(brown(N), 'lowpass', 300.0) * 0.025 * outside_s * inside_s.mean()
# terrace cascade: gentle trickle, always in the background inside
trick = filt(white(N), 'band', (900.0, 5000.0)) * smooth_noise(N, 4.0, 0.3, 1.0) * 0.012 * inside_s
falls_mix += np.stack([room_bed + trick * 0.8, room_bed * 0.97 + trick])

# ---------------------------------------------------------------------------
# ambience
# ---------------------------------------------------------------------------
print('ambience')
amb = np.zeros((2, N), F32)

# wind outside; soft air inside
gust = smooth_noise(N, 0.25, 0.3, 1.0) * smooth_noise(N, 1.2, 0.7, 1.0)
wind_l = filt(filt(pink(N), 'band', (80.0, 1400.0)), 'lowpass', 900.0) * gust
wind_r = filt(filt(pink(N), 'band', (80.0, 1400.0)), 'lowpass', 900.0) * gust[::-1].copy()
whistle = filt(white(N), 'band', (1800.0, 2600.0), 4) * smooth_noise(N, 0.5, 0.0, 1.0) ** 3 * 0.25
wind_g = outside_s * (0.09 + 0.04 * night_s)
amb[0] += (wind_l + whistle) * wind_g
amb[1] += (wind_r + whistle) * wind_g
air = filt(pink(N), 'band', (150.0, 3000.0)) * 0.008 * inside_s
amb += np.stack([air, air[::-1].copy()])

# rush of air through the glass in the farewell (camera crossing at speed)
spd = at_frames(c_speed)
fw = shots[-1]
rush_env = np.clip((spd - 4) / 14, 0, 1) * (t > fw['start']) * (t < fw['start'] + 7)
rush_env = declick(rush_env.astype(F32), 120)
rush = np.zeros((2, N), F32)
for c in range(2):
    nz = pink(N)
    # sweeping band: brighter as the speed peaks
    lo = filt(nz, 'band', (200.0, 1200.0))
    hi = filt(nz, 'band', (1200.0, 6000.0))
    rush[c] = (lo * 0.7 + hi * rush_env * 0.6) * rush_env * 0.32
amb += rush
# the instant the camera passes through the glass: a swoosh that builds into that very
# frame, brightening as it comes, and opens out wide as the hall's sound falls away
cross = [fi for fi in range(1, nF) if c_inside[fi - 1] > 0.5 >= c_inside[fi] and D['track'][fi]['T'] > fw['start']]
if cross:
    tc = cross[0] / FPS
    L0, L1 = 1.1, 0.9                       # build-up before, release after
    n0, n1 = int(L0 * SR), int(L1 * SR)
    tt = (np.arange(n0 + n1) - n0) / SR     # seconds relative to the crossing
    env_s = np.where(tt < 0, np.exp(-(tt / 0.42) ** 2), np.exp(-(tt / 0.16) ** 2) * 0.85 + 0.15 * np.exp(-tt / 0.5))
    bright = np.clip(1 + tt / L0, 0, 1) ** 2 * (tt < 0) + (tt >= 0) * np.exp(-tt / 0.25)
    sw = np.zeros((2, n0 + n1), F32)
    for c in range(2):
        nz = pink(n0 + n1)
        lo_b = filt(nz, 'band', (250.0, 1400.0))
        hi_b = filt(nz, 'band', (1400.0, 7000.0))
        sw[c] = (lo_b * (1 - 0.6 * bright) + hi_b * bright * 1.3) * env_s
    width = np.clip(tt / 0.3, 0, 1)         # opens from centre to wide after the pass
    mid, side = (sw[0] + sw[1]) / 2, (sw[0] - sw[1]) / 2
    sw = np.stack([mid + side * (0.3 + 0.7 * width), mid - side * (0.3 + 0.7 * width)]).astype(F32)
    # a soft glassy ring as the pane goes by
    ring = sum(np.sin(2 * np.pi * f0 * np.maximum(tt, 0)) * np.exp(-np.maximum(tt, 0) / 0.9) * (tt >= 0) for f0 in (2093.0, 3136.0, 4186.0))
    sw += np.stack([ring, ring]).astype(F32) * 0.012
    place(amb, sw * 0.5, tc - L0)
    print(f'glass crossing at {tc:.2f} s')


def bird_call(kind):
    """one call, mono"""
    if kind == 'whistle':          # clear descending/rising whistle
        L = rng.uniform(0.25, 0.6)
        n = int(L * SR); tt = np.arange(n) / SR
        f0 = rng.uniform(2000, 3400); f1 = f0 * rng.uniform(0.7, 1.35)
        f = f0 + (f1 - f0) * (tt / L) ** rng.uniform(0.6, 1.6)
        f *= 1 + 0.012 * np.sin(2 * np.pi * rng.uniform(18, 30) * tt)
        x = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.sin(np.pi * tt / L) ** 0.7
        x += 0.15 * np.sin(4 * np.pi * np.cumsum(f) / SR) * np.sin(np.pi * tt / L)
        return x
    if kind == 'trill':            # fast amplitude-modulated trill
        L = rng.uniform(0.5, 1.2)
        n = int(L * SR); tt = np.arange(n) / SR
        f = rng.uniform(3800, 5200) * (1 - 0.15 * tt / L)
        am = 0.5 + 0.5 * np.sin(2 * np.pi * rng.uniform(22, 34) * tt)
        return np.sin(2 * np.pi * np.cumsum(f) / SR) * am ** 2 * np.sin(np.pi * tt / L) ** 0.5
    if kind == 'chirps':           # a few quick upward chirps
        out = []
        for _ in range(rng.integers(2, 6)):
            L = rng.uniform(0.04, 0.09)
            n = int(L * SR); tt = np.arange(n) / SR
            f = rng.uniform(3000, 4200) + rng.uniform(1500, 2600) * tt / L
            out.append(np.sin(2 * np.pi * np.cumsum(f) / SR) * np.sin(np.pi * tt / L))
            out.append(np.zeros(int(rng.uniform(0.05, 0.12) * SR)))
        return np.concatenate(out)
    if kind == 'warble':           # little melodic phrase
        out = []
        base = rng.uniform(2200, 3200)
        for _ in range(rng.integers(4, 9)):
            L = rng.uniform(0.06, 0.14)
            n = int(L * SR); tt = np.arange(n) / SR
            f = base * 2 ** (rng.integers(-3, 6) / 12) * (1 + 0.04 * np.sin(2 * np.pi * 40 * tt))
            out.append(np.sin(2 * np.pi * np.cumsum(f) / SR) * np.sin(np.pi * tt / L) ** 0.6)
            out.append(np.zeros(int(rng.uniform(0.01, 0.05) * SR)))
        return np.concatenate(out)
    # 'coo': soft low dove-like hoot
    out = []
    for _ in range(rng.integers(2, 4)):
        L = rng.uniform(0.25, 0.45)
        n = int(L * SR); tt = np.arange(n) / SR
        f = rng.uniform(480, 620) * (1 + 0.06 * np.sin(np.pi * tt / L))
        out.append((np.sin(2 * np.pi * np.cumsum(f) / SR) + 0.2 * np.sin(4 * np.pi * np.cumsum(f) / SR)) * np.sin(np.pi * tt / L) ** 1.5)
        out.append(np.zeros(int(rng.uniform(0.15, 0.3) * SR)))
    return np.concatenate(out)


print('birds')
birds = np.zeros((2, N), F32)
dawn_out = out_dawn_s
day_in = (day_s * inside_s).astype(F32)
tt0 = 0.3
while tt0 < DUR - 1:
    i = int(tt0 * SR)
    dens = 1.6 * dawn_out[i] + 0.9 * day_in[i]
    if dens < 0.05:
        tt0 += 0.25
        continue
    kind = rng.choice(['whistle', 'trill', 'chirps', 'warble', 'coo'], p=[0.3, 0.15, 0.25, 0.22, 0.08] if dawn_out[i] > 0.5 else [0.35, 0.2, 0.2, 0.25, 0.0])
    x = bird_call(kind).astype(F32)
    dist = rng.uniform(6, 40)
    g = 0.5 / (1 + dist / 8)
    if dist > 18:
        x = filt(x, 'lowpass', 5000.0)
    pan = rng.uniform(-0.9, 0.9)
    pl, pr = pan_gains(np.array(pan))
    # fade the call out where its environment is not on screen
    env_g = dawn_out[i] if dawn_out[i] > 0.5 else day_in[i]
    for rep in range(rng.integers(1, 3)):
        place(birds, np.stack([x * pl, x * pr]), tt0 + rep * (len(x) / SR + rng.uniform(0.15, 0.5)), g * env_g)
    tt0 += rng.exponential(1.0 / dens)
# birds only where they belong (sharp at cuts: their environment changes with the cut)
birds *= np.maximum(dawn_out, day_in)[None, :]

print('insects')
night_bugs = np.zeros((2, N), F32)
# crickets: pulse trains around 4.4-5 kHz, several individuals
for k in range(7):
    fc = rng.uniform(4300, 5200)
    rate = rng.uniform(1.6, 3.2)       # chirps per second
    pulses = rng.integers(2, 5)
    car = np.sin(2 * np.pi * fc * t).astype(F32)
    ph = (t * rate + rng.random()) % 1.0
    pulse_on = np.zeros(N, F32)
    for q in range(pulses):
        c0 = q * 0.035
        pulse_on += np.exp(-((ph - c0 - 0.012) / 0.007) ** 2).astype(F32)
    x = car * pulse_on * smooth_noise(N, 0.2, 0.4, 1.0)
    dist = rng.uniform(4, 25)
    g = 0.4 / (1 + dist / 10)
    pl, pr = pan_gains(np.array(rng.uniform(-0.9, 0.9)))
    night_bugs[0] += x * pl * g
    night_bugs[1] += x * pr * g
# katydid buzz
for k in range(2):
    am = (0.5 + 0.5 * np.sin(2 * np.pi * rng.uniform(38, 55) * t)) ** 4
    gate = (smooth_noise(N, 0.8, 0, 1) > 0.55).astype(F32)
    gate = filt(gate, 'lowpass', 8.0)
    x = filt(white(N), 'band', (6500.0, 9500.0)) * am * gate * 0.07
    pl, pr = pan_gains(np.array(rng.uniform(-0.8, 0.8)))
    night_bugs[0] += x * pl
    night_bugs[1] += x * pr
# frogs: soft pulsed croaks, mostly outside and by the water
frogs = np.zeros((2, N), F32)
tt0 = 0.5
while tt0 < DUR - 1:
    L = rng.uniform(0.12, 0.3)
    n = int(L * SR); tt = np.arange(n) / SR
    f0 = rng.uniform(180, 420)
    pulse = (0.5 + 0.5 * np.sin(2 * np.pi * rng.uniform(25, 45) * tt)) ** 2
    src = signal.sawtooth(2 * np.pi * f0 * tt) * pulse * np.sin(np.pi * tt / L)
    x = filt(filt(src, 'band', (f0 * 1.5, f0 * 5)), 'lowpass', 2500.0) * 0.3
    pl, pr = pan_gains(np.array(rng.uniform(-0.9, 0.9)))
    place(frogs, np.stack([x * pl, x * pr]).astype(F32), tt0, rng.uniform(0.3, 1.0))
    tt0 += rng.exponential(0.7)
night_bugs += frogs
nb_g = night_s ** 1.5 * (0.75 + 0.5 * outside_s)
amb += night_bugs * nb_g[None, :]
# a faint day buzz inside (cicada-like, very soft)
cic = filt(white(N), 'band', (5500.0, 7800.0)) * (0.5 + 0.5 * np.sin(2 * np.pi * 47 * t)) ** 3 * smooth_noise(N, 0.15, 0.2, 1.0)
amb += np.stack([cic, cic[::-1].copy()]) * (0.006 * day_s * inside_s)[None, :]
amb += birds

# ---------------------------------------------------------------------------
# score
# ---------------------------------------------------------------------------
print('score')
music = np.zeros((2, N), F32)
BEAT = 0.5          # 120 BPM; every cut is at 0.8 + k * 0.5 s
G0 = 0.8


def polyblep_saw(f, n, phase0=0.0):
    dt = f / SR
    ph = (phase0 + dt * np.arange(n)) % 1.0
    y = 2 * ph - 1
    m = ph < dt
    x = ph[m] / dt
    y[m] -= x + x - x * x - 1
    m = ph > 1 - dt
    x = (ph[m] - 1) / dt
    y[m] -= x * x + x + x + 1
    return y.astype(F32)


def pad_note(m, dur, vel, cutoff=1600.0, a=2.0, r=3.0):
    n = int((dur + r) * SR)
    f = mtof(m)
    x = np.zeros((2, n), F32)
    for c, det in enumerate([(-7, 3), (6, -4)]):
        v = polyblep_saw(f * 2 ** (det[0] / 1200), n, rng.random()) + polyblep_saw(f * 2 ** (det[1] / 1200), n, rng.random())
        v += 0.3 * np.sin(2 * np.pi * f * 0.5 * np.arange(n) / SR + rng.random() * 6).astype(F32)
        x[c] = filt(v, 'lowpass', min(cutoff, 9000.0), 2)
    vib = 1 + 0.08 * np.sin(2 * np.pi * rng.uniform(0.1, 0.25) * np.arange(n) / SR)
    e = env_adsr(n, a, r)
    return x * (e * vib * vel * 0.05)[None, :]


def sub_note(m, dur, vel, a=1.0, r=2.0):
    n = int((dur + r) * SR)
    tt = np.arange(n) / SR
    f = mtof(m)
    x = np.sin(2 * np.pi * f * tt) + 0.12 * np.sin(4 * np.pi * f * tt)
    return np.stack([x, x]).astype(F32) * (env_adsr(n, a, r) * vel * 0.11)[None, :]


def pluck(m, vel, decay=2.2, bright=0.5):
    """harp-like pluck: harmonics with faster decay up the spectrum"""
    f = mtof(m)
    n = int(decay * 1.3 * SR)
    tt = np.arange(n) / SR
    x = np.zeros(n)
    pos = 0.18 + 0.1 * rng.random()          # plucking position shapes the spectrum
    for k in range(1, 16):
        fk = k * f * (1 + 0.0002 * k * k)
        if fk > 9000:
            break
        amp = abs(np.sin(np.pi * k * pos)) / k ** (1.6 - 0.6 * bright)
        tau = decay / (1 + 0.35 * (k - 1) ** 1.2)
        x += amp * np.sin(2 * np.pi * fk * tt + rng.random() * 6) * np.exp(-tt / tau * 2.3)
    x *= np.minimum(1, tt / 0.0025)
    pan = rng.uniform(-0.5, 0.5)
    pl, pr = pan_gains(np.array(pan))
    return np.stack([x * pl, x * pr]).astype(F32) * vel * 0.2


def felt(m, vel, decay=3.5):
    f = mtof(m)
    n = int(decay * 1.5 * SR)
    tt = np.arange(n) / SR
    x = np.zeros(n)
    B = 0.00035
    for k in range(1, 11):
        fk = k * f * np.sqrt(1 + B * k * k)
        if fk > 12000:
            break
        amp = (1 / k ** 1.25) * (1 / (1 + (fk / (2200 + 1800 * vel)) ** 2))
        tau = decay / k ** 0.55 * (0.6 + 0.4 * rng.random())
        x += amp * np.sin(2 * np.pi * fk * tt + rng.random() * 6) * np.exp(-tt / tau * 2.3)
    x *= np.minimum(1, tt / 0.004)
    # soft felt thump
    th = filt(rng.standard_normal(n), 'lowpass', 400.0) * np.exp(-tt / 0.02) * 0.05
    x = x + th
    pan = np.clip((m - 66) / 30, -0.6, 0.6)
    pl, pr = pan_gains(np.array(pan))
    return np.stack([x * pl, x * pr]).astype(F32) * vel * 0.16


def bell(m, vel, decay=4.5, ratio=3.5, index=2.2):
    f = mtof(m)
    n = int(decay * 1.3 * SR)
    tt = np.arange(n) / SR
    ienv = index * np.exp(-tt / (decay * 0.18))
    x = np.sin(2 * np.pi * f * tt + ienv * np.sin(2 * np.pi * f * ratio * tt))
    x += 0.35 * np.sin(2 * np.pi * f * 2.76 * tt) * np.exp(-tt / (decay * 0.25))
    x *= np.exp(-tt / decay * 2.5) * np.minimum(1, tt / 0.003)
    pan = rng.uniform(-0.6, 0.6)
    pl, pr = pan_gains(np.array(pan))
    return np.stack([x * pl, x * pr]).astype(F32) * vel * 0.07


def shimmer(ms, start, dur, vel):
    n = int((dur + 3) * SR)
    tt = np.arange(n) / SR
    x = np.zeros((2, n))
    for m in ms:
        f = mtof(m)
        for c in range(2):
            x[c] += np.sin(2 * np.pi * f * (1 + (c - 0.5) * 0.002) * tt + rng.random() * 6) * (0.75 + 0.25 * np.sin(2 * np.pi * rng.uniform(3.5, 5.5) * tt + c))
    e = env_adsr(n, min(3.0, dur * 0.5), 3.0)
    place(music, (x * e * vel * 0.012).astype(F32), start)


# chords (midi), per section; times are on the beat grid
D2, E2, Fs2, G2, A2, B1 = 38, 40, 42, 43, 45, 35
C = {
    'Dadd9': [50, 57, 62, 64, 66],
    'Gmaj9': [43, 50, 54, 57, 59, 62],
    'Bm9': [47, 54, 57, 61, 62],
    'Asus4': [45, 52, 57, 62, 64],
    'A': [45, 52, 57, 61, 64],
    'Em9': [40, 47, 54, 55, 59, 62],
    'D/F#': [42, 50, 57, 62, 66],
    'Gmaj7': [43, 50, 54, 59, 62],
    'D': [38, 50, 57, 62, 66, 69],
    'Bm7': [47, 50, 54, 57, 62],
    'Gm6': [43, 50, 55, 58, 64],
    'Dmaj7': [38, 50, 57, 61, 66],
    'Bmadd9': [47, 54, 61, 62, 66],
    'G/B': [47, 50, 55, 59, 62, 69],
}
ROOT = {'Dadd9': D2, 'Gmaj9': G2, 'Bm9': B1 + 12, 'Asus4': A2, 'A': A2, 'Em9': E2, 'D/F#': Fs2, 'Gmaj7': G2, 'D': D2,
        'Bm7': B1 + 12, 'Gm6': G2, 'Dmaj7': D2, 'Bmadd9': B1 + 12, 'G/B': B1 + 12}
st = {s['name']: s['start'] for s in shots}
END = DUR
plan = [  # (start, chord, pad cutoff, pad vel, sub vel)
    (0.0, 'Dadd9', 1100, 0.7, 0.0),
    (st['threshold'], 'Gmaj9', 1400, 0.85, 0.35),
    (st['between-the-falls'], 'Bm9', 1600, 0.85, 0.5),
    (st['ascent'], 'Gmaj9', 1800, 0.9, 0.55),
    (st['ascent'] + 5.0, 'Asus4', 2100, 0.95, 0.6),
    (st['beneath'], 'Em9', 1500, 0.8, 0.45),
    (st['skywalk'], 'D/F#', 1900, 0.9, 0.55),
    (st['skywalk'] + 5.0, 'Gmaj7', 2100, 0.95, 0.6),
    (st['the-hall'], 'D', 2800, 1.1, 0.75),
    (st['the-hall'] + 5.0, 'Bm7', 2600, 1.05, 0.7),
    (st['dusk'], 'Gmaj7', 2000, 0.95, 0.6),
    (st['dusk'] + 6.0, 'Gm6', 1500, 0.85, 0.5),
    (st['night-lagoon'], 'Dmaj7', 1100, 0.7, 0.35),
    (st['night-isle'], 'Bmadd9', 1200, 0.7, 0.3),
    (st['farewell'], 'Gmaj9', 1300, 0.75, 0.35),
    (st['farewell'] + 2.5, 'Asus4', 1900, 0.9, 0.45),
    (st['farewell'] + 6.0, 'Dadd9', 1500, 0.85, 0.4),
]
for k, (s0, ch, cut, pv, sv) in enumerate(plan):
    s1 = plan[k + 1][0] if k + 1 < len(plan) else END - 2.5
    dur = s1 - s0 + 0.6
    first = k == 0
    for m in C[ch]:
        place(music, pad_note(m, dur, pv, cut, a=3.5 if first else 1.2, r=2.5 if k + 1 < len(plan) else 4.0), s0 - (0 if first else 0.35))
    if sv > 0:
        place(music, sub_note(ROOT[ch] - (12 if ROOT[ch] > 44 else 0), dur, sv, a=0.8, r=1.5), s0)

# plucked arpeggios through discovery and wonder (quarters, then eighths)
arp_sections = [
    (st['between-the-falls'], st['ascent'] + 5.0, 1.0, 0.45),
    (st['ascent'] + 5.0, st['beneath'], 0.5, 0.5),
    (st['beneath'], st['skywalk'], 1.0, 0.35),
    (st['skywalk'], st['the-hall'], 0.5, 0.5),
    (st['the-hall'], st['dusk'], 0.5, 0.6),
    (st['dusk'], st['dusk'] + 6.0, 1.0, 0.35),
]


def chord_at(T):
    c = plan[0][1]
    for s0, ch, *_ in plan:
        if T >= s0 - 1e-6:
            c = ch
    return c


for a0, a1, step, vel in arp_sections:
    T = a0
    k = 0
    while T < a1 - 0.05:
        ch = C[chord_at(T)]
        tones = sorted(set([m + 12 for m in ch[1:]] + [m + 24 for m in ch[2:4]]))
        idx = [0, 2, 1, 3, 2, 4, 3, 1][k % 8] % len(tones)
        m = tones[idx]
        accent = 1.0 if (T - G0) % 2.0 < 0.01 else 0.75
        ramp = np.clip((T - a0) / 2.0, 0.3, 1.0)
        place(music, pluck(m, vel * accent * ramp, decay=1.8 if step < 1 else 2.6, bright=0.35 + 0.3 * vel), T)
        T += step
        k += 1

# the motif (felt piano): F#5 E5 D5 A4 / B4 A4 F#4 D5
motif = [(78, 1.0), (76, 0.5), (74, 1.0), (69, 1.5), (71, 1.0), (69, 0.5), (66, 1.0), (74, 2.0)]


def play_motif(start, vel, octave=0, inst='felt'):
    T = start
    for m, d in motif:
        if inst == 'felt':
            place(music, felt(m + octave, vel), T)
        else:
            place(music, bell(m + octave, vel, decay=4.0, ratio=2.0, index=1.2), T)
        T += d


play_motif(2.3, 0.55)                                   # first light
play_motif(st['the-hall'] + 1.0, 0.75)                  # wonder
play_motif(st['the-hall'] + 1.0, 0.35, 12, 'bell')
play_motif(st['farewell'] + 6.0, 0.6)                   # farewell, as the dome is revealed
# lights coming on at dusk: a rising scatter of glass bells
dk = st['dusk']
for j, m in enumerate([74, 78, 81, 85, 86, 90, 93]):
    place(music, bell(m, 0.5 + 0.06 * j, decay=5.0, ratio=1.41, index=1.6), dk + 5.0 + j * 0.5)
# sparse glass bells at night
for T, m in [(st['night-lagoon'] + 1.0, 86), (st['night-lagoon'] + 3.5, 81), (st['night-lagoon'] + 6.0, 85),
             (st['night-isle'] + 0.5, 83), (st['night-isle'] + 3.0, 90), (st['night-isle'] + 5.5, 86)]:
    place(music, bell(m, 0.5, decay=5.5, ratio=1.41, index=1.4), T)
shimmer([86, 90, 93], st['the-hall'], 10.0, 1.0)
shimmer([81, 86, 88, 93], st['farewell'] + 2.0, 10.0, 0.9)
shimmer([86, 93], st['night-isle'], 8.0, 0.6)

# overall music dynamics (gentle swell into the hall, quiet over the falls' close-ups)
dyn_pts = [(0, 0.0), (1.0, 0.55), (st['threshold'], 0.75), (st['between-the-falls'], 0.62), (st['ascent'], 0.7),
           (st['beneath'], 0.72), (st['skywalk'], 0.85), (st['the-hall'], 1.0), (st['dusk'], 0.95), (st['night-lagoon'], 0.72),
           (st['night-isle'], 0.75), (st['farewell'], 0.8), (st['farewell'] + 6, 0.95), (DUR - 3.5, 0.75), (DUR, 0.0)]
dyn = np.interp(t, [p[0] for p in dyn_pts], [p[1] for p in dyn_pts]).astype(F32)
music *= dyn[None, :]
# music bus tone: a little less low-mid weight, a little more air
music = np.stack([c - 0.3 * filt(c, 'lowpass', 150.0) + 0.6 * filt(c, 'highpass', 3500.0) for c in music]).astype(F32)

# ---------------------------------------------------------------------------
# space and mix
# ---------------------------------------------------------------------------
print('reverb')
hall_ir = reverb_ir(3.6, 5.0, pre=0.03, seed=1, width=1.0)
plate_ir = reverb_ir(4.5, 6.0, pre=0.02, bright_rt=1.8, seed=2, width=1.0)
out_ir = reverb_ir(1.2, 2.0, pre=0.01, seed=3)

music_wet = convolve(music, plate_ir)
mix_music = music * 0.75 + music_wet * 0.55

falls_wet = convolve(falls_mix * inside_s[None, :], hall_ir)
amb_in = amb * inside_s[None, :]
amb_wet = convolve(amb_in, hall_ir) * 0.5 + convolve(birds * outside_s[None, :], out_ir) * 0.25
mix_env = falls_mix * 1.0 + falls_wet * 0.28 + amb + amb_wet * 0.45

# duck the music a little under loud close falls so the water reads
roar_s = filt(roar_total, 'lowpass', 1.0)
duck = 1.0 / (1.0 + np.clip(roar_s - 1.5, 0, None) * 0.08)
mix = mix_env * 1.0 + mix_music * duck[None, :] * 1.15

# fade in from silence and out to silence with the picture
fade = np.clip(t / 1.5, 0, 1) * np.clip((DUR - t) / 3.0, 0, 1)
mix *= (fade ** 1.5)[None, :].astype(F32)
if '--stems' in args:
    sd = args[args.index('--stems') + 1]
    ff = (fade ** 1.5)[None, :].astype(F32)
    sf.write(sd + '/stem_falls.wav', ((falls_mix + falls_wet * 0.28) * ff).T, SR, subtype='FLOAT')
    sf.write(sd + '/stem_amb.wav', ((amb + amb_wet * 0.45) * ff).T, SR, subtype='FLOAT')
    sf.write(sd + '/stem_music.wav', (mix_music * duck[None, :] * 1.15 * ff).T, SR, subtype='FLOAT')
mix = np.stack([filt(c, 'highpass', 28.0, 2) for c in mix])

# ---------------------------------------------------------------------------
# master: gentle glue compression, loudness to -16 LUFS, true-peak limiting
# ---------------------------------------------------------------------------
print('master')


def glue(x, thresh_db=-20.0, ratio=1.8, att=0.03, rel=0.4):
    lvl = np.sqrt(filt((x ** 2).mean(axis=0), 'lowpass', 1 / (2 * np.pi * att)).clip(1e-12))
    db = 20 * np.log10(lvl)
    over = np.clip(db - thresh_db, 0, None)
    gr = -over * (1 - 1 / ratio)
    gr = filt(gr, 'lowpass', 1 / (2 * np.pi * rel))
    return x * (10 ** (gr / 20))[None, :]


def true_peak(x):
    up = signal.resample_poly(x, 4, 1, axis=1)
    return 20 * np.log10(np.abs(up).max() + 1e-12)


def limiter(x, ceil_db=-1.3, look=0.003, rel=0.12):
    up = np.abs(signal.resample_poly(x, 4, 1, axis=1)).max(axis=0)
    pk = up.reshape(-1, 4).max(axis=1)[: x.shape[1]]
    w = int(look * SR)
    from scipy.ndimage import maximum_filter1d
    pk = maximum_filter1d(pk, size=2 * w + 1)
    ceil = 10 ** (ceil_db / 20)
    g = np.minimum(1.0, ceil / np.maximum(pk, 1e-9))
    # release smoothing: one-pole on gain rising, instant on falling (min with lookahead window)
    a = np.exp(-1.0 / (rel * SR))
    gs = signal.lfilter([1 - a], [1, -a], g)
    g = np.minimum(g, gs)
    # smooth the attack across the lookahead so the gain change is not a click
    k = np.hanning(2 * w + 1); k /= k.sum()
    g = np.minimum(g, np.convolve(g, k, 'same'))
    return x * g[None, :]


mix = glue(mix)
meter = pyln.Meter(SR)
for it in range(4):
    L = meter.integrated_loudness(mix.T.astype(np.float64))
    mix *= 10 ** ((-16.0 - L) / 20)
    mix = limiter(mix, -1.3)
L = meter.integrated_loudness(mix.T.astype(np.float64))
tp = true_peak(mix)
print(f'integrated {L:.2f} LUFS, true peak {tp:.2f} dBTP')
sf.write(out_path, mix.T, SR, subtype='PCM_24')
print('wrote', out_path)
