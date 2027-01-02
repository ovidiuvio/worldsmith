# Terrestrial world generator: parameters, plugin API, recipes

Reference for `src/gen/terrain/*` (the baker used by every solid world, §1–5) and for `src/render/terrestrial/*`
(atmosphere, ocean optics, cloud lighting, night side, rings, moons; §6).

Contents: [pipeline](#1-pipeline-and-textures) · [parameters](#2-parameter-reference) · [plugins](#3-feature-plugins) ·
[recipes](#4-recipes) · [baker API](#5-baker-api-and-performance) · [rendering parameters](#6-rendering-parameters)

## 1. Pipeline and textures

1. **Layout (CPU, ~0.2 s)**: tectonic plates and boundary distance fields, continental crust, volcano chains and
   arcs, crater / lineament / rift / basin / atoll lists.
2. **Base elevation** (GPU, stage 0) at a coarse size, read back.
3. **Hydrology / climate** (worker, `hydrology.js`): sea level, erosion, rivers, lakes, playas, temperature, moisture.
4. **Final elevation** (stage 1): erosion gullies, glaciers, dunes, salt flats, atolls, lakes, rivers, plugins,
   lava seas, sea ice. Then **normals**, **surface materials** (+ plugins), **clouds** (+ plugins).

Steps 2-4 run twice: a preview (`quality.previewSize`, hydrology at 96) and the full bake (`cubeSize`, `hydroSize`).

Units: elevation in terrain units (1 unit ≈ 8 km), 0 = sea level (or the hydrology datum on dry worlds).
Directions are object space, +Y = north. All colours are linear.

| texture | contents as produced |
|---|---|
| `height` r16f | visible elevation; ocean stores the sea floor (< 0); inland water, sea ice and molten seas store their surface |
| `normal` rgb10a2 | normal of the visible surface (`max(h,0)` if ocean), slope scale `heightScale * normalStrength` |
| `albedo` srgb8a8 | base colour; ocean texels hold **sea-floor albedo** (shallow sands, reefs, sediment plumes); a = roughness |
| `material` rgba8 | r open liquid (anti-aliased shorelines), g ice/snow, b metalness, a: land = vegetation cover; inland water (h > 0) = depth / 0.2; ocean (h < 0) = suspended sediment 0..1 |
| `emissive` r11g11b10f | day+night radiance (lava; 1 ≈ sunlit white) |
| `lights` srgb8a8 | night-only light; a = animation phase id |
| `clouds` rgba8 | r low/mid cover, g high cirrus/haze, b storm (lightning, dark base), a top height |
| `cloudTint` rgba8 | only when a cloud system colours its clouds: r secondary colour, g dark colour, b glow, a secondary colour of the high layer |

## 2. Parameter reference

Defaults (`defaults.js`) describe an Earth analogue; "a..b" means randomised per seed. Presets override with
`WS.gen.deepMerge` or by assignment. `WS.gen.terrain.applyDefaults(spec)` fills any spec (the baker calls it when
`spec.terrain` is missing, so other families can bake a base world).

### spec.terrain

| name | meaning | range | default |
|---|---|---|---|
| `heightScale` | displaced radius = 1 + heightScale·h (shared with renderer) | 0.004–0.02 | 0.009 |
| `normalStrength` | extra slope exaggeration of the normal map | 0.5–5 | 1 |
| `warp` | large-scale irregularity of regions and plate boundaries | 0–2 | 1 |
| `features` | plugin list, see §3 | array | [] |
| `continents.enabled` | continental crust model; `false` = rocky base (airless, ice) | bool | true |
| `continents.count` | major cratons | 1–20 | 5..8 |
| `continents.size` | craton size | 0.3–1.6 | 0.9..1.1 |
| `continents.fragmentation` | ragged outlines, microcontinents | 0–1 | 0.42..0.68 |
| `continents.coast` | fractal coastline amplitude | 0–2 | 1 |
| `continents.shelf` | continental shelf width (rad) | 0.005–0.08 | 0.016..0.028 |
| `continents.fraction` | continental area; null = 0.95·(1−ocean.coverage), 0.45 if no ocean | 0–1 | null |
| `tectonics.enabled` | plate boundaries | bool | true |
| `tectonics.plates` | plate count | 2–48 | 13..20 |
| `tectonics.mountains` | convergent mountain belts | 0–2 | 1 |
| `tectonics.trenches` | subduction trenches | 0–2 | 1 |
| `tectonics.rifts` | continental rifts | 0–2 | 0.8 |
| `tectonics.ridges` | mid-ocean ridges | 0–2 | 1 |
| `tectonics.oldOrogens` | eroded interior ranges | 0–2 | 1 |
| `tectonics.plateaus` | high plateaus behind ranges | 0–2 | 0.5..0.9 |
| `tectonics.transforms` | transform-fault scarps | 0–2 | 1 |
| `relief.hills` | rolling erosional relief | 0–3 | 1 |
| `relief.highlands` | broad uplands / basins | 0–2 | 1 |
| `relief.oceanDepth` | abyssal depth (units); ~0.15 for dry basins | 0.1–0.8 | 0.5 |
| `relief.dichotomy` | highland/lowland hemispheres (rocky base only) | 0–1 | 0 |
| `relief.polarBias` | lowers polar regions (units): polar seas | −0.5–0.5 | 0 |
| `relief.roughness` | fine texture | 0–3 | 1 |
| `mountains.height` | peak height | 0–2 | 1 |
| `mountains.erosion` | gully / erosion-filter strength | 0–2 | 1 |
| `mountains.sharpness` | ridge crispness | 0–1 | 0.55 |
| `volcanoes.arcs` | subduction arcs | 0–2 | 1 |
| `volcanoes.hotspots` | hotspot chains (age-progressive, calderas) | 0–20 | 4..8 |
| `volcanoes.chains` | chain length | 0–2 | 1 |
| `volcanoes.count` | scattered cones, shields, collapse calderas | 0–230 | 0 |
| `volcanoes.size` / `.height` | radius / height scale | 0.3–2 / 0–2 | 1 / 1 |
| `volcanoes.shields` | giant shields (Olympus type) | 0–6 | 0 |
| `volcanoes.activity` | fraction with glowing vents (full on lava worlds, dim otherwise) | 0–1 | 0.08 |
| `craters.density` | statistical craters (0 = off; > 0.55 doubles the cell grids) | 0–1.5 | 0 |
| `craters.maxRadius` | largest statistical radius (rad); larger ones are explicit | 0.02–0.12 | 0.06 |
| `craters.basins` | multi-ring basins | 0–20 | 0 |
| `craters.mare` | fraction of basins flooded into dark maria | 0–1 | 0 |
| `craters.rays` | young ray systems and bright ejecta | 0–1 | 0.3 |
| `craters.degradation` | softening of old craters | 0–1 | 0.6 |
| `craters.depth` | depth scale | 0.2–2 | 1 |
| `canyons.strength` | carving along drainage; > 0.4 also means dry channels and no lakes | 0–1.5 | 0.12 |
| `canyons.rifts` | great branching rift canyons | 0–8 | 0 |
| `canyons.depth` | great-rift depth | 0–2 | 1 |
| `canyons.mesas` | tiered plateaus with strata escarpments | 0–1 | 0 |
| `canyons.terraces` | stepped terracing | 0–1 | 0 |
| `canyons.strata` | layered rock exposed on every slope | 0–1 | 0 |
| `dunes.coverage` | sand seas in arid lowland (0 = module off) | 0–1 | 0.35 |
| `dunes.scale` | wavelength (1 = 0.017 rad) | 0.4–3 | 1 |
| `dunes.height` | amplitude | 0–3 | 1 |
| `dunes.type` | `auto`, `linear`, `transverse`, `barchan`, `star` (aligned with wind) | — | auto |
| `dunes.global` | ignore climate (Titan ≈ 0.3) | 0–1 | 0 |
| `saltFlats.coverage` | evaporite basins with polygon cracks | 0–1 | 0.3 |
| `iceShell.enabled` | Europa-like shell: lineae, bands, fracture net, chaos | bool | false |
| `iceShell.lineae` | major lineaments | 0–300 | 150 |
| `iceShell.ridgeHeight` / `.chaos` / `.fractures` / `.cycloids` | double-ridge height, chaos area, fine net, cycloid share | 0–3 / 0–1 / 0–2 / 0–1 | 1 / 0.25 / 1 / 0.35 |
| `convection.enabled` | nitrogen-ice convection basins with ice-block mountains | bool | false |
| `convection.coverage` / `.scale` | basin area / cell size | 0.01–0.9 / 0.3–3 | 0.25 / 1 |
| `lava.enabled` | incandescent fissures, crust plates, molten seas | bool | false |
| `lava.seas` | magma-covered area (needs `ocean.enabled:false`) | 0–0.9 | 0.25 |
| `lava.fissures` / `.plates` / `.temperature` | glow amount, plate frequency, glow temperature | 0–1 / 0.3–3 / 0.6–1.3 | 0.6 / 1 / 1 |
| `glaciers.amount` / `.fjords` | valley glaciers + ice sheets (by temperature) / fjords | 0–2 | 1 / 1 |
| `atolls.density` | atolls and reefs (warm ocean) | 0–1 | 0.35 |
| `islands.density` / `.archipelago` | island arcs / clustered archipelagos (ocean worlds) | 0–1 | 0.2 / 0 |

### spec.ocean, spec.climate
| name | meaning | default |
|---|---|---|
| `ocean.enabled` | h < 0 is liquid (renderer and baker) | true |
| `ocean.coverage` | area below sea level, 0–1 (1 = no land) | 0.62..0.70 |
| `ocean.liquid` | informational to the baker; the renderer picks the liquid optics from it (§6.4) | water |
| `climate.equatorTemp` / `.poleTemp` | °C (tidally locked: substellar / antistellar) | 27..29 / −18..−13 |
| `climate.lapseRate` | °C per terrain unit | 36 |
| `climate.humidity` | 0–1 moisture supply | 0.55..0.68 |
| `climate.windStrength` | how far moisture reaches inland, 0.3–2 | 1 |
| `climate.itczWidth` / `.orographic` / `.noise` | rain-belt width (deg) / rain shadows / jitter (°C) | 11 / 1 / 5 |

`display.tidallyLocked` (substellar point +X) and `display.axialTilt` are used.

### spec.hydrology
| name | meaning | default |
|---|---|---|
| `enabled` | false = no erosion, rivers or lakes (airless, ice, lava); climate still runs | true |
| `erosion` | `{iterations 14, strength 1, thermal 3, talus 14, deposition 0.35, uplift 1}` | |
| `erosion.landforms.amount` | river-built ranges (*River-built ranges* under Rivers): uplands get their valleys and crests from uplift cut by rivers instead of noise relief, 0–1. Adds about 2 seconds to a High bake here | 0 (alpine 1) |
| `rivers.enabled` / `.density` / `.width` / `.depth` | network, channel threshold (0.2–3), drawn width, valley depth | true / 1 / 1 / 1 |
| `rivers.liquid` | false = dry beds (also implies no lakes) | true |
| `lakes.enabled` / `.polar` | lakes / restrict to high latitudes 0–1 (Titan) | true / 0 |
| `lakes.minCells` | smallest basin (hydrology cells) | auto |
| `seaLevelBias` | units added to the quantile sea level | 0 |

### spec.surface
| name | meaning | range | default |
|---|---|---|---|
| `vegetation` | plant cover (0 = lifeless) | 0–1.5 | 1 |
| `snow` / `snowTemperature` | snow amount (0 = off) / snow-line shift °C (+ = more snow) | 0–1 / −60..30 | 1 / 0 |
| `seaIce` | sea ice (0 = none) | 0–1.5 | 1 |
| `rockiness` | bare rock on slopes and crests | 0–2 | 1 |
| `variation` | multi-scale colour variation | 0–2 | 1 |
| `reefs` / `sediment` | coral shelves / river plumes | 0–1.5 / 0–3 | 1 / 1 |
| `volcanicColor` / `lavaGlow` | basalt staining / emissive scale | 0–1.5 / 0–3 | 1 / 1 |
| `craterContrast` | ejecta and ray brightness (needs craters) | 0–2 | 1 |
| `regolith` | airless grey soils (`regolith`/`highland`/`mare`) | 0–1 | 0 |
| `metalness` | metal-rich crust (material.b and smoother roughness on ore, outcrops, ejecta, plains) | 0–1 | 0 |
| `darkTerrain` | dark wind-scoured basalt provinces on dry ground (Mars-like markings; uses `basalt`/`rockDark`) | 0–1 | 0 |
| `civilization` | settlements: night lights, corridors, farmland, cities | 0–1 | 0 |
| `urbanisation` / `roads` | day-side city albedo / corridor strength | 0–2 | 1 / 1 |
| `lightColor` | linear RGB of the main lamp colour | rgb | `palette.lightWarm` |
| `palette` | linear RGB, merged over the defaults | | |

Palette keys (author with `WS.core.color.hex`): soils `soil soilDark laterite mud clay dust sand sandRed sandPale
gravel` · rock `rock rockDark rockLight rockRed limestone basalt scree` · strata `strata1..strata4` · vegetation
`rainforest forestTropical forest forestDry boreal grass grassDry savanna shrub steppe tundra moss wetland crop
stubble` · water `beach seabedShallow seabedDeep reef carbonate sediment lakeBed riverBed riverDry` · ice `snow
snowDirty ice glacierIce seaIce iceBlue` · mineral `salt saltDirty volcanicRock ash sulfur lavaCrust` · airless
`regolith highland mare ejecta` · exotic `iceShell lineae chaos n2Ice tholin hydrocarbon` · civilisation `urban
lightWarm lightWhite lightCool`. For alien flora recolour the vegetation keys.

### spec.clouds (bake side)
| name | meaning | range | default |
|---|---|---|---|
| `coverage` | cover (0 = clear sky) | 0–1 | 0.47..0.55 |
| `density` | opacity multiplier | 0–1.5 | 1 |
| `style` | base field: `water`, `dust` (plumes from dry basins), `ash` (volcanic plumes), `spore`, `methane` (haze + polar clouds), `overcast` (Venus deck with Y feature), `bands`, `clear` (nothing: systems only) | | water |
| `weather` / `veil` | multipliers on the base style's generic weather masses (water: the stratiform noise) / on its high layer | 0–1.5 / 0–2 | 1 / 1 |
| `systems` | composable weather systems, see *Cloud systems* below | object | per type |
| `coverageRef` | cover the type was authored at: `coverage / coverageRef` scales every system amount, so the cover control reaches them (0 = clear sky) | 0–1 | set per type |
| `mood` | read-only: the weather regime the seed picked | 0–2 | per seed |
| `itcz` / `subtropics` | tropical convection belt / dry subtropics (water) | 0–2 | 1 / 1 |
| `cyclones` / `hurricanes` / `scale` | mid-latitude comma storms / tropical cyclones / storm size | 0–2 / 0–4 / 0.5–2 | 1 / 0..3 / 1 |
| `stratocumulus` / `cumulus` | marine cell decks / trade cumulus | 0–2 | 1 / 1 |
| `cirrus` / `streaks` | high streaks (haze channel in other styles) / their elongation | 0–1.5 / 0–2 | 0.55..0.85 / 1 |
| `turbulence` / `orography` / `banding` | eddy warp / mountain clouds / zonal bands | 0–2 / 0–2 / 0–1 | 1 / 1 / 0 |
| `storminess` | storm (lightning) channel | 0–2 | 1 |

#### Cloud systems (`spec.clouds.systems.<name>`, re-bake)
Composable weather features from `gen/terrain/cloud-systems.js`, painted over the base style in the order below.  A
system runs when its object exists with `amount > 0` (and `count >= 1` where it has one); `enabled:false` removes
it.  Omitted keys take the defaults.  `T.cloudSystemSchema()` returns this table for tools (label, description,
default, min, max, doc, step); `T.resolveCloudSystems(spec)` lists the active ones.  Lengths are radians on the unit
sphere (0.01 ≈ 64 km).

Common to every system: `amount` (0–1.5, strength), `tint` / `dark` / `glow` (0–1: mix toward `clouds.color2`,
`clouds.darkColor`, self light in `clouds.glowColor`).  Systems with a latitude band also take `lat` (centre,
degrees, mirrored), `width` (half width in degrees, 90 = everywhere; then a `lat` above 0 clears the weather
equatorward of it) and `hemi` (0 both, ±1 one hemisphere).  Presets may also set `hero` (1 = the largest storm,
gyre, front, plume or ring faces the default view; ignored on tidally locked worlds); it is not offered as a control.
`tails` has no `dark` or `glow` (the high layer only has a secondary colour).

| system | what it draws | own parameters (default, range) |
|---|---|---|
| `fog` Fog banks | Flat banks with feathered rims pooling on lowlands, valleys or cold seas. | `lat` 0; `width` 90; `level` 0.12 (-0.3–0.8) terrain height (relative to sea level) below which fog pools; `valley` 0 (0–1) 0 = lowlands, 1 = only valleys lower than their surroundings; `sea` 0.25 (0–1) fog over the ocean; `size` 1 (0.4–2.5) bank size |
| `sheet` Broken overcast | Low stratus decks split by leads and cracks, with granular tops. | `lat` 55; `width` 30; `breaks` 0.7 (0–1) how far the cracks cut through the deck; `size` 1 (0.4–2.5) size of the plates between cracks; `grain` 0.6 (0–1) granular cellular texture; `stretch` 1.6 (1–5) zonal stretching |
| `cells` Convective cells | Open and closed mesoscale cells (honeycomb decks), optionally flower shaped rosettes or regular lattices. | `lat` 25; `width` 25; `size` 1 (0.4–3) cell diameter; `open` 0.5 (0–1) 0 closed (filled cells) .. 1 open (rings around clear centres); `ocean` 0.7 (-1–1) 1 over sea, -1 over land, 0 both; `patch` 0.5 (0–1) 1 = continuous fields, 0 = small patches; `rosette` 0 (0–1) flower shaped (actinoform) clusters; `regular` 0 (0–1) regular lattice instead of natural irregular cells; `puffs` 0 (0–1) isolated fair weather cumulus puffs instead of cell walls |
| `jets` Zonal jets | Banded flow with sheared filaments, rolled up shear eddies and oval storms. | `lat` 0; `width` 90; `bands` 5 (2–12) bands from equator to pole; `contrast` 0.8 (0–1) how clear the lanes between bands are; `wave` 0.5 (0–2) meandering of the bands; `eddies` 0.6 (0–1) number of rolled up vortices and ovals; `layer` 0 (0–1) 0 deck .. 1 high haze |
| `streets` Cloud streets | Uneven, broken rows of beaded cumulus along the wind (trade streets, cold air outbreaks, snow bands). | `lat` 35; `width` 18; `spacing` 0.024 (0.01–0.08) typical distance between rows (radians); `angle` 25 (-80–80) tilt of the rows against the parallels (degrees); `beads` 0.6 (0–1) 0 continuous rolls .. 1 separate puffs; `ocean` 0.5 (-1–1) 1 over sea, -1 over land, 0 both; `patch` 0.5 (0–1) 1 = everywhere in the band, 0 = few fields |
| `chevrons` Chevron deck | Nested V shaped bands sweeping from the equator, split by deep dark lanes (thick toxic atmospheres). | `lat` 0; `width` 90; `count` 3 (1–8) chevrons around the equator; `slope` 1 (0.2–4) sharpness of the V (longitude shift per radian of latitude); `gaps` 0.8 (0–1) depth of the dark gaps; `turbulence` 0.6 (0–1.5) ragged edges; `storm` 0.6 (0–1.5) lightning inside the gaps |
| `megastorm` Spiral megastorms | Giant rotating storms with eyes, eyewalls, long spiral rainbands and opposite upper outflow. They spin. | `lat` 18; `width` 10; `count` 1 (0–4) number of megastorms; `size` 0.34 (0.12–0.7) outer radius (radians); `arms` 3 (1–7) spiral rainbands; `tight` 1.4 (0.4–3) how tightly the arms wind; `eye` 0.09 (0–0.25) eye radius relative to the storm; `texture` 1 (0–2) ragged detail along the arms; `ocean` 1 (-1–1) 1 over sea, -1 over land, 0 anywhere; `substellar` 0 (0–1) 1 = the first storm sits under the star (tidally locked worlds) |
| `polar` Polar vortex | Cap storm: a (hexagonal) jet ring, spiral arms and a clear pinhole eye over the pole. | `hemi` 0 (-1–1) 0 both poles, 1 north, -1 south; `size` 0.42 (0.15–0.9) radius (radians); `arms` 3 (1–8) spiral arms; `polygon` 0 (0–1) polygonal (hexagonal) jet ring; `ring` 0.8 (0–1.5) strength of the bounding jet ring; `hood` 0.3 (0–1) uniform polar cloud hood |
| `gyres` Spiral gyres | Many filamentary vortices of mixed size (spore clouds, fallout, delicate fair-weather spirals). They spin. | `lat` 30; `width` 40; `count` 9 (0–20) number of gyres; `size` 0.2 (0.05–0.5) typical radius (radians); `arms` 3 (1–6) filaments per gyre; `twist` 2.4 (0.5–5) spiral winding; `thin` 0.6 (0–1) 0 broad soft arms .. 1 thread like filaments; `alternate` 0.5 (0–1) share of gyres painted in the secondary colour; `ocean` 0 (-1–1) 1 over sea, -1 over land, 0 anywhere |
| `thunder` Thunderheads | Clusters of towering convective cells with bright cauliflower cores and wind blown anvils (lightning). | `lat` 8; `width` 14; `size` 1 (0.4–2.8) size of the towers and their spacing; `density` 0.55 (0–1) share of cells holding a tower; `cluster` 0.6 (0–1) 0 evenly scattered .. 1 tight clusters; `anvil` 0.7 (0–1.5) length and thickness of the anvil plumes; `land` 0 (-1–1) 1 over land, -1 over sea, 0 both (high and low ground on dry worlds); `popcorn` 0.4 (0–1) small cumulus speckle around the towers |
| `orographic` Mountain waves and caps | Cap clouds streaming off high summits and banks of parallel lee waves downwind of ranges. | `lat` 0; `width` 90; `height` 0.45 (0.02–1.5) terrain height that counts as a mountain (a stronger `amount` lowers it); `spacing` 0.022 (0.01–0.06) wavelength of the lee waves (radians); `reach` 0.16 (0.04–0.35) downwind length of the wave train (radians); `cap` 0.7 (0–1.5) summit cap clouds; `waves` 1 (0–1.5) lee wave strength |
| `fronts` Squall lines and dust walls | Arc shaped advancing fronts: a sharp lobed leading wall with a ragged trailing shield (haboobs, squalls). | `lat` 20; `width` 20; `count` 5 (0–12) number of fronts; `length` 0.3 (0.08–0.9) half length of a front (radians); `curve` 0.4 (-1–1) bowing of the arc (negative = arrow shaped); `trail` 0.1 (0.02–0.4) depth of the trailing shield (radians); `lobes` 0.8 (0–1.5) scalloped, billowing leading edge; `wall` 1 (0–1.5) height and brightness of the leading wall; `veil` 0.3 (0–1) thin high veil blown back from the front; `storm` 0.5 (0–1.5) height of the towers in the wall and their lightning at night; `land` 1 (-1–1) 1 starts over land, -1 over sea, 0 anywhere; `heading` 0 (-180–180) direction of travel relative to the wind (degrees) |
| `plumes` Plumes | Eruption, vent, exhaust or smog plumes streaming downwind from their sources, optionally with umbrella clouds and fallout rings. | `lat` 0; `width` 90; `count` 12 (0–32) number of sources; `length` 0.34 (0.04–0.9) downwind length (radians); `size` 0.025 (0.004–0.08) width at the source (radians); `spread` 1 (0.2–3) how fast plumes widen; `curl` 0.5 (0–1.5) meander and turbulence; `puff` 0.7 (0–1.5) billowing erosion; `umbrella` 0 (0–1.5) mushroom cap over the source; `halo` 0 (0–1) fallout ring around the source; `straight` 0 (0–1) 1 = all plumes parallel to one regimented wind; `source` 0 (0–2) 0 volcanoes, 1 land, 2 anywhere; `veil` 0.3 (0–1) thin ash / smoke spreading in the high layer |
| `lines` Straight trails | Long contrails or exhaust lanes, gently bowed and broken by the upper winds, on a grid or crossing at random. | `lat` 35; `width` 30; `count` 24 (0–48) number of trails; `length` 0.35 (0.05–1.2) length (radians); `size` 0.005 (0.002–0.02) width (radians); `grid` 0 (0–1) 1 = only along a rotated square grid; `layer` 1 (0–1) 0 deck .. 1 high layer; `spread` 1 (0–3) widening and breakup toward the old end; `land` 1 (-1–1) 1 starts over land, -1 over sea, 0 anywhere |
| `ripples` Rings and halos | Concentric gravity waves, lenticular halos or unnaturally geometric polygonal rings. | `lat` 25; `width` 35; `count` 7 (0–16) number of ring systems; `size` 0.2 (0.05–1.8) outer radius (radians); `spacing` 0.028 (0.01–0.08) ring wavelength (radians); `sides` 0 (0–8) 0 round, 3..8 polygonal; `arcs` 0.5 (0–1) 0 full circles .. 1 broken arcs; `sharp` 3 (1–8) thinness of the rings; `layer` 0.5 (0–1) 0 deck .. 1 high layer; `inner` 0.06 (0–0.9) radius (share of size) where the rings start: high values leave one outer wave train; `land` 0 (-1–1) 1 over land, -1 over sea, 0 anywhere; `substellar` 0 (0–1) 1 = the first ring system is centred under the star |
| `tails` Mare's tails | Scattered hooked cirrus strokes with dense heads and long fibrous tails. | `lat` 40; `width` 28; `size` 1 (0.4–2.5) length of the strokes; `density` 0.55 (0–1) share of cells holding a stroke; `hook` 0.6 (-1.5–1.5) curl of the head; `strands` 0.6 (0–1) fibrous splitting of the tails |

Which types use what (union over seeds; art direction in `gen/presets/zz-clouds.js`, seeds choose a weather
`clouds.mood` and vary counts, sizes and latitudes):

| type | base style | systems |
|---|---|---|
| desert | dust | fronts, tails |
| arid | dust | streets, orographic, fronts |
| savannah | water | streets, thunder, fronts |
| dune | dust | streets, gyres, fronts |
| badlands | dust | plumes, tails |
| salt-flat | clear | ripples, tails |
| ocean | water | cells, megastorm |
| continental | water | thunder, orographic, fronts, tails |
| terran | water | none (Earth reference) |
| tropical | water | cells, streets, thunder |
| jungle | water | fog, gyres, thunder |
| swamp | water | fog, sheet |
| archipelago | water | cells, streets, thunder |
| pelagic | water | jets, megastorm |
| arctic | water | streets, polar |
| tundra | water | fog, sheet, cells |
| alpine | water | orographic, tails |
| glacial | water | streets, polar, tails |
| forest | water | cells, streets, fronts |
| atoll | water | cells, tails |
| mediterranean | water | streets, megastorm, orographic, tails |
| boreal | water | sheet, polar |
| monsoon | water | megastorm, thunder, fronts |
| steppes | water | jets, tails |
| snow | water | streets, fronts |
| prairie | water | cells, thunder, fronts |
| highland | water | fog, gyres, orographic |
| ash | ash | plumes |
| lava | ash | thunder, plumes |
| molten | clear | jets, gyres, thunder |
| frozen | methane | jets, plumes |
| toxic | overcast | chevrons, polar |
| sulfuric | clear | jets, plumes |
| hydrocarbon | methane (Classic look); the default Haze Veil is an opaque overcast deck | polar, thunder (Classic also fronts) |
| ammonia | clear | jets, megastorm |
| carbon | clear | jets, plumes |
| crystalline | clear | ripples, tails |
| tidally-locked | water | cells, megastorm, ripples |
| subsurface-ocean | clear | plumes |
| geothermal | clear | fog, plumes |
| bioluminescent | clear | streets, gyres |
| fungal | spore | cells, gyres |
| gaia-world | water | streets, gyres, tails |
| tomb-world | ash | plumes, ripples |
| relic-world | clear | gyres, lines, ripples |
| irradiated | clear | gyres, thunder |
| super-earth | water | jets, megastorm |
| ecumenopolis | clear | fog, plumes, lines |
| hive-world | clear | cells, gyres |
| machine-world | clear | plumes, lines |
| nanite-world | clear | cells, ripples |
| cybernetic | clear | streets, lines, ripples |

## 3. Feature plugins

Plugins add exotic geology, materials, lights or weather without editing the core shaders. Put them in
`src/gen/features/*.js`; enable per spec:

```js
spec.terrain.features = ['crystals', { name: 'crystals', density: 0.3, scale: 180, glow: 0.6 }];
```

Instances compose in list order; each gets its own identifiers, seed and parameters.

```js
WS.gen.terrain.feature('name', {
  description: '…',
  channels: 2,                    // custom mask channels wanted (see $C0..$C3)
  params: { density: 0.5 },       // defaults; a spec entry overrides them
  uniforms(spec, rng, params, bake) { return { density: params.density }; },   // key -> GLSL uniform $key
  glsl:      `uniform float $density; float $mask(vec3 p) { … }`,   // shared by the hooks of this plugin
  elevation: `void $elevation(inout Terrain t, Geo g) { … }`,       // any hook may be omitted
  surface:   `void $surface(inout Surface s, SurfCtx c) { … }`,
  clouds:    `void $clouds(inout CloudOut o, CloudCtx c) { … }`,
});
```

* `$` is replaced by the instance prefix. Prefix **every** global (uniforms, functions) with it. `$seed` (`uint`)
  is declared for you. Avoid names that would create `__`.
* `$C0..$C3` become the instance's allocated indices into `Terrain.custom` (4 channels shared by all plugins, stored
  8-bit 0..1). Write them in `elevation`, read them in `surface` (`c.t.custom[$C0]`).
* `uniforms()` runs once per hook per bake pass. `rng` is deterministic. `bake` =
  `{stage: 'elevation'|'surface'|'clouds', size, baker, layout, climate}`; `layout.crustAt(dir)` is the signed
  distance to the continental margin (null without crust); `climate` (null in the coarse elevation pass) is
  `{H, out, elevation, seaLevel}` from hydrology (`out` = the arrays of ARCHITECTURE §4.4).
  Textures returned (e.g. hub or patera lists as data textures) are disposed by the baker unless `keepTextures`.
* Declare each uniform in `glsl` or in the hook and return it from `uniforms()` under the name without `$`
  (unset uniforms read 0).

### Structs (verbatim from `features.js`)

```glsl
struct Terrain {
  float h;        // elevation (units), 0 = sea level
  float mountain, volcanic, ejecta, plains, sand, dune, strata, ice;   // masks 0..1
  float heat;     // incandescence 0..1 (surface stage turns it into blackbody glow)
  float water, depth;      // inland liquid coverage, depth / 0.2
  float salt, reef, lineae, ridge /* 0.5 flat, 0 gully, 1 crest */, canyon;
  vec4 custom;
};
struct Geo {
  vec3 p, q;                       // direction; large-scale warped direction
  float lat, footprint; int stage; // sin latitude; radians per texel; 0 = hydrology input, 1 = final
  float crust, convergent, convSide, convRate, collision, divergent, divRate, transformD, plate, orogen, seaAge;
  float temperature, moisture, flow, playa; vec4 river;  // stage 1 (stage 0: latitude estimate / zero)
  float hBase; vec3 slope, wind; float seaLevel;
};
struct SurfCtx {
  vec3 p; float lat, footprint, h, hSmooth; vec3 grad; float slope /* tan */, curv, aspect; bool ocean;
  float temperature, moisture, flow, playa; vec4 river; vec2 civ /* urban, road */; float coast; vec3 wind;
  Terrain t;                       // the elevation stage's masks (t.h = h)
};
struct Surface { vec3 albedo; float roughness, water, ice, metal, mask; vec3 emissive, lights; float lightPhase; };
struct CloudCtx { vec3 p, q /* flow-advected */; float lat, footprint, h, land, temperature, moisture; };
struct CloudOut { float low; float high; float storm; float top; };
```

### When hooks run
* **elevation**: stage 0 after the base geology (so rivers respect your landforms), and again in stage 1 after
  erosion, dunes, lakes and rivers, before lava seas and sea ice. In stage 1 `t.h` is relative to sea level. Keep large
  shapes identical in both stages (they are the same function); add water-dependent or fine detail only when
  `g.stage == 1`. Do not change `water`/`depth` without setting `h` to the liquid surface.
* **surface**: after all core materials, snow, lava and lights; modify `s` (mix, do not overwrite blindly). Skip or
  treat `c.ocean` texels (their albedo is sea floor).
* **clouds**: after the style, `density` and the cloud systems.

### Helpers
| stage | available |
|---|---|
| all | `common` (saturate, remap, smin/smax…), `hash3/hash1`, `gnoise`, `gnoised`, `fbm`, `ridged`, `billow`, `worley`, `voronoiBorder`, `curlSphere`; **band-limited** `tfbm(p,freq,oct,gain,seed)`, `teroded(p,freq,oct,gain,damp,seed)`, `tridged(p,freq,oct,gain,seed)`, `twarp(p,freq,oct,seed)`, `uFootprint`, `uSeed`; `angleBetween`, `arcDistance`, `arcInfo` (distance, t, side), `tangentFrame`, `lineCoverage(d,halfWidth,fp)`, `cubeUV`, `cubeGrid(p,n)` → `GridCell{id,f,edge,size}`, `cubeHex(p,n)` → `HexCell{id,local,edge,size}`, `voronoiSphere(p,freq,seed,jitter)` → `Voro{border,f1,id,id2,centre}`, `cubeBicubic`, `riverWarp`, `cubeDir` |
| elevation | `sq`, `gauss(x,w)`, `phacelle(x, acrossDir, seed)` (cos, sin stripes), `listTexel` |
| surface | `incandescence(T)`, `blackbodyChroma`, `luma`, `band(a,b,x)` (smoothstep, either order), `grain(p,s)`, `g_q(p)`, palette macros `PAL_<key>`, `uHeight`, `uBaseSurf`, `uHydroB`, `uRiver`, `uCiv` |
| clouds | `tfbmA(p,freq,stretch,oct,gain,seed)`, `billows`, `flowWarp`, `rotAround`, `gaus(x,w)` |

Rules: fade anything smaller than ~2 texels (`1.0 - smoothstep(0.25, 0.6, uFootprint * freq)`); lines via
`lineCoverage`; no `Math.random`; GLSL ES 3.00 reserved words (`sample`, `filter`, `active`, `patch`, `flat`,
`smooth`, `half`…); each `voronoiSphere` costs 54 cell tests and each big noise call site adds compile time, so
reuse values. `smoothstep` with edge0 ≥ edge1 is undefined: use `1.0 - smoothstep(lo, hi, x)` or `band`.

### Ideas for specialist plugins
| theme | elevation | surface |
|---|---|---|
| urban megacity | `cubeGrid` blocks, height = density·hash, trenches on cell edges | roofs/asphalt by id, lights from `lineCoverage(cell.edge…)`, hubs via data texture |
| machine plating | 2–3 nested `cubeGrid` levels (k-d feel), raised plates | metal F0 colours, low roughness, emissive seams |
| circuits (cybernetic) | thin ridges routed on `cubeGrid`, mask by `tfbm` | conduits follow `c.river`, pulses via `lightPhase` |
| hive / fungal | `voronoiSphere` veins, domes at centres | organic palette, glow veins in `lights` |
| nanite | front mask from seeds, hex lattices (`cubeHex`) | iridescence, metal 0.8 |
| precursor ruins | rings/radials with `angleBetween` around a few sites | decay mask `tfbm`, keep height under vegetation |
| bioluminescence | – | `s.lights` on wet ground/shallows (`c.moisture`, `c.coast`) |
| carbon / metallic | facets, fracture plates | palette + `metal`, `roughness` |
| Io paterae | irregular pits from a list | dark floors, red/white halos, `s.emissive` rims |

A complete example (`crystals`: parameters, two channels, elevation, surface, lights) is at the bottom of
`features.js`.

## Looks and derived types

`WS.gen.createSpec` order: base → family defaults → type preset → **derived recipe** → **look** + overrides →
finalizers. While a derived type is generated, `spec.typeId` is its base and `spec.derivedType` names it, so every preset
and hook of the base applies; the finished spec has its own `typeId` and `baseType`. Render-time code that is keyed by
type asks `WS.gen.baseOf(spec)`.

* A **recipe** (`WS.gen.derive(id, fn(spec, rng))`) draws sizes, counts and positions from the seed. A derived type also
  needs an icon (`ui/icons.js`), a statistics profile (`WS.gen.stats.profiles[id]`) and, on solid worlds, colourway
  variants. The seed picks among a type's variants, except ones marked `chosen`, which are only listed to be picked.
* A **look** (`WS.gen.lookKit.look(type, id, name, overrides)`) is a set of overrides applied under the user's own.
  Its painted regions move together with the seed. `isDefault` makes it what the type opens as; `classic` then means no
  look. An unknown look falls back to the default. A look written by hand may read the world it starts from
  (`make(rng, spec)`); Woven does, to move each value from the type's own. A look may also name a `section`: a Look list
  of more than 12 entries shows them as headed groups (`WS.gen.lookSections`).

These keys exist for looks and recipes; no earlier type preset uses them.

| key | meaning |
|---|---|
| `surface.flow` | 0..1, colour zones drawn through strongly bent coordinates (the Woven looks) |
| `surface.regions` | up to 12 painted regions, plugin `regions` (`gen/features/regions.js`): `{lat, lon, radius (degrees), color, strength, soft, ragged, ring, solid, stretch, glow}`. Longitude −90 faces the opening view at `display.spin` 0. They tint or cover the ground and add no relief; `glow` writes molten seams |
| `surface.mosaic` | colour provinces with feathered margins, fine fracture families, pits and optional molten ground, plugin `mosaic` (`gen/features/mosaic.js`): `{colors: [base, second, dark, accent], second, dark, accent (share of ground), scale, warp, streak, soft, filigree, mottle, grain, flecks, keep, pits, branch, lean, leanBy, streakAxis, fractures, fractureColor, fractureStrength, fractureWidth, fractureLength, doubled, dense, groove, glow, glowColor, glowShare}` |
| `surface.sprawl` | 0..1: planet-wide city, plugin `sprawl` (`gen/features/sprawl.js`): fractal districts, branching arterials, town lights |
| `terrain.without` | names of type features to leave out, e.g. `['cold-sapphire-crevasses']` |
| `terrain.tune` | `{featureName: {param: value}}`, parameters for type features that stay |
| `colorway.tones` | three province colours, used instead of the colourway's own |
| `shading.iceStain` | RGB factor on the ice inside fine lineae and troughs (ice shells; rust by default) |
| `gas.look.threads` | 0..2: long fine filaments drawn along the belts when the colours are baked (off unless set; Painted Belts uses 1.2) |
| `gas.ramp` | 2–8 colours, darkest first: every cloud and storm colour moves onto the ramp by its brightness. `gas.rampMix` blends |

Never override `terrain.features` itself: the list is applied again after the finalizers and would drop what they add.

## 4. Recipes

Tested override sets (colours with `const hex = WS.core.color.hex`). `none = {hotspots:0, arcs:0, count:0, shields:0}`.

**Desert / dune** (raise `dunes.coverage` to 0.9 and `dunes.scale` for Dune):
```js
{ ocean:{enabled:false}, terrain:{continents:{fraction:0.6}, relief:{oceanDepth:0.16, hills:0.8},
  dunes:{coverage:0.75, scale:1.1}, canyons:{strength:0.35, mesas:0.3}, saltFlats:{coverage:0.35},
  atolls:{density:0}, glaciers:{amount:0}, volcanoes:{activity:0}},
  climate:{equatorTemp:42, poleTemp:4, humidity:0.1}, hydrology:{rivers:{liquid:false, density:0.9}},
  surface:{vegetation:0.25, snow:0.2, seaIce:0}, clouds:{coverage:0.22, style:'dust', cirrus:0.5} }
```
**Dry canyon world (Mars-like)**: `ocean.enabled:false`, `continents.fraction:0.55`, `relief.oceanDepth:0.14`,
`canyons:{strength:1, rifts:3, mesas:0.65, terraces:0.35}`, `craters:{density:0.15, basins:2, depth:0.5,
degradation:0.9, rays:0}`, `volcanoes:{hotspots:2, shields:2, arcs:0.3, activity:0}`, `climate:{equatorTemp:16,
poleTemp:-55, humidity:0.1}`, `hydrology:{rivers:{liquid:false, density:1.5}}`, `surface:{vegetation:0.05,
snow:0.7, snowTemperature:-46, seaIce:0, darkTerrain:0.55}`, rust palette (sand `#b0734c`, sandRed `#96502f`,
sandPale `#bd946c`, rock `#82523e`, basalt `#3f302b`, rockDark `#4c352c`, strata1..4
`#7a3d2a #b5663f #8f5138 #cc9f74`), `clouds:{style:'dust', coverage:0.12}`.
Badlands / mesa: `canyons:{strength:0.7, mesas:1, terraces:0.7, strata:1}`, `saltFlats:{coverage:0.6}`.

**Airless cratered (Moon / Mercury)**
```js
{ ocean:{enabled:false}, terrain:{heightScale:0.011, continents:{enabled:false}, tectonics:{enabled:false},
  relief:{hills:0.55, highlands:0.75, dichotomy:0.25}, volcanoes:none,
  craters:{density:1, basins:9, mare:0.6, rays:0.7, degradation:0.6}, canyons:{strength:0}, dunes:{coverage:0},
  saltFlats:{coverage:0}, glaciers:{amount:0}, atolls:{density:0}, mountains:{erosion:0}},
  hydrology:{enabled:false}, surface:{vegetation:0, snow:0, seaIce:0, regolith:1}, clouds:{coverage:0} }
```
**Ice shell (Europa)**: start from the airless recipe but `iceShell:{enabled:true}`, `relief:{hills:0.2,
highlands:0.15}`, `craters:{density:0.1, basins:1, rays:0.35, depth:0.45}`, `climate:{equatorTemp:-150,
poleTemp:-185}`, no `regolith`.

**Nitrogen ice (Pluto / Triton)**: airless base + `convection:{enabled:true, coverage:0.14}`,
`craters:{density:0.45, basins:2, depth:0.7}`, `canyons:{rifts:2}`, temperatures ≈ −230, tan/brown rock palette.

**Lava world**
```js
{ ocean:{enabled:false}, terrain:{continents:{fraction:0.5}, tectonics:{mountains:0.7, rifts:1.2},
  lava:{enabled:true, seas:0.32, fissures:0.75}, volcanoes:{hotspots:8, arcs:1.2, count:60, shields:2, activity:0.65},
  craters:{density:0.08, rays:0}, dunes:{coverage:0}, saltFlats:{coverage:0}, canyons:{strength:0},
  glaciers:{amount:0}, atolls:{density:0}, mountains:{erosion:0.4}},
  climate:{equatorTemp:650, poleTemp:500, humidity:0}, hydrology:{enabled:false},
  surface:{vegetation:0, snow:0, seaIce:0, palette:{/* rock, soil and sand keys in #1e1917..#524640 */}},
  clouds:{style:'ash', coverage:0.3, cirrus:0.4} }
```
Molten: `lava:{seas:0.8, fissures:1}`. Io-like: airless base + `volcanoes:{count:150, shields:3, activity:0.4}`,
`lava:{enabled:true, seas:0, fissures:0.2}`, sulfur-yellow rock/soil palette (paterae are a good plugin).

**Hydrocarbon (Titan)**, the Classic look (the default look Haze Veil, gen/looks-defaults.js, hides the ground under an opaque
orange deck and switches the seas off): `ocean:{coverage:0.07, liquid:'methane'}`, `tectonics.enabled:false`,
`relief:{polarBias:0.18}`, `dunes:{coverage:0.75, type:'linear', global:0.3}`, `volcanoes:none`,
`climate:{equatorTemp:-179, poleTemp:-183, humidity:0.35, noise:1}`, `hydrology:{lakes:{polar:1}}`,
`surface:{vegetation:0, snow:0, seaIce:0}`, dark organic palette (sand `#4a3524`, lakeBed `#120e0a`,
seabedDeep `#0e0b08`), `clouds:{style:'methane', coverage:0.35}`.

**Water worlds**: pelagic `ocean.coverage:1`; archipelago `coverage:0.93, continents:{count:14, size:0.42,
fragmentation:0.95}, islands:{density:0.7, archipelago:0.9}, volcanoes:{hotspots:14}`; atoll `coverage:0.97,
volcanoes:{hotspots:22}, atolls:{density:1}`; swamp `coverage:0.45, relief:{highlands:0.25, hills:0.35},
tectonics:{mountains:0.3}, climate:{humidity:0.95}, hydrology:{rivers:{density:2.2, width:1.5}}`.

**Glacial / snowball**: `glaciers:{amount:1.5, fjords:1.6}, climate:{equatorTemp:-2, poleTemp:-42}`.
**Tidally locked eyeball**: `display:{tidallyLocked:true}, climate:{equatorTemp:55, poleTemp:-75}`.
**Venus**: `ocean.enabled:false`, `clouds:{style:'overcast', coverage:1}`.
**Inhabited**: `surface:{civilization:0.75}` (ecumenopolis: its default City Lights look builds the world city from
`surface.sprawl` with the megacity plugin left out; the Classic look uses the plugin on top of `civilization:1`).

## 5. Baker API and performance

```js
const baker = new WS.gen.terrain.Baker(ctx, spec, owner);  // ctx = {glu, gl, queue, quality}
baker.update(); baker.progress; baker.previewReady; baker.done; baker.textures; baker.version;
baker.layout;   // CPU layout of this bake (plates, craters…); the renderer reuses it: T.cloudStorms(spec, layout)
baker.info;     // {seaLevel, landFraction, lakeFraction, meanTemperature, riverSegments, timings:{…ms}}
baker.ready;    // promise; baker.error on failure (also sets window.__ws.fatal)
baker.dispose();
```
Work is queued on `ctx.queue` with `{owner}`; textures are swapped atomically (`version` increments, and
`owner.needsRedraw` is set when the owner has that field). `dispose()` is safe at any time.

M4 Max, warm shader cache: preview ≈ 0.5 s; full ≈ 0.9 / 1.1 / 1.5 / 3.0 s (Low / Medium / High / Ultra). The
first-ever bake of a shader variant adds Metal pipeline compilation (≈ 1.7–1.9 s to preview, ≈ 3 s High).
Final textures: 208 MB at High, 832 MB at Ultra. Only modules a spec enables are compiled.

## 6. Rendering parameters

Everything here is read by `src/render/terrestrial` and applied **live** (no re-bake). Per type defaults are filled by
`familyDefaults('terrestrial')` (`render/terrestrial/defaults.js`) before the preset runs, so presets and overrides win.
A finalizer then fills what follows from their choices: cloud colours from `clouds.style`, liquid optics from
`ocean.liquid`, ring colours from `rings.style`, it lowers the untouched default exposure on dry worlds, steps the
camera back for ring systems and tilts an almost edge-on ring toward the star. Keys that do
re-bake: `typeId, seed, terrain, climate, hydrology, surface, ocean.enabled/coverage`, the bake keys of `clouds`
(§2) and `display.tidallyLocked/axialTilt`. The family default camera distance is 3.75 (rings: up to 5.2) and the
default nebula strength of the classic sky is scaled by 0.65 so the planet stays the hero.

Units: lengths in planet radii (1 ≈ 6400 km), colours linear RGB, optical depths vertical (zenith) per channel.

### 6.1 spec.display and shading
| name | meaning | default |
|---|---|---|
| `display.tidallyLocked` | +X always faces the star; clouds do not drift, no default moons | true for `tidally-locked` |
| `display.exposure` | tonemapper exposure | 1.34 ocean worlds, 1.14 dry, 1.1 airless |
| `display.adaptation` | night exposure: opens up (up to ×1.6 from afar, ×2.1 in low orbit) when the view is mostly night, 0–2 | 1 |
| `display.moons` | draw the moons | true |
| `shading.relief` | displacement and slope scale, 0–4 | 1 |
| `shading.detail` | run-time close-up detail, 0–3 | 1 |
| `shading.terrainShadows` | soft relief self-shadowing, 0–1 | 1 |
| `shading.photometry` | lunar (Lommel-Seeliger + opposition) blend; null = 0 with air, 0.65 airless | null |

#### Close-range surface detail
A second, procedural detail pass fades in as the camera comes within 1.8 planet radii and out by 2.2. It is off on
Low and uses fewer octaves on Medium. Barren (airless rocky) worlds take a regolith path, with fewer crater classes
on Medium and High. Desert, dune, arid, badlands, alpine, highland, steppes, terran and continental get a second layer:
dunes, rock and drainage colour, mid-distance structure and close cloud puffs; geology-coloured worlds keep their
baked rock colour, and deep snow stays soft. The per-planet toggle *Close-up landforms* is `shading.closeup`. For
development, `WS.closeR2` exposes `{mid, dunes, litho, types, extra}`. On High at 2560×1440 it costs about 10 ms
more per close frame on desert, arid and mountain worlds.

### 6.2 spec.atmosphere
`preset` names a complete physical description; `density`, `haziness` and `tint` scale it; any other key overrides
the preset (objects merge).

| name | meaning | default |
|---|---|---|
| `preset` | `none earth gaia ocean humid swamp savannah cold desert salt mars super-earth thin frozen irradiated steam crystal ash lava molten toxic sulfur titan carbon ammonia smog hive machine nanite cyber tomb violet fungal relic` | by type |
| `density` | scales every optical depth (0 = airless) | 0.94..1.08 |
| `haziness` | scales aerosol, haze and detached layers | 0.8..1.2 |
| `tint` | RGB factor on the molecular (sky) scattering | [1,1,1] |
| `height` | shell thickness above sea level (0.015–0.4) | earth 0.082 |
| `rayleigh` | `{tau, H}` molecular scattering (sky hue, sunset reddening) | earth `[0.037,0.088,0.217]`, 0.008 |
| `aerosol` | `{tau, albedo, H, g, gBack, forward}` low dust / mist; albedo = single scattering albedo, `forward` = weight of lobe `g` against `gBack` | 0.022 |
| `haze` | `{tau, albedo, g, base, H, top}` thick global haze (Titan, Venus) | off |
| `detached` | `{tau, albedo, g, alt, width}` thin separate layer | off |
| `absorption` | `{tau, alt, width}` absorbing tent (ozone, coloured gas) | earth ozone |
| `airglow` | `{color, strength, alt, width}` night-limb emission | green, 0.35 |
| `ground` | ground albedo used by multiple scattering | per preset |
| `aerial` | strength (0–1) of the haze in front of the surface seen from space | 0.48 earth |

Recipes: thin dusty air = `mars` or `desert`; an opaque orange haze world = `titan` (`haze.tau` ≈ [1.25,1.85,3.0];
`haziness` 0.4 lets the ground show through); Venus = `toxic`/`sulfur` with `clouds.style:'overcast'`; coloured skies =
change `rayleigh.tau` ratios or `absorption.tau`.

#### Art direction (how the air looks from space)
Every preset has its own look (`PRESET_ART` in `render/terrestrial/defaults.js`) and many planet types refine it
(`TYPE_ART`, used while the type keeps its usual preset). Resolution order: base `ART` < preset < type < spec and
overrides. The finalizer writes the result into `spec.atmosphere`, so every value below can be read, edited live (no
re-bake) and is listed by `controls()` in the groups *Limb and haze, Haze layers, Twilight, Backlit ring, Airglow*
(worlds with strong layers list *Haze layers* first). Colours left unset follow from the optics (`rayleigh.tau`,
particle albedos, `tint`), so changing the air also changes them; a colour given explicitly stays. Heights are planet
radii.

| `limb.` | meaning | range | base |
|---|---|---|---|
| `thickness` | vertical exaggeration of the whole air (scale heights, layer altitudes, shell, airglow heights); zenith optical depths, and so surface light, stay | 0.5–4 | 1.32 (presets 1.1–1.5) |
| `glow` / `width` | soft outer glow beyond the dense limb: strength / e-folding height (it draws in to 60 % from low orbit) | 0–4 / 0.002–0.08 | 0.36 / 0.0099 |
| `color` | glow colour | colour | derived |
| `brightness` | brightening of the marched air toward the limb | 0–4 | 1.08 |
| `veil` / `veilColor` | upper haze in front of the edge of the disc: strength / colour (depth on thick airs) | 0–2 | 0.105 / derived |
| `aerial` | aerial perspective reached at the limb (`atmosphere.aerial` is the value over the middle of the disc) | 0–2 | 0.78 |

| `strata.` | meaning | range | base |
|---|---|---|---|
| `strength` | detached haze layers seen on the limb (0 = none) | 0–3 | 0 (earth 0.14, titan 0.55, frozen 0.65) |
| `count` | number of layers | 1–6 | 2 |
| `altitude` / `spacing` | lowest layer / distance between layers (grows slightly upward) | 0.004–0.3 / 0.002–0.08 | 0.029 / 0.0088 |
| `width` | half thickness of a layer | 0.0004–0.012 | 0.0012 |
| `color` | layer colour | colour | derived |

| `twilight.` | meaning | range | base |
|---|---|---|---|
| `reddening` | exponent on the low sun's transmittance: deeper golds and reds on ground, clouds and air (1 = physical) | 0.4–4 | 1.5 |
| `golden` | golden hour: brighter low sun and sunset-hued air just above the terminator | 0–4 | 0.39 |
| `glow` | extra air light and warm skylight around the terminator | 0–4 | 0.56 |
| `blueHour` / `blueColor` | band just past the terminator in air and skylight | 0–4 | 0.7 / derived |

| `backlight.` | meaning | range | base |
|---|---|---|---|
| `ring` | layered ring all round the planet when the star is behind it | 0–4 | 1.15 |
| `wrap` | share of the ring left on the side away from the star | 0–1 | 0.32 |
| `width` | height scale of the ring's layers | 0.002–0.08 | 0.0104 |
| `forward` | extra forward scattering lobe of the particles | 0–3 | 0.2 |
| `low` / `mid` / `high` | ring colours from the horizon upward (blue `low` = blue sunsets, as on dusty worlds) | colour | derived |

`airglow.{color, strength, alt, width}` is the main night-limb shell; `{color2, strength2, alt2, width2}` adds a
second, higher one (red by default at 0.4 × the strength). The limb layers are analytic (no sample noise or banding).

The defaults are kept subtle, as in orbital photographs (a thin crisp limb; raise `limb.glow`, `veil`, `thickness` for
hazier art). Seen against the light, a fixed highlight shoulder (`atmoShoulder`) compresses the brightest part of the
crescent and keeps its colour, so it does not burn out to white.

### 6.3 spec.clouds (render side)
| name | meaning | default |
|---|---|---|
| `amount` | multiplies the baked cover (0 clear, > 1 thicker) | 1 |
| `opacity` | 0 disables the layers | 1 |
| `altitude` / `thickness` | base above sea level / slab depth | 0.0052 / 0.0075..0.0095 (toxic 0.0095 / 0.0055) |
| `color` / `highColor` | low deck / cirrus and haze albedo | from `style`, tinted by type |
| `color2` / `darkColor` | secondary and dark albedo of the cloud systems (`tint` / `dark`) | 0.7× / 0.3× `color` |
| `glowColor` / `glow` | self light of clouds painted with a system's `glow` (lit from below, bioluminescence) | violet / 1 |
| `glowDay` / `glowPulse` | share of the glow visible in daylight (0–1) / slow breathing (0–1) | 0.15 / 0 |
| `optical` / `highOptical` | optical depth scale of the deck / of the high layer | by `style`: 30 / 1.5 (dust 14, overcast 40; haze styles 0.9 high) |
| `billow` | close-up cauliflower erosion of the deck (0–1.5) | 1 (dust, methane 0.45, overcast 0.25) |
| `brightness` | reflectance multiplier of the deck | 1 (ash 0.55, dust 0.8) |
| `highDrift` / `churn` | drift of the high layer relative to `drift` / speed at which the small eddies evolve | 1.55 / 0.014 |
| `spin` | rotation speed of hurricanes, megastorms and the two leading gyres | 1 |
| `drift` | rad/s of the low deck (high × `highDrift`); keep near 0 where weather is tied to the ground (plumes, fog, mountain waves) | 0.0011..0.0019 (0 locked), per type |
| `eddy` | slow bounded eddy warp | 1 |
| `shadow` | cloud shadows on the ground | 1 |

### 6.4 spec.ocean (liquids)
`liquid`: `water brine methane ammonia acid tar blood` (aliases ethane/hydrocarbon → methane, sulfuric → acid,
oil → tar, salt → brine). Type defaults: hydrocarbon → methane, ammonia → ammonia, toxic/sulfuric → acid, carbon →
tar. `waves` and `foam` (default 1) multiply. `optics` overrides single values of the liquid:

| `optics.` | meaning | water |
|---|---|---|
| `ior` | refractive index | 1.333 |
| `absorb` | attenuation per terrain unit of depth (≈ 8 km): colour of the shallows | [900,170,85] |
| `deep` / `sediment` | reflectance of deep / sediment-laden liquid | [0.0016,0.0115,0.033] / [0.11,0.092,0.047] |
| `wind` / `roughness` | base wind (m/s) and slope-variance scale of the sun glint | 7 / 1 |
| `waves` / `foam` / `foamColor` | wave normals / surf and whitecaps | 1 / 1 |
| `plankton` / `planktonColor` | bloom swirls | 0.45 |
| `emissive` | glow of the liquid itself | [0,0,0] |

Sea ice, lakes and rivers come from the baked material map; inland water gets calmer, sharper glints.

### 6.5 spec.night and spec.aurora
| name | meaning | default |
|---|---|---|
| `night.lights` | city-light gain (HDR) | 1 (ecumenopolis 1.5, bioluminescent 1.6) |
| `night.glow` | emissive lava / feature gain (pulses) | 1 |
| `night.ambient` | starlight + planetshine fill, very faint; 0 = black | 1 |
| `night.pulse` | shimmer of the lights (bioluminescence) | 0 (bio 0.5, fungal 0.3) |
| `night.lightning` / `.lightningColor` | flashes in storm cells (needs the baked storm channel) | 1 / blue white |
| `night.scatter` | lava glow scattered in the air | 0.35 (lava 1) |
| `aurora.intensity` | curtains around the magnetic poles (needs air) | by type, 0–1.6 |
| `aurora.color` / `.color2` / `.color3` | curtain / upper edge / fringe | green / red / violet |
| `aurora.latitude` / `.tilt` | oval magnetic latitude / axis tilt (deg) | 69..76 / 7..15 |
| `aurora.width` / `.speed` | band width / motion | 1 / 1 |

City lights come from the baked `lights` map (`surface.civilization` > 0, also a UI control); close up the renderer
adds districts, streets and a road network. Aurora brightness follows the exposure: it nearly vanishes while the lit
disc fills the view. Volcanic glows are only visible on the day side of lava worlds and worlds with feature plugins.

### 6.6 spec.rings
| name | meaning | default |
|---|---|---|
| `enabled` | | chance by type |
| `style` | `icy pale rocky dusty thin crystal` (gap structure; switching only the style also takes its colours) | by type |
| `inner` / `outer` | radii | 1.38..1.62 / inner + 0.55..1.0 |
| `color` / `color2` | the two particle colours mixed along the radius | from style |
| `opacity` | optical depth multiplier (0 hides) | from style |
| `brightness` / `dust` | albedo gain / forward-scattering dust share | 1.15 / from style |
| `seed` | radial profile | per planet |

### 6.7 spec.moons (up to 4)
| name | meaning | default |
|---|---|---|
| `radius` / `distance` | planet radii / centre to centre (≥ 1.4 + radius) | 0.055..0.27 / 3.6..13 |
| `azimuth` / `elevation` | deg in the default camera's view frame at t = 0 (0 = toward the camera, 90 = right, 180 = behind the planet) | composed on the star side |
| `position` | world position instead of azimuth/elevation | — |
| `speed` | orbit rad/s | Kepler-like |
| `type` | `rocky regolith icy rust dark sulfur lava` | by planet type |
| `color`, `color2`, `craters`, `maria`, `relief`, `lineae`, `glow`, `seed` | look overrides | from type |

Moons are analytic spheres with procedural craters, correct phases and planetshine; they cast soft eclipse shadows on
the surface, the air and the rings (and the planet shadows them). Tidally locked worlds default to no moons.

### 6.8 Live editing, maps and reusable pieces
A renderer instance may implement `exposureScale(frame)` (any family): the engine multiplies the tonemapper exposure
by it every frame. The terrestrial one implements `display.adaptation`.

`controls()` returns live sliders (cover and sea level are marked "rebakes"). `getMaps()` returns the baked cube maps
`albedo height normal material emissive lights clouds`, plus `rings` (radial colour / optical depth) when present.

Exports on `WS.render.terrestrial`:

| export | use |
|---|---|
| `resolveAtmosphere(a)`, `resolveRender(spec)` | spec → complete parameter sets (never fail on partial specs) |
| `new Atmosphere(ctx, params)` | Hillaire-style transmittance / multiple-scattering / sky-irradiance LUTs for any family: `setParams(p)`, `update()` (rebuilds when dirty and compiled), `uniforms()`, `enabled`, `topRadius`, `renderShell(frame, {center, radius, steps})` (composites the air over an opaque body), `dispose()` |
| chunks `terra-atmo`, `terra-atmo-scatter`, `terra-atmo-march`, `terra-atmo-limb` | `atmoSunT(r, muS)`, `atmoSunTSpace(P, L)`, `atmoMultiScatter`, `atmoSkyIrradiance`, `atmoMarch(ro, rd, t0, t1, sun, n, xi, L, T)`, `atmoTwilight(muS, sca, S)`, `atmoLimb(ro, rd, sun, hitsGround, sunColor)` → `{glow, veil, veilK, muV, tint}` with `atmoLimbTint`; planet radius 1, radiance = L·π·sunColor |
| `R.ATMOSPHERE_ART`, `R.atmosphereControls(resolved)`, `atm.outerRadius` | art tables `{base, presets, types}`, control panel entries for the art direction, radius bounding every limb layer; `resolveAtmosphere(a, typeId)` applies the type's art |
| `new Rings(ctx, params)`, `ringProfile(params)`, chunk `terra-ring` | `uniforms()`, `ringShadow(P, L, softness)`, `render(frame, ±1, extra)` (half behind / in front; extra = atmosphere + noise uniforms, `uRingSun, uRingShine, uRingOccluders, uRingOccluderCount`) |
| `new Moons(ctx, list, spec)`, chunk `terra-eclipse` | `state(t)`, `occluders(state, worldToObject)` → `uOccluder, uOccluderCount` (+ `uEclipseSunRad`) for `eclipseVisibility(P, L)`; `render(frame, state, ±1, extra)` (extra = atmosphere + noise uniforms, `uShineColor`) |
| `noiseTextures(ctx)` with chunks `terra-noise3`, `terra-craters` | shared 3-D noise textures: `noise3d(p, fp)`, `noise3`, `cell3`, `fbm3`, `craters(...)` |
| `sphereRect(frame, center, radius)` | scissor bounds of a sphere |
| `ATMOSPHERES`, `LIQUIDS`, `MOON_TYPES`, `RING_STYLES`, `mergeParams`, `liquidKey` | data tables and helpers |

M4 Max, 2560×1440, High, animating (whole frame including sky and post, best batches): 7–15 ms; close night-city and
cratered views are the heaviest.
