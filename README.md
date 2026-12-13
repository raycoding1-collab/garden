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
the terrain, around 20,000 plants, the water and the textures. The scene uses
no 3D models and no image files; the stills and the film on the website are
renders of it.

**Visit it:** [rayexy-lumen-grove.static.hf.space](https://rayexy-lumen-grove.static.hf.space)
(also on [Hugging Face](https://huggingface.co/spaces/Rayexy/lumen-grove)). It is a moving website
built around the live scene: scroll, and the camera travels through the conservatory (see
[The website](#the-website)).

![Arrival at golden hour](renders/01-arrival-golden.jpg)

| | |
|---|---|
| ![The lagoon](renders/02-lagoon.jpg) | ![The floating isle](renders/03-floating-isle.jpg) |
| ![Skywalk](renders/04-skywalk.jpg) | ![Canopy](renders/05-canopy.jpg) |
| ![Dawn](renders/06-dawn.jpg) | ![Night](renders/07-night.jpg) |
| ![Exterior](renders/08-exterior.jpg) | ![Beneath the island](renders/09-island-underside.jpg) |

The full-resolution 3840 × 2160 renders are in [`renders/`](renders).

**Watch the film:** [`film/lumen-grove-1080p.mp4`](film/lumen-grove-1080p.mp4), 107 seconds from first light to night, with an original synthesized soundtrack (see [The film](#the-film)).

## The website

The site is a scroll-driven journey through the live 3D scene, from first light
outside the dome to night, followed by the film and a free-exploration mode.

| Chapter | Camera move (from the film's shot list) | Light |
|---|---|---|
| Lumen Grove | Crane down over the parkland to the dome | Dawn |
| 01 Arrival | Tilt up past the banana leaves to the island | Golden hour |
| 02 The Lagoon | Over the pier's rail, skimming the water between two falls | Golden hour, backlit |
| 03 The Falls | Crane up beside the widest fall | Golden hour |
| 04 Beneath the Island | Straight up under the island, slowly rolling | Golden hour |
| 05 The Skywalk | Walking the skywalk as the falls slide past | Golden hour |
| 06 The Hall | High over the lagoon | Golden hour |
| 07 Dusk | Golden hour into night, following the scroll | Golden hour → night |
| 08 Night | Gliding over the glowing lagoon | Night |
| 09 The Glowing Isle | Under the island's glowing fissures | Night |
| 10 Farewell | Back out through the centre of a glass cell to the dome under the stars | Night |
| Step inside | The floating isle from the beds; enter free exploration | Golden hour |

How it moves:

- **Scrolling plays the camera move.** Each chapter plays one of the film's
  camera moves (`src/film/shots.js`) as you scroll through it. These paths were
  already checked for clearance and line of sight. The scroll position is
  smoothed into a gliding camera, so wheel steps and touch flings never jerk it.
  With the mouse, the gaze follows the cursor a little, and a still page keeps
  breathing slowly.
- **Switching perspective is a dissolve, never a fly-through.** When the chapter
  changes (by scrolling, the chapter rail, the menu or a link), the frame on
  screen is kept and dissolves into the new view. A second switch in the middle
  of a dissolve starts from the blended frame, so nothing ever pops.
- **Play** scrolls the whole story hands-free, each chapter at its shot's own
  pace. Any scroll, touch or key hands control back.
- **Stills stand in for the live scene.** Every chapter has a still rendered
  offline from the exact pose the chapter opens on (`site/media/posters/`). The
  stills show while the scene loads, while the graphics recover from a lost
  context, and on devices without WebGL 2. The page can be read and scrolled
  from the first second.
- **The film** loads only when its section approaches. Large screens on good
  connections get the 1080p master and everything else gets a 720p version.
  The 3D rendering pauses while the film or the footer covers the screen.
- **Explore** hands you the camera: orbit, zoom and pan; seven viewpoints (each
  a dissolve followed by a gentle settle); dawn, midday, golden hour and night
  (2.6 s transitions that can be interrupted without a jump); and a 4K still.
- **Addresses follow the story.** The URL hash follows the chapter (`#lagoon`,
  `#dusk`, …), so any moment can be shared. The old viewpoint links
  (`#terraces`, `#canopy`, `#exterior`) open free exploration there.

### Quality on every device

The site opens at the best quality each device can sustain. It decides this from
measured limits and a benchmark, not from the user agent, and then protects the
frame rate while it runs.

1. **Device limits, before any allocation** (`src/engine/caps.js`):
   - `MAX_TEXTURE_SIZE`, `MAX_RENDERBUFFER_SIZE`, `MAX_SAMPLES` and
     `MAX_VIEWPORT_DIMS`.
   - `EXT_color_buffer_float` / `EXT_color_buffer_half_float`,
     `EXT_float_blend`, `KHR_parallel_shader_compile` and
     `EXT_disjoint_timer_query_webgl2`.
   - The GPU name (`WEBGL_debug_renderer_info`), `deviceMemory` and
     `hardwareConcurrency`.

   The 4096² shadow map, the MSAA samples and every HDR target are clamped to
   these limits. Without renderable float targets, the pipeline falls back to
   8-bit targets (no bloom, no captured lighting) instead of failing.
2. **A GPU memory budget.** The budget is 380 MB to 1.2 GB depending on the
   memory class; touch devices that don't report memory, such as iPhones, are
   treated as 4 GB. The bytes of every render target are counted per pixel
   (multisampled scene, resolve, depth, volumetrics, bloom chain, reflection,
   canvas and dissolve snapshots). The internal resolution is capped so that
   everything fits; the device pixel ratio is capped at 2.
3. **A benchmark while the loader is up.** Real frames are timed at two
   resolutions and fitted to *cost = a + b·pixels*. The site then opens at the
   best step of the quality ladder that fits the frame budget: 60 fps, or an
   even 30 fps cadence if even the lowest step cannot hold 60.
4. **Adaptive quality with hysteresis** (`src/engine/quality.js`):
   - It steps down quickly when frames are missed (or when the GPU timer says
     the budget is tight), and two steps at once when most frames are missed.
   - It probes back up only after a long steady run. A probe that fails at once
     doubles the wait before the next one, so it never oscillates.
   - The ladder lowers the internal resolution in 6–9 % steps first. Then it
     trims the volumetric samples (64 → 22) and the water's motion samples
     (4 → 2). Only at the bottom does it lower MSAA and refresh the shadow map
     every second frame.
   - The grade, grain and vignette always run at the output resolution, and the
     upscale is sharpened, so the look stays the same.
   - Nothing on the ladder recompiles a shader: the volumetric step count is a
     uniform.

The rest of the engine is built to avoid hitches, crashes and memory spikes:

- **Smooth water and motion.** The frame clock (`src/engine/clock.js`) estimates
  the display's refresh rate and snaps every animation step to whole refresh
  periods. Timestamp jitter never reaches the animation, a dropped frame
  advances exactly two periods, and a background tab or a long task advances one
  frame instead of jumping. On 120 Hz screens the scene renders every second
  refresh, at an even 60 fps. The waterfalls integrate their flow over each
  frame's interval inside their shader (4 samples), so consecutive frames join
  up and the falls never strobe.
- **No hitches when switching.** While the loader is up, the engine:
  - compiles every material in parallel, with and without an environment map
    (`compileAsync`, `KHR_parallel_shader_compile`);
  - captures the image-based lighting for all four times of day, each from no
    environment plus two bounces, so the lighting never depends on history;
  - visits every chapter's start and middle pose once, which uploads every
    mesh and texture and compiles the shadow, post-processing and dissolve
    programs.

  Changing the time of day blends the prepared lighting maps on the GPU; it
  never captures again.
- **Less work per frame.** The park trees outside and the big planting batches
  are split into spatial chunks, so the main view, the lagoon reflection and the
  sun's shadow pass each draw only what they can see. Time-of-day blending and
  the frame loop allocate nothing per frame.
- **The page always responds.** The world is built in slices that hand control
  back to the browser about every 40 ms. Scrolling and reading work from the
  first paint, and the loader shows real progress.
- **Recovery from a lost GPU.** When the browser takes the GPU away
  (`webglcontextlost`), the stills take over. On `webglcontextrestored`, the
  engine recompiles, recaptures the lighting and resumes at the same chapter,
  camera and time. If the context never comes back, it offers a reload.
- **Memory on phones.** The site fits iOS Safari's tab limit with a wide
  margin: it caps the device pixel ratio at 2, gives the 4096² shadow map an R8
  colour attachment instead of RGBA8 (16 MB instead of 64 MB), and spends no
  per-pixel memory on a depth buffer for the canvas.

### Device support and testing

The site runs in any browser with WebGL 2: current Chrome, Edge, Firefox and
Safari (iOS 15 and later) on phones, tablets and desktops. It has notches and
safe areas, orientation changes, touch and reduced motion covered. With reduced
motion, each chapter holds a still view and moves between chapters only by
dissolves. Without WebGL 2, the page shows the rendered stills and the film.

**What was tested.** The tests ran in headless Chromium with SwiftShader, through the
scripts in `scripts/site/`. There was no GPU, so real frame rates could not be measured; everything that can be
measured without one was.

- **Devices.** Playwright device descriptors with spoofed GPU limits (renderer
  string, `MAX_SAMPLES`, `MAX_TEXTURE_SIZE`, `deviceMemory`, removed
  extensions):
  - iPhone 14 Pro (Apple GPU, memory not reported), Pixel 7 (Mali-G710, 8 GB),
    Galaxy S8 (Adreno 540, 2 GB, 2× MSAA, 4096 textures) and iPad Pro 11;
  - desktop 1920 × 1080 (RTX 3060) and a low-end laptop at 1366 × 768 (UHD 620,
    4 GB);
  - a GPU without renderable float targets, and a browser without WebGL 2.

  For each profile the test checks the load, the quality chosen, the GPU memory
  against the budget, screenshots of every kind of section, explore mode with a
  touch or mouse drag, the film section (the 3D pauses beneath it), the
  orientation change and console errors. **Result:** no errors on any profile,
  and no shader compiled after loading while switching perspectives. Every
  layout was checked at eight sizes, from 320 × 568 to 2560 × 1440 including
  landscape phones, with no horizontal overflow.
- **GPU memory at the top quality step,** counted target by target:

  | Device | Output | Internal | Render targets | Total (incl. shadow, lighting, geometry, textures) | Budget |
  |---|---|---|---|---|---|
  | iPhone 14 Pro | 786×1320 | 786×1320 | 81 MB | 269 MB | 620 MB |
  | Galaxy S8 (2 GB) | 720×1480 | 720×1480 | 59 MB | 248 MB | 380 MB |
  | Pixel 7 | 824×1678 | 824×1678 | 109 MB | 303 MB | 1200 MB |
  | iPad Pro 11 | 1668×2388 | 1668×2388 | 313 MB | 557 MB | 620 MB |
  | Laptop 1366 × 768 | 1366×768 | 1366×768 | 82 MB | 271 MB | 760 MB |
  | Desktop 1080p | 1920×1080 | 1920×1080 | 163 MB | 371 MB | 1200 MB |
  | Desktop 1440p at DPR 2 | 2560×1440 | 2560×1440 | 289 MB | 528 MB | 1200 MB |

- **Stress** (`stress.cjs`):
  - **Rapid switching:** 80 chapter jumps at 20–250 ms intervals, interrupting
    dissolves; 12 rounds of entering explore, changing viewpoints and
    interrupting time-of-day transitions part-way. Shader programs and
    geometries stayed constant, the camera stayed finite and there were no
    errors.
  - **Context loss:** the WebGL context was lost and restored twice, the second
    time during a dissolve. Both times the stills and a notice took over, and
    the page came back on the same chapter and time with a fully lit frame.
  - **Long session:** 300 switches and time changes added 0.06 MB of heap, with
    no new programs, geometries or textures.
- **Main-thread cost and allocations per frame.** The lagoon reflection is
  rendered at the top level instead of nested inside the main pass, and in the
  same page that brings the JavaScript and WebGL submission time of a frame from
  7.0 ms to 4.7 ms. Allocations while gliding through the dusk chapter, where the
  time of day changes every frame, fall from about 640 KB to about 210 KB per
  frame, all of it short-lived and inside three.js's own draw path. The site's
  own per-frame code (camera, time-of-day blending, quality control) allocates
  nothing.
- **Waterfall smoothness** (`water.cjs`):
  - Consecutive 60 fps frames of the widest fall, close up, were compared with a
    32-sample reference.
  - The live shutter integration removes 94 % of the frame-to-frame
    strobing (74 % with the 2 samples of the lowest steps).
  - It is 17× closer to the reference than instantaneous shading.
- **Unit tests** (`unit.mjs`):
  - The frame clock gives an exactly regular step under ±1.5 ms jitter, two
    steps for a dropped frame and one frame after a 5 s gap. It renders every
    second refresh at 120 Hz and keeps an even 30 fps cadence.
  - The quality controller settles without oscillating and recovers to the best
    sustainable step.
- **Slow network** (`network.cjs`, 1.6 Mbit/s with 150 ms latency, on a phone):
  - Text appears at about 0.25 s and the first still at about 2.5 s.
  - Progress advances in about 60 monotonic steps.
  - The world build hands control back to the page throughout; its longest
    blocking slice was about 230 ms (the canvas-painted path mask).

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
- 4096² soft shadows (clamped to what the device supports).

**Post-processing**
- An HDR pipeline with ray-marched volumetric light shafts through the
  shadow map.
- Height fog and waterfall mist, with a depth-aware upsample.
- Bloom and AgX tone mapping with a punchy look.
- Split-tone grading, vignette, film grain and subtle chromatic aberration.

**Interaction**
- A scroll-driven story through eleven perspectives from the film, with
  dissolves between them, hands-free **Play**, and a time of day that follows the
  story.
- Free exploration: orbit, zoom and pan, seven viewpoints, smooth time-of-day
  transitions and a still of up to 3840 × 2160.
- Quality that adapts to the device without changing the look (see
  [Quality on every device](#quality-on-every-device)).

## Controls

In the story:

| Action | Input |
|---|---|
| Travel through the conservatory | scroll / swipe |
| Jump to a chapter | the chapter rail (right) or the menu |
| Hands-free journey | **Play** in the header |
| Free exploration | **Explore** in the header, or **Enter the conservatory** |

In free exploration:

| Action | Input |
|---|---|
| Look around | drag (touch: one finger) |
| Zoom | scroll / pinch |
| Pan | right-drag / two fingers |
| Viewpoints | <kbd>1</kbd>–<kbd>7</kbd> or the chips at the bottom |
| Time of day | the buttons at the bottom |
| 4K still (up to 3840 × 2160 PNG, sized to the device's memory) | <kbd>P</kbd> |
| Hide interface | <kbd>H</kbd> |
| Back to the story | <kbd>Esc</kbd> |

URL options:

- `#lagoon`, `#dusk`, `#farewell` and so on open at a chapter; `#film` opens at
  the film.
- `#terraces`, `#canopy` and `#exterior` open free exploration at that
  viewpoint.
- `?q=max|ultra|high|low` fixes a quality step instead of adapting.

## Open it

**Live:** [rayexy-lumen-grove.static.hf.space](https://rayexy-lumen-grove.static.hf.space)
(the [Hugging Face Space](https://huggingface.co/spaces/Rayexy/lumen-grove) page embeds it).

The Space holds a small loader page (`web/space/index.html`, written by
`scripts/space.mjs`). It shows the first still with real progress while it
fetches the single-file build `docs/index.html` from this repository at a
pinned commit, then hands the page over to it. The stills and the film are
fetched from the repository at a pinned commit too (`src/site/media.js`), so a
published page never changes under its visitors.

To run it offline, use the single file below. It needs no install and no server.

1. Download [`standalone/Lumen-Grove.html`](standalone/Lumen-Grove.html). On
   GitHub, open the file and use **Download raw file**.
2. Double-click the file to open it in Chrome, Edge, Firefox or Safari.

The live scene works offline; the stills and the film need a connection.

The same file is also in [`docs/index.html`](docs/index.html), ready for GitHub
Pages. To host it, go to the repository's **Settings → Pages** and choose this
branch and the `/docs` folder.

## Run it from source

```bash
npm install
npm run dev               # http://localhost:5173
npm run build             # static bundle in dist/ (one script)
npm run build:standalone  # single-file build: standalone/ and docs/
```

You need a browser with WebGL 2.

Tests (headless Chromium with SwiftShader, the preinstalled Playwright):

```bash
node scripts/site/unit.mjs                                   # frame clock, quality controller
npx vite build && npx vite preview --port 4173 &
export NODE_PATH=$(npm root -g)
node scripts/site/devices.cjs --out shots                    # device profiles and screenshots
node scripts/site/stress.cjs --out stress                    # switching, context loss, leaks, allocations
node scripts/site/water.cjs --out water                      # waterfall smoothness
node scripts/site/network.cjs --kbps 1600                    # slow network
```

To render the chapter stills again, start the film preview (see [The film](#the-film)) and run
`node scripts/site/posters.cjs --out site/media/posters/raw`.

## How it is built

```
index.html             the website: story chapters, film, explore interface (HTML + CSS)
src/
  main.js              engine: build sequence, sizes and memory, time of day, quality, warm-up,
                       benchmark, frame loop, context-loss recovery, 4K capture (window.__app)
  engine/
    caps.js            GPU and device limits, memory budget, bytes per pixel
    clock.js           frame clock: refresh-rate estimate, snapped steps, frame pacing
    quality.js         quality ladder, adaptive controller, benchmark model, GPU timer
    env.js             image-based lighting per time of day, blended on the GPU
    cull.js            spatial chunks for instanced batches (frustum culling)
  site/
    index.js           scroll director, dissolves, stills, rail and menu, Play, explore, film
    chapters.js        chapters: the film's camera moves and times of day
    media.js           pinned URLs of the stills and the film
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
    water.js           waterfalls (with shutter integration), lagoon reflector, cascade, spray
    flora.js           all planting (instanced batches) and rocks
    life.js            butterflies, fireflies, dust motes
  render/
    sky.js             sky model, sun/moon, time-of-day presets and blending
    pipeline.js        HDR render graph: scene → volumetrics → blur → composite → bloom → grade
  film/                offline film renderer (film.html)
site/media/            chapter stills, web versions of the film, film poster
scripts/site/          website tests and the still renderer
```

The render pipeline draws the scene into a multisampled half-float target with
a depth texture, at an internal resolution that the quality controller adapts. It then ray-marches a volumetric pass at half resolution: sun
visibility comes from the directional shadow map, and density from height fog
plus waterfall mist. That pass is blurred with depth awareness and upsampled
with a joint-bilateral filter, then composited over the scene. Bloom comes
next. The last pass runs at the output resolution: it applies the AgX tone
mapping and grading, sharpens when the internal resolution is lower, and mixes
in the dissolve snapshot during a change of perspective.

Built with [three.js](https://threejs.org) and [Vite](https://vite.dev).
