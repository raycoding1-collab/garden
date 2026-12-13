"""Assemble the Lumen Grove film: shots -> edit (cuts and dissolves), titles, fades,
soundtrack; encode a high-quality master and a web version.
    python3 scripts/film/assemble.py track.json frames_dir soundtrack.wav out_dir [--web-mb 90]
"""
import json, os, subprocess, sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter

track, frames, wav, out = sys.argv[1:5]
args = sys.argv[5:]
WEB_MB = float(args[args.index('--web-mb') + 1]) if '--web-mb' in args else 90.0
W, H, FPS = 1920, 1080, 30
D = json.load(open(track))
shots = D['timeline']['shots']
DUR = D['timeline']['duration']
if '--upto' in args:        # test assembly of the first N shots
    shots = shots[:int(args[args.index('--upto') + 1])]
    DUR = shots[-1]['start'] + shots[-1]['dur']
os.makedirs(out, exist_ok=True)
FONT = '/usr/share/fonts/opentype/inter/'


def tracked(draw, xy, text, font, spacing, fill, anchor_center=True):
    widths = [draw.textlength(ch, font=font) for ch in text]
    total = sum(widths) + spacing * (len(text) - 1)
    x, y = xy
    if anchor_center:
        x -= total / 2
    for ch, w in zip(text, widths):
        draw.text((x, y), ch, font=font, fill=fill)
        x += w + spacing


def title_card(path, lines, y0):
    """white tracked type with a soft dark halo for legibility on any background"""
    img = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    halo = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    y = y0
    for text, face, size, track_em, alpha, gap in lines:
        f = ImageFont.truetype(FONT + face, size)
        for layer, col in ((halo, (0, 0, 0, int(150 * alpha))), (img, (255, 255, 255, int(255 * alpha)))):
            tracked(ImageDraw.Draw(layer), (W / 2 + size * track_em / 2, y), text, f, size * track_em, col)
        y += size + gap
    halo = halo.filter(ImageFilter.GaussianBlur(14))
    Image.alpha_composite(halo, img).save(path)


title_card(f'{out}/title_open.png', [
    ('LUMEN GROVE', 'InterDisplay-ExtraLight.otf', 92, 0.42, 1.0, 26),
    ('A CONSERVATORY OF LIGHT AND WATER', 'Inter-Light.otf', 22, 0.32, 0.82, 0),
], int(H * 0.79))
title_card(f'{out}/title_end.png', [
    ('LUMEN GROVE', 'InterDisplay-ExtraLight.otf', 84, 0.42, 1.0, 26),
    ('EVERY LEAF, STONE AND DROP GENERATED IN CODE', 'Inter-Light.otf', 20, 0.3, 0.8, 12),
    ('REAL-TIME THREE.JS  ·  ORIGINAL SCORE SYNTHESIZED IN CODE', 'Inter-Light.otf', 16, 0.3, 0.6, 0),
], int(H * 0.16))

# ---- filter graph ----
inputs, parts = [], []
for i, s in enumerate(shots):
    d = os.path.join(frames, f"{i:02d}_{s['name']}")
    n = len([f for f in os.listdir(d) if f.endswith('.png')])
    need = round(s['dur'] * FPS)
    if n != need:
        raise SystemExit(f"shot {s['name']}: {n} of {need} frames")
    inputs += ['-framerate', str(FPS), '-i', os.path.join(d, 'f_%04d.png')]
    parts.append(f"[{i}:v]setpts=PTS-STARTPTS,format=gbrp[s{i}]")
nS = len(shots)
inputs += ['-loop', '1', '-framerate', str(FPS), '-i', f'{out}/title_open.png',
           '-loop', '1', '-framerate', str(FPS), '-i', f'{out}/title_end.png']
