// Art and craft: worlds coloured after paintings, glazes, stones and textiles.
// world() and its settings are described in looks-living.js.
(function () {
  'use strict';
  const { world: base, section, sea, land, isles, weather, cloud, air, sun, green, patches } = window.WS.gen.lookKit.living;
  section('art');

  /** world(), with lake and river beds in the sea's own colours instead of the blue or grey the type came with, and an
   *  aurora whose fringes are orange and teal */
  const world = (type, id, name, leaf, earth, water, sets = [], options) =>
    base(type, id, name, leaf, earth, water, [{ surface: { palette: { lakeBed: water[0], riverBed: water[1] } }, aurora: { color2: '#d87830', color3: '#30c8b0' } }, ...sets], options);
  /** dry channels in a colour of their own: gold mends, the dark painting on a pot */
  const veins = (colour, density, width, depth = 1) => ({
    hydrology: { rivers: { liquid: false, density, width, depth }, lakes: { enabled: false } },
    surface: { palette: { riverDry: colour, riverBed: colour } },
  });
  /** running water dark enough to read as the branching veins of a stone or the crackle of a glaze */
  const dendrites = (colour, density, width, depth = 1) => ({
    hydrology: { rivers: { liquid: true, density, width, depth }, lakes: { enabled: true, minCells: 1 } },
    surface: { palette: { lakeBed: colour, riverBed: colour } },
  });

  // ---- Painters
  world('alpine', 'red-fuji', 'Red Fuji',
    ['#0c3434', '#16504a', '#3c7058', '#a89c70'], ['#cc8c60', '#8c3416', '#9c3c1c'], ['#04303c', '#2c7c7c'],
    [sea(0.34), weather(16, -16, 0.55), green(0.9, { snow: 0.7 }), cloud(0.42, '#fbf4e8', { cumulus: 0.3, stratocumulus: 1.8, cirrus: 0.4 }), { terrain: { volcanoes: { count: 50, height: 2, size: 1.8, shields: 4, activity: 0 }, mountains: { height: 1.6 } } }]);
  world('monsoon', 'starry-night', 'Starry Night',
    ['#0c1c48', '#183070', '#2c4c9c', '#7490c4'], ['#7888b0', '#34406c', '#283054'], ['#020c44', '#2450ac'],
    [sea(0.48), weather(26, -14, 0.8), cloud(0.5, '#a8c4f8', { cyclones: 2.5, hurricanes: 5, turbulence: 2, streaks: 1.8 }), air('#80ccff', 1.2, 1), { display: { exposure: 1.3 }, camera: { distance: 4.4 }, moons: [{ radius: 0.2, distance: 3, type: 'regolith', azimuth: 140, elevation: 31, color: '#ffd850', color2: '#e89c20' }], aurora: { intensity: 0 }, star: { azimuth: 108, elevation: 8 }, night: { ambient: 6, lights: 3.2 }, surface: { civilization: 0.8, lightColor: '#ffd23c', urbanisation: 1.6, roads: 0.7 } }]);
  world('prairie', 'wheatfield-storm', 'Wheatfield Storm',
    ['#1c3010', '#586c14', '#e4b40c', '#fcd42c'], ['#d89c2c', '#8c4810', '#6c5030'], ['#04163c', '#1c4480'],
    [sea(0.16), weather(24, -10, 0.55), green(1.35), cloud(0.52, '#5c80a8', { storminess: 2, turbulence: 2, cyclones: 2 }), air('#58c4f0', 1.3, 1.1)],
    { tones: ['#fcc414', '#586c14', '#b45c10'] });
  world('archipelago', 'water-lilies', 'Water Lilies',
    ['#14402c', '#286844', '#58a058', '#b4d488'], ['#dce4bc', '#5c844c', '#7c9074'], ['#052c30', '#3c7c68'],
    [sea(0.66), land(20, 0.4, 0.5, { coast: 0.7 }), isles(1, 0.1), weather(24, 0, 0.8), green(1.3), cloud(0.14, '#f0f4ec'), air('#d4ecec', 1, 1.2), { ocean: { waves: 0.3, optics: { absorb: [500, 60, 90] } }, terrain: { mountains: { height: 0.3 } } }],
    { spots: patches(['#fbf0dc', '#fbf8ec', '#f4c0a8', '#58a058'], 12, [2, 5], { strength: 0.95, soft: 0.25, ragged: 1.4, solid: 0.7, stretch: 1.2 }) });
  world('ocean', 'impression-sunrise', 'Impression Sunrise',
    ['#1c2c38', '#304450', '#54686c', '#948c80'], ['#b0a098', '#585460', '#404c5c'], ['#122434', '#46687c'],
    [sea(0.8), isles(0.8, 0.5), weather(16, -10, 0.9), cloud(0.34, '#f8b890', { stratocumulus: 2 }), air('#ffc47c', 1.1, 1.5), sun(3100, 1.6), { star: { azimuth: 38, elevation: 6 }, display: { exposure: 1.3 } }]);
  world('mediterranean', 'turner-sunset', 'Turner Sunset',
    ['#34200c', '#5c3c14', '#a87424', '#ecb454'], ['#f4c478', '#b06c28', '#80502c'], ['#14100c', '#3c3424'],
    [sea(0.6), weather(22, -6, 0.75), cloud(0.46, '#ffd498', { cirrus: 1.4, streaks: 2 }), air('#ffa858', 1.3, 2), sun(4200, 1.3), { display: { exposure: 1.15 }, star: { azimuth: 50, elevation: 8 } }]);
  world('super-earth', 'golden-kiss', 'Golden Kiss',
    ['#0c1c14', '#1c3c2c', '#b88c14', '#e8bc34'], ['#f4c43c', '#a8780c', '#5c4410'], ['#02100c', '#0c3c30'],
    [sea(0.42), weather(24, -12, 0.5), green(0.8), cloud(0.22, '#fbf0d0'), air('#f8e0a8', 1, 1), { surface: { metalness: 0.35 } }],
    { tones: ['#e8b82c', '#142c1c', '#7c1c0c'], spots: patches(['#140c04', '#145c3c', '#9c2410', '#f8dc6c'], 12, [3, 7], { strength: 0.9, soft: 0.12, ragged: 1.4, solid: 0.7, stretch: 1.4 }) });
  world('mediterranean', 'sainte-victoire', 'Sainte-Victoire',
    ['#14403c', '#34684c', '#8ca468', '#e0bc6c'], ['#eab460', '#bc6c30', '#7c98a4'], ['#083058', '#3c90a8'],
    [sea(0.28), weather(24, -10, 0.45), green(0.9), cloud(0.22), air('#f0e4c8', 0.9, 1), { terrain: { mountains: { height: 1.8, sharpness: 0.9 } }, surface: { variation: 2, rockiness: 1.5 } }],
    { tones: ['#d88440', '#6c94a0', '#507c58'] });
  world('jungle', 'moonlit-jungle', 'Moonlit Jungle',
    ['#042014', '#0c4020', '#24702c', '#8c9c38'], ['#786848', '#443420', '#38403c'], ['#021828', '#104854'],
    [sea(0.36), weather(28, 8, 0.9), green(1.7), cloud(0.24, '#d4e0e8'), air('#a8d0dc', 0.9, 1), sun(7200, 1.05), { camera: { distance: 4.5 }, moons: [{ radius: 0.27, distance: 3, type: 'regolith', azimuth: 140, elevation: 31, color: '#f8f4dc', color2: '#bcb49c' }] }],
    { spots: patches(['#c87018', '#d89c20'], 6, [2, 4], { strength: 0.6, soft: 0.8, ragged: 1.5, solid: 0.4, stretch: 3 }) });
  world('continental', 'vermeer-light', 'Vermeer Light',
    ['#18200c', '#444410', '#c4a424', '#f0d860'], ['#f0dc90', '#9c7c24', '#44422c'], ['#04206c', '#2c6cbc'],
    [sea(0.55), weather(24, -14, 0.5), green(0.7), cloud(0.34, '#fbf8f0'), sun(5600)]);
  world('highland', 'sea-of-fog', 'Sea of Fog',
    ['#10222a', '#20343a', '#44605c', '#848c90'], ['#8c9094', '#34363e', '#4c586c'], ['#0c1c28', '#2c4854'],
    [sea(0.08), weather(12, -14, 0.95), green(0.6), cloud(0.66, '#eef2f6', { amount: 1.4, weather: 2, streaks: 0.4, cyclones: 0, hurricanes: 0, cumulus: 0, stratocumulus: 0.3, cirrus: 0, banding: 0, veil: 2 }), air('#e0e4ec', 1.1, 1.6), sun(6200, 1), { terrain: { mountains: { height: 2.2, sharpness: 0.9 } } }]);
  world('tropical', 'tahiti-colours', 'Tahiti Colours',
    ['#043c28', '#08683c', '#2c9c2c', '#e8b414'], ['#f8c838', '#c4541c', '#8c3818'], ['#032c30', '#129c6c'],
    [sea(0.58), weather(30, 16, 0.8), green(1.1, { reefs: 1.8 }), cloud(0.3, '#fff4e0')],
    { paint: { beach: '#fca428' }, spots: patches(['#e4540c', '#f8bc10', '#c81c0c'], 12, [2.5, 6], { strength: 0.85, soft: 0.15, ragged: 1.5, solid: 0.6, stretch: 1.8 }) });

  // ---- Prints and posters
  world('continental', 'cyanotype', 'Cyanotype',
    ['#0a2c54', '#1a4c7c', '#4c80a8', '#b8cce0'], ['#e4eef6', '#6890b0', '#30587c'], ['#021a32', '#1c5478'],
    [sea(0.48), land(11, 0.9, 1, { coast: 2.2 }), isles(0.6), weather(18, -30, 0.65), green(1.1), cloud(0.26, '#f0f6ff'), air('#b4dcff', 1, 1), sun(6400)],
    { tones: ['#b8d0e4', '#1c4c7c', '#5c88ac'], paint: { snow: '#f8fbff' } });
  world('highland', 'ink-wash', 'Ink Wash Peaks',
    ['#141610', '#2c2e22', '#5c5a46', '#b0a484'], ['#e0d0ac', '#8c7c5c', '#3c3830'], ['#1c1c16', '#54503e'],
    [sea(0.3), weather(12, -12, 0.8), green(1), cloud(0.5, '#f0e8d4', { stratocumulus: 2, veil: 1 }), air('#ecdcb8', 1.1, 1.6), sun(5400, 1.15), { display: { exposure: 1.2 }, terrain: { mountains: { height: 2.2, sharpness: 1 } } }],
    { tones: ['#d8c8a4', '#1c1c14', '#8c8064'] });
  world('archipelago', 'rinpa-screen', 'Rinpa Screen',
    ['#0c3420', '#1c5030', '#d4a82c', '#f8d050'], ['#fcd458', '#c89420', '#6c4c14'], ['#030824', '#142460'],
    [sea(0.56), land(8, 0.9, 0.6), isles(0.7, 0.3), weather(22, -6, 0.6), green(0.55), cloud(0.1, '#f8f0d4'), air('#f8e4b8', 0.9, 1), { surface: { metalness: 0.25 }, ocean: { waves: 1.6, optics: { plankton: 1.8, planktonColor: '#3c5890' } } }],
    { paint: { beach: '#fcd870', dryWood: '#a8200c', shrub: '#a8200c' }, spots: patches(['#fbf6ec'], 12, [1, 2.4], { strength: 0.85, soft: 0.5, ragged: 1.5, solid: 0.7, stretch: 1.6 }) });
  world('tropical', 'urushi', 'Urushi Lacquer',
    ['#380804', '#701208', '#a4200c', '#c84814'], ['#cc280c', '#740c04', '#300c04'], ['#040201', '#240c06'],
    [sea(0.56), weather(16, -12, 0.6), green(1), cloud(0.1, '#f8d8c0'), air('#ffc8a0', 0.8, 1), { terrain: { mountains: { height: 2, sharpness: 0.8 } }, surface: { snow: 1.1, snowTemperature: 9 } }],
    { paint: { snow: '#e4ac34', snowDirty: '#c08420', ice: '#e4ac34', beach: '#d89c30' } });
  world('tropical', 'deco-night', 'Deco Nights',
    ['#021c12', '#083c24', '#14603c', '#34885c'], ['#5c7c64', '#1c3428', '#102018'], ['#02241a', '#0c7c54'],
    [sea(0.42), weather(24, -14, 0.6), cloud(0.2, '#a8e8c8'), air('#90f0c0', 1.2, 1), { display: { exposure: 1.35 }, aurora: { intensity: 0 }, star: { azimuth: 98, elevation: 10 }, night: { ambient: 6, lights: 3.4 }, surface: { civilization: 1, lightColor: '#ffc430', urbanisation: 2, roads: 2 } }]);
  world('arid', 'bauhaus', 'Bauhaus Primaries',
    ['#14100c', '#5c1408', '#c02c14', '#e8b814'], ['#f0bc18', '#b82c14', '#1c1410'], ['#03305c', '#10708c'],
    [sea(0.34), land(7, 1, 0.5), weather(24, -14, 0.25), green(0.45), cloud(0.08, '#fbf6e8'), air('#ffbc78', 0.75, 1), { surface: { variation: 2.2 }, colorway: { provinces: 1 }, terrain: { dunes: { coverage: 0.15 }, canyons: { mesas: 0.6, strength: 0.4 } } }],
    { tones: ['#c02814', '#1c0c04', '#f4c418'], paint: { snow: '#fbf4e4' } });
  world('forest', 'art-nouveau', 'Art Nouveau',
    ['#1c4c44', '#5c8468', '#d4a070', '#f4c8a0'], ['#f8d4ac', '#c4805c', '#6c8878'], ['#062c30', '#3c8c84'],
    [sea(0.42), weather(20, -16, 0.6), green(0.8), cloud(0.22, '#fbf0dc', { streaks: 2.4 }), air('#f4e4cc', 0.9, 1), { terrain: { warp: 2.5 }, surface: { variation: 2.8 }, colorway: { provinces: 1 } }],
    { tones: ['#f0a878', '#1c6460', '#c49c64'] });
  world('forest', 'morris-garden', 'Morris Garden',
    ['#1c4434', '#4c7050', '#98ac74', '#e4d4a4'], ['#d4bc8c', '#7c5c3c', '#5c6474'], ['#040c30', '#142c68'],
    [sea(0.44), weather(22, -10, 0.5), green(1.15), cloud(0.14, '#f4ecdc'), air('#f4ecd8', 0.9, 1), { surface: { variation: 2.6 }, colorway: { provinces: 1 } }],
    { tones: ['#b43420', '#4c7450', '#e4d4a4'], paint: { dryWood: '#b03420', shrub: '#a02c1c', savanna: '#c8902c' } });
  world('mediterranean', 'old-atlas', 'Old Atlas',
    ['#6c6034', '#948048', '#bca866', '#dcc47c'], ['#ecd4a0', '#bc9864', '#987854'], ['#2c4c50', '#7c9884'],
    [sea(0.56), land(9, 1, 0.95, { coast: 2.2 }), isles(0.8), weather(22, -10, 0.5), green(0.8), cloud(0.04), air('#f4e0bc', 0.7, 1), { hydrology: { rivers: { density: 1.6, width: 0.8 } }, ocean: { optics: { sediment: '#8c7450' } } }],
    { paint: { beach: '#684624', silt: '#8c7450', riverBed: '#5c4428' } });
  world('tundra', 'copper-engraving', 'Copper Engraving',
    ['#0a0a0a', '#1c1c1a', '#4c4c46', '#a0a096'], ['#f0efe6', '#b4b0a2', '#6c6a60'], ['#10161a', '#505a60'],
    [sea(0.4), weather(8, -30, 0.7), green(0.55), cloud(0.24, '#f4f2ec'), air('#ffdcb8', 0.6, 1), sun(6000), { shading: { relief: 3 }, surface: { rockiness: 2, variation: 1.6 }, colorway: { provinces: 0.2 } }],
    { tones: ['#d8d8d0', '#2c2c2a', '#8c8c84'], paint: { snow: '#f4f4ec', snowDirty: '#b4b4ac' } });
  world('snow', 'lantern-snow', 'Snowbound Lanterns',
    ['#0c141c', '#182430', '#48545c', '#8c949c'], ['#c8d0dc', '#5c6878', '#3c4658'], ['#040c1c', '#1c344c'],
    [sea(0.12), weather(2, -40, 0.65), green(1, { snow: 1.1 }), cloud(0.2, '#b0c0d8'), air('#78c4ff', 0.75, 1.2), sun(7600), { display: { exposure: 1.25 }, aurora: { intensity: 0 }, star: { azimuth: 92, elevation: 10 }, night: { ambient: 6, lights: 3.4 }, surface: { civilization: 0.95, lightColor: '#ffac48', urbanisation: 2, roads: 1 } }],
    { paint: { snow: '#d4dcea', snowDirty: '#8c9cb4' } });
  world('gaia-world', 'cathedral-glass', 'Cathedral Glass',
    ['#02301c', '#04502c', '#147c40', '#d89414'], ['#e8a018', '#8c0c10', '#14161c'], ['#02100e', '#0c3c44'],
    [sea(0.42), weather(24, -12, 0.65), green(1), cloud(0.12, '#f4ecdc'), air('#ffc488', 0.8, 1), { surface: { variation: 2, metalness: 0.15 }, colorway: { provinces: 0.9 } }],
    { tones: ['#a00c14', '#0c7c48', '#e09c14'], spots: patches(['#a40c14', '#ec9c14', '#0c8448', '#a40c14'], 12, [1.5, 4], { strength: 0.85, soft: 0.35, ragged: 1.5, solid: 0.6, stretch: 2.6 }) });

  // ---- Kiln and glaze
  world('continental', 'celadon', 'Celadon Glaze',
    ['#4c7c64', '#6c9c7c', '#94b89c', '#bccfb4'], ['#c4d0b8', '#94ac94', '#8c9c8c'], ['#1c4c40', '#5c9884'],
    [sea(0.52), weather(20, -8, 0.6), green(1), cloud(0.18, '#f4f0dc'), air('#e0ecdc', 1, 1.1), dendrites('#241c08', 3.2, 2, 2)],
    { spots: patches(['#6c4828', '#54381c'], 12, [1, 2.4], { strength: 0.8, soft: 0.4, ragged: 1.5, solid: 0.7 }) });
  world('continental', 'delftware', 'Delftware',
    ['#04286c', '#0c44a0', '#2c7cc0', '#d4e8f4'], ['#fbfaf4', '#ecebe0', '#c4c4bc'], ['#021c58', '#1c5cac'],
    [sea(0.46), land(9, 1, 0.95, { coast: 2 }), isles(0.7), weather(20, -30, 0.65), green(0.45), cloud(0.18, '#ffffff'), air('#f4f4ec', 0.8, 0.9), sun(6400), { colorway: { provinces: 0.2 } }],
    { tones: ['#fbfaf4', '#0c44a0', '#ecebe0'], paint: { snow: '#fbfbf6', snowDirty: '#dcdcd4', beach: '#0c3c8c' } });
  world('arid', 'kintsugi', 'Kintsugi',
    ['#1c1c1a', '#2c2c28', '#444038', '#5c564c'], ['#34302c', '#242220', '#2c2a28'], ['#020406', '#14181c'],
    [sea(0.05), weather(20, -10, 0.3), green(0), cloud(0.06, '#f4ecdc'), air('#f0d8a8', 0.7, 1), veins('#f4b824', 2.6, 2, 1.5), { surface: { metalness: 0.25, palette: { gravel: '#2c2a28' } } }]);
  world('mediterranean', 'amphora', 'Black-Figure Amphora',
    ['#0c0604', '#140a04', '#241008', '#d4701c'], ['#e4782c', '#b85018', '#8c3810'], ['#060202', '#1c0804'],
    [sea(0.44), weather(26, -4, 0.45), green(0.9), cloud(0.1, '#f8dcc0'), air('#ffc880', 0.7, 1), veins('#140802', 1.8, 1.2)],
    { paint: { beach: '#160a04', silt: '#2c1008' } });
  world('desert', 'tenmoku', 'Hare’s Fur Glaze',
    ['#100602', '#240e02', '#4c2408', '#8c4c18'], ['#481a04', '#160804', '#0a0504'], ['#040201', '#180a02'],
    [sea(0.1), weather(26, -6, 0.3), green(0.3), cloud(0.06, '#ecd4b8'), air('#f8d4a0', 0.8, 1), { surface: { metalness: 0.4, variation: 2.4 }, colorway: { provinces: 1 }, terrain: { warp: 2.5, dunes: { coverage: 0.35, type: 'linear' } } }],
    { tones: ['#a8501c', '#140806', '#d89858'], spots: patches(['#b86420', '#d89850', '#6c2804'], 12, [3.5, 9], { strength: 0.75, soft: 0.75, ragged: 1.5, solid: 0.35, stretch: 2.2 }) });
  world('savannah', 'oxblood', 'Oxblood Glaze',
    ['#2c0202', '#500404', '#7c0c08', '#a81c10'], ['#981408', '#640404', '#38080a'], ['#280200', '#7c1208'],
    [sea(0.45), weather(20, -40, 0.5), green(1.1, { snow: 1.2 }), cloud(0.12, '#f8e8d8'), air('#ffa850', 0.7, 1), sun(5000), { ocean: { optics: { absorb: [60, 500, 700], plankton: 0 } } }],
    { paint: { snow: '#f4e8d0', snowDirty: '#d8c0a0', beach: '#f0dcc0', ice: '#ece0c8' } });
  world('monsoon', 'oribe', 'Oribe Green',
    ['#033020', '#065434', '#0c7c4c', '#34a064'], ['#f4e8c8', '#e4d0a4', '#3c2c1c'], ['#02160f', '#145444'],
    [sea(0.34), weather(28, 6, 0.8), green(0.6), cloud(0.16, '#f0f4e8'), air('#f4ecd4', 0.9, 1), { colorway: { provinces: 0.8 } }],
    { tones: ['#f0e4c4', '#042c1c', '#5c3414'], spots: patches(['#046038', '#f4e8cc', '#3c240c', '#046038'], 12, [3, 8], { strength: 0.95, soft: 0.06, ragged: 1.5, solid: 0.8, stretch: 1.8 }) });
  world('salt-flat', 'lustreware', 'Lustreware',
    ['#3c2404', '#6c4408', '#a87418', '#d8a83c'], ['#ece0c4', '#c49c60', '#a8804c'], ['#241004', '#a85c10'],
    [sea(0.16), weather(26, -2, 0.2), cloud(0.06), air('#ffbc70', 0.75, 0.9), { terrain: { without: ['landBrinePools'] }, surface: { metalness: 0.4 }, hydrology: { lakes: { enabled: true } }, ocean: { optics: { absorb: [60, 220, 600] } } }],
    { paint: { salt: '#f6eed8', saltDirty: '#d4a048' }, spots: patches(['#a8581c', '#d89c30', '#7c3c0c'], 12, [3, 9], { strength: 0.9, soft: 0.35, ragged: 1.8, solid: 0.35, stretch: 2.2 }) });
  world('boreal', 'salt-glaze', 'Salt-Glaze Cobalt',
    ['#14204c', '#243874', '#8c8060', '#b8aa88'], ['#c0b090', '#8c7658', '#8c8878'], ['#121a28', '#4c5c6c'],
    [sea(0.3), weather(12, -24, 0.65), green(0.9), cloud(0.2, '#f0ece0'), air('#e8e0cc', 0.9, 1.1), sun(5600), { surface: { variation: 2.2 } }],
    { tones: ['#b4a484', '#1c2c60', '#7c6c50'] });

  // ---- Stone and metal
  world('super-earth', 'lapis-gold', 'Lapis and Gold',
    ['#04245c', '#0c3c80', '#1458a8', '#c8a030'], ['#e8b430', '#1450a0', '#0c3468'], ['#010414', '#08285c'],
    [sea(0.5), weather(24, -16, 0.5), green(0.6), cloud(0.14, '#e4ecf8'), air('#c8e4ff', 0.9, 1), { surface: { metalness: 0.3 } }],
    { tones: ['#1458a8', '#e8b430', '#082c58'], spots: patches(['#f0c03c', '#e8d488', '#c89418'], 12, [2, 6], { strength: 0.9, soft: 0.35, ragged: 1.5, solid: 0.65, stretch: 1.8 }) });
  world('jungle', 'malachite', 'Malachite',
    ['#022014', '#06402c', '#108c5c', '#5cd09c'], ['#34a478', '#0c5c40', '#0a3426'], ['#010a08', '#0a3c2c'],
    [sea(0.34), weather(28, 8, 0.8), green(1.2), cloud(0.16, '#e8f8f0'), air('#c4f0e0', 1, 1), { terrain: { warp: 2.5 }, surface: { variation: 2.8 }, colorway: { provinces: 1 } }],
    { tones: ['#021c10', '#48c890', '#0c6c48'] });
  world('tundra', 'moss-agate', 'Moss Agate',
    ['#04241c', '#0c3c28', '#2c5c38', '#a8bc94'], ['#f0f0e8', '#d8dcd0', '#dcded4'], ['#08201c', '#5c8c7c'],
    [sea(0.22), weather(14, -14, 0.75), green(0.4, { snow: 0.6 }), cloud(0.12, '#f4f8f4'), air('#ecf0e4', 0.8, 1), dendrites('#021c0c', 3.2, 2, 2), { surface: { variation: 2.4 } }],
    { tones: ['#eceee6', '#0c3c28', '#b4c4ac'], paint: { snow: '#f2f4ee', snowDirty: '#d0d8cc' }, spots: patches(['#06301c', '#1c4c2c', '#0c3c24'], 12, [2.5, 7], { strength: 0.9, soft: 0.6, ragged: 1.5, solid: 0.7, stretch: 2 }) });
  world('tundra', 'snowflake-obsidian', 'Snowflake Obsidian',
    ['#050505', '#0a0a0b', '#101012', '#202022'], ['#121214', '#0a0a0c', '#0e0e10'], ['#010103', '#101418'],
    [sea(0.1), weather(24, -10, 0.05), green(0.2), cloud(0.04), air('#e4e0dc', 0.6, 1), sun(5800, 1.3), { display: { exposure: 1.3 }, terrain: { saltFlats: { coverage: 0.6 } }, surface: { metalness: 0.2 }, colorway: { provinces: 0 } }],
    { tones: ['#0c0c0e', '#1c1c1e', '#101012'], paint: { salt: '#eef0f2', saltDirty: '#b4b6ba' }, spots: patches(['#e8eaec', '#c4c6c8'], 12, [1, 2.4], { strength: 0.8, soft: 0.7, ragged: 1.8, solid: 0.45, stretch: 1.3 }) });
  world('savannah', 'tigers-eye', 'Tiger’s Eye',
    ['#1c1004', '#4c2c06', '#a86c10', '#e8a82c'], ['#eca834', '#8c5008', '#3c2406'], ['#100a02', '#4c2e06'],
    [sea(0.28), weather(28, -2, 0.4), green(1), cloud(0.14, '#fbe8c4'), air('#f8dcac', 0.8, 1), { terrain: { warp: 2.5 }, surface: { metalness: 0.3, variation: 2.6 }, colorway: { provinces: 1 } }],
    { tones: ['#e8a820', '#241202', '#a86008'], spots: patches(['#f0b438', '#2c1804', '#b46c0c'], 12, [5, 13], { strength: 0.75, soft: 0.4, ragged: 1.5, solid: 0.3, stretch: 4 }) });
  world('swamp', 'baltic-amber', 'Baltic Amber',
    ['#3c2004', '#6c3c08', '#a86c10', '#d8a030'], ['#eca830', '#9c5808', '#4c2c06'], ['#7c3c00', '#fcc038'],
    [sea(0.66), isles(1, 0.5), land(18, 0.45, 1, { shelf: 0.1 }), weather(24, 2, 0.8), green(0.7), cloud(0.14, '#fff0d0'), air('#ffe0a0', 0.8, 1), sun(5000, 1.15), { ocean: { optics: { absorb: [20, 45, 460] } } }]);
  world('forest', 'bloodstone', 'Bloodstone',
    ['#011c0e', '#022c16', '#0a4020', '#185830'], ['#30482c', '#1a2a1c', '#223028'], ['#010a0a', '#08281e'],
    [sea(0.22), weather(22, -6, 0.75), green(1.4), cloud(0.14, '#dce8e0'), air('#c8e4d8', 0.9, 1), { surface: { variation: 2 } }],
    { tones: ['#04281a', '#1c5430', '#7c0c06'], paint: { dryWood: '#a80c04', shrub: '#8c0802' } });
  world('badlands', 'picture-jasper', 'Picture Jasper',
    ['#3c2814', '#5c4020', '#947038', '#c4a060'], ['#e0bc84', '#94582c', '#7c746a'], ['#182024', '#586c74'],
    [sea(0.04), weather(22, -12, 0.25), green(0.25), cloud(0.14), air('#f4e4c4', 0.8, 1), { terrain: { canyons: { strata: 1, terraces: 0.5, mesas: 0.5 }, warp: 2.4 }, colorway: { provinces: 0.8 } }],
    { tones: ['#e4c48c', '#6c3c1c', '#8c9884'], paint: { strata1: '#6c381c', strata2: '#d8a864', strata3: '#5c4c3c', strata4: '#a8ac9c' }, spots: patches(['#8c988c', '#5c3018', '#ecd4a4'], 12, [5, 12], { strength: 0.75, soft: 0.1, ragged: 1.5, solid: 0.5, stretch: 3.2 }) });
  world('monsoon', 'verdigris', 'Verdigris Bronze',
    ['#0c3c30', '#14644c', '#2c9478', '#8c6830'], ['#ac7838', '#704018', '#58422c'], ['#021414', '#10584c'],
    [sea(0.4), weather(28, 2, 0.6), green(0.55), cloud(0.26, '#e8f4ec'), air('#ffd0a0', 0.8, 1), { surface: { metalness: 0.35, variation: 2.4 }, colorway: { provinces: 0.7 } }],
    { tones: ['#a86c2c', '#2c9c84', '#5c3414'], spots: patches(['#3cb098', '#1c7c6c', '#b87434'], 12, [3, 8], { strength: 0.85, soft: 0.35, ragged: 1.5, solid: 0.5, stretch: 1.6 }) });
  world('super-earth', 'hematite', 'Hematite',
    ['#101012', '#242426', '#48484a', '#808080'], ['#949494', '#3c0c02', '#2c2c2c'], ['#040405', '#1c1c1c'],
    [sea(0.3), weather(20, -20, 0.4), green(0.5), cloud(0.12, '#e8e8e8'), air('#ffc488', 0.75, 1), sun(5600), { surface: { metalness: 0.55, variation: 2 }, colorway: { provinces: 0.7 } }],
    { tones: ['#a4a4a4', '#3c0c02', '#242424'], spots: patches(['#3c0c02', '#541c04'], 10, [3, 9], { strength: 0.75, soft: 0.5, ragged: 1.5, solid: 0.35, stretch: 2.6 }) });
  world('desert', 'carnelian', 'Carnelian',
    ['#3c0c02', '#7c1c02', '#c43c08', '#f07418'], ['#f8681c', '#b42c04', '#701802'], ['#140400', '#702004'],
    [sea(0.14), weather(32, 4, 0.12), green(0.2), cloud(0.06, '#fbe4d4'), air('#ffd0a0', 0.8, 1), { terrain: { saltFlats: { coverage: 0.7 }, dunes: { coverage: 0.25 } }, surface: { metalness: 0.2 } }],
    { tones: ['#fc6c14', '#7c1002', '#f8a044'], paint: { salt: '#fbe4cc', saltDirty: '#f8b47c' } });
  world('salt-flat', 'amazonite', 'Amazonite',
    ['#0c3c34', '#146454', '#2c9c84', '#7cd0b8'], ['#2c9480', '#1c6c60', '#14544c'], ['#012430', '#24bcac'],
    [sea(0.2), weather(24, -6, 0.3), cloud(0.14, '#ffffff'), air('#d8f4f0', 0.9, 0.9), { hydrology: { lakes: { enabled: true } }, ocean: { optics: { absorb: [600, 40, 40] } } }],
    { paint: { salt: '#c8ece0', saltDirty: '#40ac94' }, spots: patches(['#f4faf6', '#2c9c84', '#147460'], 12, [4, 11], { strength: 0.8, soft: 0.2, ragged: 1.5, solid: 0.4, stretch: 3.5 }) });
  // ---- Loom and pigment
  world('atoll', 'gold-lace', 'Gold Lace',
    ['#2c2008', '#5c4410', '#a87c1c', '#f0c440'], ['#f8d878', '#c49838', '#6c5018'], ['#010102', '#3c3420'],
    [sea(0.86), weather(24, 4, 0.7), green(0.5, { reefs: 2.6 }), cloud(0.1, '#fff4e0'), air('#e4d8cc', 0.8, 1), sun(5600), { terrain: { atolls: { density: 1 }, continents: { shelf: 0.1 }, islands: { density: 0.9, archipelago: 0.8 } }, ocean: { optics: { absorb: [200, 190, 180], plankton: 0 } } }],
    { paint: { reef: '#d8a830', carbonate: '#ffd868', shallows: '#8c6c1c', deeps: '#120e06' } });
  world('steppes', 'madder-kilim', 'Madder Kilim',
    ['#2c0804', '#5c1408', '#8c2410', '#c45c2c'], ['#a8341c', '#8c1c0c', '#4c2418'], ['#041c18', '#1c5448'],
    [sea(0.08), weather(22, -14, 0.35), green(0.8), cloud(0.08, '#fbf4e4'), air('#ffb468', 0.75, 1), { colorway: { provinces: 0 }, surface: { variation: 3 } }],
    { tones: ['#b43418', '#ecd8ac', '#2c1810'], paint: { sandPale: '#ecd8ac', dryGrass: '#ecd8ac', soilDark: '#2c1810' } });
  world('monsoon', 'batik', 'Batik',
    ['#1c0c02', '#3c1c06', '#7c4410', '#c49050'], ['#f4e0b0', '#9c5c20', '#4c2810'], ['#03141c', '#12343c'],
    [sea(0.46), weather(28, 6, 0.75), green(1.1), cloud(0.22, '#f8ecd4'), air('#ffb878', 0.8, 1), veins('#2c1404', 1.4, 1), { terrain: { warp: 2.5 }, surface: { variation: 2.6 }, colorway: { provinces: 0.9 } }],
    { tones: ['#f0dcac', '#3c1c06', '#a86420'], spots: patches(['#f4e0b0', '#2c1404', '#a86420'], 12, [2.5, 6], { strength: 0.85, soft: 0.15, ragged: 1.5, solid: 0.6, stretch: 1.4 }) });
  world('desert', 'raw-silk', 'Raw Silk',
    ['#6c5c3c', '#8c7c54', '#c4ac7c', '#e8d4a4'], ['#f0dcb0', '#c4a470', '#c0b8a8'], ['#1c3c44', '#6c949c'],
    [sea(0.22), weather(28, 0, 0.2), green(0.3), cloud(0.16, '#fbf6ec'), air('#f4ecdc', 1, 1.2), { ocean: { optics: { absorb: [500, 90, 60] } }, terrain: { dunes: { coverage: 0.75, type: 'linear', scale: 1.4 }, mountains: { height: 0.6 } } }]);
  world('prairie', 'sepia-print', 'Sepia Print',
    ['#1c120a', '#3c2a18', '#8c6c48', '#c8ac84'], ['#e0caa4', '#8c6c4c', '#6c5644'], ['#140d08', '#5c4430'],
    [sea(0.46), land(12, 0.85, 1, { coast: 2 }), weather(18, -24, 0.65), green(0.95), cloud(0.4, '#f8ecd8', { streaks: 2 }), air('#ffb46c', 0.8, 1.1), sun(5000), { moons: [], ocean: { optics: { absorb: [320, 290, 270] } } }],
    { tones: ['#d8bc90', '#3c2a18', '#8c6c4c'], paint: { snow: '#f8eedc', snowDirty: '#d8c4a4', moss: '#7c5c38', tundra: '#a88c68' } });
  world('highland', 'moorland-tweed', 'Moorland Tweed',
    ['#1c2008', '#3c3c10', '#6c5c1c', '#a8802c'], ['#a87c50', '#5c3418', '#58584c'], ['#081018', '#24404c'],
    [sea(0.22), weather(13, -20, 0.8), green(1), cloud(0.3, '#e8e8e4'), air('#ffbc78', 0.8, 1), { surface: { variation: 2.6, rockiness: 1.4 }, colorway: { provinces: 1 }, terrain: { glaciers: { fjords: 1.4 } } }],
    { tones: ['#8c3410', '#4c5c14', '#5c605c'], spots: patches(['#8c3410', '#5c6418', '#b88c2c', '#44443c'], 12, [2, 5.5], { strength: 0.8, soft: 0.3, ragged: 1.5, solid: 0.5, stretch: 1.6 }) });
  world('boreal', 'verdure-tapestry', 'Verdure Tapestry',
    ['#123830', '#265448', '#5c7c5c', '#b8a05c'], ['#c8ac74', '#6c5030', '#5c6460'], ['#0c1c20', '#3c5c5c'],
    [sea(0.26), weather(15, -14, 0.75), green(1.5), cloud(0.14, '#e8e4cc'), air('#d8e0cc', 0.9, 1.1), sun(5200), { surface: { variation: 2.4 }, colorway: { provinces: 0.9 } }],
    { tones: ['#b89c54', '#1c4c48', '#6c7c44'], spots: patches(['#c4a85c', '#8c5c2c'], 10, [2, 5], { strength: 0.65, soft: 0.5, ragged: 1.5, solid: 0.35, stretch: 1.6 }) });
  world('atoll', 'peacock-silk', 'Peacock Silk',
    ['#023c48', '#04686c', '#14a468', '#d4ac24'], ['#ecc44c', '#a8741c', '#1c5c54'], ['#011a38', '#08b098'],
    [sea(0.84), land(9, 0.9, 0.7, { shelf: 0.1 }), weather(28, 10, 0.75), green(1, { reefs: 2.4 }), cloud(0.14), { surface: { metalness: 0.25 }, ocean: { optics: { absorb: [700, 40, 90] } } }],
    { spots: patches(['#b47c14', '#0c448c', '#047c7c'], 12, [2, 5], { strength: 0.9, soft: 0.15, ragged: 1.4, solid: 1 }) });
  world('tropical', 'barkcloth', 'Barkcloth',
    ['#100802', '#1c0e04', '#3c2008', '#e0c088'], ['#f0d8a8', '#946030', '#3c2414'], ['#050a06', '#1c2414'],
    [sea(0.4), weather(28, 12, 0.6), green(0.9), cloud(0.12, '#fbf0dc'), air('#f8dcb8', 0.8, 1), { colorway: { provinces: 0.8 }, surface: { variation: 2.8 }, ocean: { optics: { absorb: [320, 280, 260] } } }],
    { tones: ['#e8cc9c', '#1c0c04', '#8c5424'], paint: { beach: '#ecd0a0' }, spots: patches(['#180a04', '#180a04', '#f0dcac', '#6c3c14'], 12, [3.5, 9], { strength: 0.95, soft: 0.05, ragged: 1.4, solid: 0.8, stretch: 2.4 }) });
  world('gaia-world', 'chintz', 'Chintz Garden',
    ['#14502c', '#2c7c3c', '#b4c878', '#f4e8c0'], ['#f8eed8', '#e4d0ac', '#c4b89c'], ['#042c44', '#2c98a4'],
    [sea(0.34), weather(24, -10, 0.7), green(0.95), cloud(0.12, '#ffffff'), air('#ffcc94', 0.8, 1), { surface: { variation: 2.6 }, colorway: { provinces: 0.4 } }],
    { paint: { temperate: '#c4342c', tropic: '#e05c40', dryWood: '#e8846c', shrub: '#c8503c', savanna: '#e4c888' }, tones: ['#f8eed8', '#c4342c', '#2c7c3c'] });
  world('savannah', 'cave-ochre', 'Cave Ochre',
    ['#2c2014', '#5c3c1c', '#b4742c', '#dcb470'], ['#e4c490', '#a86028', '#8c7860'], ['#080c0e', '#2c3c3c'],
    [sea(0.18), weather(24, -14, 0.35), green(0.6), cloud(0.12, '#f4ecd8'), air('#ffbc78', 0.75, 1), { surface: { rockiness: 1.6, variation: 2 } }],
    { tones: ['#a83c10', '#e8cc98', '#2c1c10'], spots: patches(['#a8340c', '#1c1410', '#f0e8d4', '#8c2404'], 12, [2.5, 8], { strength: 0.85, soft: 0.4, ragged: 1.5, solid: 0.4, stretch: 2.2 }) });
  world('ocean', 'raden-inlay', 'Raden Inlay',
    ['#043430', '#0c6458', '#24ac8c', '#88e0c4'], ['#a8e4d4', '#2c8ca0', '#1c3c44'], ['#010102', '#08181c'],
    [sea(0.7), isles(1, 0.6), land(14, 0.6, 1, { coast: 2.2 }), weather(26, 4, 0.6), green(0.6), cloud(0.08), air('#c8f0ec', 0.8, 1), { surface: { metalness: 0.45 }, ocean: { waves: 0.5 } }],
    { spots: patches(['#2cc8b0', '#1c9cac', '#b4e8c4', '#14a4b0'], 12, [3, 8], { strength: 0.9, soft: 0.35, ragged: 1.8, solid: 0.4, stretch: 1.8 }) });
  world('pelagic', 'marbled-paper', 'Marbled Paper',
    ['#0c3c34', '#185c48', '#4c7c5c', '#a89458'], ['#e0cc9c', '#8c6c40', '#5c5c58'], ['#04384c', '#0c8494'],
    [weather(24, -8, 0.9), cloud(0.5, '#e09c40', { highColor: '#f8f0dc', streaks: 2.5, turbulence: 2.5, cyclones: 2.5, veil: 1.6, cumulus: 0.4 }), air('#d8ecf4', 0.6, 0.8), sun(5600), { ocean: { optics: { plankton: 0 } }, climate: { windStrength: 2 } }]);
})();
