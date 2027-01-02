// Imagined worlds: places that exist nowhere, with names of their own.
// world() and its settings are described in looks-living.js.
(function () {
  'use strict';
  const WS = window.WS;
  const { resolve, FRONT } = WS.gen.lookKit;
  const { world, section, SECTIONS, sea, land, isles, weather, cloud, air, sun, green, ring, giant, lit, patches } = window.WS.gen.lookKit.living;
  section('imagined');

  // some types open with pinkish air, which turns the rim lilac where it crosses the blue: a clear blue edge instead
  const blueRim = { atmosphere: { tint: '#d0f4ff', limb: { color: '#78d4ff', veilColor: '#98e0ff' } } };
  // on snow the rose comes from haze and twilight, not from the limb colour
  const coolDusk = { atmosphere: { preset: 'earth', haziness: 0.3, twilight: { reddening: 0.6, golden: 0.1, blueColor: '#7cb4ff' } } };
  // rivers and lakes broad enough to read from orbit
  const streams = (density, width, more) => ({ hydrology: { rivers: { liquid: true, density, width }, lakes: { enabled: true } }, ...more });
  // what the water swallows of red, green and blue: the least-swallowed colour is the one the sea shows
  const seaTint = (absorb) => ({ ocean: { optics: { absorb } } });
  // ragged patches strung along the circle `angle` degrees from the point under the star: a locked world's twilight belt
  const belt = (colours, angle) => (rng) => Array.from({ length: 12 }, (_, i) => {
    const lat = -60 + i * 11 + rng.range(-4, 4), k = Math.cos(angle * Math.PI / 180) / Math.cos(lat * Math.PI / 180);
    const lon = -Math.acos(Math.min(1, k)) * 180 / Math.PI + rng.range(-8, 8);
    return { lat, lon, radius: rng.range(7, 14), color: rng.pick(colours), strength: 0.9, soft: 0.45, ragged: 1.5, solid: 0.4, stretch: rng.range(1, 1.5) };
  });
  // molten ground in ragged patches, on the part of the face that is turned from the star
  const glows = (count, [lo, hi], [west, east]) => (rng) => Array.from({ length: count }, () => ({
    lat: rng.range(-52, 52), lon: rng.range(west, east), radius: rng.range(lo * 0.6, hi * 0.6), color: '#1c0a04',
    strength: 0.75, soft: 0.45, ragged: 1.5, stretch: rng.range(2.6, 4), glow: 1.6, solid: 0.2,
  }));

  // ---- Precious realms
  world('gaia-world', 'aurelian-reach', 'Aurelian Reach',
    ['#7c4c04', '#b47804', '#e0a414', '#f8d04c'], ['#f8e0a0', '#a87020', '#7c6c54'], ['#010c34', '#1c5474'],
    [sea(0.5), weather(27, -6, 0.75), green(1.5, { reefs: 0.6 }), cloud(0.3, '#fff6e4'), air('#eef8ff', 1.05, 1.1), sun(5400, 1.05)]);
  world('desert', 'gilt-wastes', 'Gilt Wastes',
    ['#3c3004', '#6c5408', '#b8900c', '#f0c020'], ['#fccc40', '#b47404', '#0c0804'], ['#043438', '#2cc0a8'],
    [sea(0.08), weather(36, 10, 0.16), green(0.12, { rockiness: 2, variation: 1.6 }), cloud(0.08, '#fff4d8'), streams(1.6, 1.4, { terrain: { mountains: { height: 2, sharpness: 0.9 }, dunes: { coverage: 0.35 } } })],
    { tones: ['#0c0804', '#fccc40', '#b47404'], paint: { rockDark: '#060402' } });
  world('continental', 'silver-marches', 'Silver Marches',
    ['#404c58', '#7c8a98', '#c0ccd8', '#f0f4f8'], ['#e0e8f0', '#8c949c', '#444c54'], ['#010610', '#1c3450'],
    [sea(0.44), land(9, 1.15, 0.8), weather(18, -22, 0.7), green(1.4, { metalness: 0.75, variation: 1.4 }), cloud(0.08, '#f8fbff'), sun(6800, 1.15), air('#d8e4f0', 1, 1.1)]);
  world('steppes', 'quicksilver', 'Quicksilver Plains',
    ['#10181c', '#2c383c', '#7c8c90', '#b8c4c4'], ['#a8b4b8', '#48545c', '#1c2428'], ['#5c7890', '#e0f0f8'],
    [sea(0.3), weather(16, -30, 0.5), green(1.2, { metalness: 0.6, variation: 1.8 }), cloud(0.06), sun(6000), streams(3, 2), { terrain: { mountains: { height: 0.6 } } }]);
  world('savannah', 'verdigris', 'Verdigris Marches',
    ['#064c4c', '#0c8474', '#c46424', '#e88c40'], ['#d4743c', '#98441c', '#5c3428'], ['#022830', '#2cb4a0'],
    [sea(0.36), weather(28, -2, 0.55), green(1), cloud(0.2, '#fff0e4'), sun(5400)],
    { tones: ['#24c4a8', '#a44414', '#6c2408'], spots: patches(['#1ca890', '#0c7c6c', '#48d0b4'], 12, [4, 10], { strength: 0.85, soft: 0.2, ragged: 1.5, solid: 0.35, stretch: 2 }) });
  world('mediterranean', 'jade-terraces', 'Jade Terraces',
    ['#04544c', '#0c7c64', '#2cb488', '#a4e0bc'], ['#f8f4e8', '#c8b89c', '#8c8478'], ['#021848', '#1c64a4'],
    [sea(0.46), weather(25, -6, 0.6), green(1.4), cloud(0.24), { terrain: { canyons: { terraces: 0.7, mesas: 0.4, strength: 0.5 }, mountains: { height: 1.4 } } }]);
  world('salt-flat', 'nightglass-flats', 'Nightglass Flats',
    ['#0c1014', '#14181e', '#242a32', '#3c444e'], ['#2c2e34', '#1c1c20', '#121214'], ['#025c64', '#3cfce4'],
    [sea(0.26), weather(20, -6, 0.2), green(0.05), cloud(0.06), sun(6600, 1.2), air('#d4ecff', 0.85, 0.8), streams(2.6, 1.9), seaTint([700, 30, 30])],
    { tones: ['#121214', '#4c5058', '#24262c'], paint: { salt: '#34383e', saltDirty: '#121418' } });
  world('arid', 'inkstone-barrens', 'Inkstone Barrens',
    ['#0c100c', '#1c241c', '#3c4434', '#ece0c0'], ['#f4e8c8', '#1c1a1c', '#100e10'], ['#021c28', '#20808c'],
    [sea(0.1), weather(30, -4, 0.2), green(0.25, { rockiness: 1.6 }), cloud(0.08), blueRim, streams(1.4, 1.4, { terrain: { dunes: { coverage: 0.55 }, mountains: { height: 1.4 }, canyons: { mesas: 0.5 } } })],
    { tones: ['#f4e8c8', '#100c0c', '#b8a888'], paint: { sandPale: '#fcf4dc', rockDark: '#08060a' } });
  world('pelagic', 'gilded-tempest', 'Gilded Tempest',
    ['#04281c', '#083c28', '#2c5c34', '#6c7c40'], ['#c8bc94', '#6c5c3c', '#5c5c60'], ['#010a14', '#0c4454'],
    [weather(28, -8, 0.9), cloud(0.5, '#f8bc58', { highColor: '#fce4b0', cyclones: 2.2, hurricanes: 5, storminess: 1.8 }), sun(5200), air('#ffdc8c', 0.75, 0.8), { ocean: { optics: { plankton: 0 } } }]);

  // ---- Isles and keys
  world('archipelago', 'marigold-chain', 'Marigold Chain',
    ['#a44400', '#d46800', '#fc9800', '#fcc420'], ['#fcd470', '#c46c08', '#7c4008'], ['#04104c', '#1878c0'],
    [sea(0.72), isles(1, 0.9), land(20, 0.45, 1, { coast: 2.1 }), weather(28, 12, 0.7), green(1.6), cloud(0.2)]);
  world('archipelago', 'crimson-necklace', 'Crimson Necklace',
    ['#5c0204', '#8c0808', '#c8140c', '#ec4818'], ['#d89c7c', '#5c1c10', '#2c1814'], ['#000610', '#0c2c40'],
    [sea(0.62), isles(1, 1), land(20, 0.5, 1, { coast: 2.2, shelf: 0.03 }), weather(26, 8, 0.75), green(1.6), cloud(0.2), air('#ffd4a8', 0.75, 0.8)]);
  world('archipelago', 'frostmote-isles', 'Frostmote Isles',
    ['#2c3c44', '#4c6470', '#8ca4ac', '#d0e0e4'], ['#d8dce0', '#7c848c', '#3c444c'], ['#010812', '#0c3448'],
    [sea(0.7), isles(1, 0.8), land(14, 0.8, 1, { coast: 2.2 }), weather(0, -40, 0.65), green(0.4, { snow: 1.8, snowTemperature: 10, seaIce: 0.6 }), cloud(0.24), sun(6600)],
    { paint: { snow: '#fafcff', snowDirty: '#d0dce4' } });
  world('archipelago', 'obsidian-keys', 'Obsidian Keys',
    ['#040404', '#0a0a0a', '#141414', '#221e1c'], ['#f4f0e8', '#181414', '#0c0c0c'], ['#024c60', '#34e0d4'],
    [sea(0.66), isles(1, 0.9), land(16, 0.7, 1, { coast: 2, shelf: 0.08 }), weather(28, 14, 0.6), green(0.9, { reefs: 1.6 }), cloud(0.18), seaTint([500, 60, 45])],
    { paint: { volcanicRock: '#0c0a0a' } });
  world('archipelago', 'citron-isles', 'Citron Isles',
    ['#a47c00', '#d4a800', '#fcd800', '#fcf060'], ['#fcf4b0', '#b49420', '#887440'], ['#020c48', '#1448a0'],
    [sea(0.68), isles(1, 0.7), land(14, 0.75, 1, { coast: 2 }), weather(27, 10, 0.7), green(1.6), cloud(0.22)]);
  world('atoll', 'halo-reefs', 'Halo Reefs',
    ['#1c3c28', '#3c6c3c', '#a8bc7c', '#e4e4b8'], ['#fffcf0', '#e4d8b8', '#c8c0a8'], ['#020660', '#2468e0'],
    [sea(0.88), weather(28, 12, 0.7), green(0.7, { reefs: 2.6 }), cloud(0.16), seaTint([500, 140, 20]), { terrain: { atolls: { density: 1 }, continents: { shelf: 0.09 }, islands: { density: 0.8, archipelago: 0.9 } } }],
    { paint: { reef: '#c8e4fc', carbonate: '#f4fcff' } });
  world('atoll', 'sunburst-atolls', 'Sunburst Atolls',
    ['#a45c00', '#d88c00', '#fcbc04', '#fce058'], ['#fce480', '#e8a40c', '#a8781c'], ['#022c40', '#20bcac'],
    [sea(0.84), weather(30, 12, 0.6), green(1.3, { reefs: 2.6 }), cloud(0.18), { terrain: { atolls: { density: 1 }, continents: { shelf: 0.1 }, islands: { density: 0.9, archipelago: 0.8 } } }],
    { paint: { beach: '#fcd450' } });
  world('ocean', 'brazen-ring', 'The Brazen Ring',
    ['#3c3004', '#6c5808', '#a88c14', '#e4c03c'], ['#f4d084', '#a8701c', '#6c5428'], ['#010c18', '#146468'],
    [sea(0.64), isles(1, 0.8), land(12, 0.95, 0.95), weather(26, 4, 0.65), green(1.4), cloud(0.14, '#fff4e4'), sun(5800, 1.15), ring('dusty', '#ffb458', '#cc6c14', 1.35, 2.2), { display: { axialTilt: 0.42 }, rings: { brightness: 2.4 } }]);
  world('super-earth', 'thousand-keys', 'Thousand Keys',
    ['#04442c', '#08704c', '#14a874', '#74d4a4'], ['#fcecb4', '#c49448', '#8c7450'], ['#02305c', '#28e4d4'],
    [sea(0.7), isles(1, 1), land(20, 0.55, 1, { coast: 2.2, shelf: 0.1 }), weather(28, 6, 0.75), green(1.4, { reefs: 2.2 }), cloud(0.22)]);

  // ---- Divided worlds
  world('eyeball', 'cinder-eye', 'Cinder Eye',
    ['#7c1004', '#b42c08', '#146c54', '#48a474'], ['#d44c10', '#8c2004', '#3c0c04'], ['#02080c', '#0c3c40'],
    [sea(0.22), land(4, 1.4, 0.7, { fraction: 0.74 }), weather(52, -96, 0.6), green(1.3), cloud(0.1), sun(3600, 1.2), streams(1.6, 1.4)],
    { paint: { temperate: '#106048', boreal: '#0c4434', tundra: '#5c8c6c', moss: '#148060' } });
  world('eyeball', 'oracle-eye', 'Oracle’s Eye',
    ['#0c1410', '#18241c', '#34443c', '#5c6c60'], ['#5c5c60', '#2c2c30', '#1c1c20'], ['#000002', '#02101c'],
    [sea(0.96), weather(10, -110, 0.6), cloud(0.08), sun(6800, 1.1), seaTint([900, 700, 500]), { star: { azimuth: 30 }, aurora: { intensity: 2.6, color: '#3cffb4', color2: '#1cc8e4', latitude: 60, width: 2 } }],
    { paint: { snow: '#fcfeff', ice: '#e4f0fc' } });
  world('tidally-locked', 'ash-meridian', 'Ash Meridian',
    ['#242c28', '#4c5c54', '#84968c', '#c0ccc4'], ['#1c1c1e', '#0a0a0c', '#262628'], ['#02080c', '#183c48'],
    [sea(0.14), weather(72, -62, 0.25), green(1.3), cloud(0.14), sun(5600, 1.2), air('#c0d8e8', 0.8, 0.9), { star: { azimuth: 84 }, night: { glow: 2.4, ambient: 2.2 } }],
    { paint: { snow: '#e8ecf0', ice: '#c8d4de' }, spots: glows(9, [3, 7], [-150, -100]) });
  world('tidally-locked', 'ribbon-of-life', 'Ribbon of Life',
    ['#d8bc84', '#ccac74', '#e4cc98', '#f4e4b4'], ['#fcf0cc', '#dcb878', '#b49c7c'], ['#022c3c', '#18bcb4'],
    [sea(0.1), weather(66, -76, 0.45), green(1.2), cloud(0.14), sun(4600, 1.1)],
    { tones: ['#fcf0cc', '#c48c4c', '#e4cc98'], paint: { snow: '#6498a8', ice: '#2c6478', snowDirty: '#1c4050' },
      spots: belt(['#146c28', '#0c5820', '#1c7c2c'], 64) });
  world('continental', 'twin-crowns', 'Twin Crowns',
    ['#6c1c04', '#a43c04', '#d86c10', '#f4ac3c'], ['#f49c44', '#b4500c', '#6c301c'], ['#010a2c', '#10488c'],
    [sea(0.4), land(7, 1.35, 0.6, { coast: 1.6 }), weather(44, -82, 0.45), green(0.8, { snow: 1.8, snowTemperature: 10, seaIce: 2 }), cloud(0.1), sun(5800)],
    { paint: { snow: '#fbfdff', ice: '#cce4f4' } });
  world('super-earth', 'emerald-girdle', 'Emerald Girdle',
    ['#046414', '#089018', '#30c41c', '#a4ec34'], ['#d8d49c', '#7c8c3c', '#6c6c54'], ['#010c30', '#0c5c7c'],
    [sea(0.5), land(9, 1.1, 0.9), weather(34, -92, 0.85), green(1.8, { snow: 1.8, snowTemperature: 10, seaIce: 2 }), cloud(0.14)],
    { paint: { snow: '#f8fcff', ice: '#c4dcf0', tundra: '#c8d4c0' } });
  world('snow', 'hearthbelt', 'Hearthbelt',
    ['#6c4c04', '#a47c04', '#dcac14', '#fcdc54'], ['#d4b45c', '#8c6c14', '#5c4c2c'], ['#02242c', '#14908c'],
    [sea(0.36), land(10, 1.15, 0.9), weather(20, -100, 0.6), green(1.4, { snow: 2, snowTemperature: 6, seaIce: 2 }), cloud(0.14), sun(5600), coolDusk],
    { paint: { snow: '#f8fbff', ice: '#c8e0f0' } });

  // ---- Jungle moons and gardens
  world('jungle', 'hunters-moon', 'Hunter’s Moon',
    ['#043c3c', '#08686c', '#14a494', '#a4e0b4'], ['#c8a07c', '#6c4c38', '#4c4440'], ['#010814', '#0c3444'],
    [sea(0.4), weather(28, 12, 0.9), green(1.7), cloud(0.24), giant('hot-jupiter', 2), { system: { position: 322, moon: { orbit: 3.2 } }, star: { azimuth: -34, intensity: 1.55 }, display: { exposure: 1.2 } }]);
  world('jungle', 'pale-titans-garden', 'Pale Titan’s Garden',
    ['#1c5c04', '#3c9408', '#84cc14', '#dcec4c'], ['#f4e4bc', '#b48c54', '#8c7c68'], ['#012c3c', '#14a49c'],
    [sea(0.42), weather(29, 14, 0.9), green(1.7), cloud(0.24), giant('gas-helium', 5), { star: { azimuth: 20 } }]);
  world('forest', 'mosslight-moon', 'Mosslight Moon',
    ['#3c5c04', '#6c9008', '#acc814', '#e4e460'], ['#c4ac84', '#6c5c34', '#5c584c'], ['#012430', '#1c7c74'],
    [sea(0.36), weather(22, -10, 0.85), green(1.6), cloud(0.22), giant('temperate-gas-giant', 4), { system: { position: 326, moon: { orbit: 3.4 } }, star: { azimuth: -30 } }, streams(2, 1.5)]);
  world('swamp', 'giants-mere', 'Giant’s Mere',
    ['#1c4c04', '#3c8404', '#a4dc14', '#ecfc6c'], ['#d4b47c', '#6c4c24', '#4c443c'], ['#020806', '#0c2c20'],
    [sea(0.35), weather(26, 12, 0.95), green(1.8), cloud(0.18), giant('hot-gas-giant', 4), { star: { azimuth: 8, intensity: 1.4 }, display: { exposure: 1.15 } }, streams(3, 1.8)]);
  world('prairie', 'sky-sister-meadows', 'Sky Sister Meadows',
    ['#6c2c04', '#b45c08', '#e4940c', '#fcc844'], ['#f0d4a4', '#ac6428', '#7c6454'], ['#021c3c', '#2c9c9c'],
    [sea(0.36), weather(22, -12, 0.65), green(1.5), cloud(0.22), air('#ffe0b8', 0.75, 0.9), giant('ice-giant', 6), { star: { azimuth: 26 } }, streams(1.6, 1.4)]);
  world('gaia-world', 'crown-gardens', 'Crown Gardens',
    ['#043420', '#085c2c', '#1c9848', '#c4d884'], ['#fffaf0', '#d8c8a8', '#bcb4a8'], ['#012050', '#1c88d0'],
    [sea(0.56), weather(27, 2, 0.8), green(1.5, { reefs: 1.4 }), cloud(0.24), ring('crystal', '#eaf8ff', '#9cc8e8', 1.28, 2.15), { display: { axialTilt: 0.52 } }]);
  world('terran', 'triple-moon-vale', 'Triple Moon Vale',
    ['#2c4408', '#4c6c10', '#90a420', '#e4d05c'], ['#e8c890', '#a46c34', '#887060'], ['#04183c', '#30808c'],
    [sea(0.46), weather(24, -20, 0.65), green(1.3), cloud(0.22), { camera: { distance: 4.4 }, moons: [
      { radius: 0.34, distance: 4, type: 'rust', azimuth: 149, elevation: 24 }, { radius: 0.24, distance: 5, type: 'ice', azimuth: 209, elevation: -18 }, { radius: 0.15, distance: 3.2, type: 'regolith', azimuth: 145, elevation: -30 }] }]);
  world('terran', 'emberring-eden', 'Emberring Eden',
    ['#06483c', '#0c7458', '#24a870', '#b4dc84'], ['#f4dcb0', '#c47c4c', '#8c6454'], ['#021c40', '#24a4b4'],
    [sea(0.5), weather(26, -12, 0.75), green(1.4), cloud(0.26), ring('icy', '#fc946c', '#d8441c', 1.4, 2.35), { display: { axialTilt: 0.4 }, rings: { brightness: 1.9 } }]);
  world('forest', 'elderwood', 'The Elderwood',
    ['#021004', '#06240a', '#12440c', '#546018'], ['#c4a060', '#5c3c18', '#3c342c'], ['#064448', '#24d4c8'],
    [sea(0.14), weather(20, -6, 0.9), green(1.9), cloud(0.14), streams(3.2, 2, { terrain: { mountains: { height: 0.8 } } }), seaTint([600, 45, 40])]);
  world('monsoon', 'serpent-rivers', 'Serpent Rivers',
    ['#043c14', '#086c1c', '#34a418', '#a4d42c'], ['#e4b45c', '#a06c1c', '#745c34'], ['#3c2c04', '#e4ac14'],
    [sea(0.3), land(3, 1.6, 0.5, { shelf: 0.08 }), weather(30, 14, 0.95), green(1.8, { sediment: 2.6 }), cloud(0.14), streams(3.2, 2), { ocean: { optics: { sediment: '#c8941c', absorb: [60, 110, 600] } } }],
    { paint: { riverBed: '#c89c24' } });
  world('monsoon', 'stormbloom', 'Stormbloom',
    ['#b47c04', '#e4ac04', '#fcd80c', '#fcf46c'], ['#e0a060', '#a84c1c', '#745448'], ['#02103c', '#14648c'],
    [sea(0.46), weather(31, 10, 0.95), green(1.6), cloud(0.22, '#ffffff', { cyclones: 2, hurricanes: 3, storminess: 1.6 }), { colorway: { provinces: 0.6 } }, air('#ffe4bc', 0.8, 0.9)],
    { tones: ['#f4cc0c', '#e46414', '#54a41c'] });
  world('tropical', 'honeycloud-keys', 'Honeycloud Keys',
    ['#022c1c', '#04482c', '#147c3c', '#6ca444'], ['#e8c074', '#8c5c24', '#5c4c38'], ['#011c20', '#109c88'],
    [sea(0.6), land(12, 0.9, 1, { coast: 2, shelf: 0.06 }), isles(0.9, 0.6), weather(29, 14, 0.9), green(1.7), cloud(0.46, '#ffc468', { highColor: '#ffe0a8', cumulus: 2.2, cyclones: 1.4 }), air('#ffdc9c', 0.9, 1.1), sun(4800, 1.15)]);
  world('mediterranean', 'olive-kingdom', 'Olive Kingdom',
    ['#242c00', '#4c5404', '#7c7c0c', '#a89c34'], ['#ac9454', '#6c4420', '#847c68'], ['#012c30', '#1cc4a8'],
    [sea(0.52), land(14, 0.85, 1, { coast: 2.1, shelf: 0.07 }), isles(0.9, 0.6), weather(25, -2, 0.5), green(1.7, { reefs: 1.8 }), cloud(0.14), sun(5600)]);

  // ---- Lamplit worlds
  world('terran', 'azure-lamps', 'Azure Lamps',
    ['#043c30', '#0c6048', '#2c885c', '#b4c484'], ['#e4cca0', '#8c6444', '#6c645c'], ['#010c28', '#0c4c74'],
    [sea(0.46), land(9, 1.1, 0.9), cloud(0.12), lit(0.8, '#3ce4ff', 3, 94), { night: { ambient: 2.2 } }]);
  world('terran', 'greenlamp-reach', 'Greenlamp Reach',
    ['#0c2c14', '#1c4c1c', '#4c7c2c', '#a8a85c'], ['#c4ac84', '#6c4c34', '#54504c'], ['#02081c', '#0c3c44'],
    [sea(0.42), land(5, 1.4, 0.8), cloud(0.12), lit(0.9, '#5cff84', 3, 86), { night: { ambient: 2.4 } }]);
  world('continental', 'ruby-hearths', 'Ruby Hearths',
    ['#3c0c04', '#6c1c08', '#a4441c', '#d89458'], ['#d07c44', '#8c3414', '#4c241c'], ['#010820', '#0c3048'],
    [sea(0.42), land(9, 1.15, 0.85), cloud(0.12), air('#ffd8b0', 0.75, 0.9), lit(0.9, '#ff4418', 3.2, 88), { night: { ambient: 2.6 } }]);
  world('ocean', 'moonwake-ports', 'Moonwake Ports',
    ['#1c3444', '#34545c', '#6c8c88', '#c4d4c4'], ['#f0f0e8', '#8c9098', '#585c64'], ['#010a2c', '#1458a0'],
    [sea(0.56), isles(1, 0.8), land(14, 1, 1, { coast: 2.1 }), cloud(0.14), lit(1, '#e8f4ff', 3.4, 84), { night: { ambient: 3 } }]);
  world('tropical', 'firefly-keys', 'Firefly Keys',
    ['#043c24', '#0c642c', '#3c9c28', '#b4d458'], ['#fcecc0', '#b47c44', '#847058'], ['#01203c', '#18bcc4'],
    [sea(0.6), land(16, 0.75, 1, { coast: 2.2, shelf: 0.07 }), isles(1, 0.9), cloud(0.14), lit(0.9, '#e4ff3c', 3.2, 82), { night: { ambient: 2.6 } }]);
  world('savannah', 'caravan-roads', 'Caravan Roads',
    ['#5c3c04', '#8c6408', '#c89414', '#f4c84c'], ['#ecbc6c', '#b46c24', '#84543c'], ['#021c30', '#1c6c74'],
    [sea(0.3), cloud(0.1), lit(0.85, '#ffb01c', 3.4, 80), { surface: { roads: 2, urbanisation: 1.2 }, night: { ambient: 2.4 } }]);
  world('steppes', 'threadlight-steppe', 'Threadlight Steppe',
    ['#2c3c34', '#4c5c4c', '#8c9c7c', '#d4d4ac'], ['#dcd4bc', '#8c7c60', '#6c6860'], ['#041428', '#2c6474'],
    [sea(0.28), weather(18, -24, 0.5), cloud(0.08), lit(0.9, '#fff0c8', 3.2, 86), streams(1.8, 1.4), { surface: { roads: 2 }, night: { ambient: 2.6 } }]);
  world('desert', 'oasis-crowns', 'Oasis Crowns',
    ['#04442c', '#0c7444', '#3cac48', '#c8d45c'], ['#f4b458', '#c4701c', '#8c4c28'], ['#023c48', '#20e4d0'],
    [sea(0.2), weather(34, 10, 0.24), green(1), cloud(0.06), lit(1, '#70fff0', 3.4, 82), streams(2.2, 1.6), seaTint([700, 40, 30]), { night: { ambient: 2.6 } }]);
  world('boreal', 'winter-citadels', 'Winter Citadels',
    ['#04242c', '#0c3c44', '#2c6468', '#a4c4c4'], ['#a8b0b8', '#3c4450', '#545c68'], ['#010a24', '#0c3c60'],
    [sea(0.34), weather(2, -38, 0.6), green(1.3, { snow: 1.2, snowTemperature: 0, seaIce: 1 }), cloud(0.12), lit(0.9, '#b8dcff', 3.2, 90), { night: { ambient: 2.6 }, aurora: { intensity: 1.8, color: '#4cffb0', color2: '#2cc8e0', latitude: 62, width: 1.8 } }]);
  world('badlands', 'deepworks', 'The Deepworks',
    ['#3c1c08', '#5c2c0c', '#8c4c1c', '#c48c4c'], ['#d4743c', '#8c3410', '#54281c'], ['#04202c', '#1c7c78'],
    [sea(0.1), weather(26, -6, 0.3), green(0.4), cloud(0.06), { atmosphere: { tint: '#ffd8a8', limb: { color: '#ffae58', veilColor: '#ffc480' } } }, lit(1, '#f0f8ff', 4, 88), streams(1.6, 1.4), { night: { ambient: 2.8 }, surface: { urbanisation: 1.9, roads: 1.9 } }],
    { paint: { strata1: '#6c1c04', strata2: '#c45c18', strata3: '#8c340c', strata4: '#e8b478' } });

  // ---- Frontiers of fire and ice
  world('tundra', 'rimehold', 'Rimehold',
    ['#1c3c40', '#3c6468', '#84a8a0', '#d8e8dc'], ['#c8d4d4', '#6c7c80', '#44545c'], ['#021430', '#1cd4dc'],
    [sea(0.34), weather(6, -44, 0.6), green(1.1, { snow: 1.2, seaIce: 1.3 }), cloud(0.14), sun(6800), streams(2.4, 1.8), seaTint([700, 20, 20]), { hydrology: { lakes: { enabled: true, polar: 0.6 } } }]);
  world('tundra', 'blackfrost', 'Blackfrost Reach',
    ['#050608', '#0a0c10', '#14161c', '#24262c'], ['#201e20', '#0e0c0e', '#18161a'], ['#2c5464', '#bce0e0'],
    [sea(0.38), land(9, 1.15, 0.9), weather(12, -46, 0.65), green(0.9, { snow: 1.3, snowTemperature: 0, rockiness: 1.4 }), cloud(0.1), sun(6600), { terrain: { mountains: { height: 1.9, sharpness: 0.8 } } }],
    { paint: { snow: '#f8fbff', snowDirty: '#d0d8e0', tundra: '#16161c', moss: '#101418', rockDark: '#06060a', beach: '#0c0c10' } });
  world('boreal', 'pyre-pines', 'Pyre Pines',
    ['#04140c', '#0a2616', '#1c4024', '#7c642c'], ['#8c6c54', '#3c241c', '#2c2424'], ['#02060c', '#143038'],
    [sea(0.36), weather(12, -30, 0.6), green(1.6), cloud(0.24, '#d0bcac'), air('#e4f2ff', 1, 1.2), blueRim, { star: { azimuth: 58, intensity: 1.4 }, display: { exposure: 1.18 }, night: { glow: 2.4, ambient: 2 } }],
    { spots: glows(12, [2.5, 6.5], [-160, -80]) });
  world('highland', 'forge-highlands', 'Forge Highlands',
    ['#1c180c', '#2c2810', '#48401c', '#786c38'], ['#5c5040', '#28221a', '#201e1a'], ['#040a10', '#14343c'],
    [sea(0.18), weather(24, -8, 0.4), green(0.5, { rockiness: 1.6 }), cloud(0.12, '#c8bcb4'), air('#ffd498', 0.6, 0.8), sun(5600), { terrain: { mountains: { height: 1.7, sharpness: 0.8 } }, star: { azimuth: 64, intensity: 1.2 }, night: { glow: 2.4, ambient: 2.4 } }],
    { spots: glows(12, [3.5, 8], [-165, -75]) });
  world('alpine', 'ironspine', 'Ironspine',
    ['#3c1404', '#6c2408', '#a4441c', '#d8904c'], ['#c4642c', '#8c2c0c', '#6c2814'], ['#021c30', '#1c6c80'],
    [sea(0.26), weather(20, -22, 0.4), green(0.5, { snow: 1.1, snowTemperature: -4 }), cloud(0.1), sun(5600), { terrain: { mountains: { height: 2, sharpness: 0.85 } }, hydrology: { lakes: { enabled: true } } }],
    { paint: { rockDark: '#4c1404', rockLight: '#e09c68' } });
  world('alpine', 'skyteeth', 'Skyteeth',
    ['#021c14', '#043828', '#0c6c40', '#5ca45c'], ['#a8b8c8', '#4c5c74', '#343c54'], ['#012c34', '#14b4a0'],
    [sea(0.3), weather(22, -30, 0.75), green(1.5, { snow: 1.3, snowTemperature: 3 }), cloud(0.12), sun(6600), { terrain: { mountains: { height: 2.2, sharpness: 1 } }, hydrology: { lakes: { enabled: true } } }],
    { paint: { snow: '#fbfdff', ice: '#b4e0f4' } });
  world('swamp', 'brimstone-fens', 'Brimstone Fens',
    ['#3c3004', '#6c5c04', '#b4a804', '#ecdc2c'], ['#d8b41c', '#8c6404', '#443410'], ['#040402', '#242004'],
    [sea(0.4), weather(34, 14, 0.85), green(1.3), cloud(0.34, '#e8e0a0'), air('#e8e47c', 1.2, 1.6), sun(5800, 1.15), streams(3, 1.9), seaTint([500, 600, 800])]);
  world('desert', 'crater-lakes', 'Crater Lake Frontier',
    ['#1c4c24', '#3c7c2c', '#7cb038', '#d4d870'], ['#e8954c', '#b44c18', '#7c3420'], ['#024050', '#20e8e0'],
    [sea(0.14), weather(28, -4, 0.3), green(0.4), cloud(0.06), streams(1.2, 1.2), seaTint([700, 30, 30]), { terrain: { craters: { density: 0.9, basins: 12, maxRadius: 0.11, depth: 1.6, rays: 0.2, degradation: 0.25 }, dunes: { coverage: 0.2 } } }]);
  world('arid', 'cinderlands', 'The Cinderlands',
    ['#101010', '#1c1c1c', '#303030', '#585654'], ['#4c4a4a', '#141214', '#121014'], ['#040608', '#1c2c30'],
    [sea(0.08), weather(36, 8, 0.15), green(0.15), cloud(0.06), sun(6200, 1.15), air('#e4f2ff', 0.7, 0.8), blueRim, { terrain: { volcanoes: { count: 60, height: 1.4, activity: 0.8, hotspots: 16 } }, star: { azimuth: 62 }, night: { glow: 2.6, ambient: 2.6 } }],
    { tones: ['#6c6a68', '#121012', '#3c3a3a'], paint: { volcanicRock: '#080608' }, spots: glows(12, [4, 9], [-170, -60]) });
  world('snow', 'cinder-snows', 'Cinder Snows',
    ['#14181c', '#24282c', '#3c3c3c', '#6c6460'], ['#2c2424', '#141010', '#1c1818'], ['#063054', '#2c84a4'],
    [sea(0.28), weather(-6, -40, 0.55), green(0.2, { snow: 1.5, snowTemperature: 4 }), cloud(0.14, '#c8c4c4'), sun(7200, 1.1), blueRim, coolDusk, { terrain: { volcanoes: { count: 50, height: 1.5, activity: 0.7, hotspots: 14 } }, star: { azimuth: 74 }, night: { glow: 2.4, ambient: 2.2 } }],
    { spots: glows(12, [2.5, 6], [-160, -70]) });
  world('salt-flat', 'frostglass-flats', 'Frostglass Flats',
    ['#2c5c68', '#4c8c94', '#8cc4c4', '#d4f0ec'], ['#d4ecf4', '#84a8c0', '#54748c'], ['#013c50', '#1cf0e4'],
    [sea(0.14), weather(10, -26, 0.2), green(0.1), cloud(0.06), sun(7200), air('#d4ecff', 0.85, 0.8), streams(2.8, 1.8), seaTint([700, 20, 16])],
    { paint: { salt: '#d8f4fc', saltDirty: '#a4d4ec', rock: '#3c5874', rockDark: '#1c2c44' } });
  world('pelagic', 'ringed-deep', 'The Ringed Deep',
    ['#04281c', '#083c28', '#2c5c34', '#6c7c40'], ['#c8bc94', '#6c5c3c', '#5c5c60'], ['#012014', '#0c6c50'],
    [weather(24, -8, 0.8), cloud(0.34, '#f0f8f4', { cyclones: 1.6, hurricanes: 2 }), sun(6400, 1.1), ring('icy', '#c8d8e8', '#6c8aa4', 1.35, 2.3), { display: { axialTilt: -0.45 }, ocean: { optics: { plankton: 0 } } }]);
  // ---- Tatooine: a habitable desert under two suns and two moons.  The name and the idea come from Star Wars;
  // everything seen here is generated.
  const SAND = {
    sand: '#d9a866', sandPale: '#f0d298', sandRed: '#b37640', dust: '#d8b276', soil: '#c08e54', soilDark: '#86592f',
    gravel: '#a87e52', laterite: '#a66838', clay: '#c89c66', rock: '#93704a', rockRed: '#9a5a34', rockDark: '#5a3f2c',
    rockLight: '#c6a274', limestone: '#d8ba8a', scree: '#a68258', basalt: '#4c372a', strata1: '#865232', strata2: '#c48a50',
    strata3: '#a0663c', strata4: '#eaca92', beach: '#e4c088', riverDry: '#b68a56', riverBed: '#966c46', lakeBed: '#b29a72',
    salt: '#f6ecd4', saltDirty: '#dcc8a2',
  };
  // the plain world takes its sand by the seed: as it is, sun-bleached bone over tan stone, or deeper ochre and amber
  const SANDS = [
    {},
    { sand: '#dabc88', sandPale: '#f2deb4', sandRed: '#b8905a', dust: '#dac094', soil: '#c4a270', rock: '#9c8260', rockLight: '#ccb08a' },
    { sand: '#d99a3e', sandPale: '#f2c672', sandRed: '#ae6a26', dust: '#d8a456', soil: '#bc8036', rock: '#8c6032', rockLight: '#c2904e' },
  ];
  const steady = (tones) => ({ variant: 'classic', strength: 0, provinces: 0.3, tones });

  /** the desert itself, which all five share */
  const twinSuns = (rng) => {
    // patches near the face turned to the opening view, somewhere new for every seed
    const scattered = (lo, hi, [lat, lon], radius, more) => Array.from({ length: rng.int(lo, hi) }, () => Object.assign({
      lat: rng.range(-lat, lat), lon: FRONT + rng.range(-lon, lon), radius: rng.range(radius[0], radius[1]),
    }, more()));
    const massifs = scattered(3, 4, [42, 75], [10, 22], () => ({ color: '#86603c', strength: rng.range(0.6, 0.85), ragged: rng.range(1, 1.3), stretch: rng.range(1.3, 2.2) }));
    // dry lake beds: pale, drawn out east to west and broken at the edges
    const lakeBeds = scattered(2, 3, [34, 60], [5, 9], () => ({ color: '#f4dfae', strength: rng.range(0.65, 0.8), soft: 0.12, ragged: 1.5, solid: 0.35, stretch: rng.range(1.5, 2.4) }));
    return {
      sky: { nebula: rng.range(0.03, 0.12), milkyWay: rng.range(0.25, 0.5) }, rings: { enabled: false }, camera: { distance: 3.8 },
      star: { temperature: Math.round(rng.range(5700, 6100)), intensity: 1.08, angularRadius: 0.0058 },
      // the second sun, smaller and redder, stays close beside the first wherever that stands
      star2: {
        visible: true, offsetAz: rng.range(5, 8), offsetEl: rng.range(-4, -2), angularRadius: 0.0048,
        temperature: Math.round(rng.range(3500, 4000)), intensity: 0.9,
      },
      moons: [
        { radius: 0.085, distance: 7.5, type: 'regolith', azimuth: rng.range(146, 154), elevation: rng.range(16, 20) },
        { radius: 0.045, distance: 9.5, type: 'regolith', azimuth: rng.range(205, 215), elevation: rng.range(-14, -8) },
      ],
      display: { axialTilt: rng.range(0.1, 0.3) * (rng.chance(0.5) ? 1 : -1), spin: 0 },
      ocean: { enabled: false },
      terrain: {
        continents: { fraction: rng.range(0.55, 0.7) }, relief: { oceanDepth: 0.14, hills: 0.75 },
        dunes: { coverage: rng.range(0.6, 0.75), scale: rng.range(1, 1.4), height: 1.2 },
        canyons: { strength: rng.range(0.4, 0.6), rifts: rng.int(1, 3), mesas: rng.range(0.3, 0.5), terraces: 0.2 },
        saltFlats: { coverage: rng.range(0.18, 0.28) }, volcanoes: { activity: 0 },
        normalStrength: rng.range(1.5, 1.9), // dunes and mesas catch the light from orbit
      },
      climate: { equatorTemp: rng.range(38, 44), poleTemp: rng.range(8, 16), humidity: rng.range(0.03, 0.06) },
      hydrology: { rivers: { liquid: false, density: rng.range(0.6, 0.9) } },
      surface: { vegetation: 0, snow: 0, seaIce: 0, variation: 1.4, palette: Object.assign({}, SAND), regions: [...massifs, ...lakeBeds] },
      atmosphere: { density: rng.range(0.8, 0.92), haziness: rng.range(0.8, 1), tint: '#f4c892' },
      clouds: { coverage: rng.range(0.04, 0.08), cirrus: 0.3 },
      aurora: { intensity: 0 },
    };
  };
  const tatooine = (id, name, changes) => WS.gen.look('desert', {
    id, name, section: SECTIONS.imagined,
    make(rng, spec) {
      // shaded lee sides for the dunes, added to the world itself: a look that listed its terrain features would
      // replace the provinces and painted patches that are added after it
      spec.terrain.features = (spec.terrain.features || []).concat([{ name: 'landDuneLee', strength: 0.65, freq: 24, scale: 1, shadow: '#6a3a18' }]);
      return resolve(WS.gen.deepMerge(twinSuns(rng), changes(rng)));
    },
  });

  tatooine('tatooine', 'Tatooine', (rng) => ({
    surface: { palette: rng.pick(SANDS) },
    colorway: Object.assign(steady(['#b37640', '#e8c68c', '#86603c']), { strength: 0.5 }),
  }));

  // Seen from the night side: both suns just past the limb, and a few settlement lights below.
  tatooine('tatooine-binary-sunset', 'Tatooine · Binary Sunset', () => ({
    camera: { distance: 5.4, yaw: 0, pitch: 0.1 }, display: { exposure: 1.1 },
    star: { azimuth: 171, elevation: 3, temperature: 5200, intensity: 1.15, angularRadius: 0.0085 },
    star2: { visible: true, offsetAz: -5, offsetEl: -4, angularRadius: 0.0068, temperature: 3300, intensity: 1 },
    atmosphere: { density: 1.15, haziness: 1.35 }, surface: { civilization: 0.3 }, night: { lights: 1.9 },
    colorway: steady(['#b37640', '#e8c68c', '#86603c']),
  }));

  tatooine('tatooine-salt-pans', 'Tatooine · Salt Pans', () => ({
    terrain: { saltFlats: { coverage: 0.7 }, dunes: { coverage: 0.35 }, canyons: { strength: 0.2 } },
    colorway: steady(['#d8bc8a', '#f4ead0', '#a8845a']),
    surface: {
      palette: { sand: '#d0a670', sandPale: '#ecd6a8', salt: '#fdf8ea', saltDirty: '#e4d4b2' },
      regions: [
        { lat: 8, lon: -98, radius: 16, color: '#fbf2da', strength: 0.88, soft: 0.1, ragged: 1.5, solid: 0.45, stretch: 2.1 },
        { lat: -4, lon: -78, radius: 9, color: '#faf0d6', strength: 0.85, soft: 0.1, ragged: 1.5, solid: 0.4, stretch: 2.6 },
        { lat: -26, lon: -60, radius: 11, color: '#f6ead0', strength: 0.85, soft: 0.12, ragged: 1.5, solid: 0.4, stretch: 1.6 },
        { lat: 34, lon: -130, radius: 10, color: '#f8eed6', strength: 0.85, soft: 0.12, ragged: 1.4, solid: 0.4, stretch: 1.9 },
        { lat: 22, lon: -108, radius: 5, color: '#fcf6e4', strength: 0.9, soft: 0.1, ragged: 1.3, solid: 0.6, stretch: 2.4 },
        { lat: -12, lon: -128, radius: 16, color: '#8c6a46', strength: 0.7, ragged: 1.25, stretch: 1.8 },
        { lat: 26, lon: -58, radius: 12, color: '#8a6644', strength: 0.7, ragged: 1.25, stretch: 1.6 },
      ],
    },
  }));

  tatooine('tatooine-red-mesas', 'Tatooine · Red Mesas', () => ({
    terrain: { canyons: { strength: 0.95, rifts: 5, mesas: 0.85, terraces: 0.5, depth: 1.5 }, dunes: { coverage: 0.25 }, saltFlats: { coverage: 0.06 } },
    atmosphere: { tint: '#f0ac84' },
    colorway: steady(['#9c3c1c', '#d8925a', '#5c2a1c']),
    surface: {
      palette: {
        sand: '#c4764a', sandPale: '#e2aa72', sandRed: '#9c3c1c', dust: '#c68458', soil: '#a85a32', soilDark: '#6a321e', gravel: '#94583a',
        laterite: '#9c401e', rock: '#94442a', rockRed: '#a8401c', rockDark: '#4c2418', rockLight: '#c47a50', scree: '#9a5a3a',
        basalt: '#3c2018', strata1: '#6a2212', strata2: '#b65028', strata3: '#843018', strata4: '#e2a266',
      },
      regions: [
        { lat: 14, lon: -108, radius: 24, color: '#7c3018', strength: 0.75, ragged: 1.25, stretch: 1.7 },
        { lat: -20, lon: -70, radius: 19, color: '#6a2a18', strength: 0.75, ragged: 1.3, stretch: 1.9 },
        { lat: 30, lon: -54, radius: 12, color: '#e0a870', strength: 0.65, ragged: 1.1 },
      ],
    },
  }));

  // Before the water went: shallow turquoise seas and green shores on a world already turning to sand.
  tatooine('tatooine-before-the-sands', 'Tatooine · Before the Sands', () => ({
    ocean: { enabled: true, coverage: 0.14, optics: { absorb: [700, 55, 45], deep: '#044460' } },
    hydrology: { rivers: { liquid: true, density: 1 }, lakes: { enabled: true } },
    climate: { equatorTemp: 30, poleTemp: 0, humidity: 0.4 },
    terrain: { canyons: { rifts: 0 }, dunes: { coverage: 0.4 }, saltFlats: { coverage: 0.14 } }, // water in a rift would draw a thin arc
    clouds: { style: 'water', coverage: 0.3 },
    colorway: steady(['#8a8c3c', '#d8b070', '#86603c']),
    surface: {
      vegetation: 0.75,
      palette: {
        grass: '#7c9038', shrub: '#6a7636', forest: '#365c2a', forestDry: '#6c6e2e', forestTropical: '#2c562a', savanna: '#a8903c',
        grassDry: '#b89c4c', steppe: '#b89a50', wetland: '#36583a', moss: '#52702c', beach: '#f2dea8', seabedShallow: '#40b8a8',
        reef: '#389c90', sediment: '#b89c68',
      },
      regions: [
        { lat: -18, lon: -62, radius: 16, color: '#b08650', strength: 0.65, ragged: 1.3, stretch: 1.8 },
        { lat: 26, lon: -122, radius: 18, color: '#c49a5c', strength: 0.65, ragged: 1.3, stretch: 1.6 },
      ],
    },
  }));
})();
