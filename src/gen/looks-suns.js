// Other suns and skies: habitable worlds shaped by their star, air, orbit and company.
// world() and its settings are described in looks-living.js.
(function () {
  'use strict';
  const { world: build, section, sea, land, isles, weather, cloud, sun, green, ring, patches } = window.WS.gen.lookKit.living;
  section('skies');

  /** air of one clean colour: `scatter` is its optical depth in red, green and blue, `dust` the haze hanging in it.  No ozone
   *  and no blue hour, so that a warm limb stays warm and does not turn lilac */
  const glow = (scatter, dust, dustColour, thickness = 2.4) => ({ atmosphere: {
    preset: 'earth', tint: [1, 1, 1], density: 1, haziness: 1, rayleigh: { tau: scatter }, aerosol: { tau: dust, albedo: dustColour },
    absorption: { tau: [0, 0, 0] }, limb: { thickness, glow: 0.6 }, twilight: { blueHour: 0, reddening: 1 },
  } });
  const PEACH = glow([0.085, 0.055, 0.03], 0.07, [0.98, 0.84, 0.7]);
  const AMBER = glow([0.11, 0.06, 0.012], 0.09, [0.97, 0.8, 0.5], 2.6);
  const GOLD = glow([0.09, 0.08, 0.02], 0.05, [0.98, 0.9, 0.6]);
  const JADE = glow([0.035, 0.12, 0.06], 0.05, [0.8, 0.97, 0.82]);
  const TEAL = glow([0.015, 0.11, 0.13], 0.03, [0.85, 0.97, 0.97]);
  const COBALT = glow([0.012, 0.05, 0.3], 0.01, [0.9, 0.9, 0.95], 2.8);
  const PEARL = glow([0.09, 0.1, 0.11], 0.14, [0.96, 0.96, 0.96], 3);
  const DUSTY = glow([0.07, 0.055, 0.042], 0.13, [0.93, 0.8, 0.64], 2.2);
  const CLEAR = glow([0.026, 0.088, 0.2], 0.022, [0.92, 0.94, 0.96], 2);

  /** the world as a moon of a giant: `look` is one of the giant's looks, `position` where the moon stands on its orbit (0 leaves
   *  the giant full) and `orbit` how near it is in giant radii.  A giant's auroras are violet and its rings cross the view: off */
  const moonOf = (typeId, look, position = 32, orbit = 3.5, seed = 3) => ({ system: {
    giant: { enabled: true, typeId, seed, overrides: Object.assign({ 'gas.aurora.intensity': 0, 'gas.rings.enabled': false }, look && { look }) },
    moon: { orbit }, position,
  } });
  /** a wide second star, far enough round from the first to show beyond the lit world */
  const companion = (temperature, offsetAz, offsetEl, angularRadius, intensity) => ({
    camera: { distance: 4.4 }, star2: { visible: true, offsetAz, offsetEl, angularRadius, temperature, intensity },
  });
  /** polar curtains: the main colour, the lower and upper fringes, brightness, distance from the pole and breadth */
  const lights = (color, color2, color3, intensity, latitude, width) => ({ aurora: { color, color2, color3, intensity, latitude, width } });

  const blend = (a, b, t) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t)
    .toString(16).padStart(2, '0')).join('');

  // Unless a look says otherwise it has clean azure air (a tidally locked world keeps the warm air of its type), and its
  // aurora has an amber lower fringe and a teal upper one: never a violet one.
  const world = (type, id, name, leaf, earth, water, sets = [], more) => build(type, id, name, leaf, earth, water,
    // lakes have a bed colour of their own, which the three families leave bright blue: match it to the sea.  An eyeball is
    // seen face on, where a trench, a ridge or a narrow range can show as a drawn line across the eye
    [type === 'tidally-locked' ? {} : CLEAR, type === 'eyeball' ? { terrain: { tectonics: { trenches: 0, ridges: 0, mountains: 0, oldOrogens: 0 } } } : {}, { aurora: { color2: '#ff9a3c', color3: '#2cd8c0' }, surface: { palette: { lakeBed: blend(water[0], water[1], 0.4) } } }, ...sets], more);

  // ---- Leaves under other suns
  world('forest', 'sapphire-forests', 'Sapphire Forests',
    ['#081e78', '#1240c0', '#3a74e4', '#a8c4ec'], ['#fbe4b4', '#c08448', '#a08c74'], ['#01140c', '#128c64'],
    [sea(0.3), land(7, 1.35, 0.85), weather(27, -18, 0.6), green(1.25), cloud(0.24), sun(6600, 1.05), glow([0.06, 0.09, 0.15], 0.07, [0.95, 0.96, 0.98], 2.2)]);
  world('highland', 'verdigris-heights', 'Verdigris Heights',
    ['#2c7464', '#58a890', '#98d4bc', '#d8f0dc'], ['#4c4640', '#241e1a', '#2e2e32'], ['#041c2c', '#2cb0bc'],
    [sea(0.18), weather(20, -28, 0.62), green(1.25), cloud(0.2), sun(6800), { terrain: { mountains: { height: 1.5 } }, hydrology: { lakes: { enabled: true } } }]);
  world('swamp', 'black-reeds', 'Black Reed Marsh',
    ['#050608', '#121310', '#c8981c', '#f0c850'], ['#d0a860', '#503010', '#4c4034'], ['#100a04', '#6c5418'],
    [sea(0.42), weather(27, 2, 0.85), green(1.25), cloud(0.24), sun(4700, 1.2), { hydrology: { rivers: { density: 2.8, width: 1.6 }, lakes: { enabled: true } } }]);
  world('boreal', 'rust-taiga', 'Rust Taiga',
    ['#4a0c02', '#8c2408', '#b45c18', '#d4a468'], ['#c4b4a4', '#6c5040', '#68666a'], ['#020c28', '#1c4c74'],
    [sea(0.3), weather(12, -32, 0.66), green(1.35, { snow: 1.1 }), cloud(0.28), sun(4400), { hydrology: { lakes: { enabled: true } } }]);
  world('mediterranean', 'mahogany-coasts', 'Mahogany Coasts',
    ['#341c04', '#5c340a', '#9c6018', '#d4a862'], ['#fbf0d8', '#d4b080', '#e4d8c4'], ['#02301c', '#3cac70'],
    [sea(0.54), isles(0.8), weather(27, -4, 0.55), green(1.2), cloud(0.3), sun(4100, 1.2), glow([0.085, 0.066, 0.036], 0.05, [0.97, 0.87, 0.68])]);
  world('savannah', 'peacock-savanna', 'Peacock Savanna',
    ['#03342c', '#07604e', '#d87a18', '#f4a632'], ['#e8b474', '#98401a', '#6c4a3c'], ['#020a28', '#185880'],
    [sea(0.24), weather(30, 4, 0.52), green(1.35), cloud(0.22), sun(5100)]);
  world('super-earth', 'bone-forests', 'Bone Forests',
    ['#ccc6b4', '#e4deca', '#f4f0dc', '#fffcec'], ['#5c3c2c', '#220e06', '#2a1e1a'], ['#01180e', '#148460'],
    [sea(0.48), weather(24, -20, 0.72), green(1.7, { rockiness: 0.4 }), cloud(0.18, '#fff4e4'), sun(4900, 1.1)]);
  world('alpine', 'lichen-peaks', 'Lichen Peaks',
    ['#7c3002', '#c8580a', '#ee8a12', '#f6ba3a'], ['#8c847c', '#48403c', '#56565e'], ['#021c38', '#2494ac'],
    [sea(0.24), weather(19, -30, 0.62), green(1.5, { snow: 0.9 }), cloud(0.22), sun(4700), { terrain: { mountains: { height: 0.9, sharpness: 0.35 } } }]);
  world('steppes', 'blue-clay', 'Blue Clay Steppe',
    ['#4c2008', '#84421a', '#c8742a', '#e4a45a'], ['#6c8498', '#30465c', '#506274'], ['#041830', '#2c6c80'],
    [sea(0.28), weather(18, -28, 0.4), green(0.7), cloud(0.24), sun(4900)]);
  world('archipelago', 'tangerine-isles', 'Tangerine Isles',
    ['#9c3400', '#e06004', '#fc9012', '#fcc250'], ['#f6eeda', '#a87e58', '#8c8078'], ['#02143c', '#14949c'],
    [sea(0.72), isles(0.95, 0.65), land(10, 0.9, 0.9), weather(26, 4, 0.6), green(1.4), cloud(0.24), sun(4700)]);
  world('jungle', 'slate-canopy', 'Slate Canopy',
    ['#0c2c34', '#183c44', '#386468', '#7c9c90'], ['#e8bc4c', '#a4700c', '#5c4c34'], ['#041c1c', '#14585c'],
    [sea(0.28), weather(29, 8, 0.8), green(0.8), cloud(0.26), sun(5600, 1.2), { aurora: { intensity: 2, color: '#40ffa0', latitude: 64 } }]);

  // ---- Air that paints the limb
  world('terran', 'peach-halo', 'Peach Halo',
    ['#24503a', '#447058', '#8cac74', '#d4cc98'], ['#fbd8b8', '#c8906c', '#a89488'], ['#053048', '#38a8a8'],
    [sea(0.38), weather(25, -16, 0.65), green(1.1), cloud(0.3, '#fff0e4'), sun(5600, 1.15), PEACH]);
  world('continental', 'amber-veil', 'Amber Veil',
    ['#0c1402', '#1c2806', '#585812', '#9c8426'], ['#a87840', '#5a3212', '#403024'], ['#0a0e02', '#4a5212'],
    [sea(0.45), weather(27, -4, 0.7), green(1.1), cloud(0.4, '#ffdc9c'), sun(4500), AMBER,
      { atmosphere: { limb: { thickness: 3 }, strata: { strength: 1.2, count: 3, color: '#ffb840' } } }]);
  world('forest', 'jade-air', 'Jade Air',
    ['#02181e', '#063036', '#1a544a', '#5c8c74'], ['#dce0d8', '#7e827a', '#aaaea6'], ['#02201c', '#20946e'],
    [sea(0.4), weather(20, -24, 0.7), green(1.35), cloud(0.32, '#eefff2'), JADE]);
  world('super-earth', 'cobalt-sky', 'Cobalt Sky',
    ['#082c22', '#144a34', '#487a46', '#aaa668'], ['#d8a864', '#9c5c2c', '#7c5c4c'], ['#010c34', '#1c4ca0'],
    [sea(0.64), isles(0.9, 0.6), weather(26, -12, 0.8), cloud(0.38, '#ffffff', { cyclones: 2.5, hurricanes: 4 }), COBALT, { atmosphere: { density: 1.5 } }]);
  world('mediterranean', 'pearl-halo', 'Pearl Halo',
    ['#08221a', '#163828', '#3a5c3e', '#868e5e'], ['#8c8884', '#3c3834', '#5a5856'], ['#101c24', '#52706a'],
    [sea(0.54), weather(23, -10, 0.72), cloud(0.46), sun(6100), PEARL]);
  world('savannah', 'gilded-air', 'Gilded Air',
    ['#06321a', '#125026', '#578a24', '#c4ae3a'], ['#f0cc8c', '#a0682a', '#7c5a3a'], ['#041e3a', '#1c8494'],
    [sea(0.46), weather(29, 2, 0.6), green(1.2), cloud(0.3, '#fff2cc'), sun(5600), GOLD]);
  world('archipelago', 'teal-halo', 'Teal Halo',
    ['#183802', '#2e5a04', '#72a012', '#c4d246'], ['#2e2a28', '#1c1816', '#262426'], ['#021c28', '#109696'],
    [sea(0.7), isles(0.95, 0.75), weather(24, -6, 0.7), cloud(0.3), TEAL]);
  world('arid', 'dust-season', 'Dust Season',
    ['#1c3814', '#34541e', '#6c8430', '#b49c54'], ['#a86c3c', '#7c4420', '#5c3c30'], ['#042c3c', '#2c8c8c'],
    [sea(0.14), weather(31, -2, 0.25), green(0.7), cloud(0.64, '#ffeacc', { style: 'dust', turbulence: 0.4, streaks: 2.5, weather: 0.9 }), DUSTY, { hydrology: { rivers: { liquid: true }, lakes: { enabled: true } } }]);
  world('highland', 'thin-air', 'Thin-Air Uplands',
    ['#2c3c04', '#5c5c08', '#b48c10', '#dcb450'], ['#d0906c', '#9c4c30', '#7c6058'], ['#02243c', '#14a4c0'],
    [sea(0.26), weather(18, -26, 0.4), green(1.1), cloud(0.14), sun(6400), glow([0.006, 0.022, 0.062], 0.004, [0.9, 0.92, 0.95], 1.1),
      { atmosphere: { limb: { glow: 1.4, width: 0.006 } }, terrain: { mountains: { height: 1.6, sharpness: 0.75 }, craters: { density: 0.18, degradation: 0.6 } }, hydrology: { lakes: { enabled: true } } }]);
  // Under a K star a planet-wide ocean breeds one cyclone after another beneath peach-coloured air.
  world('pelagic', 'peach-gales', 'Peach Gales',
    ['#14481c', '#247028', '#5c9434', '#c49c54'], ['#d4c494', '#84703c', '#6c6c5c'], ['#064c5c', '#14747c'],
    [weather(26, -6, 0.9), cloud(0.36, '#fff0e4', { cyclones: 2.5, hurricanes: 6, storminess: 2 }), sun(5400, 1.25), glow([0.085, 0.055, 0.03], 0.05, [0.98, 0.84, 0.7]), { ocean: { optics: { plankton: 0 } } }]);

  // ---- Seas of other chemistry
  world('ocean', 'iron-ocean', 'Iron Ocean',
    ['#0c180a', '#1c2c14', '#44522a', '#807c4c'], ['#2c2a26', '#141210', '#201c1a'], ['#3c0e02', '#a8401c'],
    [sea(0.8), isles(0.9, 0.5), land(9, 0.9, 0.9, { shelf: 0.09 }), weather(26, -14, 0.75), cloud(0.3, '#fff4ec'), sun(5800, 1.2), PEACH, { ocean: { optics: { absorb: [50, 200, 420] } } }],
    { paint: { shallows: '#8c3018', reef: '#7c2c18', silt: '#6c3418', carbonate: '#a8603c' } });
  world('ocean', 'brimstone-sea', 'Brimstone Sea',
    ['#14180c', '#242c10', '#4c4c1c', '#8c8040'], ['#e8cc20', '#a08408', '#3c3830'], ['#010301', '#262c06'],
    [sea(0.8), land(14, 0.75, 1, { coast: 2.2, shelf: 0.05 }), weather(27, -8, 0.6), green(0.25, { rockiness: 1.6, variation: 1.8 }), cloud(0.22), sun(5400), GOLD, { ocean: { optics: { plankton: 0, absorb: [300, 260, 700] } }, terrain: { volcanoes: { count: 30, activity: 0.3 } } }],
    { paint: { beach: '#f4dc28' } });
  world('archipelago', 'copper-seas', 'Copper Seas',
    ['#101c08', '#26340e', '#56601c', '#a08c44'], ['#d88c54', '#8c4420', '#5c4034'], ['#012c2a', '#0cc4a0'],
    [sea(0.74), land(12, 0.8, 1, { coast: 2, shelf: 0.09 }), isles(0.9, 0.7), weather(28, 6, 0.55), green(0.5), cloud(0.22), { ocean: { optics: { absorb: [700, 25, 120] } } }]);
  // Hot springs on a planetary scale: mats of heat-loving microbes ring every coast in gold, orange and green.
  world('terran', 'prismatic-coasts', 'Prismatic Coasts',
    ['#10200c', '#1c3814', '#4c6424', '#9c9848'], ['#c4beb4', '#8c847a', '#706c68'], ['#01104a', '#ffb000'],
    [sea(0.6), land(16, 0.8, 1, { coast: 2.2, shelf: 0.1 }), isles(0.9, 0.6), weather(32, 4, 0.6), green(0.5, { reefs: 2.6 }), cloud(0.2), sun(5900, 1.15),
      { ocean: { optics: { absorb: [80, 70, 700] } } }],
    { paint: { beach: '#f85000', reef: '#3cbc1c', carbonate: '#ffe020', silt: '#ec7400' } });
  world('arctic', 'antifreeze-sea', 'Antifreeze Sea',
    ['#0c1c14', '#1c3020', '#4c5434', '#8c8460'], ['#a89c90', '#5c5048', '#4c4c50'], ['#023c20', '#3cd884'],
    [sea(0.74), weather(-12, -58, 0.5), green(0.1, { snow: 1.4, seaIce: 0.35, snowTemperature: 6 }), cloud(0.18), sun(5400), { ocean: { liquid: 'ammonia', optics: { absorb: [500, 60, 160] } } }]);
  world('ocean', 'chartreuse-sea', 'Chartreuse Sea',
    ['#14180e', '#222a18', '#4a5030', '#86805a'], ['#b4a89c', '#5c4638', '#4c4644'], ['#3c5002', '#c4e41c'],
    [sea(0.84), isles(0.85, 0.6), weather(28, -10, 0.78), cloud(0.24), sun(6200, 1.05), { ocean: { optics: { absorb: [160, 30, 600] } } }]);
  world('atoll', 'obsidian-atolls', 'Obsidian Atolls',
    ['#0c2014', '#183420', '#3c5434', '#8c8460'], ['#fbf4e4', '#d8c8a4', '#bcb0a0'], ['#010103', '#a8bcb4'],
    [sea(0.92), weather(27, 8, 0.7), green(0.8, { reefs: 2.6 }), cloud(0.2), sun(3900, 1.2), { ocean: { optics: { absorb: [700, 400, 360], plankton: 0 } }, terrain: { atolls: { density: 1 }, continents: { shelf: 0.08 }, islands: { density: 0.9, archipelago: 0.8 } } }]);
  world('swamp', 'iron-bogs', 'Iron Bogs',
    ['#04180c', '#0a2c16', '#2c4c1c', '#7c7430'], ['#b48c5c', '#543418', '#443830'], ['#2c1400', '#c87c08'],
    [sea(0.36), weather(22, -6, 0.92), green(1.5), cloud(0.3), sun(4800, 1.25), GOLD, { ocean: { optics: { absorb: [30, 120, 700] } }, surface: { palette: { lakeBed: '#6c3c04' } }, hydrology: { rivers: { density: 3.2, width: 1.9, depth: 1.2 }, lakes: { enabled: true } } }],
    { paint: { shallows: '#9c5c0c', reef: '#8c500c', silt: '#7c500c', carbonate: '#b88038' } });

  // ---- Locked and tilted worlds
  world('tidally-locked', 'noon-garden', 'Endless Noon',
    ['#04341c', '#0c5c2c', '#3c9428', '#c8b838'], ['#e4b060', '#a4541c', '#70442c'], ['#021c30', '#14948c'],
    [sea(0.5), weather(40, -58, 0.75), green(1.5), cloud(0.4, '#fff4e4'), sun(3800, 1.15), { star: { azimuth: 6, elevation: 6 } }]);
  world('tidally-locked', 'night-glaciers', 'Night Glaciers',
    ['#0c2c24', '#184434', '#3c6c44', '#8c8c54'], ['#a8a0a4', '#5c4c50', '#54505c'], ['#010c24', '#104464'],
    [sea(0.45), weather(30, -72, 0.6), cloud(0.24), TEAL, { star: { azimuth: 112 }, night: { ambient: 4.5 }, aurora: { intensity: 2.6, color: '#2cffc8', latitude: 64, width: 1.3 } }],
    { paint: { snow: '#e8f4fc', ice: '#9cc8e4' } });
  // A slowly turning world piles cloud over the point beneath its sun, which shades the sea and keeps it temperate.
  world('tidally-locked', 'cloud-shield', 'Cloud Shield',
    ['#08301c', '#145030', '#3c7c3c', '#a0a058'], ['#d8c4a0', '#8c6c4c', '#746458'], ['#021848', '#1874a4'],
    [sea(0.8), weather(36, -55, 0.95), cloud(0.72, '#ffffff', { cyclones: 1.4, storminess: 2 }), sun(4200, 1.1), CLEAR, { star: { azimuth: 14 } }]);
  world('eyeball', 'amber-iris', 'Amber Iris',
    ['#2c3c04', '#4c5c08', '#8c8c14', '#d4ac34'], ['#e4b45c', '#9c6420', '#6c4c30'], ['#1c0a01', '#a4580c'],
    [sea(0.76), land(6, 1.1, 0.5, { coast: 1.4 }), isles(0.1), weather(26, -92, 0.75), cloud(0.22), sun(4800, 1.15), GOLD, { hydrology: { seaLevelBias: 0 }, terrain: { volcanoes: { arcs: 0, hotspots: 0 } }, star: { azimuth: 24 }, ocean: { optics: { absorb: [60, 240, 700] } } }],
    { paint: { snow: '#f4f4f0', ice: '#d8e0e0' } });
  world('eyeball', 'hazel-iris', 'Hazel Iris',
    ['#2c3404', '#545808', '#8c7c18', '#b89430'], ['#a87844', '#6c4420', '#4c3c30'], ['#101804', '#6c7414'],
    [sea(0.72), land(12, 0.7, 1, { coast: 2.2, shelf: 0.07 }), isles(0.9), weather(24, -90, 0.8), green(1.3), cloud(0.22), sun(5000, 1.15), { star: { azimuth: 24 }, ocean: { optics: { absorb: [300, 150, 600] } } }],
    { paint: { shallows: '#7c8414', reef: '#6c7414' } });
  world('eyeball', 'pinhole-eye', 'Pinhole Eye',
    ['#1c2c2c', '#2c4440', '#54685c', '#8c8c74'], ['#b4b0a8', '#6c6864', '#5c6068'], ['#010824', '#0c4c84'],
    [sea(0.9), weather(-3, -120, 0.6), green(0.4), cloud(0.2), sun(6000), { star: { azimuth: 18 }, terrain: { volcanoes: { arcs: 0, hotspots: 0 }, islands: { density: 0 } } }],
    { paint: { snow: '#f6fafc', ice: '#c4dcec' } });
  world('eyeball', 'crimson-iris', 'Crimson Iris',
    ['#3c0404', '#740a08', '#6c0c08', '#8c2c1c'], ['#746458', '#30201c', '#2c2828'], ['#020c14', '#14505c'],
    [sea(0.6), land(14, 0.8, 1, { coast: 2.2 }), weather(22, -85, 0.85), green(1.2, { variation: 2.4, rockiness: 1.2 }), cloud(0.2), sun(4300, 1.2), PEACH, { star: { azimuth: 24 } }],
    // grass kept as dark as the forest, or a bright rim is drawn round the eye at its cold margin
    { paint: { grass: '#640a08', dryGrass: '#701408', steppe: '#681008', savanna: '#741608', moss: '#3c0806', tundra: '#4c2420', boreal: '#380606' } });
  // Tipped far over, a world's poles take more sun through the year than its equator, and the ice gathers round the middle.
  world('terran', 'ice-girdle', 'Girdle of Ice',
    ['#0c3414', '#1c5420', '#4c7c2c', '#b4a04c'], ['#e0b880', '#9c6434', '#84706c'], ['#021a40', '#14808c'],
    [sea(0.56), weather(-20, 44, 0.7), green(1.4, { snowTemperature: -14, seaIce: 1.4 }), cloud(0.22), { display: { axialTilt: 0.6 } }]);
  world('tundra', 'equator-thaw', 'Equator Thaw',
    ['#4c1c08', '#7c3410', '#a45c1c', '#c49448'], ['#a88c74', '#5c3c2c', '#5c5458'], ['#020c2c', '#1c5c84'],
    [sea(0.3), land(6, 1.4, 0.7), weather(14, -68, 0.6), green(1.3, { snow: 1.5, seaIce: 1.5 }), cloud(0.22), { display: { axialTilt: 0.3 } }]);
  // Under a global freeze, volcanic heat keeps scattered valleys green.
  world('snow', 'vent-oases', 'Vent Oases',
    ['#0a4010', '#1c6414', '#54a01c', '#a8ac30'], ['#5c4c44', '#2c2420', '#2c2c30'], ['#010c24', '#14484c'],
    [sea(0.2), weather(-6, -40, 0.6), green(1.6, { snow: 1.4, seaIce: 1, snowTemperature: -6 }), cloud(0.14), { climate: { noise: 12 }, terrain: { volcanoes: { count: 40, activity: 0.5, hotspots: 16 } } }]);
  // ---- Other ages and other ground
  // The first plants ashore: mosses cling to the wet coasts of continents that are otherwise bare stone.
  world('terran', 'first-mosses', 'First Mosses',
    ['#3c7010', '#6c8c14', '#9cc814', '#b4b42c'], ['#b0aca4', '#74706a', '#5c5c62'], ['#021c34', '#28a4a0'],
    [sea(0.36), land(5, 1.6, 0.9, { coast: 2.2, shelf: 0.09 }), weather(28, -14, 0.45), green(0.5, { variation: 1.8 }), cloud(0.24), sun(5500)],
    { tones: ['#b0aca4', '#5c5c62', '#7ca014'] });
  // The first forests lined the rivers and had not yet climbed to the dry ground between them.
  world('continental', 'first-forests', 'First Forests',
    ['#04280c', '#0c4a14', '#3c7420', '#c49c50'], ['#d8804c', '#a03c1c', '#844838'], ['#041c34', '#2c7c84'],
    [sea(0.26), land(4, 1.6, 0.6), weather(30, -6, 0.2), green(1.4), cloud(0.18), sun(5700), { hydrology: { rivers: { density: 2.2, width: 2, depth: 1.3 }, lakes: { enabled: true } } }]);
  // Cut off from its ocean, an inland sea dries away and rims itself with salt.
  world('salt-flat', 'drying-sea', 'Drying Sea',
    ['#2c3c18', '#4c5424', '#948c44', '#d4b870'], ['#c4703c', '#9c4420', '#7c4430'], ['#022c34', '#1c7c84'],
    [sea(0.38), land(9, 0.9, 0.9, { shelf: 0.1, coast: 1.2 }), weather(33, 0, 0.3), green(0.4), cloud(0.12), sun(5400), { ocean: { optics: { absorb: [500, 60, 80] } }, terrain: { saltFlats: { coverage: 0.9 } }, hydrology: { lakes: { enabled: true } } }],
    { paint: { salt: '#fdfaf2', saltDirty: '#f0ddc4', beach: '#fbf4e8', shallows: '#e8dcc4' } });
  // A hothouse without ice, where rainforest runs on to the poles.
  world('tropical', 'polar-rainforest', 'Polar Rainforest',
    ['#062c14', '#0c501c', '#2c8420', '#8cb42c'], ['#d4b080', '#8c5c34', '#746454'], ['#02243c', '#1c9c8c'],
    [sea(0.48), land(8, 1.3, 0.85), weather(34, 25, 0.95), green(1.8, { snow: 0, seaIce: 0 }), cloud(0.42, '#f4fff4', { cumulus: 2 }), glow([0.05, 0.1, 0.16], 0.07, [0.94, 0.97, 0.95]), { display: { axialTilt: 0.5 }, camera: { pitch: 0.55 } }]);
  // Soon after it formed, the moon hung close and huge over a world of black basalt.
  world('archipelago', 'young-moon', 'Young Moon',
    ['#141810', '#242a18', '#3c4424', '#6c6838'], ['#443830', '#1c1614', '#2a2624'], ['#1c3428', '#3c5040'],
    [sea(0.62), land(6, 0.9, 0.9, { shelf: 0.03 }), isles(0.75, 0.7), weather(32, 10, 0.7), green(0.25), cloud(0.24, '#ece4d8'), sun(5600, 1.6), { display: { exposure: 1.2 }, terrain: { volcanoes: { count: 60, activity: 0.45, hotspots: 16 } }, camera: { distance: 5 }, moons: [{ radius: 0.42, distance: 5.8, type: 'regolith', azimuth: 206, elevation: 10 }] }],
    { paint: { reef: '#2c4034', carbonate: '#5c6c5c', silt: '#4c4438' } });
  // A billion years on, a brighter, wider sun has boiled most of the sea away.
  world('desert', 'swollen-sun', 'Swollen Sun',
    ['#3c3c10', '#5c5418', '#8c7c2c', '#c4a454'], ['#f8e4bc', '#d48c50', '#a47460'], ['#1c0c02', '#a87434'],
    [sea(0.2), weather(58, 24, 0.1), green(0.25), cloud(0.08), sun(5900, 1.35), { star: { angularRadius: 0.014 }, terrain: { saltFlats: { coverage: 0.8 }, dunes: { coverage: 0.3 } } }],
    { paint: { salt: '#fff8e8', saltDirty: '#ecd4a4' } });
  // Weak gravity lets volcanoes grow enormous: a few colossal shields stand out of the sea.
  world('archipelago', 'giant-shields', 'Giant Shields',
    ['#0c3414', '#1c5418', '#4c7c20', '#a89434'], ['#ac7458', '#64301c', '#443430'], ['#021430', '#1c7894'],
    [sea(0.68), weather(26, 0, 0.65), green(0.8), cloud(0.18), sun(5300), { terrain: { volcanoes: { count: 24, size: 2, height: 2, shields: 6, hotspots: 16, chains: 0.4, activity: 0.4 }, islands: { density: 0.5, archipelago: 0.3 }, continents: { count: 4, size: 0.45 }, mountains: { height: 1.6 } } }]);
  // Heavy gravity flattens a world: shallow seas strewn with countless low islands.
  world('super-earth', 'flat-isles', 'Flat Isles',
    ['#103c24', '#245c2c', '#84942c', '#dcc45c'], ['#f8e8c0', '#b4905c', '#8c7c6c'], ['#04344c', '#3cb8a8'],
    [sea(0.56), land(20, 0.4, 1, { coast: 2.2, shelf: 0.1 }), isles(1, 0.6), weather(26, -4, 0.75), green(0.5), cloud(0.3), sun(5500), { terrain: { mountains: { height: 0.1 }, relief: { hills: 0.3, highlands: 0.2, oceanDepth: 0.08 } }, atmosphere: { density: 1.8 } }]);
  // Old impact scars, long since filled by the rain, dot a green land with round blue lakes.
  world('terran', 'crater-lakes', 'Crater Lakes',
    ['#0c3418', '#1c5024', '#5c7c2c', '#b4a450'], ['#c4a074', '#845834', '#747068'], ['#022458', '#2c98b4'],
    [sea(0.24), land(4, 1.7, 0.6), weather(24, -12, 0.75), green(1.25, { craterContrast: 0.4, rockiness: 0.4 }), cloud(0.12), sun(5600), { terrain: { craters: { density: 0.8, basins: 6, degradation: 0.35, depth: 1.3, rays: 0, maxRadius: 0.09 } }, hydrology: { lakes: { enabled: true, minCells: 1 }, rivers: { density: 0.8 } } }]);
  // ---- Company in the sky
  world('terran', 'jovian-moon', 'Jovian Evening',
    ['#103c24', '#1c5434', '#5c7c34', '#c4a850'], ['#e4c498', '#a87048', '#8c7868'], ['#021a40', '#1c84a0'],
    [sea(0.45), weather(26, -20, 0.65), cloud(0.3), moonOf('gas-giant', null, 32, 3.4, 5)]);
  world('monsoon', 'olive-giant', 'Under the Olive Giant',
    ['#04302c', '#0a4c40', '#2c7c54', '#98a864'], ['#e4b884', '#a85c34', '#84685c'], ['#02203c', '#249494'],
    [sea(0.5), weather(30, 8, 0.9), cloud(0.38, '#fff4ec', { cumulus: 2 }), moonOf('cold-gas-giant', 'murky-olive', 30, 3.6)]);
  // Kneaded by its giant's tides, a moon keeps its volcanoes burning under the jungle.
  world('jungle', 'bronze-giant', 'Bronze Storm Moon',
    ['#0c2c08', '#18440c', '#3c641c', '#8c7c28'], ['#5c4434', '#2c1c14', '#3c302c'], ['#04141c', '#1c5c60'],
    [sea(0.4), weather(30, 12, 0.85), green(1.5), cloud(0.3), sun(4800), { terrain: { volcanoes: { count: 50, activity: 0.6, hotspots: 14 } } }, moonOf('hot-jupiter', 'bronze-storms', 34, 3.2)],
    { spots: patches(['#180c08'], 10, [3, 7], { glow: 2.4, strength: 0.85, soft: 0.2, ragged: 1.4, stretch: 1.2 }) });
  world('tundra', 'navy-giant', 'Under the Navy Giant',
    ['#2c2c08', '#4c4c10', '#8c7c20', '#c4a850'], ['#a89484', '#6c5048', '#5c5458'], ['#02142c', '#145c78'],
    [sea(0.34), weather(8, -32, 0.65), green(1.1, { snow: 1.1 }), cloud(0.3), sun(5200), moonOf('gas-methane', 'navy-deep', 30, 3.4)]);
  world('archipelago', 'jade-giant', 'Jade Giant’s Isles',
    ['#34180c', '#5c2810', '#a45818', '#e0a040'], ['#f4e0c0', '#a87850', '#8c7068'], ['#02143c', '#1c78a4'],
    [sea(0.76), isles(0.95, 0.7), weather(26, 6, 0.65), cloud(0.28), sun(5200), moonOf('biosphere-giant', 'jade-bands', 28, 3.5)]);
  world('arid', 'pale-giant', 'Under the Pale Giant',
    ['#143414', '#284c1c', '#748434', '#c0a458'], ['#d87c48', '#9c3c1c', '#6c4034'], ['#042c44', '#24909c'],
    [sea(0.18), weather(28, -14, 0.3), green(0.7), cloud(0.16), sun(5700), moonOf('gas-helium', 'bright-white', 30, 3.2), { hydrology: { lakes: { enabled: true } } }]);
  // Inside the giant's shadow the sun is a gold rim on the giant's limb, and the coasts light up.
  world('ocean', 'eclipse-lanterns', 'Eclipse Lanterns',
    ['#0c2c1c', '#18442c', '#3c6434', '#8c8c50'], ['#c4a474', '#7c5434', '#5c5450'], ['#010c24', '#14506c'],
    [sea(0.72), land(12, 0.9, 0.9), cloud(0.2), green(1), moonOf('gas-giant', null, 166.5, 4.4, 5), { system: { clock: 0 }, star: { azimuth: 60, elevation: 4 }, surface: { civilization: 0.8, urbanisation: 1.4, roads: 1.3, lightColor: '#ffb048' }, night: { lights: 3 } }]);
  world('terran', 'rust-rings', 'Rust Rings',
    ['#043430', '#0a544c', '#288c6c', '#a4c48c'], ['#e4d4bc', '#a4907c', '#8c8480'], ['#021c48', '#1c8cb0'],
    [sea(0.56), weather(25, -20, 0.65), cloud(0.24), sun(5500), ring('dusty', '#e07c30', '#8c3c10', 1.35, 2.35), { rings: { opacity: 1.8, brightness: 1.3, dust: 0.5 }, display: { axialTilt: -0.42 } }]);
  world('desert', 'gold-thread', 'Golden Thread',
    ['#14341c', '#28502c', '#5c8040', '#b4ac68'], ['#d4844c', '#94401c', '#6c3c30'], ['#02242c', '#1c9490'],
    [sea(0.2), weather(32, 2, 0.28), green(0.6), cloud(0.12), sun(5500), ring('thin', '#ffd878', '#c8942c', 1.62, 1.84), { rings: { opacity: 2, brightness: 2 }, display: { axialTilt: -0.4 }, terrain: { dunes: { coverage: 0.6 } } }]);
  world('ocean', 'glass-rings', 'Glass Rings',
    ['#0c3c1c', '#1c5c28', '#5c8c2c', '#d4b85c'], ['#f4e4c4', '#b4885c', '#8c746c'], ['#02184c', '#14849c'],
    [sea(0.85), isles(0.8, 0.6), weather(27, -6, 0.7), cloud(0.26), sun(6000), ring('crystal', '#b4fff0', '#38b4b0', 1.35, 2.5), { rings: { opacity: 1.3, brightness: 1.4, dust: 0.25 }, display: { axialTilt: 0.46 } }]);
  world('boreal', 'broad-ring', 'Broad Pale Ring',
    ['#0c2c1c', '#184428', '#3c6438', '#8c8c58'], ['#b4a48c', '#6c5848', '#68686c'], ['#021430', '#1c5478'],
    [sea(0.32), weather(12, -30, 0.66), cloud(0.24), sun(5800), ring('pale', '#f0f0e8', '#a8b4bc', 1.25, 3.1), { rings: { opacity: 0.6, brightness: 0.95 }, display: { axialTilt: -0.4 } }]);
  // A blue-white star stands far off from the sun, a second and colder lamp in the sky.
  world('tropical', 'blue-companion', 'Blue Lamp Isles',
    ['#063c30', '#0c5c44', '#2c9c5c', '#a4c454'], ['#fbf0d4', '#c49c6c', '#9c8c80'], ['#021c50', '#14b4c4'],
    [sea(0.68), weather(29, 10, 0.8), cloud(0.32), companion(9000, 119, -8, 0.012, 1.4)]);
  world('savannah', 'red-companion', 'Red Companion',
    ['#243414', '#44501c', '#a48c20', '#d8b444'], ['#d89c68', '#8c4c28', '#6c4c44'], ['#04142c', '#205c74'],
    [sea(0.38), weather(30, 2, 0.5), green(1.1), cloud(0.24), sun(5900), companion(2700, 146, -8, 0.018, 1.6)]);
  // Blue curtains of nitrogen light hang over the ice through the long nights.
  world('arctic', 'azure-curtains', 'Azure Curtains',
    ['#1c3430', '#2c4c40', '#5c7454', '#9c9c74'], ['#a49c98', '#54504c', '#54585c'], ['#010c2c', '#104c74'],
    [sea(0.4), weather(-4, -48, 0.55), green(0.4, { snow: 1.2, seaIce: 1 }), cloud(0.2), sun(5600), lights('#30c8ff', '#40ffc8', '#2070ff', 2.8, 63, 1.2), { star: { azimuth: 104 }, night: { ambient: 3.4 }, display: { axialTilt: 0.5 }, camera: { pitch: 0.36 } }]);
  // Under a restless red sun the night sky burns red and gold.
  world('boreal', 'ember-curtains', 'Ember Curtains',
    ['#0c2414', '#18381c', '#3c5424', '#84743c'], ['#a89074', '#5c4434', '#54484c'], ['#04101c', '#1c4c58'],
    [sea(0.36), weather(8, -36, 0.65), cloud(0.24), sun(3700, 1.2), AMBER, lights('#ff4c20', '#ffb030', '#ff2810', 3, 61, 1.7), { star: { azimuth: 68 }, night: { ambient: 4.6 }, display: { axialTilt: 0.5, exposure: 1.25 }, camera: { pitch: 0.36 } }]);
})();
