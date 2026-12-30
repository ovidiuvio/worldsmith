# The sky of Worldsmith ("cosmos")

Looking at a planet in space should be awe-inspiring.  The sky is half of that picture: a luminous Milky Way with real dust lanes,
nebulae with structure and colour, resolved star fields with depth, a neighbour galaxy in the distance, sometimes a wonder (a lens,
a remnant).  **The planet stays the hero**: the sky is spectacular behind it and beside it, never in front of it.

This file is the contract of the sky: how it is built, what every module owns and may touch, the photometric ladder that keeps the parts
consistent, the budgets, the lab that renders it, and the rubric it is judged by.  Read it before touching `src/render/sky*.js`.

## 1. Two pipelines, one switch

| mode | what it is | when |
|---|---|---|
| `classic` | the sky of before: one bake shader (fbm band, six nebula layers, five far galaxies, three clusters) + five layers of hashed-cell stars per pixel | `spec.sky.kind` is `'classic'` or `'auto'`, or not set: the default |
| `cosmos` | the new sky: modules `galaxy`, `nebula`, `lens`, `stars` baked into one cube, plus a per-pixel star pass | `spec.sky.kind` is `'cosmos'` or the id of a vista (see section 9) |

`src/gen/sky-kinds.js` (pure maths, tested in Node) decides: `WS.gen.sky.mode(spec)` and `WS.gen.sky.describe(spec)` →
`{kind, layers, intent: {galaxy, nebula, stars, lens}}`.  The classic code in `sky.js` is untouched and stays available for A/B.

Switches (spec fields, and the URL parameters of `tools/sky-lab.mjs` / the page for development):

| spec | URL | meaning |
|---|---|---|
| `sky.kind` | `skykind=cosmos` | `classic`, `cosmos`, or a vista id |
| `sky.layers` | `skylayers=galaxy,nebula` | development filter: only these layers are drawn (`galaxy,nebula,stars,lens`); without `stars` there are no per-pixel stars either (`uStarDensity` = 0) |
| `sky.cosmos` | `skycfg={"galaxy":{...}}` (URL-encoded JSON) | art direction: an object laid over the intent of the vista, module by module |
| – | `skyonly=1` | development: the engine draws the sky only, no world (the sky laboratory uses it) |

A vista `cloud-<id>` is one of the raymarched great clouds (section 3.5).

## 2. The data

```
 BAKE  (once per sky, tiled into cubes by glu.bakeCube; 256x256 preview first, then the full size)
   for every texel of the cube:   d0 = direction of the texel
                                  d  = skyLensDir(d0, mag)          lens warp (only a black hole bends it: see the lens module)
                                  a  = SkyAcc: L = haze floor 0.0010/0.0011/0.0016, dens = 1, pop = (1,1,1, 0.5)
                                  skyGalaxyLayer(r, a)   galaxy.js   the 3D galaxy: the Milky Way from inside, other galaxies from outside
                                  skyNebulaLayer(r, a)   nebula.js   emission / reflection / dark nebulae, remnants, planetary nebulae
                                  skyStarsBake(r, a)     stars.js    unresolved glow of clusters, star density
                                  skyLensBake(d0, r, a)  lens.js     what the lens itself shows (the disc round a black hole)
                                  cube0 = RGBA16F (a.L, a.dens)       cube1 = RGBA8 a.pop
 PER PIXEL (every frame, sky.js SKY_FS)
   rd = view ray;  col = textureLod(uSkyCube, rd, uSkyLod).rgb  +  skyStarsPixel(rd)    (then the star disc and corona, blended over it as a pass of their own)
 then the world is drawn over it, then bloom / flare / AgX tone mapping / vignette / FXAA / dither (src/render/post.js).
```

* **cube0.rgb** linear HDR radiance of the diffuse background (no resolved stars), **cube0.a** the relative density of the stars one can resolve
  there (1 = an ordinary direction; ~8–20 in the heart of the band; clamped to 0..64).  The per-pixel pass uses it to decide how many stars to draw.
* **cube1** (`uSkyPop`, RGBA8): rgb = multiplicative tint of the stars of that direction (dust reddens: blue falls first), a = age bias of their
  population, 0 = old (red, orange: the bulge), 1 = young (blue, white: arms and nebulae).  RGBA8 is enough: it is a colour, not a radiance.