# edit: chain the shots; dissolve where a shot has xfade
cur, length = 's0', shots[0]['dur']
for i in range(1, nS):
    x = shots[i]['xfade']
    nxt = f'e{i}'
    if x > 0:
        parts.append(f"[{cur}][s{i}]xfade=transition=fade:duration={x}:offset={length - x:.4f}[{nxt}]")
        length += shots[i]['dur'] - x
    else:
        parts.append(f"[{cur}][s{i}]concat=n=2:v=1:a=0[{nxt}]")
        length += shots[i]['dur']
    cur = nxt
assert abs(length - DUR) < 1e-3, (length, DUR)
to, te = nS, nS + 1
OPEN = (2.2, 6.6)            # opening title on screen (fade 1.2 s in, 1.4 s out)
END = (DUR - 6.6, DUR)       # end title
parts.append(f"[{to}:v]format=rgba,trim=duration={DUR},fade=t=in:st={OPEN[0]}:d=1.2:alpha=1,fade=t=out:st={OPEN[1] - 1.4}:d=1.4:alpha=1[to]")
parts.append(f"[{te}:v]format=rgba,trim=duration={DUR},fade=t=in:st={END[0]}:d=1.6:alpha=1[te]")
parts.append(f"[{cur}][to]overlay=format=auto:shortest=1[v1]")
parts.append(f"[v1][te]overlay=format=auto:shortest=1[v2]")
parts.append(f"[v2]fade=t=in:st=0:d=1.4,fade=t=out:st={DUR - 2.6:.3f}:d=2.6,trim=duration={DUR},format=yuv420p[vout]")
graph = ';'.join(parts)
open(f'{out}/graph.txt', 'w').write(graph)

master = f'{out}/lumen-grove-master.mov'
cmd = ['ffmpeg', '-y', '-hide_banner', '-loglevel', 'warning', *inputs, '-t', f'{DUR:.4f}', '-i', wav, '-filter_complex', graph.replace('format=yuv420p[vout]', 'format=yuv422p10le[vout]'),
       '-map', '[vout]', '-map', f'{nS + 2}:a', '-c:v', 'prores_ks', '-profile:v', '3', '-c:a', 'pcm_s24le', '-r', str(FPS), master]
print('master...'); subprocess.run(cmd, check=True)
if '--master-only' in args:
    raise SystemExit(0)
# web: H.264 High from the master; CRF 16, or 2-pass to fit the size budget
web = f'{out}/lumen-grove-1080p.mp4'
x264 = ['-c:v', 'libx264', '-profile:v', 'high', '-level', '4.2', '-pix_fmt', 'yuv420p', '-preset', 'slow', '-tune', 'film',
        '-x264-params', 'aq-mode=3:aq-strength=0.9', '-movflags', '+faststart', '-c:a', 'aac', '-b:a', '256k', '-ar', '48000']
print('web crf16...')
subprocess.run(['ffmpeg', '-y', '-hide_banner', '-loglevel', 'warning', '-i', master, '-crf', '16', *x264, f'{out}/lumen-grove-1080p-crf16.mp4'], check=True)
size = os.path.getsize(f'{out}/lumen-grove-1080p-crf16.mp4') / 1e6
print(f'crf16: {size:.1f} MB')
if size <= WEB_MB:
    os.replace(f'{out}/lumen-grove-1080p-crf16.mp4', web)
else:
    kbps = int(WEB_MB * 8e3 / DUR - 256 - 60)
    print(f'2-pass at {kbps} kb/s to fit {WEB_MB} MB')
    for p in (1, 2):
        cmd = ['ffmpeg', '-y', '-hide_banner', '-loglevel', 'warning', '-i', master, '-b:v', f'{kbps}k', '-maxrate', f'{int(kbps * 1.8)}k', '-bufsize', f'{kbps * 4}k',
               '-pass', str(p), '-passlogfile', f'{out}/x264pass', *x264]
        cmd += (['-an', '-f', 'mp4', '/dev/null'] if p == 1 else [web])
        if p == 1:
            cmd = [c for c in cmd if c not in ('-c:a', 'aac', '-b:a', '256k', '-ar', '48000')]
        subprocess.run(cmd, check=True)
print('done', web, f'{os.path.getsize(web) / 1e6:.1f} MB')
