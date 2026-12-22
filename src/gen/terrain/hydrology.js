// CPU planet physics on a cube-sphere grid, run in a Web Worker:
//   sea level from an area-weighted elevation quantile, climate (temperature, wind-driven moisture with rain
//   shadows), priority-flood depression filling (Barnes et al. 2014, bucket queue), steepest-descent drainage,
//   implicit stream-power erosion (Braun & Willett 2013) with uplift, thermal erosion, lakes and rivers.
// Contract: docs/ARCHITECTURE.md section 4.4.  Everything inside hydrologyCore() is self-contained (it is
// serialised into the worker), so it must not reference anything outside its own body.
(function () {
  'use strict';
  const WS = window.WS;
  WS.gen.terrain = WS.gen.terrain || {};

  function hydrologyCore() {
    const D2R = Math.PI / 180;
    const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
    const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
    const lerp = (a, b, t) => a + (b - a) * t;

    function dirOf(face, s, t) {
      const u = s * 2 - 1, v = t * 2 - 1;
      let x, y, z;
      switch (face) {
        case 0: x = 1; y = -v; z = -u; break;
        case 1: x = -1; y = -v; z = u; break;
        case 2: x = u; y = 1; z = v; break;
        case 3: x = u; y = -1; z = -v; break;
        case 4: x = u; y = -v; z = 1; break;
        default: x = -u; y = -v; z = -1;
      }
      const l = Math.sqrt(x * x + y * y + z * z);
      return [x / l, y / l, z / l];
    }
    function cellOf(x, y, z, N) {
      const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
      let f, u, v, m;
      if (ax >= ay && ax >= az) { f = x > 0 ? 0 : 1; m = ax; u = x > 0 ? -z : z; v = -y; }
      else if (ay >= az) { f = y > 0 ? 2 : 3; m = ay; u = x; v = y > 0 ? z : -z; }
      else { f = z > 0 ? 4 : 5; m = az; u = z > 0 ? x : -x; v = -y; }
      const i = clamp(Math.floor((u / m + 1) * 0.5 * N), 0, N - 1);
      const j = clamp(Math.floor((v / m + 1) * 0.5 * N), 0, N - 1);
      return f * N * N + j * N + i;
    }

    const gridCache = new Map();
    function grid(N) {
      if (gridCache.has(N)) return gridCache.get(N);
      const n = 6 * N * N;
      const dirs = new Float32Array(n * 3), area = new Float32Array(n), nb = new Int32Array(n * 8), dist = new Float32Array(n * 8);
      const OFF = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
      for (let f = 0; f < 6; f++) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const c = f * N * N + j * N + i;
        const d = dirOf(f, (i + 0.5) / N, (j + 0.5) / N);
        dirs[c * 3] = d[0]; dirs[c * 3 + 1] = d[1]; dirs[c * 3 + 2] = d[2];
        const u = ((i + 0.5) / N) * 2 - 1, v = ((j + 0.5) / N) * 2 - 1;
        area[c] = (4 / (N * N)) / Math.pow(1 + u * u + v * v, 1.5);
      }
      for (let f = 0; f < 6; f++) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const c = f * N * N + j * N + i;
        for (let k = 0; k < 8; k++) {
          const x = i + OFF[k][0], y = j + OFF[k][1];
          let m;
          if (x >= 0 && x < N && y >= 0 && y < N) m = f * N * N + y * N + x;
          else { const d = dirOf(f, (x + 0.5) / N, (y + 0.5) / N); m = cellOf(d[0], d[1], d[2], N); }
          nb[c * 8 + k] = m;
          const dx = dirs[c * 3] - dirs[m * 3], dy = dirs[c * 3 + 1] - dirs[m * 3 + 1], dz = dirs[c * 3 + 2] - dirs[m * 3 + 2];
          dist[c * 8 + k] = Math.max(1e-5, Math.sqrt(dx * dx + dy * dy + dz * dz));
        }
      }
      const g = { N, n, dirs, area, nb, dist };
      gridCache.set(N, g);
      return g;
    }

    function hash(i, s) {
      let h = Math.imul((i | 0) ^ (s | 0), 0x27d4eb2d);
      h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
      h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
      return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    }
    function vnoise(x, y, z, seed) {
      const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
      const xf = x - xi, yf = y - yi, zf = z - zi;
      const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
      const h = (a, b, c) => hash((a * 73856093) ^ (b * 19349663) ^ (c * 83492791), seed) * 2 - 1;
      return lerp(
        lerp(lerp(h(xi, yi, zi), h(xi + 1, yi, zi), u), lerp(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u), v),
        lerp(lerp(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u), lerp(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u), v), w);
    }
    const fbm3 = (x, y, z, oct, seed) => { let s = 0, a = 0.5, f = 1; for (let o = 0; o < oct; o++) { s += a * vnoise(x * f, y * f, z * f, seed + o * 17); a *= 0.5; f *= 2.03; } return s; };

    // area-weighted quantile of an elevation field
    function quantile(g, h, q) {
      let lo = Infinity, hi = -Infinity;
      for (let c = 0; c < g.n; c++) { const v = h[c]; if (v < lo) lo = v; if (v > hi) hi = v; }
      if (hi - lo < 1e-9) return lo;
      const B = 4096, hist = new Float64Array(B);
      let total = 0;
      for (let c = 0; c < g.n; c++) { hist[Math.min(B - 1, ((h[c] - lo) / (hi - lo) * B) | 0)] += g.area[c]; total += g.area[c]; }
      let acc = 0;
      for (let b = 0; b < B; b++) {
        if (acc + hist[b] >= q * total) return lo + ((b + (q * total - acc) / (hist[b] || 1)) / B) * (hi - lo);
        acc += hist[b];
      }
      return hi;
    }

    function blur(g, field, iterations) {
      let a = field, b = new Float32Array(g.n);
      for (let it = 0; it < iterations; it++) {
        for (let c = 0; c < g.n; c++) {
          let s = a[c] * 2;
          for (let k = 0; k < 4; k++) s += a[g.nb[c * 8 + k]];
          b[c] = s / 6;
        }
        const t = a; a = b; b = t;
      }
      if (a !== field) field.set(a);
      return field;
    }

    function bilinear(gSrc, src, d) {
      const x = d[0], y = d[1], z = d[2], N = gSrc.N;
      const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
      let f, u, v, m;
      if (ax >= ay && ax >= az) { f = x > 0 ? 0 : 1; m = ax; u = x > 0 ? -z : z; v = -y; }
      else if (ay >= az) { f = y > 0 ? 2 : 3; m = ay; u = x; v = y > 0 ? z : -z; }
      else { f = z > 0 ? 4 : 5; m = az; u = z > 0 ? x : -x; v = -y; }
      const px = (u / m + 1) * 0.5 * N - 0.5, py = (v / m + 1) * 0.5 * N - 0.5;
      const i = Math.floor(px), j = Math.floor(py), fx = px - i, fy = py - j;
      const at = (a, b) => {
        if (a >= 0 && a < N && b >= 0 && b < N) return src[f * N * N + b * N + a];
        const dd = dirOf(f, (a + 0.5) / N, (b + 0.5) / N);
        return src[cellOf(dd[0], dd[1], dd[2], N)];
      };
      return lerp(lerp(at(i, j), at(i + 1, j), fx), lerp(at(i, j + 1), at(i + 1, j + 1), fx), fy);
    }

    // ---------------------------------------------------------------- climate
    function temperatureAt(p, d, elevAbove) {
      const c = p.climate;
      let t;
      if (c.tidallyLocked) {
        const cs = d[0] * c.substellar[0] + d[1] * c.substellar[1] + d[2] * c.substellar[2];
        t = lerp(c.poleTemp, c.equatorTemp, Math.pow(sstep(-0.35, 1.0, cs), 1.1));
      } else {
        const s = Math.abs(d[1]);
        const w = clamp(Math.pow(s, 2.2) * (1 - 0.35 * Math.abs(Math.sin(c.axialTilt))) + 0.08 * s, 0, 1);
        t = lerp(c.equatorTemp, c.poleTemp, w);
      }
      t -= c.lapseRate * elevAbove;
      t += c.noise * fbm3(d[0] * 3.1, d[1] * 3.1, d[2] * 3.1, 4, p.seed + 101);
      return t;
    }
    function windAt(p, d, out) {
      const c = p.climate;
      const y = clamp(d[1], -1, 1), lat = Math.asin(y) / D2R;
      let ex = d[2], ez = -d[0]; // east
      const el = Math.hypot(ex, ez) || 1; ex /= el; ez /= el;
      // north = d x east
      const nx = d[1] * ez, ny = d[2] * ex - d[0] * ez, nz = -d[1] * ex;
      if (c.tidallyLocked) {
        const s = c.substellar, cs = d[0] * s[0] + d[1] * s[1] + d[2] * s[2];
        out[0] = s[0] - d[0] * cs + ex * 0.35; out[1] = s[1] - d[1] * cs; out[2] = s[2] - d[2] * cs + ez * 0.35;
      } else {
        const a = Math.abs(lat), hem = lat >= 0 ? 1 : -1;
        const bandJ = 6 * fbm3(d[0] * 2, d[1] * 2, d[2] * 2, 3, p.seed + 55);
        const al = a + bandJ;
        let u, v;
        if (al < 30) { u = -1; v = -0.45 * hem * sstep(0, 12, a); }
        else if (al < 60) { u = 1; v = 0.35 * hem; }
        else { u = -0.7; v = -0.35 * hem; }
        // soften the band transitions
        const k1 = sstep(24, 36, al), k2 = sstep(54, 66, al);
        u = lerp(lerp(-1, 1, k1), -0.7, k2);
        // eddies turn the mean flow, so rain shadows and moisture tongues meander instead of ruling straight lines
        const turn = 1.5 * fbm3(d[0] * 3.3, d[1] * 3.3, d[2] * 3.3, 3, p.seed + 57) + 0.8 * fbm3(d[0] * 8.5, d[1] * 8.5, d[2] * 8.5, 2, p.seed + 58);
        const ct = Math.cos(turn), st = Math.sin(turn), ur = u * ct - v * st;
        v = u * st + v * ct; u = ur;
        out[0] = ex * u + nx * v; out[1] = ny * v; out[2] = ez * u + nz * v;
      }
      const l = Math.hypot(out[0], out[1], out[2]) || 1;
      out[0] /= l; out[1] /= l; out[2] /= l;
      return out;
    }
    // sea: ocean surface (cells below are water sources); datum: lapse-rate reference on dry worlds
    function climate(p, g, h, sea, datum) {
      const rel = (v) => (sea > -1e8 ? Math.max(0, v - sea) : v - datum);
      const c = p.climate;
      const n = g.n;
      // upwind stencil: two best aligned neighbours
      const up = new Int32Array(n * 2), wt = new Float32Array(n);
      const w = [0, 0, 0], d = [0, 0, 0];
      for (let i = 0; i < n; i++) {
        d[0] = g.dirs[i * 3]; d[1] = g.dirs[i * 3 + 1]; d[2] = g.dirs[i * 3 + 2];
        windAt(p, d, w);
        let b1 = -2, b2 = -2, n1 = i, n2 = i;
        for (let k = 0; k < 8; k++) {
          const m = g.nb[i * 8 + k];
          let vx = d[0] - g.dirs[m * 3], vy = d[1] - g.dirs[m * 3 + 1], vz = d[2] - g.dirs[m * 3 + 2];
          const l = Math.hypot(vx, vy, vz) || 1;
          const a = (vx * w[0] + vy * w[1] + vz * w[2]) / l;
          if (a > b1) { b2 = b1; n2 = n1; b1 = a; n1 = m; } else if (a > b2) { b2 = a; n2 = m; }
        }
        up[i * 2] = n1; up[i * 2 + 1] = n2;
        const p1 = Math.pow(Math.max(0, b1), 6) + 1e-4, p2 = Math.pow(Math.max(0, b2), 6) + 1e-4;
        wt[i] = p1 / (p1 + p2);
      }
      const ocean = new Uint8Array(n), evap = new Float32Array(n), height = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        ocean[i] = h[i] < sea ? 1 : 0;
        d[0] = g.dirs[i * 3]; d[1] = g.dirs[i * 3 + 1]; d[2] = g.dirs[i * 3 + 2];
        const t = temperatureAt(p, d, rel(h[i]));
        evap[i] = clamp(0.18 + (t + 5) / 42, 0.04, 1.15);
        height[i] = rel(h[i]);
      }
      let q = new Float32Array(n), q2 = new Float32Array(n);
      for (let i = 0; i < n; i++) q[i] = ocean[i] ? evap[i] : evap[i] * 0.35 * c.humidity;
      const rain = new Float32Array(n);
      const latFactor = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const y = g.dirs[i * 3 + 1];
        let f = 1;
        if (c.tidallyLocked) {
          const s = c.substellar, cs = g.dirs[i * 3] * s[0] + y * s[1] + g.dirs[i * 3 + 2] * s[2];
          f = 1 + 1.6 * Math.exp(-Math.pow(Math.acos(clamp(cs, -1, 1)) / D2R / 28, 2)) - 0.4 * sstep(0.1, -0.4, cs);
        } else {
          // wavy, patchy circulation belts: no latitude stripes; humid worlds have weaker subtropical deserts
          const gx = g.dirs[i * 3], gz = g.dirs[i * 3 + 2];
          const a = Math.abs(Math.asin(clamp(y, -1, 1)) / D2R) + 15 * fbm3(gx * 1.7, y * 1.7, gz * 1.7, 3, p.seed + 77) + 5 * fbm3(gx * 4.3, y * 4.3, gz * 4.3, 3, p.seed + 78);
          // whole sectors of the subtropical belt stay humid (monsoon coasts), others turn into great deserts
          const sector = sstep(-0.16, 0.2, fbm3(gx * 1.25, y * 0.6, gz * 1.25, 3, p.seed + 80));
          const sub = clamp(1.5 - 1.4 * c.humidity, 0.2, 1.1) * clamp(1 + 2.0 * fbm3(gx * 2.6, y * 2.6, gz * 2.6, 3, p.seed + 79), 0.2, 1.6) * (0.2 + 1.35 * sector);
          f = 1 + 1.25 * Math.exp(-Math.pow(a / c.itczWidth, 2)) - sub * Math.exp(-Math.pow((a - 27) / 10, 2))
            + 0.45 * Math.exp(-Math.pow((a - 52) / 12, 2)) - 0.35 * sstep(64, 88, a);
        }
        latFactor[i] = Math.max(0.08, f);
      }
      const iterations = Math.max(20, Math.round(g.N * 0.7 * clamp(c.windStrength, 0.3, 2)));
      for (let it = 0; it < iterations; it++) {
        for (let i = 0; i < n; i++) {
          const a = up[i * 2], b = up[i * 2 + 1], k = wt[i];
          let m = q[a] * k + q[b] * (1 - k);
          if (ocean[i]) { m = m + (evap[i] - m) * 0.22; q2[i] = m; if (it > iterations - 14) rain[i] += m * 0.05 * latFactor[i]; continue; }
          const rise = Math.max(0, height[i] - (height[a] * k + height[b] * (1 - k)));
          const frac = clamp(0.028 * latFactor[i] + rise * c.orographic * 2.2, 0, 0.7);
          const r = m * frac;
          m = m - r + r * 0.55 * c.humidity + 0.006 * c.humidity * latFactor[i];
          q2[i] = m;
          if (it > iterations - 14) rain[i] += m * 0.05 * latFactor[i] + r * 0.6;
        }
        const t = q; q = q2; q2 = t;
      }
      let ref = 0, refA = 0;
      for (let i = 0; i < n; i++) { rain[i] /= 14; if (ocean[i]) { ref += rain[i] * g.area[i]; refA += g.area[i]; } }
      ref = refA > 0.3 ? ref / refA : 0.035;
      const moist = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const x = rain[i] / Math.max(1e-5, ref);
        moist[i] = clamp((1 - Math.exp(-x * 1.25)) * (0.25 + 1.35 * c.humidity), 0, 1);
      }
      blur(g, moist, 3);
      for (let i = 0; i < n; i++) {
        const x = g.dirs[i * 3], y = g.dirs[i * 3 + 1], z = g.dirs[i * 3 + 2];
        moist[i] = clamp(moist[i] + c.noise * (0.018 * fbm3(x * 5.3, y * 5.3, z * 5.3, 4, p.seed + 303) + 0.045 * fbm3(x * 2.4, y * 2.4, z * 2.4, 4, p.seed + 304)), 0, 1);
      }
      return moist;
    }

    // ---------------------------------------------------------------- drainage
    function priorityFlood(g, h, isOutlet, eps) {
      const n = g.n, filled = new Float64Array(n);
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < n; i++) { if (h[i] < lo) lo = h[i]; if (h[i] > hi) hi = h[i]; }
      const B = 1 << 18, scale = (B - 2) / Math.max(1e-6, hi - lo + n * eps);
      const head = new Int32Array(B).fill(-1), tail = new Int32Array(B).fill(-1), next = new Int32Array(n).fill(-1);
      const seen = new Uint8Array(n);
      let cur = B - 1;
      const push = (c, key) => {
        let b = Math.floor((key - lo) * scale);
        b = b < 0 ? 0 : b >= B ? B - 1 : b;
        if (b < cur) cur = b;
        if (head[b] < 0) head[b] = c; else next[tail[b]] = c;
        tail[b] = c;
      };
      for (let i = 0; i < n; i++) if (isOutlet[i]) { filled[i] = h[i]; seen[i] = 1; }
      for (let i = 0; i < n; i++) {
        if (!isOutlet[i]) continue;
        for (let k = 0; k < 8; k++) if (!isOutlet[g.nb[i * 8 + k]]) { push(i, h[i]); break; }
      }
      while (cur < B) {
        const c = head[cur];
        if (c < 0) { cur++; continue; }
        head[cur] = next[c];
        if (head[cur] < 0) tail[cur] = -1;
        next[c] = -1;
        for (let k = 0; k < 8; k++) {
          const m = g.nb[c * 8 + k];
          if (seen[m]) continue;
          seen[m] = 1;
          filled[m] = h[m] > filled[c] + eps ? h[m] : filled[c] + eps;
          push(m, filled[m]);
        }
      }
      for (let i = 0; i < n; i++) if (!seen[i]) filled[i] = h[i];
      return filled;
    }
    function receivers(g, filled, isOutlet, seed) {
      const n = g.n, rec = new Int32Array(n), len = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        rec[i] = i; len[i] = 1;
        if (isOutlet[i]) continue;
        let best = 0;
        for (let k = 0; k < 8; k++) {
          const m = g.nb[i * 8 + k];
          const drop = filled[i] - filled[m];
          if (drop <= 0) continue;
          const s = (drop / g.dist[i * 8 + k]) * (0.55 + 0.9 * hash(i * 8 + k, seed));
          if (s > best) { best = s; rec[i] = m; len[i] = g.dist[i * 8 + k]; }
        }
      }
      return { rec, len };
    }
    // Braun & Willett stack: every node appears after its receiver
    function stackOrder(n, rec) {
      const count = new Int32Array(n + 1);
      for (let i = 0; i < n; i++) if (rec[i] !== i) count[rec[i]]++;
      const start = new Int32Array(n + 1);
      for (let i = 0; i < n; i++) start[i + 1] = start[i] + count[i];
      const fill = start.slice(0, n), donors = new Int32Array(start[n]);
      for (let i = 0; i < n; i++) if (rec[i] !== i) donors[fill[rec[i]]++] = i;
      const order = new Int32Array(n), stack = new Int32Array(n);
      let o = 0;
      for (let r = 0; r < n; r++) {
        if (rec[r] !== r) continue;
        let sp = 0; stack[sp++] = r;
        while (sp) {
          const c = stack[--sp];
          order[o++] = c;
          for (let k = start[c]; k < start[c + 1]; k++) stack[sp++] = donors[k];
        }
      }
      return { order, count: o };
    }
    function accumulate(g, order, count, rec, weight) {
      const A = new Float64Array(g.n);
      for (let i = 0; i < g.n; i++) A[i] = g.area[i] * weight[i];
      for (let k = count - 1; k >= 0; k--) { const c = order[k]; if (rec[c] !== c) A[rec[c]] += A[c]; }
      return A;
    }

    // ---------------------------------------------------------------- landforms (uplift + stream power to steady state)
    // The input relief only sets the large-scale envelope; ranges, valleys and crests are rebuilt by fluvial erosion
    // of an uplift field (Cordonnier et al. 2016), solved to steady state in one upstream pass (Tzathas et al. 2024):
    //   h(c) = h(receiver) + len * P(c) * max(A(c), Ac)^-m,  P = uplift / erodibility,
    // below the channel-head area Ac the ground is a planar threshold hillslope.  The drainage network is recomputed on
    // each new surface, coarse to fine, and P is calibrated so that the smoothed result keeps the smoothed input: the
    // mountain belts stay where the plates put them, their inner structure comes from the river network.
    function down2(gF, f, gC) {   // area average onto the grid of half the size (same face layout)
      const N = gF.N, M = gC.N, out = new Float32Array(gC.n), w = new Float32Array(gC.n);
      for (let fc = 0; fc < 6; fc++) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const c = fc * N * N + j * N + i, d = fc * M * M + (j >> 1) * M + (i >> 1);
        out[d] += f[c] * gF.area[c]; w[d] += gF.area[c];
      }
      for (let i = 0; i < gC.n; i++) out[i] /= w[i] || 1;
      return out;
    }
    function up2(gC, f, gF) {   // bilinear onto the grid of twice the size; face-edge texels go through bilinear()
      const out = new Float32Array(gF.n), d = [0, 0, 0], N = gF.N, M = gC.N;
      for (let fc = 0; fc < 6; fc++) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const c = fc * N * N + j * N + i;
        const px = (i + 0.5) / 2 - 0.5, py = (j + 0.5) / 2 - 0.5;
        if (px >= 0 && py >= 0 && px <= M - 1 && py <= M - 1) {
          const x0 = Math.min(M - 2, Math.floor(px)), y0 = Math.min(M - 2, Math.floor(py)), fx = px - x0, fy = py - y0, b = fc * M * M;
          out[c] = (f[b + y0 * M + x0] * (1 - fx) + f[b + y0 * M + x0 + 1] * fx) * (1 - fy) + (f[b + (y0 + 1) * M + x0] * (1 - fx) + f[b + (y0 + 1) * M + x0 + 1] * fx) * fy;
        } else { d[0] = gF.dirs[c * 3]; d[1] = gF.dirs[c * 3 + 1]; d[2] = gF.dirs[c * 3 + 2]; out[c] = bilinear(gC, f, d); }
      }
      return out;
    }
    // wide Gaussian-like smoothing: blur on a grid `levels` halvings coarser, then back
    function smoothWide(gs, f, levels, iters) {
      let a = f;
      for (let l = 0; l < levels; l++) a = down2(gs[l], a, gs[l + 1]);
      blur(gs[levels], a, iters);
      for (let l = levels; l > 0; l--) a = up2(gs[l], a, gs[l - 1]);
      return a;
    }
    function landforms(g, h0, sea, isOutlet, rainW, p) {
      const L = p.erosion.landforms, m = L.m;
      // pyramid: g, g/2, ... down to >= 64 per face
      const gs = [g];
      while (gs[gs.length - 1].N % 2 === 0 && gs[gs.length - 1].N / 2 >= 64 && gs.length < 4) gs.push(grid(gs[gs.length - 1].N / 2));
      const top = gs.length - 1, envLevel = Math.min(top, 2);
      const envIters = Math.max(2, Math.round(L.envelope * Math.pow(gs[envLevel].N / 384, 2) * 16));
      // fine-grid inputs and the envelope (smoothed land height above sea)
      const Tf = new Float32Array(g.n);
      for (let i = 0; i < g.n; i++) Tf[i] = isOutlet[i] ? 0 : Math.max(0, h0[i] - sea);
      const T = smoothWide(gs, Tf, envLevel, envIters);
      const lv = [{ g, h0, T, rain: rainW, out: isOutlet }];
      for (let l = 1; l <= top; l++) {
        const a = lv[l - 1], gl = gs[l];
        const oc = down2(a.g, Float32Array.from(a.out), gl), out = new Uint8Array(gl.n);
        for (let i = 0; i < gl.n; i++) out[i] = oc[i] > 0.5 ? 1 : 0;
        lv.push({ g: gl, h0: down2(a.g, a.h0, gl), T: down2(a.g, a.T, gl), rain: down2(a.g, a.rain, gl), out });
      }
      // uneven uplift (smooth, ~300 km): divides wander and valleys capture each other instead of running side by side
      const nl = Math.min(top, 1);
      let tex = new Float32Array(gs[nl].n);
      if (L.texture > 0) {
        const gd = gs[nl].dirs;
        for (let i = 0; i < gs[nl].n; i++) {
          const x = gd[i * 3], y = gd[i * 3 + 1], z = gd[i * 3 + 2];
          tex[i] = Math.exp(L.texture * (1.3 * fbm3(x * 9 * L.texScale, y * 9 * L.texScale, z * 9 * L.texScale, 2, p.seed + 601) + 0.7 * fbm3(x * 23 * L.texScale, y * 23 * L.texScale, z * 23 * L.texScale, 2, p.seed + 602)));
        }
      } else tex.fill(1);
      const texAt = [];
      texAt[nl] = tex;
      for (let l = nl + 1; l <= top; l++) texAt[l] = down2(gs[l - 1], texAt[l - 1], gs[l]);
      for (let l = nl - 1; l >= 0; l--) texAt[l] = up2(gs[l + 1], texAt[l + 1], gs[l]);
      let P = null, hn = null, res = null;
      for (let l = top; l >= 0; l--) {
        const { g: gl, h0: hl, T: Tl, rain, out } = lv[l], n = gl.n;
        const Ac = L.channel * (4 * Math.PI / g.n);     // channel heads in cells of the finest grid, also on coarse levels
        const cellA = 4 * Math.PI / n;
        if (!P) { P = new Float32Array(n); for (let i = 0; i < n; i++) P[i] = out[i] ? 0 : 0.02 * (Tl[i] + L.floor); }
        else { P = up2(lv[l + 1].g, P, gl); hn = up2(lv[l + 1].g, hn, gl); }
        const iters = l === top ? L.iterations : (l === 0 ? L.fine : L.mid);
        let h = hn ? hn : Float32Array.from(hl);
        if (hn) for (let i = 0; i < n; i++) if (out[i]) h[i] = hl[i];
        const next = new Float32Array(n), ones = new Float32Array(n).fill(1);
        for (let k = 0; k < iters; k++) {
          const surf = k === 0 ? priorityFlood(gl, h, out, 1e-7) : h;
          const r = receivers(gl, surf, out, p.seed + 31 * k + 7 * l);
          const s = stackOrder(n, r.rec);
          const A = accumulate(gl, s.order, s.count, r.rec, rain);
          const Ag = accumulate(gl, s.order, s.count, r.rec, ones);
          for (let q = 0; q < s.count; q++) {
            const c = s.order[q], rc = r.rec[c];
            if (out[c]) { next[c] = sea; continue; }
            const a = Ag[c] >= Ac ? Math.max(A[c], Ac * 0.05) : Ac * L.hill * Math.max(0.05, A[c] / Math.max(Ag[c], cellA));
            next[c] = next[rc] + r.len[c] * P[c] * texAt[l][c] * (m === 0.5 ? 1 / Math.sqrt(a) : Math.pow(a, -m));
          }
          // calibrate the uplift on the envelope scale
          const last = l === 0 && k === iters - 1;
          if (!last) {
            const Bh = new Float32Array(n);
            for (let i = 0; i < n; i++) Bh[i] = out[i] ? 0 : next[i] - sea;
            const sm = smoothWide(gs.slice(l), Bh, Math.max(0, envLevel - l), Math.max(2, Math.round(envIters * Math.pow(4, Math.max(0, l - envLevel)))));
            for (let i = 0; i < n; i++) {
              if (out[i]) continue;
              P[i] *= Math.pow(clamp((Tl[i] + 1e-4) / (sm[i] + 1e-4), 0.33, 3), L.gain);
            }
          }
          h = Float32Array.from(next);
          for (let i = 0; i < n; i++) if (out[i]) h[i] = hl[i];
          res = { rec: r.rec, len: r.len, A, Ag, Ac, order: s.order, count: s.count };
        }
        hn = h;
      }
      const Pe = new Float32Array(P.length);
      for (let i = 0; i < P.length; i++) Pe[i] = P[i] * texAt[0][i];
      return Object.assign(res, { h: hn, P: Pe, T });
    }

    // Channel network of the landforms as segments for the GPU (min over cones around each channel):
    // [ax,ay,az,ha, bx,by,bz,hb, Sa,Sb,wa,wb]  heights relative to sea, S = hillslope gradient (terrain units per
    // radian), w = flat floor half-width (radians).  Node positions are smoothed along the network like the rivers.
    function landformSegments(g, lf, sea, ref, isOutlet, mask, p) {
      const n = g.n, L = p.erosion.landforms, { rec, A, Ag, Ac, P, h } = lf;
      const cell = Math.sqrt(4 * Math.PI / n);
      const chan = (i) => !isOutlet[i] && Ag[i] >= Ac;
      const maxDonor = new Int32Array(n).fill(-1);
      for (let i = 0; i < n; i++) { const r = rec[i]; if (r !== i && chan(i) && (maxDonor[r] < 0 || A[i] > A[maxDonor[r]])) maxDonor[r] = i; }
      let pos = Float32Array.from(g.dirs);
      for (let it = 0; it < L.smooth; it++) {
        const nx = Float32Array.from(pos);
        for (let i = 0; i < n; i++) {
          if (!chan(i)) continue;
          const r = rec[i], d = maxDonor[i];
          if (r === i || d < 0 || isOutlet[r]) continue;
          const x = 2 * pos[i * 3] + pos[r * 3] + pos[d * 3], y = 2 * pos[i * 3 + 1] + pos[r * 3 + 1] + pos[d * 3 + 1], z = 2 * pos[i * 3 + 2] + pos[r * 3 + 2] + pos[d * 3 + 2];
          const l = Math.hypot(x, y, z); nx[i * 3] = x / l; nx[i * 3 + 1] = y / l; nx[i * 3 + 2] = z / l;
        }
        pos = nx;
      }
      // glacial valleys on cold ground: wider flat floors, steeper walls (a U instead of a V)
      const ice = new Float32Array(n), dd = [0, 0, 0];
      if (L.glacial > 0) for (let i = 0; i < n; i++) {
        if (isOutlet[i] || !mask[i] || !(Ag[i] >= Ac)) continue;
        dd[0] = g.dirs[i * 3]; dd[1] = g.dirs[i * 3 + 1]; dd[2] = g.dirs[i * 3 + 2];
        ice[i] = L.glacial * sstep(3, -9, temperatureAt(p, dd, Math.max(0, h[i] - sea)));
      }
      const slope = (i) => P[i] * Math.pow(Ac * L.hill * Math.max(0.05, A[i] / Math.max(Ag[i], 1e-12)), -L.m) * (1 + 0.35 * ice[i]);
      const floorW = (i) => L.valleyFloor * (1 + 1.6 * ice[i]) * cell * clamp(Math.log(Math.max(1, A[i] / Ac)) / Math.log(400), 0, 1.6);
      const segs = [];
      for (let i = 0; i < n; i++) {
        if (isOutlet[i] || !mask[i]) continue;
        const r = rec[i];
        if (r === i) continue;
        if (chan(i)) {
          const o = isOutlet[r], b = o ? g.dirs : pos;
          segs.push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2], h[i] - ref, b[r * 3], b[r * 3 + 1], b[r * 3 + 2], (o ? sea : h[r]) - ref,
            slope(i), o ? slope(i) : slope(r), floorW(i), o ? floorW(i) : floorW(r));
        } else if (isOutlet[r]) {   // coast: a point at sea level
          const x = g.dirs[r * 3], y = g.dirs[r * 3 + 1], z = g.dirs[r * 3 + 2];
          segs.push(x, y, z, sea - ref, x, y, z, sea - ref, slope(i), slope(i), 0, 0);
        }
      }
      return new Float32Array(segs);
    }

    function defaults(params) {
      const p = params || {};
      return {
        seed: (p.seed | 0) || 1,
        oceanCoverage: p.oceanCoverage === undefined ? 0.65 : p.oceanCoverage,
        seaLevelBias: p.seaLevelBias || 0,
        erosion: Object.assign({ iterations: 14, strength: 1, thermal: 3, talus: 14, deposition: 0.35, uplift: 1 }, p.erosion, {
          landforms: p.erosion && p.erosion.landforms ? Object.assign({ amount: 1, iterations: 10, mid: 4, fine: 2, m: 0.5, envelope: 4, gain: 0.8, floor: 0.01, channel: 12, smooth: 2, hill: 0.25, valleyFloor: 0.6, lo: 0.02, hi: 0.12, reach: 7, refine: 2, maxGrid: 768, keepBasins: 1, keepRadius: 3, glacial: 1, texture: 0.4, texScale: 2, round: 0.7 }, p.erosion.landforms) : null,
        }),
        rivers: Object.assign({ enabled: true, density: 1, minMoisture: 0.12, rainFloor: 0.08 }, p.rivers),
        lakes: Object.assign({ enabled: true }, p.lakes),
        climate: Object.assign({ tidallyLocked: false, substellar: [1, 0, 0], axialTilt: 0.4, equatorTemp: 28, poleTemp: -25, lapseRate: 38, humidity: 0.6, windStrength: 1, itczWidth: 11, orographic: 1, noise: 5 }, p.climate),
      };
    }

    function run(input, progress) {
      const report = progress || function () {};
      const N = input.size, g = grid(N), n = g.n;
      const p = defaults(input.params);
      const h0 = Float32Array.from(input.elevation);
      for (let i = 0; i < n; i++) if (!Number.isFinite(h0[i])) h0[i] = 0;
      report(0.08);
      // sea level
      let sea = 0, hasOcean = false;
      if (p.oceanCoverage !== null && p.oceanCoverage > 0) {
        const q = Math.min(1, p.oceanCoverage);
        sea = quantile(g, h0, q) + p.seaLevelBias;
        if (q >= 0.9995) sea = quantile(g, h0, 1) + 0.02 + p.seaLevelBias;
        hasOcean = true;
      } else {
        sea = quantile(g, h0, 0.015) + p.seaLevelBias;
      }
      // climate on a coarse grid
      const Nc = Math.min(N, 128), gc = grid(Nc);
      const hc = new Float32Array(gc.n);
      if (Nc === N) hc.set(h0);
      else {
        const acc = new Float32Array(gc.n), cnt = new Float32Array(gc.n);
        for (let i = 0; i < n; i++) { const m = cellOf(g.dirs[i * 3], g.dirs[i * 3 + 1], g.dirs[i * 3 + 2], Nc); acc[m] += h0[i]; cnt[m]++; }
        for (let i = 0; i < gc.n; i++) hc[i] = cnt[i] ? acc[i] / cnt[i] : bilinear(g, h0, [gc.dirs[i * 3], gc.dirs[i * 3 + 1], gc.dirs[i * 3 + 2]]);
      }
      const datum = hasOcean ? sea : quantile(g, h0, 0.5);
      const moistC = climate(p, gc, hc, hasOcean ? sea : -1e9, datum);
      const moisture = new Float32Array(n);
      const dd = [0, 0, 0];
      for (let i = 0; i < n; i++) {
        dd[0] = g.dirs[i * 3]; dd[1] = g.dirs[i * 3 + 1]; dd[2] = g.dirs[i * 3 + 2];
        moisture[i] = Nc === N ? moistC[i] : clamp(bilinear(gc, moistC, dd), 0, 1);
      }
      if (Nc !== N) blur(g, moisture, 2);
      report(0.35);

      // erosion
      const isOutlet = new Uint8Array(n);
      let outlets = 0;
      for (let i = 0; i < n; i++) if (h0[i] < sea) { isOutlet[i] = 1; outlets++; }
      if (!outlets) { let m = 0; for (let i = 1; i < n; i++) if (h0[i] < h0[m]) m = i; isOutlet[m] = 1; outlets = 1; }
      const h = Float32Array.from(h0);
      const rainW = new Float32Array(n);
      for (let i = 0; i < n; i++) rainW[i] = p.rivers.rainFloor + moisture[i];
      const landExists = outlets < n * 0.999;
      const E = p.erosion;
      let drain = null;
      const iters = landExists ? Math.max(0, E.iterations | 0) : 0;
      for (let it = 0; it < iters; it++) {
        if (it % 3 === 0) {
          const filled = priorityFlood(g, h, isOutlet, 2e-7);
          const r = receivers(g, filled, isOutlet, p.seed + it);
          const s = stackOrder(n, r.rec);
          drain = { filled, rec: r.rec, len: r.len, order: s.order, count: s.count };
          drain.A = accumulate(g, s.order, s.count, r.rec, rainW);
        }
        const K = 0.055 * E.strength;
        for (let k = 0; k < drain.count; k++) {
          const c = drain.order[k], r = drain.rec[c];
          if (r === c || isOutlet[c]) continue;
          const uplift = E.uplift * 0.012 * Math.max(0, h0[c] - sea);
          const f = (K * Math.sqrt(drain.A[c])) / drain.len[c];
          const hr = h[r];
          let v = (h[c] + uplift + f * hr) / (1 + f);
          if (v < hr) v = Math.min(h[c], hr + 1e-6); // inside depressions: no erosion below the receiver
          h[c] = Math.max(v, sea + 1e-5 < h[c] ? sea + 1e-5 : h[c]);
        }
        report(0.35 + 0.45 * ((it + 1) / iters));
      }
      // landforms: uplands and ranges rebuilt from uplift by stream power (weight wL; lowlands keep the relief above)
      let wL = null, landSegs = null, landReach = 0, landCell = 0, lakeZone = null, oldBasin = null;
      if (landExists && E.landforms && E.landforms.amount > 0) {
        const LF = E.landforms;
        // optionally solved on a finer grid (coarse to fine continues one level up): finer valleys, same fields here
        const R = LF.refine > 1 && N * 2 <= LF.maxGrid ? 2 : 1, gF = R > 1 ? grid(N * 2) : g;
        let hF = h0, rainF = rainW, outF = isOutlet;
        if (R > 1) {
          hF = up2(g, h0, gF); rainF = up2(g, rainW, gF); outF = new Uint8Array(gF.n);
          for (let i = 0; i < gF.n; i++) outF[i] = hF[i] < sea ? 1 : 0;
        }
        const lf = landforms(gF, hF, sea, outF, rainF, p);
        const lh = R > 1 ? down2(gF, lf.h, g) : lf.h, lT = R > 1 ? down2(gF, lf.T, g) : lf.T;
        wL = new Float32Array(n);
        for (let i = 0; i < n; i++) wL[i] = isOutlet[i] ? 0 : LF.amount * sstep(LF.lo, LF.hi, lT[i]);
        // closed basins of the relief above keep it, so their lakes and playas stay where they were
        if (LF.keepBasins > 0) {
          // every basin that can hold a lake or playa (the same size rule as below), grown by a few cells
          const fl = priorityFlood(g, h, isOutlet, 2e-7), keep = new Uint8Array(n), seen = new Uint8Array(n), queue = new Int32Array(n);
          const minCells = p.lakes.minCells !== undefined ? p.lakes.minCells : Math.max(1, Math.round((N / 128) * (N / 128)));
          for (let i = 0; i < n; i++) {
            if (seen[i] || isOutlet[i] || fl[i] - h[i] <= 1e-4) continue;
            let head = 0, tail = 0, wet = 0, pan = 0; queue[tail++] = i; seen[i] = 1;
            while (head < tail) {
              const c = queue[head++], dep = fl[c] - h[c];
              // the lake and playa rules used below: only basins that really show water or a salt pan are kept
              if (dep > 0.006 && moisture[c] > 0.3) wet++;
              if (clamp(dep / 0.012, 0, 1) * sstep(0.36, 0.14, moisture[c]) > 0.3) pan++;
              for (let k = 0; k < 8; k++) { const m = g.nb[c * 8 + k]; if (!seen[m] && !isOutlet[m] && fl[m] - h[m] > 1e-4) { seen[m] = 1; queue[tail++] = m; } }
            }
            if ((wet && tail >= minCells && p.lakes.enabled && hasOcean) || (pan && tail >= minCells * 2)) for (let k = 0; k < tail; k++) keep[queue[k]] = 1;
          }
          // round, soft zones (a blur, not a square dilation): no hard-edged patches of the old relief
          oldBasin = keep;
          const bm = new Float32Array(n);
          for (let i = 0; i < n; i++) bm[i] = keep[i];
          blur(g, bm, LF.keepRadius * LF.keepRadius);
          lakeZone = new Uint8Array(n);
          for (let i = 0; i < n; i++) { wL[i] *= 1 - LF.keepBasins * sstep(0.01, 0.12, bm[i]); lakeZone[i] = bm[i] > 0.004 ? 1 : 0; }
        }
        for (let i = 0; i < n; i++) h[i] += wL[i] * (Math.max(lh[i], sea + 1e-5) - h[i]);
        // blending two reliefs leaves hollows where neither had one: fill them (valley fill) so they drain instead of
        // ponding as new lakes or salt pans; the basins kept above stay as they are
        {
          const fl = priorityFlood(g, h, isOutlet, 2e-7);
          for (let i = 0; i < n; i++) if (!isOutlet[i] && wL[i] > 0.02 && !(oldBasin && oldBasin[i])) h[i] = fl[i];
        }
        let mask = Float32Array.from(wL);
        blur(g, mask, LF.reach + 2);
        if (R > 1) mask = up2(g, mask, gF);
        for (let i = 0; i < mask.length; i++) mask[i] = mask[i] > 0.002 ? 1 : 0;
        landSegs = landformSegments(gF, lf, sea, hasOcean ? sea : 0, outF, mask, p);
        landReach = LF.reach * Math.sqrt(4 * Math.PI / gF.n); landCell = Math.sqrt(4 * Math.PI / gF.n);
        if (R > 1) gridCache.delete(gF.N);   // ~280 MB at 768: not kept between bakes
        if (input.lab) input.lab(lf, wL, landSegs, landReach);
        report(0.8);
      }
      // thermal erosion (talus)
      for (let t = 0; t < (landExists ? E.thermal : 0); t++) {
        for (let i = 0; i < n; i++) {
          if (isOutlet[i] || (wL && wL[i] > 0.5)) continue;
          let best = 0, bm = -1, bl = 1;
          for (let k = 0; k < 8; k++) {
            const m = g.nb[i * 8 + k], s = (h[i] - h[m]) / g.dist[i * 8 + k];
            if (s > best) { best = s; bm = m; bl = g.dist[i * 8 + k]; }
          }
          if (bm >= 0 && best > E.talus) { const move = 0.25 * (best - E.talus) * bl; h[i] -= move; h[bm] += move; }
        }
      }
      // final drainage for lakes and rivers
      const filled = priorityFlood(g, h, isOutlet, 2e-7);
      const r = receivers(g, filled, isOutlet, p.seed + 999);
      const s = stackOrder(n, r.rec);
      const A = accumulate(g, s.order, s.count, r.rec, rainW);
      // deposition softens depressions
      const lake = new Float32Array(n).fill(-10), playa = new Float32Array(n);
      let lakeCells = 0;
      // basin sizes (connected depression cells): tiny pits make speckle, so lakes and playas need some area
      const basinSize = new Int32Array(n);
      {
        const seen = new Uint8Array(n), queue = new Int32Array(n);
        for (let i = 0; i < n; i++) {
          if (seen[i] || isOutlet[i] || filled[i] - h[i] <= 1e-4) continue;
          let head = 0, tail = 0; queue[tail++] = i; seen[i] = 1;
          while (head < tail) {
            const c = queue[head++];
            for (let k = 0; k < 4; k++) {
              const m = g.nb[c * 8 + k];
              if (!seen[m] && !isOutlet[m] && filled[m] - h[m] > 1e-4) { seen[m] = 1; queue[tail++] = m; }
            }
          }
          for (let k = 0; k < tail; k++) basinSize[queue[k]] = tail;
        }
      }
      const minLake = p.lakes.minCells !== undefined ? p.lakes.minCells : Math.max(1, Math.round((N / 128) * (N / 128)));
      for (let i = 0; i < n; i++) {
        if (isOutlet[i]) continue;
        const depth = filled[i] - h[i];
        if (depth > 1e-4) {
          if (basinSize[i] >= minLake * 2) playa[i] = clamp(depth / 0.012, 0, 1) * sstep(0.36, 0.14, moisture[i]);
          h[i] += depth * E.deposition * 0.6;
          // rebuilt ranges have no closed basins of their own: water only stands where the relief above had a basin
          const lakeOk = !wL || wL[i] < 0.5 || (lakeZone && lakeZone[i]);
          if (p.lakes.enabled && hasOcean && lakeOk && basinSize[i] >= minLake && filled[i] - h[i] > 0.006 && moisture[i] > 0.3) { lake[i] = filled[i] - sea; lakeCells++; }
        }
      }
      report(0.85);
      // rivers
      const flow = new Float32Array(n);
      const segs = [];
      const thr = 0.0028 / Math.max(0.05, p.rivers.density);
      let amax = thr * 4;
      for (let i = 0; i < n; i++) if (!isOutlet[i] && A[i] > amax) amax = A[i];
      if (p.rivers.enabled && landExists) {
        const lmin = Math.log(thr * 0.35), lrange = Math.log(amax) - lmin;
        const width = (a) => 0.00035 + 0.0026 * Math.pow(clamp(a / amax, 0, 1), 0.45);
        for (let i = 0; i < n; i++) {
          if (isOutlet[i] || h[i] < sea) continue;
          if (A[i] > thr * 0.35) flow[i] = clamp((Math.log(A[i]) - lmin) / lrange, 0, 1);
          const m = r.rec[i];
          if (m === i || A[i] <= thr || (lake[i] > -9 && lake[m] > -9) || moisture[i] < p.rivers.minMoisture) continue;
          segs.push(g.dirs[i * 3], g.dirs[i * 3 + 1], g.dirs[i * 3 + 2], g.dirs[m * 3], g.dirs[m * 3 + 1], g.dirs[m * 3 + 2], width(A[i]), width(A[m]));
        }
      }
      const delta = new Float32Array(n), temperature = new Float32Array(n);
      let land = 0, tsum = 0, asum = 0;
      for (let i = 0; i < n; i++) {
        delta[i] = h[i] - h0[i];
        dd[0] = g.dirs[i * 3]; dd[1] = g.dirs[i * 3 + 1]; dd[2] = g.dirs[i * 3 + 2];
        temperature[i] = temperatureAt(p, dd, hasOcean ? Math.max(0, h[i] - sea) : h[i] - datum);
        tsum += temperature[i] * g.area[i]; asum += g.area[i];
        if (!hasOcean || h[i] >= sea) land += g.area[i];
      }
      const rivers = new Float32Array(segs);
      report(1);
      return {
        size: N, seaLevel: hasOcean ? sea : 0, datum: hasOcean ? 0 : datum, delta, lake, flow, temperature, moisture, playa, rivers,
        landform: wL, landSegs, landReach, landCell,
        stats: { landFraction: land / asum, lakeFraction: lakeCells / n, meanTemperature: tsum / asum, riverSegments: segs.length / 8 },
      };
    }


    // ---------------------------------------------------------------- geology drivers
    // From the FINAL visible height at N per face: depression-filled dendritic drainage (channel segments), flow
    // accumulation, sediment deposited downslope of steep ground (multiple-flow-direction routing, so it spreads into
    // fans), the height the sediment came from, and closed-basin depth.
    function drainage(input) {
      const N = input.size, g = grid(N), n = g.n, h = input.height, H = input.hydroSize, gh = grid(H);
      const isOutlet = new Uint8Array(n);
      let outlets = 0;
      for (let i = 0; i < n; i++) if (h[i] < 0) { isOutlet[i] = 1; outlets++; }
      if (!outlets) { let m = 0; for (let i = 1; i < n; i++) if (h[i] < h[m]) m = i; isOutlet[m] = 1; outlets = 1; }
      const filled = priorityFlood(g, h, isOutlet, 2e-6);
      const r = receivers(g, filled, isOutlet, input.seed + 4242);
      const s = stackOrder(n, r.rec);
      const rain = new Float32Array(n), dd = [0, 0, 0];
      for (let i = 0; i < n; i++) {
        dd[0] = g.dirs[i * 3]; dd[1] = g.dirs[i * 3 + 1]; dd[2] = g.dirs[i * 3 + 2];
        rain[i] = input.dry ? 1 : 0.15 + 1.6 * clamp(bilinear(gh, input.moisture, dd), 0, 1);
      }
      const A = accumulate(g, s.order, s.count, r.rec, rain);
      const cell = 4 * Math.PI / n;
      // slopes on the filled surface and their land quantiles (thresholds adapt to each world's relief)
      const slope = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let b = 0;
        for (let k = 0; k < 8; k++) { const m = g.nb[i * 8 + k], v = (filled[i] - filled[m]) / g.dist[i * 8 + k]; if (v > b) b = v; }
        slope[i] = b;
      }
      const sample = [];
      for (let i = 0; i < n; i += 37) if (!isOutlet[i]) sample.push(slope[i]);
      sample.sort((a, b) => a - b);
      const Q = (q) => (sample.length ? sample[Math.min(sample.length - 1, (q * sample.length) | 0)] : 1);
      const dLo = Q(0.3), dHi = Q(0.68), eLo = Q(0.62), eHi = Q(0.93) + 1e-6;
      // topological order for multiple-flow routing: counting sort of the filled height, highest first
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < n; i++) { if (filled[i] < lo) lo = filled[i]; if (filled[i] > hi) hi = filled[i]; }
      const B = 1 << 20, sc = (B - 1) / Math.max(1e-9, hi - lo), count = new Int32Array(B + 1), order = new Int32Array(n), key = new Int32Array(n);
      for (let i = 0; i < n; i++) { key[i] = B - 1 - (((filled[i] - lo) * sc) | 0); count[key[i] + 1]++; }
      for (let b = 0; b < B; b++) count[b + 1] += count[b];
      for (let i = 0; i < n; i++) order[count[key[i]]++] = i;
      const Qs = new Float32Array(n), Qz = new Float32Array(n), fan = new Float32Array(n), prov = new Float32Array(n), plume = new Float32Array(n);
      const w = new Float64Array(8);
      for (let k = 0; k < n; k++) {
        const i = order[k];
        if (isOutlet[i]) continue;
        const src = sstep(eLo, eHi, slope[i]);
        let q = Qs[i] + src, z = Qz[i] + src * h[i];
        const zm = q > 1e-5 ? z / q : h[i];
        const basin = filled[i] - h[i] > 3e-4;
        const dep = basin ? 0.3 : 0.2 * (1 - sstep(dLo, dHi, slope[i])) + 0.004;
        fan[i] = q * dep; prov[i] = zm;
        q *= 1 - dep;
        let sum = 0;
        for (let j = 0; j < 8; j++) {
          const m = g.nb[i * 8 + j], v = (filled[i] - filled[m]) / g.dist[i * 8 + j];
          w[j] = v > 0 ? v * Math.sqrt(v) : 0; sum += w[j];
        }
        if (sum <= 0) continue;
        for (let j = 0; j < 8; j++) if (w[j] > 0) { const m = g.nb[i * 8 + j], f = q * w[j] / sum; Qs[m] += f; Qz[m] += f * zm; }
      }
      const flow = new Float32Array(n), basin = new Float32Array(n);
      const l0 = Math.log(2), l1 = Math.log(1500);
      for (let i = 0; i < n; i++) {
        flow[i] = isOutlet[i] ? 0 : clamp((Math.log(Math.max(1e-9, A[i] / cell)) - l0) / (l1 - l0), 0, 1);
        basin[i] = isOutlet[i] ? 0 : filled[i] - h[i];
        fan[i] = 1 - Math.exp(-fan[i] / 1.1);
      }
      // sea cells: river mouths spread a sediment plume over the neighbouring water
      for (let i = 0; i < n; i++) {
        if (isOutlet[i] || r.rec[i] === i || !isOutlet[r.rec[i]]) continue;
        const v = clamp((Math.log(A[i] / cell) - Math.log(25)) / Math.log(60), 0, 1);
        if (v > plume[r.rec[i]]) plume[r.rec[i]] = v;
      }
      {
        let a = plume, b = new Float32Array(n);
        for (let it = 0; it < 9; it++) {
          for (let c = 0; c < n; c++) {
            if (!isOutlet[c]) { b[c] = 0; continue; }
            let m = a[c];
            for (let k = 0; k < 8; k++) m = Math.max(m, a[g.nb[c * 8 + k]] * 0.82);
            b[c] = m;
          }
          const t = a; a = b; b = t;
        }
        for (let i = 0; i < n; i++) if (isOutlet[i]) { fan[i] = a[i]; prov[i] = h[i]; }
      }
      blur(g, fan, 2); blur(g, prov, 3); blur(g, flow, 1); blur(g, basin, 1);
      // channel segments, smoothed along the network and given a little meander
      const minA = (input.minCells || 7) * cell, maxDonor = new Int32Array(n).fill(-1);
      for (let i = 0; i < n; i++) { const m = r.rec[i]; if (m !== i && (maxDonor[m] < 0 || A[i] > A[maxDonor[m]])) maxDonor[m] = i; }
      const pos = new Float32Array(g.dirs);
      const jit = 0.9 / N;
      for (let i = 0; i < n; i++) {
        const m = r.rec[i], d = maxDonor[i];
        if (m === i || A[i] <= minA * 0.5) continue;
        let x = 0, y = 0, z = 0;
        for (let c = 0; c < 3; c++) {
          const own = g.dirs[i * 3 + c];
          const v = d >= 0 ? (own * 2 + g.dirs[m * 3 + c] + g.dirs[d * 3 + c]) / 4 : own;
          const o = v + (hash(i * 3 + c, input.seed + 91) - 0.5) * jit * 2;
          if (c === 0) x = o; else if (c === 1) y = o; else z = o;
        }
        const l = Math.hypot(x, y, z);
        pos[i * 3] = x / l; pos[i * 3 + 1] = y / l; pos[i * 3 + 2] = z / l;
      }
      let ns = 0;
      for (let i = 0; i < n; i++) if (!isOutlet[i] && r.rec[i] !== i && A[i] > minA) ns++;
      const segA = new Float32Array(ns * 4), segB = new Float32Array(ns * 4);
      const width = (a) => 0.00014 + 0.0013 * Math.pow(clamp(Math.log(a / minA) / Math.log(500), 0, 1), 1.35);
      let k = 0;
      for (let i = 0; i < n; i++) {
        const m = r.rec[i];
        if (isOutlet[i] || m === i || A[i] <= minA) continue;
        const wa = width(A[i]), wb = isOutlet[m] ? wa : width(A[m]);
        segA[k * 4] = pos[i * 3]; segA[k * 4 + 1] = pos[i * 3 + 1]; segA[k * 4 + 2] = pos[i * 3 + 2]; segA[k * 4 + 3] = wa;
        segB[k * 4] = pos[m * 3]; segB[k * 4 + 1] = pos[m * 3 + 1]; segB[k * 4 + 2] = pos[m * 3 + 2]; segB[k * 4 + 3] = wb;
        k++;
      }
      return { size: N, flow, fan, prov, basin, segA, segB, count: ns };
    }

    return { run, drainage, grid, quantile, windAt }; // windAt(params, dir, out): prevailing wind, also drawn by the survey map
  }

  function workerEntry(factory) {
    const core = factory();
    self.onmessage = function (e) {
      try {
        const out = e.data.kind === 'drain' ? core.drainage(e.data.input) : core.run(e.data.input, (p) => self.postMessage({ id: e.data.id, progress: p }));
        const transfer = Object.values(out).filter((v) => v && v.buffer).map((v) => v.buffer);
        self.postMessage({ id: e.data.id, ok: true, out }, transfer);
      } catch (err) {
        self.postMessage({ id: e.data.id, ok: false, error: String((err && err.stack) || err) });
      }
    };
  }

  let worker = null, workerFailed = false, nextId = 1, localCore = null;
  const jobs = new Map();
  function runLocal(input, onProgress) {
    return new Promise((resolve, reject) => setTimeout(() => {
      try { localCore = localCore || hydrologyCore(); resolve(input.height ? localCore.drainage(input) : localCore.run(input, onProgress)); } catch (e) { reject(e); }
    }, 0));
  }
  function ensureWorker() {
    if (worker || workerFailed) return worker;
    try {
      const src = `(${workerEntry.toString()})(${hydrologyCore.toString()});`;
      const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      worker = new Worker(url);
      worker.onmessage = (e) => {
        const job = jobs.get(e.data.id);
        if (!job) return;
        if (e.data.progress !== undefined) { job.onProgress && job.onProgress(e.data.progress); return; }
        jobs.delete(e.data.id);
        e.data.ok ? job.resolve(e.data.out) : job.reject(new Error(e.data.error));
      };
      worker.onerror = (e) => {
        // e.g. blocked by CSP: finish pending jobs on the main thread instead
        if (e.preventDefault) e.preventDefault();
        workerFailed = true; worker = null;
        for (const [id, job] of jobs) { jobs.delete(id); runLocal(job.input, job.onProgress).then(job.resolve, job.reject); }
      };
    } catch (e) { workerFailed = true; worker = null; }
    return worker;
  }

  /** Run erosion / hydrology / climate. Resolves with the output described in docs/ARCHITECTURE.md 4.4. */
  WS.gen.terrain.runHydrology = function (input, onProgress) {
    const w = ensureWorker();
    if (!w) return runLocal(input, onProgress);
    return new Promise((resolve, reject) => {
      const id = nextId++;
      jobs.set(id, { resolve, reject, onProgress, input: { size: input.size, elevation: input.elevation.slice(), params: input.params } });
      w.postMessage({ id, input }, [input.elevation.buffer]);
    });
  };
  /** Geology drivers from the final height. */
  WS.gen.terrain.runDrainage = function (input) {
    const w = ensureWorker();
    if (!w) return runLocal(input);
    return new Promise((resolve, reject) => {
      const id = nextId++;
      jobs.set(id, { resolve, reject, input });
      w.postMessage({ id, kind: 'drain', input });
    });
  };
  WS.gen.terrain.hydrologyCore = hydrologyCore;
})();
