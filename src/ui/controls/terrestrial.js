// Shared controls of the terrestrial worlds: the generation parameters of gen/terrain and the render parameters of
// render/terrestrial.  Tectonics and colourways have their own files; this one never touches those paths.
(function () {
  'use strict';
  const WS = window.WS;
  const CT = WS.controls;
  const ATMOS = WS.render.terrestrial?.ATMOSPHERES || { earth: 1 };

  const hasAir = (s) => (s.atmosphere?.density ?? 0) > 0;
  const hasOcean = (s) => !!s.ocean?.enabled;
  const hasClouds = (s) => !!s.clouds && ((s.clouds.coverage ?? 0) > 0 ||
    Object.values(s.clouds.systems || {}).some((v) => v && v.enabled !== false && (v.amount ?? 1) > 0));
  // cloud systems flash on their own (towers, megastorms, eruption plumes; chevron and squall walls unless set to 0)
  const hasStorms = (s) => hasClouds(s) && ((s.clouds?.storminess ?? 0) > 0 ||
    (s.clouds?.hurricanes ?? 0) > 0 || (s.clouds?.cyclones ?? 0) > 0 ||
    Object.entries(s.clouds?.systems || {}).some(([k, v]) => v && v.enabled !== false && (v.amount ?? 1) > 0 &&
      (/storm|thunder|hurricane|cyclone|plume/i.test(k) || (/chevrons|fronts/i.test(k) && (v.storm ?? 1) > 0))));
  const hasDunes = (s) => (s.terrain?.dunes?.coverage ?? 0) > 0;
  const hasCraters = (s) => (s.terrain?.craters?.density ?? 0) > 0;
  const hasLava = (s) => !!s.terrain?.lava?.enabled;
  const hasShell = (s) => !!s.terrain?.iceShell?.enabled;
  const hasConvection = (s) => !!s.terrain?.convection?.enabled;
  const hasRivers = (s) => hasOcean(s) || !!s.hydrology?.rivers?.enabled;
  const hasCities = (s) => (s.surface?.civilization ?? 0) > 0 ||
    ['hive-world', 'fungal', 'gaia-world', 'tidally-locked', 'geothermal'].includes(WS.gen.baseOf(s));

  const r = (path, label, min, max, step, hint, extra) => Object.assign({ path, label, min, max, step, hint }, extra);
  const t = (path, label, hint, extra) => Object.assign({ path, label, type: 'toggle', hint }, extra);
  const pick = (path, label, options, hint, extra) => Object.assign({ path, label, type: 'select', options, hint }, extra);
  const col = (path, label, hint, extra) => Object.assign({ path, label, type: 'color', hint }, extra);

  // Shared with the cloud-system schema below: degrees read as whole numbers, tiny scales as fine steps.
  const stepOf = (p) => p.step || (p.max - p.min > 12 ? 1 : p.max - p.min > 3 ? 0.1 : p.max - p.min > 0.2 ? 0.05 : 0.005);
  const SYS_LABEL = {
    lat: 'Centre latitude', width: 'Band width', hemi: 'Hemisphere', level: 'Pooling height', valley: 'Valleys only',
    sea: 'Over water', size: 'Feature size', breaks: 'Gaps in the deck', grain: 'Granular texture', stretch: 'Zonal stretch',
    open: 'Open cells', ocean: 'Over the sea', patch: 'Patchiness', rosette: 'Flower cells', puffs: 'Puffiness',
    count: 'Number of systems', bands: 'Number of bands', contrast: 'Band contrast', eddies: 'Eddies',
    spacing: 'Spacing', angle: 'Angle', beads: 'Beaded streets', arms: 'Spiral arms', tight: 'Spiral tightness',
    eye: 'Eye size', texture: 'Storm texture', tint: 'Secondary colour', dark: 'Dark colour', glow: 'Self glow',
    hero: 'Hero system faces view', substellar: 'Centred on the star', land: 'Over land', heading: 'Travel direction',
    length: 'Arc length', curve: 'Bending', trail: 'Trailing veil', wall: 'Wall height', veil: 'Veil cover', lobes: 'Lobes',
    twist: 'Twist', thin: 'Wispy', alternate: 'Alternate arms', density: 'Density', cluster: 'Clustering',
    anvil: 'Anvil tops', popcorn: 'Popcorn tops', source: 'Source of plumes', hook: 'Hook shape',
    sides: 'Polygon sides', speed: 'Drift speed', radius: 'Ring radius', frequency: 'Frequency',
  };
  const sysLabel = (k) => SYS_LABEL[k] || String(k).replace(/(^|_)(\S)/g, (m, a, b) => ' ' + b.toUpperCase()).trim();

  CT.register('terrestrial', () => [
    {
      id: 'continents', controls: [
        t('terrain.continents.enabled', 'Continental crust', 'Off: one uniformly rocky shell, with no coasts or shallow seas.', { def: true, random: false }),
        r('terrain.continents.count', 'Land masses', 1, 20, 1, 'Number of large continents and cratons.', { def: 6, format: 'int', random: [4, 11], when: (s) => !!s.terrain?.continents?.enabled }),
        r('terrain.continents.size', 'Continent size', 0.25, 1.8, 0.05, 'How far each land mass spreads.', { def: 1, random: [0.7, 1.3], when: (s) => !!s.terrain?.continents?.enabled }),
        r('terrain.continents.fragmentation', 'Coastline detail', 0, 1, 0.02, 'Smooth outlines, or deeply broken coastlines.', { def: 0.55, format: 'pct', random: [0.3, 0.8], when: (s) => !!s.terrain?.continents?.enabled }),
        r('terrain.continents.coast', 'Coastline roughness', 0.2, 2.2, 0.05, 'How ragged and indented the shorelines are.', { def: 1, random: [0.7, 1.6], when: (s) => !!s.terrain?.continents?.enabled }),
        r('terrain.continents.shelf', 'Shallow shelf', 0.005, 0.1, 0.002, 'Width of the sunlit shelf around each coast.', { def: 0.022, when: (s) => !!s.terrain?.continents?.enabled && hasOcean(s) }),
      ],
    },
    {
      id: 'relief', controls: [
        r('terrain.heightScale', 'Overall relief', 0.002, 0.025, 0.0005, 'Height of the whole landscape above and below the datum.', { def: 0.009, random: [0.005, 0.016] }),
        r('terrain.normalStrength', 'Surface ruggedness', 0.2, 5, 0.05, 'How strongly slopes catch the light up close.', { def: 1, format: 'x', random: [0.6, 1.6] }),
        r('terrain.warp', 'Regional warping', 0, 2.5, 0.05, 'Large-scale swirls of regions and landform borders.', { def: 1, random: [0.5, 1.8] }),
        r('terrain.relief.hills', 'Rolling hills', 0, 2, 0.05, 'Gentle undulation of the ground.', { def: 1, random: [0.4, 1.5] }),
        r('terrain.relief.highlands', 'Highland swells', 0, 2, 0.05, 'Broad raised country above the plains.', { def: 1, random: [0.4, 1.5] }),
        r('terrain.relief.roughness', 'Ground roughness', 0.2, 2, 0.05, 'Small-scale crumpling of the terrain.', { def: 1, random: [0.6, 1.5] }),
        r('terrain.relief.oceanDepth', 'Ocean depth', 0.05, 1, 0.01, 'Depth of the abyssal basins below the shore.', { def: 0.5, when: hasOcean }),
        r('terrain.relief.dichotomy', 'Two-faced ground', 0, 0.6, 0.01, 'Lifts one hemisphere above the other.', { def: 0, format: 'pct', random: [0, 0.25] }),
        r('terrain.relief.polarBias', 'Polar lift', -0.3, 0.3, 0.01, 'Raises or lowers the poles relative to the equator.', { def: 0, random: [-0.1, 0.1] }),
        r('terrain.mountains.height', 'Mountain height', 0, 2.2, 0.05, 'Height of every mountain range.', { def: 1, format: 'x', random: [0.5, 1.5] }),
        r('terrain.mountains.erosion', 'Mountain erosion', 0, 2, 0.05, 'How far weathering rounds the ranges down.', { def: 1, random: [0.5, 1.5] }),
        r('terrain.mountains.sharpness', 'Peak sharpness', 0, 1, 0.05, 'Soft rounded summits, or knife-edge ridges.', { def: 0.55, format: 'pct' }),
        r('shading.relief', 'Relief shading', 0, 3, 0.05, 'Strength of the baked slopes in the lighting.', { def: 1, format: 'x', random: [0.6, 1.6] }),
        r('shading.terrainShadows', 'Terrain shadows', 0, 1, 0.05, 'Self-shadowing of ridges and valleys.', { def: 1, format: 'pct' }),
        r('shading.photometry', 'Airless shading', 0, 1, 0.05, 'Retroreflection of dusty, airless ground; automatic follows the air.', { def: null, nullable: true, format: 'pct', random: false, when: (s) => !hasAir(s) }),
        r('shading.detail', 'Close-up detail', 0, 2, 0.05, 'Fine relief visible when the camera comes close.', { def: 1, format: 'x', when: () => true }),
        t('shading.closeup', 'Close-up landforms', 'Procedural surface detail (regolith and craters, wind-blown dunes, rock and drainage colour, snow and mountain landforms) that emerges as the camera comes close; applies to barren, desert, dune, arid, badlands, alpine, highland, steppes, terran and continental worlds.', { def: true, random: false, when: (s) => WS.CLOSE_TYPES.has(WS.gen.baseOf(s)) }),
      ],
    },
    {
      id: 'volcanism', controls: [
        r('terrain.volcanoes.arcs', 'Volcanic arcs', 0, 2, 0.05, 'Chains of volcanoes above subduction zones.', { def: 1, random: [0.3, 1.5], when: (s) => !!s.terrain?.continents?.enabled }),
        r('terrain.volcanoes.hotspots', 'Hotspots', 0, 20, 1, 'Isolated plumes rising through the crust.', { def: 5, format: 'int', random: [1, 12] }),
        r('terrain.volcanoes.chains', 'Volcanic chains', 0, 2, 0.05, 'How strongly hotspots form lines.', { def: 1, random: [0.4, 1.5] }),
        r('terrain.volcanoes.count', 'Volcano count', 0, 120, 2, 'Number of individual cones on the surface.', { def: 0, format: 'int', random: [0, 60] }),
        r('terrain.volcanoes.size', 'Volcano size', 0, 2, 0.05, 'Breadth of each cone.', { def: 1, format: 'x', random: [0.6, 1.4], when: (s) => (s.terrain?.volcanoes?.count ?? 0) > 0 }),
        r('terrain.volcanoes.height', 'Cone height', 0, 2, 0.05, 'Height of the cones above the ground.', { def: 1, format: 'x', random: [0.6, 1.4], when: (s) => (s.terrain?.volcanoes?.count ?? 0) > 0 }),
        r('terrain.volcanoes.shields', 'Shield volcanoes', 0, 6, 1, 'Broad, low volcanoes among the cones.', { def: 0, format: 'int', random: [0, 3], when: (s) => (s.terrain?.volcanoes?.count ?? 0) > 0 }),
        r('terrain.volcanoes.activity', 'Eruption rate', 0, 1, 0.02, 'How much molten rock the volcanoes emit.', { def: 0.08, format: 'pct', random: [0.05, 0.5] }),
        t('terrain.lava.enabled', 'Molten lava', 'Off: no magma seas, fissures or glowing crust.', { def: false, random: false }),
        r('terrain.lava.seas', 'Magma seas', 0, 1, 0.02, 'Share of the low ground flooded with magma.', { def: 0.25, format: 'pct', random: [0.1, 0.7], when: hasLava }),
        r('terrain.lava.fissures', 'Fissure glow', 0, 1, 0.02, 'Brightness of the cracks between lava plates.', { def: 0.6, format: 'pct', random: [0.3, 0.9], when: hasLava }),
        r('terrain.lava.plates', 'Crust plates', 0, 2, 0.05, 'Size of the cool rafts floating on the magma.', { def: 1, format: 'x', random: [0.6, 1.5], when: hasLava }),
        r('terrain.lava.temperature', 'Magma heat', 0.5, 1.4, 0.02, 'How hot and bright the molten rock burns.', { def: 1, format: 'x', random: [0.8, 1.2], when: hasLava }),
        r('surface.lavaGlow', 'Lava glow', 0, 2.6, 0.05, 'Strength of the emitted light from molten ground.', { def: 1, format: 'x', random: [0.6, 1.8], when: hasLava }),
      ],
    },
    {
      id: 'craters', controls: [
        r('terrain.craters.density', 'Crater density', 0, 1.4, 0.02, 'How heavily the surface is pockmarked; zero means none.', { def: 0, format: 'x', random: [0.1, 0.9] }),
        r('terrain.craters.maxRadius', 'Largest craters', 0.02, 0.12, 0.002, 'Radius of the biggest impact basins.', { def: 0.06, when: hasCraters }),
        r('terrain.craters.basins', 'Great basins', 0, 12, 1, 'Number of huge, ringed impact basins.', { def: 0, format: 'int', random: [0, 6], when: hasCraters }),
        r('terrain.craters.mare', 'Dark mare', 0, 1, 0.02, 'Flooding of basins with dark volcanic material.', { def: 0, format: 'pct', random: [0, 0.5], when: hasCraters }),
        r('terrain.craters.rays', 'Bright rays', 0, 1, 0.02, 'Ejecta streaks radiating from fresh impacts.', { def: 0.3, format: 'pct', random: [0.1, 0.7], when: hasCraters }),
        r('terrain.craters.degradation', 'Crater wear', 0, 1, 0.02, 'Fresh sharp rims, or softened ancient craters.', { def: 0.6, format: 'pct', random: [0.3, 0.8], when: hasCraters }),
        r('terrain.craters.depth', 'Crater depth', 0.2, 1.8, 0.05, 'Depth of each bowl relative to its rim.', { def: 1, format: 'x', random: [0.6, 1.4], when: hasCraters }),
        r('surface.craterContrast', 'Crater contrast', 0, 2.6, 0.05, 'How strongly crater floors and ejecta differ from the ground.', { def: 1, format: 'x', random: [0.6, 1.8], when: hasCraters }),
      ],
    },
    {
      id: 'ice', controls: [
        t('terrain.iceShell.enabled', 'Frozen shell', 'Off: no lineae, ridges or chaos terrain on the ice.', { def: false, random: false }),
        r('terrain.iceShell.lineae', 'Lineae', 20, 350, 10, 'Number of long, reddish cracks in the shell.', { def: 150, format: 'int', random: [80, 280], when: hasShell }),
        r('terrain.iceShell.ridgeHeight', 'Double ridges', 0, 2, 0.05, 'Height of the paired walls along each crack.', { def: 1, format: 'x', random: [0.5, 1.8], when: hasShell }),
        r('terrain.iceShell.chaos', 'Chaos terrain', 0, 1, 0.02, 'Broken, jumbled patches of refrozen ice.', { def: 0.25, format: 'pct', random: [0.1, 0.5], when: hasShell }),
        r('terrain.iceShell.fractures', 'Fractures', 0, 2, 0.05, 'Density of the finer splits across the shell.', { def: 1, format: 'x', random: [0.5, 1.8], when: hasShell }),
        r('terrain.iceShell.cycloids', 'Cycloidal cracks', 0, 1, 0.02, 'Curved, arcs-of-circles cracks.', { def: 0.35, format: 'pct', random: [0.1, 0.7], when: hasShell }),
        t('terrain.convection.enabled', 'Convection cells', 'Off: a still, uncellular crust.', { def: false, random: false }),
        r('terrain.convection.coverage', 'Cell coverage', 0, 0.8, 0.02, 'Share of the ground covered by slow convection cells.', { def: 0.25, format: 'pct', random: [0.08, 0.4], when: hasConvection }),
        r('terrain.convection.scale', 'Cell size', 0.4, 2, 0.05, 'Breadth of the convection cells.', { def: 1, format: 'x', random: [0.7, 1.5], when: hasConvection }),
        r('terrain.glaciers.amount', 'Glacier cover', 0, 2, 0.05, 'Extent of flowing ice on land.', { def: 1, format: 'x', random: [0.3, 1.6] }),
        r('terrain.glaciers.fjords', 'Fjord carving', 0, 2, 0.05, 'How deeply glaciers cut the coast.', { def: 1, format: 'x', random: [0.3, 1.6] }),
        r('surface.seaIce', 'Sea ice', 0, 2, 0.05, 'Extent of floating ice on the ocean.', { def: 1, format: 'x', random: [0.2, 1.5], when: hasOcean }),
        r('surface.snow', 'Snow cover', 0, 2, 0.05, 'How much of the cold ground is under snow.', { def: 1, format: 'x', random: [0.3, 1.5] }),
        r('surface.snowTemperature', 'Snow line', -45, 20, 1, 'Temperature at which snow begins to lie.', { def: 0, format: 'c', random: [-20, 10] }),
      ],
    },
    {
      id: 'landforms', controls: [
        r('terrain.dunes.coverage', 'Dune cover', 0, 1, 0.02, 'Share of the ground buried under sand; zero means bare rock.', { def: 0.35, format: 'pct', random: [0.1, 0.8] }),
        pick('terrain.dunes.type', 'Dune style', [['auto', 'Automatic'], ['linear', 'Linear'], ['transverse', 'Transverse'], ['barchan', 'Barchan'], ['star', 'Star']], 'Shape of the sand ridges.', { def: 'auto', random: false, when: hasDunes }),
        r('terrain.dunes.scale', 'Dune spacing', 0.4, 2, 0.05, 'Distance between neighbouring dunes.', { def: 1, format: 'x', random: [0.7, 1.5], when: hasDunes }),
        r('terrain.dunes.height', 'Dune height', 0.2, 2, 0.05, 'Height of the sand ridges.', { def: 1, format: 'x', random: [0.6, 1.5], when: hasDunes }),
        r('terrain.dunes.global', 'Dunes beyond the plains', 0, 1, 0.02, 'Lets dunes climb slopes instead of gathering in basins.', { def: 0, format: 'pct', random: [0, 0.4], when: hasDunes }),
        r('terrain.saltFlats.coverage', 'Salt flats', 0, 1, 0.02, 'Bright evaporite crust in dry basins.', { def: 0.3, format: 'pct', random: [0.1, 0.7] }),
        r('terrain.canyons.strength', 'Canyon cutting', 0, 1.2, 0.05, 'Depth of the carved river canyons.', { def: 0.12, format: 'x', random: [0.1, 0.7] }),
        r('terrain.canyons.depth', 'Canyon depth', 0, 1.8, 0.05, 'Depth of the rift gullies.', { def: 1, format: 'x', random: [0.5, 1.5], when: (s) => (s.terrain?.canyons?.rifts ?? 0) > 0 }),
        r('terrain.canyons.rifts', 'Rift gullies', 0, 6, 0.2, 'Number of deep rifts across the land.', { def: 0, format: 'x', random: [0, 2] }),
        r('terrain.canyons.mesas', 'Flat-topped mesas', 0, 1, 0.05, 'Raised plateaus with steep sides.', { def: 0, format: 'pct', random: [0, 0.6] }),
        r('terrain.canyons.terraces', 'Terraced slopes', 0, 1, 0.05, 'Stepped benches cut into the valley walls.', { def: 0, format: 'pct', random: [0, 0.6] }),
        r('terrain.canyons.strata', 'Exposed strata', 0, 1, 0.05, 'Colour bands showing in the canyon walls.', { def: 0, format: 'pct', random: [0, 0.7] }),
        r('terrain.islands.density', 'Island density', 0, 1, 0.05, 'How many islands break the sea surface.', { def: 0.2, format: 'pct', random: [0.1, 0.8], when: hasOcean }),
        r('terrain.islands.archipelago', 'Island chains', 0, 1, 0.05, 'Groups islands into long arcs and swarms.', { def: 0, format: 'pct', random: [0, 0.7], when: (s) => hasOcean(s) && (s.terrain?.islands?.density ?? 0) > 0 }),
        r('terrain.atolls.density', 'Reef atolls', 0, 1, 0.05, 'Ring-shaped reefs around sunken islands.', { def: 0.35, format: 'pct', random: [0.1, 0.8], when: hasOcean }),
      ],
    },
    {
      id: 'climate', controls: [
        r('climate.equatorTemp', 'Equator temperature', -260, 1200, 5, 'Temperature at the warmest latitude, in degrees Celsius.', { def: 28, format: 'c', random: [-40, 120] }),
        r('climate.poleTemp', 'Pole temperature', -260, 1200, 5, 'Temperature at the coldest latitude, in degrees Celsius.', { def: -15, format: 'c', random: [-90, 40] }),
        r('climate.lapseRate', 'Height cooling', 10, 60, 1, 'How quickly the air cools with altitude.', { def: 36, random: [25, 45] }),
        r('climate.humidity', 'Humidity', 0, 1, 0.02, 'Moisture available to clouds, rivers and plants.', { def: 0.6, format: 'pct', random: [0.2, 0.9] }),
        r('climate.windStrength', 'Wind strength', 0, 2.2, 0.05, 'Speed of the prevailing winds.', { def: 1, format: 'x', random: [0.6, 1.7] }),
        r('climate.orographic', 'Rain-shadow strength', 0, 2, 0.05, 'How strongly mountains dry the land behind them.', { def: 1, format: 'x', random: [0.5, 1.6] }),
        r('climate.itczWidth', 'Rain belt width', 2, 24, 0.5, 'Width of the equatorial rain belt.', { def: 11, random: [6, 18] }),
        r('climate.noise', 'Weather variability', 0, 12, 0.5, 'Restlessness of the climate from place to place.', { def: 5, random: [2, 8] }),
      ],
    },
    {
      id: 'water', controls: [
        t('ocean.enabled', 'Liquid ocean', 'Off: no water or other liquid on the surface.', { def: true, random: false }),
        r('ocean.coverage', 'Sea level', 0, 1, 0.01, 'Share of the world under liquid.', { def: 0.66, format: 'pct', random: [0.1, 0.9], when: hasOcean }),
        pick('ocean.liquid', 'Liquid', [['water', 'Water'], ['brine', 'Brine'], ['methane', 'Methane'], ['ammonia', 'Ammonia'], ['acid', 'Acid'], ['tar', 'Tar'], ['blood', 'Ichor']], 'What the seas are made of.', { def: 'water', random: false, when: hasOcean }),
        r('ocean.waves', 'Waves', 0, 2.5, 0.05, 'Size of the wind-driven waves.', { def: 1, format: 'x', random: [0.3, 1.6], when: hasOcean }),
        r('ocean.foam', 'Foam', 0, 2.5, 0.05, 'Surf and whitecaps along the shore.', { def: 1, format: 'x', random: [0.3, 1.6], when: hasOcean }),
        col('ocean.optics.deep', 'Deep water colour', 'Colour seen looking straight down into deep liquid.', { def: [0.0016, 0.0115, 0.033], when: hasOcean }),
        col('ocean.optics.sediment', 'Silt colour', 'Colour of sediment stirred up near the coasts.', { def: [0.11, 0.092, 0.047], when: hasOcean }),
        col('ocean.optics.planktonColor', 'Bloom colour', 'Colour of plankton swirls in the water.', { def: [0.004, 0.034, 0.022], when: hasOcean }),
        r('ocean.optics.plankton', 'Plankton blooms', 0, 8, 0.1, 'Strength of the living colour in the seas.', { def: 0.45, format: 'x', random: [0.1, 1.5], when: (s) => hasOcean(s) && !Array.isArray(s.ocean.optics?.plankton) }),
        r('ocean.optics.wind', 'Sea wind', 0, 15, 0.5, 'Wind speed that shapes the sun glint.', { def: 7, random: [2, 12], when: hasOcean }),
        r('ocean.optics.roughness', 'Surface roughness', 0, 2, 0.05, 'How broken the reflective surface is.', { def: 1, format: 'x', random: [0.4, 1.5], when: hasOcean }),
      ],
    },
    {
      id: 'rivers', controls: [
        t('hydrology.enabled', 'Water cycle', 'Off: no erosion, rivers or lakes reshape the land.', { def: true, random: false }),
        r('hydrology.seaLevelBias', 'Sea-level bias', -0.3, 0.3, 0.01, 'Raises or lowers the water line without changing sea cover.', { def: 0, when: (s) => !!s.hydrology?.enabled }),
        r('hydrology.erosion.iterations', 'Erosion passes', 0, 24, 1, 'How long running water works on the landscape.', { def: 14, format: 'int', random: [8, 20], when: (s) => !!s.hydrology?.enabled }),
        r('hydrology.erosion.strength', 'Erosion strength', 0, 2, 0.05, 'How deeply rivers cut their valleys.', { def: 1, format: 'x', random: [0.5, 1.5], when: (s) => !!s.hydrology?.enabled }),
        r('hydrology.erosion.thermal', 'Frost shattering', 0, 8, 1, 'Breakup of rock by freeze and thaw.', { def: 3, format: 'int', random: [0, 6], when: (s) => !!s.hydrology?.enabled }),
        r('hydrology.erosion.talus', 'Scree buildup', 6, 20, 1, 'Loose debris collecting below the slopes.', { def: 14, format: 'int', random: [9, 18], when: (s) => !!s.hydrology?.enabled }),
        r('hydrology.erosion.deposition', 'Sediment deposition', 0, 1, 0.02, 'How much eroded material is laid down again.', { def: 0.35, format: 'pct', random: [0.15, 0.6], when: (s) => !!s.hydrology?.enabled }),
        r('hydrology.erosion.uplift', 'Tectonic uplift', 0, 1.5, 0.05, 'New ground rising as the rivers cut down.', { def: 1, format: 'x', random: [0.6, 1.3], when: (s) => !!s.hydrology?.enabled }),
        r('hydrology.erosion.landforms.amount', 'River-built ranges', 0, 1, 0.05, 'Off: uplands keep the noise relief. On: ranges, valleys and crests are rebuilt by uplift and river erosion.', { def: 0, format: 'pct', random: false, when: (s) => !!s.hydrology?.enabled }),
        t('hydrology.rivers.enabled', 'Rivers', 'Off: no branching river network is drawn.', { def: true, random: false, when: (s) => !!s.hydrology?.enabled }),
        r('hydrology.rivers.density', 'River density', 0, 3.2, 0.05, 'How closely spaced the river channels are.', { def: 1, format: 'x', random: [0.5, 2], when: (s) => !!s.hydrology?.enabled && !!s.hydrology?.rivers?.enabled }),
        r('hydrology.rivers.width', 'River width', 0.4, 2, 0.05, 'Breadth of the channels.', { def: 1, format: 'x', random: [0.7, 1.5], when: (s) => !!s.hydrology?.enabled && !!s.hydrology?.rivers?.enabled }),
        r('hydrology.rivers.depth', 'River depth', 0.4, 2, 0.05, 'Depth of the carved river beds.', { def: 1, format: 'x', random: [0.7, 1.5], when: (s) => !!s.hydrology?.enabled && !!s.hydrology?.rivers?.enabled }),
        t('hydrology.rivers.liquid', 'Flowing liquid', 'Off: dry river beds instead of running water.', { def: true, random: false, when: (s) => !!s.hydrology?.enabled && !!s.hydrology?.rivers?.enabled }),
        t('hydrology.lakes.enabled', 'Lakes', 'Off: no standing water collects in the basins.', { def: true, random: false, when: (s) => !!s.hydrology?.enabled }),
        r('hydrology.lakes.polar', 'Polar lakes', 0, 1, 0.02, 'Favours lakes toward the cold poles.', { def: 0, format: 'pct', random: [0, 0.6], when: (s) => !!s.hydrology?.enabled && !!s.hydrology?.lakes?.enabled }),
        r('hydrology.lakes.minCells', 'Smallest lakes', 1, 40, 1, 'Minimum size of a lake before it is drawn.', { def: 2, format: 'int', random: [1, 5], when: (s) => !!s.hydrology?.enabled && !!s.hydrology?.lakes?.enabled }),
      ],
    },
    {
      id: 'surface', controls: [
        r('surface.vegetation', 'Plant cover', 0, 2, 0.05, 'How much of the land is clothed in vegetation.', { def: 1, format: 'x', random: [0.2, 1.6] }),
        r('surface.variation', 'Ground variety', 0, 3, 0.05, 'Patchiness of soils and plant communities.', { def: 1, format: 'x', random: [0.8, 1.8] }),
        r('surface.rockiness', 'Bare rock', 0, 2, 0.05, 'How much bedrock shows through the soil.', { def: 1, format: 'x', random: [0.4, 1.5] }),
        r('surface.sediment', 'Sediment cover', 0, 2.6, 0.05, 'Loose silt laid down by wind and water.', { def: 1, format: 'x', random: [0.3, 1.6] }),
        r('surface.reefs', 'Reef growth', 0, 2.6, 0.05, 'Coral and carbonate build-up in shallow water.', { def: 1, format: 'x', random: [0.2, 1.6], when: hasRivers }),
        r('surface.volcanicColor', 'Volcanic staining', 0, 2.6, 0.05, 'Darkening of the ground by recent eruptions.', { def: 1, format: 'x', random: [0.3, 1.5], when: (s) => (s.terrain?.volcanoes?.activity ?? 0) > 0 || hasLava(s) }),
        r('surface.regolith', 'Regolith', 0, 1, 0.02, 'Powdery dust covering an airless surface.', { def: 0, format: 'pct', random: [0.3, 1], when: (s) => !hasAir(s) }),
        r('surface.metalness', 'Metallic ground', 0, 1, 0.02, 'How much the ground reflects like metal.', { def: 0, format: 'pct', random: [0.2, 0.9] }),
        r('surface.darkTerrain', 'Dark ground', 0, 1, 0.02, 'Extends dark rock and soot across the land.', { def: 0, format: 'pct', random: [0.1, 0.6] }),
      ],
    },
    {
      id: 'civilisation', controls: [
        r('surface.civilization', 'Settlement cover', 0, 1, 0.02, 'Share of land given over to cities; zero means no cities.', { def: 0, format: 'pct', random: false }),
        r('surface.urbanisation', 'City density', 0, 2, 0.05, 'How tightly the settlements are built up.', { def: 1, format: 'x', random: [0.4, 1.5], when: hasCities }),
        r('surface.roads', 'Road network', 0, 2, 0.05, 'Brightness and reach of the transport grid.', { def: 1, format: 'x', random: [0.3, 1.4], when: hasCities }),
        col('surface.lightColor', 'City light colour', 'Colour of the lamps seen on the night side.', { def: [1, 0.62, 0.28], when: hasCities }),
        r('night.lights', 'Night lights', 0, 4, 0.05, 'Brightness of the settlements after dark.', { def: 1, format: 'x', random: [0.4, 1.8], when: hasCities }),
        r('night.glow', 'Night glow', 0, 3, 0.05, 'Strength of glowing ground and organisms on the dark side.', { def: 1, format: 'x', random: [0.3, 1.5] }),
        r('night.pulse', 'Light pulse', 0, 1, 0.02, 'Slow breathing of living or machine light.', { def: 0, format: 'pct', random: [0.1, 0.6], when: (s) => (s.night?.pulse ?? 0) > 0 }),
        r('night.ambient', 'Night fill', 0, 6, 0.05, 'Ambient light on the unlit hemisphere.', { def: 1, format: 'x', random: [0.5, 1.8] }),
        r('night.scatter', 'Heat scattering', 0, 2, 0.05, 'Glow scattered through the air above molten ground.', { def: 0.35, format: 'x', random: [0.1, 1.2], when: hasLava }),
        r('night.lightning', 'Lightning', 0, 3, 0.05, 'Flashes in storm clouds on the night side.', { def: 1, format: 'x', random: [0.2, 1.5], when: (s) => hasAir(s) && hasStorms(s) }),
        r('display.adaptation', 'Night exposure', 0, 2.5, 0.05, 'How far the view opens up on the dark side.', { def: 1, format: 'x', random: [0.6, 1.8] }),
      ],
    },
    {
      id: 'atmosphere', controls: [
        pick('atmosphere.preset', 'Air type', Object.keys(ATMOS), 'The chemical mix and scattering of the atmosphere.', { def: 'earth', random: false }),
        r('atmosphere.density', 'Air density', 0, 3, 0.02, 'Thickness of the air and its scattering.', { def: 1, format: 'x', random: [0.6, 1.4] }),
        r('atmosphere.haziness', 'Haze', 0, 4, 0.02, 'Dust and droplets suspended in the lower air.', { def: 1, format: 'x', random: [0.5, 1.6] }),
        col('atmosphere.tint', 'Sky tint', 'Overall colour multiplier of the sky.', { def: [1, 1, 1] }),
        r('atmosphere.height', 'Air depth', 0.02, 0.2, 0.001, 'Height of the atmosphere above the ground.', { def: 0.082, when: hasAir }),
        r('atmosphere.aerial', 'Aerial haze', 0, 1.2, 0.02, 'Veiling of the ground when seen through the air.', { def: 0.58, format: 'x', random: [0.2, 0.9], when: hasAir }),
        r('atmosphere.limb.thickness', 'Limb thickness', 0.5, 4, 0.05, 'How far the glowing air extends past the disc.', { def: 1.9, format: 'x', random: [1.2, 2.6], when: hasAir }),
        r('atmosphere.strata.strength', 'Layered haze', 0, 3, 0.05, 'Distinct horizontal haze layers in the limb.', { def: 0, format: 'x', random: [0, 0.7], when: hasAir }),
        r('atmosphere.twilight.glow', 'Twilight glow', 0, 3, 0.05, 'Brightness along the day and night boundary.', { def: 0.7, format: 'x', random: [0.3, 1.2], when: hasAir }),
        r('atmosphere.backlight.ring', 'Backlit ring', 0, 4, 0.05, 'Halo of light around a backlit planet.', { def: 1.35, format: 'x', random: [0.6, 2], when: hasAir }),
        r('atmosphere.airglow.strength', 'Airglow', 0, 4, 0.05, 'Faint light the air gives off by itself at night.', { def: 0.35, format: 'x', random: [0.1, 1], when: hasAir }),
      ],
    },
    {
      id: 'clouds', controls: [
        r('clouds.coverage', 'Cloud cover', 0, 1, 0.01, 'Share of the sky under cloud; zero clears the sky.', { def: 0.5, format: 'pct', random: [0.15, 0.8], when: (s) => !!s.clouds }),
        pick('clouds.style', 'Cloud style', [['water', 'Water cloud'], ['dust', 'Dust storm'], ['ash', 'Ash plume'], ['spore', 'Spore cloud'], ['methane', 'Methane cloud'], ['overcast', 'Overcast'], ['bands', 'Banded'], ['clear', 'Clear']], 'The kind of particles the clouds are made of.', { def: 'water', random: false, when: (s) => !!s.clouds }),
        r('clouds.weather', 'Weather masses', 0, 2, 0.05, 'Strength of the broad weather patterns in the cloud deck.', { def: 1, format: 'x', random: [0.5, 1.5], when: hasClouds }),
        r('clouds.veil', 'High veil', 0, 2, 0.05, 'Thin high cloud laid over the lower deck.', { def: 1, format: 'x', random: [0.4, 1.5], when: hasClouds }),
        r('clouds.density', 'Cloud density', 0, 2, 0.05, 'Thickness of the deck as seen from orbit.', { def: 1, format: 'x', random: [0.6, 1.5], when: hasClouds }),
        r('clouds.amount', 'Cloud amount', 0, 2, 0.05, 'How much cloud is drawn in the sky.', { def: 1, format: 'x', random: [0.5, 1.5], when: hasClouds }),
        r('clouds.opacity', 'Cloud opacity', 0, 1.6, 0.05, 'How much light the cloud decks block.', { def: 1, format: 'x', random: [0.6, 1.3], when: hasClouds }),
        r('clouds.altitude', 'Cloud height', 0.001, 0.03, 0.0005, 'Height of the cloud deck above the ground.', { def: 0.0052, when: hasClouds }),
        r('clouds.thickness', 'Deck thickness', 0.001, 0.03, 0.0005, 'Vertical depth of the cloud layer.', { def: 0.0085, when: hasClouds }),
        r('clouds.drift', 'Wind drift', 0, 0.01, 0.0001, 'How fast the clouds slide over the ground.', { def: 0.0015, when: hasClouds }),
        r('clouds.shadow', 'Cloud shadows', 0, 1, 0.02, 'Darkness of cloud shadows on the surface.', { def: 1, format: 'pct', when: hasClouds }),
        r('clouds.itcz', 'Rain belt clouds', 0, 2, 0.05, 'Clouds gathered along the equatorial rain belt.', { def: 1, format: 'x', random: [0.2, 1.8], when: hasClouds }),
        r('clouds.cumulus', 'Cumulus towers', 0, 2.5, 0.05, 'Puffy, sunlit cloud towers.', { def: 1, format: 'x', random: [0.2, 1.8], when: hasClouds }),
        r('clouds.stratocumulus', 'Low cloud sheets', 0, 2.5, 0.05, 'Broad sheets of low cloud.', { def: 1, format: 'x', random: [0.2, 1.8], when: hasClouds }),
        r('clouds.cirrus', 'High cirrus', 0, 2, 0.05, 'Thin wisps high above the main deck.', { def: 0.7, format: 'x', random: [0.1, 1.2], when: hasClouds }),
        r('clouds.streaks', 'Wind streaks', 0, 2.5, 0.05, 'Stretching of clouds along the wind.', { def: 1, format: 'x', random: [0.4, 1.8], when: hasClouds }),
        r('clouds.orography', 'Mountain clouds', 0, 2.5, 0.05, 'Clouds piled up over high ground.', { def: 1, format: 'x', random: [0.3, 1.8], when: hasClouds }),
        r('clouds.banding', 'Cloud bands', 0, 1.5, 0.05, 'Zonal striping of the cloud deck.', { def: 0, format: 'pct', random: [0, 0.8], when: hasClouds }),
        r('clouds.storminess', 'Storminess', 0, 2.5, 0.05, 'General violence of the weather.', { def: 1, format: 'x', random: [0.3, 1.6], when: hasClouds }),
        r('clouds.cyclones', 'Cyclones', 0, 2.5, 0.05, 'Number of spinning low-pressure systems.', { def: 1, format: 'x', random: [0.2, 1.6], when: hasClouds }),
        r('clouds.hurricanes', 'Great storms', 0, 6, 1, 'Number of planet-scale hurricanes.', { def: 1, format: 'int', random: [0, 3], when: hasClouds }),
        r('clouds.scale', 'Weather scale', 0.4, 2, 0.05, 'Size of the individual cloud systems.', { def: 1, format: 'x', random: [0.7, 1.5], when: hasClouds }),
        col('clouds.color', 'Cloud colour', 'Colour of the main cloud deck.', { def: null, when: hasClouds }),
        col('clouds.highColor', 'High cloud colour', 'Colour of the thin high layer.', { def: null, when: hasClouds }),
      ],
    },
    {
      id: 'aurora', controls: [
        r('aurora.intensity', 'Aurora', 0, 3, 0.05, 'Brightness of the polar light curtains.', { def: 0.35, format: 'x', random: [0.2, 1.4], when: hasAir }),
        r('aurora.latitude', 'Aurora latitude', 40, 88, 1, 'Distance from the poles where the curtains form.', { def: 72, format: 'deg', when: hasAir }),
        r('aurora.tilt', 'Aurora tilt', 0, 60, 1, 'Lean of the magnetic axis that steers the aurora.', { def: 11, format: 'deg', when: (s) => hasAir(s) && (s.aurora?.intensity ?? 0) > 0 }),
        r('aurora.width', 'Aurora width', 0.3, 3, 0.05, 'Breadth of the oval around each pole.', { def: 1, format: 'x', when: (s) => hasAir(s) && (s.aurora?.intensity ?? 0) > 0 }),
        r('aurora.speed', 'Aurora speed', 0, 3, 0.05, 'How quickly the curtains ripple.', { def: 1, format: 'x', when: (s) => hasAir(s) && (s.aurora?.intensity ?? 0) > 0 }),
        col('aurora.color', 'Aurora colour', 'Main colour of the polar curtains.', { def: '#5cff8a', when: (s) => hasAir(s) && (s.aurora?.intensity ?? 0) > 0 }),
        col('aurora.color2', 'Aurora second colour', 'Colour of the lower red fringe.', { def: '#d8305c', when: (s) => hasAir(s) && (s.aurora?.intensity ?? 0) > 0 }),
        col('aurora.color3', 'Aurora third colour', 'Colour of the faint upper fringe.', { def: '#8a5cff', when: (s) => hasAir(s) && (s.aurora?.intensity ?? 0) > 0 }),
      ],
    },
    {
      id: 'rings', controls: [
        t('rings.enabled', 'Ring system', 'Off: no rings surround the planet.', { def: false, random: false }),
        pick('rings.style', 'Ring style', [['icy', 'Icy'], ['pale', 'Pale'], ['rocky', 'Rocky'], ['dusty', 'Dusty'], ['thin', 'Thin'], ['crystal', 'Crystalline']], 'What the ring particles are made of.', { def: 'icy', random: false, when: (s) => !!s.rings?.enabled }),
        r('rings.opacity', 'Ring density', 0, 2.5, 0.05, 'How much light the rings let through.', { def: 1, format: 'x', random: [0.4, 1.6], when: (s) => !!s.rings?.enabled }),
        r('rings.inner', 'Inner edge', 1.08, 4, 0.01, 'Radius of the inner edge in planet radii.', { def: 1.5, random: [1.3, 2], when: (s) => !!s.rings?.enabled }),
        r('rings.outer', 'Outer edge', 1.2, 6, 0.01, 'Radius of the outer edge in planet radii.', { def: 2.3, random: [1.9, 3.5], when: (s) => !!s.rings?.enabled }),
        r('rings.brightness', 'Ring brightness', 0, 2.5, 0.05, 'Lightness of the ring particles.', { def: 1.15, format: 'x', random: [0.7, 1.6], when: (s) => !!s.rings?.enabled }),
        r('rings.dust', 'Ring dust', 0, 1, 0.02, 'Fine dust mixed through the larger particles.', { def: 0.08, format: 'pct', random: [0, 0.5], when: (s) => !!s.rings?.enabled }),
        col('rings.color', 'Ring colour', 'Main colour of the ring particles.', { def: '#e6dac2', when: (s) => !!s.rings?.enabled }),
        col('rings.color2', 'Ring second colour', 'Colour of the darker bands in the rings.', { def: '#b3a590', when: (s) => !!s.rings?.enabled }),
        t('display.moons', 'Moons', 'Off: hides the moons from the view.', { def: true, when: (s) => (s.moons || []).length > 0 }),
      ],
    },
    {
      id: 'motion', controls: [
        r('display.rotationSpeed', 'Rotation speed', 0, 0.08, 0.001, 'How quickly the planet turns beneath the camera.', { def: 0.008, random: [0.003, 0.02] }),
        r('display.axialTilt', 'Axial tilt', -1.5, 1.5, 0.01, 'Tilt of the spin axis, in radians.', { def: 0, random: [-0.4, 0.4] }),
        t('display.tidallyLocked', 'Tidally locked', 'Off: the world turns freely instead of keeping one face to its star.', { def: false, random: false }),
      ],
    },
  ]);

  // Every system gets an amount slider; its own parameters follow it when the system is active in this spec.
  CT.register('terrestrial', ({ spec }) => {
    const controls = [];
    const schema = WS.gen.terrain.cloudSystemSchema?.() || {};
    for (const name in schema) {
      const sys = schema[name] || {};
      const params = sys.params || {};
      const base = `clouds.systems.${name}.`;
      const amt = params.amount || { max: 1.5 };
      controls.push(r(base + 'amount', sys.label || name, 0, amt.max ?? 1.5, 0.05,
        sys.description || 'Strength of this weather system; zero turns it off.',
        { def: 0, format: 'pct', random: [0.4, 1.2], when: hasClouds }));
      const given = spec.clouds?.systems?.[name];
      if (given && (given.amount ?? 1) > 0) {
        for (const key in params) {
          if (key === 'amount') continue;
          const p = params[key] || {};
          const deg = ['lat', 'width', 'angle', 'heading'].includes(key);
          controls.push(r(base + key, sysLabel(key), p.min ?? 0, p.max ?? 1, stepOf(p),
            p.doc || 'Adjust this part of the weather system.',
            { def: p.default ?? 0, format: deg ? 'deg' : p.step === 1 ? 'int' : undefined, when: hasClouds }));
        }
      }
    }
    return [{ id: 'weather', controls }];
  });
})();
