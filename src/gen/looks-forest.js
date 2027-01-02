// Forest palettes: each Forest world here is read off a handful of colours, chosen by how much of the ground each one
// paints.  world() and its settings are described in looks-living.js.
(function () {
  'use strict';
  const { world, section, mix, pale, sea, weather, cloud, air, sun, green } = window.WS.gen.lookKit.living;

  // On the Forest type the ground shows, by share of the surface: the canopy, the lighter woods, then grasses, the wet
  // lowland woods and bare rock.  The boreal and rainforest slots hardly show, so the canopy carries them.
  //   canopy  the main woods          light  the lighter woods      lush    the deepest stands     accent  dry woods and scrub
  //   grass   clearings               straw  dry grass              wet     lowland woods          rock / sand / soil  the ground
  //   sea     open water              shoal  shallows, lakes and rivers
  const palette = (id, name, c, sets = [], tones = [c.canopy, c.light, c.lush]) => world('forest', id, name,
    [c.canopy, c.canopy, c.grass, c.straw], [c.sand, c.soil, c.rock], [c.sea, c.shoal],
    [{ hydrology: { rivers: { liquid: true, density: 1.8, width: 1.4 }, lakes: { enabled: true } } }, ...sets],
    { tones, paint: {
      temperate: c.canopy, boreal: mix(c.canopy, c.lush, 0.4), rain: c.lush, tropic: mix(c.canopy, c.lush, 0.65),
      savanna: c.light, moss: mix(c.light, c.canopy, 0.5), grass: c.grass, dryGrass: c.straw, steppe: mix(c.grass, c.straw, 0.5),
      dryWood: c.accent, shrub: mix(c.accent, c.canopy, 0.35), crop: pale(c.straw, 0.12), wet: c.wet,
      beach: pale(c.sand, 0.2), riverBed: mix(c.shoal, c.sea, 0.35), silt: mix(c.shoal, c.sand, 0.35),
      // the wet woods are full of small lakes: dark beds, or they read as confetti
      lakeBed: mix(c.wet, c.sea, 0.5),
    } });

  /** how much light the water swallows in red, green and blue: the least swallowed colour is the one it shows */
  const water = (absorb) => ({ ocean: { optics: { absorb, plankton: 0 } } });

  // ---- Forests of the world
  section('earth');
  // scarlet maples among dark cedars, over jade rivers
  palette('momiji', 'Momiji', {
    canopy: '#a81c0c', light: '#e0640c', lush: '#6c0c04', accent: '#f09018', grass: '#586820', straw: '#c89430',
    wet: '#142c18', rock: '#57524e', sand: '#c8b498', soil: '#4a3020', sea: '#021c26', shoal: '#2c9478',
  }, [sea(0.34), weather(20, -8, 0.75), green(1.5), cloud(0.24, '#fff4ec'), water([500, 70, 80])], ['#7c0804', '#183820', '#e87818']);

  // pale gold aspen against blue spruce and granite
  palette('aspen-gold', 'Aspen Gold', {
    canopy: '#e8b414', light: '#f8d448', lush: '#1c4444', accent: '#d88c10', grass: '#a89c3c', straw: '#e8d480',
    wet: '#163430', rock: '#a8a8a4', sand: '#d8d4c8', soil: '#5c4c3c', sea: '#041c44', shoal: '#3c88a8',
  }, [sea(0.28), weather(16, -22, 0.55), green(1.45, { snow: 1 }), cloud(0.2), air('#d4e4fc', 0.95, 0.9), sun(6000, 1.1),
    { terrain: { mountains: { height: 1.5 } } }], ['#f4c818', '#1c484c', '#d4d0c4']);

  // larches turned ochre around milk-jade glacier lakes
  palette('kanas-larches', 'Kanas Larches', {
    canopy: '#b8780c', light: '#dca428', lush: '#1c3418', accent: '#a05408', grass: '#807828', straw: '#d8bc60',
    wet: '#102814', rock: '#8c8880', sand: '#d8d0bc', soil: '#5c4830', sea: '#14505c', shoal: '#9cdcc8',
  }, [sea(0.24), weather(12, -24, 0.65), green(1.45, { snow: 1.1, sediment: 1.6 }), cloud(0.18), water([300, 80, 95]),
    { terrain: { mountains: { height: 1.6, sharpness: 0.8 } }, hydrology: { rivers: { liquid: true, density: 2.6, width: 1.8 }, lakes: { enabled: true, minCells: 1 } },
      ocean: { optics: { sediment: '#a8d8c8' } } }], ['#c88c14', '#183420', '#b0a484']);

  // red bark and red soil under dusty sage crowns, with the sea fog rolling in
  palette('redwood-coast', 'Redwood Coast', {
    canopy: '#485c34', light: '#9c5430', lush: '#263c24', accent: '#a44c24', grass: '#8c7c44', straw: '#b89064',
    wet: '#24342a', rock: '#7c4c38', sand: '#c8a884', soil: '#8c3818', sea: '#0a2430', shoal: '#4c8484',
  }, [sea(0.5), weather(17, 2, 0.8), green(1.5), cloud(0.42, '#eceeea', { stratocumulus: 2.2, cumulus: 0.5 }), air('#dce4e4', 1.05, 1.5), sun(5600)],
    ['#a8481c', '#304c2c', '#b4a888']);

  // eucalyptus hills in their own blue haze, cut by sandstone gorges
  palette('blue-gum', 'Blue Gum Hills', {
    canopy: '#386860', light: '#648c78', lush: '#183c40', accent: '#b0905c', grass: '#8c946c', straw: '#c4ac74',
    wet: '#163438', rock: '#c88c50', sand: '#e0bc84', soil: '#a4682c', sea: '#062844', shoal: '#3c90a0',
  }, [sea(0.26), weather(24, 2, 0.5), green(1.35), cloud(0.14), air('#9cc0ff', 1.1, 1.6), sun(5900, 1.1),
    { terrain: { canyons: { strength: 0.9, mesas: 0.7, terraces: 0.3, strata: 0.7, depth: 1.4 } } }], ['#2c5c64', '#c88c50', '#74948c']);

  // pale mint slopes lost in drifting mist
  palette('cloud-forest', 'Cloud Forest', {
    canopy: '#1c6c58', light: '#6cbc94', lush: '#0c3c34', accent: '#a4d4a4', grass: '#8cc498', straw: '#c4dcb4',
    wet: '#0c342c', rock: '#7c8c84', sand: '#c8d4c0', soil: '#3c3c2c', sea: '#0a2c34', shoal: '#54b4a8',
  }, [sea(0.34), weather(22, 10, 1), green(1.8), cloud(0.72, '#f6fffa', { cumulus: 2, veil: 1, stratocumulus: 1.6 }), air('#e0f4f0', 1.1, 1.9),
    { terrain: { mountains: { height: 1.6 } } }], ['#24806c', '#0c3c34', '#94d0a4']);

  // old cedars rising red out of deep moss, teal water in the gorges
  palette('yakushima', 'Yakushima Moss', {
    canopy: '#244808', light: '#8c3c18', lush: '#163c0c', accent: '#a84420', grass: '#5c7c14', straw: '#8c5c24',
    wet: '#12300a', rock: '#6c645c', sand: '#b4a890', soil: '#54281a', sea: '#02202c', shoal: '#1c8c80',
  }, [sea(0.3), weather(21, 2, 0.95), green(1.85), cloud(0.34, '#eef6f0', { cumulus: 1.6 }), air('#d4ece4', 1, 1.3),
    { terrain: { mountains: { height: 1.7, sharpness: 0.8 } }, hydrology: { rivers: { liquid: true, density: 2.8, width: 1.6 }, lakes: { enabled: true } } }],
    ['#3c640c', '#8c3818', '#103c20']);

  // bronze-olive rainforest, tea-brown water and white quartz shores
  palette('tarkine', 'Tarkine', {
    canopy: '#545014', light: '#8c7820', lush: '#2c3008', accent: '#a46c18', grass: '#90843c', straw: '#b4985c',
    wet: '#24200a', rock: '#a8a498', sand: '#e8e4d4', soil: '#3c2810', sea: '#06100c', shoal: '#8c6414',
  }, [sea(0.42), weather(15, -2, 0.9), green(1.7), cloud(0.38, '#f0f2ee'), water([60, 150, 420]), air('#e4e8e4', 0.9, 1.1),
    { hydrology: { rivers: { liquid: true, density: 2.4, width: 1.6 }, lakes: { enabled: true } } }], ['#6c5c14', '#2c3408', '#c4bca0']);

  // mahogany beeches in cream limestone glades, above slate-blue water
  palette('copper-beech', 'Copper Beech', {
    canopy: '#54180c', light: '#d4bc8c', lush: '#2c0c04', accent: '#a4641c', grass: '#8c8454', straw: '#e0cc9c',
    wet: '#1c140c', rock: '#a4987c', sand: '#c4b494', soil: '#806244', sea: '#0c1a2c', shoal: '#6c8490',
  }, [sea(0.38), weather(18, -14, 0.65), green(1.45), cloud(0.24, '#fff6ea'), water([300, 110, 90]), sun(5300, 1.1)],
    ['#5c1808', '#d8c498', '#6c6c40']);

  // every branch furred white, over ink-blue water
  palette('hoarfrost', 'Hoarfrost', {
    canopy: '#b8d4d8', light: '#e4f0f0', lush: '#54787c', accent: '#8cacb0', grass: '#a4bcb4', straw: '#d8e4dc',
    wet: '#243c44', rock: '#68747c', sand: '#c8d2d6', soil: '#40484c', sea: '#010a14', shoal: '#2c5c74',
  }, [sea(0.34), weather(2, -34, 0.6), green(1.5, { snow: 1.3, snowTemperature: -2 }), cloud(0.14, '#ffffff'), air('#dcecfc', 0.9, 0.8), sun(6400, 1.05)],
    ['#e8f4f6', '#3c646c', '#a4c0c4']);

  // evergreen woods between snow-capped volcanoes and black sand
  palette('valdivian-woods', 'Valdivian Woods', {
    canopy: '#0c3c30', light: '#1c5440', lush: '#042018', accent: '#5c6c34', grass: '#4c6c3c', straw: '#8c8c54',
    wet: '#061c16', rock: '#585652', sand: '#3c3834', soil: '#241c16', sea: '#02101a', shoal: '#185464',
  }, [sea(0.36), weather(16, -10, 0.9), green(1.7, { snow: 1.4, snowTemperature: 3 }), cloud(0.2), air('#d4e4f4', 1, 1),
    { terrain: { volcanoes: { count: 12, height: 1.6, activity: 0.05, shields: 0 }, mountains: { height: 1.7, sharpness: 0.75 } } }], ['#10483a', '#44403a', '#062418']);

  // ---- Late light
  section('skies');
  // a low amber sun raking across the treetops
  palette('golden-hour', 'Golden Hour', {
    canopy: '#3c5410', light: '#807014', lush: '#182c08', accent: '#c88410', grass: '#b08820', straw: '#e0ac38',
    wet: '#10200a', rock: '#8c6c4c', sand: '#d0a870', soil: '#5c3818', sea: '#03121c', shoal: '#2c6c58',
  }, [sea(0.34), weather(22, -8, 0.6), green(1.4), cloud(0.22, '#ffd8a0'), air('#ffd0a0', 1.05, 1.5), sun(3900, 1.35),
    { star: { azimuth: 72, elevation: 10 }, display: { exposure: 1.15 } }], ['#c89018', '#1c3408', '#a47024']);
})();
