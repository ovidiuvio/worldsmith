// Living worlds: habitable planets with a colour identity and a geography of their own.  Where a type opens in Woven
// (looks-woven.js) a living world keeps its terrain, light and air, and lays its own ground, foliage, water and weather
// over them; elsewhere it lays them over the type itself.
(function () {
  'use strict';
  const WS = window.WS;
  const { resolve } = WS.gen.lookKit;

  const GROUPS = {
    // what each short name paints
    temperate: ['forest'], dryWood: ['forestDry'], tropic: ['forestTropical'], rain: ['rainforest'], boreal: ['boreal'],
    grass: ['grass'], dryGrass: ['grassDry', 'stubble'], steppe: ['steppe'], savanna: ['savanna'], shrub: ['shrub'],
    tundra: ['tundra'], moss: ['moss'], wet: ['wetland'], crop: ['crop'],
    soil: ['soil', 'mud'], soilDark: ['soilDark'], sand: ['sand', 'riverDry'], sandPale: ['sandPale', 'clay', 'dust'], sandRed: ['sandRed', 'laterite'],
    rock: ['rock', 'gravel', 'scree'], rockDark: ['rockDark', 'basalt'], rockLight: ['rockLight', 'limestone'], rockRed: ['rockRed'],
    beach: ['beach'], shallows: ['seabedShallow'], deeps: ['seabedDeep'], reef: ['reef'], carbonate: ['carbonate'], silt: ['sediment'],
    snow: ['snow'], snowDirty: ['snowDirty'], ice: ['ice', 'seaIce', 'glacierIce'],
    strata1: ['strata1'], strata2: ['strata2'], strata3: ['strata3'], strata4: ['strata4'], salt: ['salt'], saltDirty: ['saltDirty'],
    riverBed: ['riverBed'], lakeBed: ['lakeBed'], volcanicRock: ['volcanicRock'],
  };
  const paint = (colours) => Object.fromEntries(Object.entries(colours).flatMap(([name, c]) => GROUPS[name].map((k) => [k, c])));

  // Several type presets carry violet or rose in their polar lights, night glow, upper haze and limb, which the living
  // worlds take none of.  The dry types' warm limb, highland's violet air and the snow preset's near-grey air also turn
  // the edge of the disc mauve against the black of space, so they get a clear blue edge instead.
  const calm = {
    sky: { tint: '#d4e0f4' }, aurora: { color2: '#2ce0c8', color3: '#2c9ce0' },
    atmosphere: { airglow: { color: '#5cd0a8', color2: '#3ca890' }, strata: { color: '#7cacf0' }, backlight: { mid: '#f4f6ff', high: '#e4ecff' } },
  };
  const blueEdge = { color: '#b4d4ff', veilColor: '#d0e4ff' };
  const clearRim = {
    desert: { atmosphere: { limb: blueEdge } }, arid: { atmosphere: { tint: '#d0f4ff', limb: blueEdge } },
    badlands: { atmosphere: { tint: '#d0f4ff', limb: blueEdge } }, highland: { atmosphere: { tint: '#aad9ff', limb: blueEdge } },
    snow: { atmosphere: { preset: 'earth', haziness: 0.3, limb: blueEdge, twilight: { reddening: 0.6, golden: 0.1, blueColor: '#7cb4ff' } } },
  };

  // A long Look list is sorted into sections: a look belongs to the one named last before it is registered
  const SECTIONS = { earth: 'Earth landscapes', skies: 'Other suns and skies', imagined: 'Imagined worlds', art: 'Art and craft' };
  let current;
  const section = (key) => { current = SECTIONS[key]; };

  /** a living world: `tones` tint broad provinces of the land, `colours` name the ground, `over` everything else and
   *  `spots(rng)` painted patches */
  const living = (type, id, name, tones, colours, over, spots) => WS.gen.look(type, {
    id, name, section: current,
    make(rng, spec) {
      const woven = WS.gen.looks(type).some((l) => l.id === 'woven');
      const out = WS.gen.deepMerge(woven ? WS.gen.wovenFor(type, spec) : {}, {
        rings: { enabled: false }, sky: { nebula: 0.06, milkyWay: 0.35 },
        colorway: { variant: 'classic', strength: 0, provinces: 0.3, tones },
        atmosphere: { aerial: 0.18, limb: { veil: 0.05 } }, surface: { palette: paint(colours) },
      });
      WS.gen.deepMerge(out, calm);
      WS.gen.deepMerge(out, clearRim[type] || {});
      WS.gen.deepMerge(out, over);
      // patches are placed for the opening view, so the world does not turn away from them
      if (spots) WS.gen.deepMerge(out, { display: { spin: 0 }, surface: { regions: spots(rng) } });
      return resolve(out);
    },
  });

  section('earth');
  living('forest', 'autumn-crown', 'Autumn Crown', ['#c8921c', '#8c2414', '#34462a'], {
    temperate: '#a64a18', dryWood: '#d6a422', tropic: '#8c2414', rain: '#6c1c12', boreal: '#28382a', grass: '#a08434',
    dryGrass: '#c09a40', steppe: '#b0924a', savanna: '#b87a26', shrub: '#8a4c1e', tundra: '#7e5c3a', moss: '#766424',
    wet: '#4a3a1c', crop: '#bc9434', soil: '#6e4a2c', soilDark: '#43301f', rock: '#746a60', rockDark: '#453f3a',
    beach: '#c8b088', shallows: '#3c8488', silt: '#6a6444',
  }, {
    ocean: { coverage: 0.52, optics: { deep: '#041a34' } }, climate: { equatorTemp: 21, poleTemp: -24, humidity: 0.7 },
    surface: { vegetation: 1.35 }, clouds: { coverage: 0.5, cyclones: 1.2 },
  });

  living('archipelago', 'emerald-isles', 'Emerald Isles', ['#1c3a22', '#0e4a34', '#3c5a24'], {
    temperate: '#1c4a24', dryWood: '#4a5a22', tropic: '#14502a', rain: '#0c3a1e', boreal: '#162c20', grass: '#5c7a28',
    dryGrass: '#6c7030', steppe: '#55602c', savanna: '#657426', shrub: '#3c4a22', tundra: '#3a3c30', moss: '#3e6420',
    wet: '#163222', soil: '#3a2e20', soilDark: '#1e1a14', sand: '#8c7c58', sandPale: '#b4a47c', sandRed: '#6a4028',
    rock: '#3c3a34', rockDark: '#1c1c1a', rockLight: '#6a665c', beach: '#d8c898', shallows: '#28b4a8', reef: '#1c8c7c',
    carbonate: '#48c4b0', silt: '#2c4c48', deeps: '#04242c',
  }, {
    ocean: { coverage: 0.82, optics: { deep: '#021028' } }, climate: { equatorTemp: 27, humidity: 0.82 },
    terrain: { mountains: { height: 1.35 }, islands: { density: 0.85, archipelago: 0.7 } },
    surface: { vegetation: 1.35, snow: 0.3, reefs: 1.4 }, clouds: { coverage: 0.48, cumulus: 1.6 },
  });

  living('tundra', 'northern-moss', 'Northern Moss', ['#6a7a24', '#1c1c1e', '#8a8c88'], {
    temperate: '#3e5420', dryWood: '#5a5c22', boreal: '#1e2e20', grass: '#7c8c28', dryGrass: '#a08a34', steppe: '#8a8a2c',
    savanna: '#948030', shrub: '#5c6420', tundra: '#76842a', moss: '#93a02a', wet: '#2c3c24', soil: '#34302a', soilDark: '#1c1a18',
    sand: '#3c3836', rock: '#38383a', rockDark: '#161618', rockLight: '#66666a', beach: '#262424', shallows: '#2c8c94',
    silt: '#4c8a90', snow: '#f4f6f8', snowDirty: '#a4a8ac',
  }, {
    ocean: { coverage: 0.42, optics: { deep: '#061c28' } }, climate: { equatorTemp: 10, poleTemp: -30, humidity: 0.75 },
    surface: { vegetation: 0.85, snow: 1.1, variation: 1.35, rockiness: 1.5 }, terrain: { mountains: { height: 1.35 } },
    clouds: { coverage: 0.5, cyclones: 1.4 },
  });

  living('prairie', 'golden-plains', 'Golden Plains', ['#c89a34', '#8a4a24', '#58621e'], {
    temperate: '#34481e', dryWood: '#6a5a20', tropic: '#2e4a1c', rain: '#1e3814', boreal: '#243422', grass: '#b09428',
    dryGrass: '#dcb44a', steppe: '#c89e3c', savanna: '#c4862a', shrub: '#8c6a26', tundra: '#8a7440', moss: '#6c6c24',
    wet: '#3a4418', crop: '#e0bc44', soil: '#8a5028', soilDark: '#583018', sand: '#c89458', sandRed: '#a85a30',
    rock: '#8c6a50', rockDark: '#543c2e', beach: '#e0c890', shallows: '#2c7c8c',
  }, {
    ocean: { coverage: 0.48, optics: { deep: '#04163a' } }, climate: { equatorTemp: 25, humidity: 0.52 },
    surface: { vegetation: 1.2 }, star: { temperature: 5350 }, clouds: { coverage: 0.4 },
  });

  living('continental', 'red-heartland', 'Red Heartland', ['#a8421c', '#c4783a', '#2c4a2a'], {
    temperate: '#1e4630', dryWood: '#5c5a26', tropic: '#14482e', rain: '#0c3424', boreal: '#1c302a', grass: '#647030',
    dryGrass: '#b07434', steppe: '#b0602c', savanna: '#a86a24', shrub: '#7c4c26', tundra: '#7c5c48', moss: '#56622c',
    wet: '#1c3a28', soil: '#94381c', soilDark: '#5c2012', sand: '#c4602c', sandPale: '#e0a468', sandRed: '#a82e14',
    rock: '#8c4430', rockDark: '#54261c', rockLight: '#c08664', rockRed: '#a03818', beach: '#f0dcb0', shallows: '#30c0b0',
    reef: '#2c9c8c', carbonate: '#a8e0cc', silt: '#a8643c',
  }, {
    ocean: { coverage: 0.4, optics: { deep: '#02203a' } }, climate: { equatorTemp: 30, humidity: 0.42 },
    terrain: { continents: { count: 7, size: 1.25, fragmentation: 0.45, shelf: 0.06 } },
    surface: { vegetation: 0.9, reefs: 1.4 }, clouds: { coverage: 0.4 },
  });

  living('mediterranean', 'chalk-coast', 'Chalk Coast', ['#e8d8b4', '#b0643c', '#58684a'], {
    temperate: '#3c5434', dryWood: '#6c7044', tropic: '#2e5032', rain: '#1c4028', boreal: '#2a3c30', grass: '#8a9458',
    dryGrass: '#d0bc80', steppe: '#c4b484', savanna: '#b49c5c', shrub: '#748058', tundra: '#a09c84', moss: '#6c7c48',
    wet: '#3c5440', crop: '#c8ac60', soil: '#b07450', soilDark: '#7c4c34', sand: '#e4cc9c', sandPale: '#f4e8c8', sandRed: '#c47048',
    rock: '#c4b8a0', rockDark: '#8c806c', rockLight: '#ece4d0', beach: '#fbf2d8', shallows: '#34c4cc', reef: '#2ca0b0',
    carbonate: '#d4f0e8',
  }, {
    ocean: { coverage: 0.6, optics: { deep: '#022a62' } }, climate: { equatorTemp: 26, humidity: 0.5 },
    terrain: { continents: { count: 16, fragmentation: 0.95, coast: 1.9, shelf: 0.055 }, islands: { density: 0.75 } },
    surface: { vegetation: 0.95, reefs: 1.3 }, clouds: { coverage: 0.34 },
  });

  living('alpine', 'summer-peaks', 'Summer Peaks', ['#3c6428', '#6c6460', '#8c9430'], {
    temperate: '#24501e', dryWood: '#5c6424', tropic: '#1c481c', rain: '#123416', boreal: '#143424', grass: '#6c8c28',
    dryGrass: '#a49440', steppe: '#8c9034', savanna: '#948430', shrub: '#4c642c', tundra: '#7c7c4c', moss: '#5c8028',
    wet: '#204020', soil: '#5c4c38', soilDark: '#382e24', rock: '#726a66', rockDark: '#3c3836', rockLight: '#a49c94',
    beach: '#b8ac90', shallows: '#209cac', silt: '#54a4a8', snow: '#fbfcfd', ice: '#bce0ec',
  }, {
    ocean: { coverage: 0.34, optics: { deep: '#021c3c' } }, climate: { equatorTemp: 22, poleTemp: -22, humidity: 0.7, lapseRate: 44 },
    surface: { vegetation: 1.3, snow: 0.9, snowTemperature: -2 }, terrain: { mountains: { height: 1.5, sharpness: 0.7 } },
    clouds: { coverage: 0.34 },
  });

  living('terran', 'long-winter', 'Long Winter', ['#3c5c3c', '#9c7c4c', '#5c6c70'], {
    temperate: '#1c3c2c', dryWood: '#55502c', tropic: '#1a4a28', rain: '#0e3420', boreal: '#102a28', grass: '#5c6c38',
    dryGrass: '#a08c50', steppe: '#8c8058', savanna: '#987c3c', shrub: '#54583c', tundra: '#8c7454', moss: '#5c6438',
    soil: '#6c5440', soilDark: '#403428', rock: '#6c6c70', rockDark: '#3c3e44', beach: '#b8b0a0', shallows: '#48a0b4',
    snow: '#f8fbff', snowDirty: '#b8c4cc', ice: '#b4dcec',
  }, {
    ocean: { coverage: 0.46, optics: { deep: '#031630' } }, climate: { equatorTemp: 17, poleTemp: -48, humidity: 0.6 },
    surface: { snow: 1.2, snowTemperature: 3, seaIce: 1.4 }, clouds: { coverage: 0.44 },
  });

  living('savannah', 'amber-evening', 'Amber Evening', ['#b4641c', '#5c3418', '#6c6420'], {
    temperate: '#2c4020', dryWood: '#5c4c1c', tropic: '#24401c', rain: '#183014', grass: '#94781c', dryGrass: '#c8982c',
    steppe: '#ac8030', savanna: '#b87018', shrub: '#6c4c1c', moss: '#5c541c', wet: '#2c3418', soil: '#783c18',
    soilDark: '#48240f', sand: '#c88440', sandRed: '#a44418', rock: '#7c4c34', rockDark: '#42281e', beach: '#dcb078',
    shallows: '#3c7c74', silt: '#8c6c3c',
  }, {
    ocean: { coverage: 0.42, optics: { deep: '#0a1c30' } }, climate: { equatorTemp: 30, humidity: 0.48 },
    star: { temperature: 4300, intensity: 1.1 }, clouds: { coverage: 0.42, color: '#ffe8cc' },
  });

  // After NASA/JPL's Kepler-186f travel poster: under a dim orange sun the grass is red.
  // Leaves under a red dwarf may soak up every colour they can get: near-black forest over ochre ground.
  // Brazil's Lencois Maranhenses, as a whole world: white dune fields broken by blue and green water.
  living('archipelago', 'white-sands', 'White Sands', ['#f4eedc', '#d8ccac', '#8aa078'], {
    temperate: '#3c6444', dryWood: '#6c7c4c', tropic: '#2c5c3c', rain: '#1c4c34', grass: '#8a9c68', dryGrass: '#c4bc8c', steppe: '#d4cca8',
    savanna: '#bcae7c', shrub: '#6c845c', moss: '#5c8058', wet: '#3c6c58', soil: '#ecdab0', soilDark: '#c8b082', sand: '#f8e8c4',
    sandPale: '#fef4da', sandRed: '#ecd09c', rock: '#dcc69c', rockDark: '#b09a74', rockLight: '#f4e4bc', beach: '#fff2d2',
    shallows: '#2cbcc4', reef: '#36a8a0', carbonate: '#b8e8dc', deeps: '#066078', silt: '#8cc4ac',
  }, {
    ocean: { coverage: 0.56, optics: { deep: '#03305c' } }, climate: { equatorTemp: 29, humidity: 0.55 },
    terrain: {
      continents: { count: 18, size: 0.75, fragmentation: 1, coast: 2, shelf: 0.09 }, islands: { density: 0.9, archipelago: 0.4 },
      dunes: { coverage: 0.9, scale: 0.8, height: 0.8 }, mountains: { height: 0.5 },
    },
    surface: { vegetation: 0.08, snow: 0, reefs: 0.9, variation: 0.6 }, clouds: { coverage: 0.24, cumulus: 1.3 },
  });

  // Two looks after the planets in a Blender add-on's manual: its alien climate zones, and its soft sage coasts.
  living('continental', 'sage-coasts', 'Sage Coasts', ['#8cae88', '#d4cca0', '#5c8474'], {
    temperate: '#5c8a70', dryWood: '#8ca078', tropic: '#4c8468', rain: '#38705c', boreal: '#4c7464', grass: '#98b488', dryGrass: '#c8c494',
    steppe: '#c0c09c', savanna: '#bcb07c', shrub: '#7c9c7c', tundra: '#a8aa98', moss: '#74987c', wet: '#4c7c6c', crop: '#b4bc80',
    soil: '#b49c74', soilDark: '#847058', sand: '#dccca0', sandPale: '#ece0bc', rock: '#a8a48c', rockDark: '#706c60', beach: '#f0e4bc',
    shallows: '#7cc4c8', reef: '#68b0b0', carbonate: '#d8ecdc', silt: '#a4bca0',
  }, {
    ocean: { coverage: 0.52, optics: { deep: '#12366c' } }, climate: { equatorTemp: 24, humidity: 0.7 },
    terrain: { continents: { count: 14, fragmentation: 0.9, coast: 2, shelf: 0.05 }, islands: { density: 0.7 } },
    surface: { vegetation: 1.15 }, clouds: { coverage: 0.5 },
  });

  // A living world that is the moon of a blue giant: the giant hangs in its sky.
  section('skies');
  living('jungle', 'bluewood', 'Bluewood', ['#0e5a5c', '#c8a878', '#163c48'], {
    temperate: '#11565a', dryWood: '#3c7466', tropic: '#0b4c56', rain: '#06343e', boreal: '#123844', grass: '#4c8a74',
    dryGrass: '#b4a478', steppe: '#9c9878', savanna: '#a89260', shrub: '#3c6c64', tundra: '#688078', moss: '#2c7468',
    wet: '#0c3c40', crop: '#5c9478', soil: '#a07c5c', soilDark: '#5c4838', sand: '#d4b48c', sandRed: '#b48064',
    rock: '#8c8078', rockDark: '#504a48', beach: '#ecd8b8', shallows: '#48a4b0', silt: '#8c8060',
  }, {
    ocean: { coverage: 0.55, optics: { deep: '#05122c' } }, climate: { equatorTemp: 29, humidity: 0.85 },
    surface: { vegetation: 1.35 }, star: { temperature: 6100 }, clouds: { coverage: 0.5, color: '#f4ece4' },
  });

  living('prairie', 'redgrass', 'Redgrass', ['#a8261a', '#d0662a', '#5c1418'], {
    temperate: '#5c1416', dryWood: '#7c2a18', tropic: '#54100f', rain: '#3a0a0c', boreal: '#321214', grass: '#a4281a', dryGrass: '#c85a28',
    steppe: '#b44422', savanna: '#b8481c', shrub: '#782016', tundra: '#7c4a3c', moss: '#6c201a', wet: '#341416', crop: '#c87028',
    soil: '#8a6244', soilDark: '#58382a', sand: '#d2ac7c', rock: '#8c7266', rockDark: '#544038', beach: '#e4cca4', shallows: '#2c8a86',
    deeps: '#042c34', silt: '#5c7a6a',
  }, {
    ocean: { coverage: 0.4, optics: { deep: '#03222e' } }, climate: { equatorTemp: 22, humidity: 0.55 },
    surface: { vegetation: 1.35 }, star: { temperature: 4300, intensity: 1.08 }, clouds: { coverage: 0.4, color: '#ffeee0' },
  });

  living('jungle', 'black-canopy', 'Black Canopy', ['#0c1612', '#b4662a', '#2a1c14'], {
    temperate: '#111c17', dryWood: '#28261a', tropic: '#0a1714', rain: '#050d0c', boreal: '#0e1514', grass: '#37361f', dryGrass: '#96703a',
    steppe: '#ac8046', savanna: '#b88646', shrub: '#2e2a1a', tundra: '#4a4236', moss: '#132019', wet: '#08130f', crop: '#5a4c28',
    soil: '#9c5a2e', soilDark: '#5e3420', sand: '#d89c56', sandPale: '#ecc488', sandRed: '#b85628', rock: '#7a5642', rockDark: '#3e2a20',
    beach: '#eec890', shallows: '#28a098', deeps: '#04282e', silt: '#7c7050',
  }, {
    ocean: { coverage: 0.42, optics: { deep: '#043844' } }, climate: { equatorTemp: 27, humidity: 0.62 }, display: { exposure: 1.18 },
    surface: { vegetation: 1.25 }, star: { temperature: 4100, intensity: 1.12 }, clouds: { coverage: 0.42, color: '#fdeadc' },
  });

  living('forest', 'forest-moon', 'Forest Moon', ['#1c5c34', '#8a9a34', '#0e3c30'], {
    temperate: '#1c5230', dryWood: '#66702c', tropic: '#145430', rain: '#0c3c24', boreal: '#123028', grass: '#6c8c38', dryGrass: '#a89c4c',
    steppe: '#90924a', savanna: '#a0903c', shrub: '#4c6430', moss: '#3c7034', wet: '#163c30', shallows: '#2ca8a0', beach: '#d0c090',
  }, {
    ocean: { coverage: 0.5, optics: { deep: '#03283c' } }, surface: { vegetation: 1.4 }, clouds: { coverage: 0.46 },
    system: { giant: { enabled: true, typeId: 'cobalt-giant', seed: 11, overrides: { 'gas.aurora.intensity': 0 } } },
  });

  // =============================================================================================== one hundred more
  // Each world below is three colour families and a few settings:
  //   leaf  [deep, leaf, grass, straw]  spread over every plant biome
  //   earth [sand, soil, rock]          beaches, deserts, soils and stone
  //   water [deep, shallow]             the open sea and the shelves
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const mix = (a, b, t) => {
    const q = rgb(b);
    return '#' + rgb(a).map((v, i) => Math.round(v + (q[i] - v) * t).toString(16).padStart(2, '0')).join('');
  };
  const pale = (a, t) => mix(a, '#ffffff', t);
  const dim = (a, t) => mix(a, '#000000', t);

  const families = ([deep, leaf, grass, straw], [sand, soil, rock], [sea, shoal]) => ({
    rain: dim(deep, 0.18), tropic: deep, temperate: mix(deep, leaf, 0.55), boreal: mix(deep, '#0c1410', 0.3),
    dryWood: mix(leaf, straw, 0.45), grass, dryGrass: straw, steppe: mix(grass, straw, 0.55), savanna: mix(grass, straw, 0.75),
    shrub: mix(leaf, straw, 0.35), moss: mix(leaf, grass, 0.5), tundra: mix(straw, rock, 0.45), wet: mix(deep, sea, 0.3), crop: pale(straw, 0.12),
    sand, sandPale: pale(sand, 0.3), sandRed: mix(sand, soil, 0.6), beach: pale(sand, 0.22), soil, soilDark: dim(soil, 0.35),
    rock, rockDark: dim(rock, 0.4), rockLight: pale(rock, 0.32), rockRed: mix(rock, soil, 0.5),
    lakeBed: dim(mix(soil, sea, 0.5), 0.25),
    strata1: dim(soil, 0.25), strata2: soil, strata3: mix(rock, soil, 0.5), strata4: pale(sand, 0.15),
    shallows: shoal, deeps: mix(shoal, sea, 0.7), reef: mix(shoal, sea, 0.28), carbonate: pale(shoal, 0.5), silt: mix(shoal, sand, 0.45),
  });

  // settings, shared by name
  const sea = (coverage) => ({ ocean: { coverage } });
  const land = (count, size, fragmentation, more) => ({ terrain: { continents: Object.assign({ count, size, fragmentation }, more) } });
  const isles = (density, archipelago = 0.5) => ({ terrain: { islands: { density, archipelago } } });
  const weather = (equatorTemp, poleTemp, humidity) => ({ climate: { equatorTemp, poleTemp, humidity } });
  const cloud = (coverage, color, more) => ({ clouds: Object.assign({ coverage }, color ? { color } : null, more) });
  const air = (tint, density, haziness) => ({ atmosphere: { tint, density, haziness } });
  const sun = (temperature, intensity = 1) => ({ star: { temperature, intensity } });
  const green = (vegetation, more) => ({ surface: Object.assign({ vegetation }, more) });
  const ring = (style, color, color2, inner, outer) => ({ rings: { enabled: true, style, color, color2, inner, outer } });
  // a giant in the sky comes without its own aurora, which is violet on several kinds
  const giant = (typeId, seed) => ({ system: { giant: { enabled: true, typeId, seed, overrides: { 'gas.aurora.intensity': 0 } } } });
  // a wide companion: this second sun stands far from the first, so it shows while the world is lit
  const pair = (offsetAz, offsetEl, temperature) => ({
    camera: { distance: 4.4 }, star2: { visible: true, offsetAz, offsetEl, angularRadius: 0.0075, temperature, intensity: 1.1 },
  });
  // settlements, seen with the star far enough round to leave a night side
  const lit = (civilization, lightColor, lights, azimuth = 112) => ({
    surface: { civilization, lightColor, urbanisation: 1.4, roads: 1.3 }, night: { lights }, star: { azimuth },
  });

  /** soft patches of colour scattered over the face turned to the opening view, somewhere new for every seed */
  const patches = (colours, count, [lo, hi], more) => (rng) => Array.from({ length: count }, (_, i) => Object.assign({
    lat: rng.range(-52, 52), lon: rng.range(-165, -15), radius: rng.range(lo, hi), color: colours[i % colours.length],
    strength: 0.8, soft: 0.25, ragged: 1.3, stretch: rng.range(1, 1.8),
  }, more));

  const world = (type, id, name, leaf, earth, water, sets = [], { tones, paint: extra, spots } = {}) => {
    // no rifts unless asked for: once water stands in one it reads as a drawn arc
    const over = sets.reduce((a, b) => WS.gen.deepMerge(a, b), { ocean: { optics: { deep: water[0] } }, terrain: { canyons: { rifts: 0 } } });
    living(type, id, name, tones || [mix(leaf[1], leaf[2], 0.5), earth[1], earth[2]], Object.assign(families(leaf, earth, water), extra), over, spots);
  };

  // the other habitable look files build their worlds with the same pieces
  WS.gen.lookKit.living = { world, section, SECTIONS, mix, pale, dim, sea, land, isles, weather, cloud, air, sun, green, ring, giant, pair, lit, patches };

  // ---- Earth through time
  section('earth');
  world('ocean', 'archean-sea', 'Archean Sea',
    ['#2c140a', '#4c2410', '#6c3c18', '#8c5c30'], ['#5c4c40', '#2c2420', '#1c1816'], ['#0c3424', '#4c8c54'],
    [sea(0.86), isles(0.7), green(0.35), air('#f4b478', 1.25, 1.9), cloud(0.5, '#ffe4c4'), sun(5200), { terrain: { volcanoes: { count: 30, activity: 0.3 } } }]);
  world('continental', 'first-land', 'First Land',
    ['#4c4034', '#6c5c4c', '#8c7c68', '#a8987c'], ['#c4ac8c', '#8c7058', '#6c645c'], ['#041c48', '#2c6c94'],
    [sea(0.62), green(0), weather(28, -22, 0.5), cloud(0.45)]);
  world('arctic', 'snowball', 'Snowball Age',
    ['#2c241c', '#4c3c2c', '#6c5c44', '#8c7c60'], ['#a8846c', '#7c4c38', '#6c4c40'], ['#020c24', '#1c4c74'],
    [sea(0.62), weather(3, -56, 0.5), green(0.1, { snow: 1.5, snowTemperature: 6, seaIce: 1.7 }), cloud(0.3)]);
  world('continental', 'pangaea', 'Pangaea',
    ['#14301c', '#28482c', '#6c7c3c', '#a89050'], ['#d89058', '#b05830', '#8c5c48'], ['#031c40', '#2c7c8c'],
    [sea(0.36), land(2, 1.8, 0.35, { coast: 1.5 }), weather(32, -8, 0.45), green(0.9), cloud(0.34)]);
  world('tropical', 'cretaceous', 'Cretaceous Hothouse',
    ['#08381c', '#105428', '#3c8c30', '#8cac48'], ['#e4c890', '#a87c48', '#8c8064'], ['#043c5c', '#3cd0bc'],
    [sea(0.68), land(9, 1.1, 0.9, { shelf: 0.1 }), weather(35, 14, 0.9), green(1.5, { reefs: 1.8, snow: 0, seaIce: 0 }), cloud(0.55, '#fffaf0', { cumulus: 2.2 }), air('#cfe8e0', 1.2, 1.4)]);
  world('swamp', 'carboniferous', 'Coal Forests',
    ['#0c2c10', '#184418', '#346418', '#64741c'], ['#94783c', '#3c2c10', '#544c38'], ['#181004', '#5c440c'],
    [weather(28, 6, 0.95), green(1.8), cloud(0.4, '#eee8c8'), air('#dcd4a0', 1.15, 1.6), sun(5800, 1.15)]);
  world('steppes', 'mammoth-steppe', 'Mammoth Steppe',
    ['#28342c', '#4c543c', '#a4985c', '#d0bc84'], ['#d8c8a4', '#a08864', '#807468'], ['#0a1c34', '#5c8c9c'],
    [sea(0.36), weather(14, -52, 0.3), green(0.8, { snow: 1.3, seaIce: 1.4 }), cloud(0.3, '#f4ecdc'), air('#e0d4c0', 1, 1.4)]);
  world('desert', 'green-sahara', 'Green Sahara',
    ['#1c4c24', '#3c7428', '#98ac34', '#d4c054'], ['#e8b870', '#b87838', '#987050'], ['#043450', '#34a4a0'],
    [sea(0.16), weather(33, 8, 0.55), green(1.3), cloud(0.3, '#fff4e4'), { ocean: { liquid: 'water', optics: { absorb: [800, 60, 30] } }, hydrology: { rivers: { liquid: true, density: 2.4, width: 1.4 }, lakes: { enabled: true } }, terrain: { dunes: { coverage: 0.2 } } }]);
  world('super-earth', 'ironstone', 'Ironstone Shores',
    ['#1c1410', '#341c14', '#5c3420', '#8c5c3c'], ['#c46c34', '#6c2414', '#3c302c'], ['#0c1c2c', '#446070'],
    [sea(0.55), weather(30, -10, 0.4), green(0.3), air('#e8c0a0', 1.3, 1.3)], { tones: ['#7c2c14', '#2c2420', '#a85c28'] });
  world('arid', 'after-impact', 'After the Impact',
    ['#1c3414', '#34541c', '#5c8428', '#8c8c58'], ['#948c84', '#5c544c', '#48423e'], ['#0c1c28', '#3c6464'],
    [sea(0.22), weather(20, -30, 0.5), green(0.8), cloud(0.4, '#d8ccc0'), air('#d0ac8c', 1.2, 1.8), { terrain: { craters: { density: 0.9, basins: 7, depth: 1.1, rays: 0.4, degradation: 0.4 } }, hydrology: { rivers: { liquid: true }, lakes: { enabled: true } } }]);
  world('forest', 'fern-age', 'Fern Age',
    ['#246408', '#4c9c0c', '#9cd018', '#dce848'], ['#e4a474', '#b4401c', '#8c5444'], ['#04182c', '#2c8c74'],
    [sea(0.34), weather(30, 4, 0.7), green(0.95), cloud(0.34)], { tones: ['#b4401c', '#9cd018', '#d4702c'] });
  world('monsoon', 'drowned-world', 'Drowned World',
    ['#1c3c0c', '#3c5c14', '#7c8c1c', '#b4a434'], ['#d4bc74', '#8c6424', '#706448'], ['#14200c', '#8c8c28'],
    [sea(0.78), isles(1, 0.8), land(18, 0.5, 1, { shelf: 0.08 }), weather(31, 10, 0.92), cloud(0.24, '#f0ecd8', { cyclones: 0.4, hurricanes: 0 }), air('#dce4c4', 1.1, 1.3)]);

  // ---- Terraformed
  section('imagined');
  world('arid', 'new-mars', 'New Mars',
    ['#14301c', '#28481c', '#5c6c2c', '#9c8448'], ['#d0744c', '#a84824', '#7c4030'], ['#062850', '#2c7488'],
    [sea(0.34), weather(12, -58, 0.45), green(0.7, { snow: 1.1 }), cloud(0.28, '#fff0e8'), air('#f0c8bc', 0.8, 1), { hydrology: { rivers: { liquid: true, density: 1.4 }, lakes: { enabled: true } } }],
    { tones: ['#a84824', '#5c2c20', '#d88c60'] });
  world('continental', 'young-mars', 'Young Mars',
    ['#2c6c14', '#50901c', '#8cb828', '#c4c448'], ['#d05828', '#a42c08', '#6c3428'], ['#0c2830', '#4c8c84'],
    [sea(0.32), weather(22, -18, 0.55), green(0.6, { snow: 0.6 }), cloud(0.36)], { tones: ['#b43c10', '#d46830', '#7c2408'] });
  world('super-earth', 'new-venus', 'New Venus',
    ['#082414', '#10381c', '#2c5420', '#6c6c28'], ['#e4b844', '#9c741c', '#847044'], ['#142c10', '#6c7c2c'],
    [sea(0.45), weather(36, 18, 0.95), green(1.6), cloud(0.72, '#ffe4a0', { cyclones: 2, turbulence: 1.6 }), air('#f8d880', 1.6, 2), sun(5600)]);
  world('terran', 'greened-moon', 'Greened Moon',
    ['#143820', '#285030', '#4c7c3c', '#8c9864'], ['#bcbab0', '#807c74', '#a4a29c'], ['#02142c', '#2c6474'],
    [sea(0.32), weather(22, -34, 0.65), green(0.9), cloud(0.22), { moons: [], terrain: { craters: { density: 1.1, basins: 9, depth: 1.2, rays: 0.5, degradation: 0.45 }, continents: { count: 4, size: 1.5 } } }]);
  world('tundra', 'thawed-titan', 'Thawed Titan',
    ['#241404', '#4c2c08', '#84580c', '#b8882c'], ['#a87830', '#54340c', '#3c2c20'], ['#1c0c02', '#7c4408'],
    [sea(0.45), weather(14, -16, 0.7), green(0.9), cloud(0.45, '#f0c884'), air('#f0a040', 1.6, 2.4), sun(4600)]);
  world('savannah', 'reclaimed', 'Reclaimed Land',
    ['#0c5c28', '#148c30', '#38c038', '#94a878'], ['#a8a4a0', '#68645c', '#58585c'], ['#0c2030', '#48707c'],
    [sea(0.24), weather(24, -6, 0.45), green(0.6), cloud(0.34, '#e4e4e4'), air('#d4d4cc', 1.1, 1.3)], { tones: ['#8c8884', '#4c4844', '#a8a098'] });
  world('boreal', 'pioneer-pines', 'Pioneer Pines',
    ['#0c3018', '#144c24', '#2c6c30', '#5c7c48'], ['#7c7c80', '#38383c', '#6c7078'], ['#06182c', '#3c6880'],
    [sea(0.34), weather(12, -28, 0.6), green(0.6), cloud(0.24), sun(5900, 1.15), { terrain: { volcanoes: { count: 40, activity: 0.2 } } }]);

  // ---- Places on Earth, as whole worlds
  section('earth');
  world('desert', 'namib', 'Namib Coast',
    ['#3c3c20', '#5c5428', '#8c7c3c', '#c49454'], ['#f07830', '#c04414', '#74342c'], ['#041c30', '#2c5c68'],
    [sea(0.26), weather(30, 8, 0.12), green(0.2), cloud(0.34, '#f4f4f4', { cumulus: 0.4, stratocumulus: 2 }), { ocean: { liquid: 'water', optics: { absorb: [800, 70, 40] } }, terrain: { dunes: { coverage: 0.95, scale: 1.4, height: 1.4 }, continents: { count: 3, size: 1.6 } } }]);
  world('salt-flat', 'salt-mirror', 'Salt Mirror',
    ['#3c4c2c', '#5c6434', '#9c9050', '#c4a874'], ['#f4f2ee', '#a07c60', '#7c5444'], ['#205c8c', '#9cd8e0'],
    [sea(0.22), green(0.15), cloud(0.22), air('#d8e8ff', 0.8, 0.8), { ocean: { optics: { absorb: [500, 40, 20] } }, hydrology: { lakes: { enabled: true } } }],
    { paint: { salt: '#fbfaf6', saltDirty: '#ded6c8' } });
  world('jungle', 'great-river', 'Great River',
    ['#04300c', '#0c4814', '#30701c', '#7c8c30'], ['#d4ac64', '#a86420', '#7c5c38'], ['#041838', '#b4802c'],
    [sea(0.36), land(3, 1.5, 0.4, { shelf: 0.1 }), weather(29, 14, 0.95), green(1.8, { sediment: 2.6 }), cloud(0.4), { hydrology: { rivers: { density: 2, width: 1.35, depth: 1.2 } }, ocean: { optics: { sediment: '#a47c30', absorb: [160, 240, 420] } } }],
    { paint: { riverBed: '#8c6c2c' } });
  world('swamp', 'delta', 'Delta World',
    ['#1c4830', '#3c6838', '#b4a444', '#dcbc64'], ['#e0c48c', '#a07c44', '#847058'], ['#043844', '#2c948c'],
    [sea(0.42), weather(27, 6, 0.8), green(1.1), cloud(0.34), { hydrology: { rivers: { density: 3.2, width: 1.8 }, lakes: { enabled: true } } }]);
  world('tropical', 'mangrove', 'Mangrove Coasts',
    ['#042420', '#083430', '#1c4c34', '#4c6c38'], ['#b8a074', '#74582c', '#5c5040'], ['#08282c', '#8c703c'],
    [sea(0.52), land(7, 1.1, 1, { coast: 2.2, shelf: 0.08 }), weather(31, 14, 0.95), green(1.6, { sediment: 2.4 }), cloud(0.46), { ocean: { optics: { sediment: '#7c6030' } } }]);
  world('boreal', 'larch-gold', 'Golden Taiga',
    ['#1c3428', '#c48c0c', '#e4b41c', '#a8701c'], ['#b4a488', '#6c5844', '#6c6c6c'], ['#02102c', '#1c4c78'],
    [sea(0.28), weather(14, -30, 0.65), green(1.3), cloud(0.3), { hydrology: { rivers: { density: 1.6 }, lakes: { enabled: true } } }],
    { tones: ['#e4b41c', '#1c3428', '#a8601c'], paint: { boreal: '#d49c14', temperate: '#1c3428' } });
  world('highland', 'high-plateau', 'High Plateau',
    ['#4c5028', '#6c6434', '#a89450', '#ccac70'], ['#dcbc88', '#b08450', '#8c7460'], ['#045470', '#2cccc8'],
    [sea(0.22), weather(16, -24, 0.4), green(0.5), cloud(0.24), air('#d4e4ff', 0.8, 0.8), { ocean: { optics: { absorb: [700, 30, 30] } }, hydrology: { lakes: { enabled: true } } }]);
  world('alpine', 'altiplano', 'Altiplano',
    ['#4c3c20', '#6c4c24', '#a87c38', '#c49c58'], ['#d4a070', '#9c4c2c', '#744438'], ['#0c3c50', '#5cb4b4'],
    [sea(0.08), weather(18, -18, 0.25), green(0.35, { snow: 1 }), cloud(0.18), { terrain: { volcanoes: { count: 45, height: 1.5, shields: 2 }, saltFlats: { coverage: 0.55 } } }],
    { paint: { salt: '#f8f6f0', saltDirty: '#e0d4c4' } });
  world('arctic', 'melt-season', 'Melt Season',
    ['#2c3c1c', '#4c5424', '#7c7438', '#a8985c'], ['#a49484', '#5c4c3c', '#3c3c40'], ['#021c3c', '#24e4e0'],
    [sea(0.46), weather(14, -18, 0.6), green(0.7, { snow: 0.9, seaIce: 0.8 }), cloud(0.18), { ocean: { optics: { absorb: [700, 16, 20] } }, terrain: { continents: { shelf: 0.08 } }, hydrology: { lakes: { enabled: true, polar: 1 }, rivers: { density: 1.8, width: 1.4 } } }]);
  world('atoll', 'great-reef', 'Great Reef',
    ['#0c4c2c', '#147438', '#4ca440', '#a8c058'], ['#f6e4b8', '#c09860', '#b4a488'], ['#02144c', '#1cd8bc'],
    [sea(0.9), weather(29, 10, 0.75), green(1.2, { reefs: 2.6 }), cloud(0.3), { terrain: { atolls: { density: 1 }, continents: { shelf: 0.1 }, islands: { density: 0.9, archipelago: 0.8 } } }]);
  world('archipelago', 'fire-chain', 'Fire Chain',
    ['#0c3814', '#185420', '#3c7c24', '#7c8434'], ['#4c3028', '#94280c', '#30201c'], ['#02102c', '#1c5c6c'],
    [sea(0.76), isles(1, 0.8), weather(28, 8, 0.6), green(0.5), cloud(0.22), { terrain: { volcanoes: { count: 90, height: 1.8, hotspots: 20, activity: 0.7, chains: 2, shields: 4 } } }],
    { paint: { volcanicRock: '#241814' }, spots: patches(['#8c2408', '#1c100c', '#a4380c'], 12, [7, 15], { soft: 0.2, ragged: 1.4, solid: 0.65 }) });
  world('archipelago', 'olivine', 'Olivine Shores',
    ['#34481c', '#586c20', '#8c9c24', '#c4c038'], ['#c8cc2c', '#7c7c1c', '#38342c'], ['#021838', '#2c8c7c'],
    [sea(0.62), land(9, 1, 0.9), weather(26, 6, 0.4), green(0.15), cloud(0.22)],
    { tones: ['#b4bc24', '#2c2824', '#d4d440'], paint: { beach: '#dce048' } });
  world('swamp', 'red-marsh', 'Red Marshes',
    ['#4c0810', '#8c141c', '#c82c30', '#dca460'], ['#d4b884', '#806034', '#706458'], ['#043c34', '#40ac88'],
    [sea(0.42), weather(24, -2, 0.85), green(1.3), cloud(0.34), { hydrology: { rivers: { density: 2.6, width: 1.5 }, lakes: { enabled: true } } }]);
  world('desert', 'mineral-basin', 'Mineral Basin',
    ['#4c5c0c', '#748408', '#b4b80c', '#e0c818'], ['#e8c82c', '#c45c08', '#74543c'], ['#2c5408', '#b4d41c'],
    [sea(0.12), weather(40, 18, 0.25), green(0.3), cloud(0.12), { ocean: { liquid: 'water', optics: { absorb: [600, 50, 200] } }, hydrology: { lakes: { enabled: true } }, terrain: { saltFlats: { coverage: 0.6 }, dunes: { coverage: 0.1 } } }],
    { paint: { salt: '#fbf6dc', saltDirty: '#e8d484' }, spots: patches(['#e4c41c', '#d45c0c', '#8cb414', '#fbf4d4'], 12, [6, 14], { strength: 0.85, soft: 0.12, ragged: 1.5, solid: 0.6 }) });
  world('salt-flat', 'soda-lakes', 'Soda Lakes',
    ['#44381c', '#6c5028', '#a87c40', '#d0a868'], ['#f0e8e0', '#b47c5c', '#845c4c'], ['#4c0804', '#e0541c'],
    [sea(0.3), weather(34, 8, 0.18), green(0.1), cloud(0.16), { ocean: { optics: { absorb: [120, 500, 700] } }, hydrology: { lakes: { enabled: true } } }],
    { paint: { salt: '#fbf4ec', saltDirty: '#f0c4a0' }, spots: patches(['#b4200c', '#e8601c', '#fbf4ec'], 9, [5, 12], { soft: 0.15, solid: 0.55 }) });
  world('salt-flat', 'pink-lakes', 'Pink Lakes',
    ['#2c3c20', '#4c542c', '#8c7c40', '#c49c58'], ['#e4b47c', '#b4602c', '#8c5440'], ['#8c3c34', '#f8b098'],
    [sea(0.3), weather(30, 8, 0.25), green(0.35), cloud(0.2), { ocean: { optics: { absorb: [60, 300, 330] } }, hydrology: { lakes: { enabled: true } } }],
    { paint: { salt: '#fbf2ea', saltDirty: '#f4d0bc' } });
  world('mediterranean', 'terraced-hills', 'Terraced Hills',
    ['#1c3014', '#4c5820', '#98903c', '#e0b85c'], ['#e4b478', '#b45c30', '#a4907c'], ['#04244c', '#34909c'],
    [sea(0.36), weather(26, -4, 0.5), green(1), cloud(0.24), air('#f4e4cc', 1, 1.1), sun(5200)]);
  world('prairie', 'yellow-fields', 'Yellow Fields',
    ['#143410', '#2c5418', '#d8d424', '#f4e43c'], ['#d4b474', '#7c5028', '#786c5c'], ['#041c48', '#2c74a8'],
    [sea(0.4), weather(22, -16, 0.65), green(1.4), cloud(0.34)], { tones: ['#f0dc20', '#2c5418', '#a8b820'] });
  world('highland', 'misty-glens', 'Misty Glens',
    ['#142810', '#2c4418', '#5c6c28', '#8c7038'], ['#b4a084', '#54402c', '#787c80'], ['#081420', '#30505c'],
    [sea(0.38), weather(12, -18, 0.92), green(1.2), cloud(0.52, '#e4e8ec', { veil: 0.9 }), air('#d4dce4', 1.2, 1.5), sun(5800, 1.15), { hydrology: { lakes: { enabled: true } }, terrain: { glaciers: { fjords: 2 } } }]);
  world('mediterranean', 'tufa-valleys', 'Tufa Valleys',
    ['#244c24', '#447034', '#8cac4c', '#d8cc8c'], ['#f6e4c8', '#d4a47c', '#ecd8c0'], ['#082c58', '#5cacbc'],
    [sea(0.28), weather(24, -6, 0.42), green(0.6), cloud(0.22), { terrain: { canyons: { strength: 1.1, mesas: 0.5, terraces: 0.6, depth: 1.5 }, volcanoes: { count: 30 } } }],
    { tones: ['#f6e4c8', '#d49c74', '#e8c4a0'] });
  world('jungle', 'red-island', 'Red Island',
    ['#0c3c14', '#1c5418', '#5c6c20', '#c47c34'], ['#f07030', '#c82c04', '#944434'], ['#022858', '#6c8c5c'],
    [sea(0.46), land(3, 1.3, 0.8, { shelf: 0.05 }), weather(29, 10, 0.7), green(0.4, { sediment: 2.2 }), cloud(0.26), { hydrology: { rivers: { density: 2.4, width: 1.6 } }, ocean: { optics: { sediment: '#8c7448', absorb: [80, 120, 500] } } }]);
  world('boreal', 'fjordlands', 'Fjordlands',
    ['#06201c', '#0c3428', '#34543c', '#747c5c'], ['#b4b4b0', '#645c54', '#9c9ca0'], ['#01143c', '#24708c'],
    [sea(0.5), land(12, 0.9, 1, { coast: 2.2 }), weather(10, -30, 0.7), green(0.9), cloud(0.36), { terrain: { glaciers: { amount: 2, fjords: 2 }, mountains: { height: 1.6 } } }]);
  world('desert', 'gypsum', 'Gypsum Dunes',
    ['#44544c', '#6c7c6c', '#a4ac94', '#d8d8c4'], ['#fcf0d4', '#e4cc9c', '#8c8488'], ['#0c2c5c', '#5c94c4'],
    [sea(0), weather(26, 6, 0.06), green(0), cloud(0.06), air('#c4d8ff', 0.85, 0.8), sun(6300), { ocean: { enabled: false }, terrain: { dunes: { coverage: 0.5, scale: 1.8 }, mountains: { height: 1.4 }, relief: { highlands: 1.4 }, saltFlats: { coverage: 0.4 } } }],
    { tones: ['#fcf0d4', '#7c7484', '#e4d0a4'], paint: { rockDark: '#4c4458', salt: '#ffffff', saltDirty: '#f0e8d4' } });
  world('tropical', 'karst-bay', 'Karst Bay',
    ['#04341c', '#0c542c', '#247c3c', '#6c9c48'], ['#f8f4e0', '#c4b490', '#f4f0e0'], ['#032c26', '#208c68'],
    [sea(0.52), isles(1, 1), land(20, 0.5, 1, { coast: 2.2, shelf: 0.03 }), weather(29, 12, 0.8), green(0.55, { rockiness: 2 }), cloud(0.2), { terrain: { mountains: { height: 2.2, sharpness: 1 } } }]);

  // ---- Under other suns
  section('skies');
  world('forest', 'ember-forest', 'Ember Forest',
    ['#1c0604', '#3c0c08', '#6c1c0c', '#a43c14'], ['#a87c6c', '#4c241c', '#443438'], ['#020814', '#143044'],
    [sea(0.46), weather(24, -14, 0.75), green(1.35), cloud(0.4, '#ffd4c4'), sun(3400, 1.2), air('#f0b8a8', 1, 1.2)]);
  world('terran', 'copper-sun', 'Copper Sun',
    ['#34240c', '#644414', '#9c7020', '#cc9c3c'], ['#e4ac6c', '#945424', '#84644c'], ['#08242c', '#3c7c70'],
    [sea(0.52), weather(26, -18, 0.6), green(1.1), cloud(0.48, '#ffd8a4'), sun(4100, 1.1), air('#f8cc94', 1.1, 1.3)]);
  world('savannah', 'saffron', 'Saffron Plains',
    ['#8c4c04', '#c47404', '#f0a80c', '#fcd040'], ['#e8bc7c', '#8c3c14', '#74483c'], ['#04203c', '#248c90'],
    [sea(0.44), weather(30, -2, 0.5), green(1.3), cloud(0.34), sun(6600)]);
  world('jungle', 'copper-canopy', 'Copper Canopy',
    ['#4c1c08', '#8c380c', '#cc6814', '#e8a044'], ['#d8b480', '#5c3420', '#4c4440'], ['#031c18', '#16645c'],
    [sea(0.46), weather(30, 10, 0.92), green(1.6), cloud(0.5, '#fff4ec')]);
  world('forest', 'silver-forest', 'Silver Forest',
    ['#54685c', '#849890', '#b8c8b8', '#dce4d8'], ['#a4a098', '#2c2824', '#4c4c50'], ['#0c2034', '#4c7484'],
    [sea(0.46), weather(16, -26, 0.75), green(1.35), cloud(0.4), air('#dce4ec', 1, 1.2)]);
  world('prairie', 'ink-meadows', 'Ink Meadows',
    ['#02060c', '#06101c', '#14243c', '#4c6474'], ['#e4d8c4', '#8c7c6c', '#8c8884'], ['#04283c', '#3ca4ac'],
    [sea(0.42), weather(22, -16, 0.65), green(1.4), cloud(0.4), sun(3900, 1.15)]);
  world('boreal', 'white-forest', 'White Forest',
    ['#a0b8c0', '#c4d8dc', '#e4f0ec', '#f8fcf8'], ['#44444c', '#18181c', '#2c2c34'], ['#020c28', '#1c4c6c'],
    [sea(0.4), weather(8, -28, 0.7), green(1.4, { snow: 0.4 }), cloud(0.3)]);
  world('tropical', 'vermilion', 'Vermilion Jungle',
    ['#b45404', '#e88004', '#fcac10', '#fcd860'], ['#3c3434', '#1c1414', '#343034'], ['#060a10', '#28242c'],
    [sea(0.48), weather(30, 12, 0.9), green(1.5), cloud(0.34), { ocean: { optics: { absorb: [500, 420, 300] } } }], { paint: { beach: '#141014', silt: '#2c2428' } });
  // ---- Seasons
  section('earth');
  world('forest', 'first-spring', 'First Spring',
    ['#3c6c20', '#74a030', '#b8dc50', '#dce89c'], ['#c4ac84', '#74502c', '#747068'], ['#0c2438', '#5c8c80'],
    [sea(0.46), weather(17, -32, 0.75), green(1.25, { snow: 1.2, sediment: 2 }), cloud(0.42), { hydrology: { rivers: { density: 2, width: 1.4 } }, ocean: { optics: { sediment: '#7c6434' } } }],
    { tones: ['#b8dc50', '#74502c', '#f0f4f0'] });
  world('forest', 'blossom', 'Blossom Season',
    ['#44742c', '#e49cac', '#a4c860', '#f8d8dc'], ['#e4ccb0', '#8c6450', '#8c8480'], ['#062c50', '#48a4ac'],
    [sea(0.46), weather(20, -18, 0.75), green(1.25), cloud(0.34, '#ffffff')],
    { tones: ['#f0b4c0', '#5c8c34', '#f8e4e4'], paint: { temperate: '#e8a4b4', boreal: '#284830', tropic: '#f0bcc4' } });
  world('monsoon', 'first-rains', 'First Rains',
    ['#045414', '#0c7c1c', '#40b020', '#a8cc38'], ['#e49860', '#b43c18', '#8c5444'], ['#042440', '#348c88'],
    [sea(0.4), weather(31, 12, 0.92), green(1.6), cloud(0.42, '#ffffff', { cumulus: 2, hurricanes: 2 })]);
  world('monsoon', 'dry-season', 'Dry Season',
    ['#243814', '#6c5c20', '#bc8c34', '#dcb060'], ['#ecc484', '#ac6c34', '#907058'], ['#05203c', '#3c7c7c'],
    [sea(0.42), weather(34, 10, 0.35), green(0.75), cloud(0.14), air('#f0dcc0', 1, 1.5)]);
  world('boreal', 'polar-winter', 'Polar Winter',
    ['#04181c', '#08282c', '#1c3434', '#546468'], ['#8c949c', '#343c48', '#3c4450'], ['#010824', '#0c3458'],
    [sea(0.36), weather(2, -44, 0.6), green(1.4, { snow: 0.8, seaIce: 1, snowTemperature: -6 }), cloud(0.2), sun(4600, 0.95), { star: { azimuth: 62, elevation: 6 }, night: { ambient: 2.4 }, aurora: { intensity: 2.6, color: '#4cffa0', color2: '#2cd0c0', latitude: 58, width: 2.4 } }]);
  world('tundra', 'red-tundra', 'Red Tundra',
    ['#3c0c04', '#7c240c', '#b4441c', '#cc9048'], ['#c8b49c', '#6c4c38', '#78787c'], ['#081c34', '#6c98a8'],
    [sea(0.4), weather(11, -30, 0.7), green(1.3, { snow: 0.8 }), cloud(0.34)]);
  world('terran', 'late-autumn', 'Late Autumn',
    ['#34180c', '#643418', '#a86428', '#c89454'], ['#c4a888', '#6c4430', '#746c64'], ['#0c1c2c', '#44646c'],
    [sea(0.36), land(9, 1.1, 0.8), weather(15, -30, 0.7), green(1.25), cloud(0.46, '#d4d4d8'), sun(5000), air('#d4d4dc', 1.05, 1.4)]);
  world('snow', 'first-snow', 'First Snow',
    ['#14241c', '#24382c', '#6c6c44', '#a89068'], ['#c0a888', '#5c4430', '#5c5c60'], ['#06182c', '#34606c'],
    [sea(0.3), weather(8, -34, 0.6), green(1, { snow: 1.1, snowTemperature: -1 }), cloud(0.3)]);

  // ---- Strange seas
  section('skies');
  world('ocean', 'jade-ocean', 'Jade Ocean',
    ['#0c3c24', '#185830', '#4c8c3c', '#a0ac60'], ['#faf4e0', '#b4a074', '#c4c0b0'], ['#023c2c', '#48c898'],
    [sea(0.86), isles(0.9, 0.6), weather(27, 4, 0.75), green(1, { reefs: 2 }), cloud(0.34), air('#d4f0e4', 1.1, 1.2)]);
  world('ocean', 'tea-seas', 'Tea-Dark Seas',
    ['#1c300c', '#304814', '#687024', '#a89448'], ['#e0c894', '#8c6430', '#6c5c48'], ['#120802', '#945010'],
    [sea(0.8), land(12, 0.8, 0.9, { shelf: 0.09 }), weather(27, 0, 0.8), green(1.1, { sediment: 2 }), cloud(0.36), { ocean: { optics: { absorb: [60, 260, 700], sediment: '#8c4c10' } } }]);
  world('archipelago', 'amber-tides', 'Amber Tides',
    ['#04342c', '#0c4c3c', '#3c6c34', '#948c40'], ['#fcd060', '#d48c14', '#946c40'], ['#042428', '#fcb414'],
    [sea(0.8), land(16, 0.6, 1, { coast: 2.2, shelf: 0.1 }), weather(27, 4, 0.6), green(0.4, { reefs: 2.6 }), cloud(0.22), { ocean: { optics: { absorb: [40, 110, 700] } } }]);
  world('ocean', 'red-tide', 'Red Tide',
    ['#102c1c', '#1c4028', '#4c5c30', '#8c7c48'], ['#e4d4b4', '#8c6444', '#6c6864'], ['#041c34', '#4c7468'],
    [sea(0.82), isles(0.9), land(12, 0.8, 0.9, { shelf: 0.04 }), weather(26, -6, 0.75), green(0.9), cloud(0.22), { ocean: { optics: { plankton: 1.5, planktonColor: '#7c2804' } } }]);
  world('pelagic', 'ink-ocean', 'Ink Ocean',
    ['#041008', '#081c10', '#1c3020', '#3c4c34'], ['#9c948c', '#3c3430', '#2c2c2c'], ['#010206', '#061420'],
    [weather(24, -14, 0.85), cloud(0.5, '#ffffff', { cyclones: 2.4, hurricanes: 5 }), air('#c8d4e4', 0.9, 0.8), { ocean: { optics: { plankton: 0 } } }]);
  world('ocean', 'pewter-sea', 'Pewter Sea',
    ['#14201c', '#24322c', '#505c4c', '#84846c'], ['#a8a49c', '#4c4844', '#44464a'], ['#182430', '#68787c'],
    [sea(0.84), isles(0.7), weather(17, -24, 0.85), green(0.8), cloud(0.72, '#c8ccd0', { storminess: 1.8 }), air('#d0d4d8', 1.3, 1.8), sun(5600, 0.9)]);
  world('atoll', 'emerald-shoals', 'Emerald Shoals',
    ['#0c3c10', '#185818', '#549024', '#acb440'], ['#fbeec4', '#b89450', '#9c9070'], ['#02301c', '#20d064'],
    [sea(0.9), weather(28, 10, 0.75), green(1.1, { reefs: 2.6 }), cloud(0.28), { terrain: { continents: { shelf: 0.1 } }, ocean: { optics: { absorb: [700, 24, 260] } } }]);
  world('archipelago', 'mist-isles', 'Mist Isles',
    ['#0c2c28', '#18443c', '#3c6854', '#848c6c'], ['#d4ccbc', '#6c6054', '#5c6064'], ['#0c3c48', '#64aca8'],
    [sea(0.74), weather(18, -12, 0.95), green(1.2), cloud(0.64, '#e8f0f0', { veil: 1.6 }), air('#dcecec', 1.4, 2.2)]);

  // ---- Rings, moons, giants and second suns
  section('skies');
  world('terran', 'pale-rings', 'Pale Rings',
    ['#0c3420', '#184830', '#4c6c38', '#98945c'], ['#e4d4ac', '#8c6c4c', '#847c74'], ['#031c48', '#2c84a0'],
    [sea(0.56), weather(26, -20, 0.65), green(1.1), cloud(0.4), ring('icy', '#e8ecf0', '#a8b4c0', 1.4, 2.3), { display: { axialTilt: 0.45 } }]);
  world('ocean', 'golden-ring', 'Golden Ring',
    ['#183014', '#2c481c', '#6c742c', '#b49c48'], ['#f4d488', '#a87834', '#8c7458'], ['#02203c', '#249084'],
    [sea(0.88), isles(0.8), weather(27, -4, 0.7), cloud(0.34, '#fff0d8'), sun(5000), ring('dusty', '#e0b460', '#8c6428', 1.45, 2.4), { display: { axialTilt: -0.4 } }]);
  world('jungle', 'jungle-rings', 'Jungle Rings',
    ['#04300c', '#0c4c14', '#348c1c', '#8cb434'], ['#d8b47c', '#7c3c1c', '#685448'], ['#021c34', '#1c7c7c'],
    [sea(0.46), weather(30, 10, 0.9), green(1.6), cloud(0.45), ring('crystal', '#d4f0ff', '#7ca8c8', 1.3, 2), { display: { axialTilt: 0.5 } }]);
  world('eyeball', 'emerald-eye', 'Emerald Eye',
    ['#0c3c20', '#185c2c', '#4c9438', '#a8b050'], ['#c4b494', '#74543c', '#646468'], ['#022c24', '#28b088'],
    [sea(0.6), weather(32, -90, 0.8), green(1.4), cloud(0.24), sun(3600, 1.2), { terrain: { tectonics: { trenches: 0, ridges: 0, rifts: 0, transforms: 0 }, canyons: { strength: 0 } } }], { tones: ['#2c8c44', '#185c2c', '#c4b494'] });
  world('tropical', 'ringed-giant-moon', 'Under the Ringed Giant',
    ['#08401c', '#10602c', '#389438', '#94b448'], ['#f0d89c', '#a8743c', '#948468'], ['#02285c', '#2cc4b4'],
    [sea(0.66), weather(30, 12, 0.85), green(1.3, { reefs: 1.6 }), cloud(0.4), giant('cold-gas-giant', 4)]);
  world('terran', 'azure-moon', 'Azure Giant’s Moon',
    ['#1c3c24', '#345834', '#6c8440', '#c0a860'], ['#e8d4a8', '#a06c40', '#8c7c6c'], ['#041c40', '#28788c'],
    [sea(0.5), weather(25, -18, 0.65), cloud(0.4), giant('azure-giant', 6)]);
  world('savannah', 'furnace-moon', 'Under the Furnace',
    ['#3c2408', '#704408', '#b87c14', '#e0ac3c'], ['#e4a460', '#94380c', '#6c3c30'], ['#081c24', '#2c6c5c'],
    [sea(0.4), weather(32, 2, 0.45), green(1.1), cloud(0.3, '#ffe8d0'), giant('furnace-giant', 9)]);
  world('ocean', 'green-giant-moon', 'Green Giant’s Tide',
    ['#0c3c34', '#185c4c', '#4c8c60', '#a4b884'], ['#e4e0c4', '#8c8060', '#747870'], ['#022030', '#2c948c'],
    [sea(0.82), isles(0.95, 0.7), weather(26, -8, 0.75), cloud(0.36), giant('verdant-giant', 3)]);
  world('prairie', 'twin-sun-meadows', 'Second Sun Meadows',
    ['#0c3c34', '#147064', '#e4844c', '#f4c47c'], ['#f4d0a4', '#a44c34', '#8c6c64'], ['#042458', '#2c98b0'],
    [sea(0.42), weather(24, -14, 0.6), green(1.25), cloud(0.32), pair(118, -8, 3600)]);
  world('archipelago', 'two-moons', 'Two Moons',
    ['#0c3828', '#185038', '#4c7c48', '#a0a068'], ['#e8d8bc', '#847060', '#7c7c84'], ['#041440', '#2874a0'],
    [sea(0.8), weather(24, -10, 0.7), cloud(0.32), { camera: { distance: 4.4 }, moons: [
      { radius: 0.22, distance: 6.5, type: 'regolith', azimuth: 152, elevation: 17 }, { radius: 0.12, distance: 8, type: 'regolith', azimuth: 206, elevation: -16 }] }]);

  // ---- Night lights and fire
  section('imagined');
  world('terran', 'lantern-coasts', 'Lantern Coasts',
    ['#0c3420', '#1c4c2c', '#4c6c34', '#a09054'], ['#e0c494', '#8c5c34', '#746c64'], ['#02163c', '#1c6c84'],
    [sea(0.56), cloud(0.3), lit(0.55, '#ffa838', 2)]);
  world('archipelago', 'harbour-lights', 'Harbour Lights',
    ['#083430', '#104c40', '#347054', '#849468'], ['#d8d0c0', '#6c6058', '#5c6068'], ['#010c30', '#14648c'],
    [sea(0.78), cloud(0.24), lit(0.7, '#8cf0ff', 2.2)]);
  world('continental', 'night-continents', 'Night Continents',
    ['#1c2814', '#344020', '#6c6834', '#a89460'], ['#c4a880', '#74543c', '#6c6864'], ['#020c24', '#144860'],
    [sea(0.5), cloud(0.26), lit(0.95, '#ff8c28', 2.2, 128)]);
  world('mediterranean', 'dusk-shores', 'Dusk Shores',
    ['#243818', '#445424', '#8c8438', '#cca458'], ['#e8b478', '#a8582c', '#94786c'], ['#081840', '#28607c'],
    [sea(0.52), cloud(0.4, '#ffd8b4'), sun(3800, 1.25), lit(0.4, '#ffc46c', 1.8, 138), air('#f8c8a8', 1.2, 1.4)]);
  world('archipelago', 'lava-isles', 'Lava Isles',
    ['#0c2c14', '#14401c', '#345c20', '#746c30'], ['#2c2420', '#1c1412', '#241e1c'], ['#02101c', '#14484c'],
    [sea(0.72), cloud(0.24), { terrain: { volcanoes: { count: 70, height: 1.5, activity: 0.8, hotspots: 18 } }, star: { azimuth: 105 }, night: { glow: 1.6 } }],
    { spots: patches(['#1c0c08'], 12, [4, 9], { glow: 2.6, strength: 0.85, soft: 0.2, ragged: 1.4, stretch: 1 }) });
  world('jungle', 'fire-season', 'Fire Season',
    ['#142010', '#243014', '#5c501c', '#a87c2c'], ['#c48c50', '#5c2810', '#443830'], ['#08141c', '#2c5454'],
    [sea(0.42), weather(34, 12, 0.5), cloud(0.5, '#b8a89c', { turbulence: 1.7 }), air('#f0a870', 1.3, 2.2), { star: { azimuth: 105 }, night: { glow: 1.8 } }],
    { spots: patches(['#1c0c08'], 12, [3, 7], { glow: 2.6, strength: 0.85, soft: 0.2, ragged: 1.4, stretch: 1.6 }) });
  world('tundra', 'aurora-night', 'Aurora Night',
    ['#0c2420', '#18382c', '#3c5438', '#74744c'], ['#a8a094', '#44403c', '#54545c'], ['#010a20', '#103c50'],
    [sea(0.45), weather(4, -40, 0.65), cloud(0.24), { star: { azimuth: 112 }, night: { ambient: 4 }, aurora: { intensity: 3, color: '#3cff8c', color2: '#2ce0d4', latitude: 58, width: 2.6 } }]);
  world('tropical', 'smoking-paradise', 'Smoking Paradise',
    ['#054019', '#0a5c24', '#2c8c28', '#8cac3c'], ['#5c544c', '#342c28', '#443c3c'], ['#02204c', '#20b4ac'],
    [sea(0.66), isles(1, 0.9), green(1.4), cloud(0.44, '#a89c94', { turbulence: 1.8 }), { terrain: { volcanoes: { count: 80, height: 1.8, activity: 1, hotspots: 20, chains: 2 } }, star: { azimuth: 52 }, night: { glow: 1.8 } }],
    { paint: { volcanicRock: '#2c2624' }, spots: patches(['#1c1410'], 12, [4, 8], { glow: 3, strength: 0.9, soft: 0.2, ragged: 1.4, stretch: 1 }) });
})();