* Sizes: `low 512, medium 768, high 1024, ultra 1536, max 3072` texels per face, plus the full mip chain (`uSkyLod` picks the level that matches the pixel).
  One texel at the face centre is `2/size` rad: at ultra 0.075°; a 1080p pixel at the default 35° field of view is 0.032°.  **The cube is coarser than the
  screen at close framings**: put sharp detail (stars, fine filaments) in the per-pixel pass or in the structure of the bake (smooth), not in single-texel features.
* RGBA16F is half precision: finite up to 65504, about 3 decimal digits.  Do not store a star's peak in the cube (use the per-pixel pass); keep each
  value of the diffuse background below ~50.
* Other shaders read the sky too (`#include "skyenv"`: ambient and reflections on the planet, the ocean, rings, clouds) through `Sky.uniforms()`.
  A much brighter sky therefore lights the night side of worlds: look at `crescent` and `moon` after a change that raises the sky.
* The bake is **deterministic**: all randomness from `ctx.rng` (a fork of `WS.core.rng`) or hashes of the direction and `uSeed`.  Never `Math.random`, `Date.now`.

Classic and cosmos produce the same kind of cube, so everything that consumes the sky (the planet shaders, the offline film renderer through `Sky.finish()`)
works with both.

## 3. Modules

A module is one file `src/render/sky-<id>.js` that registers a GLSL chunk and `WS.render.skyModules.<id> = { layout(ctx), frame?(ctx, frame) }`.

| id | file | chunk(s) | GLSL entry points | owns |
|---|---|---|---|---|
| `galaxy` | `sky-galaxy.js` | `skygalaxy` | `void skyGalaxyLayer(SkyRay r, inout SkyAcc a)` | the 3D galaxy: Milky Way from inside, neighbour galaxies from outside, distant faint galaxies |
| `nebula` | `sky-nebula.js` | `skynebula` | `void skyNebulaLayer(SkyRay r, inout SkyAcc a)` | emission / reflection / dark nebulae (pillars, glowing clouds, bubbles), supernova remnants, planetary nebulae, Bok globules, large faint wisps; one tone control (`uNebTone`: exposure and saturation) over all their light |
| `stars` | `sky-stars.js` | `skystars`, `skystarsbake` | `void skyStarsBake(SkyRay r, inout SkyAcc a)` (bake) and `vec3 skyStarsPixel(vec3 rd)` (per pixel) | star colour, brightness, density, clusters, named bright stars, PSFs |
| `lens` | `sky-lens.js` | `skylens` | `vec3 skyLensDir(vec3 d, out float mag)`, `void skyLensBake(vec3 d0, SkyRay r, inout SkyAcc a)` | gravitational lensing and the object that causes it: `skyLensDir` gives the direction the light that arrives along `d` came from and the magnification `mag` of point sources there (1 = none; **`mag <= 0` = the ray ended in the lens: the bake clears everything behind it, then `skyLensBake` adds what the lens itself shines**); the same function warps the per-pixel stars. **Only a black hole bends the sky this way.** A galaxy or cluster lens is far beyond our stars and clouds, so it bends only the galaxies behind it (`lnSmoothDir`, inside `skyLensBake`) |
| (cloud) | `sky-cloud.js` | `skycloud` (and `skycloudbase`, `skycloudskin`) | `void skyCloudLayer(SkyRay r, inout SkyAcc a)` | the raymarched great clouds, in the place of `nebula` when the vista names one (section 3.5) |
| (glue) | `sky-cosmos.js` | `skycosmos` | `SkyRay`, `SkyAcc`, `skyAccInit()`, `skyOver(inout a, E, T, dens)` | the order, the bake shader, the layout, the per-frame uniforms |

**Boundaries.**  Each module keeps to its own file (it may add more chunks there); the glue is `sky.js`, `sky-cosmos.js` and `sky-kinds.js`.
The classic sky code in `sky.js` is kept as it was, so that `Classic` stays a faithful choice.

### 3.1 The shared GLSL (`skycosmos`)

