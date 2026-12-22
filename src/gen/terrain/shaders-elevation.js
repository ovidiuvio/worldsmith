// Elevation stage.
//   1. buildLayout(spec): deterministic CPU "geology": plates and boundary distance fields, continental crust,
//      volcano chains and arcs, crater / lineament / rift / basin / atoll lists  (uploaded as textures).
//   2. GLSL: the elevation bake shader (cube faces, 6 render targets).  Stage 0 produces the coarse elevation that
//      feeds hydrology; stage 1 the final elevation with erosion detail, rivers, lakes, ice, dunes and features.
(function () {
  'use strict';
  const WS = window.WS;
  WS.gen.terrain = WS.gen.terrain || {};
  const T = WS.gen.terrain;
  const { v3 } = WS.core.math;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const TAU = Math.PI * 2;

  // ------------------------------------------------------------------------------------------ CPU noise / heap
  function ihash(x, y, z, s) {
    let h = Math.imul(x | 0, 0x8da6b343) ^ Math.imul(y | 0, 0xd8163841) ^ Math.imul(z | 0, 0xcb1ab31f) ^ (s | 0);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    return (h ^ (h >>> 15)) >>> 0;
  }
  // improved Perlin noise with a fixed permutation; the seed shifts the lattice
  const PERM = new Uint8Array(512);
  (function () {
    for (let i = 0; i < 256; i++) PERM[i] = i;
    for (let i = 255; i > 0; i--) { const j = ihash(i, 17, 3, 0x51ed) % (i + 1); const t = PERM[i]; PERM[i] = PERM[j]; PERM[j] = t; }
    for (let i = 0; i < 256; i++) PERM[256 + i] = PERM[i];
  })();
  function grad3(h, x, y, z) {
    const k = h & 15;
    const u = k < 8 ? x : y, v = k < 4 ? y : k === 12 || k === 14 ? x : z;
    return ((k & 1) === 0 ? u : -u) + ((k & 2) === 0 ? v : -v);
  }
  function noise3(x, y, z, seed) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const xf = x - xi, yf = y - yi, zf = z - zi;
    const s = Math.imul(seed | 0, 0x2c1b3c6d);
    const X = (xi + (s >>> 24)) & 255, Y = (yi + (s >>> 16)) & 255, Z = (zi + (s >>> 8)) & 255;
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10), v = yf * yf * yf * (yf * (yf * 6 - 15) + 10), w = zf * zf * zf * (zf * (zf * 6 - 15) + 10);
    const A = PERM[X] + Y, AA = PERM[A] + Z, AB = PERM[A + 1] + Z, B = PERM[X + 1] + Y, BA = PERM[B] + Z, BB = PERM[B + 1] + Z;
    const x1 = xf - 1, y1 = yf - 1, z1 = zf - 1;
    const a = grad3(PERM[AA], xf, yf, zf), b = grad3(PERM[BA], x1, yf, zf), c = grad3(PERM[AB], xf, y1, zf), d = grad3(PERM[BB], x1, y1, zf);
    const e = grad3(PERM[AA + 1], xf, yf, z1), f = grad3(PERM[BA + 1], x1, yf, z1), g = grad3(PERM[AB + 1], xf, y1, z1), h = grad3(PERM[BB + 1], x1, y1, z1);
    const k0 = a + u * (b - a), k1 = c + u * (d - c), k2 = e + u * (f - e), k3 = g + u * (h - g);
    const m0 = k0 + v * (k1 - k0), m1 = k2 + v * (k3 - k2);
    return m0 + w * (m1 - m0);
  }
  function fbm3(d, freq, oct, seed, gain = 0.5) {
    let s = 0, a = 0.5, f = freq;
    for (let o = 0; o < oct; o++) { s += a * noise3(d[0] * f + o * 7.3, d[1] * f - o * 3.1, d[2] * f + o * 5.7, seed + o * 31); a *= gain; f *= 2.03; }
    return s;
  }
  class Heap {
    constructor() { this.k = []; this.v = []; }
    get size() { return this.k.length; }
    push(key, val) {
      const k = this.k, v = this.v; let i = k.length; k.push(key); v.push(val);
      while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
      k[i] = key; v[i] = val;
    }
    pop() {
      const k = this.k, v = this.v, top = v[0]; this.key = k[0];
      const lk = k.pop(), lv = v.pop();
      if (k.length) {
        let i = 0; const n = k.length;
        for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && k[c + 1] < k[c]) c++; if (k[c] >= lk) break; k[i] = k[c]; v[i] = v[c]; i = c; }
        k[i] = lk; v[i] = lv;
      }
      return top;
    }
  }
  const angle = (a, b) => 2 * Math.asin(Math.min(1, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 0.5));

  let gridCache = null;
  function cubeGridCPU(N) {
    if (gridCache && gridCache.N === N) return gridCache;
    gridCache = T.hydrologyCore().grid(N);
    return gridCache;
  }
  const dirAt = (g, c) => [g.dirs[c * 3], g.dirs[c * 3 + 1], g.dirs[c * 3 + 2]];
  function cellIndex(d, N) {
    const q = WS.core.math.dirToCube(d);
    return q.face * N * N + clamp(Math.floor(q.t * N), 0, N - 1) * N + clamp(Math.floor(q.s * N), 0, N - 1);
  }
  function blurField(g, f, it) {
    let a = f, b = new Float32Array(g.n);
    for (let k = 0; k < it; k++) {
      for (let c = 0; c < g.n; c++) { let s = a[c] * 2; for (let j = 0; j < 4; j++) s += a[g.nb[c * 8 + j]]; b[c] = s / 6; }
      const t = a; a = b; b = t;
    }
    if (a !== f) f.set(a);
    return f;
  }
  /** multi-source distance field with exact great-circle distance to the propagated source point */
  function distanceField(g, sources) {
    const n = g.n, dist = new Float32Array(n).fill(10), src = new Int32Array(n).fill(-1), heap = new Heap();
    const px = new Float64Array(sources.length * 3), D = g.dirs, nb = g.nb;
    const ang = (c, i) => {
      const x = D[c * 3] - px[i * 3], y = D[c * 3 + 1] - px[i * 3 + 1], z = D[c * 3 + 2] - px[i * 3 + 2];
      const h = Math.sqrt(x * x + y * y + z * z) * 0.5;
      return h < 0.3 ? 2 * h * (1 + h * h / 6) : 2 * Math.asin(h > 1 ? 1 : h);
    };
    for (let i = 0; i < sources.length; i++) {
      const s = sources[i];
      px[i * 3] = s.point[0]; px[i * 3 + 1] = s.point[1]; px[i * 3 + 2] = s.point[2];
      const d = ang(s.cell, i);
      if (d < dist[s.cell]) { dist[s.cell] = d; src[s.cell] = i; heap.push(d, s.cell); }
    }
    while (heap.size) {
      const c = heap.pop();
      if (heap.key > dist[c] + 1e-6) continue;
      const si = src[c];
      for (let k = 0; k < 8; k++) {
        const m = nb[c * 8 + k];
        if (src[m] === si) continue;
        const d = ang(m, si);
        if (d < dist[m] - 1e-6) { dist[m] = d; src[m] = si; heap.push(d, m); }
      }
    }
    return { dist, src };
  }
  function randomDirs(rng, n, minSep) {
    const out = [];
    const total = Number.isFinite(n) ? Math.max(0, Math.min(4096, Math.floor(n))) : 0;
    for (let i = 0; i < total; i++) {
      let best = null, bestD = -1;
      for (let k = 0; k < 12; k++) {
        const d = rng.unitVector();
        let m = 10;
        for (const o of out) m = Math.min(m, angle(d, o));
        if (m > bestD) { bestD = m; best = d; }
        if (m > minSep) break;
      }
      out.push(best);
    }
    return out;
  }
  const rotateAbout = (p, axis, a) => v3.normalize(v3.rotate(p, axis, a));
  function randomTangent(rng, p) {
    const t = v3.perp(p);
    return v3.normalize(v3.rotate(t, p, rng.range(0, TAU)));
  }

  // ------------------------------------------------------------------------------------------------- tectonics
  const TEC_N = 96;

  function buildCrust(spec, g, rng) {
    const cp = spec.terrain.continents, oc = spec.ocean;
    const n = g.n, seed = (spec.noiseSeed ^ 0x1c7a) | 0;
    const landTarget = clamp(cp.fraction ?? (oc.enabled ? (1 - oc.coverage) * 0.95 : 0.45), 0.0005, 0.9995);
    const cratons = [];
    const major = intOr(cp.count, 6, 1, 20);
    const centres = randomDirs(rng, major, 1.9 / Math.sqrt(major));
    for (let i = 0; i < major; i++) {
      const big = i < Math.ceil(major * 0.35);
      cratons.push({ c: centres[i], r: (big ? rng.range(0.55, 0.85) : rng.range(0.28, 0.55)) * cp.size, e: Math.exp(rng.range(-0.5, 0.5)), axis: randomTangent(rng, centres[i]), w: 1 });
    }
    const micro = Math.round(major * 2.2 * (0.4 + cp.fragmentation));
    for (let i = 0; i < micro; i++) {
      const c = rng.unitVector();
      cratons.push({ c, r: rng.range(0.05, 0.17) * cp.size, e: Math.exp(rng.range(-0.8, 0.8)), axis: randomTangent(rng, c), w: 0.8 });
    }
    const phi = new Float32Array(n);
    const frag = cp.fragmentation;
    for (let i = 0; i < n; i++) {
      const d = dirAt(g, i);
      const w = [fbm3(d, 1.35, 4, seed + 1), fbm3(d, 1.35, 4, seed + 2), fbm3(d, 1.35, 4, seed + 3)];
      const w2 = [fbm3(d, 3.7, 3, seed + 4), fbm3(d, 3.7, 3, seed + 5), fbm3(d, 3.7, 3, seed + 6)];
      const q = v3.normalize([d[0] + w[0] * 0.55 + w2[0] * 0.18, d[1] + w[1] * 0.55 + w2[1] * 0.18, d[2] + w[2] * 0.55 + w2[2] * 0.18]);
      let best = -1.0;
      for (const k of cratons) {
        const cosd = v3.dot(q, k.c);
        if (cosd < Math.cos(Math.min(3.1, k.r * 2.6))) continue;
        const dist = angle(q, k.c);
        const t = v3.sub(q, v3.scale(k.c, cosd));
        const tl = v3.len(t) || 1e-6;
        const ca = v3.dot(t, k.axis) / tl, sa = Math.sqrt(Math.max(0, 1 - ca * ca));
        const dm = dist * Math.sqrt((ca / k.e) ** 2 + (sa * k.e) ** 2);
        const val = k.w * (1 - dm / k.r);
        // smooth union
        const h = clamp(0.5 + 0.5 * (val - best) / 0.3, 0, 1);
        best = best + (val - best) * h + 0.3 * h * (1 - h);
      }
      phi[i] = best + frag * 1.25 * fbm3(d, 2.6, 5, seed + 11, 0.55) + frag * 0.45 * fbm3(d, 8.0, 4, seed + 12, 0.55);
    }
    const core = T.hydrologyCore();
    const th = core.quantile(g, phi, 1 - landTarget);
    // signed distance to the crust boundary (sub-cell accurate seeds)
    const sources = [];
    for (let c = 0; c < n; c++) {
      const a = phi[c] - th;
      for (let k = 0; k < 4; k++) {
        const m = g.nb[c * 8 + k], b = phi[m] - th;
        if ((a > 0) === (b > 0)) continue;
        const t = Math.abs(a) / (Math.abs(a) + Math.abs(b) + 1e-9);
        const p = dirAt(g, c), q = dirAt(g, m);
        sources.push({ cell: c, point: v3.normalize(v3.lerp(p, q, t)) });
      }
    }
    const sd = new Float32Array(n);
    if (!sources.length) sd.fill(landTarget > 0.5 ? 1 : -1);
    else {
      const df = distanceField(g, sources);
      for (let c = 0; c < n; c++) sd[c] = (phi[c] > th ? 1 : -1) * Math.min(1.5, df.dist[c]);
    }
    blurField(g, sd, 1);
    return { sd, landTarget };
  }

  // --------------------------------------------------------------------------------------------- tectonic parameters
  // Art direction of the plates (spec.terrain.tectonics, docs/CONTROLS.md).  Every default is neutral: a spec that
  // sets none of them bakes exactly the same world as before they existed.
  T.TECTONIC_DEFAULTS = Object.freeze({
    seed: null,            // plate seed (layout, motion, boundaries); null follows the world seed
    motionSeed: null,      // separate seed for the motions only
    plates: 15,            // number of plates (2..48)
    sizeVariation: 1,      // 0 equal plates .. 2.5 super-plates beside microplates
    majorShare: 0.45,      // share of the plates that grow fast (the major plates)
    jaggedness: 1,         // 0 smooth borders .. 2.5 ragged ones (grid-level crinkle)
    warp: 1,               // large-scale meander of the borders (times terrain.warp); continents stay put
    speed: 1,              // plate speed: faster plates raise higher belts and wider rifts
    drift: 'random',       // random | assembly | breakup | zonal | poleward | swirl
    driftCoherence: 0.75,  // how strictly the plates follow the drift pattern
    driftLat: 10, driftLon: 0, // centre of the assembly / breakup pattern, degrees
    motions: {},           // per plate: { "<id>": { heading: degrees from north through east, speed: 0..2 } }
    convergence: 0,        // -1 pulls plates apart (rifts, ridges) .. +1 pushes them together (mountains, trenches)
    transformShare: 1,     // 0 almost no sliding borders .. 2.5 mostly transform faults
    collisionBias: 0,      // -1 subduction (trenches, arcs) .. +1 continental collision (plateaus, high ranges)
    mountainWidth: 1, trenchWidth: 1, riftWidth: 1, ridgeWidth: 1,
  });
  const numberOr = (v, d, lo, hi) => (Number.isFinite(v) ? clamp(v, lo, hi) : d);
  /** a whole-number count from a spec, with the fallback when the value is missing or not a finite number */
  const intOr = (v, d, lo, hi) => (Number.isFinite(v) ? clamp(Math.round(v), lo, hi) : d);
  /** spec.terrain.tectonics with every plate parameter present and in range */
  T.tectonicParams = function (spec) {
    const raw = Object.assign({}, T.TECTONIC_DEFAULTS, spec.terrain.tectonics);
    const D = T.TECTONIC_DEFAULTS;
    const limit = (k, lo, hi) => { raw[k] = numberOr(raw[k], D[k], lo, hi); };
    raw.plates = intOr(raw.plates, D.plates, 2, 48);
    limit('sizeVariation', 0, 2.5); limit('majorShare', 0, 1); limit('jaggedness', 0, 2.5); limit('warp', 0, 3);
    limit('speed', 0, 3); limit('driftCoherence', 0, 1); limit('driftLat', -90, 90); limit('driftLon', -180, 180);
    limit('convergence', -1, 1); limit('transformShare', 0, 2.5); limit('collisionBias', -1, 1);
    for (const k of ['mountainWidth', 'trenchWidth', 'riftWidth', 'ridgeWidth']) limit(k, 0.3, 3);
    raw.motions = raw.motions || {};
    return raw;
  };
  /** the integer every plate stream is derived from */
  const plateSeed = (spec) => (Number.isFinite(spec.terrain.tectonics.seed) ? spec.terrain.tectonics.seed : spec.noiseSeed) >>> 0;

  /** angular velocities: random per plate, optionally steered into a global drift pattern or set plate by plate */
  function plateMotions(tp, seeds, centroids, rng) {
    const target = (() => { const a = tp.driftLat * (TAU / 360), o = tp.driftLon * (TAU / 360); return [Math.cos(a) * Math.cos(o), Math.sin(a), -Math.cos(a) * Math.sin(o)]; })();
    const omega = seeds.map(() => v3.scale(rng.unitVector(), rng.range(0.35, 1.0)));
    return omega.map((w, i) => {
      const c = centroids[i];
      let out = w;
      if (tp.drift !== 'random') {
        let axis = null;
        const sign = v3.dot(w, c) >= 0 ? 1 : -1;
        if (tp.drift === 'assembly') axis = v3.cross(c, target);          // carries the plate toward the centre
        else if (tp.drift === 'breakup') axis = v3.cross(target, c);
        else if (tp.drift === 'zonal') axis = [0, sign, 0];                // east and west bound neighbours
        else if (tp.drift === 'poleward') axis = v3.cross(c, [0, c[1] >= 0 ? 1 : -1, 0]);
        else if (tp.drift === 'swirl') axis = v3.scale(c, sign);           // every plate turns about its own middle
        if (axis && v3.len(axis) > 1e-4) {
          const speed = v3.len(w);
          const mix = v3.lerp(v3.scale(w, 1 / speed), v3.normalize(axis), tp.driftCoherence);
          if (v3.len(mix) > 1e-4) out = v3.scale(v3.normalize(mix), speed);
        }
      }
      const own = tp.motions[i];
      if (own && Number.isFinite(own.heading)) {
        let north = v3.sub([0, 1, 0], v3.scale(c, c[1]));
        north = v3.len(north) > 1e-4 ? v3.normalize(north) : [1, 0, 0];
        const east = v3.cross(north, c), h = own.heading * (TAU / 360);
        const v = v3.add(v3.scale(north, Math.cos(h)), v3.scale(east, Math.sin(h)));
        out = v3.scale(v3.normalize(v3.cross(c, v)), numberOr(own.speed, 0.7, 0, 2));
      } else if (own && Number.isFinite(own.speed) && v3.len(out) > 1e-6) out = v3.scale(v3.normalize(out), numberOr(own.speed, 0.7, 0, 2));
      return tp.speed === 1 ? out : v3.scale(out, tp.speed);
    });
  }

  function buildPlates(spec, g, rng) {
    const tp = T.tectonicParams(spec);
    const P = intOr(tp.plates, 15, 2, 48);
    const n = g.n, seed = (plateSeed(spec) ^ 0x9a7e) | 0;
    const seeds = randomDirs(rng, P, 2.2 / Math.sqrt(P));
    const major = Math.ceil(P * tp.majorShare);
    const rate = seeds.map((_, i) => Math.pow(i < major ? rng.range(1.0, 1.7) : rng.range(0.35, 0.8), tp.sizeVariation));
    const jag = tp.jaggedness;
    const resist = new Float32Array(n);
    for (let i = 0; i < n; i++) { const d = dirAt(g, i); resist[i] = Math.exp(jag * (1.8 * fbm3(d, 2.7, 4, seed) + 0.7 * fbm3(d, 9.0, 3, seed + 1))); }
    const plate = new Int16Array(n).fill(-1), heap = new Heap();
    seeds.forEach((s, i) => heap.push(0, cellIndex(s, g.N) * 64 + i));
    while (heap.size) {
      const it = heap.pop(), cost = heap.key, c = (it / 64) | 0, pl = it & 63;
      if (plate[c] >= 0) continue;
      plate[c] = pl;
      for (let k = 0; k < 8; k++) {
        const m = g.nb[c * 8 + k];
        if (plate[m] >= 0) continue;
        let jitter = 0.35 + 1.3 * (ihash(m, pl, 7, seed) / 4294967296);
        if (jag !== 1) jitter = Math.max(0.08, 1 + (jitter - 1) * jag);
        heap.push(cost + (g.dist[c * 8 + k] * resist[m] * jitter) / rate[pl], m * 64 + pl);
      }
    }
    const sums = seeds.map(() => [0, 0, 0]);
    for (let c = 0; c < n; c++) { const s = sums[plate[c]], d = dirAt(g, c); s[0] += d[0]; s[1] += d[1]; s[2] += d[2]; }
    const centroids = sums.map((s, i) => (v3.len(s) > 1e-3 ? v3.normalize(s) : seeds[i]));
    // a motion seed replaces the motion stream and leaves the plate outlines alone
    const motion = Number.isFinite(tp.motionSeed) ? WS.core.rng.create(tp.motionSeed >>> 0).fork('motion') : rng;
    const omega = plateMotions(tp, seeds, centroids, motion);
    return { plate, omega, seeds, centroids, count: P };
  }

  /** boundary analysis -> distance fields per boundary class */
  function buildBoundaries(spec, g, plates, sd, rng) {
    const n = g.n, { plate, omega } = plates;
    const cells = [];
    const closing = new Float32Array(n), shear = new Float32Array(n), isB = new Uint8Array(n), other = new Int16Array(n);
    const point = new Array(n), normal = new Array(n);
    for (let c = 0; c < n; c++) {
      const a = plate[c], p = dirAt(g, c);
      let sum = [0, 0, 0], cnt = 0, b = -1;
      for (let k = 0; k < 8; k++) {
        const m = g.nb[c * 8 + k];
        if (plate[m] === a) continue;
        if (b < 0) b = plate[m];
        if (plate[m] !== b) continue;
        sum = v3.add(sum, dirAt(g, m)); cnt++;
      }
      if (!cnt) continue;
      const q = v3.normalize(v3.scale(sum, 1 / cnt));
      let t = v3.sub(q, v3.scale(p, v3.dot(q, p)));
      t = v3.normalize(t);
      const rel = v3.sub(v3.cross(omega[a], p), v3.cross(omega[b], p));
      closing[c] = v3.dot(rel, t);
      shear[c] = v3.len(v3.sub(rel, v3.scale(t, closing[c])));
      isB[c] = 1; other[c] = b;
      point[c] = v3.normalize(v3.add(p, q));
      normal[c] = t;
      cells.push(c);
    }
    // smooth the motion along boundaries so classes are coherent segments
    for (let it = 0; it < 6; it++) {
      const next = Float32Array.from(closing), ns = Float32Array.from(shear);
      for (const c of cells) {
        let s = closing[c] * 2, sh = shear[c] * 2, w = 2;
        for (let k = 0; k < 8; k++) {
          const m = g.nb[c * 8 + k];
          if (!isB[m]) continue;
          if (plate[m] === plate[c] && other[m] === other[c]) { s += closing[m]; sh += shear[m]; w++; }
          else if (plate[m] === other[c] && other[m] === plate[c]) { s += closing[m]; sh += shear[m]; w++; }
        }
        next[c] = s / w; ns[c] = sh / w;
      }
      closing.set(next); shear.set(ns);
    }
    const conv = [], div = [], trans = [];
    const seed = (plateSeed(spec) ^ 0x33b1) | 0;
    const tp = T.tectonicParams(spec);
    const push = tp.convergence * 0.5, ts = tp.transformShare;
    const landEdge = -0.015 - 0.12 * tp.collisionBias; // crust deeper than this still counts as continent
    for (const c of cells) {
      const a = plate[c], b = other[c], cl = closing[c] + push, sh = shear[c];
      const mag = Math.hypot(cl, sh) + 1e-6;
      if (cl > 0.3 * ts * mag && cl > 0.12) {
        // sample crust type a little away from the boundary on both sides
        const p = dirAt(g, c);
        const pa = v3.normalize(v3.sub(p, v3.scale(normal[c], 0.045))), pb = v3.normalize(v3.add(p, v3.scale(normal[c], 0.045)));
        const landA = sd[cellIndex(pa, g.N)] > landEdge, landB = sd[cellIndex(pb, g.N)] > landEdge;
        const lo = Math.min(a, b), hi = Math.max(a, b);
        let over, collision = 0;
        if (landA && !landB) over = a;
        else if (!landA && landB) over = b;
        else { over = ihash(lo, hi, 3, seed) & 1 ? lo : hi; if (landA && landB) collision = 1; }
        conv.push({ cell: c, point: point[c], over, rate: clamp(cl / 1.1, 0.15, 1), collision, normal: over === a ? v3.scale(normal[c], -1) : normal[c], under: over === a ? b : a });
      } else if (cl < -0.3 * ts * mag && cl < -0.12) {
        div.push({ cell: c, point: point[c], rate: clamp(-cl / 1.1, 0.15, 1) });
      } else if (sh > 0.15 / Math.max(ts, 0.05)) {
        trans.push({ cell: c, point: point[c], rate: clamp(sh / 1.1, 0.1, 1) });
      }
    }
    // distance fields
    const out = {
      convD: new Float32Array(n).fill(10), side: new Float32Array(n), convRate: new Float32Array(n), collision: new Float32Array(n),
      divD: new Float32Array(n).fill(10), divRate: new Float32Array(n), transD: new Float32Array(n).fill(10),
    };
    if (conv.length) {
      const f = distanceField(g, conv);
      for (let c = 0; c < n; c++) {
        const s = conv[f.src[c]];
        out.convD[c] = f.dist[c];
        let side;
        if (plate[c] === s.over) side = 1;
        else if (plate[c] === s.under) side = -1;
        else side = v3.dot(v3.sub(dirAt(g, c), s.point), s.normal) > 0 ? 1 : -1;
        out.side[c] = side; out.convRate[c] = s.rate; out.collision[c] = s.collision;
      }
      blurField(g, out.side, 4); blurField(g, out.convRate, 6); blurField(g, out.collision, 5); blurField(g, out.convD, 1);
    }
    if (div.length) {
      const f = distanceField(g, div);
      for (let c = 0; c < n; c++) { out.divD[c] = f.dist[c]; out.divRate[c] = div[f.src[c]].rate; }
      blurField(g, out.divRate, 6); blurField(g, out.divD, 1);
    }
    if (trans.length) {
      const f = distanceField(g, trans);
      out.transD.set(f.dist); blurField(g, out.transD, 1);
    }
    out.sources = { conv, div, trans };
    return out;
  }

  /** old, eroded mountain belts: warped random arcs inside the continents */
  function buildOrogens(spec, g, sd, rng) {
    const amount = spec.terrain.tectonics.oldOrogens;
    const dist = new Float32Array(g.n).fill(10);
    if (amount <= 0) return dist;
    const sources = [];
    const count = intOr(9 * Math.min(2, amount), 0, 0, 64);
    let tries = 0, made = 0;
    while (made < count && tries++ < 400) {
      let p = rng.unitVector();
      if (sd[cellIndex(p, g.N)] < 0.06) continue;
      let t = randomTangent(rng, p);
      const len = rng.range(0.25, 0.9), step = 0.012, curve = rng.range(-1.6, 1.6);
      for (let s = 0; s < len; s += step) {
        const c = cellIndex(p, g.N);
        if (sd[c] < -0.02) break;
        sources.push({ cell: c, point: p });
        const axis = v3.normalize(v3.cross(p, t));
        p = rotateAbout(p, axis, step);
        t = v3.normalize(v3.sub(t, v3.scale(p, v3.dot(t, p))));
        t = v3.normalize(v3.rotate(t, p, (curve + 4 * fbm3(p, 6, 2, spec.noiseSeed | 0)) * step));
      }
      made++;
    }
    if (sources.length) dist.set(distanceField(g, sources).dist);
    blurField(g, dist, 1);
    return dist;
  }

  // --------------------------------------------------------------------------------------------- feature lists
  function volcanoList(spec, g, tec, rng, atolls) {
    const vp = spec.terrain.volcanoes, out = [];
    const ocean = spec.ocean.enabled;
    const warm = spec.climate.equatorTemp > 20;
    const sdAt = (p) => (tec.sd ? tec.sd[cellIndex(p, g.N)] : 1);
    const push = (dir, radius, height, caldera, age, type) => out.push([dir[0], dir[1], dir[2], radius, height, caldera, age, type]);
    // hotspot chains (age progression along plate motion)
    const hs = intOr(vp.hotspots, 5, 0, 20);
    for (let h = 0; h < hs; h++) {
      let p = rng.unitVector();
      const oceanic = sdAt(p) < -0.05;
      const w = tec.plates ? tec.plates.omega[tec.plates.plate[cellIndex(p, g.N)]] : rng.unitVector();
      const axis = v3.normalize(w);
      const len = Math.round(rng.range(4, 13) * vp.chains);
      const spacing = rng.range(0.022, 0.05), sign = rng.chance(0.5) ? 1 : -1;
      let along = 0;
      for (let k = 0; k <= len && out.length < 150; k++) {
        const t = len ? k / len : 0;
        if (k) along += spacing * rng.range(0.45, 1.75);        // irregular eruption history
        const q = v3.normalize(v3.add(rotateAbout(p, axis, sign * along), v3.scale(rng.unitVector(), 0.016 * rng.next())));
        const radius = rng.range(0.018, 0.043) * vp.size * (1 - 0.5 * t) * (rng.chance(0.18) ? 1.45 : 1);
        if (k > 1 && rng.chance(0.15)) continue;
        const qOcean = sdAt(q) < -0.03;
        if (ocean && qOcean) {
          if (warm && t > 0.45 && Math.abs(q[1]) < 0.45 && spec.terrain.atolls.density > 0) atolls.push([q[0], q[1], q[2], radius * rng.range(0.35, 0.6)]);
          else push(q, radius * 1.7, (0.16 - 0.2 * t + rng.range(-0.04, 0.05)) * vp.height, k === 0 ? 0.09 : 0.05, t, 0);
        } else if (!oceanic || k === 0) {
          push(q, radius * 1.3, rng.range(0.08, 0.2) * vp.height * (1 - 0.7 * t), 0.14, t, k === 0 ? 2 : 1);
        }
      }
    }
    // volcanic arcs on the overriding side of subduction zones
    if (tec.bounds && vp.arcs > 0) {
      const b = tec.bounds, cand = [];
      const mw = T.tectonicParams(spec).mountainWidth;
      for (let c = 0; c < g.n; c++) if (b.side[c] > 0.4 && b.convD[c] > 0.022 * mw && b.convD[c] < 0.05 * mw && b.convRate[c] > 0.3 && b.collision[c] < 0.3) cand.push(c);
      for (let i = cand.length - 1; i > 0; i--) { const j = rng.int(0, i); const t = cand[i]; cand[i] = cand[j]; cand[j] = t; }
      const placed = [];
      const maxArc = intOr(70 * vp.arcs, 0, 0, 300);
      for (const c of cand) {
        if (placed.length >= maxArc || out.length >= 200) break;
        const p = v3.normalize(v3.add(dirAt(g, c), v3.scale(rng.unitVector(), 0.006)));
        if (placed.some((q) => angle(p, q) < 0.03)) continue;
        placed.push(p);
        const isle = sdAt(p) < -0.02;
        push(p, rng.range(0.009, 0.019) * vp.size * (isle ? 1.8 : 1), isle ? rng.range(0.02, 0.2) * vp.height : rng.range(0.1, 0.32) * vp.height, 0.07, rng.next(), isle ? 0 : 1);
      }
    }
    // scattered volcanoes and cinder fields (stagnant-lid / lava worlds)
    const count = intOr(vp.count, 0, 0, 236);
    for (let i = 0; i < count && out.length < 236; i++) {
      const p = rng.unitVector();
      const big = rng.chance(0.25);
      push(p, (big ? rng.range(0.035, 0.07) : rng.range(0.01, 0.028)) * vp.size, rng.range(0.08, big ? 0.35 : 0.2) * vp.height, rng.range(0.1, 0.25), rng.next(), big ? 2 : (rng.chance(0.6) ? 1 : 4));
    }
    // giant shields (Olympus-like)
    const shields = intOr(vp.shields, 0, 0, 6);
    if (shields > 0) {
      const dirs = randomDirs(rng, shields, 0.8);
      for (let i = 0; i < shields && out.length < 240; i++) push(dirs[i], rng.range(0.09, 0.2) * vp.size, rng.range(0.55, 1.0) * vp.height, rng.range(0.08, 0.14), rng.next() * 0.5, 2);
    }
    return out;
  }

  function craterList(spec, rng) {
    const cp = spec.terrain.craters, out = [];
    if (!(cp.density > 0 || cp.basins > 0)) return out;
    const hemi = rng.unitVector();
    const push = (dir, radius, age, flags, seed) => out.push([dir[0], dir[1], dir[2], radius, age, flags, seed, 0]);
    const basins = intOr(cp.basins, 0, 0, 12);
    const bdirs = randomDirs(rng, basins, 0.9);
    for (let i = 0; i < basins; i++) {
      let d = bdirs[i];
      const mare = rng.next() < cp.mare;
      if (mare) d = v3.normalize(v3.add(d, v3.scale(hemi, 1.1)));
      const r = i === 0 ? rng.range(0.32, 0.48) : rng.range(0.1, 0.3) * (i < 3 ? 1.25 : 1);
      push(d, r, rng.range(0.55, 1.0), 1 + (mare ? 2 : 0), rng.next());
    }
    const large = intOr(cp.density * 110, 0, 0, 400);
    const rmin = cp.maxRadius, rmax = 0.17;
    for (let i = 0; i < large; i++) {
      const u = rng.next();
      const r = Math.pow(u * Math.pow(rmax, -2) + (1 - u) * Math.pow(rmin, -2), -0.5);
      push(rng.unitVector(), r, Math.pow(rng.next(), 0.55), 0, rng.next());
    }
    const rayed = intOr(cp.rays * 14 * Math.min(1, cp.density + 0.3), 0, 0, 100);
    for (let i = 0; i < rayed; i++) {
      const young = rng.range(0, 0.08);
      push(rng.unitVector(), i < 2 ? rng.range(0.03, 0.05) : rng.range(0.008, 0.028), young, 4, rng.next());
    }
    out.sort((a, b) => b[4] - a[4]); // oldest first
    return out.slice(0, 400);
  }

  function lineaList(spec, rng) {
    const ip = spec.terrain.iceShell, out = [];
    if (!ip.enabled) return out;
    const count = intOr(ip.lineae, 150, 0, 350);
    // item: bounding cap (centre, cos radius), a + half width, b + strength, type + end tapers + random
    const push = (a, b, w, strength, type, ta, tb) => {
      const m = v3.normalize(v3.add(a, b));
      const cap = Math.cos(Math.min(3.1, angle(a, b) * 0.5 + w * 6));
      out.push([m[0], m[1], m[2], cap, a[0], a[1], a[2], w, b[0], b[1], b[2], strength, type, ta, tb, rng.next()]);
    };
    const raw = [];
    for (let i = 0; i < count; i++) {
      const age = rng.next();
      const major = rng.next();
      const length = major < 0.16 ? rng.range(1.2, 2.8) : rng.range(0.18, 1.1);
      const width = major < 0.04 ? rng.range(0.015, 0.024) : major < 0.16 ? rng.range(0.0075, 0.015) : rng.range(0.0024, 0.0066);
      raw.push({ age, length, width, cyc: major >= 0.1 && rng.next() < ip.cycloids * 0.8, band: major < 0.04 || rng.next() < 0.05, p: rng.unitVector() });
    }
    raw.sort((a, b) => b.age - a.age);
    for (const l of raw) {
      const t = randomTangent(rng, l.p);
      const strength = 0.5 + 0.5 * (1 - l.age) * rng.range(0.7, 1);
      const axis = v3.normalize(v3.cross(l.p, t));
      const segs = l.cyc ? Math.max(2, Math.round(l.length / rng.range(0.1, 0.2))) : Math.max(1, Math.round(l.length / 0.5));
      let prev = rotateAbout(l.p, axis, -l.length / 2);
      const side = rng.chance(0.5) ? 1 : -1, bulge = rng.range(0.1, 0.24);
      for (let s = 1; s <= segs && out.length < 900; s++) {
        let next = rotateAbout(l.p, axis, -l.length / 2 + (l.length * (s + (s < segs ? rng.range(-0.25, 0.25) : 0))) / segs);
        const ta = s === 1 ? 0.15 : 1, tb = s === segs ? 0.15 : 1;
        if (l.cyc) {
          // cycloid: each scallop bulges sideways and meets the next at a cusp
          const n = v3.normalize(v3.cross(prev, next));
          const mid = v3.normalize(v3.add(v3.normalize(v3.add(prev, next)), v3.scale(n, side * angle(prev, next) * bulge * rng.range(0.6, 1.3))));
          push(prev, mid, l.width * 0.75, strength, 0, ta, 1); push(mid, next, l.width * 0.75, strength, 0, 1, tb);
        } else {
          next = v3.normalize(v3.add(next, v3.scale(rng.unitVector(), s < segs ? 0.025 : 0.0)));
          push(prev, next, l.width, strength, l.band ? 1 : 0, ta, tb);
        }
        prev = next;
      }
    }
    return out;
  }

  function riftList(spec, rng) {
    const cp = spec.terrain.canyons, out = [];
    const count = intOr(cp.rifts, 0, 0, 6);
    for (let i = 0; i < count; i++) {
      let p = rng.unitVector();
      p[1] *= 0.6; p = v3.normalize(p);
      let t = randomTangent(rng, p);
      if (i === 0) t = v3.normalize(v3.cross([0, 1, 0], p));
      const len = i === 0 ? rng.range(1.1, 1.8) : rng.range(0.35, 0.9);
      const w = (i === 0 ? rng.range(0.022, 0.034) : rng.range(0.01, 0.022));
      const steps = Math.max(4, Math.round(len / 0.12));
      const depth = (i === 0 ? rng.range(0.34, 0.5) : rng.range(0.18, 0.34)) * cp.depth;
      for (let s = 0; s < steps && out.length < 120; s++) {
        const q = rotateAbout(p, v3.normalize(v3.cross(p, t)), len / steps);
        const k0 = Math.sin((Math.PI * (s + 0.15)) / (steps + 0.3)), k1 = Math.sin((Math.PI * (s + 1.15)) / (steps + 0.3));
        out.push([p[0], p[1], p[2], w * (0.35 + 0.65 * k0), q[0], q[1], q[2], depth * (0.35 + 0.65 * k0), w * (0.35 + 0.65 * k1), depth * (0.35 + 0.65 * k1), 0, 0]);
        // branching tributary
        if (rng.chance(0.22) && s > 0 && s < steps - 1) {
          let bt = v3.normalize(v3.rotate(t, p, rng.range(0.5, 1.2) * (rng.chance(0.5) ? 1 : -1)));
          const bl = rng.range(0.08, 0.22);
          const e = rotateAbout(p, v3.normalize(v3.cross(p, bt)), bl);
          out.push([p[0], p[1], p[2], w * 0.55, e[0], e[1], e[2], depth * 0.6, w * 0.12, depth * 0.1, 0, 0]);
        }
        p = q;
        t = v3.normalize(v3.sub(t, v3.scale(p, v3.dot(t, p))));
        t = v3.normalize(v3.rotate(t, p, rng.range(-0.45, 0.45)));
      }
    }
    return out;
  }

  function basinList(spec, rng) {
    const cp = spec.terrain.convection, out = [];
    if (!cp.enabled) return out;
    const f = clamp(cp.coverage, 0.01, 0.9);
    const main = Math.acos(clamp(1 - 2 * f * 0.8, -1, 1));
    let d = rng.unitVector(); d[1] *= 0.4; d = v3.normalize(d);
    out.push([d[0], d[1], d[2], main, 0, 0, 0, 0]);
    for (let i = 0; i < 3; i++) {
      const q = v3.normalize(v3.add(d, v3.scale(rng.unitVector(), main * 1.5)));
      out.push([q[0], q[1], q[2], Math.acos(clamp(1 - 2 * f * 0.07, -1, 1)) * rng.range(0.6, 1.2), 0, 0, 0, 0]);
    }
    return out;
  }

  function atollList(spec, g, tec, rng, atolls) {
    const dens = spec.terrain.atolls.density;
    if (!(dens > 0) || !spec.ocean.enabled || spec.climate.equatorTemp < 21) return [];
    const clusters = intOr(dens * 14, 0, 0, 14);
    let tries = 0, made = 0;
    while (made < clusters && tries++ < 500) {
      const c = rng.unitVector();
      if (Math.abs(c[1]) > 0.4 || (tec.sd && tec.sd[cellIndex(c, g.N)] > -0.1)) continue;
      made++;
      const axis = randomTangent(rng, c);
      const k = rng.int(2, 9);
      for (let i = 0; i < k && atolls.length < 150; i++) {
        const p = v3.normalize(v3.add(c, v3.add(v3.scale(axis, rng.range(-0.12, 0.12)), v3.scale(rng.unitVector(), 0.03))));
        if (tec.sd && tec.sd[cellIndex(p, g.N)] > -0.06) continue;
        atolls.push([p[0], p[1], p[2], rng.range(0.006, 0.022)]);
      }
    }
    return atolls.slice(0, 180);
  }

  // the crust of the last world: editing plates keeps the continents, so they need not be rebuilt
  let crustCache = null;
  function cachedCrust(spec, g, rng) {
    const key = JSON.stringify([spec.noiseSeed, g.N, spec.terrain.continents, spec.ocean.enabled, spec.ocean.coverage]);
    if (!crustCache || crustCache.key !== key) crustCache = { key, sd: buildCrust(spec, g, rng).sd };
    return crustCache.sd;
  }
  /** crust, plates and boundaries on the tectonic grid (the plate studio previews them without baking the world) */
  function buildTectonics(spec) {
    const tp = spec.terrain;
    const root = WS.core.rng.create((spec.noiseSeed ^ 0x5eed7ec) >>> 0);
    const needGrid = !!(tp.continents.enabled || tp.tectonics.enabled);
    const g = cubeGridCPU(needGrid ? TEC_N : 32);
    const tec = {};
    if (needGrid) {
      if (tp.continents.enabled) tec.sd = cachedCrust(spec, g, root.fork('crust'));
      if (tp.tectonics.enabled) {
        const own = Number.isFinite(tp.tectonics.seed) ? WS.core.rng.create((plateSeed(spec) ^ 0x5eed7ec) >>> 0) : root;
        tec.plates = buildPlates(spec, g, own.fork('plates'));
        tec.bounds = buildBoundaries(spec, g, tec.plates, tec.sd || new Float32Array(g.n).fill(1), own.fork('bounds'));
      }
    }
    return { root, needGrid, g, tec };
  }
  const describeTectonics = ({ g, tec }) => (tec.plates ? {
    N: g.N, plate: tec.plates.plate, omega: tec.plates.omega, count: tec.plates.count, centroids: tec.plates.centroids,
    sd: tec.sd || null, sources: tec.bounds.sources,
  } : null);
  /** plates of a spec, as in layout.tectonics (null without mobile plates); about half a second on a new world */
  T.buildTectonics = (spec) => describeTectonics(buildTectonics(spec));
  /** index of a direction in the per-cell arrays of layout.tectonics (plate, sd) */
  T.tectonicCell = (dir, N = TEC_N) => cellIndex(dir, N);

  /** Deterministic CPU layout of a world. */
  T.buildLayout = function (spec) {
    const tp = spec.terrain;
    const built = buildTectonics(spec);
    const { root, needGrid, g, tec } = built;
    if (tec.plates) tec.orogen = buildOrogens(spec, g, tec.sd || new Float32Array(g.n).fill(1), root.fork('orogens'));
    const atolls = [];
    const volcanoes = volcanoList(spec, g, tec, root.fork('volcano'), atolls);
    const lists = {
      volcano: volcanoes,
      crater: craterList(spec, root.fork('crater')),
      linea: lineaList(spec, root.fork('linea')),
      rift: riftList(spec, root.fork('rift')),
      basin: basinList(spec, root.fork('basin')),
      atoll: atollList(spec, g, tec, root.fork('atoll'), atolls),
    };
    // pack lists into an RGBA32F strip: item i of a list starts at start + i * stride
    const STRIDE = { volcano: 2, crater: 2, linea: 4, rift: 3, basin: 2, atoll: 1 };
    let texels = 0;
    const starts = {}, counts = {};
    for (const k in lists) { starts[k] = texels; counts[k] = lists[k].length; texels += lists[k].length * STRIDE[k]; }
    const W = 256, H = Math.max(1, Math.ceil(texels / W));
    const data = new Float32Array(W * H * 4);
    for (const k in lists) lists[k].forEach((item, i) => data.set(item.slice(0, STRIDE[k] * 4), (starts[k] + i * STRIDE[k]) * 4));

    let faces = null;
    if (needGrid) {
      const N = g.N, b = tec.bounds;
      const seed = plateSeed(spec) | 0;
      faces = [[], [], []];
      for (let f = 0; f < 6; f++) {
        const a0 = new Float32Array(N * N * 4), a1 = new Float32Array(N * N * 4), a2 = new Float32Array(N * N * 4);
        for (let k = 0; k < N * N; k++) {
          const c = f * N * N + k;
          a0[k * 4] = tec.sd ? tec.sd[c] : 1;
          a0[k * 4 + 1] = b ? b.convD[c] : 10;
          a0[k * 4 + 2] = b ? b.side[c] : 0;
          a0[k * 4 + 3] = b ? b.convRate[c] : 0;
          a1[k * 4] = b ? b.divD[c] : 10;
          a1[k * 4 + 1] = b ? b.divRate[c] : 0;
          a1[k * 4 + 2] = b ? b.transD[c] : 10;
          a1[k * 4 + 3] = b ? b.collision[c] : 0;
          const pl = tec.plates ? tec.plates.plate[c] : 0;
          a2[k * 4] = tec.orogen ? tec.orogen[c] : 10;
          a2[k * 4 + 1] = (ihash(pl, 11, 3, seed) % 1000) / 1000;
          a2[k * 4 + 2] = b ? clamp(b.divD[c] / 0.55, 0, 1) : 0.6;
          a2[k * 4 + 3] = 0;
        }
        faces[0].push(a0); faces[1].push(a1); faces[2].push(a2);
      }
    }
    const crustAt = tec.sd ? (d) => tec.sd[cellIndex(d, g.N)] : null; // signed distance to the continental margin
    // plate id per cell of the tectonic grid and each plate's angular velocity (survey map and plate studio draw them)
    const tectonics = describeTectonics(built);
    return { size: needGrid ? g.N : 1, faces, listData: data, listWidth: W, listHeight: H, starts, counts, plates: tec.plates ? tec.plates.count : 0, tectonics, crustAt };
  };

  // ======================================================================================================= GLSL
  const G = WS.glsl;

  G['terra-noise'] = `
#include "noise"
uniform uint uSeed;
uniform float uFootprint;
float gFootScale = 1.0;   // set where noise is sampled through a warp that compresses it (cloud vortices)
// Compact gradient noise (identical values to gnoise / gnoised). The corner loop has a uniform bound (always 8)
// so the Metal compiler does not expand eight copies at each of the ~100 call sites: ~30% faster pipeline builds.
uniform int uCorners;
float tnoise(vec3 x, uint seed) {
  vec3 p = floor(x), w = x - p; ivec3 i = ivec3(p);
  vec3 u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0);
  float s = 0.0;
  for (int c = 0; c < uCorners; c++) {
    ivec3 o = ivec3(c & 1, (c >> 1) & 1, c >> 2); vec3 f = vec3(o);
    vec3 k = mix(1.0 - u, u, f);
    s += k.x * k.y * k.z * dot(gradAt(i + o, seed), w - f);
  }
  return s;
}
vec4 tnoised(vec3 x, uint seed) {
  vec3 p = floor(x), w = x - p; ivec3 i = ivec3(p);
  vec3 u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0), du = 30.0 * w * w * (w * (w - 2.0) + 1.0);
  vec4 s = vec4(0.0);
  for (int c = 0; c < uCorners; c++) {
    ivec3 o = ivec3(c & 1, (c >> 1) & 1, c >> 2); vec3 f = vec3(o);
    vec3 k = mix(1.0 - u, u, f), dk = mix(-du, du, f), g = gradAt(i + o, seed);
    float d = dot(g, w - f), kk = k.x * k.y * k.z;
    s += vec4(kk * d, kk * g + d * vec3(dk.x * k.y * k.z, k.x * dk.y * k.z, k.x * k.y * dk.z));
  }
  return s;
}
#define gnoise tnoise
#define gnoised tnoised
// fBm with per-octave footprint fade (anti-aliasing); value roughly +-0.45
float tfbm(vec3 p, float freq, int oct, float gain, uint seed) {
  float s = 0.0, a = 0.5, f = freq; vec3 x = p * freq;
  for (int i = 0; i < oct; i++) {
    float w = 1.0 - smoothstep(0.35, 0.8, uFootprint * gFootScale * f);
    if (w <= 0.0) break;
    s += a * w * gnoise(x, seed + uint(i) * 131u);
    x = NOISE_ROT * x * 2.03 + vec3(11.7, 3.1, 7.9); f *= 2.03; a *= gain;
  }
  return s;
}
// derivative-damped ("eroded") fBm: flat valleys, crisp crests
float teroded(vec3 p, float freq, int oct, float gain, float damp, uint seed) {
  float s = 0.0, a = 0.5, f = freq; vec3 x = p * freq, d = vec3(0.0); mat3 M = mat3(1.0);
  for (int i = 0; i < oct; i++) {
    float w = 1.0 - smoothstep(0.35, 0.8, uFootprint * gFootScale * f);
    if (w <= 0.0) break;
    vec4 n = gnoised(x, seed + uint(i) * 131u);
    d += transpose(M) * n.yzw;
    s += a * w * n.x / (1.0 + damp * dot(d, d));
    x = NOISE_ROT * x * 2.03 + vec3(5.3, 17.1, 2.9); M = NOISE_ROT * M; f *= 2.03; a *= gain;
  }
  return s;
}
// ridged multifractal, ~[0,1]; faded octaves relax to their mean so distant terrain keeps its height
float tridged(vec3 p, float freq, int oct, float gain, uint seed) {
  float s = 0.0, a = 0.5, f = freq, prev = 1.0, norm = 0.0; vec3 x = p * freq;
  for (int i = 0; i < oct; i++) {
    float w = 1.0 - smoothstep(0.35, 0.8, uFootprint * gFootScale * f);
    float n = 0.62;
    if (w > 0.0) { n = 1.0 - abs(gnoise(x, seed + uint(i) * 131u)) * 1.35; n = saturate(n); n *= n; n = mix(0.62, n, w); }
    s += a * n * prev; norm += a;
    prev = saturate(n * 1.6);
    x = NOISE_ROT * x * 2.07 + vec3(1.3, 9.2, 4.4); f *= 2.07; a *= gain;
  }
  return s / norm;
}
// vector fBm for domain warping (three decorrelated channels through a single inlined call site)
vec3 twarp(vec3 p, float freq, int oct, uint seed) {
  vec3 v = vec3(0.0);
  for (int c = 0; c < uCorners - 5; c++) v[c] = tfbm(p, freq, oct, 0.5, seed + (c == 0 ? 0u : (c == 1 ? 57u : 113u)));
  return v;
}
`;

  G['terra-sample'] = `
#include "noise"
// direction -> cube face + st in [0,1] (GL linear mapping)
void dirToFace(vec3 d, out int f, out vec2 st) {
  vec3 a = abs(d); vec2 uv; float m;
  if (a.x >= a.y && a.x >= a.z) { f = d.x > 0.0 ? 0 : 1; m = a.x; uv = vec2(d.x > 0.0 ? -d.z : d.z, -d.y); }
  else if (a.y >= a.z) { f = d.y > 0.0 ? 2 : 3; m = a.y; uv = vec2(d.x, d.y > 0.0 ? d.z : -d.z); }
  else { f = d.z > 0.0 ? 4 : 5; m = a.z; uv = vec2(d.z > 0.0 ? d.x : -d.x, -d.y); }
  st = uv / m * 0.5 + 0.5;
}
vec3 faceDirRaw(int face, vec2 st) {
  vec2 c = st * 2.0 - 1.0; float u = c.x, v = c.y;
  if (face == 0) return vec3(1.0, -v, -u);
  if (face == 1) return vec3(-1.0, -v, u);
  if (face == 2) return vec3(u, 1.0, v);
  if (face == 3) return vec3(u, -1.0, -v);
  if (face == 4) return vec3(u, -v, 1.0);
  return vec3(-u, -v, -1.0);
}
// cubic B-spline filtering of a cube map (4 bilinear taps), seam-safe
vec4 cubeBicubic(samplerCube tex, vec3 d, float N) {
  int f; vec2 st; dirToFace(d, f, st);
  vec2 tc = st * N - 0.5, i = floor(tc), t = tc - i, t2 = t * t, t3 = t2 * t;
  vec2 w0 = (1.0 - 3.0 * t + 3.0 * t2 - t3) / 6.0, w1 = (4.0 - 6.0 * t2 + 3.0 * t3) / 6.0;
  vec2 w3 = t3 / 6.0, w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 p0 = (i - 0.5 + w1 / g0) / N, p1 = (i + 1.5 + w3 / g1) / N;
  return g0.y * (g0.x * textureLod(tex, faceDirRaw(f, vec2(p0.x, p0.y)), 0.0) + g1.x * textureLod(tex, faceDirRaw(f, vec2(p1.x, p0.y)), 0.0))
       + g1.y * (g0.x * textureLod(tex, faceDirRaw(f, vec2(p0.x, p1.y)), 0.0) + g1.x * textureLod(tex, faceDirRaw(f, vec2(p1.x, p1.y)), 0.0));
}
// meander warp shared by every lookup of the river raster (elevation and surface stages must agree)
vec3 riverWarp(vec3 p, uint seed) {
  vec3 w = vec3(gnoise(p * 55.0, seed + 901u), gnoise(p * 55.0 + 17.3, seed + 902u), gnoise(p * 55.0 + 41.9, seed + 903u)) * 0.0065
         + vec3(gnoise(p * 150.0, seed + 904u), gnoise(p * 150.0 + 7.7, seed + 905u), gnoise(p * 150.0 + 23.1, seed + 906u)) * 0.0026
         + vec3(gnoise(p * 380.0, seed + 907u), gnoise(p * 380.0 + 3.7, seed + 908u), gnoise(p * 380.0 + 13.1, seed + 909u)) * 0.0009;
  return normalize(p + w);
}
`;

  // Tiled bakes (tiled.js) compile the bake shaders with TILED: the target is a window of a virtual cube face of
  // uFaceSize texels whose pixel (0,0) is virtual texel uTileOrigin, and the per-resolution inputs are 2D windows of
  // the same face. Without TILED every macro expands to the code of the whole-cube bake.
  G['terra-tile'] = `
#ifdef CHAIN_SCRATCH
// a pass of a chain (WS.core.Passes.Chain) that draws into the chain's scratch tile: its pixel (0,0) is target pixel uChainOrigin
uniform vec2 uChainOrigin;
#define CHAIN_FRAG (gl_FragCoord.xy + uChainOrigin)
#else
#define CHAIN_FRAG gl_FragCoord.xy
#endif
#ifdef TILED
uniform vec2 uTileOrigin;
uniform float uLookSize;   // face size whose texel sets effect radii (curvature, relief rings, sky visibility)
// windows: (origin x, origin y, texture size, virtual face size) in texels of the window's own grid
uniform vec4 uElevWin, uRiverWin, uCivWin, uDrainWin;
// gnomonic projection onto the plane of one face (also beyond its edges) -> window texture coordinate
vec2 bakeWindow(vec4 win, int face, vec3 d) {
  vec2 uv; float m;
  if (face == 0) { m = d.x; uv = vec2(-d.z, -d.y); }
  else if (face == 1) { m = -d.x; uv = vec2(d.z, -d.y); }
  else if (face == 2) { m = d.y; uv = vec2(d.x, d.z); }
  else if (face == 3) { m = -d.y; uv = vec2(d.x, -d.z); }
  else if (face == 4) { m = d.z; uv = vec2(d.x, -d.y); }
  else { m = -d.z; uv = vec2(-d.x, -d.y); }
  vec2 st = uv / max(m, 1e-6) * 0.5 + 0.5;
  return (st * win.w - win.xy) / win.z;
}
#define BAKE_PIXEL (CHAIN_FRAG + uTileOrigin)
#define BAKE_LOOK uLookSize
#define BAKE_SAMPLER sampler2D
#define BAKE_LOD(tex, win, dir, lod) textureLod(tex, bakeWindow(win, uFace, dir), lod)
#else
#define BAKE_PIXEL CHAIN_FRAG
#define BAKE_LOOK uFaceSize
#define BAKE_SAMPLER samplerCube
#define BAKE_LOD(tex, win, dir, lod) textureLod(tex, dir, lod)
#endif
`;

  const ELEV_HEAD = `
#include "cube"
#include "terra-geo"
#include "terra-helpers"
#include "terra-noise"
#include "terra-sample"
#include "terra-tile"
uniform int uFace; uniform float uFaceSize;
uniform int uStage;
uniform float uSeaLevel, uHydroSize, uTecSize, uWarp;
uniform samplerCube uTec0, uTec1, uTec2, uHydroA, uHydroB, uBaseSurf;
uniform BAKE_SAMPLER uRiver;
uniform sampler2D uLists;
uniform vec3 uSubstellar; uniform float uTidal;
uniform vec4 uClimate;       // equatorTemp, poleTemp, lapse, humidity
uniform vec4 uMesa;          // mesas, terraces, step, strata
layout(location = 0) out vec4 oHeight;
layout(location = 1) out vec4 oA;   // mountain, volcanic, ejecta, plains
layout(location = 2) out vec4 oB;   // sand, dune, strata, ice
layout(location = 3) out vec4 oC;   // heat, water, depth, salt
layout(location = 4) out vec4 oD;   // reef, lineae, ridge, canyon
layout(location = 5) out vec4 oE;   // custom
vec4 listTexel(int i) { return texelFetch(uLists, ivec2(i & 255, i >> 8), 0); }
float sq(float x) { return x * x; }
float gauss(float x, float w) { float k = x / w; return exp(-k * k); }
`;

  const ELEV_PHACELLE = `
// phasor-like stripe noise (cosine, sine) whose stripes vary along 'dir' (cell units)
vec2 phacelle(vec3 x, vec3 dir, uint seed) {
  vec3 ip0 = floor(x), f = x - ip0; ivec3 ip = ivec3(ip0);
  vec2 acc = vec2(0.0); float W = 1e-5;
  for (int k = -1; k <= 1; k++) for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    ivec3 o = ivec3(i, j, k);
    vec3 r = f - vec3(o) - 0.5 - 0.7 * (hash3(ip + o, seed) - 0.5);
    float w = max(exp(-2.2 * dot(r, r)) - 0.06, 0.0);
    float ph = 6.2831853 * dot(r, dir);
    acc += w * vec2(cos(ph), sin(ph)); W += w;
  }
  acc /= W;
  return acc / max(length(acc), 0.45);
}
`;

  // --------------------------------------------------------------------------------------- base crust shapes
  const ELEV_CONTINENTS = `
uniform vec4 uCont;   // coast roughness, shelf width, ocean depth, polar bias
uniform vec4 uRelief; // hills, highlands, dichotomy, roughness
uniform vec2 uIslands;
void baseContinents(Geo g, inout Terrain t, out float cd) {
  vec3 p = g.p;
  // coastline character varies regionally: smooth margins <-> fjords and archipelagos
  float rugged = smoothstep(-0.1, 0.16, tfbm(g.q, 2.2, 4, 0.55, uSeed + 21u));
  rugged = max(rugged, 0.75 * smoothstep(0.7, 0.9, abs(g.lat)));
  float n1 = tfbm(g.q, 6.5, 11, 0.57, uSeed + 22u);
  float n2 = tfbm(p, 23.0, 9, 0.56, uSeed + 23u);
  cd = g.crust + uCont.x * (n1 * mix(0.11, 0.22, rugged) + n2 * mix(0.012, 0.085, rugged));
  float inland = max(cd, 0.0);
  float away = smoothstep(0.0, 0.07, inland);
  // broad uplands, basins and plains
  float broad = tfbm(g.q, 3.1, 5, 0.52, uSeed + 31u);
  float upland = smoothstep(-0.02, 0.22, broad);
  float h = 0.0065 + 0.022 * (1.0 - exp(-inland * 13.0)) + 0.035 * smoothstep(0.1, 0.45, inland);
  h += upland * 0.13 * away * uRelief.y + min(broad, 0.0) * 0.05 * away;
  float er = teroded(p, 15.0, 9, 0.53, 2.2, uSeed + 32u);
  float roughness = mix(0.35, 1.5, smoothstep(-0.15, 0.2, tfbm(g.q, 5.0, 3, 0.5, uSeed + 33u)));
  float amp = mix(0.018, 0.085, upland) * uRelief.x * roughness;
  h += er * amp * (0.14 + 0.86 * away);
  // fine lowland texture (low amplitude)
  h += tfbm(p, 90.0, 6, 0.55, uSeed + 34u) * 0.006 * uRelief.w;
  t.mountain = max(t.mountain, upland * away * smoothstep(0.0, 0.2, er) * 0.35 * roughness);
  // ocean side: shelf, continental slope, abyss. The shelf break follows a smoother outline than the coast.
  float cdSmooth = g.crust + uCont.x * n1 * mix(0.09, 0.15, rugged);
  float x = max(-mix(cd, cdSmooth, smoothstep(0.0, 0.025, -cd)), 0.0);
  float shelfW = uCont.y * mix(1.35, 0.35, rugged) * (0.45 + 1.35 * saturate(0.5 + 2.2 * tfbm(g.q, 7.0, 3, 0.5, uSeed + 35u)));
  float shelf = -0.0055 - 0.017 * smoothstep(0.0, shelfW, x) - 0.006 * saturate(x / max(shelfW, 1e-4));
  float age = g.seaAge;
  float deep = -uCont.z * (0.78 + 0.36 * sqrt(saturate(age)));
  deep += tfbm(p, 26.0, 7, 0.55, uSeed + 36u) * 0.035 + tfbm(g.q, 5.0, 4, 0.5, uSeed + 37u) * 0.07;
  float slope = smoothstep(shelfW, shelfW + 0.045, x);
  float hs = mix(shelf, deep, slope);
  // island arcs and clusters standing on the ocean floor (density: how many, archipelago: how clustered)
  if (uIslands.x + uIslands.y > 0.01 && cd < 0.0) {
    float many = saturate(uIslands.x * 0.55 + uIslands.y * 0.75);
    float cluster = smoothstep(0.24 - 0.3 * many, 0.4 - 0.3 * many, tfbm(g.q, 4.2, 4, 0.55, uSeed + 40u));
    if (cluster > 0.0) {
      vec3 wp = p + 0.022 * twarp(p, 17.0, 3, uSeed + 41u);
      float arc = 1.0 - smoothstep(0.015, 0.09, abs(tfbm(wp, 8.0, 3, 0.55, uSeed + 42u)));
      float peaks = tfbm(wp, 46.0, 6, 0.62, uSeed + 43u);
      float isl = cluster * arc * smoothstep(0.16 - 0.2 * many, 0.34 - 0.2 * many, peaks);
      float platform = cluster * arc * smoothstep(-0.05, 0.2, peaks);
      hs = mix(hs, max(hs, -0.03 + peaks * 0.03), platform * 0.75);      // shallow platform around them
      hs = mix(hs, max(hs, 0.004 + 0.16 * max(peaks - 0.16, 0.0)), smoothstep(0.0, 0.5, isl));
    }
  }
  // offshore islands, skerries and shoals on rugged shelves
  if (x < shelfW * 1.8 + 0.02) {
    // distinct rocky islets, not broad banks
    float isl = tfbm(p, 52.0, 7, 0.6, uSeed + 38u);
    float peak = max(isl - 0.17, 0.0);
    hs += peak * peak * 2.4 * rugged * (1.0 - smoothstep(shelfW, shelfW * 1.8 + 0.02, x));
  }
  float k = smoothstep(-0.0025, 0.0025, cd);
  t.h = mix(hs, h, k);
}
`;

  const ELEV_ROCKY = `
uniform vec4 uCont; uniform vec4 uRelief; uniform vec3 uDichoAxis;
float rockyBroad(vec3 d) {
  float b = tfbm(d, 1.3, 5, 0.55, uSeed + 51u) * 0.9;
  b += uRelief.z * (0.42 * smoothstep(-0.35, 0.35, dot(d, uDichoAxis) + 0.35 * tfbm(d, 2.5, 4, 0.55, uSeed + 52u)) - 0.22);
  return b * uRelief.y;
}
void baseRocky(Geo g, inout Terrain t, out float cd) {
  float broad = rockyBroad(g.q);
  float er = teroded(g.p, 6.0, 11, 0.55, 1.2, uSeed + 53u);
  float rough = mix(0.5, 1.4, smoothstep(-0.2, 0.2, tfbm(g.q, 4.0, 3, 0.5, uSeed + 54u)));
  t.h = broad * 0.55 + er * 0.22 * uRelief.x * rough + tfbm(g.p, 60.0, 6, 0.55, uSeed + 55u) * 0.018 * uRelief.w;
  t.mountain = max(t.mountain, smoothstep(0.05, 0.25, er) * 0.4 * rough);
  cd = 0.2;
}
`;

  // ------------------------------------------------------------------------------------------------ tectonics
  const ELEV_TECTONICS = `
uniform vec4 uTecA;   // mountains, trenches, rifts, ridges
uniform vec4 uTecB;   // oldOrogens, plateaus, sharpness, mountain height
uniform float uTransforms;
uniform vec4 uTecW;   // widths: mountain belts, trenches, continental rifts, ocean ridges
void tectonics(Geo g, inout Terrain t, float cd) {
  vec3 p = g.p;
  float land = smoothstep(-0.03, 0.015, cd);
  float seg = saturate(0.72 + 1.7 * tfbm(g.q, 7.0, 4, 0.5, uSeed + 41u));
  // ---- convergent margins
  float d = g.convergent, rate = g.convRate;
  float dm = d / uTecW.x;   // distance measured in belt widths
  if (d < 0.4 * max(uTecW.x, uTecW.y) && rate > 0.01) {
    float over = smoothstep(-0.45, 0.45, g.convSide);
    float col = g.collision;
    float wn = tfbm(g.q, 5.5, 4, 0.55, uSeed + 42u);
    float width = mix(0.024, 0.045, col) * (1.0 + 1.1 * wn);
    float off = mix(0.032, 0.0, col) + 0.02 * tfbm(g.q, 9.0, 3, 0.5, uSeed + 47u);
    // everything is a function of the continuous distance d; the (interpolated) side only fades it in
    float overW = smoothstep(0.05, 0.75, g.convSide);
    float envO = gauss(dm - off, width) * overW;
    float envC = gauss(dm - off, width * 1.15);
    float env = rate * seg * mix(envO, envC, col);
    float foot = rate * mix(overW, 1.0, col) * gauss(dm - 0.08 - 0.05 * wn, 0.05) * 0.4;
    float plateau = uTecB.y * rate * col * overW * smoothstep(0.012, 0.055, dm) * (1.0 - smoothstep(0.1, 0.19, dm + 0.08 * wn));
    plateau += uTecB.y * rate * (1.0 - col) * overW * smoothstep(0.035, 0.06, dm) * (1.0 - smoothstep(0.075, 0.13, dm + 0.06 * wn)) * 0.6 * saturate(wn * 4.0);
    env *= uTecA.x;
    float tot = env + foot * uTecA.x + plateau;
    if (tot > 0.003) {
      vec3 wp = p + 0.022 * twarp(p, 19.0, 4, uSeed + 45u);
      float rm = tridged(wp, 24.0, 9, 0.56, uSeed + 46u);
      float across = d * 62.0 + 3.2 * tfbm(g.q, 11.0, 4, 0.55, uSeed + 43u);
      vec3 ax = g.q * 8.0;
      float par = saturate(1.0 - abs(gnoise(vec3(across, ax.x + ax.z * 0.6, ax.y - ax.x * 0.3), uSeed + 44u)) * 1.7);
      float shape = saturate(0.1 + 0.66 * pow(rm, mix(1.0, 1.7, uTecB.z)) + 0.34 * par * par);
      float h = uTecB.w * mix(0.86, 1.22, col) * shape;
      float onLand = mix(0.42, 1.0, land);
      t.h += env * h * onLand;
      t.h += foot * uTecA.x * uTecB.w * 0.3 * rm * land;
      t.h += plateau * uTecB.w * (0.32 + 0.12 * rm) * land;
      t.mountain = max(t.mountain, saturate(env * 1.8 * (0.35 + rm) + foot * 0.6 + plateau * 0.2));
    }
    // trench and forearc on the subducting side
    float under = 1.0 - over;
    float trench = rate * under * (1.0 - col) * gauss(d - 0.004 * uTecW.y, 0.011 * uTecW.y) * uTecA.y * smoothstep(0.1, 0.26, -t.h);
    t.h -= trench * (0.34 + 0.12 * wn) * (1.0 - land);
    t.h += rate * under * (1.0 - col) * gauss(d - 0.05 * uTecW.y, 0.02 * uTecW.y) * 0.03 * (1.0 - land);
  }
  // ---- divergent boundaries
  float dv = g.divergent;
  if (dv < 0.3 * max(1.0, uTecW.w) && g.divRate > 0.01) {
    float rr = g.divRate;
    float jag = tfbm(g.q, 30.0, 4, 0.55, uSeed + 48u);
    float dj = abs(dv + 0.012 * jag);
    float oce = (1.0 - land) * smoothstep(0.08, 0.2, -t.h);
    float dw = dj / uTecW.w;
    t.h += uTecA.w * oce * (0.16 * gauss(dw, 0.07) + 0.05 * gauss(dw - 0.015, 0.014) - 0.055 * gauss(dw, 0.0055)) * (0.75 + 0.8 * jag);
    // continental rift: a chain of broad half-grabens with raised shoulders
    float segR = tfbm(g.q, 9.0, 4, 0.55, uSeed + 52u);
    float dr = abs(dv + 0.045 * tfbm(g.q, 17.0, 3, 0.5, uSeed + 53u));
    float cont = land * uTecA.z * rr * smoothstep(-0.08, 0.12, segR);
    float rw = (0.011 + 0.014 * saturate(segR * 3.0)) * uTecW.z;
    float floorK = 1.0 - smoothstep(rw * 0.4, rw * 1.5, dr + 0.004 * tfbm(p, 70.0, 4, 0.55, uSeed + 54u));
    t.h += cont * (-0.036 * floorK + 0.026 * gauss(dr - rw * 2.4, rw * 1.2) * (0.6 + jag * 2.0));
    t.mountain = max(t.mountain, cont * gauss(dr - rw * 2.0, rw) * 0.3);
  }
  // ---- transform faults: broken, linear scarps (mostly visible on the sea floor)
  if (g.transformD < 0.02) {
    float tf = gauss(g.transformD + 0.004 * tfbm(p, 60.0, 4, 0.55, uSeed + 50u), 0.0035);
    float broken = smoothstep(-0.05, 0.15, tfbm(g.q, 14.0, 4, 0.55, uSeed + 51u));
    float deepW = (1.0 - smoothstep(-0.3, -0.12, t.h));
    t.h += tf * broken * uTransforms * (deepW * 0.022 + land * smoothstep(0.03, 0.1, t.h) * 0.004) * (tfbm(g.q, 40.0, 3, 0.5, uSeed + 49u) * 3.0 - 0.35);
  }
  // ---- old orogens: lower, rounded, heavily dissected
  float od = g.orogen;
  if (od < 0.16 && uTecB.x > 0.0) {
    float env = gauss(od, 0.032 + 0.02 * saturate(0.5 + 2.0 * tfbm(g.q, 6.0, 3, 0.5, uSeed + 61u))) * land * uTecB.x;
    if (env > 0.004) {
      vec3 wp = p + 0.018 * twarp(p, 23.0, 3, uSeed + 62u);
      float r = tridged(wp, 34.0, 8, 0.52, uSeed + 63u);
      t.h += env * uTecB.w * (0.02 + 0.24 * r * r);
      t.mountain = max(t.mountain, env * r * 0.75);
    }
  }
}
`;

  // ------------------------------------------------------------------------------------------------- volcanoes
  const ELEV_VOLCANO = `
uniform int uVolcanoStart, uVolcanoCount;
uniform float uActivity;
void volcanoes(Geo g, inout Terrain t) {
  for (int i = 0; i < uVolcanoCount; i++) {
    int k = uVolcanoStart + i * 2;
    vec4 a = listTexel(k);
    vec3 dv = g.p - a.xyz; float d2 = dot(dv, dv);
    float R = a.w;
    if (d2 > R * R * 4.8) continue;
    vec4 b = listTexel(k + 1);
    float d = sqrt(d2);
    vec3 e, n; tangentFrame(a.xyz, e, n);
    vec2 loc = vec2(dot(dv, e), dot(dv, n));
    float ang = atan(loc.y, loc.x);
    vec3 ring = vec3(cos(ang), sin(ang), float(i) * 3.17);
    float irr = 1.0 + 0.26 * gnoise(ring * 1.6, uSeed + 71u) + 0.2 * tfbm(g.p, 90.0, 4, 0.55, uSeed + 72u);
    float r = d / (R * irr);
    if (r > 1.7) continue;
    float H = b.x, cal = b.y, age = b.z; int type = int(b.w + 0.5);
    // flows and gullies meander downslope instead of forming straight spokes
    float wa = ang + 1.1 * tfbm(g.p, 55.0, 3, 0.55, uSeed + 76u) + 0.5 * tfbm(g.p, 160.0, 2, 0.5, uSeed + 77u);
    float flows = gnoise(vec3(cos(wa) * 8.0, sin(wa) * 8.0, r * 2.4 + float(i)), uSeed + 73u);
    float gul = gnoise(vec3(cos(wa) * 13.0, sin(wa) * 13.0, r * 6.0 + float(i) * 2.0), uSeed + 74u);
    float young = 1.0 - smoothstep(0.1, 0.8, age);
    float mask = 0.0;
    if (type == 0) {
      // oceanic shield: rises from the sea floor to an absolute summit height
      float s = r < 1.0 ? pow(0.5 + 0.5 * cos(PI * r), 1.35) : 0.0;
      s = saturate(s * (1.0 + 0.16 * flows));
      if (s > 0.0 && H > t.h) {
        t.h = mix(t.h, H + 0.02 * gul * s - 0.012 * abs(flows), s);
      }
      mask = (1.0 - smoothstep(0.25, 0.75, r));
    } else if (type == 1) {
      float s = (exp(-3.4 * r) - exp(-3.4 * 1.6)) / (1.0 - exp(-3.4 * 1.6));
      s = max(s, 0.0);
      t.h += H * s * (1.0 - 0.14 * abs(gul) * smoothstep(0.1, 0.4, r));
      mask = (1.0 - smoothstep(0.25, 0.9, r));
    } else if (type == 2) {
      // broad shield with a basal scarp
      float s = r < 1.0 ? 1.0 - pow(r, 1.75) * 0.82 : 0.18 * exp(-(r - 1.0) * 5.0) * (1.0 - smoothstep(1.2, 1.6, r));
      s *= 1.0 - smoothstep(0.94, 1.06, r) * 0.55 * step(r, 1.06);
      t.h += H * s * (1.0 + 0.07 * flows);
      mask = (1.0 - smoothstep(0.85, 1.3, r));
    } else if (type == 3) {
      t.h += H * saturate(1.0 - r) ;
      mask = (1.0 - smoothstep(0.4, 1.2, r));
    } else {
      // collapse caldera / patera: sunken floor with a low raised rim
      float rim = gauss(r - 0.62, 0.12);
      float floorM = 1.0 - smoothstep(0.45, 0.62, r);
      t.h += H * 0.35 * rim - H * 0.55 * floorM;
      mask = max(floorM, rim * 0.7) + (1.0 - smoothstep(0.5, 1.5, r)) * 0.3;
      cal = 0.55;
    }
    // summit caldera and its floor
    if (type != 4 && cal > 0.0) {
      float rc = r / cal * (1.0 + 0.18 * gul);
      float c = 1.0 - smoothstep(0.8, 1.05, rc);
      t.h -= abs(H) * 0.16 * c * (type == 2 ? 0.55 : 1.0);
      if (c > 0.0) mask = max(mask, c);
    }
    t.volcanic = max(t.volcanic, saturate(mask * (1.0 - 0.7 * age) * (0.8 + 0.5 * flows)));
    // active vents: lava lakes and incandescent flows
    if (uActivity > 0.0 && g.stage == 1) {
      float live = step(fract(a.x * 91.7 + a.y * 47.3 + a.z * 13.1), uActivity) * (0.4 + 0.6 * young);
      if (live > 0.0) {
        float lake = 1.0 - smoothstep(0.5, 1.0, r / max(cal, 0.05) * (1.0 + 0.4 * gul));
        float streak = smoothstep(0.28, 0.5, gnoise(vec3(cos(ang) * 5.0, sin(ang) * 5.0, r * 1.5 + 9.0 + float(i)), uSeed + 75u)) * (1.0 - smoothstep(0.2, 0.85, r));
#ifdef HAS_LAVA
        t.heat = max(t.heat, live * max(lake * 0.95, streak * 0.8));
#else
        t.heat = max(t.heat, live * max(lake * 0.62, streak * 0.5));
#endif
      }
    }
  }
}
`;

  // --------------------------------------------------------------------------------------------------- craters
  const ELEV_CRATERS = `
uniform int uCraterStart, uCraterCount;
uniform vec4 uCraterP;   // density, cell size of the largest cell octave, depth, degradation
uniform vec4 uCraterQ;   // mare amount, ray strength, transition radius, relief scale
float craterDepth(float r) {
  float tr = uCraterQ.z;
  return uCraterP.z * (r < tr ? r * 19.0 : tr * 19.0 * pow(r / tr, 0.3));
}
// height of a crater of rim radius r at rho = distance / r. 'inside' = how much older relief it erases
float craterShape(float rho, float r, float age, float nz, bool basin, out float inside) {
  float degr = saturate(age * uCraterP.w * 1.35);
  float depth = craterDepth(r) * (1.0 - 0.78 * degr);
  float cx = smoothstep(uCraterQ.z * 0.8, uCraterQ.z * 1.9, r);
  float rim = depth * mix(0.3, 0.2, cx) * (1.0 - 0.6 * degr);
  float rr = rho * (1.0 + (0.07 + 0.08 * degr) * nz);
  float z;
  float soft = mix(0.02, 0.22, degr);
  if (rr >= 1.0) {
    z = rim * pow(rr, -3.4) * (1.0 - smoothstep(1.6, 2.3, rr));
  } else {
    float fl = 0.58 * cx * (1.0 - 0.3 * degr);
    float s = saturate((rr - fl) / max(1.0 - fl, 0.08));
    float st = s * 3.0 + 0.6 * nz;
    float terr = saturate((floor(st) + smoothstep(0.35, 1.0, fract(st))) / 3.0);
    s = mix(s, terr, cx * (1.0 - degr) * 0.75);
    z = rim - depth * (1.0 - s * s);
    z += cx * (1.0 - smoothstep(0.07, 0.12, r)) * depth * 0.5 * exp(-rr * rr / 0.022) * saturate(1.0 + 2.4 * nz) * (1.0 - 0.5 * degr);
    z += smoothstep(0.075, 0.13, r) * depth * 0.2 * gauss(rr - 0.47, 0.085) * saturate(0.7 + 2.5 * nz);
  }
  if (basin) {
    z += rim * 0.55 * gauss(rr - 1.42 - 0.12 * nz, 0.07) * (1.0 - degr * 0.5);
    z += rim * 0.28 * gauss(rr - 1.95 - 0.2 * nz, 0.09) * (1.0 - degr * 0.6);
  }
  z = mix(z, z * 0.8, soft);
  inside = 1.0 - smoothstep(0.82, 1.18, rr);
  return z;
}
// young crater ejecta brightness and ray system
float raySystem(vec3 p, vec3 c, float rho, float r, float seed) {
  vec3 e, n; tangentFrame(c, e, n);
  vec3 dv = p - c; float ang = atan(dot(dv, n), dot(dv, e));
  float wob = gnoise(p * (2.4 / r), uSeed + 301u) * 0.12;
  float s1 = gnoise(vec3(cos(ang + wob) * 3.2, sin(ang + wob) * 3.2, seed * 71.0), uSeed + 302u);
  float s2 = gnoise(vec3(cos(ang - wob) * 9.0, sin(ang - wob) * 9.0, seed * 37.0), uSeed + 303u);
  float s3 = gnoise(vec3(cos(ang) * 23.0, sin(ang) * 23.0, seed * 13.0 + rho * 0.35), uSeed + 304u);
  float len = 2.2 + 11.0 * saturate(s1 * 1.6 + 0.2) + 3.0 * saturate(s2);
  float ray = pow(saturate(s1 * 1.3 + s2 * 1.1 + s3 * 0.7 - 0.05), 1.6) * exp(-max(rho - 1.0, 0.0) / (len * 0.55)) * (1.0 - smoothstep(len * 0.7, len, rho));
  ray *= 0.6 + 0.8 * saturate(0.5 + 1.5 * tfbm(p, 2.0 / r, 4, 0.6, uSeed + 305u));
  return saturate(ray * 1.4 * smoothstep(0.85, 1.4, rho) + 0.9 * exp(-max(rho - 1.0, 0.0) * 1.6) * step(0.92, rho));
}
void listCraters(Geo g, int phase, inout float rel, inout float ejecta) {
  for (int i = 0; i < uCraterCount; i++) {
    int k = uCraterStart + i * 2;
    vec4 a = listTexel(k);
    vec3 dv = g.p - a.xyz; float d2 = dot(dv, dv);
    float r = a.w;
    vec4 b = listTexel(k + 1);
    int flags = int(b.y + 0.5);
    bool basin = (flags & 1) != 0, rays = (flags & 4) != 0;
    bool older = b.x > 0.45;
    if (older != (phase == 0)) continue;
    float reach = rays ? 15.0 : (basin ? 2.6 : 2.4);
    if (d2 > sq(r * reach)) continue;
    float rho = sqrt(d2) / r;
    float age = b.x;
    float nz = tfbm(g.p + a.xyz * 3.0, 1.35 / r, 5, 0.55, uSeed + 311u) * 2.0;
    if (rho < 2.6) {
      float inside;
      float z = craterShape(rho, r, age, nz, basin, inside);
      rel = rel * (1.0 - inside * mix(0.94, 0.55, age)) + z;
    }
    if (rays && uCraterQ.y > 0.0) {
      float ry = raySystem(g.p, a.xyz, rho, r, b.z) * (1.0 - age * 8.0);
      float inner = (1.0 - smoothstep(0.75, 1.05, rho)) * (0.35 + 0.4 * saturate(nz));
      ejecta = max(ejecta, saturate(max(ry * step(0.9, rho), inner)) * uCraterQ.y);
    } else if (age < 0.5 && rho < 1.8) {
      ejecta = max(ejecta, exp(-max(rho - 1.0, 0.0) * 3.0) * smoothstep(0.6, 1.0, rho) * (0.5 - age) * 0.5);
    }
  }
}
// mare flooding of selected basins: lava fills everything below a level
void mareFill(Geo g, inout Terrain t) {
  if (uCraterQ.x <= 0.0) return;
  for (int i = 0; i < uCraterCount; i++) {
    int k = uCraterStart + i * 2;
    vec4 b = listTexel(k + 1);
    if ((int(b.y + 0.5) & 2) == 0) continue;
    vec4 a = listTexel(k);
    float r = a.w;
    float d = angleBetween(g.p, a.xyz);
    if (d > r * 2.2) continue;
    float warp = tfbm(g.p, 7.0, 6, 0.58, uSeed + 321u);
    float rho = d / r + warp * 0.85 + tfbm(g.p, 23.0, 4, 0.55, uSeed + 326u) * 0.35;   // ragged shoreline
    float level = rockyBroad(a.xyz) * 0.55 - craterDepth(r) * (0.28 + 0.2 * fract(b.z * 7.3));
    float region = 1.0 - smoothstep(0.78, 1.38, rho);                 // soft edge: no stamped patches
    if (region <= 0.0) continue;
    float under = smoothstep(-0.032, 0.036, level - t.h + tfbm(g.p, 31.0, 4, 0.55, uSeed + 327u) * 0.02);
    float flood = region * under;
    float wr = tridged(g.p + 0.03 * twarp(g.p, 9.0, 3, uSeed + 322u), 34.0, 4, 0.5, uSeed + 323u);
    float surf = level + 0.016 * smoothstep(0.62, 0.9, wr) * (1.0 - smoothstep(0.55, 0.8, rho)) + tfbm(g.p, 40.0, 5, 0.5, uSeed + 324u) * 0.004;
    t.h = mix(t.h, surf, flood);
    t.plains = max(t.plains, flood * (0.7 + 0.3 * saturate(0.5 + 2.5 * tfbm(g.q, 11.0, 4, 0.55, uSeed + 325u))));
    t.mountain *= 1.0 - flood;
  }
}
// statistical small craters: octaves of 3-D cells (power-law sizes)
void cellCraters(Geo g, float densScale, inout float rel, inout float ejecta) {
  if (uCraterP.x <= 0.0) return;
  float s = uCraterP.y;
  int grids = uCraterP.x > 0.55 ? 2 : 1;
  for (int n = 0; n < 16; n++) {
    int lv = n / grids;
    if (lv >= 8) break;
    if (n > 0 && n % grids == 0) s *= 0.56;
    float rmax = 0.3 * s;
    if (rmax < uFootprint * 1.25) break;
    float fade = smoothstep(uFootprint * 1.25, uFootprint * 3.2, rmax);
    float dens = saturate(uCraterP.x * densScale * (0.62 + 0.05 * float(lv)));
    vec3 x = g.p / s + float(n % grids) * vec3(0.47, 0.21, 0.73); vec3 i0 = floor(x);
    ivec3 base = ivec3(i0);
    uint seed = uSeed + 331u + uint(n) * 17u;
    for (int kk = -1; kk <= 1; kk++) for (int jj = -1; jj <= 1; jj++) for (int ii = -1; ii <= 1; ii++) {
      ivec3 c = base + ivec3(ii, jj, kk);
      vec3 h1 = hash3(c, seed);
      if (h1.x > dens) continue;
      vec3 cp = (vec3(c) + hash3(c, seed ^ 0x9e3779b9u) - float(n % grids) * vec3(0.47, 0.21, 0.73)) * s;
      float len = length(cp);
      if (abs(len - 1.0) > 0.34 * s) continue;
      cp /= len;
      float u = h1.y;
      float r = rmax * (0.3 + 0.7 * u * u);
      vec3 dv = g.p - cp; float d2 = dot(dv, dv);
      if (d2 > sq(r * 2.2)) continue;
      float rho = sqrt(d2) / r;
      float age = sqrt(h1.z);
      float nz = gnoise(g.p * (1.6 / r), seed) + 0.5 * gnoise(g.p * (3.9 / r), seed + 1u);
      float inside;
      float z = craterShape(rho, r, age, nz * 0.7, false, inside);
      rel = rel * (1.0 - inside * mix(0.9, 0.35, age) * fade) + z * fade;
      if (age < 0.34) ejecta = max(ejecta, uCraterQ.y * fade * (0.34 - age) * 2.8 * (rho > 0.9 ? exp(-(rho - 0.9) * 2.2) : 0.5 + 0.5 * smoothstep(0.55, 0.9, rho)));
    }
  }
}
`;

  // ------------------------------------------------------------------------------------------------- ice shell
  const ELEV_ICESHELL = `
uniform int uLineaStart, uLineaCount;
uniform vec4 uIce;   // ridge height, chaos, fractures, unused
void iceShell(Geo g, inout Terrain t) {
  vec3 p = g.p;
  vec3 pw = normalize(p + 0.03 * twarp(p, 3.5, 3, uSeed + 401u) + 0.007 * twarp(p, 16.0, 4, uSeed + 402u));
  t.h = t.h * 0.25 + tfbm(p, 5.0, 9, 0.55, uSeed + 403u) * 0.06;
  // pervasive background fracture network
  if (uIce.z > 0.0) {
    for (int o = 0; o < 2; o++) {
      float f = o == 0 ? 11.0 : 31.0;
      float vis = 1.0 - smoothstep(0.2, 0.6, uFootprint * f * 6.0);
      if (vis <= 0.0) continue;
      Voro v = voronoiSphere(normalize(pw + 0.015 * twarp(p, f * 1.3, 3, uSeed + 410u + uint(o))), f, uSeed + 411u + uint(o), 0.95);
      float w = o == 0 ? 0.0022 : 0.0011;
      float x = v.border / w;
      float ridge = exp(-sq((x - 1.2) / 0.6)) - 0.5 * exp(-x * x * 3.0);
      float keep = smoothstep(0.02, 0.2, tfbm(p + float(o) * 3.1, 5.0, 4, 0.6, uSeed + 413u));
      t.h += ridge * 0.007 * keep * uIce.z * vis;
      t.lineae = max(t.lineae, exp(-x * x * 0.5) * 0.3 * keep * uIce.z * vis);
    }
  }
  // major lineae, painted oldest first so younger ridges cross-cut older ones
  float jitterA = tfbm(p, 45.0, 4, 0.55, uSeed + 420u);
  float jitterB = tfbm(p, 17.0, 4, 0.6, uSeed + 421u);
  for (int i = 0; i < uLineaCount; i++) {
    int k = uLineaStart + i * 4;
    vec4 cap = listTexel(k);
    if (dot(pw, cap.xyz) < cap.w) continue;
    vec4 a = listTexel(k + 1), b = listTexel(k + 2), c = listTexel(k + 3);
    vec3 info = arcInfo(pw, a.xyz, b.xyz);
    float taper = mix(c.y, c.z, info.y);
    // width wanders along the lineament; the ends fade out
    float w = a.w * (0.72 + 0.9 * saturate(0.5 + 1.6 * jitterB + 0.5 * sin(info.y * 7.0 + c.w * 40.0))) * (0.45 + 0.55 * taper);
    float d = info.x + (c.x < 0.5 ? jitterA * w * 0.75 : jitterA * w * 1.5);
    float x = abs(d) / w;
    if (x > 4.5) continue;
    float strength = b.w * (0.3 + 0.7 * taper);
    if (c.x < 0.5) {
      float ridge = exp(-sq((x - 1.15) / 0.55)) - 0.75 * exp(-x * x * 2.8) + 0.12 * exp(-sq((x - 2.6) / 0.7));
      float H = uIce.x * (0.012 + a.w * 2.4) * (0.55 + 0.45 * strength);
      t.h = mix(t.h, t.h * 0.7, exp(-x * x * 0.5)) + ridge * H * taper;
      float halo = exp(-x * x * 0.28);
      // dark triple band: brown flanks around a paler central ridge line
      float broad = exp(-sq(x / 2.4)) * (0.55 + 0.9 * saturate(0.5 + 2.0 * jitterB));
      float stain = strength * (0.5 * broad + 0.78 * exp(-sq(x / 1.15))) * (0.85 + 0.6 * saturate(jitterA + 0.3));
      stain *= 1.0 - 0.6 * exp(-x * x * 7.0);
      t.lineae = mix(t.lineae, saturate(stain), saturate(halo * 0.6 + broad * strength * 0.7));
    } else {
      // pull-apart band: wide, smooth, striated, grey-brown
      float inside = 1.0 - smoothstep(0.75, 1.2, x + jitterB * 0.8);
      float stri = sin(d / w * 11.0 + jitterB * 9.0) * 0.5 + 0.5;
      t.h = mix(t.h, t.h * 0.4 + stri * 0.006 - 0.004, inside);
      t.lineae = mix(t.lineae, strength * (0.36 + 0.34 * stri + jitterA * 0.3), inside);
    }
  }
  // chaos terrain: broken, rotated ice rafts in a hummocky brown matrix
  if (uIce.y > 0.0) {
    float m = smoothstep(0.2 - 0.16 * uIce.y, 0.34 - 0.14 * uIce.y, tfbm(g.q, 2.2, 6, 0.6, uSeed + 430u) + 0.22 * tfbm(p, 11.0, 5, 0.62, uSeed + 435u));
    if (m > 0.001) {
      vec3 cw = normalize(p + 0.03 * twarp(p, 18.0, 4, uSeed + 431u) + 0.006 * twarp(p, 80.0, 3, uSeed + 436u));
      Voro v = voronoiSphere(cw, 27.0, uSeed + 432u, 1.0);
      Voro v2 = voronoiSphere(cw, 66.0, uSeed + 437u, 1.0);
      float raftBig = smoothstep(0.0025, 0.0075, v.border - 0.004 * v.id2 + 0.003 * tfbm(p, 140.0, 3, 0.6, uSeed + 438u)) * step(0.66, v.id);
      float raftSmall = smoothstep(0.0012, 0.0036, v2.border - 0.0016 * v2.id2) * step(0.72, v2.id) * step(v.id, 0.66);
      float raft = max(raftBig, raftSmall);
      vec3 e, n; tangentFrame(v.centre, e, n);
      vec2 loc = vec2(dot(cw - v.centre, e), dot(cw - v.centre, n));
      float tilt = dot(loc, vec2(cos(v.id * 40.0), sin(v.id * 40.0))) * 0.9;
      float matrixH = -0.022 + tfbm(p, 120.0, 5, 0.6, uSeed + 433u) * 0.035;
      float raftH = t.h + 0.012 * (v.id - 0.3) + tilt;
      t.h = mix(t.h, mix(matrixH, raftH, raft), m);
      t.lineae = mix(t.lineae, mix(0.72 + 0.3 * tfbm(p, 70.0, 4, 0.6, uSeed + 434u), t.lineae, raft), m);
      t.mountain = max(t.mountain, m * (1.0 - raft) * 0.35);
      t.custom.w = max(t.custom.w, m * (1.0 - raft));
    }
  }
}
`;

  // ----------------------------------------------------------------------------------- nitrogen ice convection
  const ELEV_CONVECTION = `
uniform int uBasinStart, uBasinCount;
uniform vec4 uConv;   // cell frequency, level, rim mountains, unused
void convection(Geo g, inout Terrain t) {
  vec3 p = g.p;
  float mask = 0.0, rimK = 0.0;
  for (int i = 0; i < uBasinCount; i++) {
    int k = uBasinStart + i * 2;
    vec4 a = listTexel(k);
    vec3 wp = normalize(p + a.w * 0.55 * twarp(p + a.xyz * 3.0, 2.2 / max(a.w, 0.12), 3, uSeed + 500u));
    float d = angleBetween(wp, a.xyz) + tfbm(p, 5.5, 6, 0.58, uSeed + 501u) * (0.05 + 0.3 * min(a.w, 0.6));
    mask = max(mask, 1.0 - smoothstep(a.w - 0.03, a.w + 0.01, d));
    rimK = max(rimK, gauss(d - a.w - 0.035, 0.045));
  }
  // water-ice block mountains ringing the basins
  if (rimK > 0.01 && uConv.z > 0.0) {
    Voro v = voronoiSphere(normalize(p + 0.02 * twarp(p, 14.0, 4, uSeed + 502u)), 26.0, uSeed + 503u, 0.95);
    float block = smoothstep(0.0, 0.016, v.border) * (0.35 + v.id);
    float r = tridged(p, 40.0, 6, 0.55, uSeed + 504u);
    t.h += rimK * (1.0 - mask) * uConv.z * (0.22 * block * (0.4 + r));
    t.mountain = max(t.mountain, rimK * (1.0 - mask) * block);
  }
  if (mask <= 0.0) return;
  vec3 cw = normalize(p + 0.022 * twarp(p, 15.0, 4, uSeed + 505u) + 0.05 * twarp(p, 4.0, 3, uSeed + 506u));
  Voro v = voronoiSphere(cw, uConv.x, uSeed + 507u, 1.0);
  float s = 1.0 / uConv.x;
  // troughs vary in strength: sharp and dark in places, barely visible elsewhere
  float tw = saturate(0.55 + 1.8 * tfbm(p, 11.0, 4, 0.55, uSeed + 510u));
  float trough = exp(-sq(v.border / ((0.045 + 0.05 * tw) * s))) * tw;
  float dome = smoothstep(0.0, 0.5 * s, v.border);
  float pits = smoothstep(0.62, 0.8, tridged(p, uConv.x * 9.0, 3, 0.5, uSeed + 508u));
  float level = uConv.y;
  float h = level + 0.018 * dome - 0.016 * trough - 0.004 * pits * dome + tfbm(p, 6.0, 4, 0.5, uSeed + 509u) * 0.02;
  t.h = mix(t.h, h, mask);
  t.plains = max(t.plains, mask);
  t.lineae = max(t.lineae * (1.0 - mask), mask * trough * (0.4 + 0.6 * v.id));
  t.mountain *= 1.0 - mask;
  t.ice = max(t.ice, mask);
}
`;

  // ---------------------------------------------------------------------------------- great rift canyons / mesa
  const ELEV_RIFTS = `
uniform int uRiftStart, uRiftCount;
uniform float uRiftSand;
void rifts(Geo g, inout Terrain t) {
  vec3 p = g.p;
  float branch = tridged(p + 0.01 * twarp(p, 40.0, 3, uSeed + 601u), 62.0, 5, 0.55, uSeed + 602u);
  float rough = tfbm(p, 24.0, 6, 0.55, uSeed + 603u);
  vec3 pw = normalize(p + 0.012 * twarp(p, 13.0, 4, uSeed + 604u));
  float carve = 0.0, wall = 0.0, floorM = 0.0;
  for (int i = 0; i < uRiftCount; i++) {
    int k = uRiftStart + i * 3;
    vec4 a = listTexel(k), b = listTexel(k + 1), c = listTexel(k + 2);
    float wmax = max(a.w, c.x);
    if (dot(p, normalize(a.xyz + b.xyz)) < cos(angleBetween(a.xyz, b.xyz) * 0.5 + wmax * 4.0)) continue;
    vec3 ai = arcInfo(pw, a.xyz, b.xyz);
    float w = mix(a.w, c.x, ai.y), D = mix(b.w, c.y, ai.y);
    float d = ai.x + rough * w * 0.75 - (branch - 0.45) * w * 1.7;
    float x = d / w;
    if (x > 1.7) continue;
    float s = 1.0 - smoothstep(0.42, 1.08, x);
    float st = s * 4.0 + rough * 1.2;
    float terr = saturate((floor(st) + smoothstep(0.4, 0.9, fract(st))) / 4.0);
    float prof = mix(s, terr, 0.6) * (1.0 - 0.18 * (1.0 - smoothstep(0.0, 0.25, x)) * branch);
    float cv = D * prof;
    if (cv > carve) { carve = cv; floorM = 1.0 - smoothstep(0.35, 0.55, x); wall = s * (1.0 - floorM); }
  }
  if (carve > 0.0) {
    t.h -= carve * (0.94 + 0.12 * rough);
    t.h += floorM * tfbm(p, 90.0, 5, 0.6, uSeed + 605u) * 0.03;
    t.strata = max(t.strata, saturate(wall * 1.6));
    t.canyon = max(t.canyon, saturate(floorM + wall * 0.6));
    t.sand = max(t.sand, floorM * 0.4 * uRiftSand);
  }
}
`;

  const ELEV_MESAS = `
void mesas(Geo g, inout Terrain t) {
  if (uMesa.x <= 0.0 && uMesa.y <= 0.0) return;
  float land = smoothstep(0.004, 0.03, t.h);
  if (land <= 0.0) return;
  vec3 p = g.p;
  if (uMesa.x > 0.0) {
    // plateaus cut by escarpments: threshold a warped field and raise flat tables
    float m = smoothstep(0.1 - 0.16 * uMesa.x, 0.2 - 0.14 * uMesa.x, tfbm(g.q, 3.4, 4, 0.55, uSeed + 611u));
    if (m > 0.0) {
      vec3 w = p + 0.022 * twarp(p, 16.0, 4, uSeed + 612u);
      float f = tfbm(w, 11.0, 4, 0.5, uSeed + 613u) + 0.16 * (tridged(w, 30.0, 2, 0.5, uSeed + 614u) - 0.55);
      float tier1 = smoothstep(0.005, 0.022, f), tier2 = smoothstep(0.11, 0.125, f), tier3 = smoothstep(0.2, 0.214, f);
      float up = (tier1 * 0.06 + tier2 * 0.045 + tier3 * 0.035) * uMesa.x;
      // exposed cliff bands, wide enough to stay continuous at texel resolution
      float edge = max(max(gauss(f - 0.014, 0.022), gauss(f - 0.118, 0.018)), gauss(f - 0.207, 0.016));
      float talus = smoothstep(-0.05, 0.01, f) * (1.0 - tier1) * 0.012;
      t.h = mix(t.h, t.h * 0.55 + 0.015 + up + talus + tfbm(p, 80.0, 4, 0.5, uSeed + 615u) * 0.004, m * land);
      t.strata = max(t.strata, smoothstep(0.3, 0.8, m) * land * saturate(edge + tier1 * 0.4));
      t.mountain = max(t.mountain, m * land * edge * 0.8);
    }
  }
  if (uMesa.y > 0.0) {
    float m = uMesa.y * land * smoothstep(-0.1, 0.12, tfbm(g.q, 4.5, 4, 0.55, uSeed + 621u));
    if (m > 0.0) {
      float step_ = uMesa.z;
      float k = (t.h + 0.012 * tfbm(p, 20.0, 5, 0.55, uSeed + 622u)) / step_;
      float f = fract(k);
      float terr = (floor(k) + smoothstep(0.62, 0.95, f)) * step_;
      t.h = mix(t.h, terr, m * 0.85);
      t.strata = max(t.strata, m * smoothstep(0.45, 0.7, f));
    }
  }
}
`;

  // ------------------------------------------------------------------------------------------------------ lava
  const ELEV_LAVA = `
uniform vec4 uLava;   // fissures, plates, seas enabled, temperature
void lavaCrust(Geo g, inout Terrain t) {
  vec3 p = g.p;
  vec3 pw = normalize(p + 0.05 * twarp(p, 3.0, 4, uSeed + 701u) + 0.014 * twarp(p, 12.0, 4, uSeed + 702u) + 0.004 * twarp(p, 48.0, 3, uSeed + 703u));
  float region = tfbm(g.q, 2.3, 5, 0.55, uSeed + 704u);
  float active_ = smoothstep(-0.08, 0.24, region + (uLava.x - 0.6) * 0.5);
  float glow = 0.0;
  for (int o = 0; o < 3; o++) {
    float f = (o == 0 ? 5.0 : (o == 1 ? 14.0 : 41.0)) * uLava.y;
    float vis = 1.0 - smoothstep(0.25, 0.7, uFootprint * f * 4.0);
    if (vis <= 0.0) continue;
    Voro v = voronoiSphere(normalize(pw + 0.01 * float(o) * twarp(p, f * 2.0, 2, uSeed + 705u + uint(o))), f, uSeed + 710u + uint(o), 0.95);
    float w = (o == 0 ? 0.0042 : (o == 1 ? 0.002 : 0.0009));
    float open_ = smoothstep(-0.04, 0.2, tfbm(p + float(o) * 5.7, f * 0.8, 4, 0.55, uSeed + 720u) + (active_ - 0.5) * 0.18);
    float crack = exp(-sq(v.border / (w * (0.4 + 1.2 * open_)))) * open_;
    float halo = exp(-v.border / (w * 4.0)) * open_;
    float k = (o == 0 ? 1.0 : (o == 1 ? 0.78 : 0.55)) * vis;
    glow = max(glow, (crack * 0.9 + halo * 0.16) * k * mix(0.12, 1.0, active_));
    t.h -= crack * k * 0.018;
    t.h += exp(-sq((v.border - w * 2.5) / (w * 1.5))) * 0.006 * open_ * k;
  }
  // flood-lava plains and ropy surfaces
  float flows = tridged(pw, 22.0, 6, 0.55, uSeed + 730u);
  t.h += (flows - 0.6) * 0.025;
  t.volcanic = max(t.volcanic, saturate(0.75 + tfbm(g.q, 6.0, 4, 0.55, uSeed + 731u)));
  t.heat = max(t.heat, saturate(glow * uLava.x * 1.3));
}
// molten seas (final stage): convecting crust plates on a magma ocean
void lavaSea(Geo g, inout Terrain t, float depth) {
  vec3 p = g.p;
  vec3 pw = normalize(p + 0.08 * twarp(p, 2.6, 4, uSeed + 741u) + 0.02 * twarp(p, 11.0, 4, uSeed + 742u) + 0.005 * twarp(p, 50.0, 3, uSeed + 743u));
  Voro a = voronoiSphere(pw, 9.0 * uLava.y, uSeed + 744u, 0.95);
  Voro b = voronoiSphere(normalize(pw + 0.01 * twarp(p, 30.0, 3, uSeed + 746u)), 27.0 * uLava.y, uSeed + 745u, 0.95);
  float hotRegion = smoothstep(-0.1, 0.22, tfbm(g.q, 3.3, 5, 0.55, uSeed + 747u));
  float crust = smoothstep(-0.16, 0.04, tfbm(p, 7.0, 6, 0.62, uSeed + 748u) + 0.16 - hotRegion * 0.3);
  float edgeA = exp(-sq(a.border / (0.0022 + 0.0045 * hotRegion)));
  float edgeB = exp(-sq(b.border / (0.0011 + 0.0016 * hotRegion))) * smoothstep(-0.1, 0.12, tfbm(p, 23.0, 4, 0.6, uSeed + 750u));
  float plate = 0.16 + 0.16 * a.id + 0.1 * b.id + 0.12 * hotRegion + tfbm(p, 90.0, 4, 0.65, uSeed + 751u) * 0.12;
  float molten = mix(0.74 + 0.3 * tfbm(p, 40.0, 5, 0.65, uSeed + 749u), plate, crust);
  float heat = max(molten, max(edgeA * 0.95, edgeB * 0.74));
  float shore = 1.0 - smoothstep(0.0, 0.022, depth);
  heat = max(heat, shore * 0.78 * smoothstep(-0.1, 0.1, tfbm(p, 55.0, 3, 0.6, uSeed + 752u)));
  t.h = 0.0;
  t.heat = max(t.heat, saturate(heat));
  t.volcanic = 1.0;
  t.plains = 1.0;
}
`;

  // ----------------------------------------------------------------------------------------- final: erosion etc.
  const ELEV_HYDRO = `
uniform vec4 uMount;   // gully strength, river depth, canyon strength, liquid rivers
uniform vec4 uGlac;    // glacier amount, fjords, sea ice, frost
uniform float uOceanOn;
uniform float uRiverDepthScale;  // river depth / authored depth: 1 on every preset
void gullyErosion(Geo g, inout Terrain t) {
  if (t.h <= 0.0 || uMount.x <= 0.0) return;
  vec3 slope = g.slope;
  float sl = length(slope);
  float strength = uMount.x * saturate(t.mountain * 1.35 + smoothstep(3.0, 11.0, sl) * 0.65 - t.plains) * smoothstep(0.001, 0.025, t.h);
  if (strength < 0.02) return;
  vec3 s = slope + twarp(g.p, 38.0, 3, uSeed + 801u) * 9.0;
  float freq = 36.0, amp = 0.036, acc = 0.0, ridge = 0.0, total = 0.0;
  vec3 wp = g.p + 0.004 * twarp(g.p, 80.0, 3, uSeed + 802u);
  for (int o = 0; o < 5; o++) {
    float w = 1.0 - smoothstep(0.38, 0.85, g.footprint * freq);
    if (w <= 0.0) break;
    vec3 dir = cross(g.p, s);
    float dl = length(dir);
    dir = dl > 1e-4 ? dir / dl : vec3(0.0, 1.0, 0.0);
    float onset = 1.0 - pow2(1.0 - saturate(dl / 7.0));
    vec2 ph = phacelle(wp * freq, dir, uSeed + 810u + uint(o) * 3u);
    float v = ph.x;
    float shaped = 1.0 - 2.0 * pow2(1.0 - saturate(v * 0.5 + 0.5));   // sharp gully floors, rounded spurs
    acc += w * amp * (shaped - 0.25) * mix(0.45, 1.0, onset);
    ridge += w * amp * v; total += w * amp;
    s += -ph.y * dir * freq * amp * 6.2831853 * 0.55 * w * onset;     // branching
    freq *= 2.04; amp *= 0.52;
  }
  float nh = t.h + acc * strength;
  t.h = max(nh, min(t.h, 0.0015 + 0.1 * t.h));
  if (total > 0.0) t.ridge = mix(0.5, saturate(0.5 + 0.55 * ridge / total), saturate(strength * 1.5));
}
void glaciers(Geo g, inout Terrain t) {
  float cold = (1.0 - smoothstep(-8.0, 1.0, g.temperature)) * uGlac.x;
  if (cold <= 0.0 || t.h <= 0.0) return;
  vec3 p = g.p;
  // fjords: deep, steep, branching inlets biting into cold mountainous coasts
  if (uGlac.y > 0.0 && g.crust < 0.1 && t.h < 0.3) {
    float coastal = (1.0 - smoothstep(0.035, 0.09, g.crust)) * smoothstep(0.35, 0.8, abs(g.lat) + 0.2 * cold);
    if (coastal > 0.0) {
      vec3 wp = p + 0.016 * twarp(p, 20.0, 4, uSeed + 821u);
      float f = tridged(wp, 42.0, 6, 0.55, uSeed + 822u);
      float inlet = smoothstep(0.7, 0.86, f) * coastal * cold * uGlac.y;
      t.h = mix(t.h, -0.03 - 0.05 * f, saturate(inlet * (1.0 - smoothstep(0.05, 0.26, t.h))));
      if (t.h > 0.0) t.mountain = max(t.mountain, inlet);
    }
  }
  // valley glaciers follow drainage; ice sheets smooth the coldest ground
  float valley = g.river.y * smoothstep(0.04, 0.2, t.h);
  float sheet = (1.0 - smoothstep(-17.0, -7.0, g.temperature + 5.0 * tfbm(p, 21.0, 5, 0.55, uSeed + 823u))) * smoothstep(0.2, 0.4, g.moisture + 0.12);
  float gl = saturate(valley * cold * smoothstep(0.15, 0.35, g.moisture) * 1.2);
  t.h -= valley * cold * 0.018;
  if (sheet > 0.0) {
    float dome = max(g.hBase, 0.0) + 0.045 + 0.03 * smoothstep(0.0, 0.2, g.crust) + tfbm(p, 30.0, 5, 0.5, uSeed + 824u) * 0.012;
    // mountain ranges keep their relief and poke through as nunataks; lowlands drown under smooth domes
    float rugged = smoothstep(0.08, 0.42, t.mountain);
    float s = saturate(sheet * uGlac.x) * (1.0 - 0.8 * rugged);
    t.h = mix(t.h, max(dome, t.h * 0.75), s * 0.6);
    // flow undulations and ice streams on the surface of the sheet
    vec3 down = g.slope / max(length(g.slope), 1e-3);
    float flow = tfbm(p + down * 0.012 * tfbm(p, 30.0, 3, 0.5, uSeed + 825u), 55.0, 5, 0.55, uSeed + 826u);
    t.h += s * flow * 0.016;
    t.mountain *= 1.0 - s * 0.35;
    gl = max(gl, s);
  }
  t.ice = max(t.ice, saturate(gl));
}
`;

  const ELEV_DUNES = `
uniform vec4 uDune;   // coverage, wavelength scale, height, global (ignore climate)
uniform int uDuneType; // 0 auto, 1 linear, 2 transverse, 3 barchan, 4 star
void dunes(Geo g, inout Terrain t) {
  if (uDune.x <= 0.0 || t.h <= 0.001 || t.water > 0.5) return;
  vec3 p = g.p;
  float arid = max((1.0 - smoothstep(0.07, 0.27, g.moisture + 0.07 * tfbm(p, 9.0, 4, 0.5, uSeed + 831u))), uDune.w);
  float low = 1.0 - smoothstep(0.1, 0.24, t.h - max(g.hBase, 0.0) * 0.55);
  float flat_ = (1.0 - smoothstep(6.0, 16.0, length(g.slope))) * (1.0 - smoothstep(0.15, 0.55, t.mountain));
  float field = tfbm(g.q, 3.2, 6, 0.56, uSeed + 832u) * 1.15 + 0.22 * tfbm(p, 19.0, 4, 0.55, uSeed + 833u);
  float sand = arid * low * flat_ * smoothstep(0.17 - 0.45 * uDune.x, 0.27 - 0.4 * uDune.x, field);
  sand *= 1.0 - saturate(t.canyon * 1.5);
  if (sand <= 0.003) return;
  vec3 east, north; tangentFrame(p, east, north);
  float turn = 3.0 * tfbm(g.q, 3.0, 3, 0.5, uSeed + 834u);
  vec3 wind = normalize(g.wind + 1e-4);
  wind = normalize(wind * cos(turn) + cross(p, wind) * sin(turn));
  vec3 cross_ = normalize(cross(p, wind));
  float kind = tfbm(g.q, 4.0, 3, 0.5, uSeed + 835u);
  int type = uDuneType;
  if (type == 0) type = kind > 0.09 ? 2 : (kind < -0.1 ? 4 : 1);
  float lambda = 0.017 * uDune.y;
  vec3 wp = p + 0.35 * lambda * twarp(p, 0.35 / lambda, 3, uSeed + 836u);
  float vis = 1.0 - smoothstep(0.22, 0.5, g.footprint / lambda);
  float prof = 0.5;
  if (type == 3 || type == 4) {
    // isolated bedforms stamped on a jittered 3-D lattice: crescentic barchans or many-armed star dunes
    float size = lambda * (type == 3 ? 1.35 : 1.7);
    vec3 x = wp / size, i0 = floor(x);
    ivec3 base = ivec3(i0);
    prof = 0.12;
    for (int kk = -1; kk <= 1; kk++) for (int jj = -1; jj <= 1; jj++) for (int ii = -1; ii <= 1; ii++) {
      ivec3 cell = base + ivec3(ii, jj, kk);
      vec3 h1 = hash3(cell, uSeed + 840u);
      vec3 c = (vec3(cell) + 0.5 + (h1 - 0.5) * 0.9) * size;
      vec3 d = wp - c; d -= p * dot(d, p);
      float scale = size * (0.28 + 0.3 * hash1(cell, uSeed + 843u));
      if (dot(d, d) > scale * scale * 4.0) continue;
      float u = dot(d, wind) / scale, v = dot(d, cross_) / scale;
      float hh;
      if (type == 3) {
        // barchan: gentle upwind slope, steep slip face, horns pointing downwind
        float u2 = u - 0.55 * v * v + 0.15, env = max(0.0, 1.0 - v * v);
        hh = env * (u2 < 0.0 ? smoothstep(-0.8 * env - 0.08, 0.0, u2) : max(0.0, 1.0 - u2 / 0.2));
      } else {
        float r = length(vec2(u, v)), th = atan(v, u) + h1.z * 6.2831853;
        float arms = 3.0 + floor(h1.x * 2.999);
        float a = sin(arms * 0.5 * (th + 0.35 * sin(r * 5.0 + h1.y * 6.0)));
        hh = pow(max(1.0 - r, 0.0), 1.4) * exp(-a * a * (2.0 + 26.0 * r * r)) + 0.35 * pow(max(1.0 - r * 1.6, 0.0), 2.0);
      }
      prof = max(prof, saturate(hh));
    }
  } else {
    vec3 across = type == 1 ? cross_ : wind;
    vec2 cs = phacelle(wp / lambda, across, uSeed + 840u);
    float f = fract(atan(cs.y, cs.x) / 6.2831853 + 0.5);
    if (type == 1) prof = pow(1.0 - abs(2.0 * f - 1.0), 1.5);
    else prof = f < 0.78 ? smoothstep(0.0, 1.0, f / 0.78) : 1.0 - smoothstep(0.0, 1.0, (f - 0.78) / 0.22);
  }
  vec2 cs2 = phacelle(wp / (lambda * 0.27), type == 1 ? normalize(cross_ + wind * 0.45) : cross_, uSeed + 842u);
  float vis2 = 1.0 - smoothstep(0.22, 0.5, g.footprint / (lambda * 0.27));
  float fine = pow(saturate(cs2.x * 0.5 + 0.5), 1.6);
  float amp = 0.024 * uDune.z * uDune.y;
  t.h = mix(t.h, t.h * 0.8 + max(g.hBase, 0.0) * 0.2, sand * 0.5);
  t.h += sand * amp * ((prof - 0.4) * vis + (fine - 0.4) * 0.28 * vis2 * (0.4 + prof));
  t.sand = max(t.sand, sand);
  t.dune = mix(t.dune, mix(0.5, saturate(prof * 0.82 + fine * 0.18), vis), saturate(sand * 1.5));
  t.mountain *= 1.0 - sand * 0.7;
}
void saltFlats(Geo g, inout Terrain t) {
  if (uSalt <= 0.0 || t.h <= 0.0015 || t.h > 0.3) return;
  vec3 p = g.p;
  float arid = (1.0 - smoothstep(0.12, 0.34, g.moisture));
  float low = 1.0 - smoothstep(-0.004, 0.012, t.h - g.hBase);
  float basin = max(g.playa * g.playa * 0.9, 0.8 * smoothstep(0.32, 0.39, tfbm(g.q, 4.5, 5, 0.55, uSeed + 851u) + 0.18 * (uSalt - 0.35)) * low * (1.0 - smoothstep(1.5, 6.0, length(g.slope))));
  float rim = tfbm(p, 38.0, 6, 0.6, uSeed + 852u);
  float s = smoothstep(0.52, 0.76, basin * arid * saturate(uSalt * 1.8) + rim * 0.22);
  s *= 1.0 - smoothstep(0.1, 0.4, t.mountain);
  if (s <= 0.0) return;
  float level = max(g.hBase, 0.002);
  t.h = mix(t.h, level + 0.0015 * tfbm(p, 140.0, 3, 0.5, uSeed + 853u), s * 0.95);
  t.salt = max(t.salt, s);
  t.sand *= 1.0 - s; t.canyon *= 1.0 - s;
}
`;

  const ELEV_WATER = `
uniform float uSalt;
uniform int uAtollStart, uAtollCount;
uniform vec4 uReef;   // reefs, lake enabled, lava seas, sediment
uniform float uLakePolar;
void atolls(Geo g, inout Terrain t) {
  vec3 p = g.p;
  if (uOceanOn < 0.5) return;
  float warm = smoothstep(21.0, 25.0, g.temperature);
  if (warm <= 0.0) return;
  for (int i = 0; i < uAtollCount; i++) {
    vec4 a = listTexel(uAtollStart + i);
    vec3 dv = p - a.xyz; float d2 = dot(dv, dv);
    float R = a.w;
    if (d2 > R * R * 6.0) continue;
    vec3 e, n; tangentFrame(a.xyz, e, n);
    float ang = atan(dot(dv, n), dot(dv, e));
    float wob = 0.42 * gnoise(vec3(cos(ang) * 1.4, sin(ang) * 1.4, float(i) * 2.3), uSeed + 861u) + 0.3 * tfbm(p, 1.6 / R, 5, 0.58, uSeed + 862u);
    float r = sqrt(d2) / R * (1.0 + wob);
    if (r > 2.2) continue;
    float patchy = tfbm(p, 5.0 / R, 5, 0.6, uSeed + 863u);
    float lagoon = -0.0075 + 0.0045 * max(patchy, 0.0);
    float rimH = -0.0012 + 0.009 * smoothstep(0.1, 0.26, patchy + 0.1 * gnoise(vec3(cos(ang) * 3.0, sin(ang) * 3.0, float(i) * 1.7), uSeed + 864u));
    float prof = r < 0.8 ? lagoon : mix(lagoon, rimH, smoothstep(0.8, 0.93, r));
    float fall = smoothstep(1.04, 1.9, r);
    prof = mix(prof, min(t.h, -0.04) , smoothstep(1.04, 1.45, r));
    float k = (1.0 - fall) * warm;
    t.h = mix(t.h, max(prof, t.h), k);
    t.reef = max(t.reef, (1.0 - smoothstep(1.05, 1.3, r)) * smoothstep(0.55, 0.85, r) * warm + (1.0 - smoothstep(0.7, 0.9, r)) * 0.35 * warm);
  }
  // fringing and barrier reefs on warm shelves
  if (uReef.x > 0.0 && t.h < 0.0 && t.h > -0.05) {
    float band = tfbm(p, 55.0, 6, 0.6, uSeed + 865u);
    float barrier = gauss(t.h + 0.016 + band * 0.012, 0.0045) * smoothstep(-0.02, 0.1, tfbm(g.q, 8.0, 4, 0.55, uSeed + 866u));
    float fringe = smoothstep(-0.006, -0.002, t.h) * smoothstep(0.02, 0.14, band);
    float rf = warm * uReef.x * saturate(barrier * 1.4 + fringe * 0.8);
    t.h = mix(t.h, -0.0018, rf * 0.85 * barrier);
    t.reef = max(t.reef, rf);
  }
}
void lakes(Geo g, inout Terrain t, vec2 lake, vec3 p) {
  // lake.x = level * weight, lake.y = weight (hydrology resolution, bicubic)
  if (uReef.y < 0.5 || lake.y < 0.08) return;
  float polar = mix(1.0, smoothstep(0.5, 0.72, abs(g.lat)), uLakePolar);
  if (polar <= 0.0) return;
  float level = lake.x / lake.y;
  if (level <= 0.0 && uOceanOn > 0.5) return;
  // fractal shorelines: the basin mask is eroded by fine noise, and ground above the water level stays dry
  float shore = tfbm(p, 95.0, 6, 0.62, uSeed + 871u);
  float w = smoothstep(0.34, 0.46, lake.y + shore * 0.55 * smoothstep(0.1, 0.3, lake.y));
  float under = smoothstep(-0.0045, 0.0005, level - t.h + shore * 0.004);
  float k = w * under * polar;
  if (k <= 0.0) return;
  float depth = max(level - t.h, 0.0);
  t.h = mix(t.h, level, k);
  t.water = max(t.water, k);
  t.depth = max(t.depth, saturate(0.02 + depth / 0.2));
  t.sand *= 1.0 - k; t.salt *= 1.0 - k; t.mountain *= 1.0 - k;
}
void rivers(Geo g, inout Terrain t) {
  vec4 rv = g.river;
  if (t.h <= 0.0) return;
  float discharge = rv.z;
  float land = smoothstep(0.0, 0.02, t.h);
  // valleys (all worlds) and deep canyons (arid or canyon worlds)
  float canyonK = uMount.z;
  float wall = smoothstep(0.05, 0.75, rv.y);
  float valleyDepth = uMount.y * (0.003 + 0.022 * discharge) * wall * wall;
  float canyonDepth = 0.0;
  if (canyonK > 0.0 && rv.y > 0.0) {
    float arid = max((1.0 - smoothstep(0.2, 0.55, g.moisture)), saturate(canyonK - 1.0));
    float high = smoothstep(0.015, 0.12, t.h);
    float st = wall * 4.0 + tfbm(g.p, 160.0, 4, 0.55, uSeed + 881u) * 0.9;
    float terr = saturate((floor(st) + smoothstep(0.45, 0.85, fract(st))) / 4.0);
    canyonDepth = canyonK * arid * high * (0.025 + 0.16 * discharge) * mix(wall, terr, 0.65);
    t.strata = max(t.strata, saturate(canyonK * arid * high * smoothstep(0.0, 0.35, wall) * (1.0 - smoothstep(0.9, 1.0, wall)) * (0.3 + discharge)));
  }
  float carve = min(valleyDepth + canyonDepth, max(t.h - 0.0015, 0.0));
  t.h -= carve;
  t.canyon = max(t.canyon, saturate(rv.y * (0.35 + 0.65 * discharge) + rv.x));
  if (rv.x > 0.01) {
    bool liquid = uMount.w > 0.5 && g.temperature > -6.0;
    if (liquid) {
      float w = rv.x * (1.0 - t.salt) * smoothstep(0.04, 0.16, g.moisture + discharge * 0.35);
      t.water = max(t.water, w);
      t.depth = max(t.depth, (0.02 + 0.16 * discharge) * step(0.01, w) * clamp(uRiverDepthScale, 0.4, 2.0));
    } else if (uMount.w > 0.5) {
      t.ice = max(t.ice, rv.x * 0.8);
    }
    t.sand *= 1.0 - rv.x;
  }
}
void seaIce(Geo g, inout Terrain t) {
  if (uOceanOn < 0.5 || t.h >= 0.0 || uGlac.z <= 0.0) return;
  vec3 p = g.p;
  float n = tfbm(p, 9.0, 8, 0.6, uSeed + 891u);
  float temp = g.temperature + n * 6.0 + tfbm(g.q, 3.0, 4, 0.55, uSeed + 892u) * 5.0;
  float conc = (1.0 - smoothstep(-16.5, -8.0, temp)) * saturate(uGlac.z);
  if (conc <= 0.0) return;
  // coastal fast ice grips the shallows
  conc = saturate(conc + 0.35 * smoothstep(-0.02, -0.002, t.h) * step(0.02, conc));
  vec3 pw = normalize(p + 0.016 * twarp(p, 19.0, 4, uSeed + 893u) + 0.004 * twarp(p, 80.0, 3, uSeed + 896u));
  Voro a = voronoiSphere(pw, 38.0, uSeed + 894u, 1.0);
  Voro b = voronoiSphere(normalize(pw + 0.006 * twarp(p, 60.0, 3, uSeed + 897u)), 110.0, uSeed + 898u, 1.0);
  float lw = 0.0002 + 0.006 * pow2(1.0 - conc);
  float ragged = 0.0016 * tfbm(p, 190.0, 3, 0.6, uSeed + 895u);
  float floeA = smoothstep(lw * 0.4, lw, a.border + ragged) * step(a.id, conc * 1.25 - 0.2);
  float floeB = smoothstep(lw * 0.15, lw * 0.5, b.border + ragged * 0.5) * step(b.id, conc * 0.95 - 0.08);
  float ice = max(floeA, floeB * 0.95);
  // consolidated pack: almost closed, split by a few long leads
  float pack = smoothstep(0.72, 0.97, conc + n * 0.18);
  if (pack > 0.0) {
    Voro l = voronoiSphere(normalize(p + 0.05 * twarp(p, 6.0, 4, uSeed + 899u)), 9.0, uSeed + 900u, 1.0);
    float lead = (1.0 - smoothstep(0.0004, 0.0016, l.border + ragged * 0.7)) * smoothstep(-0.02, 0.16, tfbm(p, 13.0, 4, 0.55, uSeed + 901u));
    ice = max(ice, pack * (1.0 - lead * 0.9));
  }
  if (ice > 0.5) {
    t.h = 0.0007 + 0.0005 * a.id;
    t.ice = saturate(0.58 + 0.42 * conc * (0.7 + 0.3 * pack));
    t.reef = 0.0;
  } else {
    t.ice = max(t.ice, ice * 0.5);
  }
}
`;

  // uplands and ranges: the valleys and crests of the hydrology network (landform raster, warped like the rivers so
  // channels stay on the valley floors) plus the noise detail finer than the hydrology grid, toned down
  const LANDFORM_BLEND = `
    if (landW > 0.001) {
      float lh = textureLod(uLand, normalize(mix(p, riverWarp(p, uSeed), uLandform.z)), 0.0).r;
      if (lh < 50.0) {
        float fine = noiseH - cubeBicubic(uElevLow, p, uHydroSize).r;
        float k = landW * smoothstep(0.0, 0.03, t.h);
        t.h = mix(t.h, lh + uLandform.x * fine, k);
      }
    }`;

  const ELEV_MAIN = `
#ifdef HAS_TEC_TEXTURE
uniform float uPlateWarp;
#endif
#ifdef HAS_LANDFORMS
uniform samplerCube uLand, uElevLow;
uniform vec4 uLandform;   // residual noise kept, amount, river warp followed
#endif
void main() {
  vec3 p = cubeDir(uFace, BAKE_PIXEL / uFaceSize);
  Geo g;
  g.p = p; g.lat = p.y; g.footprint = uFootprint; g.stage = uStage;
  g.q = normalize(p + uWarp * (0.2 * twarp(p, 1.8, 3, uSeed + 11u) + 0.07 * twarp(p, 5.5, 3, uSeed + 12u) + 0.022 * twarp(p, 17.0, 3, uSeed + 13u)));
  g.crust = 0.2; g.convergent = 10.0; g.convSide = 0.0; g.convRate = 0.0; g.collision = 0.0; g.divergent = 10.0; g.divRate = 0.0;
  g.transformD = 10.0; g.plate = 0.0; g.orogen = 10.0; g.seaAge = 0.6;
#ifdef HAS_TEC_TEXTURE
  {
    vec3 meander = 0.075 * twarp(p, 2.6, 4, uSeed + 14u) + 0.028 * twarp(p, 9.0, 4, uSeed + 15u) + 0.008 * twarp(p, 31.0, 3, uSeed + 16u);
    vec3 tw = normalize(p + uWarp * uPlateWarp * meander);
    vec4 a = cubeBicubic(uTec0, tw, uTecSize), b = cubeBicubic(uTec1, tw, uTecSize), c = cubeBicubic(uTec2, tw, uTecSize);
    g.crust = a.x; g.convergent = a.y; g.convSide = a.z; g.convRate = a.w;
    g.divergent = b.x; g.divRate = b.y; g.transformD = b.z; g.collision = b.w;
    g.orogen = c.x; g.plate = c.y; g.seaAge = saturate(c.z + 0.25 * tfbm(p, 8.0, 4, 0.55, uSeed + 17u));
    if (uPlateWarp != 1.0) {   // continents and ancient belts do not move with the plate borders
      vec3 tc = normalize(p + uWarp * meander);
      g.crust = cubeBicubic(uTec0, tc, uTecSize).x; g.orogen = cubeBicubic(uTec2, tc, uTecSize).x;
    }
  }
#endif
  // climate: latitude estimate in stage 0, simulated fields in stage 1
  vec3 east, north; tangentFrame(p, east, north);
  float latw = uTidal > 0.5 ? 1.0 - smoothstep(-0.35, 1.0, dot(p, uSubstellar)) : pow(abs(p.y), 2.2);
  g.temperature = mix(uClimate.x, uClimate.y, latw);
  g.moisture = 0.5; g.flow = 0.0; g.playa = 0.0; g.river = vec4(0.0); g.hBase = 0.0; g.slope = vec3(0.0); g.seaLevel = 0.0;
  {
    float a = abs(asin(clamp(p.y, -1.0, 1.0)));
    float u = a < 0.52 ? -1.0 : (a < 1.05 ? 1.0 : -0.7);
    u = mix(mix(-1.0, 1.0, smoothstep(0.42, 0.62, a)), -0.7, smoothstep(0.95, 1.15, a));
    g.wind = normalize(east * u + north * mix(-0.45, 0.3, smoothstep(0.42, 0.62, a)) * clamp(p.y * 6.0, -1.0, 1.0));
    if (uTidal > 0.5) g.wind = normalize(uSubstellar - p * dot(p, uSubstellar) + east * 0.2 + 1e-4);
  }
  vec2 lake = vec2(0.0);
  float delta = 0.0, landW = 0.0;
  if (uStage == 1) {
    g.seaLevel = uSeaLevel;
    vec3 pc = normalize(p + 0.0045 * twarp(p, 70.0, 3, uSeed + 18u));
    vec4 ha = cubeBicubic(uHydroA, p, uHydroSize);
    vec4 hb = texture(uHydroB, pc);
    delta = ha.x; landW = ha.w;
    lake = cubeBicubic(uHydroA, normalize(p + 0.0075 * twarp(p, 75.0, 3, uSeed + 20u) * 2.0 + 0.0025 * twarp(p, 240.0, 2, uSeed + 23u)), uHydroSize).yz;
    g.temperature = hb.x; g.moisture = hb.y; g.flow = hb.z; g.playa = hb.w;
    vec4 bs = cubeBicubic(uBaseSurf, p, uHydroSize);
    g.hBase = bs.x; g.slope = bs.yzw - p * dot(bs.yzw, p);
    g.river = BAKE_LOD(uRiver, uRiverWin, riverWarp(p, uSeed), 0.0);
  }

  Terrain t;
  t.h = 0.0; t.mountain = 0.0; t.volcanic = 0.0; t.ejecta = 0.0; t.plains = 0.0; t.sand = 0.0; t.dune = 0.5; t.strata = 0.0;
  t.ice = 0.0; t.heat = 0.0; t.water = 0.0; t.depth = 0.0; t.salt = 0.0; t.reef = 0.0; t.lineae = 0.0; t.ridge = 0.5; t.canyon = 0.0;
  t.custom = vec4(0.0);
  float cd;
#ifdef HAS_CONTINENTS
  baseContinents(g, t, cd);
#else
  baseRocky(g, t, cd);
#endif
  g.crust = cd;
#ifdef HAS_TECTONICS
  tectonics(g, t, cd);
#endif
#ifdef HAS_VOLCANOES
  volcanoes(g, t);
#endif
#ifdef HAS_MESAS
  mesas(g, t);
#endif
#ifdef HAS_CRATERS
  {
    float rel = 0.0, ej = 0.0;
    listCraters(g, 0, rel, ej);
    t.h += rel;
    mareFill(g, t);
    float rel2 = 0.0;
    cellCraters(g, 1.0 - 0.86 * t.plains, rel2, ej);
    listCraters(g, 1, rel2, ej);
    t.h += rel2;
    t.ejecta = saturate(ej);
    t.mountain = max(t.mountain, saturate(abs(rel2) * 2.0));
  }
#endif
#ifdef HAS_RIFTS
  rifts(g, t);
#endif
#ifdef HAS_ICESHELL
  iceShell(g, t);
#endif
#ifdef HAS_CONVECTION
  convection(g, t);
#endif
#ifdef HAS_LAVA
  lavaCrust(g, t);
#endif
  if (uCont.w != 0.0) t.h -= uCont.w * smoothstep(0.5, 0.92, abs(p.y) + 0.12 * tfbm(g.q, 4.0, 4, 0.55, uSeed + 19u));

  if (uStage == 1) {
#ifdef HAS_LANDFORMS
    float noiseH = t.h;
#endif
    t.h += delta - uSeaLevel;
#ifdef HAS_LANDFORMS${LANDFORM_BLEND}
#endif
    if (uMesa.w > 0.0) t.strata = max(t.strata, uMesa.w * smoothstep(1.0, 5.0, length(g.slope)) * smoothstep(0.004, 0.03, t.h));
    gullyErosion(g, t);
    glaciers(g, t);
#ifdef HAS_DUNES
    dunes(g, t);
#endif
    saltFlats(g, t);
    atolls(g, t);
    lakes(g, t, lake, p);
#ifdef HAS_RIVERS
    rivers(g, t);
#endif
  }
  featuresElevation(t, g);
  if (uStage == 1) {
#ifdef HAS_LAVA
    if (uLava.z > 0.5 && t.h < 0.0) lavaSea(g, t, -t.h);
#endif
    seaIce(g, t);
    // never leave stray sub-sea-level pits on dry ground without an ocean: keep them (basins) but clamp extremes
    t.h = clamp(t.h, -1.9, 1.9);
  }
  oHeight = vec4(t.h, 0.0, 0.0, 1.0);
  oA = saturate4(vec4(t.mountain, t.volcanic, t.ejecta, t.plains));
  oB = saturate4(vec4(t.sand, t.dune, t.strata, t.ice));
  oC = saturate4(vec4(t.heat, t.water, t.depth, t.salt));
  oD = saturate4(vec4(t.reef, t.lineae, t.ridge, t.canyon));
  oE = saturate4(t.custom);
}
`;

  /** landforms (uplift-built ranges and valleys, hydrology.js) are on for this spec */
  T.landformsOn = (spec) => { const l = spec.hydrology.erosion && spec.hydrology.erosion.landforms; return !!(l && l.amount > 0); };

  /** Which elevation modules a spec needs (also used as shader #defines). Derived from the spec alone so the
   *  shaders can compile while the CPU layout is built. */
  T.elevationModules = function (spec) {
    const tp = spec.terrain, vp = tp.volcanoes;
    const tec = !!tp.tectonics.enabled;
    return {
      HAS_TEC_TEXTURE: !!(tp.continents.enabled || tec),
      HAS_CONTINENTS: !!tp.continents.enabled,
      HAS_TECTONICS: tec,
      HAS_VOLCANOES: vp.hotspots > 0 || (tec && vp.arcs > 0) || vp.count > 0 || vp.shields > 0,
      HAS_CRATERS: tp.craters.density > 0 || tp.craters.basins > 0,
      HAS_MESAS: tp.canyons.mesas > 0 || tp.canyons.terraces > 0,
      HAS_RIFTS: tp.canyons.rifts > 0,
      HAS_ICESHELL: !!tp.iceShell.enabled,
      HAS_CONVECTION: !!tp.convection.enabled,
      HAS_LAVA: !!tp.lava.enabled,
      HAS_DUNES: tp.dunes.coverage > 0,
      HAS_RIVERS: !!(spec.hydrology.enabled && spec.hydrology.rivers.enabled),
      HAS_LANDFORMS: !!(spec.hydrology.enabled && T.landformsOn(spec)),
    };
  };

  T.elevationSource = function (modules, featureCode) {
    const m = modules;
    let src = ELEV_HEAD + `
vec4 saturate4(vec4 x) { return clamp(x, 0.0, 1.0); }
` + ELEV_PHACELLE;
    src += m.HAS_CONTINENTS ? ELEV_CONTINENTS : ELEV_ROCKY;
    if (m.HAS_TECTONICS) src += ELEV_TECTONICS;
    if (m.HAS_VOLCANOES) src += ELEV_VOLCANO;
    if (m.HAS_MESAS) src += ELEV_MESAS;
    if (m.HAS_CRATERS) {
      if (m.HAS_CONTINENTS) src += 'float rockyBroad(vec3 d) { return tfbm(d, 1.3, 5, 0.55, uSeed + 51u) * 0.4; }\n';
      src += ELEV_CRATERS;
    }
    if (m.HAS_RIFTS) src += ELEV_RIFTS;
    if (m.HAS_ICESHELL) src += ELEV_ICESHELL;
    if (m.HAS_CONVECTION) src += ELEV_CONVECTION;
    if (m.HAS_LAVA) src += ELEV_LAVA;
    src += ELEV_HYDRO;
    src += ELEV_WATER;
    if (m.HAS_DUNES) src += ELEV_DUNES;
    else src += 'uniform vec4 uDune;\n' + ELEV_SALT_ONLY;
    src += featureCode + ELEV_MAIN;
    return src;
  };

  const ELEV_SALT_ONLY = ELEV_DUNES.slice(ELEV_DUNES.indexOf('void saltFlats'));

  // ------------------------------------------------------------------------------------ the elevation as a pass chain
  // One program with every feature is far too large for slow shader compilers (Direct3D's FXC, which Windows browsers
  // use, took minutes over it). The same code runs as a chain of passes per tile (WS.core.Passes.Chain):
  //   geo-a, geo-b  the context of the point (Geo), computed once, into a float32 array texture (geo-b: final stage only)
  //   step 1..n     the statements of the old main() in their order, as many per pass as the compile budget allows;
  //                 each reads the terrain state the step before left (float32: the values cross unchanged)
  //   the last step writes the six maps exactly as before.
  const GEO_LAYERS = 9, STATE_LAYERS = 6;
  const CHAIN_IO = `
uniform sampler2DArray uGeoS, uStateS;
uniform ivec2 uStateOrigin;
vec4 chainGeo(int l) { return texelFetch(uGeoS, ivec3(ivec2(gl_FragCoord.xy) - uStateOrigin, l), 0); }
vec4 chainState(int l) { return texelFetch(uStateS, ivec3(ivec2(gl_FragCoord.xy) - uStateOrigin, l), 0); }
`;
  const PLATE_WARP = `
#ifdef HAS_TEC_TEXTURE
uniform float uPlateWarp;
#endif
#ifdef HAS_LANDFORMS
uniform samplerCube uLand, uElevLow;
uniform vec4 uLandform;
#endif
`;
  // geo-a: the warped direction, the plate fields, the latitude climate and the wind (the head of the old main)
  const GEO_A = `
void main() {
  vec3 p = cubeDir(uFace, BAKE_PIXEL / uFaceSize);
  Geo g;
  g.p = p; g.lat = p.y; g.footprint = uFootprint; g.stage = uStage;
  g.q = normalize(p + uWarp * (0.2 * twarp(p, 1.8, 3, uSeed + 11u) + 0.07 * twarp(p, 5.5, 3, uSeed + 12u) + 0.022 * twarp(p, 17.0, 3, uSeed + 13u)));
  g.crust = 0.2; g.convergent = 10.0; g.convSide = 0.0; g.convRate = 0.0; g.collision = 0.0; g.divergent = 10.0; g.divRate = 0.0;
  g.transformD = 10.0; g.plate = 0.0; g.orogen = 10.0; g.seaAge = 0.6;
#ifdef HAS_TEC_TEXTURE
  {
    vec3 meander = 0.075 * twarp(p, 2.6, 4, uSeed + 14u) + 0.028 * twarp(p, 9.0, 4, uSeed + 15u) + 0.008 * twarp(p, 31.0, 3, uSeed + 16u);
    vec3 tw = normalize(p + uWarp * uPlateWarp * meander);
    vec4 a = cubeBicubic(uTec0, tw, uTecSize), b = cubeBicubic(uTec1, tw, uTecSize), c = cubeBicubic(uTec2, tw, uTecSize);
    g.crust = a.x; g.convergent = a.y; g.convSide = a.z; g.convRate = a.w;
    g.divergent = b.x; g.divRate = b.y; g.transformD = b.z; g.collision = b.w;
    g.orogen = c.x; g.plate = c.y; g.seaAge = saturate(c.z + 0.25 * tfbm(p, 8.0, 4, 0.55, uSeed + 17u));
    if (uPlateWarp != 1.0) {   // continents and ancient belts do not move with the plate borders
      vec3 tc = normalize(p + uWarp * meander);
      g.crust = cubeBicubic(uTec0, tc, uTecSize).x; g.orogen = cubeBicubic(uTec2, tc, uTecSize).x;
    }
  }
#endif
  // climate: latitude estimate in stage 0, simulated fields in stage 1
  vec3 east, north; tangentFrame(p, east, north);
  float latw = uTidal > 0.5 ? 1.0 - smoothstep(-0.35, 1.0, dot(p, uSubstellar)) : pow(abs(p.y), 2.2);
  g.temperature = mix(uClimate.x, uClimate.y, latw);
  {
    float a = abs(asin(clamp(p.y, -1.0, 1.0)));
    float u = a < 0.52 ? -1.0 : (a < 1.05 ? 1.0 : -0.7);
    u = mix(mix(-1.0, 1.0, smoothstep(0.42, 0.62, a)), -0.7, smoothstep(0.95, 1.15, a));
    g.wind = normalize(east * u + north * mix(-0.45, 0.3, smoothstep(0.42, 0.62, a)) * clamp(p.y * 6.0, -1.0, 1.0));
    if (uTidal > 0.5) g.wind = normalize(uSubstellar - p * dot(p, uSubstellar) + east * 0.2 + 1e-4);
  }
  oHeight = vec4(g.q, g.crust);
  oA = vec4(g.convergent, g.convSide, g.convRate, g.collision);
  oB = vec4(g.divergent, g.divRate, g.transformD, g.plate);
  oC = vec4(g.orogen, g.seaAge, g.temperature, 0.0);
  oD = vec4(g.wind, 0.0);
}
`;
  // geo-b (final stage): the hydrology, the coarse elevation and the river raster at the point
  const GEO_B = `
void main() {
  vec3 p = cubeDir(uFace, BAKE_PIXEL / uFaceSize);
  vec3 pc = normalize(p + 0.0045 * twarp(p, 70.0, 3, uSeed + 18u));
  vec4 ha = cubeBicubic(uHydroA, p, uHydroSize);
  vec4 hb = texture(uHydroB, pc);
  float delta = ha.x;
  vec2 lake = cubeBicubic(uHydroA, normalize(p + 0.0075 * twarp(p, 75.0, 3, uSeed + 20u) * 2.0 + 0.0025 * twarp(p, 240.0, 2, uSeed + 23u)), uHydroSize).yz;
  vec4 bs = cubeBicubic(uBaseSurf, p, uHydroSize);
  vec3 slope = bs.yzw - p * dot(bs.yzw, p);
  vec4 river = BAKE_LOD(uRiver, uRiverWin, riverWarp(p, uSeed), 0.0);
  oHeight = hb;
  oA = river;
  oB = vec4(bs.x, slope);
  oC = vec4(delta, lake, ha.w);   // w: weight of the river-built ranges
}
`;
  const STEP_LOAD = `
  vec3 p = cubeDir(uFace, BAKE_PIXEL / uFaceSize);
  Geo g;
  g.p = p; g.lat = p.y; g.footprint = uFootprint; g.stage = uStage;
  vec4 G0 = chainGeo(0), G1 = chainGeo(1), G2 = chainGeo(2), G3 = chainGeo(3), G4 = chainGeo(4);
  g.q = G0.xyz; g.crust = G0.w;
  g.convergent = G1.x; g.convSide = G1.y; g.convRate = G1.z; g.collision = G1.w;
  g.divergent = G2.x; g.divRate = G2.y; g.transformD = G2.z; g.plate = G2.w;
  g.orogen = G3.x; g.seaAge = G3.y; g.temperature = G3.z;
  g.wind = G4.xyz;
  g.moisture = 0.5; g.flow = 0.0; g.playa = 0.0; g.river = vec4(0.0); g.hBase = 0.0; g.slope = vec3(0.0); g.seaLevel = 0.0;
  vec2 lake = vec2(0.0);
  float delta = 0.0, landW = 0.0;
  if (uStage == 1) {
    g.seaLevel = uSeaLevel;
    vec4 G5 = chainGeo(5), G6 = chainGeo(6), G7 = chainGeo(7), G8 = chainGeo(8);
    g.temperature = G5.x; g.moisture = G5.y; g.flow = G5.z; g.playa = G5.w;
    g.river = G6;
    g.hBase = G7.x; g.slope = G7.yzw;
    delta = G8.x; lake = G8.yz; landW = G8.w;
  }
  Terrain t;
  float cd;
`;
  const STATE_INIT = `
  t.h = 0.0; t.mountain = 0.0; t.volcanic = 0.0; t.ejecta = 0.0; t.plains = 0.0; t.sand = 0.0; t.dune = 0.5; t.strata = 0.0;
  t.ice = 0.0; t.heat = 0.0; t.water = 0.0; t.depth = 0.0; t.salt = 0.0; t.reef = 0.0; t.lineae = 0.0; t.ridge = 0.5; t.canyon = 0.0;
  t.custom = vec4(0.0);
`;
  const STATE_READ = `
  {
    vec4 S0 = chainState(0), S1 = chainState(1), S2 = chainState(2), S3 = chainState(3), S4 = chainState(4);
    t.h = S0.x; cd = S0.y; g.crust = cd;
    t.mountain = S1.x; t.volcanic = S1.y; t.ejecta = S1.z; t.plains = S1.w;
    t.sand = S2.x; t.dune = S2.y; t.strata = S2.z; t.ice = S2.w;
    t.heat = S3.x; t.water = S3.y; t.depth = S3.z; t.salt = S3.w;
    t.reef = S4.x; t.lineae = S4.y; t.ridge = S4.z; t.canyon = S4.w;
    t.custom = chainState(5);
  }
`;
  const STATE_WRITE = `
  oHeight = vec4(t.h, cd, 0.0, 0.0);
  oA = vec4(t.mountain, t.volcanic, t.ejecta, t.plains);
  oB = vec4(t.sand, t.dune, t.strata, t.ice);
  oC = vec4(t.heat, t.water, t.depth, t.salt);
  oD = vec4(t.reef, t.lineae, t.ridge, t.canyon);
  oE = t.custom;
`;
  const FINAL_WRITE = `
  oHeight = vec4(t.h, 0.0, 0.0, 1.0);
  oA = saturate4(vec4(t.mountain, t.volcanic, t.ejecta, t.plains));
  oB = saturate4(vec4(t.sand, t.dune, t.strata, t.ice));
  oC = saturate4(vec4(t.heat, t.water, t.depth, t.salt));
  oD = saturate4(vec4(t.reef, t.lineae, t.ridge, t.canyon));
  oE = saturate4(t.custom);
`;
  /** the statements of the old main(), in order; `final`: only in the final stage (uStage 1) */
  function elevationOps(m) {
    const ops = [{ id: 'base', code: `${m.HAS_CONTINENTS ? 'baseContinents(g, t, cd);' : 'baseRocky(g, t, cd);'}\n  g.crust = cd;` }];
    if (m.HAS_TECTONICS) ops.push({ id: 'tectonics', code: 'tectonics(g, t, cd);' });
    if (m.HAS_VOLCANOES) ops.push({ id: 'volcanoes', code: 'volcanoes(g, t);' });
    if (m.HAS_MESAS) ops.push({ id: 'mesas', code: 'mesas(g, t);' });
    if (m.HAS_CRATERS) ops.push({ id: 'craters', code: `{
    float rel = 0.0, ej = 0.0;
    listCraters(g, 0, rel, ej);
    t.h += rel;
    mareFill(g, t);
    float rel2 = 0.0;
    cellCraters(g, 1.0 - 0.86 * t.plains, rel2, ej);
    listCraters(g, 1, rel2, ej);
    t.h += rel2;
    t.ejecta = saturate(ej);
    t.mountain = max(t.mountain, saturate(abs(rel2) * 2.0));
  }` });
    if (m.HAS_RIFTS) ops.push({ id: 'rifts', code: 'rifts(g, t);' });
    if (m.HAS_ICESHELL) ops.push({ id: 'iceshell', code: 'iceShell(g, t);' });
    if (m.HAS_CONVECTION) ops.push({ id: 'convection', code: 'convection(g, t);' });
    if (m.HAS_LAVA) ops.push({ id: 'lava', code: 'lavaCrust(g, t);' });
    ops.push({ id: 'polar', code: 'if (uCont.w != 0.0) t.h -= uCont.w * smoothstep(0.5, 0.92, abs(p.y) + 0.12 * tfbm(g.q, 4.0, 4, 0.55, uSeed + 19u));' });
    ops.push({ id: 'gullies', final: true, code: `${m.HAS_LANDFORMS ? 'float noiseH = t.h;\n    ' : ''}t.h += delta - uSeaLevel;${m.HAS_LANDFORMS ? LANDFORM_BLEND : ''}
    if (uMesa.w > 0.0) t.strata = max(t.strata, uMesa.w * smoothstep(1.0, 5.0, length(g.slope)) * smoothstep(0.004, 0.03, t.h));
    gullyErosion(g, t);` });
    ops.push({ id: 'glaciers', final: true, code: 'glaciers(g, t);' });
    if (m.HAS_DUNES) ops.push({ id: 'dunes', final: true, code: 'dunes(g, t);' });
    ops.push({ id: 'salt', final: true, code: 'saltFlats(g, t);' });
    ops.push({ id: 'atolls', final: true, code: 'atolls(g, t);' });
    ops.push({ id: 'lakes', final: true, code: 'lakes(g, t, lake, p);' });
    if (m.HAS_RIVERS) ops.push({ id: 'rivers', final: true, code: 'rivers(g, t);' });
    ops.push({ id: 'features', code: 'featuresElevation(t, g);' });
    if (m.HAS_LAVA) ops.push({ id: 'lavasea', final: true, code: 'if (uLava.z > 0.5 && t.h < 0.0) lavaSea(g, t, -t.h);' });
    ops.push({ id: 'seaice', final: true, code: 'seaIce(g, t);' });
    // never leave stray sub-sea-level pits on dry ground without an ocean: keep them (basins) but clamp extremes
    ops.push({ id: 'clamp', final: true, code: 't.h = clamp(t.h, -1.9, 1.9);' });
    return ops;
  }
  const opCode = (op) => (op.final ? `  if (uStage == 1) {\n    ${op.code}\n  }\n` : `  ${op.code}\n`);
  const stepMain = (ops, first, last) => 'void main() {\n' + STEP_LOAD + (first ? STATE_INIT : STATE_READ) + ops.map(opCode).join('') + (last ? FINAL_WRITE : STATE_WRITE) + '}\n';
  const chainCache = new Map();

  /**
   * The elevation bake as a chain of passes (see above), each under the compile budget of WS.core.shaderCost.
   * Returns { passes: [{ id, name, fs, defines, writes, layers, finalStage }], geoLayers, stateLayers }; the program
   * sources depend on the modules and the feature code only, so the plan is cached.
   */
  T.elevationChain = function (modules, featureCode, defines = {}) {
    const key = JSON.stringify([modules, defines]) + '\u0000' + featureCode;
    if (chainCache.has(key)) return chainCache.get(key);
    const SC = WS.core.shaderCost;
    const body = T.elevationSource(modules, featureCode).replace(ELEV_MAIN, '') + CHAIN_IO + PLATE_WARP;
    const scratch = { ...modules, ...defines, CHAIN_SCRATCH: true };
    const last = { ...modules, ...defines };
    const ops = elevationOps(modules);
    // the size of every statement once inlined, from one analysis: each becomes a function of the context it uses
    const probe = body + ops.map((op, i) => `void chainOp${i}(Geo g, Terrain t, float cd, vec2 lake, float delta, float landW, vec3 p) {\n${opCode(op)}}\n`).join('') + stepMain([], false, false);
    const est = SC.estimate(SC.sourceOf(probe, scratch));
    const overhead = est.tokens;       // load, store and the helpers every step has
    const budget = Math.round(SC.BUDGET.max * 0.7);
    const steps = [];
    let cur = [], size = overhead;
    ops.forEach((op, i) => {
      const c = est.inlined(`chainOp${i}`);
      if (cur.length && size + c > budget) { steps.push(cur); cur = []; size = overhead; }
      cur.push(op);
      size += c;
    });
    if (cur.length) steps.push(cur);
    const tag = defines.TILED ? '-tiled' : '';
    const passes = [
      { id: 'elev-geo-a', name: 'terra-elevation-geo' + tag, fs: body + GEO_A, defines: scratch, writes: 'geo', layers: [0, 1, 2, 3, 4] },
      { id: 'elev-geo-b', name: 'terra-elevation-hydro' + tag, fs: body + GEO_B, defines: scratch, writes: 'geo', layers: [5, 6, 7, 8], when: (u) => u.uStage === 1 },
      ...steps.map((s, k) => {
        const isLast = k === steps.length - 1;
        return {
          id: `elev-step-${k}`, name: `terra-elevation-${s.map((o) => o.id).join('-')}${tag}`,
          fs: body + stepMain(s, k === 0, isLast), defines: isLast ? last : scratch,
          writes: isLast ? 'final' : 'state', layers: isLast ? null : [0, 1, 2, 3, 4, 5],
        };
      }),
    ];
    const plan = { passes, geoLayers: GEO_LAYERS, stateLayers: STATE_LAYERS };
    chainCache.set(key, plan);
    return plan;
  };

  /** Uniform values of the elevation program (textures are added by the baker). */
  T.elevationUniforms = function (spec, layout) {
    const tp = spec.terrain, cl = spec.climate, s = layout.starts, c = layout.counts;
    const rp = spec.hydrology.rivers;
    const depthRef = Number.isFinite(rp.depthRef) && rp.depthRef > 0 ? rp.depthRef : rp.depth;
    const dichoRng = WS.core.rng.create((spec.noiseSeed ^ 0xd1c0) >>> 0);
    const cell = Math.max(0.012, tp.craters.maxRadius / 0.3);
    return {
      uSeed: spec.noiseSeed >>> 0,
      uCorners: 8,
      uWarp: tp.warp,
      uTecSize: layout.size,
      uClimate: [cl.equatorTemp, cl.poleTemp, cl.lapseRate, cl.humidity],
      uSubstellar: [1, 0, 0], uTidal: spec.display.tidallyLocked ? 1 : 0,
      uCont: [tp.continents.coast, tp.continents.shelf, tp.relief.oceanDepth, tp.relief.polarBias],
      uIslands: spec.ocean.enabled ? [tp.islands.density, tp.islands.archipelago] : [0, 0],
      uRelief: [tp.relief.hills, tp.relief.highlands, tp.relief.dichotomy, tp.relief.roughness],
      uDichoAxis: dichoRng.unitVector(),
      uTecA: [tp.tectonics.mountains, tp.tectonics.trenches, tp.tectonics.rifts, tp.tectonics.ridges],
      uTecB: [tp.tectonics.oldOrogens, tp.tectonics.plateaus, tp.mountains.sharpness, tp.mountains.height],
      uTransforms: tp.tectonics.transforms ?? 1,
      uTecW: ((t) => [t.mountainWidth, t.trenchWidth, t.riftWidth, t.ridgeWidth])(T.tectonicParams(spec)),
      uPlateWarp: T.tectonicParams(spec).warp,
      uVolcanoStart: s.volcano, uVolcanoCount: c.volcano, uActivity: tp.volcanoes.activity,
      uCraterStart: s.crater, uCraterCount: c.crater,
      uCraterP: [tp.craters.density, cell, tp.craters.depth, tp.craters.degradation],
      uCraterQ: [tp.craters.mare, tp.craters.rays, 0.017, 1],
      uLineaStart: s.linea, uLineaCount: c.linea,
      uIce: [tp.iceShell.ridgeHeight, tp.iceShell.chaos, tp.iceShell.fractures, 0],
      uBasinStart: s.basin, uBasinCount: c.basin,
      uConv: [26 / Math.max(0.2, tp.convection.scale), -0.12, 1, 0],
      uRiftStart: s.rift, uRiftCount: c.rift,
      uRiftSand: spec.surface.regolith > 0.5 || tp.dunes.coverage <= 0 ? 0 : 1,
      uMesa: [tp.canyons.mesas, tp.canyons.terraces, 0.045, tp.canyons.strata],
      uLava: [tp.lava.fissures, tp.lava.plates, tp.lava.enabled && tp.lava.seas > 0 ? 1 : 0, tp.lava.temperature],
      uMount: [tp.mountains.erosion, rp.depth, tp.canyons.strength, rp.liquid ? 1 : 0],
      uGlac: [tp.glaciers.amount, tp.glaciers.fjords, spec.surface.seaIce, 0],
      uOceanOn: spec.ocean.enabled ? 1 : 0,
      uRiverDepthScale: depthRef > 0 ? rp.depth / depthRef : 1,
      uDune: [tp.dunes.coverage, tp.dunes.scale, tp.dunes.height, tp.dunes.global],
      uDuneType: { auto: 0, linear: 1, transverse: 2, barchan: 3, star: 4 }[tp.dunes.type] || 0,
      uSalt: tp.saltFlats.coverage,
      uAtollStart: s.atoll, uAtollCount: c.atoll,
      uReef: [spec.surface.reefs, spec.hydrology.lakes.enabled ? 1 : 0, tp.lava.seas, spec.surface.sediment],
      uLakePolar: spec.hydrology.lakes.polar || 0,
    };
  };
})();
