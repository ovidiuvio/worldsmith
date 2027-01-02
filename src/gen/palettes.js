// Colourways: every solid world gets one of its type's palette variants, picked and then gently shifted by the seed, so
// two worlds of one class never look alike while each stays natural and recognisable. Large provinces (see
// features/provinces.js) add depth within a world. The choice is recorded in spec.colorway and can be overridden:
//   spec.colorway = { variant: 'name', strength: 0..2, provinces: 0..1,
//                     shifts: { vegetation: { h: degrees, c: chroma factor, l: lightness offset }, soil, sand, rock, ... } }
(function () {
  'use strict';
  const WS = window.WS;
  const C = WS.core.color;
  const registry = new Map();
  const HEX = /^#[0-9a-f]{6}$/i;

  /** register variants for one or more types: { name, chosen?, weight?, maxStarTemperature?, jitter?, provinces?: [hex, hex, hex], provinceStrength?,
   *  surface?: { palette: { key: hex } }, ocean?, atmosphere?, clouds? } (any spec fields; hex strings are colours).
   *  A `chosen` variant is listed for the type but the seed never picks it, so adding one leaves existing worlds as they were */
  WS.gen.paletteVariants = (typeIds, list) => {
    for (const id of [].concat(typeIds)) registry.set(id, (registry.get(id) || []).concat(list));
  };
  WS.gen.getPaletteVariants = (typeId) => registry.get(typeId) || [];

  // related palette keys move together: range = [hue degrees, chroma factor spread, lightness offset]
  const GROUPS = {
    vegetation: { range: [14, 0.22, 0.022], cap: 0.085, keys: 'rainforest forestTropical forest forestDry boreal grass grassDry savanna shrub steppe tundra moss wetland crop stubble' },
    soil: { range: [11, 0.25, 0.035], keys: 'soil soilDark laterite mud clay dust gravel' },
    sand: { range: [8, 0.22, 0.045], keys: 'sand sandRed sandPale beach' },
    rock: { range: [18, 0.4, 0.045], keys: 'rock rockDark rockLight rockRed limestone basalt scree strata1 strata2 strata3 strata4 volcanicRock ash lavaCrust regolith highland mare ejecta' },
    water: { range: [12, 0.2, 0.025], keys: 'seabedShallow seabedDeep reef carbonate sediment lakeBed riverBed riverDry' },
    ice: { range: [16, 0.35, 0.016], keys: 'snow snowDirty ice glacierIce seaIce iceBlue salt saltDirty iceShell lineae chaos n2Ice' },
    mineral: { range: [7, 0.15, 0.025], keys: 'sulfur tholin hydrocarbon' },
  };
  for (const g of Object.values(GROUPS)) g.keys = g.keys.split(' ');

  // foliage on living worlds stays natural: chroma above the knee is compressed (exotic classes keep theirs)
  const ALIEN = new Set(['crimson-forest', 'emerald-world', 'bioluminescent', 'fungal', 'hive-world', 'crystalline', 'nanite-world', 'machine-world', 'cybernetic',
    'relic-world', 'tomb-world', 'toxic', 'sulfuric']);

  // OKLab (perceptual) for linear sRGB
  function lab([r, g, b]) {
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const n = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * n,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * n,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * n];
  }
  const temper = (rgb, knee) => {
    const c = Math.hypot(...lab(rgb).slice(1));
    return c > knee ? shift(rgb, { h: 0, c: (knee + (c - knee) * 0.25) / c, l: 0 }) : rgb;
  };

  function shift(rgb, s, cap) {
    let [L, A, B] = lab(rgb);
    const c0 = Math.hypot(A, B);
    let c = c0 * s.c;
    if (cap) c = Math.min(c, Math.max(c0, cap)); // never push a natural colour into paint
    const h = Math.atan2(B, A) + (s.h * Math.PI) / 180;
    L = Math.min(1, Math.max(0, L + s.l * Math.min(1, L / 0.5))); // dark colours move less
    const at = (k) => {
      const a = c * k * Math.cos(h), q = c * k * Math.sin(h);
      const l3 = (L + 0.3963377774 * a + 0.2158037573 * q) ** 3;
      const m3 = (L - 0.1055613458 * a - 0.0638541728 * q) ** 3;
      const n3 = (L - 0.0894841775 * a - 1.291485548 * q) ** 3;
      return [4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * n3,
        -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * n3,
        -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * n3];
    };
    // A shifted colour may leave the screen gamut, and clipping a channel to zero turns a dull tone into neon paint:
    // give up chroma instead, keeping the weakest channel no weaker (relative to the strongest) than in the source.
    const spread = (v) => Math.min(...v) / Math.max(...v, 1e-6);
    const floor = Math.min(spread(rgb), 0.15);
    const harsh = (v) => Math.min(...v) < 0 || spread(v) < floor - 1e-4;
    let out = at(1);
    if (harsh(out)) {
      let lo = 0, hi = 1;
      for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2; if (harsh(at(mid))) hi = mid; else lo = mid; }
      out = at(lo);
    }
    return out.map((v) => Math.max(0, v));
  }

  const toColours = (v) => {
    if (typeof v === 'string') return HEX.test(v) ? C.hex(v) : v;
    if (Array.isArray(v)) return v.map(toColours);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toColours(x)]));
    return v;
  };

  /** exactly three usable colours, or null */
  const threeTones = (list) => {
    if (!Array.isArray(list) || list.length !== 3) return null;
    const out = list.map((c) => (typeof c === 'string' && HEX.test(c) ? C.hex(c)
      : Array.isArray(c) && c.length >= 3 && c.slice(0, 3).every((v) => Number.isFinite(v) && v >= 0) ? c.slice(0, 3) : null));
    return out.every(Boolean) ? out : null;
  };

  WS.gen.finalizer((spec, rng) => {
    if (spec.family !== 'terrestrial' || !spec.surface) return;
    const r = rng.fork('colourway');
    const want = spec.colorway || {};
    const kind = spec.derivedType || spec.typeId;
    const options = [{ name: 'classic' }].concat(registry.get(kind) || []);
    let variant = options.find((v) => v.name === want.variant);
    if (!variant) { // walk the list by seed from a per-type start, so neighbouring seeds never share a variant
      const walk = options.filter((v) => !v.chosen);
      const i = (spec.seed + (WS.core.rng.hashString(kind) >>> 0)) % walk.length;
      variant = walk[i];
      // a rare variant passes its turn to one that neither neighbouring seed uses
      if ((variant.weight ?? 1) < 1 && r.fork('rare').range(0, 1) > variant.weight) variant = walk[(i + 2) % walk.length];
      // a variant made for a particular sun passes its turn the same way under any other
      const suits = (v) => !(spec.star?.temperature > v.maxStarTemperature);
      if (!suits(variant)) variant = walk[(i + 2) % walk.length];
      if (!suits(variant)) variant = walk[0];
    }
    const { name, chosen, weight, jitter, provinces, provinceStrength, note, maxStarTemperature, ...changes } = variant;
    const colours = toColours(changes);
    // variants give sea colours as hues: keep each world's own brightness so no ocean turns neon
    for (const k of ['deep', 'sediment']) {
      const col = colours.ocean?.optics?.[k];
      if (!Array.isArray(col)) continue;
      const base = spec.ocean?.optics?.[k], y = Math.max(C.luma(col), 1e-4);
      const target = base ? Math.min(Math.max(y, 0.6 * C.luma(base)), 1.6 * C.luma(base)) : Math.min(y, k === 'deep' ? 0.07 : 0.2);
      colours.ocean.optics[k] = C.scale(col, target / y);
    }
    WS.gen.deepMerge(spec, colours);

    const strength = want.strength ?? jitter ?? 1;
    const P = (spec.surface.palette = Object.assign(WS.gen.terrain.defaultPalette(), spec.surface.palette || {}));
    const shifts = {};
    for (const [group, g] of Object.entries(GROUPS)) {
      const [dh, dc, dl] = g.range;
      const s = Object.assign({ h: r.range(-dh, dh) * strength, c: 1 + r.range(-dc, dc) * strength, l: r.range(-dl, dl) * strength },
        want.shifts && want.shifts[group]);
      shifts[group] = s;
      for (const k of g.keys) if (Array.isArray(P[k])) P[k] = shift(P[k], s, g.cap);
    }
    if (!ALIEN.has(kind)) for (const k of GROUPS.vegetation.keys) if (Array.isArray(P[k])) P[k] = temper(P[k], 0.075);
    const optics = spec.ocean && spec.ocean.optics;
    if (optics) for (const k of ['deep', 'sediment', 'plankton']) if (Array.isArray(optics[k])) optics[k] = shift(optics[k], shifts.water);
    const air = spec.atmosphere;
    if (air) {
      const t = air.tint || [1, 1, 1];
      air.tint = t.map((v) => v * (1 + r.range(-0.045, 0.045) * strength));
      air.haziness = (air.haziness ?? 1) * (1 + r.range(-0.14, 0.14) * strength);
    }

    // depth: soft provinces of other soils and rocks; gentler where a type already paints its own features
    const feats = spec.terrain && (spec.terrain.features = spec.terrain.features || []);
    const own = feats ? feats.length : 0;
    const amount = want.provinces ?? provinceStrength ?? (own ? 0.22 : 0.45);
    if (feats && amount > 0 && !feats.some((f) => (f.name || f) === 'provinces')) {
      // without hand-picked tones, tint toward the world's own materials: airless greys, ices, bare ground or soils
      const s = spec.surface, cold = spec.climate && spec.climate.equatorTemp < -60;
      const own3 = (s.regolith || 0) > 0.3 ? [P.mare, P.highland, P.basalt]
        : cold || spec.terrain.iceShell?.enabled ? [P.iceBlue, P.snowDirty, P.chaos]
          : (s.vegetation ?? 1) < 0.2 ? [P.sandRed, P.limestone, P.basalt] : [P.laterite, P.savanna, P.rockDark];
      // looks and derived types name their own three tones (linear RGB; a link or a file may carry '#rrggbb')
      const tones = threeTones(want.tones) || (provinces ? provinces.map((h) => C.hex(h)) : own3);
      feats.unshift({ name: 'provinces', strength: amount, a: tones[0], b: tones[1], c: tones[2] });
    }
    spec.colorway = { variant: name, variants: options.map((o) => o.name), strength, shifts, provinces: amount };
  });
})();
