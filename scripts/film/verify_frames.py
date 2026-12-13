"""Per-frame checks on rendered shots: brightness trend, clipping, crushed blacks,
black/broken frames, duplicates and temporal spikes (flicker or popping).
    python3 scripts/film/verify_frames.py frames_dir out_prefix [shot_index ...]"""
import os, sys, json
import numpy as np
from PIL import Image
from concurrent.futures import ProcessPoolExecutor

frames, outp = sys.argv[1], sys.argv[2]
only = set(sys.argv[3:])
dirs = sorted(d for d in os.listdir(frames) if os.path.isdir(os.path.join(frames, d)) and (not only or d[:2] in only))


def stats(path):
    im = Image.open(path).convert('RGB')
    a = np.asarray(im.resize((480, 270), Image.BILINEAR)).astype(np.float32)
    full = np.asarray(im)
    y = 0.2126 * a[..., 0] + 0.7152 * a[..., 1] + 0.0722 * a[..., 2]
    return {
        'mean': float(y.mean()), 'p1': float(np.percentile(y, 1)), 'p99': float(np.percentile(y, 99)),
        'clip': float((full.max(axis=2) >= 254).mean() * 100), 'crush': float((full.max(axis=2) <= 3).mean() * 100),
        'small': a,
    }


report = {}
for d in dirs:
    fs = sorted(f for f in os.listdir(os.path.join(frames, d)) if f.endswith('.png'))
    with ProcessPoolExecutor(2) as ex:
        S = list(ex.map(stats, [os.path.join(frames, d, f) for f in fs]))
    diffs = [0.0] + [float(np.abs(S[i]['small'] - S[i - 1]['small']).mean()) for i in range(1, len(S))]
    mean = np.array([s['mean'] for s in S])
    # flicker: frame brightness against its neighbours' average (a smooth trend cancels)
    flick = np.zeros(len(S))
    flick[1:-1] = mean[1:-1] - 0.5 * (mean[:-2] + mean[2:])
    dif = np.array(diffs)
    spikes = []
    for i in range(2, len(S) - 1):
        loc = np.median(dif[max(1, i - 6):i + 7])
        if dif[i] > 2.2 * loc + 1.0:
            spikes.append((i, round(dif[i], 2), round(float(loc), 2)))
    issues = {
        'frames': len(S),
        'black': [i for i, s in enumerate(S) if s['mean'] < 4],
        'duplicates': [i for i in range(1, len(S)) if dif[i] < 0.05],
        'flicker_max': round(float(np.abs(flick).max()), 3),
        'flicker_frames': [int(i) for i in np.where(np.abs(flick) > 1.2)[0]],
        'diff_spikes': spikes,
        'clip_max_pct': round(max(s['clip'] for s in S), 3),
        'crush_max_pct': round(max(s['crush'] for s in S), 3),
        'mean_range': [round(float(mean.min()), 1), round(float(mean.max()), 1)],
        'diff_median': round(float(np.median(dif[1:])), 2),
    }
    report[d] = issues
    print(d, json.dumps(issues))
    np.savez(f'{outp}_{d}.npz', mean=mean, diff=dif, clip=[s['clip'] for s in S], crush=[s['crush'] for s in S])
json.dump(report, open(f'{outp}.json', 'w'), indent=1)
