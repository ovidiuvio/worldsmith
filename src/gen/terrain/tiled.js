// Tiled export of the terrestrial surface maps at a virtual cube face of up to 32768 texels.
//   await WS.gen.terrain.tiledExport(app, { size, tile, maps, faces, window, planet, onPlan, sink, onProgress }) -> manifest
// GPU memory depends on the tile size, not on the face size. Whole-planet inputs (layout, hydrology, climate, tectonics,
// drainage) are computed once as cube maps exactly like the Max bake; a "reference stage" at min(size, 6144) supplies the
// river cube for wide lookups, the height range and the geology drivers. Each tile then bakes 2D windows of the face
// (river raster, elevation + masks, settlements, drainage) with aprons wide enough for every neighbour or warped read
// of its inner pixels, and renders the output maps of the inner pixels with the TILED variants of the bake shaders.
// planet: P (power of two, 256..4096, size % P == 0, tile % (size / P) == 0, whole planet) also delivers every texture of
// the app's cube bake as 'planet:<name>' pieces of P faces: exact box averages of each tile, taken on the GPU (sRGB maps
// in linear light, normals as vectors).  maps: [] then skips the full-resolution maps.
// tools/bake-maps.mjs drives it from the command line; test/browser/tiled-check.mjs compares it with the cube bake.
(function () {
  'use strict';
  const WS = window.WS;
  const T = WS.gen.terrain;

  const LOOK = 6144;            // texel size that defines effect radii above the Max bake (curvature, relief rings, AO)
  // angular reach (radians) of the warped lookups of the surface and elevation shaders, with a margin
  const RIVER_WARP = 0.019;     // riverWarp: three octaves, |w| <= sqrt(3) * 0.01
  const CIV_WARP = 0.0055;      // 0.0035 * twarp(p, 160, 3)
  const DRAIN_WARP = 0.0012;    // 0.0008 * twarp(p, 330, 2)
  const CHUNK = 256;            // scissored draw size: every queue task stays short (GPU watchdog)

  // the files of the app's export (src/ui/export.js planMaps / MODES) for the object-space terrestrial maps
  const MAPS = [
    { id: 'albedo', file: 'albedo.png', kind: 'png', channels: 3, depth: 8, srgb: true, pass: 'surface' },
    { id: 'albedo:alpha', alias: 'roughness', file: 'roughness.png', kind: 'png', channels: 1, depth: 8, srgb: false, pass: 'surface' },
    { id: 'height', file: 'height.png', kind: 'png', channels: 1, depth: 16, srgb: false, pass: 'normal' },
    { id: 'normal:object', alias: 'normal', file: 'normal_object.png', kind: 'png', channels: 3, depth: 16, srgb: false, pass: 'normal' },
    { id: 'material', file: 'material.png', kind: 'png', channels: 4, depth: 8, srgb: false, pass: 'surface' },
    { id: 'emissive', file: 'emissive.hdr', kind: 'hdr', channels: 3, depth: 32, srgb: false, pass: 'surface' },
    { id: 'lights', file: 'lights.png', kind: 'png', channels: 3, depth: 8, srgb: true, pass: 'surface' },
    { id: 'clouds', file: 'clouds.png', kind: 'png', channels: 4, depth: 8, srgb: false, pass: 'clouds' },
    // not part of the app's export: sky visibility of airless worlds, only when asked for
    { id: 'ao', file: 'ao.png', kind: 'png', channels: 1, depth: 8, srgb: false, pass: 'normal', extra: true },
  ];

  // the textures of the app's renderer (Baker.bakeStage's `out` set): format in the app, bytes per pixel of a planet piece,
  // and the format of the downsample target (float pieces are read from rgba32f)
  const PLANET = [
    { name: 'height', format: 'r16f', bytesPerPixel: 4, target: 'rgba32f' },          // float32
    { name: 'normal', format: 'rgb10a2', bytesPerPixel: 4, target: 'rgb10a2', unit: true },
    { name: 'albedo', format: 'srgb8a8', bytesPerPixel: 4, target: 'srgb8a8' },
    { name: 'material', format: 'rgba8', bytesPerPixel: 4, target: 'rgba8' },
    { name: 'emissive', format: 'r11g11b10f', bytesPerPixel: 12, target: 'rgba32f' }, // float32 RGB
    { name: 'lights', format: 'srgb8a8', bytesPerPixel: 4, target: 'srgb8a8' },
    { name: 'ao', format: 'r8', bytesPerPixel: 1, target: 'r8' },
    { name: 'bed', format: 'srgb8a8', bytesPerPixel: 4, target: 'srgb8a8' },
    { name: 'drain', format: 'rgba8', bytesPerPixel: 4, target: 'rgba8' },
    { name: 'clouds', format: 'rgba8', bytesPerPixel: 4, target: 'rgba8' },
    { name: 'cloudTint', format: 'rgba8', bytesPerPixel: 4, target: 'rgba8' },
  ];

  // exact box average of uFactor x uFactor texels.  Fetching an sRGB texture returns linear light and an sRGB target
  // encodes it again; uUnit averages encoded vectors and renormalises them
  const BOX_FS = `
uniform sampler2D uSrc;
uniform ivec2 uSrcOrigin;    // source texel of output pixel (0,0)
uniform int uFactor, uUnit;
out vec4 o;
void main() {
  ivec2 base = uSrcOrigin + ivec2(gl_FragCoord.xy) * uFactor;
  vec4 sum = vec4(0.0);
  for (int j = 0; j < uFactor; j++) {
    vec4 row = vec4(0.0);
    for (int i = 0; i < uFactor; i++) row += texelFetch(uSrc, base + ivec2(i, j), 0);
    sum += row;
  }
  o = sum / float(uFactor * uFactor);
  if (uUnit == 1) {
    vec3 n = o.xyz * 2.0 - 1.0;
    o = vec4(n / max(length(n), 1e-6) * 0.5 + 0.5, 1.0);
  }
}`;

  // min / max of a float cube, 16 x 16 texels per output texel
  const MINMAX_FS = `
#include "cube"
uniform samplerCube uElev;
uniform int uFace; uniform float uFaceSize;
out vec4 o;
void main() {
  vec2 base = floor(gl_FragCoord.xy) * 16.0;
  float lo = 1e30, hi = -1e30;
  for (int j = 0; j < 16; j++) for (int i = 0; i < 16; i++) {
    vec2 px = base + vec2(float(i), float(j)) + 0.5;
    if (px.x > uFaceSize || px.y > uFaceSize) continue;
    float h = textureLod(uElev, cubeDir(uFace, px / uFaceSize), 0.0).r;
    lo = min(lo, h); hi = max(hi, h);
  }
  o = vec4(lo, hi, 0.0, 1.0);
}`;

  // exact copy of a 2D target into the float read-back strip
  const READ_FS = `
uniform sampler2D uSrc;
uniform ivec2 uOffset;
out vec4 o;
void main() { o = texelFetch(uSrc, ivec2(gl_FragCoord.xy) + uOffset, 0); }`;

  const pow2 = (n) => 2 ** Math.ceil(Math.log2(Math.max(1, n)));
  const even = (x) => x - (((x % 2) + 2) % 2);   // even floor: pixel quads (cloud derivatives) align with the virtual face
  const cancelled = (e) => e && e.cancelled;

  /** largest radial stretch 1 + u^2 + v^2 of the gnomonic face over a rectangle of virtual texels */
  function stretch(N, x0, y0, x1, y1) {
    const c = (x) => Math.abs((2 * x) / N - 1);
    const u = Math.max(c(x0), c(x1)), v = Math.max(c(y0), c(y1));
    return 1 + u * u + v * v;
  }

  class TiledBaker extends T.Baker {
    // the Baker constructor starts run(): the whole-cube pipeline is replaced by exportTiles()
    run() { return Promise.resolve(); }

    /** compiled alongside the reference programs by prepare() */
    tiledPrograms(features, modules) {
      const set = this.createPrograms(features, modules, { TILED: true }, this.bakeAO, [
        { id: 'minmax', priority: 0, program: () => ({ fs: MINMAX_FS, name: 'tiled-minmax' }) },
        { id: 'read', priority: 0, program: () => ({ fs: READ_FS, name: 'tiled-read' }) },
        { id: 'box', priority: 0, program: () => ({ fs: BOX_FS, name: 'tiled-box' }) },
      ]);
      return {
        manager: set.manager,
        finish: () => {
          const p = set.finish();
          // every TILED variant: no other user shares them
          this.ownPrograms = Object.values(p).filter(Boolean).flatMap((v) => (v instanceof WS.core.Passes.Chain ? v.programs : [v]));
          return { elevation: p.elevation, normal: p.normal, segments: p.segments, surface: p.surface, clouds: p.clouds, minmax: p.minmax, read: p.read, box: p.box };
        },
      };
    }

    tex2D(format, size) { return this.own(this.glu.texture2D({ width: size, height: size, format })); }

    /** scissored render of `rect` of a 2D target set, in pieces of `chunk` pixels square on the queue */
    tileBake(program, targets, uniforms, local, rect, cost, chunk = CHUNK) {
      const gl = this.gl, glu = this.glu;
      return new Promise((resolve, reject) => {
        for (let y = rect.y; y < rect.y + rect.h; y += chunk) for (let x = rect.x; x < rect.x + rect.w; x += chunk) {
          const w = Math.min(chunk, rect.x + rect.w - x), h = Math.min(chunk, rect.y + rect.h - y);
          this.queue.push(() => {
            if (this.disposed) return;
            try {
              if (program instanceof WS.core.Passes.Chain) {
                program.run({ bindFinal: () => this.fbo(targets, 0), x, y, w, h, uniforms, local });
              } else {
                glu.resetState();
                this.fbo(targets, 0);
                gl.enable(gl.SCISSOR_TEST);
                gl.scissor(x, y, w, h);
                program.use();
                program.set(uniforms);
                program.set(local);
                glu.drawFullscreen();
                gl.disable(gl.SCISSOR_TEST);
              }
            } catch (e) { reject(e); }
          }, { cost: Math.max(0.02, (cost * w * h) / (512 * 512)), owner: this.owner });
        }
        this.queue.push(() => { if (this.disposed) reject({ cancelled: true }); else resolve(); }, { cost: 0.1, owner: this.owner, barrier: true });
      });
    }

    /** segment raster (MAX blending) into a window of face `face` of a virtual face of `virtual` texels */
    rasteriseWindow(set, target, face, origin, virtual, mode, uniforms) {
      const gl = this.gl, glu = this.glu, prog = this.tp.segments;
      return this.task(() => {
        glu.resetState();
        this.fbo([target], 0);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        if (!set) return;
        glu.blend('max');
        const [u, v, n] = T.FACE_AXES[face];
        prog.use().set(Object.assign({ uU: u, uV: v, uN: n, uFace: face, uFaceSize: virtual, uTargetSize: target.width, uTileOrigin: origin,
          uMode: mode, uWidthScale: 1, uValleyScale: 1, uFootScale: 1 }, uniforms));
        set.mesh.draw(set.count);
        glu.resetState();
      }, 0.5);
    }

    segmentSet(segments) {
      if (!segments || !segments.count) return null;
      const gl = this.gl;
      const mesh = this.own(this.glu.mesh({
        attributes: [
          { loc: 0, data: new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), size: 2 },
          { loc: 1, data: segments.a, size: 4, divisor: 1 },
          { loc: 2, data: segments.b, size: 4, divisor: 1 },
        ],
        count: 4, mode: gl.TRIANGLE_STRIP,
      }));
      return { mesh, count: segments.count };
    }

    /** waits until the GPU finished everything issued so far */
    async idle() {
      const gl = this.gl;
      let sync = null;
      await this.task(() => { sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush(); }, 0.01);
      await new Promise((resolve) => {
        const poll = () => {
          if (this.disposed || gl.isContextLost() || gl.clientWaitSync(sync, 0, 0) !== gl.TIMEOUT_EXPIRED) { resolve(); return; }
          setTimeout(poll, 2);
        };
        poll();
      });
      gl.deleteSync(sync);
      if (this.disposed) throw { cancelled: true };
    }

    /** [min, max] of a float cube (reference heights) */
    async cubeRange(tex) {
      const gl = this.gl, glu = this.glu, N = tex.width, M = Math.ceil(N / 16);
      const t = this.tex2D('rgba32f', M);
      const px = new Float32Array(M * M * 4);
      let lo = Infinity, hi = -Infinity;
      for (let f = 0; f < 6; f++) {
        await this.task(() => {
          glu.resetState();
          this.fbo([t], 0);
          this.tp.minmax.use().set({ uElev: tex, uFace: f, uFaceSize: N });
          glu.drawFullscreen();
        }, 1);
        await this.idle();
        this.fbo([t], 0);
        gl.readPixels(0, 0, M, M, gl.RGBA, gl.FLOAT, px);
        for (let i = 0; i < px.length; i += 4) { if (px[i] < lo) lo = px[i]; if (px[i + 1] > hi) hi = px[i + 1]; }
      }
      this.release(t);
      return [lo, hi];
    }

    /** read rows of a 2D target: bytes (RGBA8) or floats (RGBA32F, through the exact copy pass) */
    readRows(target, x, y, w, rows, float, out) {
      const gl = this.gl, glu = this.glu;
      if (!float) {
        this.fbo([target], 0);
        gl.readPixels(x, y, w, rows, gl.RGBA, gl.UNSIGNED_BYTE, out);
        return out;
      }
      const s = this.scratch;
      glu.resetState();
      this.fbo([s], 0);
      gl.viewport(0, 0, w, rows);
      this.tp.read.use().set({ uSrc: target, uOffset: [x, y] });
      glu.drawFullscreen();
      gl.readPixels(0, 0, w, rows, gl.RGBA, gl.FLOAT, out);
      return out;
    }

    /** one planet piece: box average `src` from texel `origin` into `target`, then read it in the piece's layout */
    async planetPiece(def, src, origin, target, factor, w, h) {
      const gl = this.gl;
      // a draw reads at most about 2048 x 2048 source texels
      const chunk = Math.max(8, Math.min(CHUNK, Math.floor(2048 / factor)));
      await this.tileBake(this.tp.box, [target], { uSrc: src, uFactor: factor, uUnit: def.unit ? 1 : 0 }, { uSrcOrigin: origin },
        { x: 0, y: 0, w, h }, (factor * factor) / 32, chunk);
      await this.idle();
      const n = w * h;
      this.fbo([target], 0);
      if (def.target === 'rgba32f') {
        const px = new Float32Array(n * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, px);
        const c = def.bytesPerPixel / 4, out = new Float32Array(n * c);
        for (let i = 0; i < n; i++) for (let k = 0; k < c; k++) out[i * c + k] = px[i * 4 + k];
        return new Uint8Array(out.buffer);
      }
      if (def.target === 'rgb10a2') {
        const px = new Uint32Array(n);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_INT_2_10_10_10_REV, px);
        return new Uint8Array(px.buffer);
      }
      const px = new Uint8Array(n * 4);          // sRGB targets read back as stored (encoded) bytes
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      if (def.target !== 'r8') return px;
      const out = new Uint8Array(n);
      for (let i = 0; i < n; i++) out[i] = px[i * 4];
      return out;
    }

    glError() {
      const gl = this.gl;
      if (gl.isContextLost()) return new Error('The WebGL context was lost during the tiled export.');
      const e = gl.getError();
      if (e === gl.NO_ERROR) return null;
      if (e === gl.OUT_OF_MEMORY) return new Error('The GPU ran out of memory during the tiled export (use a smaller tile).');
      return new Error(`WebGL error 0x${e.toString(16)} during the tiled export.`);
    }

    // -------- the export
    async exportTiles(o) {
      const spec = this.spec, glu = this.glu, gl = this.gl;
      const { N, tile, faces, win, maps, planet, onPlan, sink, onProgress } = o;
      const factor = planet ? N / planet : 0;
      const want = new Set(maps.map((m) => m.id));
      const need = {
        surface: !!planet || maps.some((m) => m.pass === 'surface'),
        normal: !!planet || maps.some((m) => m.pass === 'normal'),
        clouds: !!planet || want.has('clouds'),
      };
      need.elev = need.surface || need.normal;
      const app = o.formats === 'app';    // the formats of the cube bake (exact comparison); otherwise full float precision
      const L = Math.min(N, LOOK);
      const progress = (f, label) => { if (onProgress) onProgress(Math.min(1, f), label); };
      gl.getError();
      progress(0, 'Compiling shaders');
      const planetAO = !!planet && o.airless;      // the app bakes sky visibility for airless worlds
      this.bakeAO = want.has('ao') || planetAO;
      const shared = await this.prepare((features, modules) => this.tiledPrograms(features, modules));
      this.tp = shared.programs;
      const { features, layout, lists, featureOwned } = shared;
      this.check();

      // ---- whole-planet stage: hydrology and climate exactly like the cube bake
      const refSize = Math.min(N, LOOK, glu.maxCubeSize);
      const hydroSize = Math.min(this.quality.hydroSize, refSize);
      progress(0.01, 'Hydrology');
      const climate = await this.runWorld(shared, hydroSize, 0);
      this.mark('hydrology');
      const rp = spec.hydrology.rivers, canyon = spec.terrain.canyons.strength;
      const widthRef = Number.isFinite(rp.widthRef) && rp.widthRef > 0 ? rp.widthRef : rp.width;
      const riverU = { uWidthScale: rp.width, uValleyScale: 1 + 1.6 * WS.core.math.clamp(canyon, 0, 1.5), uFootScale: widthRef > 0 ? rp.width / widthRef : 1 };
      const rivers = climate.out.rivers && climate.out.rivers.length ? T.refineRivers(climate.out.rivers) : null;
      // landform cube: whole-planet input like the hydrology fields (the cube bake samples the same 2048 cube)
      const land = shared.modules.HAS_LANDFORMS ? await this.landform(climate, refSize) : null;
      this.check();
      const elevBase = Object.assign(this.elevationUniforms(shared, 1, N, climate), {
        uSeaLevel: climate.seaLevel, uHydroSize: climate.H, uHydroA: climate.hydroA, uHydroB: climate.hydroB, uBaseSurf: climate.base,
      }, land ? land.uniforms : null);

      // ---- reference stage at min(N, 6144): river cube, height range, geology drivers
      let riverFar = null, geo = null, range = null;
      if (need.surface || want.has('height')) {
        progress(0.03, 'Reference rivers');
        riverFar = this.cube('rgba8', refSize);
        await this.rasterise(rivers, riverFar, 0, riverU);
        this.check();
      }
      if (want.has('height') || (need.surface && this.geology)) {
        progress(0.04, 'Reference elevation');
        const h32 = this.cube('r32f', refSize);
        const u = Object.assign(this.elevationUniforms(shared, 1, refSize, climate), {
          uSeaLevel: climate.seaLevel, uHydroSize: climate.H, uHydroA: climate.hydroA, uHydroB: climate.hydroB, uBaseSurf: climate.base, uRiver: riverFar,
        }, land ? land.uniforms : null);
        await this.bake(this.programs.elevation, [h32, null, null, null, null, null], u, { cost: 3.2, tile: 256 });
        this.check();
        this.mark(`reference${refSize}`);
        if (want.has('height')) {
          const [lo, hi] = await this.cubeRange(h32);
          const m = 0.1 * Math.max(hi - lo, 1e-3);
          range = [lo - m, hi + m];
        }
        if (need.surface && this.geology) {
          geo = await this.drainage(climate, h32, refSize);
          this.info.drainSegments = geo.d.count;
          this.mark('geology');
        }
        this.release(h32);
      }
      if (!need.surface && riverFar) { this.release(riverFar); riverFar = null; }

      // ---- tiles and their aprons
      const tiles = [];
      for (const face of faces) for (let y = win.y; y < win.y + win.height; y += tile) for (let x = win.x; x < win.x + win.width; x += tile) {
        tiles.push({ face, x0: x, y0: y, w: Math.min(tile, win.x + win.width - x), h: Math.min(tile, win.y + win.height - y) });
      }
      const Nc = Math.max(64, N >> 1);
      const elevRad = Math.max(this.bakeAO ? 68 / L : 0, need.surface && this.geology ? 52 / L : 0);
      const elevTex = 2 + (need.surface ? 3 * N / L : 0);
      for (const t of tiles) {
        let a = 0;
        for (let it = 0; it < 3; it++) {
          const tpr = (N / 2) * stretch(N, t.x0 - a, t.y0 - a, t.x0 + t.w + a, t.y0 + t.h + a);   // texels per radian
          t.ah = Math.ceil(elevTex + elevRad * tpr) + 2;
          t.ar = t.ah + Math.ceil(RIVER_WARP * tpr) + 2;
          t.ad = Math.ceil(DRAIN_WARP * tpr) + 3;
          t.ac = Math.ceil(CIV_WARP * tpr * Nc / N) + 3;
          a = t.ar;
        }
        t.ix = even(t.x0); t.iy = even(t.y0);
        t.ex = even(t.x0 - t.ah); t.ey = even(t.y0 - t.ah);
        t.rx = even(t.x0 - t.ar); t.ry = even(t.y0 - t.ar);
        t.dx = even(t.x0 - t.ad); t.dy = even(t.y0 - t.ad);
        t.cx = even(Math.floor((t.x0 * Nc) / N) - t.ac); t.cy = even(Math.floor((t.y0 * Nc) / N) - t.ac);
        t.ew = t.x0 + t.w + t.ah - t.ex; t.eh = t.y0 + t.h + t.ah - t.ey;
        t.rw = t.x0 + t.w + t.ar - t.rx; t.rh = t.y0 + t.h + t.ar - t.ry;
        t.dw = t.x0 + t.w + t.ad - t.dx; t.dh = t.y0 + t.h + t.ad - t.dy;
        t.cw = Math.ceil(((t.x0 + t.w) * Nc) / N) + t.ac - t.cx; t.ch = Math.ceil(((t.y0 + t.h) * Nc) / N) + t.ac - t.cy;
      }
      // window textures are powers of two: the window coordinate (st * size - origin) / texSize is then exact, so a
      // texel's value never depends on where its tile starts
      const maxOf = (f) => tiles.reduce((m, t) => Math.max(m, f(t)), 0);
      const sizes = {
        elev: pow2(maxOf((t) => Math.max(t.ew, t.eh))), river: pow2(maxOf((t) => Math.max(t.rw, t.rh))),
        drain: pow2(maxOf((t) => Math.max(t.dw, t.dh))), civ: pow2(maxOf((t) => Math.max(t.cw, t.ch))),
        inner: tile + 2,
      };
      const limit = glu.maxTextureSize;
      if (need.elev && sizes.river > limit) throw new Error(`Tile ${tile} needs ${sizes.river}² apron windows, more than this GPU's ${limit}: use a smaller tile.`);

      // the textures the app's cube bake makes for this world (its 1x1 fallbacks are left out)
      const writes = { emissive: T.surfaceHasEmissive(spec, features), lights: T.surfaceHasLights(spec, features) };
      const optional = { emissive: writes.emissive, lights: writes.lights, ao: planetAO, bed: this.geology, drain: this.geology,
        cloudTint: !!planet && T.cloudUsesTint(spec) };
      const planetTex = planet ? PLANET.filter((d) => optional[d.name] === undefined || optional[d.name]) : [];
      const inPlanet = new Set(planetTex.map((d) => d.name));

      // ---- GPU resources of the tile loop (allocated once, reused by every tile)
      const R = {};
      if (need.elev) {
        R.river = this.tex2D('rgba8', sizes.river);
        R.elev = this.tex2D('r32f', sizes.elev);
        R.aux = [0, 1, 2, 3, 4].map(() => (need.surface ? this.tex2D('rgba8', sizes.elev) : null));
      }
      const ti = sizes.inner;
      if (need.normal) {
        R.height = want.has('height') || planet ? this.tex2D(app ? 'r16f' : 'r32f', ti) : null;
        R.normal = want.has('normal:object') || !R.height || planet ? this.tex2D(app ? 'rgb10a2' : 'rgba32f', ti) : null;
        R.ao = this.bakeAO ? this.tex2D('r8', ti) : null;
      }
      const useEmissive = want.has('emissive') || inPlanet.has('emissive'), useLights = want.has('lights') || inPlanet.has('lights');
      if (need.surface) {
        R.albedo = want.has('albedo') || want.has('albedo:alpha') || planet ? this.tex2D('srgb8a8', ti) : null;
        R.material = want.has('material') || !R.albedo || planet ? this.tex2D('rgba8', ti) : null;
        R.bed = inPlanet.has('bed') ? this.tex2D('srgb8a8', ti) : null;
        // only a full-resolution emissive map needs more than the app's format
        R.emissive = useEmissive ? this.tex2D(app || !want.has('emissive') ? 'r11g11b10f' : 'rgba16f', ti) : null;
        R.lights = useLights ? this.tex2D('srgb8a8', ti) : null;
      }
      if (need.clouds) R.clouds = this.tex2D('rgba8', ti);
      if (inPlanet.has('cloudTint')) R.cloudTint = this.tex2D('rgba8', ti);
      const small = {};             // downsample targets, one per format
      for (const d of planetTex) if (!small[d.target]) small[d.target] = this.tex2D(d.target, tile / factor);
      const STRIP = Math.max(1, Math.min(tile, Math.floor((1 << 22) / tile)));
      this.scratch = this.own(glu.texture2D({ width: ti, height: STRIP, format: 'rgba32f', filter: 'nearest' }));

      const civ = need.surface && spec.surface.civilization > 0 ? T.buildSettlements(spec, climate) : null;
      const sets = {
        river: need.elev ? this.segmentSet(rivers) : null,
        civ: this.segmentSet(civ),
        drain: geo ? this.segmentSet({ a: geo.d.segA, b: geo.d.segB, count: geo.d.count }) : null,
      };
      if (need.surface && civ) R.civ = this.tex2D('rgba8', sizes.civ);
      if (geo) R.drain = this.tex2D('rgba8', sizes.drain);

      const hs = spec.terrain.heightScale;
      const normalBase = { uElev: R.elev, uOcean: spec.ocean.enabled ? 1 : 0, uScale: hs * spec.terrain.normalStrength, uHeightScale: hs, uAOGain: 1.6 };
      let surfaceBase = null, cloudBase = null;
      if (need.surface) {
        surfaceBase = Object.assign(T.surfaceUniforms(spec, layout), {
          uFootprint: 1.65 / N, uHeight: R.elev, uAux0: R.aux[0], uAux1: R.aux[1], uAux2: R.aux[2], uAux3: R.aux[3], uAux4: R.aux[4],
          uHydroB: climate.hydroB, uBaseSurf: climate.base, uHydroSize: climate.H, uRiver: R.river, uRiverFar: riverFar, uCiv: R.civ || null, uLists: lists,
        }, T.featureUniforms(features, spec, 'surface', { baker: this, layout, climate, size: N }, featureOwned));
        if (geo) Object.assign(surfaceBase, { uGeoA: geo.geoA, uDrain: R.drain, uHydroA: climate.hydroA, uGeoSize: geo.geoA.width });
      }
      if (need.clouds) {
        cloudBase = Object.assign(T.cloudUniforms(spec, layout), {
          uFootprint: 1.65 / N, uBaseSurf: climate.base, uHydroB: climate.hydroB, uHydroSize: climate.H, uLists: lists,
        }, T.featureUniforms(features, spec, 'clouds', { baker: this, layout, climate, size: N }, featureOwned));
      }

      // ---- plan
      const plan = {
        size: N, tile, faces: faces.slice(), window: { ...win },
        maps: maps.map((m) => ({ id: m.id, file: m.file, kind: m.kind, channels: m.channels, depth: m.depth, srgb: m.srgb, range: m.id === 'height' ? range.slice() : undefined })),
        meta: {
          generator: `Worldsmith ${WS.VERSION || ''}`.trim(), type: o.type, seed: o.seed, name: spec.name,
          conventions: {
            space: 'object space, +Y is the north pole, planet radius 1',
            cubeFaces: 'OpenGL cube map order and orientation (px nx py ny pz nz), first image row is t = 0',
            height: 'terrain units, 0 = sea level; surface radius = 1 + heightScale * height (liquid surfaces at 0)',
            heightDecode: 'value = range[0] + sample / 65535 * (range[1] - range[0])',
            window: 'output images are the window rectangle of each face, in virtual face texels',
          },
          heightScale: spec.terrain.heightScale, seaLevelAtZero: !!spec.ocean.enabled,
          virtualFaceSize: N, referenceSize: refSize, lookSize: L, hydroSize: climate.H,
          precision: app ? 'cube-bake formats' : 'float targets (height r32f, normal rgba32f, emissive rgba16f)',
          ...(range ? { heightRange: range.slice() } : null),
        },
        spec: WS.gen.clone(o.spec),
      };
      if (planet) {
        plan.planet = {
          size: planet,
          textures: planetTex.map(({ name, format, bytesPerPixel }) => ({ name, format, bytesPerPixel })),
          info: WS.gen.clone(this.info),
        };
      }
      if (onPlan) await onPlan(plan);
      this.check();
      const t0 = performance.now();
      this.mark('tilesStart');

      // ---- tiles
      const clipped = { height: 0 };
      const tileMs = [];
      for (let k = 0; k < tiles.length; k++) {
        const t = tiles[k], f = t.face, ts = performance.now();
        const label = `Face ${['px', 'nx', 'py', 'ny', 'pz', 'nz'][f]} tile ${t.x0 - win.x},${t.y0 - win.y}`;
        progress(0.08 + 0.92 * (k / tiles.length), label);
        const common = { uFace: f, uFaceSize: N, uLookSize: L };
        const inner = { x: t.x0 - t.ix, y: t.y0 - t.iy, w: t.w, h: t.h };
        if (need.elev) {
          await this.rasteriseWindow(sets.river, R.river, f, [t.rx, t.ry], N, 0, riverU);
          await this.tileBake(this.tp.elevation, [R.elev, ...R.aux], Object.assign({}, elevBase, { uRiver: R.river }),
            Object.assign({ uTileOrigin: [t.ex, t.ey], uRiverWin: [t.rx, t.ry, R.river.width, N] }, common), { x: 0, y: 0, w: t.ew, h: t.eh }, 3.2);
        }
        const elevWin = need.elev ? [t.ex, t.ey, R.elev.width, N] : [0, 0, 1, 1];
        if (need.normal) {
          await this.tileBake(this.tp.normal, [R.height, R.normal, R.ao].filter((x, i) => i < 2 || x), normalBase,
            Object.assign({ uTileOrigin: [t.ix, t.iy], uElevWin: elevWin }, common), inner, 0.7);
        }
        if (need.surface) {
          if (R.civ) await this.rasteriseWindow(sets.civ, R.civ, f, [t.cx, t.cy], Nc, 1, {});
          if (R.drain) await this.rasteriseWindow(sets.drain, R.drain, f, [t.dx, t.dy], N, 0, { uWidthScale: 1, uValleyScale: 0.33 });
          const local = Object.assign({
            uTileOrigin: [t.ix, t.iy], uElevWin: elevWin, uRiverWin: [t.rx, t.ry, R.river.width, N],
            uCivWin: R.civ ? [t.cx, t.cy, R.civ.width, Nc] : [0, 0, 1, 1], uDrainWin: R.drain ? [t.dx, t.dy, R.drain.width, N] : [0, 0, 1, 1],
          }, common);
          // beside an rgba16f emissive target the bed's alpha came out wrong along thin lines (Apple GPU, Metal): the bed
          // then gets a pass of its own
          const split = R.bed && R.emissive && R.emissive.format === 'rgba16f';
          const targets = [R.albedo, R.material, R.emissive, R.lights].concat(R.bed && !split ? [R.bed] : []);
          await this.tileBake(this.tp.surface, targets, surfaceBase, local, inner, 2.2);
          if (split) await this.tileBake(this.tp.surface, [null, null, null, null, R.bed], surfaceBase, local, inner, 2.2);
        }
        if (need.clouds) {
          await this.tileBake(this.tp.clouds, R.cloudTint ? [R.clouds, R.cloudTint] : [R.clouds], cloudBase,
            Object.assign({ uTileOrigin: [t.ix, t.iy] }, common), inner, 1.6);
        }
        await this.idle();
        let err = this.glError();
        if (err) throw err;

        // read back and deliver every map of this tile
        const n = t.w * t.h;
        const pieces = maps.map((m) => ({ m, data: new Uint8Array(n * m.channels * (m.kind === 'hdr' ? 4 : m.depth / 8)) }));
        const strip = pieces.length ? t.w * STRIP * 4 : 0;
        const bytes = new Uint8Array(strip), floats = new Float32Array(strip);
        const source = { 'albedo': R.albedo, 'albedo:alpha': R.albedo, 'material': R.material, 'lights': R.lights, 'clouds': R.clouds, 'ao': R.ao,
          'height': R.height, 'normal:object': R.normal, 'emissive': R.emissive };
        for (const p of pieces) {
          const m = p.m, float = m.id === 'height' || m.id === 'normal:object' || m.id === 'emissive';
          const out = p.data, dv = new DataView(out.buffer);
          const f32 = m.kind === 'hdr' ? new Float32Array(out.buffer) : null;
          for (let r0 = 0; r0 < t.h; r0 += STRIP) {
            const rows = Math.min(STRIP, t.h - r0);
            const px = this.readRows(source[m.id], inner.x, inner.y + r0, t.w, rows, float, float ? floats : bytes);
            const base = r0 * t.w, cnt = rows * t.w;
            if (m.id === 'albedo' || m.id === 'lights') for (let i = 0; i < cnt; i++) { const j = (base + i) * 3; out[j] = px[i * 4]; out[j + 1] = px[i * 4 + 1]; out[j + 2] = px[i * 4 + 2]; }
            else if (m.id === 'albedo:alpha') for (let i = 0; i < cnt; i++) out[base + i] = px[i * 4 + 3];
            else if (m.id === 'ao') for (let i = 0; i < cnt; i++) out[base + i] = px[i * 4];
            else if (m.id === 'material' || m.id === 'clouds') out.set(px.subarray(0, cnt * 4), base * 4);
            else if (m.id === 'height') {
              const lo = range[0], kq = 65535 / (range[1] - range[0]);
              for (let i = 0; i < cnt; i++) {
                let v = Math.round((px[i * 4] - lo) * kq);
                if (v > 65535 || v < 0 || !(v === v)) { clipped.height++; v = v > 65535 ? 65535 : 0; }
                dv.setUint16((base + i) * 2, v, false);
              }
            } else if (m.id === 'normal:object') {
              for (let i = 0; i < cnt; i++) {
                const x = px[i * 4] * 2 - 1, y = px[i * 4 + 1] * 2 - 1, z = px[i * 4 + 2] * 2 - 1, l = Math.hypot(x, y, z) || 1;
                const j = (base + i) * 6;
                for (let c = 0; c < 3; c++) {
                  let v = Math.round(([x, y, z][c] / l * 0.5 + 0.5) * 65535);
                  v = v > 65535 ? 65535 : v > 0 ? v : 0;
                  dv.setUint16(j + c * 2, v, false);
                }
              }
            } else if (m.id === 'emissive') for (let i = 0; i < cnt; i++) { const j = (base + i) * 3; f32[j] = px[i * 4]; f32[j + 1] = px[i * 4 + 1]; f32[j + 2] = px[i * 4 + 2]; }
          }
        }
        err = this.glError();
        if (err) throw err;
        glu.resetState();
        for (const p of pieces) {
          await sink({ map: p.m.id, face: f, x: t.x0 - win.x, y: t.y0 - win.y, width: t.w, height: t.h, data: p.data });
          this.check();
        }
        // planet pieces, one at a time (their sources stay valid until the next tile)
        for (const d of planetTex) {
          // the drainage raster is a window with its own apron; every other source is the tile's inner target
          const origin = d.name === 'drain' ? [t.x0 - t.dx, t.y0 - t.dy] : [inner.x, inner.y];
          const w = t.w / factor, h = t.h / factor;
          const data = await this.planetPiece(d, R[d.name], origin, small[d.target], factor, w, h);
          err = this.glError();
          if (err) throw err;
          glu.resetState();
          await sink({ map: 'planet:' + d.name, face: f, x: t.x0 / factor, y: t.y0 / factor, width: w, height: h, data });
          this.check();
        }
        tileMs.push(Math.round(performance.now() - ts));
      }
      this.mark('done');
      const total = performance.now() - t0;
      progress(1, 'Done');
      return {
        size: N, tile, faces: faces.slice(), window: { ...win }, maps: maps.map((m) => m.id),
        referenceSize: refSize, lookSize: L, heightRange: range, clipped,
        tiles: tiles.length, msPerTile: tiles.length ? Math.round(total / tiles.length) : 0, tileMs,
        windows: { elevation: sizes.elev, river: sizes.river, civ: R.civ ? sizes.civ : 0, drain: R.drain ? sizes.drain : 0 },
        timings: Object.assign({}, this.info.timings), drainSegments: this.info.drainSegments || 0,
        ...(planet ? { planet: { size: planet, textures: planetTex.map((d) => d.name) } } : null),
      };
    }

    dispose() {
      super.dispose();
      if (this.ownPrograms) {
        const cache = this.glu.programs;
        for (const p of this.ownPrograms) {
          for (const [k, v] of cache) if (v === p) cache.delete(k);
          p.dispose();
        }
        this.ownPrograms = null;
      }
    }
  }

  /** resolve and check the options; returns the normalised request */
  function request(app, opts, glu, spec, features) {
    const o = opts || {};
    const N = o.size, tile = o.tile;
    if (!Number.isInteger(N) || N < 16 || N > 65536) throw new Error(`tiledExport: size must be an integer from 16 to 65536 (got ${N})`);
    if (!Number.isInteger(tile) || tile < 16 || tile > N) throw new Error(`tiledExport: tile must be an integer from 16 to size (got ${tile})`);
    if (tile + 2 > glu.maxTextureSize) throw new Error(`tiledExport: tile ${tile} exceeds this GPU's texture size ${glu.maxTextureSize}`);
    const faces = o.faces == null ? [0, 1, 2, 3, 4, 5] : o.faces;
    if (!Array.isArray(faces) || !faces.length || faces.some((f) => !Number.isInteger(f) || f < 0 || f > 5) || new Set(faces).size !== faces.length) {
      throw new Error('tiledExport: faces must be distinct integers 0..5 (px nx py ny pz nz)');
    }
    const w = o.window == null ? { x: 0, y: 0, width: N, height: N } : o.window;
    const win = { x: w.x, y: w.y, width: w.width, height: w.height };
    if (![win.x, win.y, win.width, win.height].every(Number.isInteger) || win.x < 0 || win.y < 0 || win.width < 1 || win.height < 1 ||
        win.x + win.width > N || win.y + win.height > N) throw new Error('tiledExport: window must be an integer rectangle inside the face');
    const planet = o.planet == null ? 0 : o.planet;
    if (o.planet != null) {
      if (!Number.isInteger(planet) || planet < 256 || planet > 4096 || (planet & (planet - 1))) {
        throw new Error(`tiledExport: planet must be a power of two from 256 to 4096 (got ${planet})`);
      }
      if (N % planet) throw new Error(`tiledExport: size ${N} is not a multiple of planet ${planet}`);
      if (tile % (N / planet)) throw new Error(`tiledExport: tile ${tile} is not a multiple of size / planet = ${N / planet}`);
      if (faces.length !== 6 || o.window != null) throw new Error('tiledExport: planet needs all six faces and no window');
    }
    const writes = { emissive: T.surfaceHasEmissive(spec, features), lights: T.surfaceHasLights(spec, features) };
    let maps;
    if (o.maps == null) maps = MAPS.filter((m) => !m.extra && (writes[m.id] === undefined || writes[m.id]));
    else {
      if (!Array.isArray(o.maps) || (!o.maps.length && !planet)) throw new Error('tiledExport: maps must be a non-empty array or null (empty only with planet)');
      maps = [];
      for (const id of o.maps) {
        const m = MAPS.find((x) => x.id === id || x.alias === id);
        if (!m) throw new Error(`tiledExport: unknown map "${id}" (known: ${MAPS.map((x) => x.id + (x.alias ? ` (${x.alias})` : '')).join(', ')})`);
        if (!maps.includes(m)) maps.push(m);
      }
    }
    return { N, tile, faces, win, maps, planet, formats: o.formats, sink: o.sink || (async () => {}), onPlan: o.onPlan, onProgress: o.onProgress };
  }

  T.tiledMaps = MAPS;

  /** compile the TILED programs of a spec (with sky visibility); resolves with the sampler units of each program.
   *  Program.check rejects a program that needs more units than the GPU has. */
  T.tiledCompile = async function (glu, spec) {
    const b = new TiledBaker({ glu, gl: glu.gl, queue: new WS.core.gl.TaskQueue(glu), quality: {} }, spec);
    try {
      b.bakeAO = true;
      const set = b.tiledPrograms(T.resolveFeatures(b.spec), T.elevationModules(b.spec));
      await set.manager.whenReady();
      const p = set.finish();
      const units = {};
      const count = (prog) => prog.samplers.reduce((n, u) => n + u.units.length, 0);
      for (const [k, v] of Object.entries(p)) {
        if (v instanceof WS.core.Passes.Chain) for (const s of v.passes) units[`${k}:${s.id}`] = count(s.program);
        else units[k] = count(v);
      }
      return units;
    } finally { b.dispose(); }
  };

  T.tiledExport = async function (app, opts) {
    const spec = app && app.spec;
    if (!spec) throw new Error('tiledExport: no world is loaded');
    if (spec.family !== 'terrestrial') throw new Error(`tiledExport supports terrestrial worlds only (this world is "${spec.family}")`);
    const engine = app.engine, glu = engine.glu, gl = glu.gl;
    if (gl.isContextLost()) throw new Error('tiledExport: the WebGL context is lost');
    const full = T.applyDefaults(WS.gen.clone(spec));
    const req = request(app, opts, glu, full, T.resolveFeatures(full));
    const queue = new WS.core.gl.TaskQueue(glu);
    // as in the app's renderer, whose parameters tell its Baker to bake sky visibility
    const airless = !!req.planet && !WS.render.terrestrial.resolveRender(WS.gen.clone(spec)).atmosphere.enabled;
    const quality = Object.assign({}, WS.render.QUALITY.max);
    const held = engine.suspended;
    engine.suspended = true;      // the frame loop and its queue stop; this export pumps its own queue
    let baker = null, pumping = true, lost = null;
    const onLost = (e) => { e.preventDefault(); lost = new Error('The WebGL context was lost during the tiled export.'); if (baker) baker.dispose(); };
    gl.canvas.addEventListener('webglcontextlost', onLost);
    const pump = () => {
      if (!pumping) return;
      if (gl.isContextLost()) { lost = lost || new Error('The WebGL context was lost during the tiled export.'); if (baker) baker.dispose(); }
      try { queue.pump(); } catch (e) { WS.reportError('tiled export queue', e); }
      setTimeout(pump, 0);
    };
    try {
      glu.resetState();
      baker = new TiledBaker({ glu, gl, queue, quality }, spec);
      pump();
      return await baker.exportTiles(Object.assign(req, { type: app.type, seed: app.seed, spec, airless }));
    } catch (e) {
      if (lost) throw lost;
      if (cancelled(e)) throw new Error('tiledExport was cancelled');
      throw e instanceof Error ? e : new Error(String((e && e.message) || e));
    } finally {
      pumping = false;
      gl.canvas.removeEventListener('webglcontextlost', onLost);
      if (baker) baker.dispose();
      queue.clear();
      if (!gl.isContextLost()) {
        glu.resetState();
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.getError();
      }
      glu.current = null;
      engine.suspended = held;
      if (engine.instance) engine.instance.needsRedraw = true;
    }
  };
})();
