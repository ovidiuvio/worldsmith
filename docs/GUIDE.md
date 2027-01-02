# Worldsmith user guide

What the app does beyond looking at a planet. For the code, see [ARCHITECTURE.md](ARCHITECTURE.md).

* [Recording video](#recording-video)
* [Sky](#sky)
* [Cinematic mode and music](#cinematic-mode-and-music)
* [Giants and moon worlds](#giants-and-moon-worlds)
* [Looks and derived types](#looks-and-derived-types)
* [Export maps above Max](#export-maps-above-max)

## Recording video

**Export → Video** records the 3D view in real time, up to 8K, as WebM (VP9, VP8 or AV1), MP4 (H.264 or H.265/HEVC)
or MKV (VP9), depending on what the browser and GPU can encode. It captures the canvas directly, so the interface,
cursor and overlays never appear in the recording. It starts at 4K MP4 with H.264 where the browser and GPU allow it: the
window's shape within 3840 × 2160 (2160 × 3840 when the window is tall), so a 16:9 window gives 3840 × 2160 and a 4:3 one
2880 × 2160. The Cinema tab films with the same settings. The same API is available as
`WS.app.recordVideo({fps, longEdge, format})`, which resolves to a handle with `stop()` and `discard()`.

## Sky

The default sky is the classic one, which builds quickly on every computer. **Tune → Sky → Kind of sky** offers the cosmos sky: a Milky Way with dust lanes, nebulae, resolved stars with colour, neighbour galaxies and rare wonders such as a black hole, in 13 *vistas* (kinds of sky) chosen from the world's type and seed or picked by name. It takes much longer to build on some computers (Windows browsers in particular). The list also offers seventeen **raymarched nebulas** (*Storm nebula* … *Dawn nebula*): clouds all round the world that sharpen first where you look. With one chosen, a group with its name lets you make your own: its colours, its shapes, how far off it is (**Distance**: from deep inside it, all around you, to seen from outside), where its heart stands, or **Surprise me** for a random one. A nebula takes a few seconds and several hundred megabytes of video memory. **Tune → Sky** changes the kind, the Milky Way and nebula light, the stars, a wonder and the seed; the URL parameters `skykind`, `skylayers` and `skycfg` do the same for development, and `skyonly=1` draws the sky without the world. See [docs/SKY.md](SKY.md).

## Cinematic mode and music

The **Cinema** tab (key `C`) directs the camera along *observation patterns*: Grand tour, Slow orbit, Descent, Flyby,
Terminator, Phases, Polar survey and Time-lapse, and **Nebula** for skies with a nebula: the camera stays out, and the planet, always whole in the picture, drifts past the nebula's heart. Each is a chain of shots (arrival from deep space, orbit, dive, a low skim
along the horizon, a hyperbolic flyby, a polar pass, a full cycle of the star's light, a time-lapse, ascent, departure) that
flow into one another without a stop or a step back. The same world and pattern always give the same film; another world gives
another. A film opens on the lit side of the world: if the star as you have it (the Crescent view, a sun set by hand) would leave the first
camera on the dark side, the opening turns to face it, and the film goes on in your lighting. Pick a pattern and a pace, then **Play** (a live preview with the interface hidden; click, scroll or Esc ends it and
returns to your view) or **Record film**, which waits for the finished world and records the pattern from black to black at
the resolution, frame rate and format chosen under Export → Video, with the music from its first moment.

**Systems: giants with moons, moons under a giant.** A world that belongs to a system also gets patterns that travel between its bodies, offered only
where the bodies exist: the **System tour** (arrival, orbit, a close pass of one moon, a hop across the giant to another, a pass of that one, a pull-back;
needs two moons), the **Moon hop**, the **Orrery** (time running 30 times faster, the swarm as points of light; two moons, or one and a swarm), the
**Shadow transit** (about a radius over the cloud tops beside a moon's shadow as it crosses the disc, then up to see the moon, the disc and the shadow together; offered
when a moon has a transit) and, for a moon under a giant, the **Eclipse season** (the giant slides across the star: it meets the limb, goes out, returns)
and the **Giant rise**. On a giant that has moons the plain **Flyby** is a flyby of a moon (arrival, one glancing pass, departure), since a giant has no ground to go down to. The passes are flown like the asteroid-field flybys: close, on a glancing heading about 50 degrees off the line to the giant, with
the giant and the other bodies layered behind the subject, the speed peaking at the closest approach, a modest bank and a 38 degree lens. The camera never
goes into a body or nearer than 1.05 times its radius and its air. Each such film owns the world's clock for its length (a constant multiple of your time
speed, started at the best moment: an eclipse or a transit inside the film, moons in good light where the camera passes them) and puts it back afterwards.
The **System expedition** (a giant view with at least three living moons, such as the Ringed colossus): the whole system first (arrival, then the orrery, the rings
and the orbits turning), then each living moon in turn, innermost first, on a line chosen for the picture it makes and not the same one twice: a lit pass (the
moon in a gibbous light with the giant lit and filling the rest of the frame) or a crescent with a sun at its limb or beside the giant, both suns in the frame where
there are two. The camera crosses the giant between the moons at an angle that opens the rings. The world's clock quickens where the moons need it, never
backwards. In the picture a pass makes, the HUD moves to the moon (see the HUD section).

A game-style **HUD** can be burned into the picture (Cinema tab → HUD in the picture; Export → Video → HUD in the picture; Export →
Screenshot → Burn in the HUD). It is drawn into the canvas, so videos and screenshots carry it: the world's name, type and size
class, a data table (radius, mass, gravity, day and year, temperatures, pressure, water, moons, orbit, star), habitability, the
atmosphere mix, hazards and resources, and live telemetry from the camera (altitude, orbital velocity, sun elevation, latitude and
longitude under the camera, a mission clock, an altitude ladder, a vertical speed). *Title* shows only a title card at the start;
*Full* keeps everything on screen, with the phase of the flight as a flight computer would name it, read from the telemetry
(long-range scan, approach, inbound, high or medium or low orbit, atmospheric entry, ascent, surface survey, terminator crossing,
polar pass, night pass ...; never the name of a camera shot), and banners when the camera comes down through a height or passes
its closest approach. In a film of a giant that goes by one of its moons, **the HUD moves to the moon** while the camera is near it (within 14 of its radii): the
moon's name, type and data (with its orbit and period round the giant), and a telemetry that is the camera's from the moon (altitude above its surface,
the point below, the speed of a circular orbit round it, its own phases: a pass reads PERIAPSIS at the closest approach). Its readout plays as the camera
comes (the scan line, the name typing in, the rows). **A body has its readout once**: the giant has it at the start of the film, each moon when the camera first
comes to it, and nothing is introduced twice. When the camera leaves a moon the giant is not introduced again (the Survey style then draws only the frame, the
altitude ladder and the telemetry, which leaves the picture clear for the crossing; the other styles show the readout as it is when settled), and a moon the
film passes twice does not get a second one. The title card, too, is shown once for each body. Seven **HUD styles** draw the same content as different pictures:
*Survey* (a clean scanner readout), *Cockpit* (an amber flight deck with an artificial horizon, speed and altitude tapes, an
orbit scope and altitude warnings), *Mission control* (a launch-webcast overlay with a big T+ clock and a ground track),
*Terminal* (a 1979 ship's computer typing out its readout in green phosphor), *Hologram* (translucent teal glass and gauge
rings), *Documentary* (letterbox bars, serif titles, a chapter card for each phase of the flight, one fact at a time) and *Arcade* (hexagonal
stat tiles, colour-coded resource chips and a scan pulse).

**End credits.** When a pattern ends the HUD fades, the picture dims, and a card in the Survey HUD's own language (the world's accent
colour, a viewfinder of corner brackets, a scan line, a big light name that types in under a cursor, hairlines and rows, all centred) says
*made with* WORLDSMITH, then who created the film and any extra lines you set (Cinema tab → End credits: a switch, *Creator* and
*Additional lines*). A line written `Music: Weightless Horizon` becomes a row with a label; any other line is a row of its own. The card
is drawn into the canvas, so a film carries it; it lasts six to ten seconds depending on how much it says, the music plays on under it
and fades with it, and **Fit the film to the music** counts it. It says nothing you did not type: with no name set it is *made with*
WORLDSMITH alone. From code: `WS.app.cinema.credits = {enabled: true, creator: 'Ada', info: ['Music: …']}`, or `film('grand', {credits: false})`
for none.

Cinematic runs, live and recorded, are drawn at the **full resolution** of your view: the engine's usual habit of drawing
softer frames while the camera moves (down to half the width, to hold 60 fps) is off for a run, so a slower GPU shows fewer
frames per second instead of a blurrier picture. **Full resolution frames** in the Cinema tab turns that back on if you prefer
the frame rate, and the panel shows what the run is really drawn at while it plays. A film is drawn at your quality tier
(Tune → Rendering); **Film quality** can rebuild the world at Ultra or Max just for the recording and then put your tier back.
A page that is not on screen is not drawn, so a film stops if its window is hidden: keep it in front while recording.

**Rendering a film offline.** *Render film offline* (Cinema tab) makes the film frame by frame instead of recording it in real time. Every
frame is drawn at the instant it belongs to (the camera, the star, the HUD and the credits are stepped on a clock of their own) at the
full size, from several **samples** jittered over the pixel and spread over a **shutter** interval (motion blur), and encoded with
WebCodecs into MP4 (H.264 or H.265), WebM (VP9, VP8 or AV1) or Matroska; the music is rendered offline beside it and muxed in, in step to
the frame. It takes longer than the film lasts and comes out the same anywhere: the window may be hidden or behind others, and the same
world, pattern, take and parameters give the same pixels (the world's own clock starts at `time`, 0 unless you say), so a small preview shows
what the final render will. A render can cover a stretch of the film (`start`, `end`), fit the pace to a track, start from the camera, rebuild the
world at Ultra or Max for the render, and be cancelled; everything it changed is put back. Roughly 10 ms a frame at 640 x 360 with a few samples,
30 ms at 720p with 8; a 4K film at 16 samples takes hours, which is what it is for.

```js
const r = await WS.app.cinema.render('grand', {
  pace: 1, fps: 30, longEdge: 3840, samples: 16, shutter: 0.5, format: 'h265', music: 'auto',
  hud: 'full', hudStyle: 'cockpit', credits: { creator: 'Ada', info: ['Music: Weightless'] },
  start: 0, end: null, time: 0, variation: 0, onProgress: (p) => console.log(p.fraction), signal: abort.signal,
});                                        // r.blob, r.filename, r.frames, r.duration, r.warnings ...
WS.cinema.RENDER_PARAMS                    // every parameter: name, type, default, range and what it does
await WS.app.cinema.estimateRender('grand', { longEdge: 3840, samples: 16 })   // a rough time, from a few timed samples
```

```bash
node tools/cinema-render.mjs --pattern grand --long-edge 1280 --samples 8 --format h264 --music weightless --credits 'Ada|Music: Weightless' --out film.mp4 --verify
node tools/cinema-render.mjs --help        # every parameter, with what it does (it opens headless Chrome; no window needs to be in front)
```

The **music** is generated, never loops and differs for every world: choose a track in the Cinema tab (or under Export → Video →
Music, or with the ♪ button in the top bar), or **Auto** to fit the world on screen. Whatever is chosen is recorded into videos
and films (WebM with Opus, MP4 with AAC). **Hear it on the speakers** off keeps the sound out of the room but in the file.

**The soundtrack.** Twelve recorded tracks ship with the app, listed under *Soundtrack* beside the generated ones
([music/soundtrack](../music/soundtrack/LICENSE.md), CC BY 4.0). A film can be fitted to any of them.

**Your own music.** In the Cinema tab, **Add music** takes audio files (MP3, M4A, Ogg, Opus, WebM, WAV, FLAC: whatever the
browser can play, up to 30 minutes and 80 MB each), and dropping them on the page does the same. They appear under *Your music*, level-matched to the
generated tracks, and a copy is kept in this browser, so they are still there after a reload; the **×** on a track removes that
copy and leaves your file alone. Nothing is uploaded. Clearing the site's data clears them, and where a browser will not store
them they last until the page is closed.

**The part that plays.** When a recorded track is chosen (the soundtrack, or your own), the Cinema tab shows where it starts
and ends and its **Level**. Drag **Start at** and **End at**, or play the track and press **Start here** or **End here** at the
moment you want; the music moves there at once, and the track's row shows the length that plays. Music that lasts longer than
the part goes back to its start. Videos, films and offline renders play the same part, and **Fit the film to the music** fits
the film to it. **Level** makes the track up to 12 dB louder or quieter than the level it was matched to. **Whole track** goes
back to all of it. The choice is kept for each track in this browser, and cannot change while a recording or export runs.

To have tracks travel with the page instead (a build to hand to someone, or a render from the command line), put them in a folder
(the files stay where they are) and pack them:

```bash
node tools/pack-music.mjs --from /path/to/my/music
```

They appear under *Your music*, level-matched to the generated tracks (the tool measures them with ffmpeg), and **Fit the film to
the music** sets the pace so a pattern ends when the track does. The tool writes `music/pack/`: a small list and one script
chunk per track, because a page opened from `file://` cannot fetch audio files but can load scripts. The folder is
git-ignored; without it the browser console reports one missing file, which is harmless. `node build.mjs` copies the
music chunks to `dist/music/`: keep that folder next to the html. A `library.json` beside your files can rename a track or
give it a mood and a blurb. From the command line and from code your packed tracks are named `my:<id>` and the soundtrack's
`ost:<id>` (`--music ost:weightless-horizon`); tracks added in the app are `own:<id>`.

From code: `WS.app.cinema.play('flyby')`, `.film('grand', {longEdge: 3840, fps: 60, format: 'h265'})`, `.seek('descent', 30)`;
`WS.audio.select('auto'); await WS.audio.play()`; `WS.app.recordVideo({music: false})` for a silent video.

## Giants and moon worlds

A gas or ice giant can have moons of any type, and any terrestrial world can hang under a giant. The same system is seen two ways: the
**giant view** (the giant at the middle, its moons around it) and the **moon view** (one world, with the giant filling part of its sky).
**Click a moon** and you are there, with the giant in its sky; **click the giant** in that sky and you are back, or **click another moon** in it to go straight to that one. No button, no menu: a moon is a world whose parent is a giant, and the way between worlds is the click. Every moon can be gone to, a body too (it becomes the airless world its surface is, and comes back as it was if you changed nothing of it), and nothing you changed is lost on the way.

* **Moons of any type.** A moon is a *body* (the cheap airless ball the presets always made) or a *world*: any of the 76 terrestrial types
  as a full world with its own terrain, air, clouds, seas and night lights. Eight *kinds* (verdant, ocean, arid, frozen, volcanic,
  airless, exotic air, built) group the types and set sensible defaults. Size is independent of type: a moon can be a small world, an
  Earth-sized one or a super-Earth up to four Earths across (never more than half its giant), and keeps the moons its own type gave it.
* **Many moons.** A giant lists up to 16 moons in a plain list (one row each: what it is, how big, how far; switches to draw it as a real world, hide it or remove it); the largest eight are drawn as spheres, the rest as points of light, and a
  **swarm** of minor moons (up to 200) is described by its statistics (count, size and orbit range, eccentricity, inclination, how many
  run backwards, and how brightly the dots are drawn). A very large giant gets many by default when its system is generated.
* **Sizes everywhere.** Every terrestrial and gas world has a **Size** group (radius in km, live, no re-bake, with named classes to start
  from: Mars-sized to a huge rocky world, Neptune-sized to a colossal giant); a moon's row shows its size in km and Earth radii, and its own panel in km, Earth radii and Moon radii.
* **A moon is edited as a world.** Click its row (or the moon) and you are in its own panel, the one every world has: world type, seed and look, **Size**, air, cloud
  and sea, and in **Giant in the sky** the orbit in giant radii (with the giant's width in that moon's sky), eccentricity, inclination, orbit position,
  direction, locked to the giant or spinning (hours), axial tilt. The list keeps only what is about the moon among its brothers: real world or plain ball, shown
  or hidden, removed. *Add a world* makes a world of the type chosen in the select above it (any, by the heat of the giant, or one of the types, grouped by kind).
  Giant size is `physical.radiusKm` (20,000 to 160,000 km). A *Generate system* button builds a system by rule: the first moon just outside the rings and
  each next one a quarter or so farther out (most of the moons within a few ring radii, a long list packed as close as 12 % apart rather than out past 13 radii), their orbits tilted (a third near the giant's equator, the rest
  by 4 to 20 degrees, about nodes of their own), hot kinds on inner orbits, icy ones outside, the heat set by the giant's class.
* **Click a body to go to it.** A click on a moon of a giant, on the giant in a moon's sky, or on another moon in that sky goes there (hover says so). What has
  nowhere to go is selected instead: the giant in its own view, a point of the swarm, and the moons a rocky world has of its own; the Tune panel goes to that body (a
  row is marked) and a thin ring with a small label follows it in the picture; the pointer over a row of the Moons list shows that moon in the picture. Esc, a click on empty
  space or on the world you are on lets go; `[` and `]` step through the bodies while one is selected and Enter goes to it (a body behind the giant, or too small to
  click). Dragging, the wheel and pinching never select or go; a tap does.
* **Light that follows the geometry.** In the moon view the giant is the real giant renderer (bands, storms, rings, aurora). It lights the
  moon as a second light (*giantshine*: the giant's own mean colour times its phase and angular size: a Lambert sphere lights a moon with
  A * 2/3 * sin^2(theta) * phase(alpha) of the star's light), on the ground, the clouds, the air and the sea (the giant's disc is mirrored
  in the waves), and the star is hidden by the giant with a soft edge and a reddened limb. The moon's shadow falls on the giant's cloud tops
  and the giant's shadow on the moon. Orbits are Kepler orbits at a steady pace (*orbit clock* up to x400), a locked moon keeps one face to
  its giant, and the card can jump the clock to the **next eclipse or transit**.
* **Six starting systems** (a type, a seed and overrides, so any of them can be taken apart): Verdant moon under a huge giant, Ocean moon
  with a ring arc, Frozen trio, **Ringed colossus**, Furnace pair, Eclipse season. `WS.app` and the URL take them: `?system=ringed-colossus&seed=1`.
  The Ringed colossus is a turquoise giant of 118,000 km radius (1.65 Jupiters, with a great storm and an aurora) with a ring system more than three radii wide, four
  living moons on its outer orbits (jungle, a forest that glows by night, an emerald world, an archipelago ocean; Earth-sized and larger), a few small bodies
  and a swarm, under one sun.
* **A companion sun** (off by default). Any world can have a second star in its sky (Tune → *Companion sun*, `spec.star2`): its own disc, corona and lens flare, in its own
  colour, placed by degrees round the sky from the star (so a star that is moved takes it along). It gives no light of its own and casts no shadows (a
  companion far enough to be a disc is a few hundredths of the star's light); the first star lights everything.
* **Cinema.** Seven multi-body patterns (system tour, moon hop, shadow transit, orrery, eclipse season, giant rise and the **System expedition**) fly close,
  glancing passes between the bodies of a system; see the Cinema tab, the cinematic section above and docs/ARCHITECTURE.md section 13.
* **Everything is finished at your quality.** Going from a giant to a moon (a click) keeps the picture you have until the new world is finished at the tier on
  screen: nothing refines in front of you. The world you left is kept resident, so the way back is instant, and so is a moon you have been to (Ultra keeps one,
  High two, Medium and Low three; Max cannot hold two 6k worlds and rebuilds). A film of a giant that goes by its moons has every one of them real and
  finished before its first frame (the giant view draws two worlds at a time otherwise): they are baked together, up to a memory budget (about 4.5 GB; five worlds
  at Ultra), and the clock starts when they are done.

* **Every body at your quality.** Tune → Rendering sets one tier for the whole picture: the giant, its moon worlds, the giant in a moon's sky, the
  swarm. A moon world is built with the same cube size, ray steps, cloud detail and samples as the main world (the Max tier's 6k cube stops at Ultra's
  size for bodies that are not the subject, to fit a GPU), and both world moons are real worlds at every tier.
* **Bodies hide each other** along each pixel's ray: a moon behind the giant, a world behind a body or a body behind a world, a swarm moon behind any
  of them (`node test/browser/system-check.mjs` renders the overlaps and compares the pixels).
* **The giant's night side is quiet.** The flashes on the dark side read as tiny blinking dots from a distance, so they are off; **Night-side lightning**
  in the giant's Weather group (`gas.lightning.night`) brings them back, with their strength and colour.
* **Choosing a type for a moon.** In a giant's sky, picking a world type from the left list changes the moon's type and keeps the giant, the sun and the moon's size and orbit.
* **The expedition's camera.** Hops leave a pass at its own speed on a smooth path (one rise and one fall of speed, no kick), the view turns to the giant over the tail of
  each pass, and the first pass turns to its moon early so that the camera never looks straight down at the giant (a view near the vertical spins the whole picture).

Everything a system needs is in the spec (`spec.gas.moons`, `spec.system`) and survives share links, saved worlds and the URL `o=` overrides.
Worlds without a system are drawn as before (a giant's night-side flashes aside, see above).

## Looks and derived types

Many types offer **looks**, named starting points picked from the Look list under the seed (or `o={"look":"red-cap"}`
in the address). A long list is split into named sections. A new seed gives new geography in the same look; choosing a
look clears your other changes and **Reset all** returns to it. Ecumenopolis and Hydrocarbon open in a new default look
and keep the earlier one as **Classic**.

So do the 22 Earth-like types, which open in **Woven** (`src/gen/looks-woven.js`): land and sea broken up more finely, patchier
colour, a little more relief with slopes that catch much more light, clumped cloud and thinner air, each worked out from the
type's own values.

**Painted Belts** is an extra look of the Gas Giant (its default is unchanged): white zones against rust, crimson or gold
belts, the palette going with the seed, bigger swirls, fine threads drawn along the belts and less blue haze.

**Emerald World** (`emerald-world`, Telluric / Fertile) is the green planet of the catalog: emerald forest on every continent, jade and
turquoise shelves, a teal-green sea. The Biosphere Giant and the Verdant Giant gained green looks (Jade Bands, Teal Bands; Milk Jade,
Aurora Crown), and a green world makes a fine moon under a green giant (`?type=emerald-world&seed=1&o=` with a `system.giant` of
`biosphere-giant`, look `jade-bands`).

29 of the types are **derived**: generated as a base type, then shaped by a recipe of their own (rust desert,
two-tone moon, eyeball world, eight kinds of gas giant and so on). Ten of them (ochre fracture, tholin mosaic, jasper
marble and others) are painted by the mosaic surface generator.

**Living worlds.** 361 looks of habitable types have a colour identity and a geography of their own, on Woven's
terrain and light where the type opens in it; the Look list of each type names them, and a long list files them under
Earth landscapes, Other suns and skies, Imagined worlds or Art and craft. They live in six files in `src/gen/`:

| file | what is in it |
|---|---|
| `looks-living.js` | the helpers, and landscapes, Earth through time, terraforming, other suns, seasons, seas and skies |
| `looks-places.js` | real landscapes of Earth, each spread over a whole world |
| `looks-suns.js` | worlds shaped by their star, air, orbit and company |
| `looks-imagined.js` | invented worlds, and the five Tatooine looks |
| `looks-art.js` | worlds coloured after paintings, glazes, stones and textiles |
| `looks-forest.js` | twelve palettes for the Forest type, each read off a handful of colours |

How many of them each type has: Desert 23 · Arid 13 · Savannah 14 · Badlands 3 · Salt Flat 12 · Ocean 16 · Continental 15 · Terran 18 · Tropical 17 · Jungle 15 · Swamp 11 · Archipelago 24 · Pelagic 5 · Arctic 8 · Tundra 14 · Alpine 9 · Forest 28 · Atoll 8 · Mediterranean 18 · Boreal 15 · Monsoon 13 · Steppes 8 · Snow 6 · Prairie 9 · Highland 13 · Tidally Locked 5 · Gaia World 4 · Super-Earth 10 · Eyeball World 7.

Their skies are kept clear of violet: aurora fringes, night glow and the limb of the types that would turn it mauve are
set by the helpers (a giant in one of these skies also comes without its aurora).

**Tatooine** is five of the Desert looks, under Imagined worlds: a habitable desert under two suns and two moons, and its
Binary Sunset (both suns beside the night side), Salt Pans, Red Mesas and Before the Sands (shallow seas and green shores).

**Forest palette variants.** Under **Palette variant** in the colour controls, Forest also lists eight drawn from
science: black leaves under a red dwarf, golden leaves under an F star, autumn pigments, the true colour a satellite sees,
red Oxisol earth, Podzol taiga, serpentine barrens and humic blackwater. They change colour only, and no seed picks one by
itself.

To add a look, append to `src/gen/looks-solid.js` or `looks-gas.js` (habitable worlds go in `looks-living.js` or a themed file beside it, where
`world()` builds one from a foliage, a ground and a water palette, and `section()` names the part of the Look list that
the looks after it belong to); to add a derived type, add it to
`src/gen/types.js` with a `base` and write its recipe in `derived-solid.js`, `derived-mosaic.js` or `derived-gas.js`
([docs/FEATURES.md](FEATURES.md#looks-and-derived-types)). Then check it:

```bash
node --test test/types.test.mjs
```

```bash
node tools/contact.mjs --looks barren,gas-giant --seed 7 --q ultra --out qa
```

## Export maps above Max

Terrestrial worlds can be baked offline in tiles, up to 32768 pixels per cube face (needs Node 22 and Google Chrome):

```bash
node tools/bake-maps.mjs --type terran --seed 11 --size 32768
```

It writes one image per map per face to `dist/maps/`, plus `preview/` images to look at (a flat world map, two lit
globes and one full-resolution crop; `--preview-only <dir>` rebuilds them for an earlier export). Narrow a run with `--maps albedo,height`, `--faces px` or
`--window x,y,w,h`; `--help` lists every option. On an Apple M4 Max one 4096 tile with the seven terran maps takes about
4.5 s, so a full 32768 cube (384 tiles) takes about half an hour. The run is refused if the uncompressed size exceeds
the free disk space. Climate, hydrology and drainage are computed as at Max, so higher sizes show the same world with
finer coastlines and relief; surface colour gains little over land interiors. `node test/browser/tiled-check.mjs` compares the
tiled bake with the app's own.

To bake at full size and downsample to a compact, portable planet file, add `--planet P` (a power of two,
256..4096, that divides `--size`, with `--tile` divisible by `--size/P`):

```bash
node tools/bake-maps.mjs --type terran --seed 11 --size 32768 --planet 4096 --no-maps
```

This needs all six faces and cannot be combined with `--window`. The page produces one downsampled texture
per face in addition to the full-resolution maps. The result is written to `<out>/<type>-<seed>-<P>.planet`
(here `dist/maps/terran-11-32768/terran-11-4096.planet`). `--no-maps` (only with `--planet`) sends `maps: []`
to the page: no full-resolution images or previews are written at all. Otherwise both the images and the
`.planet` file are produced. A `.planet` file starts and ends with `WSPLANET`, holds one zlib stream per
texture and face, and ends with a JSON header giving the world's type, seed, overrides, spec, bake size and
texture layout; opening it in the app shows the baked planet without re-baking the surface maps.

A world edited in the app can be baked from its export (**Download world file** or **Save**) instead of `--type` and
`--seed`; output goes to `dist/maps/<file name>-<size>/`:

```bash
node tools/bake-maps.mjs --world my-world.json --size 32768 --planet 4096 --no-maps
```

To open one, drop the file onto the app window or use **Export → Spec and sharing → Open baked planet**. Light and
atmosphere edits keep the baked maps; changing the type, seed or terrain returns to a normal bake. `node
test/browser/baked-check.mjs` checks that a file opens byte for byte. At the same texture size a downsampled bake looks much
like a native one: the app's bake already smooths detail to suit its size.
