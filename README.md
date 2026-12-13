# Lumen Grove

**An original indoor botanical conservatory, rendered live in the browser.**

Lumen Grove is a real-time 3D botanical garden under a 140 m glass gridshell. A
floating island of dark stone, threaded with glowing mineral veins, pours seven
waterfalls into a mirror lagoon. Behind it a terraced cloud forest climbs toward
the glass, wrapped by a timber skywalk held up by white branching columns.
Shafts of sunlight and drifting mist fill the space, and the light changes from
dawn to night.

The design is original. It takes its cue from immersive indoor forests such as
Shenzhen's Muguang Forest: lush, misty, terraced planting under a luminous,
futuristic shell.

Every element is generated in code at load time. That covers the Voronoi roof,
the terrain, around 20,000 plants, the water and the textures. The project ships
no 3D models and no image files.

![Arrival at golden hour](renders/01-arrival-golden.jpg)

| | |
|---|---|
| ![The lagoon](renders/02-lagoon.jpg) | ![The floating isle](renders/03-floating-isle.jpg) |
| ![Skywalk](renders/04-skywalk.jpg) | ![Canopy](renders/05-canopy.jpg) |
| ![Dawn](renders/06-dawn.jpg) | ![Night](renders/07-night.jpg) |
| ![Exterior](renders/08-exterior.jpg) | ![Beneath the island](renders/09-island-underside.jpg) |

The full-resolution 3840 × 2160 renders are in [`renders/`](renders).

