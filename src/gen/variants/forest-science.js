// Forest palette variants drawn from what is known about leaves, soils and water.  They recolour a world and keep its
// sky and land, and are listed under Palette variant only: `chosen` keeps the seed from ever picking one (palettes.js),
// so every Forest world made before them looks as it did.
(function () {
  'use strict';
  const WS = window.WS;

  // vegetation first (the canopy covers the most ground), then the ground, then the water.  Lake beds stay dark: the
  // wet woods are full of small lakes, and bright beds read as confetti.
  const ORDER = [
    ['forest', 'forestTropical', 'rainforest', 'boreal', 'forestDry', 'savanna', 'grass', 'grassDry', 'steppe', 'shrub', 'moss', 'wetland', 'tundra', 'crop'],
    ['soil', 'soilDark', 'sand', 'sandPale', 'sandRed', 'beach', 'laterite', 'rock', 'rockDark', 'rockLight'],
    ['seabedShallow', 'reef', 'sediment', 'riverBed', 'lakeBed'],
  ];
  const variant = (name, vegetation, ground, water, more) => {
    const palette = {};
    [vegetation, ground, water].forEach((list, g) => list.split(' ').forEach((hex, i) => { palette[ORDER[g][i]] = '#' + hex; }));
    return Object.assign({ name, chosen: true, jitter: 0.25, provinceStrength: 0.4, surface: { palette } }, more);
  };

  WS.gen.paletteVariants('forest', [
    // Red-dwarf light is dim and mostly infrared: leaves that use all of it might look nearly black (Nancy Kiang's work)
    variant('red dwarf black leaves',
      '15130e 121410 0e100c 0c0e0c 241a12 2a2218 26221a 3a3020 32291c 1c1610 181a12 0c0e0a 2e2820 3a3020',
      '4a3c32 2a221c 9a8878 b4a290 6a4c3c b4a290 6a4432 6a5e56 3a322e 8c8078',
      '2c4c50 1c3438 5a4c40 1c2426 0a0c0c',
      { provinces: ['#0a0a08', '#2a1c14', '#1c2018'], ocean: { optics: { deep: '#06121a', sediment: '#5a4c40' } } }),
    // Around a hotter star, pigments would take in the blue and leaves look green to gold (Nancy Kiang's work)
    variant('f star golden leaves',
      '8c7814 7c7412 5c6414 5c5418 c08818 c89c20 a89c20 d0b448 b8a030 9c6c10 8c9418 4c5410 a08c50 dcc040',
      '7c6448 4c3c28 d8c8a0 e8dcc0 b48c50 e8d8b4 a87840 8c847c 565048 b8b0a4',
      '2c7c94 1c5c74 9c8c50 2c5c64 10201c',
      { provinces: ['#c89818', '#6c7414', '#d8a830'], ocean: { optics: { deep: '#041c3c', sediment: '#9c8c50' } } }),
    // In autumn the green breaks down: golds were in the leaf all year, reds are made new, most in bright light
    variant('autumn pigments',
      'c07818 546c20 3c5420 243c24 a01c14 ac1c14 c8a018 dcb840 a88430 8c1c1c 5c6c24 5c1c14 8c4c28 c8a830',
      '6a4a30 40281a c8ae84 dcc8a4 a8643c dcccac 945834 70665a 48403a 968a7a',
      '2c6c7c 1c4c60 8a744c 2c4c50 101c1c',
      { provinces: ['#a81c14', '#d8a014', '#44601c'], ocean: { optics: { deep: '#06203a', sediment: '#8a744c' } } }),
    // The muted olive greens a satellite measures once the air's blue is taken out
    variant('true colour from orbit',
      '1a2a16 142612 142c14 1c2c20 5c5430 7c6438 60582c a89468 947c58 4c4c2c 3c4c24 14201c 6c6450 7c7c44',
      '6c543c 3c2c1c c0a878 d4c098 9c6c48 c8b890 8c5c40 6c645c 443c34 9c9488',
      '1c5c6c 124454 7c7050 1c3c44 0c1c20',
      { provinces: ['#1c2c18', '#6c6438', '#34442c'], ocean: { optics: { deep: '#04142c', sediment: '#7c7050' } } }),
    // Oxisols: tropical soils leached until iron oxides turn them red, under rainforest
    variant('oxisol red earth',
      '145c24 0e5420 0c441c 1c3c24 5c6c1c b45424 a8481c c06428 9c3c18 7c3818 3c6420 1c3418 a06040 8c8430',
      'a8401c 6c2410 d89060 e4a87c b44c20 d8a878 b84818 8c4c30 5c2c1c c48c68',
      '4c7c5c 2c5c48 a86c34 5c4c30 14201c',
      { provinces: ['#a43c14', '#145020', '#6c2c14'], ocean: { optics: { deep: '#042028', sediment: '#a86c34' } } }),
    // Podzol (Spodosol): acid needle litter leaves an ash-grey layer over rust, under dark conifers
    variant('podzol taiga',
      '122a28 1a3830 16322a 0e2424 6c5c30 b8b4a4 c0bcb0 d4d0c4 a8a090 8c5c34 60705c 1c2c2c b0aca0 a09864',
      'a8643c 4c3828 c8c4bc dcd8d0 a87048 d4d0c8 8c5430 807c78 4c4844 b4b0a8',
      '4c6454 34483c 8c7450 2c3830 0c1210',
      { provinces: ['#c8c4bc', '#182c24', '#8c5430'], ocean: { optics: { deep: '#08141c', sediment: '#8c7450' } } }),
    // Serpentine ground: little calcium, much magnesium and nickel, so growth is sparse and stunted
    variant('serpentine barrens',
      '637258 5a6a50 4c5c44 34443a 7c6c44 a86c48 a4a890 bcb090 8c9884 787c62 6c7454 465c50 8c8c78 a8a074',
      '94542c 5c3420 a8ac94 c0c4ac a05c34 bcc0a8 9c4c28 687864 3c4c40 8ca08c',
      '44807c 30605c 8c8060 34504c 10201c',
      { provinces: ['#6c8070', '#9c5c34', '#3c4c34'], ocean: { optics: { deep: '#042430', sediment: '#8c8060' } } }),
    // Humus stains water cola-brown, the far end of the Forel-Ule scale; white sand lines its shores
    variant('humic blackwater',
      '1c3c1c 183818 123016 142c20 5c4c1c 6c5c24 4c5c1c 8c7430 7c6c30 3c3814 34441c 1c2814 6c5c3c 8c7c34',
      '5c3c20 342010 d8ccac e8e0c8 a86c30 e4dcc4 8c5020 6c6458 403a32 9c9486',
      'a86814 7c4a0c 8c5410 6c3c08 140c04',
      { provinces: ['#0c2410', '#4c3010', '#143018'], ocean: { optics: { absorb: [40, 150, 520], deep: '#1a0e04', sediment: '#8c5410' } } }),
  ]);
})();
