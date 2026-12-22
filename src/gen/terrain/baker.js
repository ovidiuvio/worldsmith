// Terrestrial world baker (ARCHITECTURE section 4.3).  Progressive: layout (CPU) -> coarse elevation -> hydrology
// (worker) -> final elevation / surface / normals / clouds, first at quality.previewSize, then at quality.cubeSize.
// All GPU work goes through ctx.queue as scissored tiles; textures are swapped atomically.
(function () {
  'use strict';
  const WS = window.WS;
  WS.gen.terrain = WS.gen.terrain || {};
  const T = WS.gen.terrain;
  const { v3, clamp } = WS.core.math;

  const FACE_AXES = [ // u axis, v axis, normal of each cube face (GL convention)
    [[0, 0, -1], [0, -1, 0], [1, 0, 0]], [[0, 0, 1], [0, -1, 0], [-1, 0, 0]], [[1, 0, 0], [0, 0, 1], [0, 1, 0]],
    [[1, 0, 0], [0, 0, -1], [0, -1, 0]], [[1, 0, 0], [0, -1, 0], [0, 0, 1]], [[-1, 0, 0], [0, -1, 0], [0, 0, -1]],
  ];

  // --------------------------------------------------------------------------------------------------- shaders
  // Coarse eroded elevation + its gradient (drives erosion detail, snow, climate corrections).
  const BASE_FS = `
#include "cube"
#include "terra-sample"
uniform int uFace; uniform float uFaceSize;
uniform samplerCube uElev, uHydroA;
uniform float uSeaLevel;
out vec4 o;
float H(vec3 d) { return textureLod(uElev, d, 0.0).r + textureLod(uHydroA, d, 0.0).r - uSeaLevel; }
void main() {
  vec2 st = gl_FragCoord.xy / uFaceSize; float e = 1.25 / uFaceSize;
  vec3 p = cubeDir(uFace, st);
  vec3 l = cubeDir(uFace, st - vec2(e, 0.0)), r = cubeDir(uFace, st + vec2(e, 0.0));
  vec3 d = cubeDir(uFace, st - vec2(0.0, e)), u = cubeDir(uFace, st + vec2(0.0, e));
  float hl = H(l), hr = H(r), hd = H(d), hu = H(u), hc = H(p);
  vec3 a = r - l, b = u - d; a -= p * dot(a, p); b -= p * dot(b, p);
  float aa = dot(a, a), ab = dot(a, b), bb = dot(b, b), det = max(aa * bb - ab * ab, 1e-20);
  float x = ((hr - hl) * bb - (hu - hd) * ab) / det, y = ((hu - hd) * aa - (hr - hl) * ab) / det;
  vec3 grad = a * x + b * y;
  o = vec4((hc * 4.0 + hl + hr + hd + hu) / 8.0, grad);
}`;

  // Final visible height (r16f) and object-space normal of the visible surface.
  const NORMAL_FS = `
#include "cube"
#include "terra-tile"
uniform int uFace; uniform float uFaceSize;
uniform BAKE_SAMPLER uElev;
uniform float uOcean, uScale, uHeightScale, uAOGain;
layout(location = 0) out vec4 oHeight;
layout(location = 1) out vec4 oNormal;
#ifdef BAKE_AO
layout(location = 2) out vec4 oSky;
#endif
float H(vec3 d) { float h = BAKE_LOD(uElev, uElevWin, d, 0.0).r; return uOcean > 0.5 ? max(h, 0.0) : h; }
void main() {
  vec2 st = BAKE_PIXEL / uFaceSize; float e = 1.0 / uFaceSize;
  vec3 p = cubeDir(uFace, st);
  vec3 l = cubeDir(uFace, st - vec2(e, 0.0)), r = cubeDir(uFace, st + vec2(e, 0.0));
  vec3 d = cubeDir(uFace, st - vec2(0.0, e)), u = cubeDir(uFace, st + vec2(0.0, e));
  float hl = H(l), hr = H(r), hd = H(d), hu = H(u), hc = H(p);
  vec3 a = r - l, b = u - d; a -= p * dot(a, p); b -= p * dot(b, p);
  float aa = dot(a, a), ab = dot(a, b), bb = dot(b, b), det = max(aa * bb - ab * ab, 1e-20);
  float x = ((hr - hl) * bb - (hu - hd) * ab) / det, y = ((hu - hd) * aa - (hr - hl) * ab) / det;
  vec3 grad = a * x + b * y;
  vec3 n = normalize(p - grad * uScale / max(1.0 + uHeightScale * hc, 0.5));
  oHeight = vec4(BAKE_LOD(uElev, uElevWin, p, 0.0).r, 0.0, 0.0, 1.0);
  oNormal = vec4(n * 0.5 + 0.5, 1.0);
#ifdef BAKE_AO
  // sky visibility: horizons in eight directions over 1 to 34 texels, measured from the local slope plane, so only
  // true hollows, valley floors and the feet of scarps are darkened.  cos^2(horizon) = cosine weighted open sky
  vec3 t1 = normalize(a), t2 = cross(p, t1);
  float turn = fract(52.9829189 * fract(dot(BAKE_PIXEL, vec2(0.06711056, 0.00583715))));
  float vis = 0.0;
  for (int k = 0; k < 8; k++) {
    float ang = (float(k) + turn) * 0.785398;
    vec3 dir = t1 * cos(ang) + t2 * sin(ang);
    float tanH = 0.0, ds = 2.0 / BAKE_LOOK;
    for (int j = 0; j < 7; j++) {
      float rise = H(normalize(p + dir * ds)) - hc - dot(grad, dir) * ds;
      tanH = max(tanH, rise * uScale * uAOGain / ds);
      ds *= 1.8;
    }
    vis += 1.0 / (1.0 + tanH * tanH);
  }
  oSky = vec4(vis * 0.125, 0.0, 0.0, 1.0);
#endif
}`;

  // linear cube-face resample, used to bring the large emissive / lights maps down to 4096.  Source and target keep
  // their formats: sampling an sRGB map returns linear, writing an sRGB target encodes it, so lights are not double converted.
  const RESAMPLE_FS = `
#include "cube"
uniform samplerCube uSrc;
uniform int uFace; uniform float uFaceSize;
out vec4 o;
void main() { o = textureLod(uSrc, cubeDir(uFace, gl_FragCoord.xy / uFaceSize), 0.0); }`;

  // area average of the final height onto the geology grid
  const DOWN_FS = `
#include "cube"
uniform int uFace; uniform float uFaceSize;
uniform samplerCube uElev;
out vec4 o;
void main() { o = vec4(textureLod(uElev, cubeDir(uFace, gl_FragCoord.xy / uFaceSize), 0.0).r, 0.0, 0.0, 1.0); }`;

  // Instanced great-circle capsules rasterised onto one cube face (rivers, settlement network). MAX blending.
  const SEG_VS = `
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aA;
layout(location = 2) in vec4 aB;
uniform vec3 uU, uV, uN;
uniform float uMode, uWidthScale, uValleyScale, uFootScale;
#ifdef TILED
uniform vec2 uTileOrigin;            // the target is a window of the face: virtual texel of its pixel (0,0)
uniform float uFaceSize, uTargetSize;
#endif
flat out vec4 vA, vB;
float radiusOf(float w) {
  if (uMode > 0.5) return w;
  float q = clamp((w - 0.00035) / 0.0026, 0.0, 1.0);
  return (0.0045 + 0.012 * q) * uValleyScale * 2.2;
}
void main() {
  vA = aA; vB = aB;
  vec3 a = aA.xyz, b = aB.xyz;
  float R = max(radiusOf(aA.w), radiusOf(aB.w)) * 1.15 * uFootScale + 0.002;
  vec3 along = b - a; float L = length(along);
  vec3 t = L > 1e-6 ? along / L : normalize(cross(a, vec3(0.31, 0.77, 0.55)));
  vec3 s = normalize(cross(a, t));
  vec3 base = aCorner.x < 0.0 ? a : b;
  vec3 q = base + t * aCorner.x * R + s * aCorner.y * R;
  float w = dot(q, uN);
  bool near_ = dot(a, uN) > 0.45 || dot(b, uN) > 0.45;
  vec2 ndc = vec2(dot(q, uU) / w, dot(q, uV) / w);
#ifdef TILED
  ndc = ((ndc * 0.5 + 0.5) * uFaceSize - uTileOrigin) / uTargetSize * 2.0 - 1.0;
#endif
  gl_Position = near_ && w > 0.2 ? vec4(ndc, 0.0, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}`;

  const SEG_FS = `
#include "common"
#include "cube"
#include "terra-tile"
uniform int uFace; uniform float uFaceSize;
uniform float uMode, uWidthScale, uValleyScale, uFootScale;
flat in vec4 vA, vB;
out vec4 o;
void main() {
  vec3 p = cubeDir(uFace, BAKE_PIXEL / uFaceSize);
  vec3 a = vA.xyz, b = vB.xyz, ab = b - a;
  float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
  vec3 c = normalize(a + ab * t);
  float d = length(p - c);
  float w = mix(vA.w, vB.w, t);
  float fp = 1.6 / uFaceSize;
  if (uMode > 0.5) {
    // settlements: x = urban density (blobs), y = road corridors (segments with length)
    float isRoad = step(1e-5, dot(ab, ab));
    float val = isRoad > 0.5 ? 0.0 : exp(-d * d / (w * w * 0.2)) * mix(0.55, 1.0, step(0.011, w));
    float road = isRoad * (1.0 - smoothstep(0.0, w, d)) * saturate(w * 140.0);
    o = vec4(val, road, 0.0, 0.0);
    return;
  }
  float q = clamp((w - 0.00035) / 0.0026, 0.0, 1.0);
  float ww = w * uWidthScale;
  float cw = max(ww, fp * 0.5);
  float channel = clamp((cw - d) / fp + 0.5, 0.0, 1.0) * min(1.0, 1.5 * ww / cw);
  float W = (0.0045 + 0.012 * q) * uValleyScale * uFootScale;
  float valley = clamp(1.0 - d / W, 0.0, 1.0);
  float flood = clamp(1.0 - d / (W * 2.2), 0.0, 1.0);
  o = vec4(channel, valley, d < W ? q : 0.0, flood * (0.35 + 0.65 * q));
}`;

  // Landform raster: every channel segment of the hydrology network draws the cone h(t) + S * max(0, d - floor)
  // around itself; the depth test keeps the lowest one (order independent, so every bake gets the same field).
  // Ridges and crests form where the slopes of neighbouring valleys meet.
  const LAND_VS = `
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aA;
layout(location = 2) in vec4 aB;
layout(location = 3) in vec4 aS;
uniform vec3 uU, uV, uN;
uniform float uReach;
flat out vec4 vA, vB, vS;
void main() {
  vA = aA; vB = aB; vS = aS;
  vec3 a = aA.xyz, b = aB.xyz;
  float R = uReach * 1.1 + 0.001;
  vec3 along = b - a; float L = length(along);
  vec3 t = L > 1e-6 ? along / L : normalize(cross(a, vec3(0.31, 0.77, 0.55)));
  vec3 s = normalize(cross(a, t));
  vec3 base = aCorner.x < 0.0 ? a : b;
  vec3 q = base + t * aCorner.x * R + s * aCorner.y * R;
  float w = dot(q, uN);
  bool near_ = dot(a, uN) > 0.45 || dot(b, uN) > 0.45;
  vec2 ndc = vec2(dot(q, uU) / w, dot(q, uV) / w);
  gl_Position = near_ && w > 0.2 ? vec4(ndc, 0.0, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}`;
  const LAND_FS = `
#include "cube"
#include "noise"
uniform int uFace; uniform float uFaceSize;
uniform float uReach;
uniform uint uSeed;
uniform vec2 uVary;   // hillslope gradient variation, distance warp
flat in vec4 vA, vB, vS;
out vec4 o;
void main() {
  vec3 p = cubeDir(uFace, gl_FragCoord.xy / uFaceSize);
  vec3 a = vA.xyz, ab = vB.xyz - a;
  float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-14), 0.0, 1.0);
  float d = length(p - a - ab * t);
  if (d > uReach) discard;
  // the same smooth field for every segment: hillslopes bend and crests curve instead of meeting as planes
  float v = gnoise(p * 55.0, uSeed + 1u) * 0.6 + gnoise(p * 140.0, uSeed + 2u) * 0.3 + gnoise(p * 330.0, uSeed + 3u) * 0.15;
  float S = mix(vS.x, vS.y, t) * exp(uVary.x * v);
  float x = max(0.0, d - mix(vS.z, vS.w, t));
  float h = mix(vA.w, vB.w, t) + S * x * (1.0 + uVary.y * gnoise(p * 90.0 + vec3(3.1), uSeed + 4u));
  o = vec4(h, 0.0, 0.0, 1.0);
  gl_FragDepth = clamp((h + 2.0) * 0.125, 0.0, 1.0);
}`;
  // Crest rounding: the lower of the height and its local average. Convex ground (crests, peaks) comes down and rounds
  // off over uRound radians; valley floors and planar slopes are untouched, and no new hollow can form.
  const LAND_RESOLVE_FS = `
#include "cube"
uniform int uFace; uniform float uFaceSize;
uniform samplerCube uMin;
uniform float uRound;
out vec4 o;
void main() {
  vec3 p = cubeDir(uFace, gl_FragCoord.xy / uFaceSize);
  float h = textureLod(uMin, p, 0.0).r;
  if (h > 1e3 || uRound <= 0.0) { o = vec4(h, 0.0, 0.0, 1.0); return; }
  vec3 t1 = normalize(cross(p, abs(p.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0))), t2 = cross(p, t1);
  float sum = h * 0.25, w = 0.25;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 0.5235988 + (i >= 6 ? 0.2617994 : 0.0);
    float r = uRound * (i >= 6 ? 1.0 : 0.5);
    float s = textureLod(uMin, normalize(p + (t1 * cos(a) + t2 * sin(a)) * r), 0.0).r;
    if (s < 1e3) { float k = i >= 6 ? 0.5 : 1.0; sum += s * k; w += k; }
  }
  o = vec4(min(h, sum / w), 0.0, 0.0, 1.0);
}`;

  // ----------------------------------------------------------------------------------------------- river network
  /** Smooths the grid-aligned hydrology segments into meandering splines. Returns {a, b, count}. */
  function refineRivers(segs) {
    const n = segs.length / 8;
    const key = (x, y, z) => `${Math.round(x * 1e5)},${Math.round(y * 1e5)},${Math.round(z * 1e5)}`;
    const nodes = new Map();
    const pos = [], width = [], recv = [], donor = [];
    const node = (x, y, z, w) => {
      const k = key(x, y, z);
      let i = nodes.get(k);
      if (i === undefined) { i = pos.length; nodes.set(k, i); pos.push([x, y, z]); width.push(w); recv.push(-1); donor.push(-1); }
      else width[i] = Math.max(width[i], w);
      return i;
    };
    const edges = [];
    for (let s = 0; s < n; s++) {
      const o = s * 8;
      const i = node(segs[o], segs[o + 1], segs[o + 2], segs[o + 6]);
      const j = node(segs[o + 3], segs[o + 4], segs[o + 5], segs[o + 7]);
      if (i === j) continue;
      recv[i] = j;
      if (donor[j] < 0 || width[i] > width[donor[j]]) donor[j] = i;
      edges.push([i, j, segs[o + 6], segs[o + 7]]);
    }
    let p = pos.map((q) => q.slice());
    for (let it = 0; it < 2; it++) {
      const next = p.map((q) => q.slice());
      for (let i = 0; i < p.length; i++) {
        const r = recv[i], d = donor[i];
        if (r < 0 || d < 0) continue;
        next[i] = v3.normalize([p[i][0] * 2 + p[r][0] + p[d][0], p[i][1] * 2 + p[r][1] + p[d][1], p[i][2] * 2 + p[r][2] + p[d][2]]);
      }
      p = next;
    }
    const A = new Float32Array(edges.length * 3 * 4), B = new Float32Array(edges.length * 3 * 4);
    let k = 0;
    const cr = (p0, p1, p2, p3, t) => {
      const t2 = t * t, t3 = t2 * t;
      const out = [0, 0, 0];
      for (let c = 0; c < 3; c++) out[c] = 0.5 * (2 * p1[c] + (p2[c] - p0[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (3 * p1[c] - p0[c] - 3 * p2[c] + p3[c]) * t3);
      return v3.normalize(out);
    };
    for (const [i, j, wa, wb] of edges) {
      const p1 = p[i], p2 = p[j];
      const p0 = donor[i] >= 0 ? p[donor[i]] : v3.sub(v3.scale(p1, 2), p2);
      const p3 = recv[j] >= 0 ? p[recv[j]] : v3.sub(v3.scale(p2, 2), p1);
      let prev = p1;
      for (let s = 1; s <= 3; s++) {
        const q = s === 3 ? p2 : cr(p0, p1, p2, p3, s / 3);
        A.set([prev[0], prev[1], prev[2], wa + (wb - wa) * ((s - 1) / 3)], k * 4);
        B.set([q[0], q[1], q[2], wa + (wb - wa) * (s / 3)], k * 4);
        prev = q; k++;
      }
    }
    return { a: A.subarray(0, k * 4), b: B.subarray(0, k * 4), count: k };
  }
  T.refineRivers = refineRivers;

  // ---------------------------------------------------------------------------------------------------- Baker
  const CANCEL = { cancelled: true };

  class Baker {
    constructor(ctx, spec, owner) {
      this.ctx = ctx;
      this.glu = ctx.glu;
      this.gl = ctx.gl || ctx.glu.gl;
      this.queue = ctx.queue;
      // a .planet opened through WS.app.openBaked(): the surface maps come from the file, not from bakeStage
      this.bakedSource = ctx.bakedSource || null;
      this.owner = owner || this;
      // work on a private copy with every generation parameter present (tolerates partial or foreign specs)
      this.spec = T.applyDefaults(WS.gen.clone(spec));
      this.quality = Object.assign({ cubeSize: 1024, previewSize: 160, hydroSize: 256, cloudDetail: 2 }, ctx.quality);
      this.progress = 0;
      this.previewReady = false;
      this.done = false;
      this.version = 0;
      this.textures = null;
      this.info = { seaLevel: 0, landFraction: 0, lakeFraction: 0, meanTemperature: 0, riverSegments: 0, timings: {} };
      this.live = new Set();      // textures / meshes owned by the baker (temporary ones are released early)
      this.fbos = new Map();      // private framebuffer cache, see fbo()
      this.disposed = false;
      this.error = null;
      this.t0 = performance.now();
      this.ready = this.run().catch((e) => {
        if (e === CANCEL || this.disposed) return;
        this.error = e;
        if (this.owner) this.owner.bakeError = e;     // the engine drops a world whose bake failed, and says so
        WS.reportError('Terrain bake failed', e);
        if (window.__ws) window.__ws.fatal = String((e && e.message) || e);
      });
    }

    update() { return this.done; }

    dispose() {
      if (this.disposed) return;
      this.disposed = true;
      this.dropFbos(this.live);
      for (const r of this.live) r.dispose();
      this.live.clear();
      this.textures = null;
    }

    // -------- small helpers
    mark(name) { this.info.timings[name] = Math.round(performance.now() - this.t0); }
    check() { if (this.disposed) throw CANCEL; }
    own(r) { this.live.add(r); return r; }
    release(...list) {
      this.dropFbos(new Set(list));
      for (const r of list) if (r && this.live.has(r)) { r.dispose(); this.live.delete(r); }
    }
    /** bind a cube-face framebuffer without a completeness query: such queries synchronise with the GPU
     *  process and would stall the page while large pipelines are being built */
    fbo(targets, face = 0) {
      const gl = this.gl;
      const key = `${targets.map((t) => (t ? this.glu.texId(t) : '-')).join(',')}:${face}`;
      let e = this.fbos.get(key);
      if (!e) {
        e = { handle: gl.createFramebuffer(), targets };
        gl.bindFramebuffer(gl.FRAMEBUFFER, e.handle);
        targets.forEach((t, i) => { if (t) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, t.cube ? gl.TEXTURE_CUBE_MAP_POSITIVE_X + face : gl.TEXTURE_2D, t.handle, 0); });
        gl.drawBuffers(targets.map((t, i) => (t ? gl.COLOR_ATTACHMENT0 + i : gl.NONE)));
        this.fbos.set(key, e);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, e.handle);
      const first = targets.find((t) => t);
      gl.viewport(0, 0, first.width, first.width);
    }
    dropFbos(set) {
      for (const [k, e] of this.fbos) if (e.targets.some((t) => t && set.has(t))) { this.gl.deleteFramebuffer(e.handle); this.fbos.delete(k); }
    }
    cube(format, size, mipmaps = false) { return this.own(this.glu.textureCube({ size, format, mipmaps })); }
    /** 1x1 white cube: the sky-visibility fallback when an airless world was baked before its air was removed */
    whiteCube() {
      const t = this.cube('r8', 1), px = new Uint8Array([255]);
      for (let f = 0; f < 6; f++) t.upload(px, { face: f });
      return t;
    }
    /** 1x1 black cube: the fallback when a world cannot write emissive or night lights */
    blackCube() {
      const t = this.cube('r8', 1), px = new Uint8Array([0]);
      for (let f = 0; f < 6; f++) t.upload(px, { face: f });
      return t;
    }
    step(weight) { this.progress = Math.min(0.995, this.progress + weight); }

    /** run fn as a queue task; resolves with its result */
    task(fn, cost = 0.1) {
      return new Promise((resolve, reject) => {
        this.queue.push(() => {
          if (this.disposed) { reject(CANCEL); return; }
          try { resolve(fn()); } catch (e) { reject(e); }
        }, { cost, owner: this.owner });
      });
    }

    /** tiled full cube-map render of `program` into `targets` */
    bake(program, targets, uniforms, { cost = 1, tile = 512, mips = false, weight = 0 } = {}) {
      const gl = this.gl, glu = this.glu, size = targets.find((t) => t).width, step = Math.min(tile, size);
      const tiles = 6 * Math.ceil(size / step) ** 2;
      return new Promise((resolve, reject) => {
        for (let face = 0; face < 6; face++) for (let y = 0; y < size; y += step) for (let x = 0; x < size; x += step) {
          this.queue.push(() => {
            if (this.disposed) return;
            try {
              if (program instanceof WS.core.Passes.Chain) {
                program.run({ bindFinal: () => this.fbo(targets, face), x, y, w: step, h: step, uniforms, local: { uFace: face, uFaceSize: size } });
              } else {
                glu.resetState();
                this.fbo(targets, face);
                gl.enable(gl.SCISSOR_TEST);
                gl.scissor(x, y, step, step);
                program.use();
                program.set(uniforms);
                program.set({ uFace: face, uFaceSize: size });
                glu.drawFullscreen();
                gl.disable(gl.SCISSOR_TEST);
              }
              this.step(weight / tiles);
            } catch (e) { reject(e); }
          }, { cost: Math.max(0.02, (cost * step * step) / (512 * 512)), owner: this.owner });
        }
        this.queue.push(() => {
          if (this.disposed) { reject(CANCEL); return; }
          if (mips) targets.forEach((t) => { if (t) t.generateMipmaps(); });
          resolve(targets);
        }, { cost: 0.1, owner: this.owner, barrier: true });
      });
    }

    /** asynchronous read of the red channel of a float cube map -> Float32Array(6*N*N) */
    async readCube(tex) {
      const gl = this.gl, N = tex.width, bytes = N * N * 16;
      const pbo = gl.createBuffer();
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes * 6, gl.STREAM_READ);
      for (let f = 0; f < 6; f++) {
        this.fbo([tex], f);
        gl.readPixels(0, 0, N, N, gl.RGBA, gl.FLOAT, f * bytes);
      }
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      await new Promise((resolve) => {
        const poll = () => {
          if (this.disposed || gl.clientWaitSync(sync, 0, 0) !== gl.TIMEOUT_EXPIRED) { resolve(); return; }
          setTimeout(poll, 3);
        };
        setTimeout(poll, 0);
      });
      gl.deleteSync(sync);
      if (this.disposed) { gl.deleteBuffer(pbo); throw CANCEL; }
      const rgba = new Float32Array(N * N * 6 * 4);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, rgba);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.deleteBuffer(pbo);
      const out = new Float32Array(N * N * 6);
      for (let i = 0; i < out.length; i++) out[i] = rgba[i * 4];
      return out;
    }

    /**
     * The bake programs, compiled through a passes manager (WS.core.Passes): the elevation is a chain of passes, each
     * small enough for slow shader compilers. `defines` (e.g. {TILED: true}) are added to every program, `extra` are
     * more pass definitions compiled alongside. Returns { manager, finish }: finish() gives the programs once
     * manager.whenReady() has resolved.
     */
    createPrograms(features, modules, defines = {}, ao = this.bakeAO, extra = []) {
      const glu = this.glu, spec = this.spec, tag = defines.TILED ? '-tiled' : '';
      // slow compilers get the pass chains; the others the single programs, as they always were
      const split = !!glu.slowCompiler;
      const single = (fs, defs) => ({ passes: null, fs, defines: defs });
      const surfaceSrc = T.surfaceSource(spec, T.composeFeatures(features, 'surface'));
      const cloudSrc = T.cloudSource(spec, T.composeFeatures(features, 'clouds'));
      const elevationFeatures = T.composeFeatures(features, 'elevation');
      const elevation = split ? T.elevationChain(modules, elevationFeatures, defines)
        : single(T.elevationSource(modules, elevationFeatures), { ...modules, ...defines });
      const surface = split ? T.surfaceChain(spec, T.composeFeatures(features, 'surface'), defines)
        : single(surfaceSrc.source, { ...surfaceSrc.defines, ...defines });
      const clouds = split ? T.cloudChain(spec, T.composeFeatures(features, 'clouds'), defines)
        : single(cloudSrc.source, { ...cloudSrc.defines, ...defines });
      this.geology = !!surfaceSrc.defines.S_GEOLOGY;
      const fixed = (id, fs, defs, name, vs) => ({ id, priority: 0, program: () => ({ vs, fs, defines: defs, name: name + tag }) });
      const defs = [
        ...[['elevation', elevation], ['surface', surface], ['clouds', clouds]].flatMap(([id, plan]) => (plan.passes
          ? plan.passes.map((p) => ({ id: p.id, priority: 0, program: () => ({ fs: p.fs, defines: p.defines, name: p.name }) }))
          : [fixed(id, plan.fs, plan.defines, 'terra-' + id)])),
        fixed('base', BASE_FS, defines, 'terra-base'),
        fixed('normal', NORMAL_FS, { BAKE_AO: ao, ...defines }, 'terra-normal'),
        fixed('segments', SEG_FS, defines, 'terra-segments', SEG_VS),
        fixed('resample', RESAMPLE_FS, defines, 'terra-resample'),
        ...(modules.HAS_LANDFORMS && !defines.TILED ? [fixed('landform', LAND_FS, {}, 'terra-landform', LAND_VS), fixed('landResolve', LAND_RESOLVE_FS, {}, 'terra-landform-resolve')] : []),
        ...(this.geology ? [fixed('down', DOWN_FS, defines, 'terra-down')] : []),
        ...extra,
      ];
      const manager = new WS.core.Passes.Manager(glu, defs);
      manager.sync({});   // the compiles start now, alongside the CPU layout
      const finish = () => {
        const prog = (id) => manager.programOf(id);
        const chainOf = (id, plan) => (plan.passes
          ? this.own(new WS.core.Passes.Chain(glu, plan.passes.map((p) => ({ ...p, program: prog(p.id) })), plan))
          : prog(id));
        const programs = {
          elevation: chainOf('elevation', elevation), surface: chainOf('surface', surface), clouds: chainOf('clouds', clouds),
          base: prog('base'), normal: prog('normal'), segments: prog('segments'), resample: prog('resample'),
        };
        if (this.geology) programs.down = prog('down');
        if (modules.HAS_LANDFORMS && !defines.TILED) { programs.landform = prog('landform'); programs.landResolve = prog('landResolve'); }
        for (const d of extra) programs[d.id] = prog(d.id);
        return programs;
      };
      return { manager, finish };
    }

    /** programs, CPU layout and the static data textures shared by every stage; `extra` programs compile alongside */
    async prepare(extra = null) {
      const spec = this.spec, glu = this.glu;
      const features = T.resolveFeatures(spec);
      const modules = T.elevationModules(spec);
      const set = this.createPrograms(features, modules);
      const extraSet = extra ? extra(features, modules) : null;   // { manager, finish } as well
      await new Promise((r) => setTimeout(r, 0));
      this.check();
      const layout = T.buildLayout(spec);      // CPU work overlaps the parallel shader compilation
      this.layout = layout;                    // renderers reuse it (storm placement: T.cloudStorms(spec, layout))
      this.mark('layout');
      await Promise.all([set.manager.whenReady(), extraSet ? extraSet.manager.whenReady() : null]);
      this.check();
      this.programs = set.finish();
      const more = extraSet ? extraSet.finish() : null;
      this.mark('compile');

      // static data textures
      const lists = this.own(glu.texture2D({ width: layout.listWidth, height: layout.listHeight, format: 'rgba32f', filter: 'nearest', data: layout.listData }));
      const tec = [];
      if (layout.faces) {
        for (let k = 0; k < 3; k++) {
          const t = this.cube('rgba16f', layout.size);
          for (let f = 0; f < 6; f++) t.upload(layout.faces[k][f], { face: f });
          tec.push(t);
        }
      }
      // textures created by feature plugins are owned by the baker (released with it, also on early disposal)
      const pluginTextures = [];
      const featureOwned = { push: (t) => pluginTextures.push(this.own(t)) };
      return { features, layout, modules, lists, tec, featureOwned, pluginTextures, programs: more };
    }

    // -------- pipeline
    async run() {
      const q = this.quality, glu = this.glu;
      this.bakeAO = !!(this.owner && this.owner.params && this.owner.params.atmosphere && !this.owner.params.atmosphere.enabled);
      const shared = await this.prepare();
      const { lists, tec, pluginTextures } = shared;

      if (this.bakedSource) { await this.runBaked(shared); return; }

      const finalSize = Math.min(q.cubeSize, glu.maxCubeSize);
      const hydroSize = Math.min(q.hydroSize, finalSize);
      const previewSize = Math.min(q.previewSize, finalSize);
      const quickHydro = Math.min(hydroSize, 96);

      // ---- preview
      const usePreview = previewSize < finalSize * 0.8;
      if (usePreview) {
        const climate = await this.runWorld(shared, quickHydro, 0.06);
        const preview = await this.bakeStage(shared, climate, previewSize, 0.1);
        this.publish(preview);
        this.previewReady = true;
        this.mark('preview');
        this.disposeClimate(climate);
      }
      // ---- full quality
      const climate = await this.runWorld(shared, hydroSize, 0.22);
      this.mark('hydrology');
      const full = await this.bakeStage(shared, climate, finalSize, 0.6);
      this.publish(full);
      this.previewReady = true;
      this.keepClimate(climate);
      this.disposeClimate(climate);
      this.release(lists, ...tec, ...pluginTextures);
      this.progress = 1;
      this.done = true;
      this.mark('done');
    }

    /** .planet source: Max-quality hydrology/climate (info + survey map) and the file's level-0 faces instead of a bake.
     *  One face is inflated at a time; every upload, mipmap generation and publish goes through the queue. */
    async runBaked(shared) {
      const src = this.bakedSource;
      for (const k of ['seaLevel', 'landFraction', 'lakeFraction', 'meanTemperature', 'riverSegments']) {
        if (Number.isFinite(src.info[k])) this.info[k] = src.info[k];
      }
      if (src.info.timings && typeof src.info.timings === 'object') Object.assign(this.info.timings, src.info.timings);
      const H = Math.min(768, this.glu.maxCubeSize);
      const climate = await this.runWorld(shared, H, 0.4);
      this.check();
      this.mark('hydrology');
      this.keepClimate(climate);            // the survey map reads the same field a Max bake produces
      this.disposeClimate(climate);
      this.release(shared.lists, ...shared.tec, ...shared.pluginTextures);

      // exact bakeStage formats and mip chains, with its 1x1 fallbacks for emissive, lights and sky visibility. The
      // renderer reads the presence of bed, drain and cloudTint as a feature switch, so those get no stand-in.
      const missing = ['height', 'normal', 'albedo', 'material', 'clouds'].filter((n) => !src.textures.some((t) => t.name === n));
      if (missing.length) throw new Error(`The baked planet has no ${missing.join(', ')} map.`);
      const out = {};
      for (const item of src.textures) out[item.name] = this.cube(item.format, src.size, true);
      for (const name of ['emissive', 'lights']) if (!out[name]) out[name] = this.blackCube();
      if (!out.ao) out.ao = this.whiteCube();

      const total = src.textures.length * 6;
      let faces = 0;
      for (const item of src.textures) {
        const tex = out[item.name];
        for (let f = 0; f < 6; f++) {
          const bytes = await src.face(item, f);
          this.check();
          let data = bytes;
          if (item.format === 'rgb10a2') data = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
          else if (item.format === 'r16f' || item.format === 'r11g11b10f') data = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
          await this.task(() => tex.upload(data, { face: f }), { cost: Math.max(0.02, (src.size * src.size * item.bytesPerPixel) / (512 * 512) * 0.12) });
          this.step((0.55 * ++faces) / total);
        }
      }
      await this.task(() => {
        for (const t of Object.values(out)) t.generateMipmaps();
        this.publish(out);
        this.previewReady = true;
        this.progress = 1;
        this.done = true;
      }, { cost: 0.2, barrier: true });
      this.check();
      this.mark('done');
    }

    elevationUniforms(shared, stage, size, climate = null) {
      const { layout, lists, tec, features, featureOwned } = shared;
      const u = Object.assign({}, T.elevationUniforms(this.spec, layout), {
        uStage: stage, uFootprint: 1.65 / size, uLists: lists,
      }, T.featureUniforms(features, this.spec, 'elevation', { baker: this, layout, climate, size }, featureOwned));
      if (tec.length) { u.uTec0 = tec[0]; u.uTec1 = tec[1]; u.uTec2 = tec[2]; }
      return u;
    }

    /** coarse elevation -> hydrology / climate at resolution H, uploaded as textures */
    async runWorld(shared, H, weight) {
      const spec = this.spec;
      const elev = this.cube('r32f', H);
      // same attachment layout as the final pass, so the driver builds only one pipeline for this large shader
      const scratch = [0, 1, 2, 3, 4].map(() => this.cube('rgba8', H));
      await this.bake(this.programs.elevation, [elev, ...scratch], this.elevationUniforms(shared, 0, H), { cost: 2.5, tile: 256, weight: weight * 0.3 });
      this.check();
      this.release(...scratch);
      const data = await this.readCube(elev);
      this.check();
      this.mark(`base${H}`);
      const hp = spec.hydrology, wet = hp.enabled;
      const lava = spec.terrain.lava.enabled && spec.terrain.lava.seas > 0;
      const dry = spec.terrain.canyons.strength > 0.4 || !hp.rivers.liquid;
      const cl = spec.climate;
      const params = {
        seed: spec.noiseSeed & 0x7fffffff,
        oceanCoverage: spec.ocean.enabled ? Math.max(0.001, spec.ocean.coverage) : (lava ? spec.terrain.lava.seas : null),
        seaLevelBias: hp.seaLevelBias,
        erosion: wet ? Object.assign({}, hp.erosion) : { iterations: 0, strength: 0, thermal: 0, deposition: 0 },
        rivers: { enabled: wet && hp.rivers.enabled, density: hp.rivers.density, minMoisture: dry ? -1 : 0.02, rainFloor: dry ? 0.7 : 0.08 },
        lakes: { enabled: wet && hp.lakes.enabled && !dry, minCells: hp.lakes.minCells },
        climate: {
          tidallyLocked: !!spec.display.tidallyLocked, substellar: [1, 0, 0], axialTilt: spec.display.axialTilt,
          equatorTemp: cl.equatorTemp, poleTemp: cl.poleTemp, lapseRate: cl.lapseRate, humidity: cl.humidity,
          windStrength: cl.windStrength, itczWidth: cl.itczWidth, orographic: cl.orographic, noise: cl.noise,
        },
      };
      const out = await T.runHydrology({ size: H, elevation: data.slice(), params });
      this.check();
      this.mark(`hydro${H}`);
      this.step(weight * 0.7);
      Object.assign(this.info, {
        seaLevel: out.seaLevel, landFraction: out.stats.landFraction, lakeFraction: out.stats.lakeFraction,
        meanTemperature: out.stats.meanTemperature, riverSegments: out.stats.riverSegments,
      });
      // upload fields
      const hydroA = this.cube('rgba16f', H), hydroB = this.cube('rgba16f', H);
      const a = new Float32Array(H * H * 4), b = new Float32Array(H * H * 4);
      for (let f = 0; f < 6; f++) {
        for (let k = 0; k < H * H; k++) {
          const c = f * H * H + k;
          const lk = out.lake[c] > -9;
          a[k * 4] = out.delta[c]; a[k * 4 + 1] = lk ? out.lake[c] : 0; a[k * 4 + 2] = lk ? 1 : 0; a[k * 4 + 3] = out.landform ? out.landform[c] : 0;
          b[k * 4] = out.temperature[c]; b[k * 4 + 1] = out.moisture[c]; b[k * 4 + 2] = out.flow[c]; b[k * 4 + 3] = out.playa ? out.playa[c] : 0;
        }
        hydroA.upload(a, { face: f }); hydroB.upload(b, { face: f });
      }
      const base = this.cube('rgba16f', H);
      await this.bake(this.programs.base, [base], { uElev: elev, uHydroA: hydroA, uSeaLevel: out.seaLevel }, { cost: 0.3 });
      this.check();
      return { H, elev, hydroA, hydroB, base, out, elevation: data, seaLevel: out.seaLevel, params };
    }

    disposeClimate(c) { this.release(c.elev, c.hydroA, c.hydroB, c.base); }

    /** CPU copy of the final hydrology fields (cube-face order of ARCHITECTURE 4.4) for the survey map; `height` is
     *  the coarse final elevation relative to sea level, `datum` the reference level of worlds without a sea */
    keepClimate(c) {
      const out = c.out, height = new Float32Array(c.elevation.length);
      for (let i = 0; i < height.length; i++) height[i] = c.elevation[i] + out.delta[i] - c.seaLevel;
      this.climate = { H: c.H, temperature: out.temperature, moisture: out.moisture, flow: out.flow, lake: out.lake, height, seaLevel: c.seaLevel, datum: out.datum || 0, params: c.params };
    }

    /** geology drivers from the final height `h32` of a `size` bake: {geoA (cube), d (drainage incl. segments)} */
    async drainage(climate, h32, size) {
      const spec = this.spec;
      const N = Math.max(64, Math.min(512, size >> 1));
      const small = this.cube('r32f', N);
      await this.bake(this.programs.down, [small], { uElev: h32 }, { cost: 0.2 });
      this.check();
      const height = await this.readCube(small);
      this.check();
      this.release(small);
      const hp = spec.hydrology;
      const d = await T.runDrainage({ size: N, height, hydroSize: climate.H, moisture: climate.out.moisture, seed: spec.noiseSeed & 0x7fffffff, dry: !hp.rivers.liquid, minCells: 4 });
      this.check();
      const geoA = this.cube('rgba16f', N);
      const a = new Float32Array(N * N * 4);
      for (let f = 0; f < 6; f++) {
        for (let k = 0; k < N * N; k++) { const c = f * N * N + k; a[k * 4] = d.flow[c]; a[k * 4 + 1] = d.fan[c]; a[k * 4 + 2] = d.prov[c]; a[k * 4 + 3] = d.basin[c]; }
        geoA.upload(a, { face: f });
      }
      return { geoA, d, height, N };
    }

    /** draw instanced segments into a cube map (MAX blending) */
    async rasterise(segments, target, mode, uniforms) {
      const gl = this.gl, glu = this.glu, prog = this.programs.segments;
      await this.task(() => {
        glu.resetState();
        for (let f = 0; f < 6; f++) { this.fbo([target], f); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
      });
      this.check();
      if (!segments || !segments.count) return;
      const mesh = this.own(glu.mesh({
        attributes: [
          { loc: 0, data: new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), size: 2 },
          { loc: 1, data: segments.a, size: 4, divisor: 1 },
          { loc: 2, data: segments.b, size: 4, divisor: 1 },
        ],
        count: 4, mode: gl.TRIANGLE_STRIP,
      }));
      const jobs = [];
      for (let f = 0; f < 6; f++) {
        jobs.push(this.task(() => {
          glu.resetState();
          this.fbo([target], f);
          glu.blend('max');
          const [u, v, n] = FACE_AXES[f];
          prog.use().set(Object.assign({ uU: u, uV: v, uN: n, uFace: f, uFaceSize: target.width, uMode: mode, uWidthScale: 1, uValleyScale: 1, uFootScale: 1 }, uniforms));
          mesh.draw(segments.count);
          glu.resetState();
        }, 0.3));
      }
      await Promise.all(jobs);
      this.release(mesh);
    }

    /** landform cube (r32f, heights relative to sea; 1e4 where no channel is in reach) and its elevation uniforms.
     *  Capped at 2048: the network is far coarser, and every bake (cube or tiled) samples the same cube. */
    async landform(climate, size) {
      const spec = this.spec, lf = spec.hydrology.erosion.landforms;
      const segs = climate.out.landSegs;
      const S = Math.min(size, 2048, this.glu.maxCubeSize);
      const n = segs ? segs.length / 12 : 0;
      const tex = this.cube('r32f', n ? S : 1);
      const gl = this.gl, glu = this.glu;
      if (!n) {
        for (let f = 0; f < 6; f++) tex.upload(new Float32Array([1e4]), { face: f });
        return { tex, uniforms: { uLand: tex, uElevLow: climate.elev, uLandform: [0, 0, 0, 0] } };
      }
      const A = new Float32Array(n * 4), B = new Float32Array(n * 4), Sv = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) for (let c = 0; c < 4; c++) { A[i * 4 + c] = segs[i * 12 + c]; B[i * 4 + c] = segs[i * 12 + 4 + c]; Sv[i * 4 + c] = segs[i * 12 + 8 + c]; }
      const mesh = this.own(glu.mesh({
        attributes: [
          { loc: 0, data: new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), size: 2 },
          { loc: 1, data: A, size: 4, divisor: 1 }, { loc: 2, data: B, size: 4, divisor: 1 }, { loc: 3, data: Sv, size: 4, divisor: 1 },
        ],
        count: 4, mode: gl.TRIANGLE_STRIP,
      }));
      const reach = climate.out.landReach, round = (lf.round ?? 0.7) * climate.out.landCell;
      const hard = this.cube('r32f', S);
      let fb = null, depth = null;
      const common = { uReach: reach, uSeed: (spec.noiseSeed + 7121) >>> 0, uVary: [lf.vary ?? 0.5, lf.warp ?? 0.3] };
      const pass = (target, f) => {
        glu.resetState();
        if (!fb) {
          fb = gl.createFramebuffer(); depth = gl.createRenderbuffer();
          gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
          gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, S, S);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + f, target.handle, 0);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
        gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
        gl.viewport(0, 0, S, S);
        const [u, v, nn] = FACE_AXES[f];
        gl.clearColor(1e4, 0, 0, 1); gl.clearDepth(1); gl.depthMask(true);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS);
        this.programs.landform.use().set(Object.assign({ uU: u, uV: v, uN: nn, uFace: f, uFaceSize: S }, common));
        mesh.draw(n);
        glu.resetState();
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      };
      const cost = (0.3 * n) / 20000;
      await Promise.all([0, 1, 2, 3, 4, 5].map((f) => this.task(() => pass(hard, f), cost)));
      this.check();
      gl.deleteFramebuffer(fb); gl.deleteRenderbuffer(depth);
      this.release(mesh);
      await this.bake(this.programs.landResolve, [tex], { uMin: hard, uRound: round }, { cost: 0.3 });
      this.check();
      this.release(hard);
      return { tex, uniforms: { uLand: tex, uElevLow: climate.elev, uLandform: [lf.residual ?? 0.4, lf.amount, lf.follow ?? 1, 0] } };
    }

    /** final elevation, normals, surface materials and clouds at `size` */
    async bakeStage(shared, climate, size, weight) {
      const spec = this.spec, programs = this.programs;
      const { features, lists } = shared;
      const softSize = Math.min(size, 4096);
      const useEmissive = T.surfaceHasEmissive(spec, features);
      const useLights = T.surfaceHasLights(spec, features);
      // river raster
      const riverTex = this.cube('rgba8', size);
      const rivers = climate.out.rivers && climate.out.rivers.length ? refineRivers(climate.out.rivers) : null;
      const rp = spec.hydrology.rivers, canyon = spec.terrain.canyons.strength;
      const widthRef = Number.isFinite(rp.widthRef) && rp.widthRef > 0 ? rp.widthRef : rp.width;
      await this.rasterise(rivers, riverTex, 0, { uWidthScale: rp.width, uValleyScale: 1 + 1.6 * clamp(canyon, 0, 1.5),
        uFootScale: widthRef > 0 ? rp.width / widthRef : 1 });   // 1 on every preset: only a user's edit moves the footprint
      // settlement network
      const civTex = this.cube('rgba8', Math.max(64, size >> 1));
      const civ = spec.surface.civilization > 0 ? T.buildSettlements(spec, climate) : null;
      await this.rasterise(civ, civTex, 1);
      this.check();
      this.step(weight * 0.03);

      // final elevation + masks
      const h32 = this.cube('r32f', size);
      const aux = [0, 1, 2, 3, 4].map(() => this.cube('rgba8', size));
      const tl = performance.now();
      const land = shared.modules.HAS_LANDFORMS ? await this.landform(climate, size) : null;
      this.check();
      if (land) this.info.timings[`landform${size}`] = Math.round(performance.now() - tl);
      const elevUniforms = Object.assign(this.elevationUniforms(shared, 1, size, climate), {
        uSeaLevel: climate.seaLevel, uHydroSize: climate.H, uHydroA: climate.hydroA, uHydroB: climate.hydroB,
        uBaseSurf: climate.base, uRiver: riverTex,
      }, land ? land.uniforms : null);
      await this.bake(programs.elevation, [h32, ...aux], elevUniforms, { cost: 3.2, tile: 256, weight: weight * 0.42 });
      this.check();
      if (land) this.release(land.tex);
      this.mark(`elev${size}`);

      // geology drivers: drainage, fans and basins from the final height
      let geoA = null, drainTex = null;
      if (this.geology) {
        const t0 = performance.now();
        const drivers = await this.drainage(climate, h32, size);
        const d = drivers.d;
        geoA = drivers.geoA;
        drainTex = this.cube('rgba8', size, true);
        await this.rasterise({ a: d.segA, b: d.segB, count: d.count }, drainTex, 0, { uWidthScale: 1, uValleyScale: 0.33 });
        await this.task(() => drainTex.generateMipmaps());
        this.check();
        this.info.timings[`geology${size}`] = Math.round(performance.now() - t0);
        this.info.drainSegments = d.count;
      }

      // A map that no writer can touch stays a 1x1 black cube; a large source gets its mipmaps only after the
      // downsample, so the temporary never carries the extra third.
      const emissiveMips = size <= softSize;
      const out = {
        height: this.cube('r16f', size, true), normal: this.cube('rgb10a2', size, true),
        albedo: this.cube('srgb8a8', size, true), material: this.cube('rgba8', size, true),
        emissive: useEmissive ? this.cube('r11g11b10f', size, emissiveMips) : this.blackCube(),
        lights: useLights ? this.cube('srgb8a8', size, emissiveMips) : this.blackCube(),
        ao: this.bakeAO ? this.cube('r8', size, true) : this.whiteCube(),
      };
      if (this.geology) { out.bed = this.cube('srgb8a8', size, true); out.drain = drainTex; }
      const hs = spec.terrain.heightScale;
      await this.bake(programs.normal, this.bakeAO ? [out.height, out.normal, out.ao] : [out.height, out.normal], {
        uElev: h32, uOcean: spec.ocean.enabled ? 1 : 0, uScale: hs * spec.terrain.normalStrength, uHeightScale: hs, uAOGain: 1.6,
      }, { cost: 0.7, mips: true, weight: weight * 0.05 });
      this.check();

      const surfaceUniforms = Object.assign(T.surfaceUniforms(spec, shared.layout), {
        uFootprint: 1.65 / size, uHeight: h32, uAux0: aux[0], uAux1: aux[1], uAux2: aux[2], uAux3: aux[3], uAux4: aux[4],
        uHydroB: climate.hydroB, uBaseSurf: climate.base, uHydroSize: climate.H, uRiver: riverTex, uCiv: civTex, uLists: lists,
      }, T.featureUniforms(features, spec, 'surface', { baker: this, layout: shared.layout, climate, size }, shared.featureOwned));
      if (this.geology) Object.assign(surfaceUniforms, { uGeoA: geoA, uDrain: drainTex, uHydroA: climate.hydroA, uGeoSize: geoA.width });
      // null entries keep the output locations: the framebuffer sets those draw buffers to NONE
      const surfaceTargets = [out.albedo, out.material, useEmissive ? out.emissive : null, useLights ? out.lights : null]
        .concat(out.bed ? [out.bed] : []);
      await this.bake(programs.surface, surfaceTargets, surfaceUniforms, { cost: 2.2, tile: 256, mips: true, weight: weight * 0.32 });
      this.check();
      this.mark(`surf${size}`);
      this.release(h32, ...aux, riverTex, civTex, geoA);   // free the large temporaries before the downsample and cloud pass
      if (size > softSize) {
        // soft emissive / lights: resample the finished large maps, mip the 4096 copies, drop the sources before clouds
        if (useEmissive) {
          const small = this.cube('r11g11b10f', softSize, true);
          await this.bake(programs.resample, [small], { uSrc: out.emissive }, { cost: 0.35, mips: true });
          this.check();
          this.release(out.emissive);
          out.emissive = small;
        }
        if (useLights) {
          const small = this.cube('srgb8a8', softSize, true);
          await this.bake(programs.resample, [small], { uSrc: out.lights }, { cost: 0.35, mips: true });
          this.check();
          this.release(out.lights);
          out.lights = small;
        }
      }
      // the cloud maps are allocated only now, which keeps the memory peak about 1 GB lower at the max tier.
      // They are soft maps: 4096 is as sharp as the old Max tier, so a larger bake cannot add visible detail.
      out.clouds = this.cube('rgba8', softSize, true);
      if (T.cloudUsesTint(spec)) out.cloudTint = this.cube('rgba8', softSize, true);   // colour per cloud system

      const cloudUniforms = Object.assign(T.cloudUniforms(spec, shared.layout), {
        uFootprint: 1.65 / softSize, uBaseSurf: climate.base, uHydroB: climate.hydroB, uHydroSize: climate.H, uLists: lists,
      }, T.featureUniforms(features, spec, 'clouds', { baker: this, layout: shared.layout, climate, size: softSize }, shared.featureOwned));
      await this.bake(programs.clouds, out.cloudTint ? [out.clouds, out.cloudTint] : [out.clouds], cloudUniforms, { cost: 1.6, tile: 256, mips: true, weight: weight * 0.18 });
      this.check();
      this.mark(`clouds${size}`);
      return out;
    }

    publish(set) {
      const old = this.textures;
      this.textures = set;
      this.version++;
      if (old) this.release(...Object.values(old));
      if (this.owner && this.owner !== this && 'needsRedraw' in this.owner) this.owner.needsRedraw = true;
    }
  }

  T.Baker = Baker;
  T.FACE_AXES = FACE_AXES;
})();
