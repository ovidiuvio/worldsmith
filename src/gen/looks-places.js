// Places: more landscapes of Earth, each spread over a whole world.
// world() and its settings are described in looks-living.js.
(function () {
  'use strict';
  const { world: build, section, sea, land, isles, weather, cloud, air, sun, green, patches } = window.WS.gen.lookKit.living;
  section('earth');

  // Over anything a look asks for, the three dry types take the Earth preset and snow a bluer air with a whiter haze:
  // their own warm or grey air turns the edge of the disc mauve.
  const blueEdge = { limb: { color: '#b4d4ff', veilColor: '#d0e4ff' } };
  const AIR = {
    desert: { preset: 'earth', ...blueEdge }, arid: { preset: 'earth', ...blueEdge }, badlands: { preset: 'earth', ...blueEdge },
    snow: Object.assign({ rayleigh: { tau: [0.029, 0.069, 0.17] }, aerosol: { albedo: [0.92, 0.93, 0.95] }, detached: { albedo: [0.8, 0.85, 0.95] } }, blueEdge),
  };
  const world = (type, id, name, leaf, earth, water, sets = [], more) =>
    build(type, id, name, leaf, earth, water, [...sets, AIR[type] ? { atmosphere: AIR[type] } : {}], more);

  // dry land with rare brine: no open sea, no weather to speak of
  const noSea = { ocean: { enabled: false } };
  // fresh or alkaline water on a dry world, which would otherwise hold brine
  const wet = (absorb) => ({ ocean: { enabled: true, liquid: 'water', optics: { absorb, plankton: 0 } } });

  // ---- Deserts and salt
  world('desert', 'wadi-rum', 'Wadi Rum',
    ['#3c3818', '#5c5428', '#8c7c3c', '#b89450'], ['#dc7430', '#a45418', '#7c441c'], ['#0c2c3c', '#3c7c80'],
    [noSea, weather(34, 10, 0.1), green(0.03), cloud(0.04), air('#f4ece4', 0.9, 0.9), { terrain: { canyons: { strength: 1.1, mesas: 1, terraces: 0.4, strata: 0.7, depth: 1.5 }, mountains: { height: 1.8, sharpness: 0.8 }, dunes: { coverage: 0.3, scale: 0.8 }, saltFlats: { coverage: 0 } } }],
    { tones: ['#e4843c', '#f4c08c', '#5c3008'], paint: { strata1: '#6c3008', strata2: '#cc682c', strata3: '#8c4414', strata4: '#f8c894', rockDark: '#3c2004' }, spots: patches(['#4c2804', '#f8cc98', '#5c3008', '#4c2804'], 12, [3, 8], { strength: 0.85, soft: 0.22, ragged: 1.5, solid: 0.4, stretch: 2.8 }) });
  world('desert', 'empty-quarter', 'Empty Quarter',
    ['#48401c', '#6c6030', '#a89048', '#d4b470'], ['#f0a050', '#d07c38', '#b08c6c'], ['#0c2c3c', '#3c7c80'],
    [noSea, weather(42, 16, 0.05), green(0.0), cloud(0.03), air('#e0eaff', 0.9, 1), sun(5800, 1.05), { terrain: { dunes: { coverage: 1, scale: 1.9, height: 2, type: 'linear', global: 0.35 }, saltFlats: { coverage: 0.3 }, mountains: { height: 0.4 }, continents: { count: 3, size: 1.7 } } }],
    { tones: ['#f0a050', '#f8c888', '#e08838'], paint: { salt: '#ece4d8', saltDirty: '#c8bcae' }, spots: patches(['#e0d4c4', '#d8a878', '#b86c30', '#c87034'], 12, [1.5, 4], { strength: 0.7, soft: 0.25, ragged: 1.5, solid: 0.35, stretch: 4 }) });
  world('desert', 'bahariya', 'Bahariya',
    ['#3c3818', '#5c5428', '#8c7c3c', '#b89450'], ['#e8b048', '#b87c2c', '#2c2420'], ['#0c2c3c', '#3c7c80'],
    [noSea, weather(36, 12, 0.08), green(0.0), cloud(0.04), air('#f0d8b0', 0.9, 1), { terrain: { volcanoes: { count: 120, size: 1.2, height: 1.2, activity: 0, shields: 4 }, dunes: { coverage: 0.25, type: 'linear' }, saltFlats: { coverage: 0 } } }],
    { tones: ['#e8b048', '#3c2c18', '#d8942c'], paint: { volcanicRock: '#14100c', rockDark: '#1c1610' }, spots: patches(['#1c1612', '#241c14', '#14100c', '#f4d488'], 12, [2, 5], { strength: 0.9, soft: 0.1, ragged: 1.5, solid: 0.25, stretch: 2.6 }) });
  world('desert', 'taklamakan', 'Taklamakan',
    ['#2c4418', '#4c6c20', '#a89c30', '#d8b840'], ['#e8cc98', '#a88458', '#4c403c'], ['#0c3848', '#2c98a0'],
    [noSea, weather(22, -34, 0.3), green(0.45, { snow: 1.4, snowTemperature: 4 }), cloud(0.1), air('#e8dcc4', 1, 1.2), { climate: { lapseRate: 60 }, terrain: { heightScale: 0.02, continents: { count: 2, size: 1.8 }, mountains: { height: 2.2, sharpness: 0.8 }, dunes: { coverage: 0.8, scale: 1.2, height: 1.2 }, saltFlats: { coverage: 0.05 } }, hydrology: { rivers: { liquid: true, density: 2, width: 2 } } }],
    { tones: ['#ecd4a0', '#f4e4c4', '#6c5844'], paint: { snow: '#f8fafc', riverBed: '#7c9428', wet: '#4c7418' }, spots: patches(['#6c8c20', '#8c8c28', '#5c4c40', '#6c8c20'], 10, [2, 5], { strength: 0.8, soft: 0.15, ragged: 1.5, solid: 0.4, stretch: 3.6 }) });
  world('desert', 'lut', 'Dasht-e Lut',
    ['#2c2810', '#48421c', '#6c5c2c', '#8c7440'], ['#6c400c', '#3c2404', '#201404'], ['#0c2c3c', '#3c7c80'],
    [noSea, weather(52, 20, 0.04), green(0.0), cloud(0.03), air('#f4ece4', 0.9, 0.9), { terrain: { dunes: { coverage: 0.4, scale: 1.6, height: 1.6, type: 'star' }, canyons: { strength: 0.7, mesas: 0.5, strata: 0.3 }, saltFlats: { coverage: 0.15 }, warp: 2.4 } }],
    { tones: ['#2c1c04', '#94601c', '#141004'], paint: { salt: '#d8ccb8', saltDirty: '#a89474' }, spots: patches(['#c86c08', '#b45c04', '#d47c10', '#181004', '#c86c08', '#121004'], 12, [2, 5.5], { strength: 0.8, soft: 0.45, ragged: 1.5, solid: 0.15, stretch: 4 }) });
  world('desert', 'makran', 'Makran',
    ['#2c3820', '#485030', '#7c7c58', '#a89c7c'], ['#b8aca0', '#8c8078', '#6c6460'], ['#041c44', '#2c94a4'],
    [wet([700, 60, 30]), sea(0.36), weather(32, 8, 0.18), green(0.12), cloud(0.08), air('#d8e0ec', 0.9, 0.9), { terrain: { canyons: { strength: 0.9, mesas: 0.2, strata: 0.4, terraces: 0.3 }, continents: { count: 8, size: 1.2, coast: 1.6 }, dunes: { coverage: 0.1 }, mountains: { height: 1.5 } } }],
    { tones: ['#b8aca0', '#7c7068', '#d8ccbc'], paint: { beach: '#d8ccb8', strata1: '#6c625c', strata2: '#c4b4a4', strata3: '#8c8078', strata4: '#dcd0c0' }, spots: patches(['#d8ccbc', '#6c6460', '#c8bcb0'], 10, [4, 9], { strength: 0.7, soft: 0.18, ragged: 1.5, solid: 0.35, stretch: 3 }) });
  world('arid', 'sinai', 'Sinai',
    ['#28381c', '#485828', '#7c8440', '#b0a060'], ['#dcb478', '#a45c34', '#8c4c38'], ['#03204c', '#18b4a4'],
    [wet([800, 50, 30]), sea(0.3), land(2, 1.5, 0.5, { coast: 2, shelf: 0.05 }), weather(34, 10, 0.16), green(0.08, { reefs: 2.2 }), cloud(0.06), air('#f0e4d8', 0.95, 0.9), { terrain: { mountains: { height: 1.9, sharpness: 0.9 }, canyons: { strength: 0.8, mesas: 0.2 }, dunes: { coverage: 0.15 } } }],
    { tones: ['#8c4430', '#e0b87c', '#6c382c'], paint: { beach: '#f0dcb0', rockDark: '#4c2418' }, spots: patches(['#8c3c2c', '#743424', '#ecc890'], 10, [5, 11], { strength: 0.75, soft: 0.14, ragged: 1.5, solid: 0.35, stretch: 1.6 }) });
  world('arid', 'gobi', 'Gobi',
    ['#34381c', '#54542c', '#8c8458', '#b4a478'], ['#c4a87c', '#8c7460', '#545258'], ['#0c2c3c', '#3c7c80'],
    [noSea, weather(20, -34, 0.18), green(0.15, { snow: 1, snowTemperature: -6 }), cloud(0.16, '#f0ecec'), air('#dcdce4', 0.9, 1), { climate: { lapseRate: 52 }, terrain: { mountains: { height: 1.5 }, dunes: { coverage: 0.25 }, canyons: { strength: 0.25, mesas: 0.2 } } }],
    { tones: ['#7c7064', '#d0b890', '#3c3c44'], paint: { snow: '#f0f2f4' }, spots: patches(['#3c3c40', '#d8c098', '#4c4844', '#c8ac84'], 12, [4, 10], { strength: 0.7, soft: 0.16, ragged: 1.5, solid: 0.4, stretch: 3 }) });
  world('steppes', 'great-basin', 'Great Basin',
    ['#1c3424', '#3c604c', '#7c9c7c', '#a8bc94'], ['#d4c49c', '#947450', '#6c5c4c'], ['#0c2c3c', '#3c7c80'],
    [noSea, weather(18, -20, 0.55), green(1.7, { snow: 0.9, snowTemperature: -4, rockiness: 0.6 }), cloud(0.08), air('#d4e0f8', 1, 0.8), { climate: { lapseRate: 52 }, terrain: { mountains: { height: 1.6, sharpness: 0.8 }, saltFlats: { coverage: 0.3 }, dunes: { coverage: 0.05 }, craters: { density: 0 } } }],
    { tones: ['#6c9474', '#94704c', '#e4e0cc'], paint: { salt: '#f8f6f0', saltDirty: '#dcd4c0' } });
  world('arid', 'turkana', 'Turkana',
    ['#243018', '#3c4820', '#7c7434', '#a89454'], ['#b8885c', '#5c3828', '#2c2624'], ['#0c4430', '#48b894'],
    [wet([900, 60, 160]), sea(0.46), land(7, 1.4, 0.7, { shelf: 0.05 }), weather(38, 16, 0.14), green(0.2), cloud(0.08), air('#e8d8c0', 0.9, 1), { terrain: { volcanoes: { count: 60, activity: 0, size: 1.2, height: 1.2, shields: 3 }, saltFlats: { coverage: 0.15 }, dunes: { coverage: 0.08 } } }],
    { tones: ['#2c2420', '#a8784c', '#5c3424'], paint: { volcanicRock: '#221c1a', salt: '#e8e4d8', beach: '#c8b490' }, spots: patches(['#241e1c', '#2c201c', '#8c3c1c'], 10, [4, 11], { strength: 0.85, soft: 0.1, ragged: 1.5, solid: 0.45, stretch: 1.6 }) });
  world('badlands', 'loess', 'Loess Plateau',
    ['#284014', '#44601c', '#8c9028', '#d0ac3c'], ['#e4b43c', '#c48c1c', '#a8742c'], ['#4c3408', '#c49424'],
    [wet([150, 300, 900]), sea(0.08), weather(24, -12, 0.45), green(0.55), cloud(0.14, '#fff4dc'), air('#f0dca8', 1.1, 1.7), sun(5400), { ocean: { optics: { sediment: '#a47408' } }, terrain: { canyons: { strength: 1.1, mesas: 0.45, terraces: 1, strata: 0.5, depth: 1.6 }, dunes: { coverage: 0 }, saltFlats: { coverage: 0 } }, hydrology: { rivers: { liquid: true, density: 2.6, width: 1.7, depth: 1.4 } } }],
    { tones: ['#e4b43c', '#b47c18', '#8c9028'], paint: { strata1: '#a87420', strata2: '#e8b844', strata3: '#c4902c', strata4: '#f4d470', riverBed: '#c49420' } });
  world('salt-flat', 'makgadikgadi', 'Makgadikgadi',
    ['#24340c', '#4c5414', '#b4902c', '#dcb450'], ['#f8f4ea', '#e4d8bc', '#b4a488'], ['#0c3040', '#3c8490'],
    [noSea, weather(34, 8, 0.2), green(0.35), cloud(0.12, '#ffffff'), air('#d8e4f8', 0.9, 0.9), { terrain: { without: ['landBrinePools'], saltFlats: { coverage: 1 }, dunes: { coverage: 0 } }, climate: { orographic: 0.5 } }],
    { tones: ['#fcfaf4', '#ece4cc', '#f8f6ee'], paint: { salt: '#fefdf8', saltDirty: '#ece6d4' }, spots: patches(['#b48c2c', '#4c5c14', '#c49c3c', '#8c6c24'], 12, [1.8, 5.5], { strength: 0.95, soft: 0.3, ragged: 1.5, solid: 0.5, stretch: 2.4 }) });
  world('salt-flat', 'aral', 'Aral Shores',
    ['#2c3424', '#484c34', '#847c58', '#b0a07c'], ['#b4a084', '#84684c', '#6c6058'], ['#08303c', '#548c84'],
    [wet([500, 90, 110]), sea(0.16), weather(24, -20, 0.28), green(0.2), cloud(0.18, '#e8e4dc'), air('#e0dcd4', 1, 1.4), { terrain: { without: ['landBrinePools'], continents: { count: 5, size: 1.5, shelf: 0.08 }, saltFlats: { coverage: 0.7 }, canyons: { strength: 0.1 } }, hydrology: { rivers: { liquid: true, density: 0.8 } } }],
    { tones: ['#f4f2ec', '#8c7458', '#b4a488'], paint: { salt: '#fbf9f3', saltDirty: '#d0c4b2', beach: '#f4f0e6', silt: '#a89880' }, spots: patches(['#8c6c50', '#fbf9f3', '#6c5844', '#d8d0c0'], 12, [4, 11], { strength: 0.75, soft: 0.1, ragged: 1.5, solid: 0.55, stretch: 2.4 }) });
  world('salt-flat', 'lake-eyre', 'Lake Eyre',
    ['#243410', '#3c501c', '#7c8c30', '#c49c48'], ['#d4601c', '#b43c0c', '#8c3818'], ['#0c3c7c', '#28c4c8'],
    [wet([700, 60, 30]), sea(0.14), weather(34, 8, 0.24), green(0.35), cloud(0.14), air('#e0eaff', 0.9, 0.9), { terrain: { without: ['landBrinePools'], saltFlats: { coverage: 0.45 }, dunes: { coverage: 0.4, type: 'linear' }, continents: { shelf: 0.08 } }, hydrology: { rivers: { liquid: true, density: 2.4, width: 1.6 } } }],
    { tones: ['#c4440c', '#f8ece0', '#7c1c08'], paint: { salt: '#fdf6ee', saltDirty: '#f0d0b8', riverBed: '#4c6c24', wet: '#4c6420', beach: '#fcf4ec' }, spots: patches(['#fdf6ee', '#b8380c', '#fdf6ee', '#6c7c28'], 12, [2.5, 8], { strength: 0.85, soft: 0.1, ragged: 1.5, solid: 0.55, stretch: 2.4 }) });
  world('salt-flat', 'dead-sea', 'Dead Sea',
    ['#283418', '#485024', '#807438', '#b49c5c'], ['#d4a868', '#a87440', '#8c6c54'], ['#04384c', '#28c4bc'],
    [wet([900, 40, 35]), sea(0.2), land(8, 1.5, 0.35, { shelf: 0.07, coast: 1.6 }), weather(36, 16, 0.14), green(0.05), cloud(0.08), air('#f0e0c8', 1.1, 1.5), { terrain: { without: ['landBrinePools'], saltFlats: { coverage: 0.8 }, canyons: { strength: 0.9, mesas: 0.5, strata: 0.6 }, mountains: { height: 1.3 } } }],
    { tones: ['#d4a868', '#fbf8f0', '#8c5c34'], paint: { salt: '#fefcf6', saltDirty: '#f0e8d6', beach: '#fefcf6', carbonate: '#b4f0e4' }, spots: patches(['#fefcf6', '#8c5c34', '#fefcf6', '#c48c54'], 10, [3, 8], { strength: 0.85, soft: 0.1, ragged: 1.5, solid: 0.6, stretch: 2.2 }) });

  // ---- Islands and coasts
  world('tundra', 'iceland', 'Iceland',
    ['#1c3808', '#3c6010', '#74a414', '#a8a434'], ['#1c1a1a', '#2c2824', '#3c3a3a'], ['#081830', '#2c8c9c'],
    [sea(0.62), land(4, 1.3, 0.9, { coast: 2.2, shelf: 0.03 }), weather(8, -20, 0.8), green(0.42, { snow: 0.7, snowTemperature: -6, rockiness: 2 }), cloud(0.3), { terrain: { volcanoes: { count: 60, height: 1.3, activity: 0.15 }, glaciers: { amount: 1.6, fjords: 2 }, mountains: { height: 1.3 } }, hydrology: { rivers: { density: 2.2 }, lakes: { enabled: true } } }],
    { tones: ['#6c9c14', '#141210', '#b4582c'], paint: { beach: '#0c0a0a', riverBed: '#5cacb0', ice: '#dce8f0', volcanicRock: '#100e0e', soil: '#1c1816' }, spots: patches(['#f4f8fc', '#141210', '#b45c30', '#f4f8fc', '#141210', '#c8743c'], 12, [3, 9], { strength: 0.92, soft: 0.08, ragged: 1.5, solid: 0.7, stretch: 1.6 }) });
  world('arid', 'socotra', 'Socotra',
    ['#0c2c14', '#1c4420', '#8c8c50', '#d4bc80'], ['#f4e8cc', '#c89c68', '#d4c4a8'], ['#04285c', '#14c4c0'],
    [wet([800, 45, 35]), sea(0.66), land(9, 0.9, 0.85, { shelf: 0.06 }), weather(31, 16, 0.25), green(0.4, { reefs: 1.8 }), cloud(0.1), air('#d8e4f4', 0.95, 0.9), { terrain: { canyons: { strength: 0.6, mesas: 0.9, terraces: 0.3 }, dunes: { coverage: 0.25 }, mountains: { height: 1.3 } } }],
    { tones: ['#e8d4ac', '#a87c50', '#1c3c1c'], paint: { beach: '#fffaee', rockLight: '#f0e8d8' }, spots: patches(['#0c2c10', '#10361a', '#0c2c10', '#c88c50'], 12, [1.5, 3.5], { strength: 0.9, soft: 0.2, ragged: 1.5, solid: 0.7, stretch: 1.6 }) });
  world('archipelago', 'faroes', 'Faroe Isles',
    ['#124014', '#286820', '#58a024', '#90a038'], ['#54504c', '#3c3024', '#2c2c30'], ['#101c24', '#3c6468'],
    [sea(0.68), isles(1, 0.9), land(16, 0.75, 1, { coast: 2.2, shelf: 0.02 }), weather(11, -6, 0.95), green(1.4), cloud(0.22, '#dce0e4', { veil: 0.9, stratocumulus: 1 }), air('#d4dce4', 1.2, 1.6), sun(6000, 1.1), { terrain: { mountains: { height: 2, sharpness: 0.9 }, glaciers: { fjords: 2 } } }],
    { tones: ['#68b028', '#2c2c30', '#1c5018'], paint: { beach: '#1c1c1e', rockDark: '#141416', snow: '#e8ecf0' } });
  world('steppes', 'falklands', 'Falklands',
    ['#2c2c14', '#5c4c24', '#b49c58', '#d8c484'], ['#f0e8d4', '#4c3420', '#8c8c94'], ['#0a1c34', '#447484'],
    [sea(0.66), isles(0.8, 0.5), land(6, 1, 1, { coast: 2.2, shelf: 0.05 }), weather(13, -10, 0.6), green(0.9, { snow: 0.3 }), cloud(0.34, '#e8ecf0', { streaks: 2 }), { terrain: { mountains: { height: 0.6 }, craters: { density: 0 }, volcanoes: { count: 0 } }, climate: { windStrength: 2 } }],
    { tones: ['#d8c484', '#4c3420', '#9c9ca4'], paint: { beach: '#fcf6e8' }, spots: patches(['#4c3420', '#a4a4ac', '#d8c888', '#5c4428'], 12, [2, 7], { strength: 0.75, soft: 0.16, ragged: 1.5, solid: 0.4, stretch: 2.6 }) });
  world('arid', 'lanzarote', 'Lanzarote',
    ['#183018', '#2c4c20', '#6c7c34', '#a89450'], ['#2c2414', '#3c2c04', '#141008'], ['#031c50', '#1c8ca8'],
    [wet([700, 60, 30]), sea(0.56), isles(0.9, 0.7), land(7, 1.1, 0.9, { shelf: 0.02 }), weather(30, 16, 0.2), green(0.12), cloud(0.12, '#fff4e8'), air('#f0ece4', 0.95, 1), sun(5600, 1.3), { terrain: { volcanoes: { count: 110, height: 1.4, size: 1.1, hotspots: 20, chains: 2, activity: 0.05 }, canyons: { strength: 0.1, mesas: 0 } } }],
    { tones: ['#141008', '#6c4404', '#b49454'], paint: { volcanicRock: '#100c08', beach: '#d8b880' }, spots: patches(['#845004', '#0c0a06', '#c89c5c', '#0c0a06', '#84842c', '#5c3404'], 12, [1.5, 4], { strength: 0.85, soft: 0.14, ragged: 1.5, solid: 0.55, stretch: 2.4 }) });
  world('atoll', 'bahamas', 'Bahama Banks',
    ['#0c3820', '#14542c', '#3c8430', '#88a440'], ['#fcf4dc', '#d0b880', '#c8c0b0'], ['#020c3c', '#00d8d4'],
    [sea(0.93), weather(29, 14, 0.7), green(0.6, { reefs: 2.6 }), cloud(0.2), { ocean: { optics: { absorb: [850, 25, 14] } }, terrain: { continents: { shelf: 0.1, count: 9, size: 1.1, fragmentation: 0.9 }, atolls: { density: 0.6 }, islands: { density: 0.5, archipelago: 0.9 }, relief: { oceanDepth: 0.9 } } }],
    { tones: ['#fcf4dc', '#14542c', '#d0b880'], paint: { beach: '#fffaea', carbonate: '#5cf0e4', reef: '#0c9c9c', shallows: '#10e4dc', silt: '#c8f0dc' } });
  world('mediterranean', 'bay-of-fires', 'Bay of Fires',
    ['#102818', '#1c3c28', '#4c5c30', '#948448'], ['#fcf6ea', '#e0600c', '#d86c20'], ['#03204c', '#14c0c4'],
    [sea(0.34), land(12, 1.3, 1, { coast: 2.2, shelf: 0.07 }), weather(22, 2, 0.6), green(0.85, { rockiness: 2 }), cloud(0.22), { ocean: { optics: { absorb: [800, 50, 35] } } }],
    { tones: ['#e8640c', '#fcf6ea', '#1c3c28'], paint: { beach: '#fffcf2', rock: '#e06814', rockDark: '#a43c08', rockLight: '#f8a448' }, spots: patches(['#e05c08', '#f07c10', '#fcf6ea', '#c84c04'], 12, [2, 7], { strength: 0.85, soft: 0.14, ragged: 1.5, solid: 0.6, stretch: 2.2 }) });
  world('tropical', 'kauai', 'Kauai',
    ['#042c14', '#0c4c1c', '#2c7c1c', '#7c9c30'], ['#1c1816', '#a83410', '#5c2c1c'], ['#021248', '#147ca0'],
    [sea(0.44), land(7, 1.3, 0.9, { shelf: 0.015 }), isles(0.6, 0.7), weather(27, 18, 0.8), green(1.05), cloud(0.3), { terrain: { mountains: { height: 2, sharpness: 1, erosion: 1.6 }, canyons: { strength: 0.8, depth: 1.4 } }, hydrology: { rivers: { density: 2 } } }],
    { tones: ['#a83410', '#0c4c1c', '#c85820'], paint: { beach: '#141010', silt: '#3c3430' }, spots: patches(['#b43c10', '#c8541c', '#08341c', '#a8300c'], 12, [2.5, 7], { strength: 0.85, soft: 0.14, ragged: 1.5, solid: 0.45, stretch: 1.6 }) });
  world('swamp', 'wadden', 'Wadden Sea',
    ['#1c3418', '#385420', '#6c8834', '#b4ac74'], ['#ecd8a8', '#8c7050', '#a09488'], ['#123c60', '#68a8ac'],
    [wet([300, 150, 170]), sea(0.44), land(9, 1, 1, { coast: 2.2, shelf: 0.1 }), isles(0.9, 0.9), weather(14, -8, 0.75), green(0.6), cloud(0.36, '#eceef0'), air('#dce4ec', 1.05, 1.3), sun(6000, 1.45), { display: { exposure: 1.1 }, terrain: { mountains: { height: 0.1 }, relief: { hills: 0.4, oceanDepth: 0.12 } }, hydrology: { rivers: { density: 3.2, width: 2 }, lakes: { enabled: true } }, ocean: { optics: { sediment: '#8c7a5c' } } }],
    { tones: ['#8c7c66', '#c8bc9c', '#4c6c2c'], paint: { riverBed: '#4c5454', wet: '#5c5848', silt: '#d4c4a0', shallows: '#c8b48c', beach: '#e8dcbc' }, spots: patches(['#6c5c4c', '#d8ccac', '#54483a', '#5c7c30'], 12, [3, 8], { strength: 0.8, soft: 0.15, ragged: 1.5, solid: 0.5, stretch: 2.6 }) });
  world('mediterranean', 'corsica', 'Corsica',
    ['#0c2418', '#163820', '#3c5428', '#8c7c48'], ['#e4c8a0', '#a84424', '#9c4030'], ['#041064', '#1c84c4'],
    [sea(0.42), land(7, 1.2, 0.9, { coast: 2, shelf: 0.02 }), isles(0.4, 0.5), weather(25, 4, 0.55), green(0.95, { rockiness: 2 }), cloud(0.18), { terrain: { mountains: { height: 1.9, sharpness: 1 } } }],
    { tones: ['#a84424', '#163820', '#d87c4c'], paint: { beach: '#e4d0ac' }, spots: patches(['#b04428', '#c45c34', '#163820', '#8c3420'], 12, [3, 8], { strength: 0.85, soft: 0.12, ragged: 1.5, solid: 0.45, stretch: 1.6 }) });
  world('mediterranean', 'shark-bay', 'Shark Bay',
    ['#34381c', '#5c6428', '#9c9c50', '#d0b470'], ['#e87830', '#c8541c', '#b4683c'], ['#042c6c', '#18c0a8'],
    [sea(0.4), land(8, 1.2, 0.8, { coast: 2.2, shelf: 0.09 }), weather(31, 12, 0.25), green(0.3, { reefs: 1.6 }), cloud(0.08), { terrain: { dunes: { coverage: 0.3 }, mountains: { height: 0.4 } } }],
    { tones: ['#e87830', '#fcf6e6', '#c85c20'], paint: { beach: '#fefaf0', shallows: '#30d0b0', carbonate: '#c8f4e4', silt: '#e8d8b8' }, spots: patches(['#fcf4e4', '#e86c20', '#6c7430', '#fcf4e4'], 12, [2, 6], { strength: 0.85, soft: 0.12, ragged: 1.5, solid: 0.6, stretch: 2.6 }) });
  world('monsoon', 'kimberley', 'Kimberley Tides',
    ['#0c2c1c', '#1c4a28', '#7c8c30', '#c8a448'], ['#e08c4c', '#a8481c', '#8c3c1c'], ['#042c3c', '#30a090'],
    [sea(0.48), land(5, 1.3, 1, { coast: 2.2, shelf: 0.08 }), weather(33, 18, 0.55), green(0.7, { sediment: 2.2 }), cloud(0.22), { ocean: { optics: { sediment: '#5c8c70' } }, hydrology: { rivers: { density: 2.8, width: 2 } }, terrain: { canyons: { strength: 0.7, mesas: 0.6, strata: 0.4 } } }],
    { tones: ['#c4581c', '#1c4a28', '#7c2c14'], paint: { wet: '#1c3c2c', riverBed: '#3c8c7c', soil: '#a8481c' }, spots: patches(['#b4501c', '#1c3c24', '#c86428', '#8c3814'], 12, [3, 8], { strength: 0.8, soft: 0.12, ragged: 1.5, solid: 0.45, stretch: 1.8 }) });
  world('tropical', 'new-caledonia', 'New Caledonia',
    ['#0c2814', '#1c4020', '#4c6428', '#a89448'], ['#f4e4c0', '#c4501c', '#9c3c20'], ['#01104c', '#14d8c8'],
    [sea(0.68), land(4, 1.1, 0.8, { shelf: 0.08, coast: 1.4 }), isles(0.5, 0.8), weather(28, 16, 0.65), green(0.5, { reefs: 2.6 }), cloud(0.2), { ocean: { optics: { absorb: [850, 30, 20] } } }],
    { tones: ['#c4501c', '#1c4020', '#a83c18'], paint: { beach: '#fcf6e4', carbonate: '#a8f4e8' }, spots: patches(['#c8541c', '#b43c10', '#1c3c1c', '#d86424'], 12, [4, 9], { strength: 0.85, soft: 0.1, ragged: 1.5, solid: 0.55, stretch: 1.8 }) });
  world('tropical', 'komodo', 'Komodo',
    ['#34481c', '#6c7024', '#d0a43c', '#e8c468'], ['#e8d4a4', '#a87434', '#7c644c'], ['#023478', '#10c8c0'],
    [sea(0.76), isles(1, 0.9), land(14, 0.65, 1, { coast: 2, shelf: 0.03 }), weather(31, 18, 0.3), green(0.8), cloud(0.12), { terrain: { mountains: { height: 1.6 }, volcanoes: { count: 30 } } }],
    { tones: ['#d0a43c', '#34481c', '#e8c468'], paint: { beach: '#f8ecd0' }, spots: patches(['#e0ac3c', '#3c5420', '#c89030', '#e8c060'], 12, [2, 6], { strength: 0.85, soft: 0.14, ragged: 1.5, solid: 0.5 }) });
  world('highland', 'burren', 'Burren',
    ['#20381c', '#3c5c2c', '#6c8c3c', '#a8a860'], ['#c8c8c0', '#8c8880', '#b4b4ac'], ['#0c2440', '#3c7c90'],
    [sea(0.46), land(5, 1.2, 0.9, { coast: 1.8 }), weather(15, -6, 0.8), green(0.5, { rockiness: 2 }), cloud(0.34), air('#d4e0f0', 1, 1.1), { terrain: { canyons: { strength: 0.5, terraces: 1, strata: 0.5, mesas: 0.6 } } }],
    { tones: ['#c8c8c0', '#5c7c34', '#a8a89c'], paint: { rock: '#c4c4bc', rockLight: '#dcdcd4', strata1: '#9c9c94', strata2: '#d0d0c8', strata3: '#b0b0a8', strata4: '#e4e4dc' }, spots: patches(['#c8c8c0', '#d4d4cc', '#a0a098', '#3c5c2c'], 12, [3, 9], { strength: 0.85, soft: 0.12, ragged: 1.5, solid: 0.6, stretch: 1.6 }) });
  world('mediterranean', 'musandam', 'Musandam',
    ['#34381c', '#54582c', '#8c8448', '#c0a468'], ['#d8ac74', '#b07c48', '#94705c'], ['#022c44', '#14909c'],
    [sea(0.52), land(5, 1.1, 1, { coast: 2.2, shelf: 0.012 }), weather(36, 18, 0.12), green(0.04, { rockiness: 2 }), cloud(0.04), air('#f4e0c4', 0.95, 1.1), { terrain: { mountains: { height: 2.2, sharpness: 1, erosion: 1.8 }, canyons: { strength: 0.9, strata: 0.4 }, dunes: { coverage: 0 } } }],
    { tones: ['#b4884c', '#7c5c44', '#e0bc84'] });
  world('archipelago', 'hebrides', 'Hebrides',
    ['#243818', '#3c5c20', '#9cac3c', '#e0c84c'], ['#fcf8ec', '#4c3424', '#74747c'], ['#06183c', '#20bcb4'],
    [sea(0.76), isles(1, 0.75), land(12, 0.75, 1, { coast: 2.2, shelf: 0.07 }), weather(13, -2, 0.8), green(0.9, { reefs: 1.4 }), cloud(0.38, '#f0f4f8'), air('#d4e4f4', 1.1, 1.3)],
    { tones: ['#e0c84c', '#4c3424', '#9cac3c'], paint: { beach: '#fefcf4', carbonate: '#b8f0e8' }, spots: patches(['#4c3424', '#d8c440', '#fcf6e4', '#5c3c2c'], 12, [2, 5], { strength: 0.8, soft: 0.15, ragged: 1.5, solid: 0.5, stretch: 2 }) });
  // ---- Mountains
  world('steppes', 'patagonia', 'Patagonia',
    ['#1c3420', '#3c5428', '#c4a456', '#dcc47c'], ['#c8b490', '#8c7458', '#74747c'], ['#0c2c48', '#28c0c4'],
    [sea(0.24), weather(14, -26, 0.4), green(0.7, { snow: 1.1, snowTemperature: -2 }), cloud(0.24, '#ffffff', { streaks: 2 }), { terrain: { mountains: { height: 1.8, sharpness: 1 }, glaciers: { amount: 1.8, fjords: 1.5 } }, hydrology: { lakes: { enabled: true }, rivers: { density: 1.4 } }, ocean: { optics: { absorb: [800, 40, 30] } } }],
    { tones: ['#c4a456', '#f0f4f8', '#3c5428'], spots: patches(['#eef4f8', '#d0b064', '#2c4424', '#e4ecf4'], 12, [2, 7], { strength: 0.9, soft: 0.1, ragged: 1.5, solid: 0.6, stretch: 1.8 }) });
  world('alpine', 'himalaya', 'Himalaya',
    ['#082c18', '#0c4420', '#3c7c30', '#b09454'], ['#c8aa80', '#8c6c48', '#5c5660'], ['#0c3048', '#2c8ca0'],
    [sea(0.12), weather(20, -32, 0.65), green(1.2, { snow: 1.5, snowTemperature: 4 }), cloud(0.24), { climate: { lapseRate: 56 }, terrain: { heightScale: 0.01, mountains: { height: 1.9, sharpness: 1 }, glaciers: { amount: 1.8 } } }],
    { tones: ['#f4f8fc', '#0c4420', '#b09454'], spots: patches(['#b89c68', '#0c4420', '#b89c68'], 8, [6, 12], { strength: 0.8, soft: 0.2, ragged: 1.5, solid: 0.4 }) });
  world('highland', 'kamchatka', 'Kamchatka',
    ['#103410', '#2c5c14', '#6c9c1c', '#a8a434'], ['#2c2826', '#6c4c34', '#44403e'], ['#081c30', '#2c7c8c'],
    [sea(0.42), land(4, 1.2, 0.9, { coast: 1.8 }), weather(15, -24, 0.7), green(1.1, { snow: 0.6, snowTemperature: -8 }), cloud(0.22), air('#d4e0f4', 1, 1), { terrain: { volcanoes: { count: 90, height: 1.9, size: 1.2, hotspots: 18, chains: 2, activity: 0.15 }, mountains: { height: 1.5 } } }],
    { tones: ['#6c9c1c', '#2c2826', '#c8602c'], paint: { volcanicRock: '#24201e', riverBed: '#b4702c' }, spots: patches(['#1c1816', '#c4581c', '#f0f4f4', '#242020', '#1c1816'], 12, [3, 8], { strength: 0.92, soft: 0.1, ragged: 1.5, solid: 0.65, stretch: 1.6 }) });
  world('highland', 'gran-sabana', 'Gran Sabana',
    ['#10482c', '#226c24', '#a8ac38', '#dcbc48'], ['#d89468', '#9c5c3c', '#3c3430'], ['#0a0503', '#3c200c'],
    [wet([120, 260, 500]), sea(0.12), weather(29, 16, 0.85), green(1), cloud(0.32, '#ffffff', { cumulus: 2 }), air('#d4e4f0', 1, 1.2), sun(5900, 1.4), { display: { exposure: 1.1 }, terrain: { canyons: { strength: 0.9, mesas: 1, terraces: 0.2, strata: 0.8, depth: 1.6 }, mountains: { height: 0.8 } }, hydrology: { rivers: { liquid: true, density: 2.2 } } }],
    { tones: ['#b4ac38', '#2c7028', '#74645c'], paint: { strata1: '#2c2624', strata2: '#6c5c50', strata3: '#3c3430', strata4: '#8c7c6c', rock: '#4c4440', rockDark: '#1c1816' }, spots: patches(['#3c3634', '#2c2826', '#14381c', '#4c4440'], 12, [2.5, 6], { strength: 0.95, soft: 0.03, ragged: 1.2, solid: 0.8, stretch: 1.4 }) });
  world('alpine', 'southern-alps', 'Southern Alps',
    ['#062c20', '#0c4428', '#a8983c', '#d0ba64'], ['#c0b8a4', '#74644c', '#5c6068'], ['#041c44', '#20c4d4'],
    [sea(0.58), land(2, 1.2, 0.85, { coast: 1.8, shelf: 0.02 }), weather(16, -18, 0.8), green(1.2, { snow: 1.1, snowTemperature: 0 }), cloud(0.22), { climate: { lapseRate: 54 }, terrain: { mountains: { height: 2, sharpness: 0.9 }, glaciers: { amount: 1.6 } }, hydrology: { lakes: { enabled: true } } }],
    { tones: ['#a8983c', '#0c4428', '#f4f8fc'] });
  world('alpine', 'karakoram', 'Karakoram',
    ['#1c2818', '#34402c', '#6c6c4c', '#9c947c'], ['#9c948c', '#5c544c', '#34302e'], ['#0c2434', '#3c7088'],
    [noSea, weather(6, -40, 0.4), green(0.1, { snow: 1.1, snowTemperature: 0, rockiness: 2 }), cloud(0.12), { terrain: { mountains: { height: 2.2, sharpness: 1 }, glaciers: { amount: 2, fjords: 1 } } }],
    { tones: ['#34302e', '#f0f4f8', '#6c645c'], paint: { snow: '#f4f8fc', ice: '#cce4f0', rockDark: '#1c1a18' } });
  world('highland', 'hindu-kush', 'Hindu Kush',
    ['#0c3c10', '#1c6018', '#4c9c20', '#a8ac44'], ['#c89c6c', '#9c7048', '#7c6454'], ['#0c3c50', '#34a4b4'],
    [noSea, weather(26, -16, 0.45), green(0.85, { snow: 0.9, snowTemperature: -6, rockiness: 1.6 }), cloud(0.06), air('#dce4f4', 1, 1), { climate: { lapseRate: 48 }, terrain: { mountains: { height: 1.9, sharpness: 0.9, erosion: 1.7 }, canyons: { strength: 0.9, depth: 1.5 } }, hydrology: { rivers: { liquid: true, density: 3.2, width: 2, depth: 2 } } }],
    { tones: ['#9c7048', '#6c5c50', '#d8bc84'], paint: { riverBed: '#3c9414', wet: '#1c6c0c' } });
  world('highland', 'issyk-kul', 'Issyk-Kul',
    ['#14341c', '#24502c', '#748c34', '#c8a854'], ['#e0a878', '#b4502c', '#8c6c60'], ['#041468', '#1c6cc8'],
    [wet([700, 70, 25]), sea(0.2), land(9, 1.4, 0.5, { shelf: 0.03 }), weather(18, -24, 0.4), green(0.55, { snow: 1.1, snowTemperature: -2 }), cloud(0.14), air('#d4e0f8', 1, 0.9), { climate: { lapseRate: 50 }, terrain: { mountains: { height: 1.8 }, canyons: { strength: 0.6, strata: 0.7 } } }],
    { tones: ['#b4502c', '#f4f8fc', '#748c34'], paint: { strata1: '#8c3418', strata2: '#c8603c', beach: '#d8c8a8' } });

  // ---- Forests, grass and wetlands
  world('savannah', 'serengeti', 'Serengeti',
    ['#1c2808', '#34480c', '#d4a030', '#eac45c'], ['#d89c50', '#9c4c1c', '#847060'], ['#0c2c34', '#5c8c6c'],
    [sea(0.03), weather(29, 14, 0.45), green(1.1, { variation: 2.4 }), cloud(0.2, '#fff8ec'), sun(5000), air('#f4e4c8', 1, 1.3), { hydrology: { rivers: { liquid: true, density: 2.2, width: 1.3 }, lakes: { enabled: true } } }],
    { tones: ['#d4a030', '#34480c', '#b46c24'] });
  world('swamp', 'pantanal', 'Pantanal',
    ['#0c3010', '#1c5018', '#62a020', '#b4b43c'], ['#c8a468', '#6c4c24', '#74644c'], ['#041c1c', '#1c6454'],
    [wet([500, 120, 180]), sea(0.24), land(18, 0.8, 1, { coast: 2.2, shelf: 0.03 }), isles(1, 0.2), weather(31, 18, 0.85), green(1.3), cloud(0.2), { terrain: { mountains: { height: 0.05 }, relief: { hills: 0.3, roughness: 2 } }, hydrology: { rivers: { density: 3.2, width: 1.6 }, lakes: { enabled: true, minCells: 1 } } }],
    { tones: ['#62a020', '#0c3010', '#c8b448'], spots: patches(['#b8b440', '#0c3010', '#b8b440', '#1c4c18'], 12, [2, 6], { strength: 0.8, soft: 0.14, ragged: 1.5, solid: 0.5 }) });
  world('jungle', 'rio-negro', 'Rio Negro',
    ['#042014', '#08341c', '#1c5424', '#5c7c30'], ['#f4ecd4', '#8c4c24', '#5c4c3c'], ['#040100', '#2c1404'],
    [wet([60, 200, 600]), sea(0.4), land(8, 1.1, 0.9, { shelf: 0.07 }), weather(29, 18, 0.95), green(1.8), cloud(0.32), { hydrology: { rivers: { density: 2.6, width: 2, depth: 1.5 } }, ocean: { optics: { sediment: '#2c1404' } } }],
    { tones: ['#08341c', '#042014', '#c8c0a0'], paint: { riverBed: '#f4ecd4', beach: '#fcf4dc', silt: '#5c3c1c' }, spots: patches(['#e8e0c4', '#0c3c1c'], 12, [1, 3.5], { strength: 0.85, soft: 0.12, ragged: 1.5, solid: 0.65, stretch: 2.4 }) });
  world('savannah', 'caatinga', 'Caatinga',
    ['#4c443c', '#746c64', '#bcb4a8', '#e4e0d8'], ['#c46830', '#943808', '#8c7064'], ['#0c2c3c', '#3c7c80'],
    [noSea, weather(34, 18, 0.5), green(2, { variation: 2.4, rockiness: 0.4 }), cloud(0.1), air('#e8eaf0', 0.95, 1)],
    { tones: ['#d8d4cc', '#a8440c', '#746c64'] });
  world('mediterranean', 'fynbos', 'Cape Fynbos',
    ['#24342c', '#4c6454', '#8c9c7c', '#b4946c'], ['#f8f4e8', '#a85c34', '#8c847c'], ['#04204c', '#1c7c94'],
    [sea(0.27), land(9, 1.25, 0.85, { coast: 1.8 }), weather(20, 6, 0.55), green(1), cloud(0.22), { terrain: { mountains: { height: 1.6, sharpness: 0.9 } } }],
    { tones: ['#8c9c7c', '#b4643c', '#f4f0e4'], paint: { beach: '#fffcf4' }, spots: patches(['#a85c34', '#9cac8c', '#f8f4e8', '#4c6454'], 12, [2, 6], { strength: 0.8, soft: 0.4, ragged: 1.5, solid: 0.2, stretch: 2.2 }) });
  world('prairie', 'black-earth', 'Black Earth',
    ['#14200c', '#2c3c10', '#5c7c1c', '#d8a820'], ['#5c4c38', '#160f0a', '#5c5450'], ['#0c2438', '#3c6c7c'],
    [sea(0.12), weather(22, -8, 0.55), green(0.65), cloud(0.2), { hydrology: { rivers: { density: 1.8 }, lakes: { enabled: true } } }],
    { tones: ['#160f0a', '#d8a820', '#2c3c10'], spots: patches(['#120c08', '#b89428', '#120c08', '#a88830', '#1c140e'], 12, [2, 6], { strength: 0.9, soft: 0.3, ragged: 1.5, solid: 0.35, stretch: 2.2 }) });
  world('boreal', 'canadian-shield', 'Canadian Shield',
    ['#0c1c14', '#14301c', '#3c5434', '#8c7c44'], ['#b4a894', '#6c5448', '#9c948c'], ['#041838', '#2c5c84'],
    [sea(0.3), land(20, 0.8, 1, { coast: 2.2, shelf: 0.02 }), weather(13, -30, 0.65), green(1.2), cloud(0.22), { hydrology: { rivers: { density: 3.2, width: 1.5 }, lakes: { enabled: true, minCells: 1 } }, terrain: { relief: { roughness: 2 } } }],
    { tones: ['#9c948c', '#14301c', '#8c7c44'], spots: patches(['#a8a098', '#8c847c', '#14301c'], 12, [2, 5.5], { strength: 0.75, soft: 0.14, ragged: 1.5, solid: 0.45, stretch: 2 }) });
  world('tundra', 'lena-delta', 'Lena Delta',
    ['#2c2c10', '#4c4414', '#8c6c1c', '#b4702c'], ['#a89478', '#6c3c20', '#5c5450'], ['#062430', '#2c6c74'],
    [sea(0.36), land(6, 1.3, 0.9, { shelf: 0.06 }), weather(9, -30, 0.6), green(1.1, { snow: 0.4 }), cloud(0.26), { hydrology: { rivers: { density: 3.2, width: 2, depth: 1.4 }, lakes: { enabled: true } }, terrain: { mountains: { height: 0.15 }, relief: { hills: 0.3 } } }],
    { tones: ['#a85c20', '#5c5414', '#062430'], spots: patches(['#a85420', '#5c5418', '#b4742c', '#4c3c10'], 12, [3, 9], { strength: 0.8, soft: 0.14, ragged: 1.5, solid: 0.45, stretch: 1.8 }) });
  world('forest', 'plitvice', 'Plitvice Lakes',
    ['#0c3010', '#1c5418', '#4c8c20', '#a8b43c'], ['#e8e0c8', '#8c7450', '#a8a090'], ['#043c44', '#14d4bc'],
    [wet([800, 40, 80]), sea(0.24), land(14, 0.9, 1, { coast: 2, shelf: 0.05 }), weather(20, -6, 0.8), green(1.8), cloud(0.2), { hydrology: { rivers: { density: 2.6, width: 1.6 }, lakes: { enabled: true, minCells: 1 } }, terrain: { canyons: { strength: 0.7, terraces: 0.5 } } }],
    { tones: ['#1c5418', '#d8d4b8', '#0c3010'], paint: { beach: '#f4f0dc', riverBed: '#2cc4b4', wet: '#147464' } });
  world('forest', 'jiuzhaigou', 'Jiuzhaigou',
    ['#14301c', '#a83c0c', '#d88c10', '#c8b430'], ['#e4d8bc', '#7c5434', '#8c8478'], ['#045060', '#14e0c8'],
    [wet([850, 30, 60]), sea(0.3), land(6, 1.3, 0.8, { coast: 2, shelf: 0.06 }), weather(16, -12, 0.75), green(1.7), cloud(0.12), { hydrology: { rivers: { density: 2.8, width: 1.8 }, lakes: { enabled: true, minCells: 1 } }, terrain: { mountains: { height: 1.4 }, canyons: { strength: 0.8 } } }],
    { tones: ['#a83c0c', '#d88c10', '#14382c'], paint: { temperate: '#b84c10', boreal: '#14301c', shrub: '#8c2c08', beach: '#f4ecd8', riverBed: '#1cd4c0', wet: '#148c74' } });
  world('monsoon', 'deccan', 'Deccan',
    ['#1c4008', '#3c7c14', '#7cc81c', '#b4d434'], ['#2c2418', '#0c0a08', '#18161a'], ['#1c1c0c', '#5c6c34'],
    [sea(0.26), sun(6100, 1.4), weather(30, 18, 0.9), green(0.6, { sediment: 2, variation: 2.2, rockiness: 1.6 }), cloud(0.14, '#ffffff', { cyclones: 0.4 }), { terrain: { canyons: { strength: 0.9, mesas: 1, terraces: 0.8, strata: 0.6 } } }],
    { tones: ['#0c0a08', '#7cc81c', '#2c1c10'], paint: { strata1: '#100c08', strata2: '#2c2418', strata3: '#181008', strata4: '#4c3c28' } });
  world('monsoon', 'kakadu', 'Kakadu',
    ['#143014', '#3c6020', '#84ac2c', '#c8c050'], ['#e4d4ac', '#8c5830', '#c8682c'], ['#081c1c', '#3c7c70'],
    [wet([300, 150, 250]), sea(0.22), land(4, 1.5, 0.7, { shelf: 0.07 }), weather(32, 18, 0.75), green(1.25), cloud(0.18, '#ffffff', { cyclones: 0.2, hurricanes: 0, cumulus: 2 }), { hydrology: { rivers: { density: 3, width: 1.8 }, lakes: { enabled: true, minCells: 1 } }, terrain: { canyons: { strength: 0.9, mesas: 1, strata: 0.8 } } }],
    { tones: ['#84ac2c', '#143014', '#e4dcc0'], paint: { wet: '#2c6c4c', riverBed: '#b4c8b0' }, spots: patches(['#c05414', '#a84014', '#d8d8c0', '#1c4418'], 12, [1.5, 5], { strength: 0.9, soft: 0.08, ragged: 1.5, solid: 0.65, stretch: 3.4 }) });
  world('mediterranean', 'andalusia', 'Andalusia',
    ['#3c4c2c', '#6c7c54', '#a4ac84', '#e4c47c'], ['#f4e8cc', '#c8641c', '#e4dcd0'], ['#03285c', '#2c94a4'],
    [sea(0.3), weather(30, 8, 0.35), green(0.6), cloud(0.08), sun(5500, 1.1), air('#e4ecf8', 0.95, 0.9)],
    { tones: ['#f4e8cc', '#c8641c', '#8c9c74'], spots: patches(['#d4701c', '#f8f0d8', '#e8c048', '#6c7c50'], 12, [2, 6], { strength: 0.8, soft: 0.14, ragged: 1.5, solid: 0.5, stretch: 1.8 }) });
  world('jungle', 'yucatan', 'Yucatán',
    ['#0c2c10', '#14441c', '#2c6424', '#6c8c2c'], ['#fcf4dc', '#a87c50', '#d8d0c0'], ['#02205c', '#14d0c4'],
    [wet([850, 30, 30]), sea(0.56), land(3, 1.4, 0.7, { shelf: 0.08, coast: 1.4 }), weather(31, 20, 0.8), green(1.6), cloud(0.2), { terrain: { mountains: { height: 0.1 }, relief: { hills: 0.3 } }, hydrology: { lakes: { enabled: true, minCells: 1 } } }],
    { tones: ['#14441c', '#d8d0a8', '#0c2c10'], paint: { beach: '#fffaea', carbonate: '#a8f4e8' } });
  world('swamp', 'everglades', 'Everglades',
    ['#0c2410', '#1c3c18', '#8c8c24', '#d4a83c'], ['#d8cca8', '#5c4428', '#8c8478'], ['#060c06', '#34401c'],
    [wet([150, 200, 500]), sea(0.2), land(3, 1.5, 0.6, { shelf: 0.08 }), weather(31, 18, 0.8), green(1.1), cloud(0.28, '#ffffff', { cumulus: 2.2 }), { terrain: { mountains: { height: 0.05 }, relief: { hills: 0.2 } }, hydrology: { rivers: { density: 3.2, width: 2 }, lakes: { enabled: true, minCells: 1 } } }],
    { tones: ['#d4a83c', '#1c3c18', '#b4902c'], spots: patches(['#102c14', '#d8ac3c', '#102c14', '#102c14'], 12, [1.2, 3.5], { strength: 0.85, soft: 0.14, ragged: 1.4, solid: 0.55, stretch: 4 }) });
  world('boreal', 'tierra-del-fuego', 'Tierra del Fuego',
    ['#2c1c04', '#8c4c04', '#a8801c', '#c89c48'], ['#a89878', '#5c4414', '#5c584c'], ['#041428', '#1c4c5c'],
    [sea(0.55), land(4, 1.3, 1, { coast: 2.2, shelf: 0.015 }), weather(9, -16, 0.7), green(1.2, { snow: 0.65 }), cloud(0.28), { terrain: { mountains: { height: 1.6 }, glaciers: { amount: 1.8, fjords: 2 } } }],
    { tones: ['#a8580c', '#c89c48', '#f0f4f8'] });

  // ---- Ice and the far ends
  world('arctic', 'svalbard', 'Svalbard',
    ['#24281c', '#3c3c28', '#6c5c3c', '#9c8c64'], ['#a08c68', '#5c4828', '#46463c'], ['#03142c', '#1c5468'],
    [sea(0.5), land(6, 1, 0.9, { coast: 1.8 }), weather(0, -22, 0.5), green(0.4, { snow: 0.5, snowTemperature: -6, seaIce: 0.6 }), cloud(0.18), sun(5600, 1.1), { terrain: { mountains: { height: 1.7, sharpness: 1 }, glaciers: { amount: 2, fjords: 2 } } }],
    { tones: ['#6c5430', '#f0f6fa', '#46463c'], paint: { ice: '#d4eaf4', snow: '#f4f8fc' } });
  world('arctic', 'baffin', 'Baffin Islands',
    ['#2c2c1c', '#4c4428', '#7c6c40', '#a49064'], ['#b0a070', '#6c5424', '#58543c'], ['#020c28', '#0c3c60'],
    [sea(0.56), land(20, 0.65, 1, { coast: 2.2 }), isles(1, 0.8), weather(-10, -36, 0.4), green(0.35, { snow: 0.35, snowTemperature: -14, seaIce: 1.8 }), cloud(0.08)],
    { tones: ['#7c6028', '#e4eef4', '#4c4428'] });
  world('snow', 'lapland', 'Lapland',
    ['#0c1c20', '#1c3434', '#5c6c5c', '#a4a494'], ['#9c8c80', '#4c3c34', '#5c5c64'], ['#061428', '#2c4c6c'],
    [sea(0.2), weather(-6, -30, 0.6), green(1.8, { snow: 1, snowTemperature: -4 }), cloud(0.14), sun(5500, 1.15), air('#d0e0fc', 1, 0.9), { hydrology: { rivers: { density: 2, liquid: true }, lakes: { enabled: true } } }],
    { tones: ['#1c3434', '#f4f0ec', '#0c1c20'] });
  world('arctic', 'south-georgia', 'South Georgia',
    ['#1c2c14', '#34481c', '#8c8c34', '#b4a454'], ['#2c2a28', '#3c3428', '#5c5c60'], ['#02122c', '#0c4c5c'],
    [sea(0.72), land(3, 1.1, 0.8, { coast: 1.8 }), isles(0.5, 0.6), weather(5, -10, 0.85), green(1.2, { snow: 1.3, snowTemperature: 0, seaIce: 0.3 }), cloud(0.32), { terrain: { mountains: { height: 1.8, sharpness: 1 }, glaciers: { amount: 2, fjords: 2 } } }],
    { tones: ['#8c8c34', '#f4f8fc', '#1c1c1c'], paint: { beach: '#141414' } });
  world('tundra', 'kerguelen', 'Kerguelen',
    ['#34300c', '#5c5410', '#a89418', '#c4a834'], ['#5c544c', '#3c2c20', '#34302e'], ['#141c24', '#44606c'],
    [sea(0.42), land(8, 1.25, 1, { coast: 2.2, shelf: 0.02 }), isles(0.8, 0.6), weather(7, -6, 0.85), green(0.9, { snow: 0.4, rockiness: 2 }), cloud(0.42, '#d8dce0', { streaks: 2 }), { climate: { windStrength: 2.2 }, terrain: { glaciers: { fjords: 2 } } }],
    { tones: ['#a89418', '#3c2c20', '#34302e'] });
  world('boreal', 'baikal', 'Lake Baikal',
    ['#102018', '#1c3428', '#44583c', '#b49454'], ['#c4b8a4', '#7c6450', '#5c5c60'], ['#021434', '#14749c'],
    [wet([900, 90, 30]), sea(0.36), land(6, 1.4, 0.5, { shelf: 0.014 }), weather(10, -24, 0.4), green(1.5, { snow: 0.65, snowTemperature: -9, seaIce: 0.25 }), cloud(0.06), air('#d0e0fc', 1, 0.8), { terrain: { mountains: { height: 1.5, sharpness: 0.9 }, glaciers: { amount: 0.4 } } }],
    { tones: ['#1c3428', '#f4f8fc', '#b49454'], paint: { ice: '#3c7cb0', snow: '#f4f8fc' } });
  world('arctic', 'antarctic-peninsula', 'Antarctic Peninsula',
    ['#14180c', '#242c14', '#3c4c24', '#6c6c4c'], ['#44423e', '#2a2824', '#1e1e1c'], ['#010c28', '#0c3c64'],
    [sea(0.62), land(5, 1, 1, { coast: 2.2 }), isles(0.8, 0.8), weather(-2, -30, 0.5), green(0, { snow: 0.55, snowTemperature: -12, seaIce: 0.8, rockiness: 2 }), cloud(0.14), { terrain: { mountains: { height: 2, sharpness: 1 } } }],
    { tones: ['#1c1c1c', '#f4f8fc', '#0c3c64'], paint: { sand: '#3c3a38', soil: '#2c2a28', rock: '#2c2a2a', rockDark: '#121214' } });
})();
