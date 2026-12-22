// Render-time parameters of terrestrial worlds: atmosphere, liquid optics, cloud lighting, night side, aurora,
// rings, moons and shading.  Everything here is applied live (no re-bake).  Reference: docs/FEATURES.md,
// "Rendering parameters".  Order: familyDefaults (this file, per type) -> preset -> overrides -> finalizer (fills the
// values that depend on what the preset chose: cloud colours from the cloud style, liquid optics from the liquid).
(function () {
  'use strict';
  const WS = window.WS;
  WS.render.terrestrial = WS.render.terrestrial || {};
  const R = WS.render.terrestrial;
  const C = WS.core.color;
  const hex = C.hex;
  const { clamp } = WS.core.math;

  const isPlain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o) && !ArrayBuffer.isView(o);
  const clone = (v) => (Array.isArray(v) ? v.map(clone) : isPlain(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clone(x)])) : v);
  /** deep copy of base with every defined value of over merged in */
  function merged(base, over) {
    const out = clone(base);
    if (!isPlain(over)) return out;
    for (const k in over) {
      const v = over[k];
      if (v === undefined || v === null) continue;
      out[k] = isPlain(v) && isPlain(out[k]) ? merged(out[k], v) : clone(v);
    }
    return out;
  }
  const round = (x, d = 5) => Math.round(x * 10 ** d) / 10 ** d;

  // ---------------------------------------------------------------------------------------------------- atmospheres
  // Optical depths are vertical (zenith) values per RGB channel, lengths are planet radii.  height = thickness of the
  // shell above sea level.  rayleigh: molecular scattering (the sky hue).  aerosol: dust / haze particles near the
  // ground (albedo = single scattering albedo, g forward lobe, gBack back lobe, forward = weight of g).  haze: thick
  // global haze (Titan, Venus) from `base` upwards with scale height H, ending at `top`.  detached: thin separate
  // layer.  absorption: an absorbing tent layer (ozone, coloured gases).  airglow: faint night-limb emission.
  const EARTH = {
    height: 0.082,
    rayleigh: { tau: [0.037, 0.088, 0.217], H: 0.008 },
    aerosol: { tau: 0.022, albedo: [0.92, 0.92, 0.92], H: 0.0026, g: 0.76, gBack: -0.2, forward: 0.92 },
    haze: { tau: [0, 0, 0], albedo: [0.9, 0.9, 0.9], g: 0.6, base: 0, H: 0.02, top: 0.07 },
    detached: { tau: [0, 0, 0], albedo: [0.8, 0.85, 0.95], g: 0.5, alt: 0.05, width: 0.004 },
    absorption: { tau: [0.0095, 0.026, 0.0016], alt: 0.024, width: 0.012 },
    airglow: { color: [0.22, 1.0, 0.45], strength: 0.35, alt: 0.031, width: 0.0028 },
    ground: [0.16, 0.19, 0.22],
    aerial: 0.48,
  };
  const atm = (over) => merged(EARTH, over);
  const NO_OZONE = { tau: [0, 0, 0] };

  const ATMOSPHERES = {
    none: atm({ height: 0.03, rayleigh: { tau: [0, 0, 0] }, aerosol: { tau: 0 }, absorption: NO_OZONE, airglow: { strength: 0 } }),
    earth: EARTH,
    gaia: atm({ rayleigh: { tau: [0.032, 0.09, 0.205] }, aerosol: { tau: 0.014 }, airglow: { strength: 0.45 } }),
    ocean: atm({ aerosol: { tau: 0.03, albedo: [0.96, 0.96, 0.96], H: 0.0028 } }),
    humid: atm({ aerosol: { tau: 0.062, albedo: [0.94, 0.95, 0.96], H: 0.0038, g: 0.74 }, ground: [0.1, 0.14, 0.1] }),
    swamp: atm({ rayleigh: { tau: [0.036, 0.082, 0.19] }, aerosol: { tau: 0.095, albedo: [0.9, 0.9, 0.74], H: 0.0042, g: 0.72 } }),
    savannah: atm({ aerosol: { tau: 0.05, albedo: [0.95, 0.9, 0.8], H: 0.0032, g: 0.72 }, ground: [0.22, 0.18, 0.12] }),
    cold: atm({ rayleigh: { tau: [0.029, 0.069, 0.17] }, aerosol: { tau: 0.011 }, ground: [0.5, 0.52, 0.56] }),
    desert: atm({
      rayleigh: { tau: [0.016, 0.036, 0.086] }, aerosol: { tau: 0.12, albedo: [0.95, 0.83, 0.64], H: 0.0058, g: [0.66, 0.68, 0.72] },
      absorption: { tau: [0.006, 0.016, 0.001] }, ground: [0.4, 0.28, 0.17], aerial: 0.58,
    }),
    salt: atm({ rayleigh: { tau: [0.032, 0.075, 0.185] }, aerosol: { tau: 0.08, albedo: [0.97, 0.96, 0.94], H: 0.0038, g: 0.72 }, ground: [0.5, 0.46, 0.4] }),
    mars: atm({
      height: 0.07, rayleigh: { tau: [0.006, 0.012, 0.028], H: 0.0095 },
      aerosol: { tau: 0.17, albedo: [0.93, 0.8, 0.66], H: 0.0085, g: [0.78, 0.82, 0.86], gBack: 0.4, forward: [0.55, 0.62, 0.7] },
      absorption: NO_OZONE, airglow: { strength: 0.1, color: [0.35, 0.9, 0.4] }, ground: [0.3, 0.17, 0.08],
    }),
    'super-earth': atm({ height: 0.055, rayleigh: { tau: [0.065, 0.155, 0.37], H: 0.0048 }, aerosol: { tau: 0.038, H: 0.0019 }, absorption: { alt: 0.018, width: 0.009 } }),
    thin: atm({ height: 0.05, rayleigh: { tau: [0.0048, 0.0112, 0.027], H: 0.0062 }, aerosol: { tau: 0.004, H: 0.003 }, absorption: NO_OZONE, airglow: { strength: 0.12 } }),
    frozen: atm({
      height: 0.055, rayleigh: { tau: [0.002, 0.0044, 0.0105], H: 0.0075 },
      aerosol: { tau: 0.006, albedo: [0.82, 0.86, 0.95], H: 0.008, g: 0.8 },
      detached: { tau: [0.0025, 0.0035, 0.006], albedo: [0.75, 0.82, 0.98], g: 0.7, alt: 0.027, width: 0.0025 },
      absorption: NO_OZONE, airglow: { strength: 0 },
    }),
    irradiated: atm({
      height: 0.06, rayleigh: { tau: [0.012, 0.025, 0.05] }, aerosol: { tau: 0.022, albedo: [0.72, 0.92, 0.6] },
      absorption: { tau: [0.01, 0.004, 0.018] }, airglow: { color: [0.35, 1.0, 0.3], strength: 1.6, alt: 0.028, width: 0.004 },
    }),
    steam: atm({ height: 0.05, rayleigh: { tau: [0.008, 0.018, 0.043] }, aerosol: { tau: 0.026, albedo: [0.97, 0.97, 0.98], H: 0.0026 }, absorption: NO_OZONE }),
    crystal: atm({
      height: 0.055, rayleigh: { tau: [0.006, 0.015, 0.032] }, aerosol: { tau: 0.016, albedo: [0.85, 0.95, 1.0], g: 0.85, gBack: -0.45, forward: 0.75 },
      absorption: NO_OZONE, airglow: { color: [0.4, 0.75, 1.0], strength: 0.5 },
    }),
    ash: atm({
      height: 0.07, rayleigh: { tau: [0.02, 0.045, 0.1] }, aerosol: { tau: 0.3, albedo: [0.66, 0.6, 0.54], H: 0.0055, g: 0.62 },
      absorption: NO_OZONE, airglow: { strength: 0 }, ground: [0.12, 0.11, 0.1], aerial: 0.72,
    }),
    lava: atm({
      height: 0.065, rayleigh: { tau: [0.015, 0.033, 0.075] }, aerosol: { tau: 0.13, albedo: [0.78, 0.62, 0.48], H: 0.0045, g: 0.64 },
      absorption: { tau: [0.0, 0.012, 0.03], alt: 0.012, width: 0.01 }, airglow: { strength: 0 }, ground: [0.08, 0.05, 0.04], aerial: 0.72,
    }),
    molten: atm({
      height: 0.075, rayleigh: { tau: [0.016, 0.03, 0.06] }, aerosol: { tau: 0.1, albedo: [0.8, 0.6, 0.45], H: 0.005 },
      haze: { tau: [0.07, 0.1, 0.14], albedo: [0.9, 0.58, 0.36], g: 0.55, H: 0.012, top: 0.06 },
      absorption: NO_OZONE, airglow: { strength: 0 }, ground: [0.12, 0.05, 0.03], aerial: 0.68,
    }),
    toxic: atm({
      height: 0.08, rayleigh: { tau: [0.016, 0.034, 0.07], H: 0.008 }, aerosol: { tau: 0.07, albedo: [0.97, 0.93, 0.7] },
      haze: { tau: [0.34, 0.4, 0.56], albedo: [0.995, 0.95, 0.72], g: 0.66, base: 0.008, H: 0.0095, top: 0.055 },
      absorption: { tau: [0.0, 0.012, 0.05], alt: 0.02, width: 0.012 }, ground: [0.25, 0.2, 0.1],
    }),
    sulfur: atm({
      height: 0.075, rayleigh: { tau: [0.022, 0.05, 0.11] }, aerosol: { tau: 0.12, albedo: [0.98, 0.9, 0.55], H: 0.0042, g: 0.7 },
      absorption: { tau: [0.004, 0.022, 0.16], alt: 0.01, width: 0.01 }, airglow: { strength: 0 }, ground: [0.35, 0.28, 0.08],
    }),
    titan: atm({
      height: 0.135, rayleigh: { tau: [0.012, 0.027, 0.064], H: 0.016 }, aerosol: { tau: 0 },
      // thick enough to hide the ground in visible light, as on Titan (haziness: 0.4 lets the surface show through)
      haze: { tau: [1.25, 1.85, 3.0], albedo: [0.975, 0.82, 0.52], g: 0.6, base: 0.006, H: 0.021, top: 0.085 },
      detached: { tau: [0.007, 0.0095, 0.015], albedo: [0.66, 0.68, 0.82], g: 0.45, alt: 0.1, width: 0.006 },
      absorption: NO_OZONE, airglow: { strength: 0 }, ground: [0.12, 0.08, 0.05], aerial: 0.88,
    }),
    carbon: atm({
      height: 0.1, rayleigh: { tau: [0.018, 0.038, 0.08], H: 0.011 }, aerosol: { tau: 0.04, albedo: [0.55, 0.5, 0.45], H: 0.005 },
      haze: { tau: [0.22, 0.26, 0.33], albedo: [0.56, 0.46, 0.36], g: 0.6, base: 0.004, H: 0.016, top: 0.055 },
      detached: { tau: [0.008, 0.009, 0.01], albedo: [0.6, 0.55, 0.5], g: 0.5, alt: 0.07, width: 0.005 },
      absorption: NO_OZONE, airglow: { strength: 0 }, ground: [0.05, 0.045, 0.04],
    }),
    ammonia: atm({
      height: 0.085, rayleigh: { tau: [0.042, 0.1, 0.2], H: 0.0088 }, aerosol: { tau: 0.095, albedo: [0.97, 0.97, 0.9], H: 0.0042, g: 0.72 },
      absorption: { tau: [0.04, 0.006, 0.004], alt: 0.012, width: 0.01 }, airglow: { color: [0.4, 0.9, 0.9], strength: 0.25 }, ground: [0.3, 0.36, 0.34],
    }),
    smog: atm({ aerosol: { tau: 0.11, albedo: [0.87, 0.84, 0.77], H: 0.0038, g: 0.68 }, ground: [0.14, 0.14, 0.15], aerial: 0.72 }),
    hive: atm({ aerosol: { tau: 0.13, albedo: [0.86, 0.66, 0.74], H: 0.004, g: 0.66 }, absorption: { tau: [0.008, 0.045, 0.018] }, ground: [0.12, 0.08, 0.1], aerial: 0.72 }),
    machine: atm({ rayleigh: { tau: [0.03, 0.072, 0.17] }, aerosol: { tau: 0.1, albedo: [0.74, 0.77, 0.82], H: 0.0035, g: 0.66 }, absorption: NO_OZONE, aerial: 0.72 }),
    nanite: atm({ rayleigh: { tau: [0.026, 0.06, 0.14] }, aerosol: { tau: 0.09, albedo: [0.72, 0.75, 0.8], H: 0.0035, g: 0.6 }, absorption: NO_OZONE, aerial: 0.72 }),
    cyber: atm({ aerosol: { tau: 0.065, albedo: [0.75, 0.95, 0.92], H: 0.0035 }, absorption: { tau: [0.035, 0.004, 0.009], alt: 0.018, width: 0.012 }, airglow: { color: [0.2, 1.0, 0.85], strength: 0.7 } }),
    tomb: atm({
      aerosol: { tau: 0.22, albedo: [0.8, 0.68, 0.5], H: 0.0045, g: 0.64 }, absorption: { tau: [0.008, 0.024, 0.055] },
      airglow: { strength: 0.6, color: [0.55, 1.0, 0.25] }, ground: [0.14, 0.11, 0.07], aerial: 0.72,
    }),
    violet: atm({
      rayleigh: { tau: [0.042, 0.048, 0.19] }, aerosol: { tau: 0.045, albedo: [0.9, 0.85, 0.95] },
      absorption: { tau: [0.028, 0.095, 0.01], alt: 0.018, width: 0.012 }, airglow: { color: [0.55, 0.35, 1.0], strength: 0.9 },
    }),
    fungal: atm({
      rayleigh: { tau: [0.085, 0.062, 0.145] }, aerosol: { tau: 0.095, albedo: [0.96, 0.79, 0.82], H: 0.0038, g: 0.7 },
      absorption: { tau: [0.006, 0.04, 0.016] }, airglow: { color: [0.9, 0.45, 1.0], strength: 0.6 },
    }),
    relic: atm({ aerosol: { tau: 0.042, albedo: [0.93, 0.9, 0.82], H: 0.003 } }),
  };

  // ----------------------------------------------------------------------------------------------- art direction
  // The look of each air as seen from space, on top of the physical description above.  Keys (docs/FEATURES.md 6.2):
  // limb {thickness, brightness, glow, width, color, veil, veilColor, aerial}, strata {strength, count, altitude,
  // spacing, width, color}, twilight {reddening, golden, glow, blueHour, blueColor}, backlight {ring, wrap, width, forward,
  // low, mid, high}, airglow {color2, strength2, alt2, width2}.  Colours left null are derived from the air's own
  // optics, so `tint`, `rayleigh.tau` and particle albedos keep steering them.
  const ART = {
    limb: { thickness: 1.324, brightness: 1.075, glow: 0.36, width: 0.0099, color: null, veil: 0.105, veilColor: null, aerial: 0.78 },
    strata: { strength: 0, count: 2, altitude: 0.0288, spacing: 0.0088, width: 0.0012, color: null },
    twilight: { reddening: 1.5, golden: 0.385, glow: 0.56, blueHour: 0.7, blueColor: null },
    backlight: { ring: 1.1475, wrap: 0.32, width: 0.0104, forward: 0.2, low: null, mid: null, high: null },
    airglow: { color2: [1.0, 0.2, 0.1], strength2: null, alt2: null, width2: null },
  };
  // per atmosphere preset: only what differs from ART
  const PRESET_ART = {
    earth: { strata: { strength: 0.143, count: 1, altitude: 0.0344 } },
    gaia: { limb: { glow: 0.45, brightness: 1.1, width: 0.0112 }, strata: { strength: 0.195, count: 2 }, twilight: { glow: 0.72, blueHour: 0.9 }, backlight: { ring: 1.02 } },
    ocean: { limb: { glow: 0.414, veil: 0.135, width: 0.0105 }, twilight: { blueHour: 0.85 }, backlight: { forward: 0.35 } },
    humid: { limb: { thickness: 1.414, width: 0.013, veil: 0.195, glow: 0.36 }, twilight: { reddening: 1.35, golden: 0.2475, glow: 0.64 }, backlight: { width: 0.012, forward: 0.45 } },
    swamp: { limb: { thickness: 1.432, width: 0.0136, veil: 0.225, glow: 0.288, brightness: 1.0375 }, twilight: { blueHour: 0.35 }, backlight: { width: 0.012, forward: 0.45, ring: 0.68 } },
    savannah: { limb: { width: 0.0112, veil: 0.135 }, twilight: { reddening: 1.7, glow: 0.8 } },
    cold: { limb: { thickness: 1.252, width: 0.0074, veil: 0.066, brightness: 1.1 }, strata: { strength: 0.3575, count: 2, altitude: 0.032, spacing: 0.008, width: 0.0009, color: [0.45, 0.72, 1.0] }, twilight: { reddening: 1.25, blueHour: 1.2 } },
    desert: {
      limb: { width: 0.0118, veil: 0.18, glow: 0.324, color: [1.0, 0.64, 0.38], veilColor: [1.0, 0.7, 0.46] }, strata: { strength: 0.2275, count: 2, altitude: 0.0288, spacing: 0.0104, width: 0.0018, color: [1.0, 0.76, 0.54] },
      twilight: { reddening: 1.25, glow: 0.72, blueHour: 0.55, blueColor: [0.22, 0.42, 1.0] },
      backlight: { ring: 1.105, forward: 0.075, low: [0.18, 0.46, 1.0], mid: [0.6, 0.7, 0.95], high: [1.0, 0.48, 0.2] },
    },
    salt: { limb: { width: 0.0105, veil: 0.12 }, backlight: { forward: 0.35 } },
    mars: {
      limb: { thickness: 1.252, width: 0.0112, veil: 0.135, glow: 0.324 }, strata: { strength: 0.3575, count: 3, altitude: 0.0272, spacing: 0.0096, width: 0.0011 },
      twilight: { reddening: 1.0, glow: 0.72, blueHour: 0.8, blueColor: [0.2, 0.4, 1.0] },
      backlight: { forward: 0.15, low: [0.16, 0.42, 1.0], mid: [0.55, 0.68, 0.95], high: [1.0, 0.5, 0.22] },
    },
    'super-earth': { limb: { thickness: 1.234, width: 0.0068, glow: 0.45, brightness: 1.1125, veil: 0.09, aerial: 0.741 }, strata: { strength: 0.26, count: 3, altitude: 0.0208, spacing: 0.0056, width: 0.0007 }, twilight: { reddening: 1.35, glow: 0.64 }, backlight: { width: 0.0064, ring: 1.1475 } },
    thin: { limb: { thickness: 1.252, width: 0.0056, glow: 0.252, veil: 0.036, brightness: 1.0875 }, strata: { strength: 0.195, count: 1, altitude: 0.0192, width: 0.0008 }, twilight: { reddening: 1.2, glow: 0.4, blueHour: 0.45 }, backlight: { ring: 0.5525, width: 0.0056, wrap: 0.22 } },
    frozen: { limb: { thickness: 1.216, width: 0.0081, glow: 0.432, veil: 0.06, brightness: 1.125 }, strata: { strength: 0.65, count: 4, altitude: 0.0152, spacing: 0.0072, width: 0.0007, color: [0.55, 0.75, 1.0] }, twilight: { reddening: 1.0, glow: 0.32, blueHour: 0.8 }, backlight: { ring: 0.765, width: 0.0064, wrap: 0.55 } },
    irradiated: { limb: { width: 0.0093, glow: 0.36 }, strata: { strength: 0.26, count: 2, color: [0.5, 1.0, 0.4] }, airglow: { color2: [0.8, 0.2, 1.0] } },
    steam: { limb: { width: 0.0099, veil: 0.165, color: null }, strata: { strength: 0.195, count: 2, altitude: 0.0216, width: 0.0018 }, backlight: { forward: 0.45 } },
    crystal: { limb: { width: 0.0099, glow: 0.504, brightness: 1.125 }, strata: { strength: 0.52, count: 3, altitude: 0.02, spacing: 0.008, width: 0.0006 }, backlight: { forward: 0.5, ring: 0.9775 } },
    ash: { limb: { thickness: 1.288, width: 0.013, glow: 0.162, brightness: 1, veil: 0.165 }, strata: { strength: 0.2275, count: 3, altitude: 0.024, spacing: 0.0096, width: 0.0022 }, twilight: { reddening: 1.35, glow: 0.32, blueHour: 0.1 }, backlight: { ring: 0.4675, width: 0.0128, forward: 0.2 } },
    lava: { limb: { width: 0.0112, glow: 0.252, veil: 0.12 }, strata: { strength: 0.2275, count: 2, altitude: 0.0248, width: 0.0019 }, twilight: { reddening: 1.25, blueHour: 0.15 }, backlight: { ring: 0.68, width: 0.0104 } },
    molten: { limb: { thickness: 1.288, width: 0.013, glow: 0.324, veil: 0.165 }, strata: { strength: 0.2925, count: 3, altitude: 0.0272, width: 0.0021 }, twilight: { blueHour: 0.1 }, backlight: { ring: 0.8075, width: 0.012 } },
    toxic: {
      limb: { thickness: 1.234, width: 0.013, glow: 0.414, veil: 0.27, brightness: 1.0875, color: [0.74, 0.95, 0.2], veilColor: [0.9, 0.98, 0.42] },
      strata: { strength: 0.4875, count: 3, altitude: 0.0272, spacing: 0.008, width: 0.0011, color: [0.82, 1.0, 0.36] },
      twilight: { reddening: 1.3, glow: 0.8, blueHour: 0.35 }, backlight: { ring: 1.275, width: 0.0128, forward: 0.175, wrap: 0.45, low: [1.0, 0.36, 0.05], mid: [1.0, 0.8, 0.16], high: [0.42, 0.85, 0.2] },
    },
    sulfur: {
      limb: { width: 0.0118, glow: 0.36, veil: 0.195, color: [1.0, 0.68, 0.14], veilColor: [1.0, 0.76, 0.28] },
      strata: { strength: 0.2925, count: 2, altitude: 0.0256, width: 0.0018, color: [1.0, 0.8, 0.3] }, twilight: { reddening: 1.35, blueHour: 0.15 },
      backlight: { ring: 1.1475, width: 0.012, forward: 0.15, low: [0.9, 0.14, 0.03], mid: [1.0, 0.55, 0.06], high: [0.95, 0.82, 0.22] },
    },
    titan: {
      limb: { thickness: 1.108, width: 0.0136, glow: 0.27, veil: 0.135, brightness: 1.0625 },
      strata: { strength: 0.55, count: 3, altitude: 0.072, spacing: 0.0096, width: 0.0015, color: [0.4, 0.58, 1.0] },
      twilight: { reddening: 1.05, glow: 0.4, blueHour: 0.4, blueColor: [0.25, 0.38, 1.0] },
      backlight: { ring: 0.8, width: 0.022, forward: 0.35, wrap: 0.6, low: [0.8, 0.2, 0.04], mid: [1.0, 0.62, 0.22], high: [0.3, 0.5, 1.0] },
    },
    carbon: { limb: { thickness: 1.18, width: 0.0118, glow: 0.162, veil: 0.12, brightness: 1 }, strata: { strength: 0.325, count: 3, altitude: 0.044, spacing: 0.0096, width: 0.0018 }, twilight: { blueHour: 0.1, glow: 0.32 }, backlight: { ring: 0.5525, width: 0.0136 } },
    ammonia: { limb: { thickness: 1.28, width: 0.0105, glow: 0.3, veil: 0.21 }, strata: { strength: 0.3575, count: 3, altitude: 0.0264, spacing: 0.0072, width: 0.001 }, twilight: { reddening: 1.25, glow: 0.64, blueHour: 0.9 }, backlight: { forward: 0.4, width: 0.0104 } },
    smog: { limb: { thickness: 1.36, width: 0.013, veil: 0.225, glow: 0.288, brightness: 1.0375 }, strata: { strength: 0.26, count: 2, altitude: 0.024, width: 0.0022 }, twilight: { reddening: 1.6, glow: 0.72, blueHour: 0.25 }, backlight: { forward: 0.45, width: 0.0112 } },
    hive: { limb: { width: 0.0124, veil: 0.195, glow: 0.306 }, strata: { strength: 0.2925, count: 2, altitude: 0.0272, width: 0.0021 }, backlight: { forward: 0.4, width: 0.0112 }, airglow: { color2: [0.6, 0.1, 0.5] } },
    machine: { limb: { thickness: 1.252, width: 0.0068, glow: 0.234, veil: 0.105, brightness: 1.025 }, strata: { strength: 0.2925, count: 4, altitude: 0.0176, spacing: 0.0064, width: 0.0006 }, twilight: { blueHour: 0.3, glow: 0.32 }, backlight: { ring: 0.68, width: 0.0064 }, airglow: { color2: [0.1, 0.35, 1.0] } },
    nanite: { limb: { width: 0.0081, veil: 0.12, glow: 0.288 }, strata: { strength: 0.4225, count: 4, altitude: 0.0208, spacing: 0.0056, width: 0.0006 }, airglow: { color2: [0.3, 0.55, 1.0] } },
    cyber: { limb: { width: 0.0105, glow: 0.396 }, strata: { strength: 0.2925, count: 2, altitude: 0.0272, width: 0.0008 }, airglow: { color2: [1.0, 0.1, 0.7] } },
    tomb: { limb: { thickness: 1.36, width: 0.0136, veil: 0.21, glow: 0.27, brightness: 1.025 }, strata: { strength: 0.2275, count: 2, altitude: 0.0288, width: 0.0024 }, twilight: { blueHour: 0.15 }, backlight: { forward: 0.4, width: 0.0128, ring: 0.68 }, airglow: { color2: [0.2, 0.9, 0.5] } },
    violet: { limb: { width: 0.0112, glow: 0.45 }, strata: { strength: 0.325, count: 3, altitude: 0.0264, spacing: 0.008 }, backlight: { ring: 1.02 }, airglow: { color2: [0.15, 0.8, 1.0] } },
    fungal: { limb: { width: 0.0124, glow: 0.378, veil: 0.165 }, strata: { strength: 0.2925, count: 2, altitude: 0.028, width: 0.0016 }, airglow: { color2: [0.5, 0.25, 1.0] } },
    relic: { limb: { width: 0.0112, glow: 0.414, veil: 0.135 }, strata: { strength: 0.325, count: 3, altitude: 0.0248, spacing: 0.0088 }, twilight: { glow: 0.8 }, backlight: { ring: 0.9775 } },
  };
  // per planet type, applied while the type keeps its usual preset
  const TYPE_ART = {
    desert: { preset: 'desert' },
    arid: { preset: 'desert', limb: { width: 0.0093, veil: 0.12, color: [0.95, 0.62, 0.66], veilColor: [0.95, 0.72, 0.72] }, strata: { strength: 0.195, count: 3, color: [0.82, 0.68, 0.95] }, backlight: { high: [0.95, 0.42, 0.45] } },
    dune: { preset: 'desert', limb: { width: 0.0149, veil: 0.24, thickness: 1.396, color: [1.0, 0.46, 0.18], veilColor: [1.0, 0.55, 0.28] }, strata: { strength: 0.1625, color: [1.0, 0.6, 0.32] }, backlight: { high: [1.0, 0.32, 0.08], width: 0.0128 } },
    badlands: { preset: 'desert', limb: { width: 0.0087, veil: 0.12, thickness: 1.252, color: [1.0, 0.55, 0.45], veilColor: [1.0, 0.66, 0.56] }, strata: { strength: 0.4225, count: 4, spacing: 0.0072, width: 0.0011, color: [1.0, 0.68, 0.55] } },
    terran: { preset: 'earth' },
    continental: { preset: 'earth', limb: { width: 0.0093 }, strata: { strength: 0.195, count: 2 } },
    forest: { preset: 'earth', limb: { veil: 0.15, width: 0.0112 } },
    mediterranean: { preset: 'earth', limb: { veil: 0.075, brightness: 1.1 }, twilight: { reddening: 1.75, glow: 0.8 } },
    prairie: { preset: 'earth', twilight: { reddening: 1.75, glow: 0.8 }, limb: { width: 0.0087 } },
    ocean: { preset: 'ocean' },
    pelagic: { preset: 'ocean', limb: { thickness: 1.432, width: 0.013, glow: 0.468, veil: 0.165 } },
    atoll: { preset: 'ocean', limb: { veil: 0.09, width: 0.0087 }, twilight: { reddening: 1.7, glow: 0.8 } },
    archipelago: { preset: 'ocean', strata: { strength: 0.1625, count: 2 } },
    tropical: { preset: 'humid', twilight: { reddening: 1.6, glow: 0.88 } },
    jungle: { preset: 'humid', limb: { veil: 0.24, width: 0.0149, glow: 0.324 } },
    monsoon: { preset: 'humid', strata: { strength: 0.195, count: 2, width: 0.002 } },
    arctic: { preset: 'cold', strata: { strength: 0.5525, count: 3 } },
    tundra: { preset: 'cold', limb: { width: 0.0093, veil: 0.105 }, strata: { strength: 0.195, count: 1 } },
    boreal: { preset: 'cold', limb: { veil: 0.105 }, twilight: { blueHour: 1.4 } },
    glacial: { preset: 'cold', limb: { glow: 0.432, width: 0.0081 } },
    snow: { preset: 'cold', limb: { width: 0.0112, veil: 0.165, thickness: 1.36 }, backlight: { forward: 0.45 } },
    steppes: { preset: 'cold', strata: { strength: 0.0975 }, twilight: { reddening: 1.7, glow: 0.8 } },
    highland: { preset: 'cold', limb: { thickness: 1.18, width: 0.0062, veil: 0.045 } },
    alpine: { preset: 'thin', limb: { glow: 0.36, brightness: 1.1125 }, twilight: { blueHour: 0.9 } },
    geothermal: { preset: 'steam' },
    'tidally-locked': { preset: 'thin', limb: { thickness: 1.36, width: 0.0118, glow: 0.36, veil: 0.15 }, twilight: { glow: 1.04, reddening: 1.5 }, backlight: { ring: 0.935, width: 0.0096 } },
  };
  const WHITE = [1, 1, 1];
  /** colours of the limb, strata, twilight and backlight that follow from the optics when no explicit one is given */
  function deriveColors(p) {
    const ch = [0, 1, 2];
    const al = (v, i) => (Array.isArray(v) ? v[i] : v);
    const sca = ch.map((i) => p.rayleigh.tau[i] + p.aerosol.tau[i] * Math.pow(p.aerosol.albedo[i], 3) * 0.55 + p.haze.tau[i] * Math.pow(p.haze.albedo[i], 3) * 0.2 + al(p.detached.tau, i) * p.detached.albedo[i]);
    const ext = ch.map((i) => p.rayleigh.tau[i] + p.aerosol.tau[i] + p.haze.tau[i] + p.absorption.tau[i]);
    const norm = (v) => { const m = Math.max(...v, 1e-6); return v.map((x) => round(x / m, 4)); };
    const mix = (a, b, k) => a.map((x, i) => round(x + (b[i] - x) * k, 4));
    const sky = norm(norm(sca).map((x) => Math.pow(x, 0.9)));
    // the sunset hue: what survives a long grazing path
    const lo = Math.min(...ext), spread = Math.max(...ext) - lo;
    const k = Math.min(14, 2.4 / Math.max(spread, 1e-4));
    const low = norm(ch.map((i) => (0.25 + 0.75 * sky[i]) * 0.25 + Math.exp(-(ext[i] - lo) * k) * (0.75 + 0.25 * sky[i])));
    const mid = norm(mix(mix(low, WHITE, 0.4), sky, 0.2));
    return {
      limb: sky, veil: norm(mix(sky, WHITE, 0.25)), strata: norm(mix(sky, WHITE, 0.2)),
      blue: norm(mix([0.14, 0.3, 1.0], sky, 0.4)), low, mid, high: norm(sky.map((x) => Math.pow(x, 1.35))),
    };
  }

  // ------------------------------------------------------------------------------------------------- liquid optics
  // absorb: attenuation per terrain unit of depth (1 unit ~ 8 km) for light going through the liquid; deep: diffuse
  // reflectance of optically deep liquid; sediment: reflectance of sediment-laden liquid; wind (m/s) and roughness
  // shape the sun glint; waves: close-up wave normals; foam: surf and whitecaps; plankton: bloom swirls.
  const WATER = {
    ior: 1.333, absorb: [900, 170, 85], deep: [0.0016, 0.0115, 0.033], sediment: [0.11, 0.092, 0.047],
    wind: 7.0, roughness: 1.0, waves: 1.0, foam: 1.0, foamColor: [0.72, 0.75, 0.76], plankton: 0.45, planktonColor: [0.004, 0.034, 0.022],
    emissive: [0, 0, 0],
  };
  const liq = (over) => merged(WATER, over);
  const LIQUIDS = {
    water: WATER,
    brine: liq({ ior: 1.36, absorb: [900, 150, 130], deep: [0.004, 0.019, 0.022], sediment: [0.2, 0.12, 0.065], plankton: 0.2, planktonColor: [0.06, 0.025, 0.01] }),
    methane: liq({ ior: 1.27, absorb: [520, 700, 950], deep: [0.0034, 0.0025, 0.0016], sediment: [0.032, 0.019, 0.008], wind: 0.9, roughness: 0.55, waves: 0.15, foam: 0.05, foamColor: [0.18, 0.14, 0.1], plankton: 0 }),
    ammonia: liq({ ior: 1.325, absorb: [700, 230, 165], deep: [0.0055, 0.021, 0.025], sediment: [0.085, 0.075, 0.045], wind: 5.0, waves: 0.8, foam: 0.7, plankton: 0.1, planktonColor: [0.01, 0.03, 0.026] }),
    acid: liq({ ior: 1.42, absorb: [300, 170, 950], deep: [0.05, 0.07, 0.006], sediment: [0.2, 0.15, 0.022], wind: 4.0, waves: 0.7, foam: 0.8, foamColor: [0.62, 0.6, 0.3], plankton: 0.25, planktonColor: [0.07, 0.08, 0.004], emissive: [0.0004, 0.0016, 0.0] }),
    tar: liq({ ior: 1.5, absorb: [5000, 5500, 6000], deep: [0.0014, 0.0011, 0.0009], sediment: [0.012, 0.009, 0.007], wind: 1.5, roughness: 0.5, waves: 0.2, foam: 0, plankton: 0 }),
    blood: liq({ ior: 1.36, absorb: [160, 900, 800], deep: [0.028, 0.0035, 0.002], sediment: [0.1, 0.025, 0.012], plankton: 0 }),
  };
  const LIQUID_ALIASES = { ethane: 'methane', hydrocarbon: 'methane', hydrocarbons: 'methane', 'sulfuric acid': 'acid', sulfuric: 'acid', oil: 'tar', salt: 'brine', 'liquid ammonia': 'ammonia' };
  const liquidKey = (name) => {
    const n = String(name || 'water').toLowerCase();
    return LIQUIDS[n] ? n : LIQUID_ALIASES[n] || 'water';
  };

  // ------------------------------------------------------------------------------------------------------- clouds
  const STYLE_CLOUDS = {
    water: { color: hex('#f2f7f9'), highColor: hex('#e6eef7') },
    dust: { color: hex('#d3ad80'), highColor: hex('#d9bd95') },
    ash: { color: hex('#8c847c'), highColor: hex('#a39b92') },
    spore: { color: hex('#d4c98c'), highColor: hex('#ded6a8') },
    methane: { color: hex('#efdcb9'), highColor: hex('#dcab6c') },
    overcast: { color: hex('#f0e3bd'), highColor: hex('#e9d9a6') },
    bands: { color: hex('#ebe4d2'), highColor: hex('#f1ebdc') },
  };
  const TYPE_CLOUDS = {
    toxic: ['#e8dba8', '#ddca8c'], sulfuric: ['#e8c96a', '#d9b250'], hydrocarbon: ['#e3c492', '#d9a565'], ammonia: ['#ece6d2', '#dcebe4'],
    ash: ['#968c84', '#a8a097'], lava: ['#877c73', '#8f837a'], molten: ['#8c7360', '#a07c60'], carbon: ['#6e655c', '#857b70'],
    fungal: ['#d9b6a0', '#e3c0d0'], bioluminescent: ['#cfe6e2', '#bfd6f0'], 'hive-world': ['#c3a0a8', '#c9a6b4'],
    'nanite-world': ['#8a9098', '#9aa2ac'], 'machine-world': ['#c4c8ce', '#cdd5de'], 'tomb-world': ['#a8957a', '#b7a68c'], irradiated: ['#cdd6a8', '#c8dcae'],
  };
  const cloudColors = (typeId, style) => {
    const t = TYPE_CLOUDS[typeId];
    // the type tint applies to its ordinary cloud styles; an explicit style (dust on a toxic world...) keeps its own look
    if (t && (style === 'water' || style === 'overcast' || style === 'ash' || style === 'spore' || style === 'methane' || style === 'bands')) return { color: hex(t[0]), highColor: hex(t[1]) };
    return STYLE_CLOUDS[style] || STYLE_CLOUDS.water;
  };

  // ------------------------------------------------------------------------------------------------ per type table
  // [atmosphere preset, aurora intensity, ring chance, moon count weights [0,1,2,3], extras]
  const M0 = [1, 0, 0, 0], M1 = [0.4, 0.45, 0.13, 0.02], M2 = [0.2, 0.5, 0.25, 0.05], MS = [0.6, 0.3, 0.1, 0];
  const TYPES = {
    desert: ['desert', 0.3, 0.03, M1], arid: ['desert', 0.35, 0.03, M1], savannah: ['savannah', 0.4, 0.03, M1], dune: ['desert', 0.25, 0.04, M1],
    badlands: ['desert', 0.3, 0.04, M1], 'salt-flat': ['salt', 0.3, 0.03, M1], ocean: ['ocean', 0.45, 0.03, M1], continental: ['earth', 0.45, 0.03, M1],
    terran: ['earth', 0.5, 0.03, M1], tropical: ['humid', 0.3, 0.02, M1], jungle: ['humid', 0.25, 0.02, M1], swamp: ['swamp', 0.3, 0.02, M1],
    archipelago: ['ocean', 0.4, 0.04, M2], pelagic: ['ocean', 0.4, 0.04, M1], arctic: ['cold', 0.85, 0.05, M1], tundra: ['cold', 0.75, 0.04, M1],
    alpine: ['cold', 0.6, 0.04, M1], glacial: ['cold', 0.75, 0.08, M1], forest: ['earth', 0.45, 0.03, M1], atoll: ['ocean', 0.35, 0.03, M2],
    mediterranean: ['earth', 0.35, 0.03, M1], boreal: ['cold', 0.8, 0.03, M1], monsoon: ['humid', 0.35, 0.03, M1], steppes: ['savannah', 0.45, 0.03, M1],
    snow: ['cold', 0.7, 0.05, M1], prairie: ['earth', 0.4, 0.03, M1], highland: ['cold', 0.45, 0.03, M1], ash: ['ash', 0.1, 0.04, M1],
    ice: ['thin', 0.35, 0.2, M2], lava: ['lava', 0.15, 0.05, M1], molten: ['molten', 0.1, 0.07, MS], barren: ['none', 0, 0.12, MS],
    frozen: ['frozen', 0.3, 0.18, M2], toxic: ['toxic', 0.1, 0.02, MS], sulfuric: ['sulfur', 0.2, 0.03, MS], hydrocarbon: ['titan', 0, 0.04, MS],
    ammonia: ['ammonia', 0.4, 0.05, M1], carbon: ['carbon', 0.2, 0.06, M1], crystalline: ['crystal', 0.5, 0.22, M1], metallic: ['none', 0, 0.1, MS],
    'tidally-locked': ['earth', 0.55, 0, M0], 'subsurface-ocean': ['none', 0, 0.06, MS], geothermal: ['steam', 0.4, 0.05, M1],
    bioluminescent: ['violet', 0.8, 0.04, M2], fungal: ['fungal', 0.4, 0.03, M1], 'gaia-world': ['gaia', 0.6, 0.06, M2],
    'tomb-world': ['tomb', 0.55, 0.05, M1], 'relic-world': ['relic', 0.35, 0.08, M2], irradiated: ['irradiated', 1.6, 0.04, M1],
    'super-earth': ['super-earth', 0.4, 0.08, M2], ecumenopolis: ['smog', 0.35, 0.03, M1], 'hive-world': ['hive', 0.4, 0.03, M1],
    'machine-world': ['machine', 0.45, 0.04, M1], 'nanite-world': ['nanite', 0.3, 0.03, MS], cybernetic: ['cyber', 0.55, 0.04, M1],
  };

  const LIQUID_BY_TYPE = { ammonia: 'ammonia', hydrocarbon: 'methane', toxic: 'acid', sulfuric: 'acid', carbon: 'tar' };

  // tonemapper exposure: dark ocean worlds are opened up; bright dry ground would wash out at the same setting
  const EXPOSURE = { ocean: 1.34, dry: 1.14, airless: 1.1 };
  // close range landforms are tuned on these types; the switch is a render parameter (shading.closeup)
  const SNOW_TYPES = new Set(['glacial', 'arctic']);              // white frozen land under air: the snow and ice material
  const CLOSE_TYPES = new Set(['barren', 'desert', 'arid', 'badlands', 'alpine', 'highland', 'steppes', 'terran', 'continental',
    'dune', ...SNOW_TYPES]);
  WS.CLOSE_TYPES = CLOSE_TYPES;     // the one shared list, read by renderer.js and ui/controls/terrestrial.js
  WS.SNOW_TYPES = SNOW_TYPES;
  // second round close-up detail: all parts on by default; set a part to false to fall back for that part only
  WS.closeR2 = { mid: true, dunes: true, litho: true, types: true, extra: true };

  // moon looks: base colour, secondary (maria / stains), crater density, maria amount, relief, icy lineae, lava glow
  const MOON_TYPES = {
    rocky: { color: '#8a847c', color2: '#4e4a46', craters: 1.0, maria: 0.5, relief: 1.0, lineae: 0, glow: 0 },
    regolith: { color: '#9c968e', color2: '#6a655f', craters: 1.25, maria: 0.15, relief: 1.2, lineae: 0, glow: 0 },
    icy: { color: '#cfd6da', color2: '#8c7766', craters: 0.45, maria: 0.15, relief: 0.6, lineae: 1.0, glow: 0 },
    rust: { color: '#a06a4c', color2: '#5a3a2e', craters: 0.9, maria: 0.4, relief: 1.0, lineae: 0, glow: 0 },
    dark: { color: '#4c4844', color2: '#2e2b29', craters: 1.1, maria: 0.3, relief: 1.0, lineae: 0, glow: 0 },
    sulfur: { color: '#cdb560', color2: '#8c4a20', craters: 0.15, maria: 0.75, relief: 0.5, lineae: 0, glow: 0.35 },
    lava: { color: '#3a3330', color2: '#1c1816', craters: 0.4, maria: 0.4, relief: 0.8, lineae: 0, glow: 1.0 },
  };

  const RING_STYLES = {
    icy: { color: '#e6dac2', color2: '#b3a590', opacity: 1.0, dust: 0.08 },
    pale: { color: '#c8d4da', color2: '#8f9aa6', opacity: 0.8, dust: 0.15 },
    rocky: { color: '#8d7b6a', color2: '#5a4f46', opacity: 0.85, dust: 0.25 },
    dusty: { color: '#b98a62', color2: '#7a5846', opacity: 0.45, dust: 0.85 },
    thin: { color: '#9a948c', color2: '#6a645e', opacity: 0.9, dust: 0.2 },
    crystal: { color: '#bfe8ff', color2: '#e0c8ff', opacity: 0.85, dust: 0.35 },
  };

  // ------------------------------------------------------------------------------------------------------ defaults
  function ringDefaults(typeId, rng, enabled) {
    const styles = typeId === 'crystalline' ? [['crystal', 1]]
      : ['barren', 'metallic', 'lava', 'molten', 'carbon', 'ash'].includes(typeId) ? [['rocky', 3], ['thin', 2], ['dusty', 1]]
        : ['ice', 'frozen', 'glacial', 'snow', 'arctic'].includes(typeId) ? [['icy', 3], ['pale', 2], ['thin', 1]]
          : [['icy', 4], ['pale', 2], ['rocky', 2], ['dusty', 1], ['thin', 1]];
    const style = rng.weighted(styles);
    const s = RING_STYLES[style];
    const inner = round(rng.range(1.38, 1.62), 3);
    return {
      enabled, style, inner, outer: round(inner + rng.range(0.55, 1.0), 3),
      color: hex(s.color), color2: hex(s.color2), opacity: s.opacity, brightness: 1.15, dust: s.dust,
      seed: rng.int(1, 999999),
      baseStyle: style,                 // the style the colour, opacity and dust above belong to (see finalizeRings)
    };
  }

  /** a preset or override that only switches rings.style gets that style's colours; explicit values are kept */
  function finalizeRings(g) {
    const from = g && RING_STYLES[g.baseStyle], to = g && RING_STYLES[g.style];
    if (!from || !to || from === to) return;
    for (const k of ['color', 'color2', 'opacity', 'dust']) {
      const auto = k.startsWith('color') ? hex(from[k]) : from[k];
      if (JSON.stringify(g[k]) === JSON.stringify(auto)) g[k] = k.startsWith('color') ? hex(to[k]) : to[k];
    }
    g.baseStyle = g.style;
  }

  function moonDefaults(typeId, rng, count, starSide) {
    const list = [];
    let side = starSide;               // the first moon sits on the star's side of the frame, clear of the planet's shadow
    const kinds = ['ice', 'frozen', 'snow', 'glacial', 'arctic'].includes(typeId) ? [['icy', 3], ['rocky', 1], ['regolith', 1]]
      : ['lava', 'molten', 'sulfuric', 'geothermal'].includes(typeId) ? [['sulfur', 2], ['lava', 1], ['rocky', 2]]
        : ['desert', 'dune', 'badlands', 'arid'].includes(typeId) ? [['rust', 2], ['rocky', 3], ['regolith', 1]]
          : [['rocky', 5], ['regolith', 2], ['icy', 2], ['rust', 1], ['dark', 1]];
    for (let i = 0; i < count; i++) {
      const type = rng.weighted(kinds);
      const m = MOON_TYPES[type];
      const jitter = (c, k) => c.map((x) => clamp(x * (1 + rng.range(-k, k)), 0, 1));
      const distance = i === 0 ? rng.range(3.6, 5.6) : rng.range(5.5 + i * 1.2, 8 + i * 2.2);
      list.push({
        radius: round(i === 0 ? rng.range(0.13, 0.27) : rng.range(0.055, 0.13), 3),
        distance: round(distance, 3),
        // composed for the default camera: beside and a little behind the planet (degrees from the camera direction)
        azimuth: round((i === 1 ? -1 : 1) * side * rng.range(134, 152), 1),
        elevation: round((i === 2 ? -1 : (i === 1 ? (rng.chance(0.5) ? 1 : -1) : (rng.chance(0.65) ? 1 : -1))) * rng.range(i === 1 ? 12 : 7, 18), 1),
        speed: round(0.014 * Math.pow(4 / distance, 1.5), 5),
        type, color: jitter(hex(m.color), 0.12), color2: jitter(hex(m.color2), 0.12),
        craters: round(m.craters * rng.range(0.8, 1.2), 3), maria: round(m.maria * rng.range(0.6, 1.3), 3),
        relief: m.relief, lineae: m.lineae, glow: m.glow, seed: rng.int(1, 999999),
      });
      if (i === 1) side = -side;
    }
    return list;
  }

  /** render-time defaults for a terrestrial spec (fills only what is missing) */
  R.applyDefaults = function (spec, baseRng) {
    const rng = (baseRng || WS.core.rng.create(spec.noiseSeed)).fork('render');
    const id = spec.typeId;
    const entry = TYPES[id] || ['earth', 0.35, 0.03, M1];
    const [preset, aurora, ringChance, moonWeights] = entry;
    const fill = (target, src) => {
      for (const k in src) {
        const v = src[k];
        if (isPlain(v)) { if (!isPlain(target[k])) target[k] = {}; fill(target[k], v); } else if (target[k] === undefined) target[k] = v;
      }
      return target;
    };
    const r = (a, b) => round(rng.range(a, b), 3);
    if (id === 'tidally-locked' && spec.display) spec.display.tidallyLocked = true;
    if (spec.display && (spec.display.exposure ?? 1) === 1) spec.display.exposure = preset === 'none' ? EXPOSURE.airless : EXPOSURE.ocean;
    if (spec.display && spec.display.adaptation === undefined) spec.display.adaptation = 1;  // night-side exposure
    const locked = !!spec.display?.tidallyLocked;
    spec.ocean = spec.ocean || {};
    if (LIQUID_BY_TYPE[id] && (!spec.ocean.liquid || spec.ocean.liquid === 'water')) spec.ocean.liquid = LIQUID_BY_TYPE[id];
    fill(spec.ocean, { waves: 1.0, foam: 1.0 });

    fill(spec, {
      atmosphere: { preset, density: r(0.94, 1.08), haziness: r(0.8, 1.2), tint: [1, 1, 1] },
      clouds: {
        // render side (the cover / style / storm layout keys belong to the bake)
        amount: 1.0, opacity: 1.0, altitude: id === 'toxic' ? 0.0095 : 0.0052, thickness: id === 'toxic' ? 0.0055 : r(0.0075, 0.0095),
        color: null, highColor: null, drift: r(0.0011, 0.0019), eddy: 1.0, shadow: 1.0,
      },
      night: {
        lights: id === 'ecumenopolis' ? 1.5 : (id === 'machine-world' || id === 'cybernetic' ? 1.35 : (id === 'bioluminescent' ? 1.6 : 1.0)),
        glow: id === 'molten' || id === 'lava' ? 1.15 : 1.0,
        ambient: 1.0, pulse: id === 'bioluminescent' ? 0.5 : (id === 'fungal' ? 0.3 : (id === 'nanite-world' || id === 'cybernetic' ? 0.2 : 0)),
        lightning: id === 'ash' || id === 'lava' || id === 'toxic' ? 1.5 : 1.0, lightningColor: [0.7, 0.77, 1.0],
        scatter: id === 'molten' ? 1.4 : (id === 'lava' ? 1.0 : 0.35),
      },
      aurora: {
        intensity: round(aurora * rng.range(0.75, 1.25), 3),
        color: id === 'bioluminescent' ? hex('#52ffd8') : id === 'fungal' ? hex('#ff7ad0') : hex('#5cff8a'),
        color2: id === 'irradiated' ? hex('#ff3a6a') : hex('#d8305c'), color3: hex('#8a5cff'),
        latitude: r(69, 76), tilt: r(7, 15), width: r(0.85, 1.2), speed: 1.0,
      },
      rings: ringDefaults(id, rng.fork('rings'), rng.fork('ringon').chance(ringChance)),
      shading: { relief: 1.0, detail: 1.0, closeup: CLOSE_TYPES.has(id), terrainShadows: 1.0, photometry: null },
    });
    if (locked) spec.clouds.drift = 0;
    if (spec.moons === undefined) {
      const mr = rng.fork('moons');
      const count = locked ? 0 : mr.weighted(moonWeights.map((w, i) => [i, w]));
      const rel = ((spec.star?.azimuth ?? 48) * Math.PI) / 180 - (spec.camera?.yaw ?? 0);
      spec.moons = moonDefaults(id, mr, count, Math.sin(rel) >= 0 ? 1 : -1);
    }
    if (spec.display && spec.display.moons === undefined) spec.display.moons = true;
    return spec;
  };

  /** after presets and overrides: values that follow the generator choices */
  R.finalizeDefaults = function (spec) {
    if (spec.family !== 'terrestrial') return;
    const a = spec.atmosphere || (spec.atmosphere = {});
    if (a.preset === undefined) a.preset = (TYPES[spec.typeId] || ['earth'])[0];
    if (a.density === undefined) a.density = 1;
    if (a.haziness === undefined) a.haziness = 1;
    if (a.tint === undefined) a.tint = [1, 1, 1];
    // the resolved art direction is written into the spec so the control panel shows (and edits) the real values
    const full = R.resolveAtmosphere(a, spec.typeId);
    for (const k of ['limb', 'strata', 'twilight', 'backlight']) a[k] = { ...clone(full[k]), ...(isPlain(a[k]) ? a[k] : {}) };
    if (a.aerial === undefined) a.aerial = full.aerial;
    // airglow heights are written before the limb thickness stretches them (as presets give them)
    const g = full.airglow, k = full.limb.thickness, own = isPlain(a.airglow) ? a.airglow : {};
    const density = Math.max(1e-3, Math.min(1, num(a.density, 1)));
    a.airglow = {
      color: [...g.color], strength: round(g.strength / density), alt: round(g.alt / k), width: round(g.width / k),
      color2: [...g.color2], strength2: round(g.strength2 / density), alt2: round(g.alt2 / k), width2: round(g.width2 / k), ...own,
    };
    const cl = spec.clouds || (spec.clouds = {});
    const colors = cloudColors(spec.typeId, cl.style || 'water');
    if (!Array.isArray(cl.color)) cl.color = [...colors.color];
    if (!Array.isArray(cl.highColor)) cl.highColor = [...colors.highColor];
    const o = spec.ocean || (spec.ocean = {});
    o.optics = merged(LIQUIDS[liquidKey(o.liquid)], o.optics);
    // only the untouched family default follows the choice of surface (presets and overrides keep theirs)
    if (spec.display && spec.display.exposure === EXPOSURE.ocean && !o.enabled) spec.display.exposure = EXPOSURE.dry;
    finalizeRings(spec.rings);
    // step the default camera back far enough to frame a ring system instead of cutting through it
    if (spec.rings?.enabled && spec.camera) spec.camera.distance = Math.max(spec.camera.distance, Math.min(2.05 * (spec.rings.outer || 2.3), 5.2));
    if (spec.rings?.enabled && spec.display && spec.star) {
      const az = (spec.star.azimuth * Math.PI) / 180, el = (spec.star.elevation * Math.PI) / 180;
      const sx = Math.cos(el) * Math.sin(az), sy = Math.sin(el);
      const lift = (t) => -Math.sin(t) * sx + Math.cos(t) * sy;     // star direction against the ring plane normal
      if (Math.abs(lift(spec.display.axialTilt)) < 0.17) spec.display.axialTilt = (sx >= 0 ? -1 : 1) * Math.max(0.34, Math.abs(spec.display.axialTilt));
    }
  };

  // ------------------------------------------------------------------------------------------------------ resolve
  const vec3 = (v, d = 0) => (Array.isArray(v) ? [v[0] ?? d, v[1] ?? d, v[2] ?? d] : [v ?? d, v ?? d, v ?? d]);
  const num = (v, d) => (Number.isFinite(v) ? v : d);

  /**
   * spec.atmosphere (preset name + overrides) -> complete physical and art description, multipliers applied.
   * typeId (optional) adds that planet type's art direction.
   */
  R.resolveAtmosphere = function (a, typeId) {
    a = a || {};
    const name = ATMOSPHERES[a.preset] ? a.preset : 'earth';
    const forType = TYPE_ART[typeId] && TYPE_ART[typeId].preset === name ? TYPE_ART[typeId] : null;
    const art = merged(merged(ART, PRESET_ART[name]), forType);
    delete art.preset;
    const p = merged(merged(ATMOSPHERES[name], { ...art, airglow: merged(ATMOSPHERES[name].airglow, art.airglow) }), a);
    const density = Math.max(0, num(a.density, 1));
    const haziness = Math.max(0, num(a.haziness, 1));
    const tint = vec3(a.tint, 1);
    const mul = (v, k) => vec3(v, 0).map((x) => Math.max(0, x * k));
    // the vertical exaggeration seen from space: every altitude stretches, zenith optical depths (surface light) stay
    const k = clamp(num(p.limb.thickness, 1), 0.5, 4);
    const up = (v, d) => num(v, d) * k;
    const ag = p.airglow, agAlt = up(ag.alt, 0.031), agW = up(ag.width, 0.0028);
    const out = {
      preset: a.preset || 'earth',
      height: clamp(num(p.height, 0.075) * k, 0.015, 0.4),
      rayleigh: { tau: mul(p.rayleigh.tau, density).map((x, i) => x * tint[i]), H: Math.max(0.001, p.rayleigh.H * k) },
      aerosol: { ...p.aerosol, tau: mul(p.aerosol.tau, density * haziness), albedo: vec3(p.aerosol.albedo, 0.9), g: vec3(p.aerosol.g, 0.76), gBack: vec3(p.aerosol.gBack, -0.2), forward: vec3(p.aerosol.forward, 0.9), H: Math.max(0.0006, p.aerosol.H * k) },
      haze: { ...p.haze, tau: mul(p.haze.tau, density * haziness), albedo: vec3(p.haze.albedo, 0.9), g: vec3(p.haze.g, 0.6), base: up(p.haze.base, 0), H: up(p.haze.H, 0.02), top: up(p.haze.top, 0.07) },
      detached: { ...p.detached, tau: mul(p.detached.tau, density * haziness), albedo: vec3(p.detached.albedo, 0.9), g: vec3(p.detached.g, 0.5), alt: up(p.detached.alt, 0.05), width: up(p.detached.width, 0.004) },
      absorption: { ...p.absorption, tau: mul(p.absorption.tau, density), alt: up(p.absorption.alt, 0.024), width: up(p.absorption.width, 0.012) },
      airglow: {
        color: vec3(ag.color, 0), strength: Math.max(0, num(ag.strength, 0)) * Math.min(1, density), alt: agAlt, width: agW,
        color2: vec3(ag.color2, 0), strength2: Math.max(0, num(ag.strength2, num(ag.strength, 0) * 0.4)) * Math.min(1, density),
        alt2: Number.isFinite(ag.alt2) ? ag.alt2 * k : agAlt + 0.017, width2: Math.max(0.0006, Number.isFinite(ag.width2) ? ag.width2 * k : agW * 1.5),
      },
      ground: vec3(p.ground, 0.2),
      aerial: num(p.aerial, 1),
    };
    const auto = deriveColors(out);
    const col = (v, d) => (Array.isArray(v) ? vec3(v, 0) : d);
    const pos = (v, d, max = 8) => clamp(num(v, d), 0, max);
    const l = p.limb, s = p.strata, tw = p.twilight, bl = p.backlight;
    out.limb = {
      thickness: k, brightness: pos(l.brightness, 1.3, 4), glow: pos(l.glow, 1), width: clamp(num(l.width, 0.016), 0.002, 0.08),
      color: col(l.color, auto.limb), veil: pos(l.veil, 0.35, 2), veilColor: col(l.veilColor, auto.veil), aerial: pos(l.aerial, 1, 2),
    };
    out.strata = {
      strength: pos(s.strength, 0), count: Math.round(clamp(num(s.count, 2), 1, 6)),
      altitude: clamp(num(s.altitude, 0.036), 0.004, 0.3), spacing: clamp(num(s.spacing, 0.011), 0.002, 0.08),
      width: clamp(num(s.width, 0.0015), 0.0004, 0.012), color: col(s.color, auto.strata),
    };
    out.twilight = {
      reddening: clamp(num(tw.reddening, 1.5), 0.4, 4), golden: pos(tw.golden, 0.7, 4), glow: pos(tw.glow, 0.7, 4), blueHour: pos(tw.blueHour, 0.7, 4),
      blueColor: col(tw.blueColor, auto.blue),
    };
    out.backlight = {
      ring: pos(bl.ring, 1, 4), wrap: clamp(num(bl.wrap, 0.3), 0, 1), width: clamp(num(bl.width, 0.011), 0.002, 0.08),
      forward: pos(bl.forward, 0.5, 3), low: col(bl.low, auto.low), mid: col(bl.mid, auto.mid), high: col(bl.high, auto.high),
    };
    const sum = (v) => v[0] + v[1] + v[2];
    const total = sum(out.rayleigh.tau) + sum(out.aerosol.tau) + sum(out.haze.tau) + sum(out.detached.tau) + sum(out.absorption.tau);
    out.enabled = density > 0 && total > 1e-4;
    return out;
  };

  /**
   * Control panel entries for the art direction of an air (resolved parameters).  The groups that define this world come
   * first: layered airs lead with their haze layers, thick ones with the limb and veil.
   */
  R.atmosphereControls = function (p) {
    const list = [];
    const group = (name, key, rows) => ({
      name, rows: rows.map(([k, label, min, max, step, type]) => ({ path: `atmosphere.${key}.${k}`, label, group: name, min, max, step, ...(type ? { type } : {}) })),
    });
    const c = (k, label) => [k, label, undefined, undefined, undefined, 'color'];
    const limb = group('Limb and haze', 'limb', [
      ['thickness', 'Thickness seen from space', 0.5, 4, 0.05], ['glow', 'Soft outer glow', 0, 4, 0.05], ['width', 'Glow height', 0.002, 0.08, 0.001],
      c('color', 'Glow colour'), ['brightness', 'Limb brightening', 0, 4, 0.05], ['veil', 'Veil toward the limb', 0, 2, 0.05], c('veilColor', 'Veil colour'),
      ['aerial', 'Aerial haze at the limb', 0, 2, 0.05],
    ]);
    limb.rows.splice(7, 0, { path: 'atmosphere.aerial', label: 'Aerial haze over the disc', group: 'Limb and haze', min: 0, max: 1.5, step: 0.02 });
    const strata = group('Haze layers', 'strata', [
      ['strength', 'Layer strength', 0, 3, 0.05], ['count', 'Number of layers', 1, 6, 1], ['altitude', 'Lowest layer height', 0.004, 0.2, 0.001],
      ['spacing', 'Spacing', 0.002, 0.05, 0.001], ['width', 'Layer thickness', 0.0004, 0.008, 0.0001], c('color', 'Layer colour'),
    ]);
    const twilight = group('Twilight', 'twilight', [
      ['reddening', 'Sunset reddening', 0.4, 4, 0.05], ['golden', 'Golden hour', 0, 3, 0.05], ['glow', 'Terminator glow', 0, 3, 0.05],
      ['blueHour', 'Blue hour', 0, 4, 0.05], c('blueColor', 'Blue hour colour'),
    ]);
    const back = group('Backlit ring', 'backlight', [
      ['ring', 'Ring strength', 0, 4, 0.05], ['wrap', 'Ring on the far side', 0, 1, 0.02], ['width', 'Ring height', 0.002, 0.08, 0.001],
      ['forward', 'Forward scattering', 0, 3, 0.05], c('low', 'Colour at the horizon'), c('mid', 'Middle colour'), c('high', 'Upper colour'),
    ]);
    const glow = group('Airglow', 'airglow', [
      ['strength', 'Airglow', 0, 4, 0.05], c('color', 'Colour'), ['alt', 'Height', 0.01, 0.2, 0.001], ['width', 'Thickness', 0.001, 0.02, 0.0005],
      ['strength2', 'Upper airglow', 0, 4, 0.05], c('color2', 'Upper colour'), ['alt2', 'Upper height', 0.01, 0.25, 0.001], ['width2', 'Upper thickness', 0.001, 0.03, 0.0005],
    ]);
    // the upper colour is only present when the (possibly derived) upper shell has strength
    const upperColor = glow.rows.find((r) => r.path === 'atmosphere.airglow.color2');
    if (upperColor) upperColor.when = (s) => {
      const a = s.atmosphere?.airglow || {};
      return (a.strength2 ?? (a.strength ?? 0) * 0.4) > 0;
    };
    const order = p.strata.strength >= 0.5 ? [strata, limb, back, twilight, glow] : [limb, twilight, back, strata, glow];
    for (const g of order) list.push(...g.rows);
    return list;
  };

  /** everything the renderer needs besides the baked textures (never fails on partial specs) */
  R.resolveRender = function (spec) {
    const base = WS.gen.baseOf(spec);
    const atmosphere = R.resolveAtmosphere(spec.atmosphere, base);
    const typeCloud = cloudColors(base, spec.clouds?.style || 'water');
    const c = spec.clouds || {};
    const hasBake = spec.clouds ? (c.coverage ?? 0.5) > 0 || (spec.terrain?.features || []).length > 0 || Object.values(c.systems || {}).some((s) => s && s.enabled !== false && (s.amount ?? 1) > 0) : true;
    const style = c.style || 'water';
    // cloud optics by base style: optical depth of the deck / high layer, close-up billow erosion, brightness
    const OPTICS = {
      water: [30, 1.5, 1, 1], dust: [14, 1.5, 0.45, 0.8], ash: [30, 1.5, 1, 0.55], spore: [30, 1.5, 1, 0.85], methane: [30, 0.9, 0.45, 0.9],
      overcast: [40, 0.9, 0.25, 0.95], bands: [30, 1.5, 1, 0.95], clear: [30, 1.5, 1, 1],
    }[style] || [30, 1.5, 1, 1];
    const clouds = {
      style, enabled: hasBake,
      amount: Math.max(0, num(c.amount, 1)), opacity: Math.max(0, num(c.opacity, 1)),
      altitude: clamp(num(c.altitude, 0.0052), 0.001, 0.08), thickness: clamp(num(c.thickness, 0.0085), 0.0008, 0.06),
      color: vec3(c.color || typeCloud.color, 0.9), highColor: vec3(c.highColor || typeCloud.highColor, 0.9),
      drift: num(c.drift, spec.display?.tidallyLocked ? 0 : 0.0015), eddy: num(c.eddy, 1), shadow: num(c.shadow, 1),
      highDrift: num(c.highDrift, 1.55), churn: num(c.churn, 0.014), spin: num(c.spin, 1),
      optical: Math.max(1, num(c.optical, OPTICS[0])), highOptical: Math.max(0, num(c.highOptical, OPTICS[1])),
      billow: clamp(num(c.billow, OPTICS[2]), 0, 1.5), brightness: Math.max(0, num(c.brightness, OPTICS[3])),
      color2: vec3(c.color2 || (c.color || typeCloud.color).map((x) => x * 0.7), 0.6), darkColor: vec3(c.darkColor || (c.color || typeCloud.color).map((x) => x * 0.3), 0.2),
      glowColor: vec3(c.glowColor || [0.6, 0.35, 1], 0), glow: Math.max(0, num(c.glow, 1)),
      glowDay: clamp(num(c.glowDay, 0.15), 0, 1), glowPulse: clamp(num(c.glowPulse, 0), 0, 1),
    };
    const ocean = {
      enabled: !!spec.ocean?.enabled,
      liquid: liquidKey(spec.ocean?.liquid),
      optics: merged(LIQUIDS[liquidKey(spec.ocean?.liquid)], spec.ocean?.optics),
      waves: Math.max(0, num(spec.ocean?.waves, 1)), foam: Math.max(0, num(spec.ocean?.foam, 1)),
    };
    const n = spec.night || {};
    const night = {
      lights: Math.max(0, num(n.lights, 1)), glow: Math.max(0, num(n.glow, 1)), ambient: Math.max(0, num(n.ambient, 1)),
      pulse: Math.max(0, num(n.pulse, 0)), lightning: Math.max(0, num(n.lightning, 1)), lightningColor: vec3(n.lightningColor || [0.7, 0.77, 1], 1),
      scatter: Math.max(0, num(n.scatter, 0.35)),
    };
    const u = spec.aurora || {};
    const aurora = {
      intensity: atmosphere.enabled ? Math.max(0, num(u.intensity, 0)) : 0,
      color: vec3(u.color || hex('#5cff8a'), 0), color2: vec3(u.color2 || hex('#d8305c'), 0), color3: vec3(u.color3 || hex('#8a5cff'), 0),
      latitude: clamp(num(u.latitude, 72), 40, 88), tilt: clamp(num(u.tilt, 11), 0, 60), width: clamp(num(u.width, 1), 0.3, 3), speed: num(u.speed, 1),
    };
    const g = spec.rings || {};
    const st = RING_STYLES[g.style] || RING_STYLES.icy;
    const rings = {
      enabled: !!g.enabled && num(g.opacity, st.opacity) > 0, style: g.style || 'icy',
      inner: clamp(num(g.inner, 1.5), 1.08, 8), color: vec3(g.color || hex(st.color), 0.7), color2: vec3(g.color2 || hex(st.color2), 0.5),
      opacity: clamp(num(g.opacity, st.opacity), 0, 3), brightness: Math.max(0, num(g.brightness, 1.15)), dust: clamp(num(g.dust, st.dust), 0, 1), seed: num(g.seed, spec.noiseSeed || 1),
    };
    rings.outer = clamp(num(g.outer, rings.inner + 0.8), rings.inner + 0.05, 14);
    const moons = (spec.display?.moons === false ? [] : Array.isArray(spec.moons) ? spec.moons : []).slice(0, 4);
    const s = spec.shading || {};
    const shading = {
      relief: clamp(num(s.relief, 1), 0, 4), detail: clamp(num(s.detail, 1), 0, 3), closeup: CLOSE_TYPES.has(WS.gen.baseOf(spec)) && s.closeup !== false, terrainShadows: clamp(num(s.terrainShadows, 1), 0, 1),
      photometry: num(s.photometry, atmosphere.enabled ? 0 : 0.65),
    };
    return { atmosphere, clouds, ocean, night, aurora, rings, moons, shading };
  };

  Object.assign(R, { ATMOSPHERES, ATMOSPHERE_ART: { base: ART, presets: PRESET_ART, types: TYPE_ART }, LIQUIDS, MOON_TYPES, RING_STYLES, mergeParams: merged, liquidKey });

  WS.gen.familyDefaults('terrestrial', (spec, rng) => {
    R.applyDefaults(spec, rng);
    spec.camera.distance = 3.75;      // the whole globe and its limb in frame, with some air around it
    spec.sky.nebula *= 0.65;          // quiet sky: the planet is the hero (docs/COLOR-BIBLE.md)
  });
  WS.gen.finalizer((spec) => R.finalizeDefaults(spec));
})();