**Watch the film:** [`film/lumen-grove-1080p.mp4`](film/lumen-grove-1080p.mp4), 107 seconds from first light to night, with an original synthesized soundtrack (see [The film](#the-film)).

## The film

**[`film/lumen-grove-1080p.mp4`](film/lumen-grove-1080p.mp4)** is a 107-second cinematic film of Lumen
Grove (1920 × 1080, 30 fps, H.264 + AAC, 89 MB). It was rendered offline, frame by frame, from this
model, and has an original synthesized soundtrack.

![Key frames from the film](film/contact-sheet.jpg)

The film follows the light from first light to night, in eleven shots:

| Shot | Move | Light |
|---|---|---|
| First light | Crane down over the parkland to the dome | Dawn |
| Threshold | Dissolve inside; tilt-up past the banana leaves to the island | Golden hour |
| Between the falls | Over the pier's glass rail, then skimming the water between two falls | Golden hour, backlit |
| Ascent | Crane up beside the widest fall until the sun slips out behind the island | Golden hour |
| Beneath | Straight up under the island, slowly turning; the falls fan out like rays | Golden hour |
| Skywalk | Walking the skywalk as the falls slide past | Golden hour |
| The hall | High over the lagoon as the sun glints on the water | Golden hour |
| Dusk | Golden hour into night in one move; the lights come on | Golden hour → night |
| Night lagoon | Gliding over the glowing lagoon | Night |
| Night isle | Under the island's glowing fissures | Night |
| Farewell | Back out through the centre of a glass cell to the lit dome under the stars | Night |

### How it is made

- **Deterministic offline rendering.**
  - `film.html` and `src/film/` turn off the real-time loop and render every frame at an exact time.
  - Each frame averages four sub-frames, with sub-pixel jitter and a 180° shutter, in linear HDR before bloom and grading. That gives real motion blur and 4× anti-aliasing.
  - The waterfalls integrate their own flow over the whole frame interval inside their shader (24 samples per frame). They move continuously, with no strobing.
- **Camera.**
  - Eased Catmull-Rom splines with constant speed (`src/film/rig.js`) and a faint operator drift.
  - Every path is ray-checked for clearance and line of sight (`probe()`).
  - The farewell crosses the roof through the cell furthest from any node, at speed.
- **Lighting.**
  - The time of day is chosen per shot, and dusk turns into night inside one shot.
  - Environment captures are history-free, so the lighting is identical on every frame and every worker.
  - At night a teal practical fill stands in for the glow of the crystal and the lagoon on the island's underside.
- **Sound** (`scripts/film/soundtrack.py`). Everything is synthesized from scratch, with no samples:
  - The seven waterfalls are spatial sources whose gain, brightness and stereo position follow the camera's distance and direction for every frame.
  - Birds by day; crickets, katydids and frogs by night; wind outside; and a rush of air through the glass.
  - The score's chords change on the cuts.
  - It is mastered to −16 LUFS, with the true peak below −1 dBTP.
- **Assembly** (`scripts/film/assemble.py`): titles, a dissolve, fades, a ProRes master and a web H.264.

To render it again (headless Chromium with SwiftShader; one browser per CPU core):

```bash
npm install
npx vite build -c vite.film.config.js && npx vite preview -c vite.film.config.js --port 4174 &
scripts/film/render-all.sh frames 4                                        # resumable
NODE_PATH=$(npm root -g) node scripts/film/track.cjs track.json            # camera track
python3 scripts/film/soundtrack.py track.json soundtrack.wav               # numpy, scipy, soundfile, pyloudnorm
python3 scripts/film/assemble.py track.json frames soundtrack.wav out      # ffmpeg
python3 scripts/film/verify_video.py out/lumen-grove-1080p.mp4 track.json out/check
```

## Features

**Architecture**
- An elliptical glass gridshell (140 × 100 m, 41 m high). Its Voronoi cells
  come from a Poisson-disc layout with Lloyd relaxation, and they get smaller
  toward the crown.
- Ceramic-frit shading panels are dithered over the crown, and LED nodes sit at
  every joint.
- A glass facade band, an entrance canopy, and six white dendriform (tree-like)
  columns.
- A 12 m high skywalk loop with a timber deck, glass balustrades and LED
  handrails.

**Water**
- A floating island of eroded, stratified rock: dipping ledges, crags,
  secondary hanging spires, moss on the ledges, water stains, aerial roots, and
  thin luminous fissures that glow at night.
- Seven ballistic waterfalls. Each starts as a smooth sheet at the lip, then
  splits into fingers and travelling clumps of aerated water, with frayed edges
  and shed droplets.
- A planar-reflection lagoon with ripples, impact rings, foam, sun glint and
  caustics.
- A stepped cascade down the terraces, splash spray, and volumetric mist.

**Planting**
- Palms, broadleaf canopy trees and blossom trees.
- Tree ferns with fibrous, scarred trunks and a skirt of dead fronds.
- Bananas with wind-torn leaves, and clumping bamboo.
- Monstera and alocasia, ferns, flowering shrubs in colour drifts, grasses and
  papyrus.
- Hanging vines, water lilies and lotus.
- A living green wall on the terrace faces.

**Landscape**
- The conservatory sits in parkland, ringed by a moat. Beyond it, rolling
  forest rises to ridged mountains with aerial perspective.

**Life**
- Butterflies with procedural flight, fireflies at night, and dust motes that
  catch the sun.

**Light**
- A physically based sun and sky with four moods: dawn, midday, golden hour and
  night (moon, stars and architectural lighting).
- Image-based lighting captured from the interior.
- 4096² soft shadows.

**Post-processing**
- An HDR pipeline with ray-marched volumetric light shafts through the
  shadow map.
- Height fog and waterfall mist, with a depth-aware upsample.
- Bloom and AgX tone mapping with a punchy look.
- Split-tone grading, vignette, film grain and subtle chromatic aberration.

**Interaction**
- Orbit, zoom and pan, with seven curated viewpoints that also work as URL
  hashes (`#lagoon`, `#isle`, …).
- A cinematic tour, smooth time-of-day transitions and live quality presets.
- One-click 3840 × 2160 still capture.

## Controls

| Action | Input |
|---|---|
| Look around | drag (touch: one finger) |
| Zoom | scroll / pinch |
| Pan | right-drag / two fingers |
| Viewpoints | <kbd>1</kbd>–<kbd>7</kbd> or the chips at the bottom |
| Cinematic tour | <kbd>T</kbd> |
| 4K still (3840 × 2160 PNG) | <kbd>P</kbd> |
| Hide interface | <kbd>H</kbd> |

URL options:

- `?q=low|high|ultra` sets the quality.
- `?t=dawn|day|golden|night` sets the starting time of day.
- `#arrival|lagoon|skywalk|isle|terraces|canopy|exterior` sets the starting
  viewpoint.

## Open it

**Live:** [huggingface.co/spaces/Rayexy/lumen-grove](https://huggingface.co/spaces/Rayexy/lumen-grove)
(full screen: [rayexy-lumen-grove.static.hf.space](https://rayexy-lumen-grove.static.hf.space)).

To run it offline, use the single file below. It needs no install and no server.

1. Download [`standalone/Lumen-Grove.html`](standalone/Lumen-Grove.html). On
   GitHub, open the file and use **Download raw file**.
2. Double-click the file to open it in Chrome, Edge, Firefox or Safari.

It is a single 0.8 MB file that works offline.

The same file is also in [`docs/index.html`](docs/index.html), ready for GitHub
Pages. To host it, go to the repository's **Settings → Pages** and choose this
branch and the `/docs` folder.

## Run it from source

```bash
npm install
npm run dev               # http://localhost:5173
npm run build             # static bundle in dist/
npm run build:standalone  # single-file build: standalone/ and docs/
```

You need a browser with WebGL 2. Phones and small touch screens start on the
**Fast** preset automatically.

## How it is built

```
src/
  main.js              app: build sequence, viewpoints, tour, time of day, quality, 4K capture
  core/
    config.js          site dimensions, roof and lagoon shapes (shared by JS and GLSL)
    rng.js             seeded RNG, simplex noise, fbm, spatial hash
    glsl.js            shared GLSL noise / voronoi / bump helpers
    geom.js            tubes, fronds, leaf blades, cards, merging
    materials.js       foliage material: world-space wind, translucency, night uplight
    textures.js        canvas-painted leaf, bark, water and sprite textures
  world/
    terrain.js         path network, terraced mountain, lagoon basin, procedural ground shader
    roof.js            Voronoi gridshell, frit panels, facade, glass material
    structures.js      dendriform columns, skywalk, floating island, exterior parkland
    water.js           waterfalls, lagoon reflector, cascade, spray, stone coping
    flora.js           all planting (instanced batches) and rocks
    life.js            butterflies, fireflies, dust motes
  render/
    sky.js             sky model, sun/moon, time-of-day presets
    pipeline.js        HDR render graph: scene → volumetrics → blur → composite → bloom → grade
```

The render pipeline draws the scene into a multisampled half-float target with
a depth texture. It then ray-marches a volumetric pass at half resolution: sun
visibility comes from the directional shadow map, and density from height fog
plus waterfall mist. That pass is blurred with depth awareness and upsampled
with a joint-bilateral filter, then composited over the scene. Bloom comes
next, and the last pass applies the AgX tone mapping and grading.

Built with [three.js](https://threejs.org) and [Vite](https://vite.dev).
