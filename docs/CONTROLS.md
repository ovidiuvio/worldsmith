# Controls: schema, plates, colourway, save and share

Every renderer family and every planet type offers its own controls, grouped, applied live where the renderer can and
re-baked where it cannot. A world is always `type + seed + overrides`; a control only writes an override.

## Files (src/ui/controls/)
| file | contents |
|---|---|
| `schema.js` | registry, `build`, cost rules, random values, sanitising of untrusted input (no DOM) |
| `colorway.js` | palette variant, seed shift, soil provinces, hue / richness / lightness per material |
| `tectonics.js` | plate controls of the terrestrial worlds |
| `terrestrial.js` | shared groups of the terrestrial family (terrain, climate, water, ground, cities, air, clouds, weather, aurora, rings, motion) |
| `types.js` | the signature group and palette colours of each of the 55 terrestrial types |
| `families.js` | gas giants, megastructures, belt and anomalies: family groups and a signature per type |
| `panel.js` | the Tune panel (`reveal(id)` opens a group, `widgetOf(id)` reaches a custom widget) |
| `moons.js` | moons and giants: a plain list of a giant's moons, cards for the moons a rocky world has of its own, the swarm, the *Companion sun*, *Giant in the sky*, *Size*; the pure logic is `WS.controls.moonLogic` |
| `studio.js` | plate studio map |
| `share.js` | saved worlds |

## Schema
```js
WS.controls.register(scope, (ctx) => [ { id, title?, order?, controls, widget?, actions? } ]);
WS.controls.hide(scope, [path | RegExp]);
```
`scope` is `'*'`, a family id, `'type:<id>'` or an array of those. Type registrations override family ones; the
`signature` group claims its paths, so a control appears once (only plate controls are repeated, so the plate group
stays complete). Controls the renderer returns from
`controls()` and nobody else defines are merged in, so new renderer parameters show up without schema work.

Control: `{ path, label, type: range|toggle|select|color|seed, min, max, step, options, def, hint, when(spec),
cost: 'live'|'rebuild', nullable, format: int|pct|deg|x|c, random: [lo, hi]|false }`. `def` is the value the code uses
when the spec lacks the path. A range or option list is widened at build time to include the world's own value.
Do not address array elements by index.

Shared group ids and their order are in `WS.controls.GROUPS`. To give a new type its controls, register
`'type:<id>'` with a `signature` group of about 6 to 12 entries, most defining first.

## Applying edits
`app.patch(path, value)`, `app.patchMany([[path, value]])`, `app.unset(paths)`, `app.resetOverrides()`. The engine
asks the renderer (`onSpecChange`); if it declines, the world is rebuilt while the old one stays on screen.

| level | what happens | which |
|---|---|---|
| live | uniforms and small lookup tables | air, light, water look, rings, moons, most megastructure and gas parameters |
| rebuild | the renderer re-creates the world (preview first) | terrain, climate, hydrology, surface and palette, colourway, cloud bake, plates |

`WS.controls.costOf` mirrors the renderers' lists; keep it in step when a renderer changes them. `colorway.*` edits
are also reported as `surface.palette`, because the palette is baked. The terrestrial renderer has no partial
cloud-only or surface-only re-bake yet; if it gains one, only the cost labels need to follow.

## Tectonic plates (`spec.terrain.tectonics`, gen/terrain/shaders-elevation.js)
All defaults are neutral: a spec without these keys bakes the same plate layout and uniforms as before they existed.

| key | default | range | effect |
|---|---|---|---|
| `seed` | null | integer | own seed for layout, motion and boundaries; continents and detail noise stay |
| `motionSeed` | null | integer | re-rolls motions only |
| `plates` | per world | 2..48 | plate count |
| `sizeVariation` | 1 | 0..2.5 | equal plates .. giants beside microplates |
| `majorShare` | 0.45 | 0..1 | share of fast-growing plates |
| `jaggedness` | 1 | 0..2.5 | cell-level crinkle of the borders |
| `warp` | 1 | 0..3 | large meander of the borders (times `terrain.warp`); crust and old ranges are not moved |
| `speed` | 1 | 0..3 | speed; changes convergence rates, so belt height and rift depth |
| `drift` | random | random, assembly, breakup, zonal, poleward, swirl | global motion pattern |
| `driftCoherence`, `driftLat`, `driftLon` | 0.75, 10, 0 | | strength and centre of the pattern |
| `motions` | {} | `{ id: { heading, speed } }` | one plate by hand; heading from north through east. Ids belong to one seed and plate count |
| `convergence` | 0 | -1..1 | towards rifts and ridges, or mountains and trenches |
| `transformShare` | 1 | 0..2.5 | share of sliding borders |
| `collisionBias` | 0 | -1..1 | subduction, or continental collision |
| `mountainWidth`, `trenchWidth`, `riftWidth`, `ridgeWidth` | 1 | 0.3..3 | widths of the four landform belts |

Older keys (`mountains trenches rifts ridges oldOrogens plateaus transforms`) set heights. Continental share is
`terrain.continents.fraction` (null = follows the sea cover).