```glsl
struct SkyRay { vec3 d; float fp; };    // d: unit direction after the lens; fp: angle of one texel in rad (for level of detail / anti-aliasing)
struct SkyAcc { vec3 L; float dens; vec4 pop; };
SkyAcc skyAccInit();                    // L = 0, dens = 1, pop = (1,1,1,0.5)
void skyOver(inout SkyAcc a, vec3 E, vec3 T, float dens);   // lay a medium over what is behind: a.L = a.L*T + E; a.dens = a.dens*mean(T) + dens; pop.rgb *= tint of T
```

`skyOver` is the compositing rule: layers are applied **far to near**, so each one dims what it covers (T per channel, 1 = transparent) and adds its own light (E).
The galaxy runs first (farthest), then nebulae, then star glow, then the lens.  Dust that is *in front of* a nebula must be in a layer that runs after it
(a module may composite its own objects internally in any order).  Use `a.pop.a` to push the population toward young (nebulae, arms) or old (bulge).

### 3.2 The JavaScript side (`layout`, `frame`)

```js
layout(ctx) -> { uniforms: {uName: value, ...}, key: any-JSON | null, cost?: number }
frame(ctx, frame) -> { uName: value, ... }      // optional, per frame, for the per-pixel pass
```

* `ctx = { spec, rng, intent, view, quality, shared, description }`
  * `rng` a deterministic generator forked for the module (`rng.range(a,b)`, `.int`, `.chance`, `.pick`, `.unitVector()`, `.fork(label)`...).  All the choices of the module come from it and from `intent`.
  * `intent` the plain JSON the module is asked for (the vista's recipe, overlaid with `spec.sky.cosmos[module]`).  Every key is optional; `{}` must give the module's best default sky.
  * `view = {fwd, right, up, onScreen(x, y), fov, yaw, pitch}`: the world's default camera (it looks along `-fromAzEl(yaw, pitch)`, for yaw 0 along (0, -0.18, -0.98)).
    `view.onScreen(x, y)` = normalize(fwd + x·right + y·up): the direction that appears at `(x, y)` of the default picture, in tangent units (not degrees).  At the default distance and 35° field of view the
    top edge of the picture is `y = 0.315`, the side edges of a 16:9 picture `x = ±0.56`, and the disc of the world is a circle of radius ≈ 0.31 round `(0, 0)`.
    Place heroes relative to it so they sit *beside* the planet, at `|x|` between 0.4 and 0.7 or in the upper and lower corners, not behind its disc.
  * `quality` the id of the tier (`low medium high ultra max`); the bake shader gets `uQuality` 0..4.
  * `shared.brightStars` an array any module may push `{dir: [x,y,z], flux, color: [r,g,b], spikes: 0..1}` to; the stars module (asked last) draws them as hero stars (and may add its own).
  * also in `shared`, for the modules asked later: `band` `{pole}` (the galaxy module: where the Milky Way runs), `hero` `{dir}` (the nebula module: the object beside the world), `lensZone` `{dir, reach}` (a black hole: no drawn hero star or star cluster inside it, since one behind it is drawn out into a perfect circle). A wonder that is not given a place takes the one farthest from the band and the hero.
  * `description` = `WS.gen.sky.describe(spec)`: `{kind, layers, intent}`.
* `uniforms` are set on the **bake** program, and also on the per-pixel program wherever it declares the same name (a chunk shared by both programs, like `skylens` or `skystars`).
  Names carry the module prefix: `uGal*`, `uNeb*`, `uStar*`, `uLens*`.  Arrays are set with flat arrays; keep them small (< 64 vec4); long lists go into a data texture only if truly needed (16 samplers max per shader;
  the per-pixel program already uses `uSkyCube` and `uSkyPop`).  `int`/`uint` uniforms take integers; `bool` takes `true`/`false`.
* `key`: JSON-able; anything that changes the baked picture must change `key` (the sky is only baked again when the key changes).  `cost`: relative heaviness of a 512² tile (1 = a heavy noise shader; the classic
  sky uses 3); the queue paces itself adaptively, but **no single 256² tile may take more than ~100 ms** of GPU time or frames stutter during a bake.
* A module must not read the DOM, `Math.random`, the clock.  `layout` runs on the CPU in microseconds, so do the maths here (orientations, matrices, colour tables) and give the shader finished numbers.

### 3.3 What the per-pixel pass gives `skyStarsPixel(vec3 rd)`

`rd` is the unit view direction of the pixel, drawn at the pixel centre rather than at the frame's sub-pixel offset (the `main` function of `SKY_FS` draws the "pixel-centre ray"): the pass runs once per frame and the engine averages up to 8 offset frames for a still view, but the stars are not integrated over that offset, so they must anti-alias analytically: a flux-conserving point spread function with sigma at least 0.55 px (a sub-pixel star is a dim point, never a flicker when the camera moves).  Available in the chunk: `uSkyCube` (`.a` = star density, use `textureLod(uSkyCube, d, 1.0).a`), `uSkyPop` (tint and age), `uPixelAngle` (rad per pixel), `uResolution`, `uCamForward/Right/Up`, `uTanHalfFov`, `uAspect`, `uJitter`,
`toPixel(dir)` (the pixel position of a direction, so a star can be placed at its true sub-pixel position), `gl_FragCoord.xy`, and the tuning uniforms of the classic stars: `uStarSeed` (a seed of this sky), `uStarDensity`
(the number of stars: **0 = none at all**), `uStarGain` (brightness grows with resolution so 4K looks like 1080p), `uStarSigma` (PSF width in px), `uResScale` (scale of halos and spikes with resolution).
The per-pixel code must be cheap: it runs for every pixel of every frame (target: the stars of a 1080p frame ≲ 1.5 ms).  The lens module's `skyLensDir` should be applied to `rd` before the stars are looked up.
Near a black hole a star's image is still a round point: the offset from a star is taken back to the screen through the inverse of the local derivative of the lens map (`stBend`, `stOffset`), and lensed stars have no diffraction spikes (spikes belong to the camera; bent ones read as drawn curls).

### 3.4 GLSL rules (ES 3.00 on ANGLE/Metal)

The bake shader declares `uint uSeed` (the noise seed of the whole sky: derive yours with `uSeed + 17u`...), `int uQuality` (0 low .. 4 max), `int uLayers`, `int uFace`, `float uFaceSize` *before* the chunks, so the chunks may use them
and the bake program has `#define SKY_BAKE 1`.  The chunk `skylens` is compiled into **both** programs (the bake and the per-pixel pass): code in it that needs bake-only names (`uQuality`, `uSeed`) goes between `#ifdef SKY_BAKE` and `#endif`.

`#include "noise"` (gnoise, fbm, ridged, curlSphere, worley, ...), `"hash"` (pcg3d), `"color"` (blackbodyChroma, luma, sRGB), `"common"`, `"cube"`, `"frame"` are available.
Reserved words: `sample`, `filter`, `common`, `input`, `output`, `half`, `active`, `patch`, `partition`, `smooth`, `flat`.  No implicit int→float; float literals need a dot.
Loops with non-constant bounds are fine and compile *much* faster than unrolled ones; a function called from many places is inlined by ANGLE: keep the bake shader's total size modest
(the four modules together should compile in well under ~3 s).  Cube-face seams: sample any 3D noise by *direction* (not by face uv) so there are no seams.
Anti-alias by `r.fp` (fade detail below a texel instead of aliasing it; the preview bake is 256² and its texels are 6× larger than ultra's).

### 3.5 The great clouds (raymarched)

The vistas `cloud-*` are not drawn by the nebula module.  A cloud is a volume of dust all round the viewer, lit by a few fires, and every
texel of the sky cube marches a ray through it (`src/render/sky-cloud.js`; the numbers of each cloud are in `src/gen/sky-clouds.js`).
`nebula.cloud` in the intent names one: the pass `cloud` then takes the place of `nebula` in the bake and lays the cloud over the galaxy.

There are seventeen: `storm furnace rose crown abyss echo fen hollow burst rift columns embers cliffs pillars frost amber dawn`.

* **Boxes.**  Three 3D textures are worked out first: `grain` (256^3 RGBA8, noise), `shapes` and `shadows` (192^3 RGBA16F, 128^3 at low
  and medium).  They take about 180 MB of video memory, freed when the sky is done unless a sharp copy still needs them.  A light echo
  also lists where its pulses cross each ray (the define `CL_PULSES`).
* **Exposure.**  Each sky is read before it is baked: 2048 rays over the ring round the world in the default view (`uClMeterOn`).
  A cloud brighter there than the limits (`LIMITS` in `sky-cloud.js`: nine tenths below 0.20, 99 % below 0.32, in the light the clouds
  were painted in) is dimmed to them, never below 0.12; a darker one is shown as painted.  Without this, a seed whose cloud stands close
  to a fire washes out half the picture.
* **Order on the queue.**  The sky shows at once without the cloud; then the boxes and a 256 cube with the cloud; then the sharp copy
  where the camera looks; and the sky's own cube *behind* the planet's bake (`TaskQueue` tasks with `idle`, which run in small batches
  so that frames stay smooth).
* **The sharp copy.**  A cloud has structure down to a screen pixel.  Its colour is baked into a second cube (RGB10_A2, light on a log
  scale, alpha 1 where baked) sized to the screen: texels about 1.75 pixels, up to 2048 at medium and 4096 above, none at low.  Only
  the tiles the camera sees are baked, and newly seen ones when it turns (a whole 4096 cube is 100 million texels and took minutes).
  With it the sky's own cube is 512: it lights the world and fills in until a tile is there.  Offline renders bake what they see at once.
  The sky counts as complete once all in sight is sharp.
* **Memory.**  While a cloud sky is shown, up to about 610 MB of video memory: the sharp copy (400 MB at 4096), the boxes (180 MB, kept
  to bake what comes into view), the small cube and scratch.
* **The limb.**  Over a cloud the densest air and the clouds seen edge-on would draw a black ring round a world, and the air a red one:
  the composite lets the sky through more evenly past the edge of the disc (`uSkySoft`, 1 only under a cloud sky).
* **Composition.**  The whole sky is turned so that the cloud's first fire stands at `nebula.cloudAt` beside the world.  The sky seed
  gives another cloud of the same kind (the noise shifted, the fires turned, stronger or weaker); `nebula.cloudVariant: 0` shows it as it
  is written down, `nebula.cloudTurn: false` leaves its own orientation, `nebula.brightness` is its exposure.
* **Colour.**  The clouds were drawn under the ACES film curve.  The pass writes the light that the default tone map (AgX) shows as those
  colours (`tonemapAgxInverse` in `src/shaders/common.js`); with `aces` or `neutral` chosen under Rendering they look different.
* **Weight 0.**  A world's own choice never lands on a cloud, so no existing sky changed when they were added.
* **Stars.**  A cloud sky asks the stars module for many round stars (`density` 2.4, `size` 1.3, no spiked stars or clusters, as the
  clouds were painted), and its cloud pass thins the stars behind the dust (30 % of them stand before it, or a viewer deep
  inside would see none) and leaves their colour alone.
* **Distance.**  `nebula.distance` from -1 to 1 moves the cloud, not the viewer (its dust with the noise it is cut from, its near
  fires): at -1 the viewer is at its middle, the windows closed and the second fire brighter; at 1 it is off along its heart, seen
  whole from outside, with a window into it.  0 is the cloud as written.
* **Options.**  Tune shows a group with the cloud's name (`src/ui/controls/sky.js`): the colours of its lights and shadows, fifteen
  sliders of distance, shape and composition, *Surprise me* and *New cloud*.  They write `sky.cosmos.nebula.<key>`, so they travel in links and
  planet files; `src/gen/sky-cloud-options.js` lays them over the cloud.  While a changed cloud bakes, the old one stays on screen.

## 4. Photometric ladder

Linear scene-referred radiance as the engine's post sees it (exposure 1, then AgX).  Art-directed, in this order of magnitude; the planet must stay the brightest large thing in a picture.

| thing | value | looks like |
|---|---|---|
| void between everything | 0.0004 – 0.001 (the haze floor is 0.001) | black with a hint |
| faint disc of the Milky Way, far from the centre | 0.004 – 0.012 | a dark-grey, readable band |
| bright Milky Way, star clouds | 0.015 – 0.04 | mid-dark grey: clearly a band |
| bulge, the brightest part of the band | 0.05 – 0.15 | bright warm glow |
| typical nebula glow | 0.01 – 0.06 | coloured, quiet |
| nebula cores, bright knots | 0.15 – 0.6 (small areas) | the eye goes there |
| faint resolved stars | 0.01 – 0.1 (per pixel, peak) | specks |
| bright stars | 1 – 40 (peak; bloom makes the halo) | points that glow |
| sunlit planet | 0.3 – 1 | the hero |

The nebulae are drawn with palettes muted to natural-colour photographs (dusky rose, teal grey, brown) and then exposed by `uNebTone` (exposure 0.62, saturation 0.9; intent `nebula.exposure`, `nebula.saturation`).  Signal red and neon were what pulled the eye off the world.

AgX maps 0.05 to a mid-dark grey, so a band at 0.02–0.05 is plainly visible and a nebula at 0.03–0.06 reads as colour; do not raise the whole sky to "make it visible": make it *structured*
(contrast between dust and glow) and give the eye something to land on.  COLOR-BIBLE rule 6 ("quiet sky: nebula ≤ 0.3, milkyWay ≤ 0.6") is replaced for the cosmos sky: the legacy `spec.sky.nebula` and
`spec.sky.milkyWay` values are ignored by it; `spec.sky.starDensity` still counts, and `spec.sky.tint` still tints the classic sky.  The planet remains the hero by *placement and brightness ladder*, not by an empty sky.

## 5. What "awe" means here (the look goals)

**Luminous, not smoky.**  The classic sky is dim "smoke": soft fbm clouds multiplied by colour.  Real deep-sky images are built from:
* *edges* (ionisation fronts, shocks, dust-lane borders), *filaments* (turbulence, magnetic threads), *shells* (bubbles, remnants), *silhouettes* (dark clouds in front of light),
* *a wide dynamic range* in one frame (a dark lane next to a glowing core), *colour that means something* (hydrogen red, oxygen teal, sulphur gold, reflection blue, dust brown, old stars gold, young stars blue-white),
* *scale* (large smooth structure carrying medium structure carrying fine structure; star clouds with grain),
* *depth* (near dust dims far light; foreground stars over background glow; reddening).

**The Milky Way** (inside a galaxy): a band with a bright warm bulge, thin blue-white arms, a dark rift of dust running along it with branches and fine filaments, star clouds, pink HII knots,
a million resolved stars of every magnitude with the reddening of the dust.  **A neighbour galaxy**: a spiral with arms, dust lanes, a bar or a bright core, star-forming knots, a halo, tilted; or edge-on with a dust lane; plus faint
distant galaxies.  **Nebulae**: not just "clouds": pillars, bubbles, filaments, shells, reflection wisps round hot stars, dark Bok globules; palettes from nature (Hα/OIII/SII, reflection blue, dust brown)
and a *different* nebula for every seed.  **Stars**: a luminosity function with many faint and a few bright stars, colours from blackbody temperatures tied to the population, point spread functions that conserve
flux (a sub-pixel star is a dim point, never a flicker), clusters (open: a few dozen blue stars with haze; globular: a dense swarm resolving to stars at the edge), a few diffraction-spiked heroes.
**Wonders**: lensing, a black hole with a glowing disc and an Einstein ring, a supernova remnant.

**Anti-patterns** (each one has been seen in procedural skies; a render that shows one is not finished):
smoke (low-contrast fbm blobs); the same shape repeated (every nebula a rotated copy); symmetric or "radial" blobs; a lattice or grid in the stars (cell structure visible at 1:1, or stars lined up along cell edges);
banding in smooth gradients (16-bit is enough, so it means an 8-bit step or a too steep ramp); hard cell/tile edges or cube-face seams; combing / moiré from sampling noise below its Nyquist; ringing outlines round stars;
neon or fully saturated colour; rainbow gradients across one object; mud (grey-brown mix of everything); the Milky Way as a straight uniform stripe; noise that is obviously one octave stack at one scale;
a sky that is identical for every seed.

## 6. Budgets and rules

| | budget |
|---|---|
| full bake at **ultra** | ≲ 4 s on this machine (Apple GPU through ANGLE/Metal), medium ≲ 1 s: the cost scales with the texel count (ultra 14.2 M texels, medium 3.5 M), so reduce steps/octaves with `uQuality` (0 low .. 4 max): e.g. ray steps 24 / 40 / 64 / 96 / 128 |
| compile time of the whole bake shader | ≲ 3 s |
| per-pixel pass | the stars must stay real-time at 4K on a laptop GPU: total sky ≲ 3 ms per frame at 1080p (it is drawn every frame, before accumulation) |
| memory | no increase of the cube sizes; cube1 (RGBA8) adds 25 % to cube0 (RGBA16F) |
| determinism | same spec → same pixels; the bake must not depend on the tile order or on the face |
| preview | the 256² preview is drawn first (`bakeInfo.preview` ms, includes the compile): it must be a faithful small copy, because it is what a body switch shows for a moment |
| uniforms | ≲ 128 vec4 of uniforms per module; no textures |

Never raise a budget silently: write the measured numbers in your report.  A feature that is too slow at ultra gets a lower step count at lower `uQuality`, a cheaper variant, or is cut.

## 7. The laboratory

```bash
node tools/sky-lab.mjs --out /abs/dir [--scenes blue,wide0,wide90,pano] [--q ultra] [--size 1920x1080] [--seed N] [--extra "skykind=cosmos&skylayers=galaxy"] [--sheet] [--bake] [--root <project root>]
python3 tools/sky-sheet.py out.png --cols 2 --width 1800 a.png b.png ...        # contact sheet;  --crop X,Y,W,H  shows that region of each picture 1:1
```

Scenes: `blue` (Terran, default view), `crescent` (lit from the side), `gas`, `moon` (airless: the sky matters most), `rings` (a system), `lava`, `ice`, `desert`, `far` (the world at distance 5.5),
`vista` (distance 11: a small world in a big sky), `wide0 wide90 wide180 wide270` (the sky alone, 100° across, looking along yaw 0/90/180/270, no world, no sun) and `pano` (the whole baked cube as one 2:1 picture, exposure ×4).
`--bake` also reports the GPU time of a full bake (`bake.ms`, synchronous).  `--seed N` replaces the seed of every scene (the sky of a world follows its seed).  At most three labs use the GPU at the same time, on this machine:
a lab started while three run waits for a free slot by itself.

Pictures are PNG files: **look at them** (the Read tool shows an image).  Judge at `--q ultra` (1536 texels per cube face); never tune at `max`.  Use `medium` + a small `--size` for the fast
loop of editing, and **always check 1:1 crops** (`--crop`) of a 1080p picture for lattices, combing, banding, outlines, seams before saying a result is good.  Judge on at least six different seeds: the sky of every seed must be different and good.

Shaders that fail to compile or run print the GL error in the lab's output and the picture stays black or classic: read `report.json` in the output directory.

## 8. The rubric

Score each criterion 0–10 on pictures at ultra; the first four decide.

| weight | criterion |
|---|---|
| 30 | **Awe**: a luminous, deep, photographic sky; contrast between dust and glow; somewhere the eye lands; colour that means something |
| 20 | **Structure**: fine and large structure together; edges, filaments, lanes; not smoke; not the same shape twice |
| 15 | **Colour**: rich yet natural, harmonious, no mud, no neon; different palettes across seeds |
| 15 | **Cleanliness at 1:1**: no lattice, seams, banding, aliasing, combing, outlines; stars sharp and stable |
| 10 | **The planet is the hero**: brightness and placement keep the world the focus in `blue`, `crescent`, `gas`, `moon`, `rings` |
| 10 | **Cost and robustness**: bake and compile times within budget, deterministic, no GL errors, sane at `low`, `medium` |

## 9. Vistas

A *vista* (`WS.gen.sky.KINDS`) is a recipe of intents.  Thirteen can be a world's own choice; the seventeen `cloud-*` vistas (section 3.5)
have the weight 0 and are only chosen by name:

| id | label | what it shows | weight |
|---|---|---|---|
| `milky-way` | Milky Way | Our own galaxy from inside: a band of stars with a dark rift of dust and pink glowing regions. | 28 |
| `core` | Galactic core | Looking towards the heart of the galaxy: a warm, rich bulge shining through the dust. | 8 |
| `rift` | Great rift | The dark lane of dust dominates: black clouds against the glow of the band. | 6 |
| `nursery` | Stellar nursery | A glowing cloud of gas where stars are being born (by the seed, pillars against a cavity or a cloud cut by dark lanes). | 11 |
| `bubble` | Blown bubble | A shell of gas blown by a hot star, rimmed with red filaments. | 7 |
| `planetary` | Planetary nebula | The glowing ring of gas a dying star has cast off. | 5 |
| `remnant` | Supernova remnant | The torn shell of an exploded star, a web of glowing filaments. | 5 |
| `reflection` | Reflection nebula | Blue dust lit by bright stars, in fibres and veils. | 6 |
| `spiral-vista` | Neighbour galaxy | Another galaxy hangs in the dark, a spiral with its dust lanes. | 8 |
| `globular` | Globular cluster | A dense swarm of old stars beside the world. | 5 |
| `void` | The void | Almost nothing: a handful of distant galaxies, and the dark. | 3 |
| `singularity` | Black hole | A black hole with a glowing disc, bending the stars round it. | 3 |
| `einstein` | Gravitational lens | A distant galaxy bends the light behind it into a ring. | 2 |

A world gets one through `spec.sky.kind`: `cosmos` calls `WS.gen.sky.choose(spec)`, a weighted draw from `spec.sky.seed` that leans on the world's `typeId` through `BIAS`; `classic` selects the old sky;
`auto` (or absent) is the classic sky; a vista id names that vista.  `spec.sky.cosmos` is laid over the intent of the vista module by module (`galaxy`, `nebula`, `stars`, `lens`), and `spec.sky.layers` filters the
modules for development.

A hero nursery is one of two pictures, chosen by the seed: dark pillars against a lit cavity (`pillars`) or an irregular glowing cloud cut by dark lanes (`cloud`), so that worlds do not share one composition.  Shells (bubble, remnant) turn their lit side to where it can be seen, away from the world.  The black-hole recipe puts the Milky Way on the far side of the world from the hole: a hole in front of the band winds it into rings.

Every recipe is composed round the world's default view.  The planet stays the hero: a vista's hero (a nebula, a neighbour galaxy, a lens) stands on one side of the world and the heart of the band on the
other.  The `side` (+1 or -1) is drawn from the sky seed and passed to the recipe functions; positions are given through `view.onScreen`, with the heroes beside the disc at `|x|` about 0.4, rather than
behind it.

The kind of sky, the light of the Milky Way and the nebula, a wonder and the seed are in Tune → Sky.

## 10. Status

The cosmos sky is built and is chosen by `spec.sky.kind = 'cosmos'` or a vista id. The classic sky is the default: the cosmos bake shaders are
many times larger, and slow shader compilers (Direct3D's FXC behind ANGLE on Windows, software renderers) took minutes over them.  The four modules `galaxy`, `nebula`, `stars` and `lens` are assembled by `src/render/sky-cosmos.js`;
`src/gen/sky-kinds.js` supplies the 13 vistas and the weighted choice.  `src/ui/controls/sky.js` exposes the group in Tune, and `src/main.js` reads the development URL parameters.

Measured on an Apple M4 Max (ANGLE/Metal, Ultra: 1536 texels per face, 1080p):

| what | cost |
|---|---|
| whole bake, mean of seven skies | about 0.74 s |
| the very first sky on a machine (shader compile, first draws, bake) | about 3.1 s |
| per-pixel sky pass, one 1080p frame | about 1.75 ms |

The great clouds cost far more than the other vistas, which is why they are only chosen by name.  On the same machine, at High with a
1927 x 2180 picture (Rose): the cloud shows 0.5 s after the bake starts, what the camera sees is sharp after 1.5 s, a turn of 26 degrees
is sharp again in 1.0 s, and the 512 cube behind is done after 5.4 s.  A whole 1536 cube (Ultra without a sharp copy) takes 3 to 6 s,
above the budget of section 6.  Their pass compiles in about 1.1 s; its size for a slow compiler is about 7 500 tokens (8 600 with
pulses).  Nothing about them has been measured on Windows.

Known limits: one cube texel is about 2.3 screen pixels in a 35 degree view (about 9 in an 8K film frame), so glows, nebulae and remnant threads are soft there and only the stars are crisp; the nebulae still look painted rather than photographic up close; a hand-picked black hole on a sky whose main nebula fills that side winds the nebula into rings (physically right, but it looks busy); round any black hole the faint sky straight behind it shows as a dim ring (the Einstein ring).

The tests and tools that belong to it are `node --test test/sky.test.mjs test/sky-modules.test.mjs test/sky-controls.test.mjs`, `node tools/sky-lab.mjs` and `python3 tools/sky-sheet.py`.
