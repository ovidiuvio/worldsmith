# Worldsmith architecture and module contracts

Real-time procedural generator for 101 planet types (29 of them derived from another type), with moon systems (section 13). Raw **WebGL2** (GLSL ES 3.00), **no
dependencies**, classic `<script>` files sharing the `window.WS` namespace so it runs from `file://`.
`node build.mjs` bundles everything into `dist/worldsmith.html`.

## 0. Ground rules for contributors

* `index.html` loads every file, in order. A new file needs one `<script>` line in the right section.
* Each file is `(function () { 'use strict'; const WS = window.WS; ... })();` and publishes through `WS.*`.
  No other globals, no ES module syntax, no network access, no external assets (everything is procedural). The one exception is
  recorded music (section 9), the soundtrack in `music/soundtrack/` and your own: `tools/pack-music.mjs` turns files into
  script chunks.
* Shared core files (`src/core/*`, `src/shaders/common.js`, `src/render/engine.js`, `src/main.js`,
  `src/gen/spec.js`, `src/gen/types.js`) are used by everything: keep changes to them small and backward compatible.
* Determinism: all randomness comes from `spec` + `WS.core.rng` (never `Math.random()` or `Date.now()` in
  generation code). Shader seeds derive from `spec.noiseSeed`.
* Verify visually with the harness (section 7). A feature that has not been seen in a screenshot is not done.
* GLSL ES 3.00 traps: reserved words include `sample`, `filter`, `common`, `input`, `output`, `half`, `active`,
  `patch`, `partition`, `smooth`, `flat`; no implicit int→float; array indices of samplers must be constant;
  max **16** texture units per shader; keep uniform arrays modest (use data textures for long lists); ANGLE/Metal/FXC
  compiles big loops slowly — prefer `#define` shader variants over giant runtime branches and use `uZero` (`for (int i = uZero; i < N; i++)`) on nested non-array loops to prevent FXC unrolling blowups.
* **Automated render passes manager** (`WS.core.Passes`, `src/core/passes.js`): pure plan builders (`terrestrialPlan`, `cosmosSkyPlan`, `ringworldPlan`) + `Manager` that schedules minimal `#define` shader variants via `glu.screenSchedule`, promotes ready programs without black frames, and degrades optional passes (e.g. close-up detail, aurora) to fallbacks on compile error or timeout. A timeout only stops waiting: the driver keeps compiling, so heavy optional variants (close-up) are scheduled only when needed (camera near), never eagerly.
* **Cross-platform shader check**: `node tools/shader-check.mjs` compiles and links all representative terrestrial and sky shader variants in headless Chrome/Edge.
* **Slow shader compilers** (`glu.slowCompiler`: Direct3D, which every browser on Windows uses, and software renderers;
  `?passes=split|single` overrides). FXC inlines every call and its time grows far faster than the code: ~2 s for 20k
  tokens of inlined size, minutes for 60k. For these compilers the terrain bake (elevation, surface, clouds) runs as
  **pass chains** (`WS.core.Passes.Chain`: per tile, float32 scratch arrays carry the context and the running state from
  pass to pass) and the noise corners are a loop (`#define NOISE_LOOP`). Other GPUs compile the single programs with the
  written-out noise, so their output is unchanged to the bit. The chains are cut from the single shaders at their section
  comments (`T.elevationChain`, `T.surfaceChain`, `T.cloudChain`), so keep those comments when editing.
* **Size budget** (`src/core/shader-cost.js`, `test/shader-budget.test.mjs`): every chain pass must stay under
  `shaderCost.BUDGET.max` inlined tokens; the few programs still over it are listed there with a ceiling.
* **Bit-exactness** (`node tools/bake-diff.mjs`): bakes worlds with `HEAD` and with the working tree and compares every
  map texel. `--current-query passes=split` compares the slow-compiler path against the single programs.

## 1. Core APIs

* `WS.core.rng.create(seed)` → `{next, range(a,b), int(a,b), chance(p), pick(arr), weighted(pairs), gauss, jitter, unitVector, fork(label)}`; `hashString`.
* `WS.core.math` → `clamp, lerp, smoothstep, DEG, v3.{add,sub,scale,mul,dot,cross,len,normalize,lerp,rotate,fromAzEl,perp}`,
  `m3.{identity,rotX,rotY,rotZ,axisAngle,mul,transpose,apply,fromColumns}` (column-major),
  `m4.{perspective,ortho,lookAt,mul,compose,translation,scaling,fromMat3,invert}`, `cubeDir(face,s,t)`, `dirToCube(d)`.
* `WS.core.color` → `hex('#aabbcc')` (returns **linear** RGB), `toHex, mix, scale, luma, blackbody(K)`.
* `WS.core.geometry` → mesh builders (`surface, icosphere, torus, cylinder, box, annulus, merge, transform, tag, computeNormals, upload(glu, geom, instanceAttrs)`).
  Attribute locations: 0 position, 1 normal, 2 uv, 3 extra(vec4), instanced attributes from 4.
* GL layer (`ctx.glu`, class in `src/core/gl.js`):
  * `glu.screen(fragmentSrc, {defines, name})`, `glu.program(vs, fs, {defines, name})` — sources WITHOUT `#version`;
    the header, precision and `#define`s are prepended; `#include "chunk"` pulls from `WS.glsl`. Programs are cached by
    source (never dispose them yourself). `glu.compileAll([p...])` awaits parallel compilation.
  * `prog.use().set({uName: number | array | Float32Array | Texture})`. **After switching programs call `use()` and set
    every sampler again** (use() binds placeholders to all sampler units to prevent feedback loops).
    Unknown uniform names are ignored. `uniform` arrays are set with flat arrays.
  * `glu.texture2D({width,height,format,mipmaps,filter,wrap,data})`, `glu.textureCube({size,format,mipmaps})`.
    Formats: `r8 rg8 rgba8 srgb8a8 rgb10a2 r11g11b10f r16f rg16f rgba16f r32f rg32f rgba32f depth24`.
    `tex.upload(data,{face,level})`, `tex.generateMipmaps()`, `tex.dispose()`.
  * `glu.framebuffer([tex...], {face, level, depth})` binds (and caches) an FBO and sets the viewport.
    `glu.bindScreen(w,h)`, `glu.depthBuffer(w,h)`, `glu.readFloat(tex,{face})` (RGBA floats), `glu.readBytes`.
  * `glu.drawFullscreen()` (vertex shader gives `out vec2 vUv`), `glu.blend(mode)` with
    `none|alpha|premultiplied|additive|transmit|max|min`, `glu.depth(test, write)`, `glu.resetState()`.
  * `glu.mesh({attributes:[{loc,data,size,type,divisor,normalized,integer,stride,offset,buffer}], indices, mode})` → `{draw(instances), dispose()}`.
  * `glu.bakeCube({queue, owner, program, targets:[cubeTextures], uniforms, tile, cost, onDone})` queues a tiled
    cube-map render. Bake shaders declare `uniform int uFace; uniform float uFaceSize;` and compute
    `vec3 dir = cubeDir(uFace, gl_FragCoord.xy / uFaceSize);` (`#include "cube"`). Outputs: `layout(location = i) out ...`.
  * `ctx.queue` (TaskQueue): `push(fn, {cost, owner, barrier})`, `clear(owner)`, `pending(owner)`; the engine pumps it
    once per frame, paced by GPU fences. `cost` 1 ≈ one 512² tile of a heavy noise shader. The budget grows while pumps
    still come within `frameTarget` ms of each other and shrinks when they come much later (not a fixed frame-rate test,
    which a slow frame could never pass). The engine sets 100 ms, or 33 ms while the camera is steered, and while a bake
    runs and nobody steers or records it redraws at most every 90 ms, so frames do not queue up ahead of the bake.
* GLSL chunks (`src/shaders/common.js`): `common` (saturate, remap, smin/smax…), `hash` (pcg3d, hash3(ivec3,seed)),
  `noise` (`gnoise(p,seed)`, `gnoised` → vec4(value, gradient), `fbm(p,oct,gain,seed)`, `fbmAA(...,footprint)`,
  `ridged`, `fbmEroded`, `billow`, `noiseVec`, `fbmVec`, `curlSphere`, `worley` → (F1,F2,id,id2), `voronoiBorder`),
  `color` (sRGB<->linear, luma, `blackbodyChroma(T)`, `incandescence(T)`), `intersect` (raySphere, rayEllipsoid,
  rayPlane, rayCylinderY, rayBox, `sphereCoverage`), `cube`, `frame` (below), `dither` (`ign`), `pbr` (GGX `brdf`).

## 2. Spec

