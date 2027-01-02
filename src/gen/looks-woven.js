// Woven: what every Earth-like type now opens as; 'classic' in the Look list brings back the earlier one exactly.
// Land and sea are broken up more finely, colour zones are drawn through bent noise, relief is a little stronger and its
// slopes catch much more light, cloud breaks into clumps and the air is thinner.  Unlike other looks it starts from the
// world's own values and moves each only the intended way, so a type keeps its character: a shelf is never narrowed and sea
// is never added (tundra is the exception: it needs water and snow to read as cold).
(function () {
  'use strict';
  const WS = window.WS;

  const TYPES = [
    'terran', 'continental', 'ocean', 'tropical', 'jungle', 'forest', 'mediterranean', 'savannah', 'prairie', 'tundra', 'boreal',
    'monsoon', 'steppes', 'highland', 'alpine', 'swamp', 'archipelago', 'atoll', 'gaia-world', 'super-earth', 'desert', 'arid',
  ];
  const SCATTERED = new Set(['ocean', 'archipelago', 'atoll']);   // their own scatter of land is the point: the layout stays
  const LESS_SEA = new Set(['terran', 'continental', 'forest', 'tropical', 'jungle', 'mediterranean']);
  const DRY = new Set(['desert', 'arid']);                        // keep their own cloud cover
  const GENTLE = new Set(['savannah', 'prairie', 'steppes', 'arid']);   // steeper than 2, plains blotch black and arid loses its wash lines

  const atLeast = (own, to) => Math.max(own ?? to, to);
  const atMost = (own, to) => Math.min(own ?? to, to);
  // halfway from the type's own value towards `to`; a value already past it is left exactly as it is
  const halfway = (own = 1, to) => (own >= to ? own : +(own + 0.5 * (to - own)).toFixed(3));

  /** tundra as authored has next to no snow or water and pink-brown ground, so it gets a cold set of its own */
  const cold = () => {
    const hex = WS.core.color.hex;
    return {
      climate: { equatorTemp: 5, poleTemp: -34 },
      clouds: { coverage: 0.46 },
      ocean: { coverage: 0.22 },
      surface: {
        snow: 1, snowTemperature: 1, vegetation: 1,
        palette: {
          tundra: hex('#7a7a68'), moss: hex('#6f7a55'), grass: hex('#848a62'), grassDry: hex('#928d70'), steppe: hex('#86876a'), shrub: hex('#737a55'),
          boreal: hex('#3c5044'), soil: hex('#6a645a'), soilDark: hex('#474440'), mud: hex('#4c4c46'), wetland: hex('#48544e'), rock: hex('#76787a'),
        },
      },
    };
  };

  /** the look for one type, worked out from `s`: the world as its preset built it, before any look or change */
  function woven(type, s) {
    const t = s.terrain, c = t.continents || {}, rough = t.relief?.roughness ?? 1;
    const out = {
      surface: { flow: 1 },
      shading: { relief: halfway(s.shading?.relief, 1.8) },
      terrain: {
        normalStrength: atLeast(t.normalStrength, GENTLE.has(type) ? 2 : 3),   // lit slopes only: ridges and valleys read from close up
        relief: { roughness: Math.min(halfway(rough, 2.4), Math.max(rough, 2)), hills: halfway(t.relief?.hills, 2) },   // the roughness control stops at 2
        mountains: { erosion: halfway(t.mountains?.erosion, 1.6) },
      },
      clouds: { density: 0.96, cirrus: atMost(s.clouds.cirrus, 0.3), streaks: atMost(s.clouds.streaks, 0.4), veil: 0.35 },
      atmosphere: { strata: { strength: 0 } },   // one rim: no second ring above the edge
    };
    if (!DRY.has(type)) out.clouds.coverage = atLeast(s.clouds.coverage, 0.6);
    if (!SCATTERED.has(type)) {
      Object.assign(out.terrain, {
        warp: atLeast(t.warp, 2),
        continents: { count: atLeast(c.count, 13), fragmentation: atLeast(c.fragmentation, 0.85), coast: atLeast(c.coast, 1.7), shelf: atLeast(c.shelf, 0.032) },
        islands: { density: atLeast(t.islands?.density, 0.55) },
      });
      if (LESS_SEA.has(type)) out.ocean = { coverage: atMost(s.ocean.coverage, 0.57) };
    }
    return type === 'tundra' ? WS.gen.deepMerge(out, cold()) : out;
  }

  /** for other looks that keep Woven's terrain, light and air and add colours of their own */
  WS.gen.wovenFor = woven;

  for (const type of TYPES) WS.gen.look(type, { id: 'woven', name: 'Woven', isDefault: true, make: (rng, spec) => woven(type, spec) });

  // The air's haze and upper veil are filled in after a look is laid on, so their ceilings are applied here, once the
  // world's own values exist.  A value of your own stands.
  WS.gen.lookHook((spec, look, own) => {
    if (spec.look !== 'woven' || !spec.atmosphere) return;
    const air = spec.atmosphere, yours = (path) => !!own && WS.gen.getPath(own, path) !== undefined;
    if (!yours('atmosphere.aerial')) air.aerial = atMost(air.aerial, 0.18);
    if (air.limb && !yours('atmosphere.limb.veil')) air.limb.veil = atMost(air.limb.veil, 0.05);
  });
})();
