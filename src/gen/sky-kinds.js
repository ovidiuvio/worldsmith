// What a world's sky is: which pipeline draws it, and what it should show (the "intent" the cosmos modules turn into a picture).
// Pure maths: no DOM, no WebGL, no Math.random (test/*.test.mjs run it in Node).  See docs/SKY.md.
//
//   WS.gen.sky.mode(spec)       'classic' (the sky of before: baked band and clouds, five layers of stars) or 'cosmos' (the new sky, built
//                               from the modules src/render/sky-{galaxy,nebula,stars,lens}.js)
//   WS.gen.sky.describe(spec)   {kind, layers, intent: {galaxy, nebula, stars, lens}}: what the modules are asked for.  Deterministic in the spec.
//   WS.gen.sky.choose(spec)     the id of the vista a world gets when it has no choice of its own (a weighted draw from the sky seed, leaning on the world's type)
//   WS.gen.sky.KINDS            the vistas: a recipe of intents each
//
// spec.sky.kind    'auto' (the default: the classic sky) | 'classic' | 'cosmos' (the cosmos sky, the world's own vista) | the id of a vista (see KINDS)
// spec.sky.seed    the seed of the sky: it decides the vista, its composition (which side of the world its hero stands on) and every module's own draws
// spec.sky.layers  development filter: a comma list of 'galaxy,nebula,stars,lens'; null or absent = all of them
// spec.sky.cosmos  art direction: an object laid over the intent of the vista, module by module ({galaxy: {...}, nebula: {...}}); the Tune panel's sliders write here
(function () {
  'use strict';
  const WS = window.WS;
  WS.gen = WS.gen || {};

  const LAYERS = ['galaxy', 'nebula', 'stars', 'lens'];
  /** the pipeline a world with no choice of its own gets: the classic sky, which builds quickly on every device (the cosmos
   *  sky's shaders are far larger and slow compilers, such as Direct3D's on Windows, can take minutes over them) */
  const DEFAULT_MODE = 'classic';
  const DEFAULT_KIND = 'milky-way';

  // ------------------------------------------------------------------------------------------------------------------------------
  // The vistas.  Every vista is a recipe: `intent[module]` is what that module is asked for (their keys are documented at the top of
  // src/render/sky-<module>.js; every key is optional).  A value that is a function is drawn when the sky is described: f(rng, side) where
  // `rng` is the vista's own deterministic stream and `side` is +1 or -1 (the side of the world's picture the hero stands on: the other
  // objects keep to the other side, so that the world has one thing to look at beside it and not three).
  //   weight  how often the world's own choice lands on it, before the bias of the world's type
  //   label, blurb  for the Tune panel
  const KINDS = [
    {
      id: 'milky-way', label: 'Milky Way', weight: 28, blurb: 'Our own galaxy seen from inside: a band of stars with a dark rift of dust and pink glowing regions.',
      intent: {
        galaxy: {},
        nebula: { hero: 'none', extra: 1, globules: 0 },
      },
    },
    {
      id: 'core', label: 'Galactic core', weight: 8, blurb: 'Looking towards the heart of the galaxy: a warm, rich bulge shining through the dust.',
      intent: {
        galaxy: { centre: (r, s) => [0.4 * s, r.range(0.04, 0.14)], tilt: (r, s) => -s * r.range(14, 24), brightness: 0.8, dust: 1.0 },
        nebula: { hero: 'none', extra: 1, globules: 0 },
        stars: { density: 1.15 },
      },
    },
    {
      id: 'rift', label: 'Great rift', weight: 6, blurb: 'The dark lane of dust dominates: black clouds against the glow of the band.',
      intent: {
        galaxy: { dust: 1.6, clumpy: 1.25, brightness: 1.2, offset: (r, s) => -s * r.range(0.08, 0.16), centre: (r, s) => s * r.range(0.5, 0.8) },
        nebula: { hero: 'none', extra: 1, globules: 0 },
      },
    },
    {
      id: 'nursery', label: 'Stellar nursery', weight: 11, blurb: 'A glowing cloud of gas where stars are being born, with dark pillars or lanes of dust, beside the world.',
      intent: {
        galaxy: { brightness: 0.55, dust: 1.1, centre: (r, s) => [-0.5 * s, r.range(0.0, 0.14)] },
        nebula: { hero: 'pillars', heroSize: (r) => r.range(0.17, 0.2), heroAt: (r, s) => [0.44 * s, r.range(-0.02, 0.1)], heroPalette: (r) => r.pick(['sho', 'hoo', 'natural']), extra: 1, globules: 0 },
      },
    },
    {
      id: 'bubble', label: 'Blown bubble', weight: 7, blurb: 'A shell of gas blown by a hot star, rimmed with red filaments.',
      intent: {
        galaxy: { brightness: 0.7, centre: (r, s) => [-0.5 * s, r.range(0.0, 0.14)] },
        nebula: { hero: 'bubble', heroSize: (r) => r.range(0.14, 0.18), heroAt: (r, s) => [0.4 * s, r.range(-0.02, 0.1)], heroPalette: (r) => r.pick(['hoo', 'natural', 'emerald', 'violet']), extra: 1, globules: 0 },
      },
    },
    {
      id: 'planetary', label: 'Planetary nebula', weight: 5, blurb: 'The glowing ring of gas a dying star has cast off.',
      intent: {
        galaxy: { brightness: 0.8, centre: (r, s) => [-0.5 * s, r.range(0.0, 0.14)] },
        nebula: { hero: 'planetary', heroSize: (r) => r.range(0.065, 0.08), heroAt: (r, s) => [0.4 * s, r.range(0.0, 0.12)], extra: 1, globules: 0 },
      },
    },
    {
      id: 'remnant', label: 'Supernova remnant', weight: 5, blurb: 'The torn shell of a star that exploded, a web of glowing filaments.',
      intent: {
        galaxy: { brightness: 0.7, centre: (r, s) => [-0.5 * s, r.range(0.0, 0.14)] },
        nebula: { hero: 'remnant', heroSize: (r) => r.range(0.17, 0.2), heroAt: (r, s) => [0.42 * s, r.range(-0.02, 0.1)], heroPalette: (r) => r.pick(['hoo', 'sho']), extra: 1, globules: 0 },
      },
    },
    {
      id: 'reflection', label: 'Reflection nebula', weight: 6, blurb: 'Blue dust lit by bright stars, in fibres and veils.',
      intent: {
        galaxy: { brightness: 0.8, centre: (r, s) => [-0.5 * s, r.range(0.0, 0.14)] },
        nebula: { hero: 'reflection', heroSize: (r) => r.range(0.17, 0.2), heroAt: (r, s) => [0.4 * s, r.range(-0.02, 0.1)], extra: 1, globules: 0 },
        stars: { heroes: 2 },
      },
    },
    {
      id: 'spiral-vista', label: 'Neighbour galaxy', weight: 8, blurb: 'Far from home: another galaxy hangs in the dark, a spiral with its dust lanes.',
      intent: {
        galaxy: { view: 'outside', size: (r) => r.range(12, 17), brightness: 1.15, incl: (r) => r.range(22, 72), at: (r, s) => [0.42 * s, r.range(0.0, 0.12)], distant: 6 },
        nebula: { hero: 'none', extra: 0, globules: 0, wisps: 0.4 },
        stars: { density: 0.55, band: 0.3 },
      },
    },
    {
      id: 'globular', label: 'Globular cluster', weight: 5, blurb: 'A dense swarm of old stars beside the world.',
      intent: {
        galaxy: { brightness: 0.6, centre: (r, s) => [-0.6 * s, r.range(0.0, 0.14)] },
        nebula: { hero: 'none', extra: 1, globules: 0 },
        stars: { hero: 'globular' },
      },
    },
    {
      id: 'void', label: 'The void', weight: 3, blurb: 'Almost nothing: a handful of distant galaxies, and the dark.',
      intent: {
        galaxy: { view: 'none', distant: 20, brightness: 1.3 },
        nebula: { hero: 'none', extra: 0, globules: 0, wisps: 0.35 },
        stars: { density: 0.45, band: 0, dust: 0.5, clusters: 1 },
      },
    },
    {
      id: 'singularity', label: 'Black hole', weight: 3, blurb: 'A black hole with a glowing disc, bending the stars round it.',
      // the band passes on the far side of the world: a hole in front of it winds it into rings that look like a drawing
      intent: {
        galaxy: { brightness: 0.75, tilt: (r, s) => s * r.range(18, 30), offset: (r) => r.range(0.32, 0.45), centre: (r, s) => -s * r.range(0.6, 1.0) },
        nebula: { hero: 'none', extra: 0, globules: 0 },
        lens: { kind: 'blackhole', at: (r, s) => [0.4 * s, r.range(0.06, 0.18)] },
      },
    },
    {
      id: 'einstein', label: 'Gravitational lens', weight: 2, blurb: 'A distant galaxy bends the light behind it into a ring.',
      intent: {
        galaxy: { brightness: 0.8 },
        nebula: { hero: 'none', extra: 0, globules: 0 },
        lens: { kind: 'einstein', at: (r, s) => [0.42 * s, r.range(0.04, 0.14)] },
      },
    },
    // The great clouds: raymarched volumes all round the world (src/gen/sky-clouds.js, src/render/sky-cloud.js).  Weight 0: they
    // take far longer to bake, so they are only ever chosen by name, and no world's own draw changes because they exist.
    ...[
      ['storm', 'Storm nebula', 'Young giant stars light heaped blue clouds.'],
      ['furnace', 'Furnace nebula', 'A nursery whose dust is blown away from new stars in red streaks.'],
      ['rose', 'Rose nebula', 'Stars being born in rose gas, among dark pillars and folds of dust.'],
      ['crown', 'Crown nebula', 'The last breath of a great star, drawn out into violet silk.'],
      ['abyss', 'Abyss nebula', 'Cold deep dust round one lone light.'],
      ['echo', 'Light echo', 'Old pulses of light still running outwards through thin dust, in nested shells.'],
      ['fen', 'Fen nebula', 'Sea-green gas lit from within, torn open by banks of brown dust.'],
      ['hollow', 'Hollow nebula', 'A pale teal heart behind torn brown dust.'],
      ['burst', 'Burst nebula', 'A blinding heart in crimson billows, black on one side.'],
      ['rift', 'Rift nebula', 'A cream-white tear through olive-brown cloud.'],
      ['columns', 'Columns nebula', 'Sunlit sepia smoke that stands in tall columns.'],
      ['embers', 'Embers nebula', 'Red-brown murk with pale dust reaching up to the light.'],
      ['cliffs', 'Cliffs nebula', 'An orange wall of dust with a bright ridge, under blue gas.'],
      ['pillars', 'Pillars nebula', 'Brown columns that point at the light, teal behind them.'],
      ['frost', 'Frost nebula', 'Heaps of white-blue cloud on deep navy.'],
      ['amber', 'Amber nebula', 'Tan clouds with cream edges and dark brown between.'],
      ['dawn', 'Dawn nebula', 'A cream heart behind torn rust-brown dust.'],
    ].map(([cloud, label, blurb]) => ({
      id: 'cloud-' + cloud, label, weight: 0, blurb,
      intent: {
        // the Milky Way shows through the thin places only faintly: at full light its dust reads as grey rubble behind a cloud
        galaxy: { brightness: 0.22, centre: (r, s) => [-0.5 * s, r.range(0.0, 0.14)] },
        // the first fire of the cloud stands beside the world
        nebula: { cloud, cloudAt: (r, s) => [0.44 * s, r.range(-0.02, 0.12)], hero: 'none', extra: 0, globules: 0 },
        // as the clouds were painted: many round stars, blue to orange, in the gaps
        stars: { hero: 'none', clusters: 0, heroes: 0, density: 2.4, size: 1.3 },
      },
    })),
  ];

  /** how the kind of world leans the draw: [test of spec.typeId, {kind: multiplier}] (all that match multiply) */
  const BIAS = [
    [/lava|molten|ember|furnace|volcan|crimson|geothermal|greenhouse|sulfuric/, { nursery: 2, remnant: 2.2, bubble: 1.3, core: 1.3, 'milky-way': 0.8 }],
    [/ice|glacial|frozen|arctic|tundra|snow|alpine|sage-ice|teal-ice|dark-ice|grooved|ochre-fracture|cold-gas|azure|cobalt|haze-ocean/, { reflection: 2.4, globular: 1.5, 'spiral-vista': 1.2, void: 1.4, 'milky-way': 0.9 }],
    [/gas|giant|jupiter|dwarf/, { nursery: 1.3, bubble: 1.2, 'spiral-vista': 1.3, core: 1.1 }],
    [/barren|asteroid|ash|two-tone|moon|crescent|irradiated|metallic|carbon/, { void: 2, globular: 1.6, core: 1.2, planetary: 1.3 }],
    [/ecumenopolis|machine|nanite|cybernetic|hive|industrial|relic|tomb|noetic/, { singularity: 3, einstein: 2.5, core: 1.2 }],
    [/ring-world|dyson/, { singularity: 3.5, einstein: 2, core: 1.4 }],
    [/ocean|terran|continental|tropical|jungle|forest|emerald|gaia|atoll|mediterranean|boreal|monsoon|prairie|steppes|archipelago|pelagic|swamp|savannah/, { 'milky-way': 1.15, nursery: 1.2, 'spiral-vista': 1.1 }],
  ];

  const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const merge = (base, over) => {
    const out = { ...base };
    for (const k of Object.keys(over || {})) out[k] = isObject(over[k]) && isObject(out[k]) ? merge(out[k], over[k]) : over[k];
    return out;
  };
  /** a copy of a recipe with its functions called: f(rng, side) -> value (the stream of each call is its own, named by the path) */
  const resolve = (v, rng, side, path = '') => {
    if (typeof v === 'function') return v(rng.fork(path), side);
    if (Array.isArray(v)) return v.map((x, i) => resolve(x, rng, side, `${path}[${i}]`));
    if (isObject(v)) {
      const out = {};
      for (const k of Object.keys(v)) out[k] = resolve(v[k], rng, side, `${path}.${k}`);
      return out;
    }
    return v;
  };

  const skySeed = (spec) => ((Number(spec && spec.sky && spec.sky.seed) || 1) >>> 0);
  const known = (id) => KINDS.some((x) => x.id === id);

  /** the vista a world gets when it has no choice of its own: weights, leaning on its type, drawn from the sky seed */
  function choose(spec) {
    const typeId = String((spec && spec.typeId) || '');
    const pairs = KINDS.filter((k) => (k.weight ?? 1) > 0).map((k) => {
      let w = k.weight ?? 1;
      for (const [re, m] of BIAS) if (re.test(typeId) && m[k.id]) w *= m[k.id];
      return [k.id, w];
    });
    if (!pairs.length) return DEFAULT_KIND;
    return WS.core.rng.create(skySeed(spec)).fork('sky-kind').weighted(pairs);
  }

  /** the pipeline that draws a world's sky */
  function mode(spec) {
    const k = spec && spec.sky && spec.sky.kind;
    if (k === 'classic') return 'classic';
    if (k === 'cosmos' || known(k)) return 'cosmos';
    return DEFAULT_MODE;
  }

  /** layers as a list of ids (the development filter, or all) */
  function layers(spec) {
    const l = spec && spec.sky && spec.sky.layers;
    if (typeof l !== 'string' || !l.trim()) return LAYERS.slice();
    const want = l.split(/[\s,]+/).filter(Boolean);
    return LAYERS.filter((x) => want.includes(x));
  }

  function describe(spec) {
    const sky = (spec && spec.sky) || {};
    const kind = known(sky.kind) ? sky.kind : choose(spec);
    const base = { galaxy: {}, nebula: {}, stars: {}, lens: {} };
    const recipe = (KINDS.find((x) => x.id === kind) || {}).intent || {};
    const rng = WS.core.rng.create(skySeed(spec)).fork('sky-vista:' + kind);
    const side = rng.fork('side').chance(0.5) ? 1 : -1;
    // a copy of everything: the recipes are shared by every world that uses them and the overlay belongs to the spec
    const intent = clone(merge(merge(base, resolve(recipe, rng, side)), isObject(sky.cosmos) ? sky.cosmos : {}));
    return { kind, layers: layers(spec), intent };
  }

  WS.gen.sky = { LAYERS, KINDS, BIAS, DEFAULT_MODE, mode, layers, describe, choose, merge };
})();