`WS.gen.createSpec(typeId, seed, overrides)` → deterministic, JSON-serialisable object. Order: base → all
`WS.gen.familyDefaults(family, fn(spec,rng))` → `WS.gen.preset(typeId, fn(spec,rng))` → `WS.gen.derive` recipe (derived
types) → `WS.gen.referenceHook` → look (`WS.gen.look`) + overrides (sanitized before anything is merged into them) →
`WS.gen.finalizer(fn(spec, rng, given, own))` → overrides again → `WS.gen.lookHook` → last finalizers. `given` is the
look and the user's overrides together, `own` the user's alone (test "did the user change this?" against `own`). A
look's palette is where the colourway starts: once the user turns a colourway control, its result stands. Overrides
never carry `typeId`, `baseType`, `derivedType` or `family`. Base fields: `typeId, typeName, category, description, family, seed,
noiseSeed, name, star{temperature,intensity,azimuth,elevation (deg),angularRadius (rad),color (linear),visible},
camera{distance,yaw,pitch,fov(deg),minDistance,maxDistance,surfaceRadius}, display{exposure,bloom,rotationSpeed
(rad/s),axialTilt,spin,tidallyLocked}, sky{kind,seed,layers,cosmos,nebula,starDensity,milkyWay,tint}, physical{}, game{}`.
Colours in specs are linear RGB arrays (author with `WS.core.color.hex`). Presets must use their `rng` so each seed
gives a visibly different but believable world of that type.

## 3. Renderer families

```js
WS.registerFamily('id', { async create(ctx, spec) -> instance });
// ctx = { engine, glu, gl, queue, quality (live), settings }
instance = {
  progress,            // number 0..1 (getter ok)
  isReady(),           // something presentable can be drawn (engine then swaps it in)
  isComplete(),        // full quality reached (screenshots wait for this)
  update(dt),          // every frame; advance bakes (queue tasks with {owner: instance})
  render(frame),       // see below
  rotation(time, sunDir),   // optional mat3 object->world override
  cameraDefaults(),         // optional {distance,yaw,pitch,fov,minDistance,maxDistance,surfaceRadius,target,near,far,pan}
  onSpecChange(spec, paths),// optional; return true if applied live (then read the new spec), false -> rebuild
  controls(),               // optional UI sliders: [{path,label,group,min,max,step}] | {path,label,group,type:'toggle'|'select'|'color',options}
  getMaps(),                // optional, for export: [{name, texture (cube or 2d), kind:'color'|'data'|'height'|'normal'}]
  needsRedraw,              // set true when textures/state changed while still; never set it every frame
  dispose(),                // free textures/meshes/buffers (not programs)
}
```

**render(frame)**: the HDR colour (RGBA16F) + depth target is bound and already contains the sky. Convention:
`out vec4(radiance, transmittance)` with `glu.blend('transmit')` → `final = radiance + background*transmittance`
(opaque surface: alpha 0; empty space: discard or (0,0,0,1)). If you render into your own buffers first, call
`frame.bindTarget()` before compositing. Depth is cleared to 1; when mixing meshes and ray tracing write
`gl_FragDepth = worldToDepth(p)`. `frame` = `{glu, gl, quality, spec, time, dt, width, height, dynamicResolution, engineScale,
camera{pos,forward,right,up,fovY,tanHalfFov,aspect,near,far,view,proj,viewProj,invViewProj,distance,target}, sunDir,
sunColor, sunAngularRadius, rotation, invRotation, accumIndex, uniforms, bindTarget()}`. `dynamicResolution` is true
when the engine draws a live moving frame below full size; a renderer that also downscales must combine the two (see
`engineScale`). `engineScale` is that frame's size as a fraction of the full size (1 when not reduced). A renderer
that also reduces moving frames should cap its internal scale at `min(1, own / engineScale)`, so the traced size never
exceeds the level 0 size, and may expose `movingScale(engineScale)` returning the resulting fraction of the full size
so the governor can tell which levels really reduce the traced picture before giving up on a reduction. The target size
can change between frames. `frame.uniforms`
matches `#include "frame"`: `uCamPos,uCamRight,uCamUp,uCamForward,uTanHalfFov,uAspect,uResolution,uJitter,uViewProj,
uSunDir,uSunColor,uSunAngularRadius,uTime,uObjToWorld,uWorldToObj,uAccum`; helpers `cameraRay(gl_FragCoord.xy)`,
`pixelAngle()`, `worldToDepth(p)`.

**Still images are supersampled**: when nothing changes the engine renders up to `quality.aaFrames` frames with
sub-pixel jitter and averages them. Use `uAccum` to vary stochastic dithering between those frames. Time is frozen
in screenshot mode, so animation must be a pure function of `uTime`.

**World & light units**: main body radius = 1 at the origin, +Y up. `uSunColor` is the radiance of a white Lambert
surface facing the star (no 1/π anywhere); default magnitude ≈ star colour × `star.intensity`. Keep everything linear
HDR; the post stage does exposure, bloom and tonemapping. Space is black; any night-side fill light must be tiny
(≤0.01) and artistic.

**Quality** (`ctx.quality`): `cubeSize` (256/512/1024/2048), `previewSize`, `hydroSize`, `gasSize`, `marchSteps`,
`shadowSteps`, `atmoSteps`, `cloudDetail` (0..3), `meshDetail`, `maxPixels`, `aaFrames`.
Targets on an Apple M4 Max: 60 fps at 1440p for the default High quality; High bake of a terrestrial world ≲ 3 s with
a presentable preview in < 0.5 s.

## 4. Terrestrial worlds (76 types)

### 4.1 Files
`src/gen/terrain/features.js` (feature plugin registry), `defaults.js` (spec.terrain / climate / surface / ocean
generation params), `shaders-elevation.js`, `shaders-surface.js`, `shaders-clouds.js` (base cloud styles),
`cloud-systems.js` (composable weather systems, art-directed per type in `presets/zz-clouds.js`), `baker.js`,
`hydrology.js` (worker), `src/gen/features/*.js` (feature plugins per category), `src/gen/presets/*.js`,
`src/render/terrestrial/{defaults,atmosphere,rings,moons,renderer}.js` (render-time params: atmosphere, ocean optics,
cloud lighting, night lights, aurora, rings, moons).

### 4.2 Baked textures (cube maps, object-space direction lookup, full mip chains, size = quality.cubeSize)

| key | format | contents |
|---|---|---|
| `height` | r16f | visible surface elevation in **terrain units** (≈ −1.5…1.5), 0 = sea level. Open ocean stores the sea floor (negative). Inland water stores its water surface. |
| `normal` | rgb10a2 | object-space normal `n*0.5+0.5`, derived from the visible surface (max(h,0) where ocean is enabled) using `spec.terrain.heightScale` × any exaggeration the renderer also uses |
| `albedo` | srgb8a8 | rgb = linear base colour (hardware sRGB), a = roughness (linear) |
| `material` | rgba8 | r = open liquid (0..1: ocean, lakes, rivers, methane…), g = ice/snow, b = metalness, a = if r>0.5 inland water depth (0..1 ≈ 0..0.2 units) else feature mask (document your use) |
| `emissive` | r11f_g11f_b10f | linear radiance emitted day **and** night (lava, vents, glows) |
| `lights` | srgb8a8 | rgb = night-only artificial/biological light (cities, bioluminescence); a = animation phase id |
| `clouds` | rgba8 | r = low/mid cloud coverage density, g = high cirrus/haze streaks, b = storm intensity (lightning, darker base), a = cloud top height variation |

Textures may carry extra channels only as documented here; update this table if you change it.
Displaced surface radius = `1 + spec.terrain.heightScale * h_visible`. `spec.ocean.enabled` tells both baker and
renderer whether `h<0` is covered by liquid with its surface at radius 1.

### 4.3 Baker API (owned by the baking module, consumed by the renderer)
```js
const baker = new WS.gen.terrain.Baker(ctx, spec, owner);  // owner = renderer instance (for queue tasks)
baker.update();          // call each frame
baker.progress;          // 0..1
baker.previewReady;      // low-res textures available
baker.done;
baker.textures;          // {height, normal, albedo, material, emissive, lights, clouds}; swapped atomically
baker.version;           // increments whenever textures change
baker.info;              // {seaLevel, landFraction, lakeFraction, ...}
baker.dispose();
```
It must work for any terrestrial spec (other families may bake a base world, e.g. a broken planet).

### 4.4 Hydrology / erosion / climate worker (CPU)
`WS.gen.terrain.runHydrology(input)` → `Promise<output>`; runs inside a Web Worker built from a Blob (fall back to the
main thread if workers are unavailable). Arrays are transferred.
```
input  = { size: H, elevation: Float32Array(6*H*H),           // terrain units; index = f*H*H + y*H + x; texel direction
           params: {...} }                                    //   = cubeDir(f,(x+.5)/H,(y+.5)/H) (GL readPixels order)
output = { size: H, seaLevel,                                 // final height = elevation + delta - seaLevel
           delta: Float32Array(6*H*H),                        // erosion/deposition to ADD to input
           lake: Float32Array(6*H*H),                         // lake surface relative to sea level, or -10 = no lake
           flow: Float32Array(6*H*H),                         // normalised log discharge 0..1 (0 = no channel)
           temperature: Float32Array(6*H*H),                  // deg C at the final surface
           moisture: Float32Array(6*H*H),                     // effective precipitation 0..1
           rivers: Float32Array(n*8),                         // segments [ax,ay,az, bx,by,bz, widthA, widthB] (unit dirs, width in radians)
           stats: {landFraction, lakeFraction, meanTemperature, riverSegments} }
params = { seed, oceanCoverage (0..1 area fraction below sea level; null = no sea level shift), seaLevelBias,
           erosion {iterations, strength, thermal, talus, deposition}, rivers {enabled, density}, lakes {enabled},
           climate {tidallyLocked, substellar [x,y,z], axialTilt, equatorTemp, poleTemp, lapseRate (°C per terrain unit),
                    humidity 0..1, windStrength, itczWidth, orographic, noise} }
```
Unspecified params need sensible defaults inside the worker.

