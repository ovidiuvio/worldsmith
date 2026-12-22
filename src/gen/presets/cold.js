// src/gen/presets/cold.js — the cold-family looks.  Each preset follows the identity assigned in
// docs/COLOR-BIBLE.md: one dominant hue and lightness, a distinct liquid (or none), a distinct limb, cloud
// style and night sky.  Only parameters documented in docs/FEATURES.md are used.
(function () {
  'use strict';
  const WS = window.WS;
  const hex = WS.core.color.hex;

  /** palette entry overrides: sRGB hex -> linear RGB arrays */
  function pal(entries) {
    const out = {};
    for (const k in entries) out[k] = hex(entries[k]);
    return out;
  }

  /** quiet sky tint: a near-neutral multiplier with a hue that contrasts with the surface */
  function skyTint(h, amount) {
    return WS.core.color.mix([1, 1, 1], hex(h), amount);
  }

  /** fill the quiet-sky keys; individual types only choose the contrasting hue */
  function quietSky(spec, rng, h, amount) {
    spec.sky.nebula = rng.range(0.04, 0.15);
    spec.sky.milkyWay = rng.range(0.18, 0.44);
    spec.sky.starDensity = rng.range(0.85, 1.15);
    spec.sky.tint = skyTint(h, amount);
  }

  // ---------------------------------------------------------------------------------------------------- arctic
  // White ice sheets and a floe mosaic cut by deep navy leads; a cold navy sea is the only dark accent.
  WS.gen.preset('arctic', (spec, rng) => {
    const cap = rng.pick(['#F4F8FC', '#F7FAFE', '#EEF5FC']);
    WS.gen.deepMerge(spec, {
      terrain: {
        heightScale: rng.range(0.006, 0.009),
        normalStrength: rng.range(0.85, 1.05),
        warp: rng.range(0.8, 1.2),
        continents: {
          count: rng.int(5, 9), size: rng.range(0.8, 1.15), fragmentation: rng.range(0.55, 0.78),
          coast: rng.range(1.2, 1.6), shelf: rng.range(0.02, 0.04),
        },
        tectonics: {
          plates: rng.int(12, 18), mountains: 0.5, trenches: 0.5, rifts: 0.5, ridges: 0.8,
          oldOrogens: 0.6, plateaus: 0.3, transforms: 0.8,
        },
        relief: { hills: 0.7, highlands: 0.5, oceanDepth: 0.35, dichotomy: 0, polarBias: 0, roughness: 0.7 },
        mountains: { height: 0.6, erosion: 0.4, sharpness: 0.45 },
        volcanoes: { arcs: 0.4, hotspots: rng.int(2, 4), chains: 0.8, count: 0, size: 0.8, height: 0.7, shields: rng.int(0, 1), activity: 0.04 },
        craters: { density: 0, basins: 0, mare: 0, rays: 0 },
        canyons: { strength: 0.05, rifts: 0, depth: 0.4, mesas: 0, terraces: 0, strata: 0 },
        dunes: { coverage: 0, scale: 1, height: 1, type: 'auto', global: 0 },
        saltFlats: { coverage: 0 },
        glaciers: { amount: rng.range(1.25, 1.5), fjords: rng.range(1.1, 1.4) },
        atolls: { density: 0 },
        islands: { density: rng.range(0.2, 0.4), archipelago: rng.range(0.1, 0.3) },
      },
      ocean: {
        enabled: true, coverage: rng.range(0.5, 0.58), liquid: 'water', waves: 0.35, foam: 0.2,
        optics: {
          deep: [0.001, 0.0035, 0.02], absorb: [800, 130, 55], wind: 9, roughness: 0.7,
          waves: 0.35, foam: 0.2, foamColor: hex('#DCEBFA'), plankton: 0,
        },
      },
      climate: {
        equatorTemp: rng.range(-16, -10), poleTemp: rng.range(-54, -46), lapseRate: 36, humidity: 0.35,
        windStrength: 1.5, itczWidth: 8, orographic: 0.8, noise: 4,
      },
      hydrology: {
        enabled: true,
        erosion: { iterations: 10, strength: 0.5, thermal: 2, talus: 14, deposition: 0.35, uplift: 0.8 },
        rivers: { enabled: true, density: 0.7, width: 0.9, depth: 0.8, liquid: true },
        lakes: { enabled: true, polar: 0.6 }, seaLevelBias: 0,
      },
      surface: {
        vegetation: 0, snow: 1, snowTemperature: rng.range(8, 14), seaIce: rng.range(1.05, 1.25),
        rockiness: 0.4, variation: 0.9, reefs: 0, sediment: 0.2, volcanicColor: 0.1, lavaGlow: 0,
        craterContrast: 0, regolith: 0, metalness: 0, darkTerrain: 0, civilization: 0,
        palette: pal({
          snow: cap, seaIce: '#E4F0F8', ice: '#BFD6EA', glacierIce: '#C8DFF0', iceBlue: '#8FB6D6',
          seabedShallow: '#6E8AA4', seabedDeep: '#06204A', lakeBed: '#1A3A5E', beach: '#D8E6F0',
          rock: '#6A7A8A', rockDark: '#46566A',
        }),
      },
      clouds: {
        coverage: rng.range(0.2, 0.3), density: 0.72, style: 'water', itcz: 0.6, subtropics: 1.2,
        cyclones: 0.8, hurricanes: 0, scale: 1.1, stratocumulus: 0.7, cumulus: 0.4, cirrus: 0.6,
        streaks: 1.2, turbulence: 0.7, orography: 0.8, banding: 0.15, storminess: 0.4,
        amount: 0.75, opacity: 0.9, altitude: 0.0055, thickness: 0.008,
        color: hex('#F4FAFF'), highColor: hex('#DCEBFA'),
        drift: rng.range(0.0011, 0.0016), eddy: 0.8, shadow: 0.9,
      },
      atmosphere: {
        preset: 'cold', density: 0.95, haziness: 0.9, tint: [0.88, 0.96, 1.12], height: 0.07,
        airglow: { color: hex('#7FE8C8'), strength: 0.4 },
      },
      night: { lights: 0, glow: 0, ambient: 0.75, pulse: 0, lightning: 0.4, lightningColor: hex('#C8DCFF'), scatter: 0.2 },
      aurora: {
        intensity: rng.range(1.0, 1.35), color: hex('#5CFFC8'), color2: hex('#2A80FF'), color3: hex('#B060FF'),
        latitude: rng.range(68, 76), tilt: rng.range(7, 14), width: rng.range(0.9, 1.2), speed: rng.range(0.9, 1.1),
      },
      display: { exposure: 1.26, adaptation: 1.0, rotationSpeed: rng.range(0.005, 0.008), axialTilt: rng.range(-0.35, 0.35) },
      colorway: { provinces: 0.4 },
    });
    // keep the province depth that a feature-bearing spec would otherwise reduce
    if (!(spec.terrain.features || []).some((f) => (typeof f === 'string' ? f : f.name) === 'cold-sea-ice-leads')) {
      (spec.terrain.features || (spec.terrain.features = [])).push({
        name: 'cold-sea-ice-leads', strength: 1.0, floeScale: 15, crackScale: 28,
      });
    }
    quietSky(spec, rng, '#FFB27A', 0.34);
  });

  // ---------------------------------------------------------------------------------------------------- tundra
  // Mauve-brown permafrost, lichen yellow, snow patches and dense thermokarst lake speckle under low overcast.
  WS.gen.preset('tundra', (spec, rng) => {
    const moss = rng.pick(['#A8A04A', '#A09343', '#B0A44E']);
    WS.gen.deepMerge(spec, {
      terrain: {
        heightScale: rng.range(0.008, 0.011),
        normalStrength: rng.range(0.95, 1.15),
        warp: rng.range(0.9, 1.3),
        continents: {
          count: rng.int(5, 8), size: rng.range(0.9, 1.2), fragmentation: rng.range(0.5, 0.72),
          coast: rng.range(1.3, 1.6), shelf: rng.range(0.016, 0.03),
        },
        tectonics: {
          plates: rng.int(12, 19), mountains: 0.6, trenches: 0.5, rifts: 0.7, ridges: 0.7,
          oldOrogens: 0.7, plateaus: 0.4, transforms: 0.8,
        },
        relief: { hills: 0.6, highlands: 0.45, oceanDepth: 0.3, dichotomy: 0, polarBias: 0.02, roughness: 0.9 },
        mountains: { height: 0.5, erosion: 1.0, sharpness: 0.4 },
        volcanoes: { arcs: 0.3, hotspots: rng.int(2, 5), chains: 0.6, count: 0, size: 0.8, height: 0.7, shields: 0, activity: 0.03 },
        craters: { density: 0, basins: 0, mare: 0, rays: 0 },
        canyons: { strength: 0.1, rifts: 0.2, depth: 0.5, mesas: 0, terraces: 0.1, strata: 0.1 },
        dunes: { coverage: 0, scale: 1, height: 1, type: 'auto', global: 0 },
        saltFlats: { coverage: 0.05 },
        glaciers: { amount: rng.range(0.08, 0.2), fjords: rng.range(0.2, 0.4) },
        atolls: { density: 0 },
        islands: { density: rng.range(0.1, 0.25), archipelago: 0.05 },
      },
      ocean: {
        enabled: true, coverage: rng.range(0.03, 0.06), liquid: 'water', waves: 0.3, foam: 0.15,
        optics: {
          deep: hex('#2E4E5E'), absorb: [520, 250, 190], wind: 3, roughness: 0.55,
          waves: 0.3, foam: 0.15, foamColor: hex('#D8E0E0'), plankton: 0,
        },
      },
      climate: {
        equatorTemp: rng.range(3, 7), poleTemp: rng.range(-30, -24), lapseRate: 36, humidity: 0.5,
        windStrength: 1.2, itczWidth: 9, orographic: 0.8, noise: 5,
      },
      hydrology: {
        enabled: true,
        erosion: { iterations: 12, strength: 0.6, thermal: 3, talus: 14, deposition: 0.45, uplift: 0.8 },
        rivers: { enabled: true, density: rng.range(2.8, 3.2), width: 0.9, depth: 0.7, liquid: true },
        lakes: { enabled: true, polar: 0, minCells: 1 }, seaLevelBias: 0,
      },
      surface: {
        vegetation: rng.range(1.1, 1.3), snow: rng.range(0.06, 0.13), snowTemperature: rng.range(-34, -26),
        seaIce: 0, rockiness: rng.range(0.25, 0.4), variation: rng.range(0.8, 1.0), reefs: 0, sediment: 0.2,
        volcanicColor: 0.05, lavaGlow: 0, craterContrast: 0, regolith: 0, metalness: 0, darkTerrain: 0, civilization: 0,
        palette: pal({
          soil: '#795744', soilDark: '#4E3B34', tundra: '#8C6A5A', moss, shrub: '#A8A04A',
          forest: '#6E544A', forestDry: '#806052', boreal: '#5E483F', wetland: '#5A4A46',
          steppe: '#A8A04A', grass: '#A89E4A', grassDry: '#B0A44E', snow: '#E8ECEE', snowDirty: '#D8D8D2',
          lakeBed: '#0E2030', seabedShallow: '#54707A', seabedDeep: '#102A3A', beach: '#A89884',
          rock: '#77766A', rockDark: '#55544A',
        }),
      },
      clouds: {
        coverage: rng.range(0.42, 0.46), density: 1.0, style: 'water', itcz: 0.8, subtropics: 0.9,
        cyclones: 0.5, hurricanes: 0, scale: 1.1, stratocumulus: 2.0, cumulus: 0.3, cirrus: 0.3,
        streaks: 0.7, turbulence: 0.6, orography: 0.5, banding: 0.15, storminess: 0.35,
        amount: 1.0, opacity: 1.0, altitude: 0.0045, thickness: 0.011,
        color: hex('#D8DEE0'), highColor: hex('#C8D2D4'),
        drift: rng.range(0.0011, 0.0017), eddy: 0.9, shadow: 0.9,
      },
      atmosphere: {
        preset: 'cold', density: 1.02, haziness: 1.1, tint: [0.88, 0.95, 1.12], height: 0.078,
        airglow: { color: hex('#6CFF9A'), strength: 0.3 },
      },
      night: { lights: 0, glow: 0, ambient: 0.72, pulse: 0, lightning: 0.35, lightningColor: hex('#C8DCFF'), scatter: 0.2 },
      aurora: {
        intensity: rng.range(0.7, 1.0), color: hex('#6CFF9A'), color2: hex('#C84A70'), color3: hex('#8A6CFF'),
        latitude: rng.range(66, 75), tilt: rng.range(7, 15), width: rng.range(0.9, 1.2), speed: rng.range(0.8, 1.1),
      },
      display: { exposure: 1.12, adaptation: 1.0, rotationSpeed: rng.range(0.005, 0.009), axialTilt: rng.range(-0.35, 0.35) },
    });
    quietSky(spec, rng, '#7FB6FF', 0.3);
  });

  // ---------------------------------------------------------------------------------------------------- alpine
  // Grey granite massifs, fractal white snow crests and deep blue valleys; thin clear air and summit streaks.
  WS.gen.preset('alpine', (spec, rng) => {
    const granite = rng.pick(['#7E8088', '#777A82', '#888A92']);
    WS.gen.deepMerge(spec, {
      terrain: {
        heightScale: rng.range(0.016, 0.020),
        normalStrength: rng.range(2.3, 2.8),
        warp: rng.range(1.0, 1.4),
        continents: {
          count: rng.int(4, 7), size: rng.range(1.2, 1.5), fragmentation: rng.range(0.3, 0.5),
          coast: rng.range(1.1, 1.4), shelf: rng.range(0.008, 0.016), fraction: rng.range(0.82, 0.9),
        },
        tectonics: {
          plates: rng.int(10, 16), mountains: rng.range(1.7, 1.9), trenches: 1.1, rifts: 0.8, ridges: 0.8,
          oldOrogens: 1.2, plateaus: rng.range(0.9, 1.2), transforms: 1.1,
        },
        relief: { hills: 1.3, highlands: 1.6, oceanDepth: 0.25, dichotomy: 0, polarBias: 0.05, roughness: 2.0 },
        mountains: { height: rng.range(2.2, 2.5), erosion: 0.45, sharpness: rng.range(0.95, 1.0) },
        volcanoes: { arcs: 0.8, hotspots: rng.int(2, 5), chains: 0.8, count: rng.int(2, 12), size: 0.8, height: 1.2, shields: 0, activity: 0.06 },
        craters: { density: 0, basins: 0, mare: 0, rays: 0 },
        canyons: { strength: 0.45, rifts: 0.8, depth: 0.8, mesas: 0.1, terraces: 0.2, strata: 0.25 },
        dunes: { coverage: 0, scale: 1, height: 1, type: 'auto', global: 0 },
        saltFlats: { coverage: 0.02 },
        glaciers: { amount: rng.range(1.5, 1.8), fjords: rng.range(1.3, 1.6) },
        atolls: { density: 0 },
        islands: { density: rng.range(0.15, 0.3), archipelago: 0.1 },
      },
      ocean: {
        enabled: true, coverage: rng.range(0.12, 0.2), liquid: 'water', waves: 0.7, foam: 0.6,
        optics: {
          deep: [0.0015, 0.01, 0.045], absorb: [700, 120, 45], wind: 7, roughness: 1.0,
          waves: 0.7, foam: 0.6, foamColor: hex('#DDE8F0'), plankton: 0,
        },
      },
      climate: {
        equatorTemp: rng.range(2, 6), poleTemp: rng.range(-30, -22), lapseRate: 38, humidity: 0.42,
        windStrength: 1.4, itczWidth: 8, orographic: 1.6, noise: 6,
      },
      hydrology: {
        enabled: true,
        erosion: { iterations: 16, strength: 1.2, thermal: 4, talus: 16, deposition: 0.3, uplift: 1.2, landforms: { amount: 1, glacial: 1, round: 0.4, texture: 0.9 } },
        rivers: { enabled: true, density: rng.range(1.6, 2.0), width: 0.7, depth: 1.2, liquid: true },
        lakes: { enabled: true, polar: 0.05 }, seaLevelBias: rng.range(-0.16, -0.10),
      },
      surface: {
        vegetation: rng.range(0.15, 0.25), snow: rng.range(0.95, 1.0), snowTemperature: rng.range(-6, 0),
        seaIce: rng.range(0.05, 0.15), rockiness: rng.range(1.6, 2.0), variation: 1.5, reefs: 0,
        sediment: 0.3, volcanicColor: 0.3, lavaGlow: 0, craterContrast: 0, regolith: 0.1, metalness: 0, darkTerrain: 0, civilization: 0,
        palette: pal({
          rock: granite, rockLight: '#9EA0A8', rockDark: '#565A64', scree: '#8A8C94', gravel: '#777A80',
          soil: '#6A6C72', soilDark: '#4E5056', sand: '#989AA0', dust: '#8E9096',
          strata1: '#5E626A', strata2: '#82868E', strata3: '#6C7078', strata4: '#A2A6AE',
          snow: '#F7FAFC', snowDirty: '#B8C8D8', ice: '#DCE6F0', glacierIce: '#B8D2E2',
          forest: '#2C4038', boreal: '#23352E', grass: '#546052', steppe: '#6E7A6A',
          lakeBed: '#123A5C', seabedDeep: '#123A5C', seabedShallow: '#2E6A8A', beach: '#A8AEB4',
        }),
      },
      clouds: {
        coverage: rng.range(0.26, 0.34), density: 0.82, style: 'water', itcz: 0.7, subtropics: 1.2,
        cyclones: 0.5, hurricanes: 0, scale: 0.9, stratocumulus: 0.7, cumulus: 0.8, cirrus: 1.1,
        streaks: 1.5, turbulence: 0.8, orography: 1.9, banding: 0.1, storminess: 0.4,
        amount: 0.85, opacity: 0.95, altitude: 0.0065, thickness: 0.007,
        color: hex('#F4F8FC'), highColor: hex('#DDE8F0'),
        drift: rng.range(0.0012, 0.0018), eddy: 0.9, shadow: 1.0,
      },
      atmosphere: {
        preset: 'thin', density: 1.1, haziness: 0.55, tint: [0.82, 0.92, 1.18], height: 0.052,
        ground: [0.2, 0.22, 0.26], airglow: { color: hex('#7FC8FF'), strength: 0.25 },
      },
      night: { lights: 0, glow: 0, ambient: 0.7, pulse: 0, lightning: 0.3, lightningColor: hex('#C8DCFF'), scatter: 0.15 },
      aurora: {
        intensity: rng.range(0.5, 0.75), color: hex('#7FC8FF'), color2: hex('#D05C9A'), color3: hex('#8A6CFF'),
        latitude: rng.range(66, 74), tilt: rng.range(8, 15), width: rng.range(0.8, 1.1), speed: rng.range(0.8, 1.1),
      },
      display: { exposure: 1.16, adaptation: 1.0, rotationSpeed: rng.range(0.005, 0.008), axialTilt: rng.range(-0.4, 0.4) },
      colorway: { provinces: 0.4 },
    });
    if (!(spec.terrain.features || []).some((f) => (typeof f === 'string' ? f : f.name) === 'cold-alpine-ridges')) {
      (spec.terrain.features || (spec.terrain.features = [])).push({
        name: 'cold-alpine-ridges', strength: 1.0, scale: 20,
      });
    }
    quietSky(spec, rng, '#FFC08A', 0.32);
  });

  // ---------------------------------------------------------------------------------------------------- glacial
  // Electric cyan ice sheets over dark navy fjords; a snowball with glacial flow and crack networks.
  WS.gen.preset('glacial', (spec, rng) => {
    const iceTone = rng.pick(['#7FE0F0', '#86E6F2', '#74D8EA']);
    WS.gen.deepMerge(spec, {
      terrain: {
        heightScale: rng.range(0.013, 0.016),
        normalStrength: rng.range(1.3, 1.55),
        warp: rng.range(1.0, 1.4),
        continents: {
          count: rng.int(5, 8), size: rng.range(1.1, 1.4), fragmentation: rng.range(0.4, 0.6),
          coast: rng.range(1.5, 1.9), shelf: rng.range(0.01, 0.02), fraction: rng.range(0.88, 0.94),
        },
        tectonics: {
          plates: rng.int(11, 18), mountains: 1.4, trenches: 0.9, rifts: 1.0, ridges: 0.9,
          oldOrogens: 1.1, plateaus: 0.8, transforms: 1.0,
        },
        relief: { hills: 1.0, highlands: 0.8, oceanDepth: 0.3, dichotomy: 0, polarBias: -0.05, roughness: 1.0 },
        mountains: { height: 1.4, erosion: 0.8, sharpness: 0.7 },
        volcanoes: { arcs: 0.5, hotspots: rng.int(2, 4), chains: 0.7, count: 0, size: 0.7, height: 0.8, shields: 0, activity: 0.04 },
        craters: { density: 0, basins: 0, mare: 0, rays: 0 },
        canyons: { strength: 0.3, rifts: rng.range(1.6, 2.0), depth: 1.2, mesas: 0, terraces: 0.1, strata: 0.1 },
        dunes: { coverage: 0, scale: 1, height: 1, type: 'auto', global: 0 },
        saltFlats: { coverage: 0 },
        glaciers: { amount: rng.range(1.8, 2.0), fjords: rng.range(1.8, 2.0) },
        atolls: { density: 0 },
        islands: { density: rng.range(0.1, 0.25), archipelago: 0.05 },
      },
      ocean: {
        enabled: true, coverage: rng.range(0.08, 0.14), liquid: 'water', waves: 0.25, foam: 0.15,
        optics: {
          deep: [0.0015, 0.007, 0.032], absorb: [650, 100, 42], wind: 10, roughness: 0.6,
          waves: 0.25, foam: 0.15, foamColor: hex('#D8F6FF'), plankton: 0,
        },
      },
      climate: {
        equatorTemp: rng.range(-6, -2), poleTemp: rng.range(-50, -42), lapseRate: 34, humidity: 0.25,
        windStrength: 1.7, itczWidth: 7, orographic: 1.0, noise: 4,
      },
      hydrology: {
        enabled: true,
        erosion: { iterations: 12, strength: 1.0, thermal: 2, talus: 14, deposition: 0.4, uplift: 0.8 },
        rivers: { enabled: true, density: 1.2, width: 1.1, depth: 1.2, liquid: false },
        lakes: { enabled: false, polar: 1 }, seaLevelBias: rng.range(-0.18, -0.10),
      },
      surface: {
        vegetation: 0, snow: 0.7, snowTemperature: rng.range(-8, -2), seaIce: rng.range(0.8, 1.0),
        rockiness: 0.3, variation: 1.2, reefs: 0, sediment: 0.1, volcanicColor: 0.05, lavaGlow: 0,
        craterContrast: 0, regolith: 0, metalness: 0, darkTerrain: 0, civilization: 0,
        palette: pal({
          snow: '#D8F6FF', snowDirty: '#7FE0F0', ice: '#7FE0F0', glacierIce: iceTone, iceBlue: '#2A8AB0',
          seaIce: '#6FE0F2', seabedDeep: '#04304A', seabedShallow: '#1E5A7A', lakeBed: '#04304A',
          beach: '#A8D8E4', rock: '#707A82', rockDark: '#44505A',
        }),
      },
      clouds: {
        coverage: rng.range(0.18, 0.26), density: 0.7, style: 'water', itcz: 0.6, subtropics: 1.2,
        cyclones: 0.7, hurricanes: 0, scale: 1.0, stratocumulus: 1.0, cumulus: 0.5, cirrus: 0.8,
        streaks: 1.3, turbulence: 0.8, orography: 1.2, banding: 0.15, storminess: 0.4,
        amount: 0.65, opacity: 0.92, altitude: 0.0055, thickness: 0.0085,
        color: hex('#E8FBFF'), highColor: hex('#CFF4FF'),
        drift: rng.range(0.0012, 0.0018), eddy: 0.8, shadow: 0.9,
      },
      atmosphere: {
        preset: 'cold', density: 0.95, haziness: rng.range(1.0, 1.2), tint: [0.78, 1.04, 1.16], height: 0.068,
        rayleigh: { tau: [0.024, 0.075, 0.15], H: 0.008 },
        airglow: { color: hex('#40FFE0'), strength: 0.4 },
      },
      night: { lights: 0, glow: 0, ambient: 0.8, pulse: 0, lightning: 0.35, lightningColor: hex('#C8DCFF'), scatter: 0.2 },
      aurora: {
        intensity: rng.range(0.85, 1.15), color: hex('#5CFFE8'), color2: hex('#4A80FF'), color3: hex('#B060FF'),
        latitude: rng.range(67, 76), tilt: rng.range(7, 14), width: rng.range(0.9, 1.2), speed: rng.range(0.9, 1.2),
      },
      display: { exposure: 1.2, adaptation: 1.0, rotationSpeed: rng.range(0.005, 0.008), axialTilt: rng.range(-0.38, 0.38) },
    });
    quietSky(spec, rng, '#FFB070', 0.32);
  });

  // ---------------------------------------------------------------------------------------------------- boreal
  // Very dark conifer green, muskeg, mirror lakes and grey cloud sheets; snow only poleward.
  WS.gen.preset('boreal', (spec, rng) => {
    const conifer = rng.pick(['#123D34', '#164438', '#0F342B']);
    WS.gen.deepMerge(spec, {
      terrain: {
        heightScale: rng.range(0.008, 0.011),
        normalStrength: rng.range(0.95, 1.1),
        warp: rng.range(0.9, 1.3),
        continents: {
          count: rng.int(6, 9), size: rng.range(0.9, 1.2), fragmentation: rng.range(0.5, 0.72),
          coast: rng.range(1.2, 1.6), shelf: rng.range(0.02, 0.03),
        },
        tectonics: {
          plates: rng.int(12, 19), mountains: 0.7, trenches: 0.6, rifts: 0.7, ridges: 0.8,
          oldOrogens: 0.9, plateaus: 0.5, transforms: 0.9,
        },
        relief: { hills: 0.8, highlands: 0.6, oceanDepth: 0.4, dichotomy: 0, polarBias: 0.03, roughness: 1.1 },
        mountains: { height: 0.7, erosion: 1.1, sharpness: 0.45 },
        volcanoes: { arcs: 0.3, hotspots: rng.int(3, 6), chains: 0.7, count: 0, size: 0.8, height: 0.7, shields: 0, activity: 0.03 },
        craters: { density: 0, basins: 0, mare: 0, rays: 0 },
        canyons: { strength: 0.1, rifts: 0.3, depth: 0.5, mesas: 0, terraces: 0.1, strata: 0.1 },
        dunes: { coverage: 0, scale: 1, height: 1, type: 'auto', global: 0 },
        saltFlats: { coverage: 0.08 },
        glaciers: { amount: rng.range(0.55, 0.85), fjords: rng.range(0.6, 0.9) },
        atolls: { density: 0 },
        islands: { density: rng.range(0.15, 0.3), archipelago: 0.1 },
      },
      ocean: {
        enabled: true, coverage: rng.range(0.01, 0.025), liquid: 'water', waves: 0.08, foam: 0.12,
        optics: {
          deep: hex('#0E2A4A'), absorb: [750, 150, 70], wind: 0.6, roughness: 0.12,
          waves: 0.12, foam: 0.12, foamColor: hex('#C8D4D2'), plankton: 0,
        },
      },
      climate: {
        equatorTemp: rng.range(14, 18), poleTemp: rng.range(-18, -12), lapseRate: 36, humidity: 0.92,
        windStrength: 1.2, itczWidth: 9, orographic: 0.9, noise: 5,
      },
      hydrology: {
        enabled: true,
        erosion: { iterations: 14, strength: 1.0, thermal: 3, talus: 14, deposition: 0.35, uplift: 1.0 },
        rivers: { enabled: true, density: rng.range(2.2, 2.6), width: 1.2, depth: 0.9, liquid: true },
        lakes: { enabled: true, polar: 0, minCells: 1 }, seaLevelBias: rng.range(-0.14, -0.08),
      },
      surface: {
        vegetation: rng.range(1.4, 1.5), snow: rng.range(0.02, 0.05), snowTemperature: rng.range(-34, -26),
        seaIce: 0, rockiness: rng.range(0.04, 0.08), variation: rng.range(0.8, 1.0), reefs: 0, sediment: 0.1,
        volcanicColor: 0.05, lavaGlow: 0, craterContrast: 0, regolith: 0, metalness: 0, darkTerrain: 0, civilization: 0,
        palette: pal({
          boreal: conifer, forest: '#1F5A4A', moss: '#0C2A22', forestDry: '#17362C',
          steppe: '#24483A', shrub: '#163A30', wetland: '#0A1E18', grass: '#18382E',
          tundra: '#1E3E34', grassDry: '#2A4636', savanna: '#20382E', scree: '#2A3832',
          soil: '#0E1814', soilDark: '#080E0B', lakeBed: '#0E2A4A', seabedDeep: '#0E2A4A',
          seabedShallow: '#2E5870', beach: '#5A7068', snow: '#E8EEF2', snowDirty: '#B8C4C4',
          rock: '#22302C', rockDark: '#161F1C',
          // no warm bare ground under the canopy: it turned the taiga into tundra brown
          rockLight: '#4A5852', rockRed: '#2C342E', sand: '#33423A', sandPale: '#5C6A60', sandRed: '#2E3830',
          clay: '#2A3830', gravel: '#39463E', laterite: '#24322A', mud: '#16201A', dust: '#4A564E',
          sediment: '#33453C', riverDry: '#34433A', riverBed: '#122A30', ash: '#3C4642', limestone: '#6E7A72',
        }),
      },
      clouds: {
        coverage: rng.range(0.4, 0.45), density: 0.9, style: 'water', itcz: 0.8, subtropics: 1.1,
        cyclones: 1.4, hurricanes: 0, scale: 1.0, stratocumulus: 1.8, cumulus: 0.8, cirrus: 0.4,
        streaks: 1.0, turbulence: 1.0, orography: 0.8, banding: 0.2, storminess: 0.6,
        amount: 1.0, opacity: 1.0, altitude: 0.0052, thickness: 0.009,
        color: hex('#D2DCD8'), highColor: hex('#C0CCC8'),
        drift: rng.range(0.0011, 0.0017), eddy: 1.0, shadow: 0.9,
      },
      atmosphere: {
        preset: 'cold', density: 1.05, haziness: 0.85, tint: [0.76, 0.92, 1.2], height: 0.072,
        airglow: { color: hex('#5CFF8A'), strength: 0.35 },
      },
      night: { lights: 0, glow: 0, ambient: 0.8, pulse: 0, lightning: 0.4, lightningColor: hex('#C8DCFF'), scatter: 0.2 },
      aurora: {
        intensity: rng.range(0.85, 1.15), color: hex('#5CFF8A'), color2: hex('#C03060'), color3: hex('#8A6CFF'),
        latitude: rng.range(68, 77), tilt: rng.range(7, 14), width: rng.range(0.9, 1.2), speed: rng.range(0.9, 1.1),
      },
      display: { exposure: 1.08, adaptation: 1.0, rotationSpeed: rng.range(0.005, 0.008), axialTilt: rng.range(-0.35, 0.35) },
    });
    quietSky(spec, rng, '#FFA0B0', 0.3);
  });

  // ---------------------------------------------------------------------------------------------------- snow
  // Warm cream snow, dark pine speckle, frozen rivers and banded snow clouds under a low warm sun.
  WS.gen.preset('snow', (spec, rng) => {
    const cream = rng.pick(['#FBF4EA', '#FAF3E6', '#FCF6EE']);
    WS.gen.deepMerge(spec, {
      terrain: {
        heightScale: rng.range(0.009, 0.012),
        normalStrength: rng.range(0.95, 1.15),
        warp: rng.range(0.9, 1.3),
        continents: {
          count: rng.int(5, 8), size: rng.range(0.9, 1.2), fragmentation: rng.range(0.55, 0.75),
          coast: rng.range(1.2, 1.6), shelf: rng.range(0.016, 0.032),
        },
        tectonics: {
          plates: rng.int(12, 19), mountains: 0.8, trenches: 0.6, rifts: 0.6, ridges: 0.7,
          oldOrogens: 0.8, plateaus: 0.5, transforms: 0.8,
        },
        relief: { hills: 1.2, highlands: 0.9, oceanDepth: 0.4, dichotomy: 0, polarBias: 0.02, roughness: 1.1 },
        mountains: { height: 0.8, erosion: 1.0, sharpness: 0.5 },
        volcanoes: { arcs: 0.3, hotspots: rng.int(2, 4), chains: 0.6, count: 0, size: 0.7, height: 0.7, shields: 0, activity: 0.03 },
        craters: { density: 0, basins: 0, mare: 0, rays: 0 },
        canyons: { strength: 0.1, rifts: 0.3, depth: 0.5, mesas: 0, terraces: 0.1, strata: 0.1 },
        dunes: { coverage: 0, scale: 1, height: 1, type: 'auto', global: 0 },
        saltFlats: { coverage: 0.04 },
        glaciers: { amount: rng.range(1.05, 1.35), fjords: rng.range(0.8, 1.1) },
        atolls: { density: 0 },
        islands: { density: rng.range(0.15, 0.3), archipelago: 0.1 },
      },
      ocean: {
        enabled: true, coverage: rng.range(0.08, 0.13), liquid: 'water', waves: 0.05, foam: 0,
        optics: {
          deep: hex('#7FA8C0'), absorb: [520, 230, 160], wind: 2, roughness: 0.2,
          waves: 0.05, foam: 0, foamColor: hex('#E8E0D6'), plankton: 0,
        },
      },
      climate: {
        equatorTemp: rng.range(-2, 2), poleTemp: rng.range(-34, -28), lapseRate: 36, humidity: 0.55,
        windStrength: 1.1, itczWidth: 9, orographic: 0.8, noise: 5,
      },
      hydrology: {
        enabled: true,
        erosion: { iterations: 14, strength: 0.9, thermal: 3, talus: 14, deposition: 0.35, uplift: 1.0 },
        rivers: { enabled: true, density: 1.0, width: 1.0, depth: 0.8, liquid: false },
        lakes: { enabled: false, polar: 1 }, seaLevelBias: 0,
      },
      surface: {
        vegetation: rng.range(0.85, 1.05), snow: rng.range(0.70, 0.82), snowTemperature: rng.range(-1, 4),
        seaIce: rng.range(0.9, 1.1), rockiness: 0.35, variation: 1.1, reefs: 0, sediment: 0.1,
        volcanicColor: 0, lavaGlow: 0, craterContrast: 0, regolith: 0, metalness: 0, darkTerrain: 0, civilization: 0,
        palette: pal({
          snow: cream, snowDirty: '#D6DDDE', ice: '#C9D8E2', glacierIce: '#A8C0CC', seaIce: '#A8C8D8',
          forest: '#2E4A3A', boreal: '#1F352A', shrub: '#33453A', grassDry: '#6E786E',
          steppe: '#B8C0BE', tundra: '#A8B2B0', sand: '#AEB6B2', dust: '#A8B0AC',
          laterite: '#6A5A50', clay: '#B0B8B4', mud: '#505854',
          lakeBed: '#7FA8C0', seabedDeep: '#7FA8C0', seabedShallow: '#9AB8C8', beach: '#D4D2CA',
          rock: '#6A6E68', rockDark: '#4A504A', soil: '#4C5050',
        }),
      },
      clouds: {
        coverage: rng.range(0.36, 0.43), density: 0.95, style: 'water', itcz: 0.3, subtropics: 1.2,
        cyclones: 0.35, hurricanes: 0, scale: 1.1, stratocumulus: 1.6, cumulus: 0.5, cirrus: 0.5,
        streaks: 2.0, turbulence: 0.4, orography: 0.5, banding: rng.range(0.85, 0.95), storminess: 0.2,
        amount: 0.9, opacity: 1.0, altitude: 0.0058, thickness: 0.009,
        color: hex('#FBF2E8'), highColor: hex('#E8D0C0'),
        drift: rng.range(0.0011, 0.0017), eddy: 0.9, shadow: 0.9,
      },
      atmosphere: {
        preset: 'cold', density: 0.92, haziness: rng.range(1.25, 1.4), tint: [1.1, 1.02, 0.94], height: 0.08,
        rayleigh: { tau: [0.055, 0.05, 0.047], H: 0.008 },
        aerosol: { tau: 0.06, albedo: hex('#F0DCC8'), H: 0.0042, g: 0.72 },
        detached: { tau: [0.005, 0.0035, 0.002], albedo: hex('#F2E2D0'), g: 0.6, alt: 0.032, width: 0.004 },
        airglow: { color: hex('#FFBE90'), strength: 0.25 },
      },
      night: { lights: 0, glow: 0, ambient: 0.75, pulse: 0, lightning: 0.35, lightningColor: hex('#FFE0C8'), scatter: 0.15 },
      aurora: {
        intensity: rng.range(0.55, 0.8), color: hex('#7CFFB0'), color2: hex('#E07090'), color3: hex('#8A6CFF'),
        latitude: rng.range(67, 75), tilt: rng.range(8, 15), width: rng.range(0.8, 1.1), speed: rng.range(0.8, 1.1),
      },
      star: { temperature: rng.int(3800, 4400), elevation: rng.range(7, 12) },
      display: { exposure: 1.22, adaptation: 1.0, rotationSpeed: rng.range(0.005, 0.008), axialTilt: rng.range(-0.35, 0.35) },
      colorway: { provinces: 0.4 },
    });
    if (!(spec.terrain.features || []).some((f) => (typeof f === 'string' ? f : f.name) === 'cold-pine-speckle')) {
      (spec.terrain.features || (spec.terrain.features = [])).push({
        name: 'cold-pine-speckle', density: 1.6, scale: 30,
      });
    }
    quietSky(spec, rng, '#9A9CFF', 0.3);
  });

  // ---------------------------------------------------------------------------------------------------- ice
  // Pale blue cryogenic crust with sapphire crevasse networks; no ocean, no vegetation, almost no cloud.
  WS.gen.preset('ice', (spec, rng) => {
    const crust = rng.pick(['#DCEBFA', '#E0EEFC', '#D8E8F8']);
    WS.gen.deepMerge(spec, {
      terrain: {
        heightScale: rng.range(0.007, 0.01),
        normalStrength: rng.range(0.8, 1.0),
        warp: rng.range(0.8, 1.2),
        continents: { enabled: false },
        tectonics: { enabled: false },
        relief: { hills: 0.35, highlands: 0.3, oceanDepth: 0.15, dichotomy: 0.1, polarBias: 0, roughness: 0.6 },
        mountains: { height: 0.3, erosion: 0.4, sharpness: 0.5 },
        volcanoes: { arcs: 0, hotspots: 0, chains: 0, count: 0, size: 0.5, height: 0, shields: 0, activity: 0 },
        craters: {
          density: rng.range(0.25, 0.38), maxRadius: rng.range(0.04, 0.06), basins: rng.int(2, 4),
          mare: 0, rays: rng.range(0.25, 0.45), degradation: 0.5, depth: rng.range(0.5, 0.65),
        },
        canyons: { strength: 0, rifts: 0, depth: 0.4, mesas: 0, terraces: 0, strata: 0 },
        dunes: { coverage: 0, scale: 1, height: 1, type: 'auto', global: 0 },
        saltFlats: { coverage: 0 },
        iceShell: {
          enabled: true, lineae: rng.int(90, 130), ridgeHeight: rng.range(0.6, 0.9),
          chaos: rng.range(0.14, 0.22), fractures: rng.range(0.8, 1.0), cycloids: rng.range(0.15, 0.3),
        },
        glaciers: { amount: 0, fjords: 0 },
        atolls: { density: 0 },
        islands: { density: 0, archipelago: 0 },
      },
      ocean: { enabled: false, coverage: 0, liquid: 'water' },
      climate: {
        equatorTemp: rng.range(-125, -95), poleTemp: rng.range(-190, -160), lapseRate: 30, humidity: 0.02,
        windStrength: 0.4, itczWidth: 6, orographic: 0.2, noise: 3,
      },
      hydrology: { enabled: false },
      surface: {
        vegetation: 0, snow: rng.range(0.1, 0.2), snowTemperature: 0, seaIce: 0, rockiness: 0.2,
        variation: 0.9, reefs: 0, sediment: 0, volcanicColor: 0, lavaGlow: 0, craterContrast: rng.range(0.55, 0.75),
        regolith: 0, metalness: 0, darkTerrain: 0, civilization: 0,
        palette: pal({
          iceShell: crust, lineae: '#2A4CA8', chaos: '#7AA6E8', ice: crust, iceBlue: '#7AA6E8',
          snow: '#EAF4FF', snowDirty: '#C0D4E8', glacierIce: '#9EC4EC',
          rock: '#9DB4CC', rockDark: '#6E88A4', highland: '#B8CADC', mare: '#5878A0', ejecta: '#E8F2FF',
        }),
      },
      clouds: {
        coverage: 0, density: 0, style: 'water', itcz: 0, subtropics: 0, cyclones: 0, hurricanes: 0,
        scale: 1, stratocumulus: 0, cumulus: 0, cirrus: 0, streaks: 0, turbulence: 0, orography: 0,
        banding: 0, storminess: 0, amount: 0, opacity: 0, altitude: 0.0052, thickness: 0.008,
        color: hex('#EAF4FF'), highColor: hex('#DCEBFA'), drift: 0, eddy: 0, shadow: 0,
      },
      atmosphere: {
        preset: 'thin', density: 0.45, haziness: 0.4, tint: [0.9, 0.96, 1.08], height: 0.04,
        airglow: { color: hex('#6FA8FF'), strength: 0.1 },
      },
      night: { lights: 0, glow: 0, ambient: 0.6, pulse: 0, lightning: 0, lightningColor: hex('#C8DCFF'), scatter: 0 },
      aurora: {
        intensity: rng.range(0.12, 0.28), color: hex('#6FA8FF'), color2: hex('#8A6CFF'), color3: hex('#B060FF'),
        latitude: rng.range(68, 76), tilt: rng.range(8, 15), width: rng.range(0.8, 1.1), speed: 0.9,
      },
      rings: { enabled: false },
      display: { exposure: 1.15, adaptation: 1.0, rotationSpeed: rng.range(0.004, 0.007), axialTilt: rng.range(-0.3, 0.3) },
      colorway: { provinces: 0.4 },
    });
    if (!(spec.terrain.features || []).some((f) => (typeof f === 'string' ? f : f.name) === 'cold-sapphire-crevasses')) {
      (spec.terrain.features || (spec.terrain.features = [])).push({
        name: 'cold-sapphire-crevasses', strength: 1.0,
      });
    }
    quietSky(spec, rng, '#FFC890', 0.32);
  });

  // ---------------------------------------------------------------------------------------------------- frozen
  // Cream nitrogen plains, dark red tholin provinces, convection cells and craters under a thin blue haze.
  WS.gen.preset('frozen', (spec, rng) => {
    const n2 = rng.pick(['#F6E6D0', '#F2E0C4', '#F8E8D4']);
    const ringInner = rng.range(1.38, 1.55);
    WS.gen.deepMerge(spec, {
      terrain: {
        heightScale: rng.range(0.008, 0.011),
        normalStrength: rng.range(0.7, 0.9),
        warp: rng.range(0.8, 1.2),
        continents: { enabled: false },
        tectonics: { enabled: false },
        relief: { hills: 0.3, highlands: 0.35, oceanDepth: 0.15, dichotomy: rng.range(0.12, 0.28), polarBias: 0, roughness: 0.5 },
        mountains: { height: 0.3, erosion: 0.2, sharpness: 0.4 },
        volcanoes: { arcs: 0, hotspots: 0, chains: 0, count: 0, size: 0.5, height: 0, shields: 0, activity: 0 },
        craters: {
          density: rng.range(0.38, 0.52), maxRadius: rng.range(0.05, 0.075), basins: rng.int(1, 3),
          mare: 0, rays: rng.range(0.08, 0.2), degradation: 0.55, depth: rng.range(0.6, 0.8),
        },
        canyons: { strength: 0.05, rifts: rng.range(1.6, 2.4), depth: rng.range(0.8, 1.2), mesas: 0, terraces: 0, strata: 0.2 },
        dunes: { coverage: 0, scale: 1, height: 1, type: 'auto', global: 0 },
        saltFlats: { coverage: 0 },
        convection: { enabled: true, coverage: rng.range(0.2, 0.3), scale: rng.range(0.9, 1.3) },
        glaciers: { amount: 0, fjords: 0 },
        atolls: { density: 0 },
        islands: { density: 0, archipelago: 0 },
      },
      ocean: { enabled: false, coverage: 0, liquid: 'water' },
      climate: {
        equatorTemp: rng.range(-210, -190), poleTemp: rng.range(-245, -225), lapseRate: 25, humidity: 0.02,
        windStrength: 0.5, itczWidth: 6, orographic: 0.2, noise: 3,
      },
      hydrology: { enabled: false },
      surface: {
        vegetation: 0, snow: 0, snowTemperature: 0, seaIce: 0, rockiness: 0.35, variation: 0.9,
        reefs: 0, sediment: 0, volcanicColor: 0, lavaGlow: 0, craterContrast: rng.range(0.45, 0.6),
        regolith: 0, metalness: 0, darkTerrain: rng.range(0.10, 0.18), civilization: 0,
        palette: pal({
          n2Ice: n2, tholin: '#8A3418', ice: '#F6E6D0', iceBlue: '#B89A80', hydrocarbon: '#47311E',
          snow: n2, snowDirty: '#D8C8B4', soil: '#4A1A0C', soilDark: '#32130A',
          rock: '#7A5238', rockDark: '#4A2218', basalt: '#32130A', scree: '#6E4A34',
          regolith: '#F6E6D0', highland: '#F6E6D0', mare: '#4A2218', ejecta: '#F8EDDC',
        }),
      },
      clouds: {
        coverage: rng.range(0.16, 0.24), density: 0.55, style: 'methane', itcz: 0.25, subtropics: 0.4,
        cyclones: 0.2, hurricanes: 0, scale: 1.0, stratocumulus: 0.3, cumulus: 0.15, cirrus: 0.85,
        streaks: 1.2, turbulence: 0.35, orography: 0.2, banding: 0.35, storminess: 0.2,
        amount: 0.6, opacity: 0.55, altitude: 0.006, thickness: 0.0075,
        color: hex('#E8DCC8'), highColor: hex('#B8CCE0'),
        drift: rng.range(0.0008, 0.0012), eddy: 0.5, shadow: 0.4,
      },
      atmosphere: {
        preset: 'frozen', density: 0.65, haziness: rng.range(1.1, 1.3), tint: [0.88, 0.96, 1.14], height: 0.065,
        rayleigh: { tau: [0.005, 0.011, 0.028], H: 0.0075 },
      },
      night: { lights: 0, glow: 0, ambient: 0.5, pulse: 0, lightning: 0.15, lightningColor: hex('#C8DCFF'), scatter: 0 },
      aurora: {
        intensity: rng.range(0.1, 0.24), color: hex('#7FB6FF'), color2: hex('#8A6CFF'), color3: hex('#B060FF'),
        latitude: rng.range(68, 76), tilt: rng.range(8, 15), width: rng.range(0.8, 1.1), speed: 0.8,
      },
      rings: {
        enabled: true, style: 'pale', inner: ringInner,
        outer: ringInner + rng.range(0.5, 0.75), color: hex('#A8CCF0'), color2: hex('#6A93C0'),
        opacity: rng.range(0.3, 0.5), brightness: 1.05, dust: 0.15, seed: rng.int(1, 999999),
      },
      display: { exposure: 1.0, adaptation: 1.2, rotationSpeed: rng.range(0.003, 0.006), axialTilt: rng.range(-0.42, 0.42) },
    });
    quietSky(spec, rng, '#6A8CFF', 0.32);
  });

  // ---------------------------------------------------------------------------------------------------- subsurface-ocean
  // Ivory ice shell slashed by rust-red lineae; no surface liquid, only a faint plume-like haze.
  WS.gen.preset('subsurface-ocean', (spec, rng) => {
    const shell = rng.pick(['#E8DCC4', '#EADFC8', '#E6D8BE']);
    WS.gen.deepMerge(spec, {
      terrain: {
        heightScale: rng.range(0.007, 0.01),
        normalStrength: rng.range(0.8, 1.0),
        warp: rng.range(0.8, 1.2),
        continents: { enabled: false },
        tectonics: { enabled: false },
        relief: { hills: 0.2, highlands: 0.15, oceanDepth: 0.15, dichotomy: 0.05, polarBias: 0, roughness: 0.4 },
        mountains: { height: 0.2, erosion: 0.2, sharpness: 0.4 },
        volcanoes: { arcs: 0, hotspots: 0, chains: 0, count: 0, size: 0.4, height: 0, shields: 0, activity: 0 },
        craters: {
          density: rng.range(0.08, 0.16), maxRadius: rng.range(0.03, 0.05), basins: 1,
          mare: 0, rays: rng.range(0.25, 0.4), degradation: 0.5, depth: rng.range(0.4, 0.55),
        },
        canyons: { strength: 0, rifts: 0, depth: 0.4, mesas: 0, terraces: 0, strata: 0 },
        dunes: { coverage: 0, scale: 1, height: 1, type: 'auto', global: 0 },
        saltFlats: { coverage: 0 },
        iceShell: {
          enabled: true, lineae: rng.int(285, 300), ridgeHeight: rng.range(1.6, 1.9),
          chaos: rng.range(0.22, 0.32), fractures: rng.range(1.9, 2.0), cycloids: rng.range(0.55, 0.7),
        },
        glaciers: { amount: 0, fjords: 0 },
        atolls: { density: 0 },
        islands: { density: 0, archipelago: 0 },
      },
      ocean: { enabled: false, coverage: 0, liquid: 'water' },
      climate: {
        equatorTemp: rng.range(-160, -145), poleTemp: rng.range(-195, -180), lapseRate: 25, humidity: 0.01,
        windStrength: 0.3, itczWidth: 5, orographic: 0.1, noise: 2,
      },
      hydrology: { enabled: false },
      surface: {
        vegetation: 0, snow: rng.range(0.03, 0.08), snowTemperature: 0, seaIce: 0, rockiness: 0.2,
        variation: 0.9, reefs: 0, sediment: 0, volcanicColor: 0, lavaGlow: 0, craterContrast: rng.range(0.3, 0.5),
        regolith: 0, metalness: 0, darkTerrain: 0, civilization: 0,
        palette: pal({
          iceShell: shell, lineae: '#9A3C1E', chaos: '#B8CBD8', ice: shell, iceBlue: '#B8CBD8',
          snow: '#F1E6D6', snowDirty: '#C9B8A2', glacierIce: '#B8CAD2',
          rock: '#D0D8DE', rockDark: '#9AAAB6', highland: '#E8DCC4', ejecta: '#F4EADC',
        }),
      },
      clouds: {
        coverage: rng.range(0.16, 0.22), density: 0.6, style: 'dust', itcz: 0.15, subtropics: 0.3,
        cyclones: 0.1, hurricanes: 0, scale: 0.8, stratocumulus: 0.35, cumulus: 0.25, cirrus: 0.5,
        streaks: 0.6, turbulence: 0.35, orography: 0.2, banding: 0.1, storminess: 0.15,
        amount: 0.75, opacity: 0.6, altitude: 0.006, thickness: 0.0065,
        color: hex('#F2EAD8'), highColor: hex('#C9DCE8'),
        drift: rng.range(0.0006, 0.001), eddy: 0.4, shadow: 0.3,
      },
      atmosphere: {
        preset: 'thin', density: 0.3, haziness: 0.5, tint: [0.9, 0.96, 1.04], height: 0.035,
        airglow: { color: hex('#7FD0FF'), strength: 0.06 },
      },
      night: { lights: 0, glow: 0, ambient: 0.55, pulse: 0, lightning: 0, lightningColor: hex('#C8DCFF'), scatter: 0 },
      aurora: {
        intensity: rng.range(0.08, 0.2), color: hex('#7FD0FF'), color2: hex('#8A6CFF'), color3: hex('#B060FF'),
        latitude: rng.range(68, 76), tilt: rng.range(8, 15), width: rng.range(0.8, 1.1), speed: 0.8,
      },
      rings: { enabled: false },
      display: { exposure: 1.0, adaptation: 1.1, rotationSpeed: rng.range(0.004, 0.007), axialTilt: rng.range(-0.3, 0.3) },
      colorway: { provinces: 0.4 },
    });
    if (!(spec.terrain.features || []).some((f) => (typeof f === 'string' ? f : f.name) === 'cold-cryo-vents')) {
      (spec.terrain.features || (spec.terrain.features = [])).push({
        name: 'cold-cryo-vents', radius: 0.055, sites: 0.88,
      });
    }
    quietSky(spec, rng, '#7FE0D0', 0.28);
  });
})();