API: `T.TECTONIC_DEFAULTS`, `T.tectonicParams(spec)`, `T.buildTectonics(spec)` (plates and boundaries without a bake;
`{ N, plate, omega, count, centroids, sd, sources }`), `T.tectonicCell(dir)`.

**Plate studio** (top of the plate group): equirectangular map with plate, boundary and crust views, motion arrows;
click a plate, drag to set its motion (committed on release). Plates are numbered as on the survey map's plates layer.

## Panel
Search over all controls; per group reset and randomise; a lock per control (excluded from randomising); "Surprise me"
randomises essentials, plates and colourway; "New seed" keeps your edits; double-click a label to reset it.

Every world has a *Sky* group (id `sky`, order 67: after *Aurora*, before *Companion sun*) with six controls: *Kind of sky*,
*Milky Way light*, *Nebula light*, *Stars*, *Wonder* and *Sky seed*. *Milky Way light*, *Nebula light* and *Wonder* are
cosmos-only and are hidden for the classic sky.

While the sky is one of the raymarched nebulas, a second group with the nebula's name follows it (id `nebula`, order 67.5): the
colours of its lights and shadows, *Distance* (from deep inside it to far off), sliders for the amount and size of the dust, its turbulence, edges, streaks, wisps, folds and
glow, and where the bright heart stands, with the buttons *Surprise me* (a random nebula) and *New cloud* (another of the same
kind, keeping your settings). None of them is touched by the world's own *Surprise me*.

## Selecting a body by clicking it (`src/ui/pick.js`, `src/ui/selection.js`)
One selection lives in the app (`WS.app.selection`: `null`, `{kind: 'giant'}`, `{kind: 'swarm'}` or `{kind: 'moon' | 'sibling' | 'own', index}`;
`select(sel)` changes it and emits `'selection'`). `null` is the normal panel: the world you are on is the main body, so clicking it, clicking empty space
or pressing Esc lets go.
- **Picking.** A click is a press and release within 5 px and 400 ms, so a drag, a wheel turn or a pinch never selects, and a tap on touch does.
  The nearest body along the ray under the pointer wins (a moon behind the giant's disc cannot be picked); a body is at least 10 px across for
  picking and a point of light of the swarm 8 px. The bodies come from `WS.cinema.systemModel` (the giant, its moons, the giant and siblings in a moon's
  sky) and, for a rocky world, its own moons placed as `render/terrestrial/moons.js` places them. `pick.js` is pure maths (no DOM), tested by
  `test/pick.test.mjs`.
- **In the view.** A thin ring follows the selected body every frame with a small label (name as its card shows it, kind, size); hovering shows a pointer
  and a quieter label after 120 ms. The overlay is DOM, so it is never in a screenshot, a recorded video or an offline film, and it is off while the
  interface is hidden, a dialog, the atlas, the full-screen chart or a cinema run is up.
- **In the panel.** A selected moon's row in the *Moons* list is marked (`aria-current`) and scrolled to, and a rocky world's own moon opens its card; the giant goes to its
  own groups (*Size*, or *Giant in the sky* in a moon's sky); the swarm opens *Minor moons*. The *Moons* list is plain: a row for each moon (kind, name, size, orbit)
  with three switches (drawn as a real world, shown or hidden, remove). Clicking a row goes to that moon (`app.goTo`), the pointer over a row shows the moon in the
  view; its orbit, size, air and seas are the controls of the moon's own panel, the one every world has.
- **Going.** A click on a moon of a giant goes to it (a body is visited as the world it would be, and comes back as it was unless it was changed), a click on the
  giant in a moon's sky goes back to the giant, a click on another moon in that sky goes to that moon (`app.goTo`, the model's `visit`, `leave` and `hop`); the hover
  label says "Click to go there". There is no Visit, Edit or Back button. The giant in its own view, the swarm and a rocky world's own moons are only selected.
- **Keys.** `[` and `]` step through the bodies while one is selected (otherwise they still step the seed) and Enter goes to the selected one. The camera's own
  double click (reset) works everywhere.
- **Checks.** `node --test test/pick.test.mjs` and `node test/browser/pick-check.mjs` (real mouse and key events in headless Chrome, stills of the selected states).

## Colourway (`spec.colorway`, gen/palettes.js)
`variant`, `strength` (seed shift), `provinces`, `shifts.<material>.{h, c, l}` for vegetation, soil, sand, rock,
water, ice, mineral. Single palette colours (`surface.palette.<key>`) override the colourway.

## Save and share
- Link: `#type=&seed=&o=<overrides JSON>` plus optional view (`yaw pitch dist fov az el exposure q`).
- World file: `{ "app": "worldsmith", "version": 1, "type", "seed", "overrides", "view" }`; the full spec export and
  import of specs, presets and bare overrides still work.
- My worlds: up to 60 entries in the browser's local storage, exportable as one file.
- Everything read from a link, file or storage passes `WS.controls.sanitize`.

Hidden types (`hidden: true`, currently Orbital Habitat) are not listed and cannot be opened by the app.
