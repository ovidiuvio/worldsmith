// The sky of a world (docs/SKY.md; the model is src/gen/sky-kinds.js).  Every world has one group, "Sky" (id `sky`):
// which pipeline draws it (the classic sky, the cosmos sky, or a vista), the light of the Milky Way and the nebula and
// the lensing wonder of the cosmos sky, the star density both pipelines read, and the seed that arranges it all.
//
//   WS.gen.sky.mode(spec)   'classic' or 'cosmos': the pipeline the spec asks for
//   WS.gen.sky.KINDS        the vistas on offer; read when the panel is built, so a new one appears without a reload
//
// Everything a control writes is plain JSON and passes WS.controls.sanitize.  The renderer re-bakes the sky live when a
// path starting with `sky` changes, so every control here is `cost: 'live'`.
(function () {
  'use strict';
  const WS = window.WS;
  const CT = WS.controls;

  CT.GROUPS.sky = ['Sky', 67];

  /** only the cosmos pipeline has a galaxy, a nebula and a lens to shape */
  const cosmos = (spec) => WS.gen.sky.mode(spec) === 'cosmos';
  /** the kinds of sky the select offers: the default (classic), the cosmos sky of the world's own choice, every vista, then classic by name */
  const kindOptions = () => [
    ['auto', 'Default (classic sky)'],
    ['cosmos', 'Cosmos (the world\'s own vista)'],
    ...WS.gen.sky.KINDS.map((kind) => [kind.id, kind.label || kind.id]),
    ['classic', 'Classic sky'],
  ];

  CT.register('*', () => [{
    id: 'sky', title: 'Sky', order: 67,
    controls: [
      {
        path: 'sky.kind', label: 'Kind of sky', type: 'select', options: kindOptions(), def: 'auto', cost: 'live', random: false,
        hint: 'Choose how the sky of this world is made: the classic sky (the default, quick to build everywhere), the cosmos sky with the world\'s own vista, or a vista of your choice. The cosmos sky takes much longer to build on some computers.',
      },
      {
        path: 'sky.cosmos.galaxy.brightness', label: 'Milky Way light', min: 0, max: 3, step: 0.05, def: 1, format: 'x', cost: 'live', random: false, when: cosmos,
        hint: 'How brightly the band of the Milky Way shines across the cosmos sky.',
      },
      {
        path: 'sky.cosmos.nebula.brightness', label: 'Nebula light', min: 0, max: 3, step: 0.05, def: 1, format: 'x', cost: 'live', random: false, when: cosmos,
        hint: 'How brightly the clouds of gas and dust glow in the cosmos sky.',
      },
      {
        path: 'sky.starDensity', label: 'Stars', min: 0, max: 3, step: 0.05, def: 1, format: 'x', cost: 'live', random: false,
        hint: 'How many stars fill the sky; both kinds of sky use it.',
      },
      {
        path: 'sky.cosmos.lens.kind', label: 'Wonder', type: 'select', def: 'none', cost: 'live', random: false, when: cosmos,
        options: [['none', 'None'], ['blackhole', 'Black hole'], ['einstein', 'Einstein ring'], ['cluster', 'Lensing cluster']],
        hint: 'A wonder to bend the light of the cosmos sky: a black hole, an Einstein ring or a cluster of galaxies.',
      },
      {
        path: 'sky.seed', label: 'Sky seed', type: 'seed', min: 1, max: 999999, cost: 'live', random: false,
        hint: 'Rolls another arrangement of the same kind of sky.',
      },
    ],
  }]);

  // ---- a nebula of one's own (only while the sky is a great cloud) ---------------------------------------------
  CT.GROUPS.nebula = ['Nebula', 67.5];
  const COLOURS = [
    ['heartColour', 'Heart light', 'The colour of the brightest light in the cloud, and of what glows with it.'],
    ['secondColour', 'Second light', 'The colour of the other light in the cloud.'],
    ['shadeColour', 'Shadows', 'The colour of the light in the shadows and of the thin gas.'],
  ];

  CT.register('*', (ctx) => {
    if (WS.gen.sky.mode(ctx.spec) !== 'cosmos') return [];
    const described = WS.gen.sky.describe(ctx.spec), cloud = WS.gen.sky.CLOUDS?.[described.intent.nebula.cloud];
    if (!cloud) return [];
    const own = WS.gen.sky.nebulaColours(cloud);
    const name = WS.gen.sky.KINDS.find((k) => k.id === described.kind)?.label || 'Nebula';
    const path = (key) => 'sky.cosmos.nebula.' + key;
    return [{
      id: 'nebula', title: name, order: 67.5,          // (the name in the title: the pickers show the colours of this cloud)
      actions: [
        { label: 'Surprise me', hint: 'A new nebula: another cloud to start from, other colours and shapes.', run: (app) => app.patchMany(WS.gen.sky.randomNebula()) },
        { label: 'New cloud', hint: 'Another cloud of this kind, with your settings.', run: (app) => app.patch('sky.seed', 1 + Math.floor(Math.random() * 999999)) },
      ],
      controls: [
        ...COLOURS.filter(([key]) => Math.max(...own[key]) > 0).map(([key, label, hint]) => ({ path: path(key), label, type: 'color', def: own[key], cost: 'live', random: false, hint })),
        ...WS.gen.sky.NEBULA.map((o) => ({ path: path(o.key), label: o.label, type: 'range', min: o.min, max: o.max, step: o.step, def: o.def, format: o.format, cost: 'live', random: false, hint: o.hint })),
      ],
    }];
  });
})();