### 4.5 Feature plugins
The elevation and surface bake shaders accept plugins so category specialists can add dunes, craters, lineae, urban
grids, hive tissue, crystals… without editing the core shaders. The registry API is defined in
`docs/FEATURES.md` (written together with the baker). A spec enables plugins via `spec.terrain.features = [...]`.

## 5. Other families
`gas` (src/gen/gas/bake.js + src/render/gas/renderer.js), `ringworld`, `loom`, `dyson`
(src/render/mega/*), `asteroids`, `broken`, `shattered`, `crescent`, `shrouded` (src/render/special/*). Each renderer
file registers its family and its `familyDefaults`; the presets are in `src/gen/presets/{gas,mega-a,mega-b,debris,anomalies}.js`.
Terrestrial presets are grouped by theme in `src/gen/presets/{land,water,cold,volcanic,special}.js`, feature plugins in
`src/gen/features/`.
Scenes with their own star set `spec.star.visible = false` so the sky does not draw a second sun.

## 6. Engine, sky, post, UI

* **Engine** (`src/render/engine.js`): per frame: queue pump → instance.update → sky.render → instance.render →
  accumulate → post.render. Events: `loading(spec)`, `shown(spec)`, `progress(p)`, `settled(spec)`, `error(e)`.
  `engine.settings = {exposure, bloom, tonemap:'agx'|'aces'|'neutral', renderScale, dynamicResolution, animate,
  timeScale, sunAzimuth, sunElevation (deg or null), vignette, grain, flare}`; `engine.capture()` → PNG data URL.
  While something moves the engine may render below full size with fewer ray steps, then rescale the result to the
  full-size canvas with a sharpening filter. Two modes: moving camera (aims at 60 fps, never below 0.5 to 0.67 of the
  full width) and only time advancing or a dragged slider (aims at 30 fps, never below 0.75; large views start
  reduced). A still view is always full size and accumulates samples. Intervals over 400 ms are ignored unless two
  consecutive ones occur, which drops levels. Screenshot mode (`shot=1`), exports, thumbnails and `capture()` are
  always full size. `settings.dynamicResolution = false` turns the feature off. `engine.motion` is read-only state:
  `{active, mode: 'camera' | 'idle' | null, level, scale, size, budget}`.
* **Sky** `new WS.render.Sky(ctx)`; `configure(spec)` (called when a planet is shown or sky/star change);
  `render(frame)` draws the whole background including the sun disk/corona (skip when `spec.star.visible === false`). It has two pipelines: the classic sky in `src/render/sky.js` (one bake shader and
  hashed-cell stars) and the cosmos sky in `src/render/sky-cosmos.js` (the default), which composes the modules `galaxy`, `nebula`, `stars` and `lens` (`src/render/sky-{galaxy,nebula,stars,lens}.js`) into one
  cube plus a per-pixel star pass. `WS.gen.sky.mode(spec)` and `WS.gen.sky.describe(spec)` (`src/gen/sky-kinds.js`) read `spec.sky.kind` (`auto`, `classic`, `cosmos` or a vista id), `spec.sky.seed`,
  `spec.sky.layers` (a development filter) and `spec.sky.cosmos` (art direction laid over the vista's intent). The contract is `docs/SKY.md`.
* **Post** `new WS.render.Post(ctx)`; `render(hdrTexture, frame, {exposure, bloom, tonemap, animating, accumulated,
  output})` writes to the default framebuffer (same size as the HDR texture). Honour
  `frame.settings.vignette/grain/flare`. `opts.output` is a colour texture of the same size as the HDR texture; when
  given, post writes the finished picture there instead of the screen. Post also publishes its grain and dither code
  as the GLSL chunk `film`.
* **App** (`WS.app`, src/main.js): `show(type, seed, overrides)`, `setType`, `setSeed`, `randomize()`, `stepType(±1)`,
  `patch('dotted.path', value)`, `resetOverrides()`, `setQuality(id)`, `setSetting(name, value)`, `screenshot()`,
  `recordVideo({fps, width, height, longEdge, format})` (canvas-only MediaRecorder stream; `format` is `vp9`, `vp8`, `av1`, `h264`, `h265` or `mkv`; resolves to `{stop(), discard()}`);
  events `spec`, `settings`; `app.engine` for engine events; `app.cinema` is the cinematic director (section 8). **UI** exposes
  `WS.ui.init(app)` and builds into `#ui`. `recordVideo` also records the selected music (`music: false` for the picture alone).
* **Game data**: `WS.gen.planetName(rng, type)`; a finalizer fills `spec.physical` = `{radiusKm, massEarth, gravityG,
  dayHours, yearDays, meanTempC, minTempC, maxTempC, pressureBar, atmosphere:[{gas,pct}], waterPct, moons}` and
  `spec.game` = `{habitability (0..100), sizeClass, hazards:[..], resources:[{name,abundance 1..5}], summary}`.

## 7. Testing
```
node tools/shoot.mjs --url "index.html?shot=1&type=terran&seed=3" --out /abs/path/shot.png --width 1280 --height 800
node tools/shoot.mjs --batch jobs.json --keep-going --report report.json   # jobs: [{url,out,width,height,timeout,evalAfter}]
```
`SHOOT_TMP=<dir>` chooses where the temporary browser profile goes. The harness waits for `window.__ws.ready`
(complete bake + `aa` supersampling frames, default 8) or `window.__ws.fatal`, and prints console errors (shader logs).
URL parameters: `type, seed, q (low|medium|high|ultra), ui=0, shot=1, yaw, pitch (deg), dist, fov, az, el (sun deg),
t (animation seconds), aa, exposure, o=<URI-encoded JSON overrides>`.
Always check at least: a default view, a close-up (`dist=1.35`), a crescent/terminator view (`az=130`) and two seeds.

## 8. Cinematic camera (`src/cinema`)

`shots.js` is pure maths (no DOM, no WebGL: `test/cinema.test.mjs` runs it in Node); `director.js` plays it on the live camera.

```js
const ctx  = WS.cinema.context({ config, spec, sun });     // what this world allows: framing distances, the star, the camera defaults
const film = WS.cinema.compile('grand', ctx, { pace: 1 }); // { duration, shots: [{id, name, t0, t1}], at(t) -> pose, shotAt(t) }
film.at(40);  // { yaw, pitch, dist, aim, roll, fov, sun: {az, el} | null, ts, energy }
```

* A **pose** is the camera's place around the world (`yaw`, `pitch`, `dist`, like the orbit camera), the point it looks at
  (`aim`, relative to the centre; null = the centre), `roll`, `fov`, the star (`sun`), a multiplier of the user's time speed
  (`ts`) and the feeling the music should have (`energy`, 0..1).
* A **shot** is `build(ctx, rng, {seconds, dir, prev, ...}) -> pose(u)`, u in [0, 1]. `prev` is the pose the previous shot ended on.
  Shots: arrival, orbit, dive, ascent, skim (a low pass along a meridian, looking ahead and down, then up at the horizon), flyby
  (a hyperbolic orbit by Kepler's equation), phases (the star circles the world), terminator, pole, timelapse, departure. A shot
  that needs a globe or a star (`needs: 'globe' | 'lit'`) falls back to an orbit for worlds without one (rings, swarms, belts).
* **Rules every shot follows** (the tests enforce them over every type): every move goes one way (no sway: a camera that rocks
  to and fro reads as a wobble); every shot carries a common slow yaw drift so that neighbouring shots agree in speed (the dive
  eases it away where it meets the ground, the ascent eases it back); a shot answers for u a little past 1 because patterns
  **overlap** their shots: while the next one begins, the picture cross-fades from the earlier one (still moving on) to it, and
  the next shot is built from a start moved by half the difference of the two speeds times the fade, so nothing stops, hesitates
  or steps back at a join.
* **Lighting rig.** For most patterns the star keeps its place relative to the camera (as on a sun-synchronous orbit): the ground
  is never in the dark, and the film opens in the viewer's own lighting. The flyby and the time-lapse (`rig: false`) keep the
  real sun, because day and night are their subject.
* **A film opens facing the star.** A pattern starts from the world's default view, which the world's own star lights, but "the star"
  is the viewer's (`context({sun})`): the Crescent view puts it behind the world, a slider can put it anywhere, and the rig then keeps
  that angle to the camera for the whole film (measured: a flyby opened at cos -0.92 between camera and star, a grand tour stayed on the
  night side from start to end). `openingYaw` in `context()` turns the opening to face the star (30 degrees off it, the shorter way
  round) when the default view would see less than `OPEN_LIT` (0.55) of its side, so even the arrival's own jitter and drift keep the
  first seconds lit; with the world's own lighting nearly nothing is turned (a star straight above or below cannot be faced by turning,
  and is left alone). `test/cinema.test.mjs` checks every world type under four lightings.
* A **pattern** is a list of steps `{shot, seconds, opts}` (Grand tour, Slow orbit, Descent, Flyby, Terminator, Phases, Polar
  survey, Time-lapse, and Nebula for a sky with a nebula). The same world and pattern give the same film (the seed picks directions); another world, another film.
  Nebula is the one that looks past the world: its `gaze` shot turns the view towards `context({heart})`, the direction the sky's
  layout gives for its main nebula (`layout.hero`), from well outside the wide framing, and never so far that the world leaves the
  picture (`context({aspect})`: the window or the film's own size).
* The camera (`src/core/camera.js`) takes `place({yaw, pitch, distance, target, fov, roll, look})`: `roll` banks the picture,
  `look` aims at a point other than the orbit target; `camera.directed` tells the engine that the motion is scripted (it is then
  treated like a gliding camera by the motion governor). `engine.settings.fade` (0..1) multiplies the exposure: a film opens and
  closes with it.

**Director** (`WS.app.cinema`, a `WS.cinema.Director`; `main.js` calls `update(now)` once per frame, before `engine.tick`):

| call | what it does |
|---|---|
| `patterns(pace)`, `describe(id, pace)` | the patterns with their length and shots in this world |
| `play(id, {pace, loop, hud, hudStyle, fullQuality, credits})` | a live preview: dips the picture, cuts to the first pose, plays, fades, and returns to the view you had; `run.finished` resolves with the reason |
| `stop(reason)` | ends a run; `'user'` (the viewer took the camera) leaves the camera where it is, others return to the previous view |
| `film(id, {pace, fps, longEdge, format, filename, music, hud, hudStyle, fullQuality, credits, quality})` | waits for the finished world, parks the camera on the first pose in black, starts `recordVideo` (and the music from its beginning), plays, fades the picture and the music out, stops the recording, then restores the view; resolves like `recordVideo().stop()` plus `{pattern, interrupted, reason}`. `quality: 'ultra' \| 'max'` rebuilds the world at that tier for the film and puts the viewer's tier back; `fullQuality` switches the adaptive resolution off for the run; `hud` is the in-picture HUD mode. A film stops with reason `'hidden'` if its page is hidden (a page that is not on screen is not drawn) |
| `tail(mode, credits)`, `creditsPlan(src)`, `credits` | the seconds a film (or a preview) lasts after its pattern: the closing fade, or the end credits with a beat of black; the card's plan; the viewer's card settings `{enabled, creator, info}` (the Cinema tab sets them) |
| `render(id, params)`, `renderParams(id, raw)`, `estimateRender(id, params)` | the offline film renderer (section 12): every frame at its own instant, several samples, own muxers, music rendered offline; `WS.cinema.RENDER_PARAMS` lists the parameters |
| `step(now)`, `poseAtTime(run, t)` | advance an offline run to a virtual time (camera, star, fade, HUD, credits); place the scene at film time t without touching the fades (a shutter's samples) |
| `seek(id, t)`, `release()` | put the camera where a pattern is at time t (stills, tests), and undo it |
| `on('start' \| 'tick' \| 'end', fn)` | progress for the interface |

**What quality a film is drawn at.** The world (bake resolution, ray steps, clouds, atmosphere) is at the current quality tier (Tune, Rendering) unless `quality` asks for a higher one. The frame size is the recording size (Export, Video), independent of the tier (a recording ignores the tier's pixel cap). While the camera moves the engine's motion governor normally draws fewer ray steps, and when the GPU falls behind 60 fps fewer pixels (down to half the width, then rescaled with sharpening). A cinematic move is moving all the time, so that made whole films soft: measured at Ultra into 4K, 79 % of a film's frames were drawn at half the width. `play` and `film` therefore turn the governor off for the run (`fullQuality`, default true; it sets `settings.dynamicResolution = false` after the snapshot and `stop` puts it back), and the ring world's own reduced first frame follows the same setting. A machine that cannot keep up now shows fewer frames per second, never a softer picture; `fullQuality: false` gives the governor back (and then a recording sets its frame budget to its own frame time, `engine.setFrameBudget(1000 / fps)`). Real-time recording cannot guarantee a frame rate at high resolutions. Moving frames are single samples: the multi-frame supersampling of stills (`aaFrames`) is not used.

Time is wall-clock time (a recording is real time too), so picture and music stay in step when frames drop. The director never
reads its own changes as "the viewer's lighting": it keeps the star and time speed it found when the run (or seek) began and
restores them. The survey map is closed when a run starts (it follows the camera and flies it).

**Checks.** `node --test test/cinema.test.mjs` (pure maths; includes the regression test for a camera that sways or steps back);
`node test/browser/cinema-check.mjs [--music auto --format h264]` records a short film in headless Chrome and examines the file with
ffprobe (streams, length, black first and last frames, a sound that is not silent).

## 9. Music (`src/audio`)

Ambient music for the viewer and, above all, for films: whatever is playing is recorded into videos. Everything is synthesised
with Web Audio nodes (the one exception to "no external assets" is the user's own music, see below); composition decisions use
`WS.core.rng` only, seeded from the world on screen, so a world always gets the same piece and another world another.

| File | What it is |
|---|---|
| `src/audio/audio.js` | the engine: voices (pad, sub, chime, pluck, keys, choir, overtones, swell, crackle, bass, lead, piano, ping, riser, boom), seeded rooms and echoes, the master chain, a look-ahead scheduler (its tick runs in a Worker, so a background tab keeps time), the recording tap, offline rendering |
| `src/audio/tracks.js` | the ten compositions (weightless, abyss, aurora, tidal, ember, transit, belt, outpost, cathedral, watch), the modes and voice-leading rules they obey, and `suggest(spec)`: the world-to-track mapping that `auto` follows (every type is mapped; every track is used by at least five types) |
| `src/audio/library.js` | the user's own files: `A.library` (the entries `music/pack/library.js` lists, with ids `my:<name>`), `A.chunks` (the base64 chunks the packed scripts register), `load(entry)` (injects the scripts and decodes the base64 once), `A.addToLibrary(entries)` which calls `defineFile` |
| `src/audio/own.js` | tracks added inside the app (`A.own.add(files)`, `remove(id)`, ids `own:<name>`): copied into a Blob of the page's own, decoded once at 22.05 kHz to get the length and the level (BS.1770 in script, in slices that let the page draw; the same trim rule as the packer but against the sample peak; at most 30 minutes, since a track is decoded whole to play), kept in IndexedDB (`worldsmith.music`, stored with `add` so two tabs never share an id) and listed again on load |
| `music/pack/*.js` | generated by `tools/pack-music.mjs`: the list of the user's tracks (`library.js`) and their bytes as script chunks. git-ignored; `build.mjs` copies it next to the built page |
| `music/soundtrack/` | the recorded tracks that ship (CC BY 4.0), packed the same way into its own `pack/`, with ids `ost:<name>`; `test/soundtrack.test.mjs` checks the chunks against the files |

**API** (`WS.audio`): `supported`, `tracks` (`[{id, name, mood, blurb}]`, file tracks also `{group, seconds, file}`), `state`
(`track` = `'off' | 'auto' | id`, `resolved`, `playing`, `volume`, `monitor`, `energy`, `seed`, `loading`), `on('change', fn)`,
`select(id)`, `play()` (from a user gesture), `stop({fade})`, `setVolume`, `setMonitor(on)` (off keeps the sound out of the room
but in the file), `setEnergy(0..1)` (note density and loudness, not the piece; the director raises it during dives and flybys),
`setWorld(spec)` (`main.js` calls it on every world), `level()` (meter), `fadeOut(s)`,
`startRecording({fadeIn})` → `{track, stop(fade), discard()} | null` (a `MediaStreamTrack` for the recorder; the music restarts from
its first note at that moment), `render(id, opts)` (offline, deterministic to float rounding), `plan(id, opts)` (the events without
any audio, for tests), `define`, `defineFile`, `undefineFile(id)`, `setCut(id, {start, end, trimDb} | null)` (the part of a file track
that plays, in seconds of the file, and a level of the user's own from -12 to +12 dB; it may be set before the track is defined;
playing music moves to a new start at once unless a recording tap is open), `cutOf(id)` → `{start, end, trimDb, duration}`,
`position()` → `{id, seconds} | null` (where in its file the playing file track is), `own`, `preload(id)`, `get`, `suggest`,
`theory`, `stats`, `debug`. A file track's entry in `tracks` also has `duration` (the whole file), `start`, `end` and `trimDb`;
its `seconds` is the part that plays, so fitting a film to it fits the cut.

**Signal flow.** Generated: voices → buses (dry, room, delay sends) → tone filter → trim → fade → master (high-pass → glue
compressor → limiter → soft clip → fade → volume) → meter, speakers (monitor gain) and the recording tap
(`MediaStreamAudioDestinationNode`). Loudness is matched across tracks (about −16 LUFS at full volume, true peak under −1.5 dBTP).
**File tracks** go through gain (`gainDb`) → fade → a transparent safety clip → fade → volume: the compressor and limiter would
add about 3 dB and squeeze their dynamics, so a file keeps its own. They start from their first sample, fade in over at most
0.6 s, and loop with a 4 s crossfade when the music outlasts them. They are decoded on first use (two decoded buffers are kept)
and never take part in `auto`. `tools/pack-music.mjs --from <dir>` measures each file with ffmpeg and sets `gainDb` for −16 LUFS
(true peak −1 dBFS) so they sit at the generated tracks' level.

**Why the files are packed.** A page opened from a file cannot fetch audio, but it can load scripts: the packer writes each file as
base64 script chunks that `library.js` injects on demand. The user's files stay where they are, are never uploaded and never copied
into the repository. Files picked or dropped in the app need no packing: the page already holds their bytes.

**Recording.** `export.js` starts the tap with the recorder and adds its track to the stream (WebM with Opus, MP4 with AAC, chosen
by `withAudio(format)`); the director fades the music itself, so the recording stops with `fade: 0`.

**Checks.** `node --test test/music.test.mjs` (13 tests: the registry and mapping, a score is a pure function of its seed, the
schedule does not depend on how the scheduler chops time, one mode and no chromatic accidents, no minor seconds against the pad,
file tracks, and a headless Chrome run of file tracks: decode, play, record from the first frame, loop without a hole, fade);
`node test/browser/music-check.mjs` renders every track offline and measures it (loudness, true peak, clicks, DC, stereo correlation,
spectral centroid, onsets, repetition at fixed lags, roughness), `--realtime` checks the live path, `--files` the file tracks,
`--excerpts <dir>` writes 40 s MP3s and spectrograms for reports. Nothing here can say whether a track is beautiful.

## 10. The in-picture HUD (`src/render/hud.js`, `hud-styles.js`)

A game-style readout (the world's name and type, its data, live telemetry from the camera) drawn **into the canvas** as the last
pass of every frame, so videos, films and screenshots carry it (the recorder only sees the canvas; a DOM overlay never could be).

- `engine.settings.hud = 'off' | 'title' | 'full'` and `settings.hudStyle` (a style id). `title` is a title card at the start;
  `full` keeps everything on screen. The engine owns `engine.hud`, gives it each world (`hud.setWorld(spec, instance)` in
  `promote`), and calls `drawHud(frame)` after the upscale with `alpha = √fade`, so it fades with the film. A HUD that throws is
  switched off and reported; the picture is never lost. Mode `off` makes no GL or 2D call at all.
- **Layers**: `Hud.describe(spec)` is the pure content model (no DOM, no GL; built from `spec.physical` and `spec.game` the way the
  Data tab reads them, so the two agree); `Hud.paint(g, W, H, state)` draws it with Canvas2D (any 2D context, so tests use a recording
  one); the `Hud` class owns the offscreen canvas at the output size (capped at 3840 px wide), uploads it as a texture only when
  something visible changed (at most 30 times a second) and composites it with one blended full-screen quad. It leaves the GL state
  as it found it.
- **Telemetry** (`telemetry`, `attitude`, `sunInfo`, `Session`): altitude above the surface (or range, for worlds that are not one
  body), the subpoint (latitude, longitude), the star's height there, the circular orbital speed at that height, heading, pitch and
  bank against the local horizon, a ground track, altitude warnings that fire once on the way down, and a vertical speed. A film's
  camera outruns any craft, so the vertical speed is read as a flight-path angle (altitude rate against speed over the ground)
  applied to the orbital speed shown: a straight dive reads as the whole speed, a level pass as none.
- **Styles** are registered with `Hud.registerStyle({id, name, blurb, full(g, L, P), title(g, L, P), live, titleLive, settled,
  titleSpan, titleMid})` and listed in `Hud.STYLES`. They all get the same `P` (content, telemetry, attitude, sun, track, the phase as `caption`,
  clock) and differ in composition, type, palette and motion: **survey** (a clean scanner readout), **cockpit** (an amber flight deck:
  artificial horizon, speed and altitude tapes, an orbit scope, warnings), **mission** (a launch-webcast overlay with a big T+ clock),
  **terminal** (a 1979 ship's computer typing out its readout), **hologram** (translucent teal glass and gauge rings), **documentary**
  (letterbox, serif titles, a chapter card per phase, one fact at a time) and **arcade** (hexagonal stat tiles, colour-coded chips).
  Changing the style cuts when nothing is shown and cross-fades while it plays; a style that throws falls back to survey.
- **Phases** (`phaseOf`, `Session.phase`): the line that names the phase of the flight is read from the telemetry, never from the
  shot being filmed ("arrival", "flyby" and "departure" say what the camera does, which a craft's computer would not know). It
  follows how high the camera is as a share of the radius (the heights of astronautics: low orbit under about a third of the
  radius, medium orbit up to 3, high orbit to 6, beyond that long range) and whether it is closing or opening, measured as the
  smoothed rate of change of the logarithm of its height (`Session.climb`, per second: independent of the size of the world and
  the speed of the film). Holding its height or drifting, what is below the camera decides: terminator crossing, polar pass, night
  pass. The labels: long-range scan, approach, inbound, outbound, high / medium / low orbit, atmospheric entry (or descent without
  an atmosphere), ascent, terrain (or cloud-top) approach, surface (or cloud-top) survey, climb out; worlds with no ground (a ring,
  a swarm, a field) get approach, standoff orbit, close pass and the like from their range. A new phase is announced once it has
  lasted 1.2 s, so a threshold crossed back and forth does not flicker, and a frozen picture takes its phase at once. The banners
  follow the same state: orbit established (or "proximity alert, closing fast" for a plunge), atmospheric interface, low altitude,
  terrain closure, and **periapsis** when a pass that was closing starts to open. `hud.caption = 'text'` takes the line over (the
  stills of `hud-check` and the tests use it); `hud.caption = null` gives it back.
- **A subject**: `hud.setSubject(sub, backSince, again)` moves the HUD to another body for a while (a moon the camera is going by): `sub = {id, since, content, accent, at(frame)}`,
  with `content` the moon's `Hud.describe` (its `surfaceRadius` in the frame's unit, `kmPerUnit` the giant's radius: `unitKm`), and `at(frame)` giving the moon's
  centre and rotation for the frame (`Hud.subjectFrame` takes the camera's place from it, so telemetry, attitude and the phase machine read the moon). The readout
  plays from `Hud.RETARGET` (2 s: the film's own dark first seconds are skipped; a title card plays from its own start), the film's clock and closing fade carry on,
  the phase memory restarts. **A body has its readout once**: `again` says it has had it earlier in this film, and then the full HUD shows it as it is when settled
  (no intro) and a style with `cards: true` (Survey) leaves the card out, drawing the frame, the ladder and the telemetry only (`P.card === false`: `dataCard()` is
  the part it skips); the title card is not drawn again at all. Both modes follow the subject. The film says which body, since when and whether it is a return:
  `film.subjectAt(x)` is `{id, t0, again}` for a moon (`again`: an earlier run of the same moon), `{id: null, t0, again}` for the world again after one (`again`: the film
  showed the world for `HUD_SEEN` = 4.5 s before, or between visits), null before any visit
  (`hudRuns` in `src/cinema/system-shots.js`: the camera within 14 moon radii of a moon for at least 1.2 s, found by sampling, so any second of a film, and any frame of
  an offline render, has its HUD); `C.hudSubject(ctx, id, since)` builds the content (the moon as a world with orbit, period and day rows in place of its year and
  star); the director calls both every frame. A moon view's own HUD never moves.
- **Hooks**: the director calls `hud.begin()` when a film starts and `hud.end(seconds)` at the closing fade (it names no shots);
  `seek(t)`, `seek(Infinity)` (everything revealed) and `seek(null)` freeze or release the clock for stills and tests.
  `export.js` burns the HUD into screenshots (`capture` with `hud`) and records it in videos.

**Checks.** `node --test test/hud.test.mjs` (19 tests: the content for every world type, every style painting every world at several
sizes and times without bad text or numbers, GL state, mode `off` costing nothing, a throwing style, the session's flight-path
vertical speed); `node test/browser/hud-check.mjs` runs the real engine in headless Chrome (63 checks over terran, gas giant and ring
world: `off` is pixel-identical to a build without the HUD, every style changes the picture and no two are alike, the GL state
survives every frame) and writes stills; `--bench 3840x2160` measures what each style costs per frame.

## 11. End credits (`src/render/credits.js`)

When a pattern ends the HUD fades, the picture dims, and a card says "made with" **WORLDSMITH**, then who created the film if that was
set, then any extra lines that were set. Nothing else: no world name, no music title unless the viewer typed it. It is drawn into the
canvas as the very last pass (`engine.credits`, after the HUD), so films, recordings and screenshots carry it.

It is drawn in the language of the Survey HUD, so a film ends in the voice it spoke in: the world's accent colour (the HUD's, passed to
`show`), the Survey's dark washes, a viewfinder of corner brackets and edge ticks, one scan line, a tracked overline with its marker, a
big light name that types in under a block cursor, an accent hairline with a tick, small-capital labels over values, and rows that open
one after the other with hairlines and the Survey's flicker as each arrives. It is one column on the middle of the picture, centred
up and down; a row with a label splits on the central axis (the label ends at it, the value begins after it, as in film credits), any other
line is centred. The type is the size of the first card's, on a 1600 x 900 picture taken as 1 : 1: the name 58, the creator 40 (in a serif),
the labels 12.5, the lines 19. A block taller than a small picture is scaled down about its top middle, never cut off.

- `WS.render.Credits` (`new Credits(ctx)`; the engine owns one as `engine.credits`): `show(content, {accent})` says what to write and
  returns the plan, `seek(t)` sets the card's clock (seconds since it began; `null` hides it, `Infinity` shows everything, for stills and
  tests), `render()` composites it, `hide()` frees its texture. `Credits.plan(content)` is pure (`{content, items, outAt, out, seconds,
  shown}`), `Credits.paint(g, W, H, plan, t, accent)` draws into any 2D context, `Credits.clean(content)` makes what a viewer typed safe
  (one line for the creator of at most 60 characters, at most six extra lines of 140, cut at a word with an ellipsis, nothing empty), and
  `Credits.rowOf(line)` reads a line: `Label: value` is a row with a label and a value, anything else a row of its own across the column
  (words wider than the column, an address say, are broken where they must be).
- **Timeline** (`TIMELINE`, seconds since the card began): the frame and the washes draw in over 0.9 s, the scan line sweeps from 0.3 s,
  the overline at 0.5 s, the name types in from 0.7 s (1.1 s), the hairline opens at 1.9 s, "created by" at 2.3 s and the creator at
  2.5 s, then the rows one every 0.27 s (from 3.3 s, or 2.7 s with no creator); everything holds 2.2 s once it is all there and leaves
  together over 1.4 s (the card's global alpha). The shortest card is 6.2 s. Its alpha is part of what it draws, so it does not depend on
  the film's fade.
- **The director** (`Director.update`) owns the rest: with credits on, the pattern's end starts the HUD's outro (1.1 s), dims the picture
  to about a third of its brightness (`CREDITS.level`) over 1.4 s, starts the card's clock 0.8 s after the pattern ends, takes picture
  and card out together, holds a beat of black (0.5 s) and ends. The music is faded by the director over the last 2.8 s, so it plays on
  under the card and ends with it. `Director.tail('film', credits)` says how long a film lasts after its pattern with them (`FILM.tail`
  without), and the interface's "fit the film to the music" uses it. A loop never ends, so it has no card.
- **Settings**: the Cinema tab's End credits section (a switch, Creator, Additional lines) fills `director.credits = {enabled, creator,
  info}`; `play(id, {credits})` and `film(id, {credits})` take `{enabled, creator, info}` for one run, or `false` for none.
- **Checks**: `node --test test/credits.test.mjs` (the plan as data; the painter with a recording 2D context that follows the transform,
  at eight sizes with long lines and long words: only what was set, inside the picture, centred across and up and down, the name of
  the program the biggest thing; the name typing in, the rows opening one by one, the accent; nothing before or after the card; the
  layer's GL behaviour; the director's tail with and without the card);
  `node test/browser/cinema-check.mjs --credits 'Creator|Music: a track|a line' --music weightless` records a film and looks at the file:
  white type at the time the card is up, the picture behind it dimmed, the music still playing under it, gone by the last frame.

## 12. The offline film renderer (`src/cinema/render.js`, `src/cinema/mux.js`)

A real-time film (`film()`) is whatever the machine could draw while the clock ran. `Director.render(id, params)` (`WS.app.cinema.render`)
makes the film frame by frame on a clock of its own and writes the file itself; `tools/cinema-render.mjs` is the same from a shell
(headless Chrome, `--help` prints every parameter, `--verify` looks at the file with ffprobe and ffmpeg).

* **Parameters.** `WS.cinema.RENDER_PARAMS` is the table (group, name, type, default, range, what it does) that the CLI's help, the Cinema
  tab and the tests read. `renderParams(raw, env)` checks and completes a set: numbers are limited with a warning, what cannot be repaired
  (an unknown pattern, format or container) is refused, names that are not parameters are ignored with a word about them, and every
  parameter has a value in the result. It is pure, so `test/render.test.mjs` runs it in Node.
* **The engine is stepped, not run.** `engine.manual = true` (with `suspended` and `recording`) makes `tick(now)` a no-op for the page's own
  frames; the renderer calls `tick(now, true)` with a virtual clock (`base + i * 1000 / fps`): the world's time, the queue, the renderer and the
  camera advance by exactly one frame, and `Director.step(now)` runs the timeline (camera, star, fade, HUD, credits) on the same clock while
  `Hud.setClock` points the HUD's clocks at it. `engine.renderOffline({samples, index, dt, pose})` then draws the frame: `samples` passes
  of the still pipeline whose jitter comes from Halton sequences of the frame and sample numbers (the noise of one frame is not the next's),
  each optionally placed afresh by `pose(k)` inside the shutter interval (motion blur), averaged in the accumulation target, post-processed
  once, with the HUD and the credits over it. Nothing in it reads the wall clock, so the window being hidden changes nothing.
* **The world's own clock** (`time`, default 0; the clock as it stands for a film from the camera, or `'now'`) is set at the first frame and
  the first step is no step (`engine.last = base`): rotation, clouds and sea start where they are told, so the same world, pattern, take and
  parameters give the same pixels whenever they are rendered (`render-check.mjs`: the same file, byte for byte), and a small preview shows what
  the final render will. The page's time is put back at the end.
* **Waiting for the world.** A bake's GPU work is paced by fences (`TaskQueue`; its `budget` follows the round trip). The wait leaves the engine
  in its live mode: the page's own frames draw the half-built world at the motion governor's cheap sizes and pump the queue, and a
  page that is not on screen (no frames: a probe `requestAnimationFrame` says so) gets the same `tick(now)` call from the renderer every 8 ms,
  with the turns in between going to the event loop by `MessageChannel` because a hidden page's timers are held to one a second. Drawing a
  full-size frame of a half-built world instead makes every fence slow and the bake crawl (minutes where the live view takes seconds). Only then is
  the engine taken over.
* **Encoding.** WebCodecs: `VideoEncoder` (`chooseVideoConfig` tries the codec strings for the size and rate, rising by level) on a
  `VideoFrame(canvas)` taken in the task the frame was drawn in, with a bounded queue; `AudioEncoder` (AAC or Opus). The music is rendered whole
  and offline (`WS.audio.render`: the world's seed and the film's energy curve, fade in and out, 48 kHz) and cut to the range. BT.709 limited
  is tagged in the file and was checked with ffprobe.
* **Muxers** (`WS.cinema.mux`; own code, no libraries). `Mp4Muxer`: the index first, `stts`, `ctts` and `stss` tables, chunks by the second,
  an edit list that hides the audio encoder's priming (measured by encoding and decoding silence, 2116 samples here) and any video start
  delay, 64-bit offsets when a table needs them. `MatroskaMuxer` (WebM and MKV): EBML header, seek head, a cluster a second, cues at key
  frames, Opus `CodecDelay` and `SeekPreRoll` from the encoder's OpusHead, and for AAC (which Matroska has no delay field for) the priming
  taken off the audio timestamps. `carries(container, video, audio)` says what a container can hold. Picture and sound end together to
  within a frame (ffprobe, every format).
* **However it ends** (done, error or `AbortSignal`) the encoders are closed and the director's run is stopped, which gives back the camera, the
  star, the time speed, the HUD and the resolution; `sizeOverride`, `manual`, `suspended`, `recording`, the world's time and the quality tier
  (a `quality` raise rebuilds the world for the render only) are put back.
* **Checks.** `node --test test/mux.test.mjs test/render.test.mjs` (the muxers' bytes parsed back; the parameters), `node test/browser/cinema-check.mjs
  --offline` (one whole film and its file), `node test/browser/render-check.mjs [--cases range,determinism,hidden,...]` (option by option at 256 px:
  a stretch of the film and its sound, repeatability, a page with no frames and slow timers, every format and container, audio codecs, bitrate and
  volume, frame rates, sizes, key frames, takes, fitting to a length, the credits card at its own time, the HUD, quality tiers, cancelling, and the
  errors).

## 13. Moon systems (`src/gen/system.js`, `src/render/system.js`)

A giant can have moons of any type, and a terrestrial world can have a giant in its sky. One system is seen two ways: the **giant view** (a gas
spec; the giant is the world at the origin, radius 1; its moons are spheres, world renderers and points around it) and the **moon view** (a
terrestrial spec; the moon is the world at the origin, the giant is a body in its sky). Every body keeps the renderer it already has, which draws
"the planet at the origin with radius 1"; a *sub-frame* turns the engine's frame into that body's frame.

**The model** (`WS.gen.system`, pure: no DOM, no GL; `test/system.test.mjs` runs it in Node). Units: orbits in giant radii, sizes in km, angles in
radians, time in animation seconds.

| Piece | What it is |
|---|---|
| `LIMITS` | the bounds every record is clamped to: giant 20,000-160,000 km; moon 300-25,500 km and at most half its giant; orbit 2.4-40 giant radii (the lower end is the Roche limit); eccentricity 0-0.35; inclination +-30 deg; 16 records, 8 featured, 2 worlds, a swarm of up to 200; a world's own size (`physical.radiusKm`) 300-40,000 km for a terrestrial world and 15,000-160,000 km for a giant (`WORLD_KM`), with named classes to start from (`SIZE_CLASSES`: Mars-sized, Earth-sized, super-Earth, mega-Earth; Neptune-sized, Jupiter-sized, super-Jupiter, huge giant) |
| `KINDS` | eight kinds of moon (verdant, ocean, arid, frozen, volcanic, airless, exotic air, built); every one of the 76 terrestrial types is in exactly one; `SIZE_MIX` gives the radius classes of a kind in Earth radii (small, Earth-sized, super-Earth, mega-Earth) and does not depend on the type |
| moon record | plain JSON. Without `v: 2` it is a legacy airless body written by a preset (`type, radius, orbit, phase, incl, node, color, color2, craters, seed, transit`) and is left exactly as it is. With `v: 2`: `kind: 'body' \| 'world'`, `sizeKm`, `orbit, ecc, peri, phase, incl, node, retro, lock, tilt, spinHours, name, visible`, and for a world `world: {typeId, seed, look, overrides (a FLAT map of dotted paths, because WS.controls.sanitize walks only 8 levels), air, clouds, sea}` |
| `spec.gas.moons` | `{visible, clock, shine, eclipses, list: [records], swarm: {count, seed, inner, outer, minKm, maxKm, ecc, incl, retro, glow}}` (`glow`, default 30, is how much brighter than the truth the dots are drawn: a tiny moon reflects almost nothing); `moonCounts(giantKm)` gives the default numbers (larger giant, more moons), `swarmMoons(swarm, giantKm)` the minor moons from the seed alone |
| `spec.system` | the moon view: `{giant: {enabled, typeId, seed, overrides}, moon: {orbit, ecc, peri, phase, incl, node, retro, lock, tilt, spinHours}, position, siblings: [records], index, shine, clock, eclipses, showSiblings}`. `position` (degrees, from the star's side: 0 full giant, 90 half, 180 new/eclipse) wins over a carried `phase` and stays relative to the star when the star moves (`resolveMoon`). A finalizer (`fillMoonView`) completes it and sets the opening camera (`frameMoonView`) |
| orbits | `orbitPosition(record, t, clock)` (Kepler, in the giant's equatorial frame; prograde turns the way the giant does), `meanMotion(a)` = 0.011 * (2.6/a)^1.5 rad/s (the pace legacy moons share), `moonRotation(...)` (locked: +X to the giant; free: spin hours against the orbital period), `periodHours` (from the giant's mass, for readouts) |
| light | `giantSky(P, sunDir, tint, sunRadius)`: size, phase and light of the giant seen from a moon (`k = 2/3 sin^2(theta) phase(alpha)`, times the giant's mean albedo `meanTint`), `nextEvent(record, eq, sun, t0, 'eclipse' \| 'transit', clock)` |
| views | `visit(giant, list, index, giantSpec)` -> `{type, seed, overrides}` of the moon world (its star and sky are the giant's); `leave(spec, moon)` -> the giant with the moon written back as a world record (a body that was visited and not changed, as it was); `hop(spec, moon, index, giantSpec)` -> the moon world of another moon of the same giant in one step; `asV2`, `worldOfBody`; `worldOverrides(record, giantSpec)`; `placeInView`, `viewOnMoon` place moons in an opening view; a record drawn as `external: true` (the world on screen in the moon view) only casts its shadow |
| `generate(giant, rng, {mode, count, worlds, typeId})` | a list of records by rule: orbits close in (the first just outside the rings, each next a quarter or so farther, a long list packed inside about 13 radii) and tilted (`inclOf`: a third near the giant's equator, the rest 4-20 degrees, either way), the kind of each moon from the heat of the giant's class and its distance (`ZONE_KINDS`), `'showcase'` makes one large world with small companions; `typeId` is the type of the first world (a viewer's choice when adding a world: its kind and sizes go with it); `generateSwarm` the swarm |
| `PRESETS`, `preset(id, seed)` | six starting systems as plain overrides: verdant-colossus, ocean-ring-arc, frozen-trio, ringed-colossus (a 118,000 km giant with rings out to 3.15 radii, four living moons, a companion sun), furnace-pair, eclipse-season |

**The renderer layer** (`WS.render.subFrame`, `SkyGiant`, `GiantLight`, `WorldMoon`; `src/render/system.js`).
* `subFrame(frame, centre, radius, rotation)` returns the frame of a body: the camera in the body's own units (`uCamPos`, `uObjToWorld`, `uWorldToObj`,
  `frame.rotation`, `frame.invRotation`), the star, the time and the quality unchanged, and a `scissor` that a full-screen pass may honour. The view
  and projection matrices are not rebuilt: bodies are composited by `(radiance, transmittance)` blending, far to near, and never write depth.
* **Moon view.** A terrestrial renderer whose spec has `system.giant.enabled` makes a `SkyGiant`: a gas renderer built from the giant's own spec (lit by
  this world's star and sky, `gasSize` capped at 3072) and the moon's orbit in time. It draws the giant, its rings, its siblings and its swarm before
  the moon's own passes, gives the moon its rotation (`renderer.rotation(time, sunDir)`: locked or free) and the uniforms of the giant's light. The
  terrestrial shaders are compiled with `#define GIANT` only then; a world without a giant compiles and draws what it always did.
* **GLSL chunk `terra-giant`** (included under `#ifdef GIANT`): `giantWrap(mu, s)` (irradiance from a uniformly bright sphere of angular sine s),
  `giantAirT(r, muG)` (`atmoSunT` with the giant's own angular size), `giantSunT(P, L)` (the giant hides the star: the disc with the star's
  finite size as a soft edge, and the giant's air closing the light down through gold and red at its limb: grazing optical depth
  `tau * exp(-h/H)`). Surface: Esun and Esky are multiplied by it, and giantshine (`uGiantColor`, the radiance of a white Lambert surface facing the
  giant, in the star's own units) lights the ground with an AO term; sea: the giant's disc is mirrored in the waves (blurred by their roughness), its
  light under the surface, its skylight and its foam; composite: cloud sheets, the high cirrus, a second in-scatter term per atmosphere sample
  (`uGiantRatio * (scaPh * giantAirT + sca * multiScatter)`) and the limb glow of both lights, the star's limb glow switched off behind the giant.
* **Giant view.** `GasRenderer.setupMoons` splits the list: the eight largest are spheres (`uMoonPos[8]`, `uMoonDraw[8]`: 0 = casts its shadow only because
  another renderer draws it), the rest and the swarm go to a points pass (`renderPoints`: one data texture of positions and tints, `gl.POINTS` from an
  empty VAO, hidden by the giant, its shadow and every moon sphere, lit by the star with a Lambert phase, a minimum apparent radius so a tiny moon reads as a
  faint dot). Moons that are worlds (`WorldMoon`: a terrestrial renderer built from `createSpec(record.world...)` with `worldOverrides`, given a `GiantLight`
  as its sky) are drawn in a sub-frame while they are at least 3 px wide; smaller ones are drawn as bodies. **Every body is drawn at the quality tier on
  screen** (the same cube size, ray steps, cloud detail and hydrology as the main world); the one exception is memory, so a world that is not the subject
  stops at Ultra's cube size on the Max tier (`WS.render.memoryGuard`, the giant in a moon's sky at 3072 likewise). The giant view draws two
  worlds as real worlds at every tier (`WORLD_CAP`); a model may hold up to `LIMITS.worlds` (6), and any of them is real when a film goes by it
  (`GasRenderer.pinWorlds`, as many as `WS.render.worldsAffordable(quality)` allows: the cube maps of a world cost about 30 bytes a texel, held to 4.5 GB by
  default) or when it is visited.
* **A system kept at the quality on screen** (`Engine.load(spec, {hold})`, `Engine.stash`, `GasRenderer.pinWorlds`, `Director.prepare`). A visit (`app.goTo`) loads with
  `hold`: the instance on screen stays until the new one `isComplete()` (it is promoted only then, never as a preview that refines), the instance left is kept in the
  stash while the tier allows (`stashLimit`: 1 at Ultra, 2 at High, 3 below, none at Max), and `takeFromStash(spec)` serves a world that comes back, the same one or one
  that can take the difference live (`onSpecChange`: a giant with its moon list rewritten). `leave` writes back only the sky changes made in the moon view, so a giant
  that is gone back to is the one that was left. A film of a system pins the moons it goes by (`filmWorlds`: those the camera is at, and its cast) before its clock
  starts (`prepare`, driven by the offline renderer's own ticks when it steps the engine): `pinWorlds(indices)` makes them real worlds past the usual two, as many as
  `WS.render.worldsAffordable(quality)` (about 30 bytes a texel of six faces at the cube size, 4.5 GB of budget), and `[]` gives the usual two back when the film ends.
* **The companion sun** (`spec.star2 = {visible, offsetAz, offsetEl, angularRadius, temperature, intensity}`). `render/sky.js` draws a second disc and corona
  (`starDisc`, the star's own shader as a function of its disc) at `companionDirection(spec, settings)`: the live star plus the offsets; `post.js` gives it its own probe
  and lens flare (`flareSource2`, `lensFlareOf`). No light, no shadows. The cinema's model has it as `sys.sun2Dir`.
* **Beauty passes and the expedition** (`src/cinema/system-shots.js`). A beauty pass is a pass whose line is searched (`bestBeauty`: the camera's azimuth, which way it flies,
  its height and its distance, and for a sun pass the directions about the one opposite the star) for the best picture at the closest approach (`beautyScore`: the moon
  in the frame at about half a half-height, the giant in it, the light on the moon as the camera sees it, a lit giant for a lit pass, each sun in the frame and where, a
  sun at the moon's limb); `beautyLook` turns the view towards the star as far as keeps the moon in the frame (smoothly). The expedition is `stepsFor(ctx)`: arrival,
  orrery, then for each living moon (innermost first, at most four) a beauty pass (lit, sun, lit, sun) and a hop that opens the rings (lifts of 32 and 22 degrees)
  and keeps the giant in the picture until the camera is across it; `expeditionClock` makes the world's clock the smooth curve through the time each pass wants
  (the film's pace for 7 s either side of every closest approach, quickening between, never more than 160 times the pace, never backwards).

* **Who hides whom.** The passes are painted far to near, but the order is decided per moon by the distance of its centre from the camera, so what overlaps in
  the picture is also settled per pixel, by what stands where along the ray: a world beyond the giant's centre is painted first and the giant's pass stops
  at it (`uWorldOcc`: kind 100 items of the gas shader's per-pixel stack); a world on this side of the centre is painted after the giant and leaves alone the
  pixels where the giant's sphere or one of the bodies the giant's pass drew is in front of it (`uBodyOcc`, `bodyInFront` in chunk `terra-giant`, called
  at the top of the composite pass); the minor moons are painted last and hide behind every sphere (`uPtOcc`). `test/browser/system-check.mjs` renders a world and a
  body that overlap, each way round and on either side of the giant's centre, and compares the pixels with each moon alone. Rings and the translucent
  halo of a world are still ordered by the pass, not per pixel.
* `spec.gas.moons.shine` scales the giant's light on its moons and `eclipses` switches the shadows; both exist in `spec.system` too.

**Films of a system** (`src/cinema/system-shots.js`, pure like `shots.js`; `test/cinema-system.test.mjs` runs it in Node).
* `WS.cinema.systemModel(spec, {sun})` is the geometry of a system in the engine's frame (null for an ordinary world): `bodies` (giant, moons, focus, siblings,
  `external` ones as obstacles), each with `radius`, `clear` (1.05 of radius plus air), `pos(t)` and `gpos(t)`, plus `nextEvent`, `bestEvent`, `positions(t)`,
  the swarm's points. The giant view has the giant at the origin with radius 1; the moon view has the moon there and the giant at `-eq * orbitPosition * S`.
  The legacy moons of the presets are repeated from the gas renderer's `setupMoons` (`legacyStart`; `test/browser/cinema-system-check.mjs` compares them with the
  live renderer). The picking of bodies by click (`src/ui/pick.js`) reads the same model.
* A pose gains `target` (relative to the centre, null = the centre); a pattern may carry `offer(ctx)` and `prepare(ctx, info)` and a shot `needs: 'system'`;
  `compile` returns `worldSpace`, `time0`, `rate`, `ts`, `worldTime(x) = time0 + rate * ts * x`, `cast` and `focusAt(x)`. Joins of a world-space film blend the eye
  and the look-at point in world space, and `keepClear` lifts the path out of any body (a C1 floor, zero effect beyond 1.2 clearances).
* The director `describe(id)` carries `available`, `patterns()` lists only offered ones, `lockWorld(run, x, now)` sets `engine.time` so the engine's own step lands on
  `film.worldTime(x)`, `play({time, rate})`, `seek()` and `release()` give the clock back, and `stop` restores it; loop takes continue from the previous take's
  world time. The offline renderer's `time` is where a pattern's search for its best moment begins.
* **Flyby of a giant with moons.** A pattern may carry `stepsFor(ctx)` (compile in shots.js uses it in place of `steps` when it returns some); the plain Flyby
  takes `sysArrival`, `moonPass` of the moon worth the visit (`castPair`, staged for light and approach) and `sysDeparture` on a giant that has moons.
* **The passes** (`PASS` in the file): a straight line past the body at 3.4 radii from its centre (the asteroid flyby is at 4.1), 12 degrees above its orbit
  plane, on the star-lit side, 52 degrees off the line to the giant, so the body fills about half the frame at the closest approach and the giant stands 36-41
  degrees beside it; the sweep about the body is 4-7 degrees per second four seconds out and 24-30 at the closest approach; fov 38, one-way bank of at most
  7.4 degrees; 22 s for a pass. The hop leaves on the heading the pass ended on and crosses the giant at 3.2-4.4 radii on an arc 14 degrees off the plane. The
  shadow ride passes about 0.9 radii above the cloud tops (a gas giant has no ground to go down to: every film of one, `context()` in shots.js, keeps its lowest flight there instead of a tenth of a radius up, and leaves the close passes to the moons) and overtakes the moon's shadow over the lit side. After a pass the view turns to the giant (about 106
  degrees, with a second or so of empty sky mid-turn). In a moon view the passes are of the world itself: the renderer draws a neighbouring moon only inside
  the giant's screen rectangle (`sub.scissor`), so a close pass of a neighbour would be cut by it.
* Tests: pan and eye-speed changes at every join, pans, clearance of every body, the subject in the frame, events inside their shots, deterministic films, a
  constant `ts`, the legacy records, naming (generic names only), and that an ordinary world is offered exactly its eight patterns with poses identical to the
  versions before this section.

**Options and controls** (`src/ui/controls/moons.js`; the logic is `WS.controls.moonLogic`, pure and tested in Node by `test/system-ui.test.mjs`, the
widgets are built on it). Tune panel, gas giants: **Moons** (a plain list, one row per moon with its three switches, `CT.moonList`; a click on a row goes to the moon; *Add a body* and *Add a world* (the type of that world is a select above the two buttons: any, by the heat of the giant, or one of the types grouped by kind), *Scale all moons*, *Generate system*
in Auto or Showcase, *Minor moons* for the swarm, *Start from a system*); terrestrial worlds: **Giant in the sky** (giant type, seed and size, orbit
distance with the giant's width in degrees, orbit position with Full, Gibbous, Half, Crescent and Eclipse, giantshine, orbit clock, *Next eclipse*,
*Reframe camera*) and **Moons of this world** (a visited world keeps its own moons); every terrestrial and gas world: **Size**
(`physical.radiusKm`, live, no re-bake, with the named classes of `SIZE_CLASSES`). `main.js` carries the moves: `openSystem(id, seed, overrides)`
(the `?system=<id>&seed=<n>` URL), `visitMoon(index)`, `leaveMoon()` and `hopToSibling(index)` (through `visit`, `leave` and `hop` of the model, keeping the live star) and `goTo(selection)`, which a click on a body
calls (`pick.travels(sel, spec)` says whether it goes), `setTime`. Every moon can be visited: a body is made the world its surface is (`worldOfBody`), the original record
travels in `system.fromBody`, and `leave` writes it back unchanged when the world and the orbit were not touched.
**Selecting bodies** (`src/ui/pick.js`, pure; `src/ui/selection.js`, the controller; docs/CONTROLS.md). A click on the picture selects the nearest body under the
pointer (`WS.app.select(sel)`, `WS.app.selection`): picking projects each body of `WS.cinema.systemModel` (and a rocky world's own moons, placed as
`render/terrestrial/moons.js` does) through the live camera, so the maths is the renderer's. The panel follows through `tune.world.reveal(id)` and the
widgets' `select(sel)`, a DOM ring and label follow the body, and `ui.js` gives Esc and `[` `]` to it. Checks: `test/pick.test.mjs`, `test/browser/pick-check.mjs`.
**Checks.** `node --test test/system.test.mjs` (kinds cover every terrestrial type once; records clamp and keep only their fields; Kepler, closing,
prograde and inclined orbits; locked rotation stays orthonormal and faces the giant; giant size, phase and light; eclipse and transit finders;
the generator by heat and size; visit and back lose nothing and survive the sanitizer; moons run from small worlds to super-Earths of every
habitable kind; a swarm is deterministic, in range, mostly small, partly retrograde; the five starting systems; placing moons in a view).
Screenshots: `node tools/shoot.mjs --url "index.html?shot=1&ui=0&type=jungle&seed=5&q=low&o=%7B%22system%22%3A%7B%22giant%22%3A%7B%22enabled%22%3Atrue%7D%7D%7D"`.
