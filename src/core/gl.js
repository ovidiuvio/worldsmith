// Thin WebGL2 layer shared by every renderer. See docs/ARCHITECTURE.md ("GL layer").
(function () {
  'use strict';
  const WS = window.WS;

  const HEADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp samplerCube;
precision highp sampler3D;
precision highp sampler2DArray;
precision highp sampler2DShadow;
precision highp usampler2D;
uniform int uZero;
// pow(x, 2.0) is undefined for a negative x; this is not
float sqf(float x) { return x * x; }
`;

  const FULLSCREEN_VS = `
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

  function formatTable(gl) {
    // name: [internalFormat, format, type, bytesPerTexel]
    return {
      r8: [gl.R8, gl.RED, gl.UNSIGNED_BYTE, 1],
      rg8: [gl.RG8, gl.RG, gl.UNSIGNED_BYTE, 2],
      rgba8: [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, 4],
      srgb8a8: [gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, 4],
      rgb10a2: [gl.RGB10_A2, gl.RGBA, gl.UNSIGNED_INT_2_10_10_10_REV, 4],
      r11g11b10f: [gl.R11F_G11F_B10F, gl.RGB, gl.FLOAT, 4],
      r16f: [gl.R16F, gl.RED, gl.FLOAT, 2],
      rg16f: [gl.RG16F, gl.RG, gl.FLOAT, 4],
      rgba16f: [gl.RGBA16F, gl.RGBA, gl.FLOAT, 8],
      r32f: [gl.R32F, gl.RED, gl.FLOAT, 4],
      rg32f: [gl.RG32F, gl.RG, gl.FLOAT, 8],
      rgba32f: [gl.RGBA32F, gl.RGBA, gl.FLOAT, 16],
      depth24: [gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, 4],
    };
  }

  class Texture {
    /**
     * opts: { target: '2d'|'cube', width, height, size, format='rgba8', mipmaps=false,
     *         filter='linear'|'nearest', wrap='clamp'|'repeat'|'mirror', aniso, data }
     */
    constructor(glu, opts) {
      const gl = glu.gl;
      this.glu = glu;
      this.isTexture = true;
      this.cube = opts.target === 'cube';
      this.array = opts.target === 'array';        // a 2D array texture of `layers` layers (scratch state of a pass chain)
      this.layers = this.array ? Math.max(1, opts.layers | 0) : 1;
      this.target = this.cube ? gl.TEXTURE_CUBE_MAP : this.array ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D;
      this.width = opts.size || opts.width;
      this.height = opts.size || opts.height;
      this.size = this.width;
      this.format = opts.format || 'rgba8';
      const f = glu.formats[this.format];
      if (!f) throw new Error('Unknown texture format ' + this.format);
      this.internalFormat = f[0];
      this.dataFormat = f[1];
      this.dataType = f[2];
      this.mipmaps = !!opts.mipmaps;
      this.levels = this.mipmaps ? Math.floor(Math.log2(Math.max(this.width, this.height))) + 1 : 1;
      this.handle = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(this.target, this.handle);
      if (this.array) gl.texStorage3D(this.target, this.levels, this.internalFormat, this.width, this.height, this.layers);
      else gl.texStorage2D(this.target, this.levels, this.internalFormat, this.width, this.height);
      const is32 = /32f$/.test(this.format);
      const nearest = opts.filter === 'nearest' || (is32 && !glu.ext.floatLinear) || this.format === 'depth24';
      const mag = nearest ? gl.NEAREST : gl.LINEAR;
      let min = mag;
      if (this.mipmaps) min = nearest ? gl.NEAREST_MIPMAP_NEAREST : gl.LINEAR_MIPMAP_LINEAR;
      gl.texParameteri(this.target, gl.TEXTURE_MIN_FILTER, min);
      gl.texParameteri(this.target, gl.TEXTURE_MAG_FILTER, mag);
      const wrap = opts.wrap === 'repeat' ? gl.REPEAT : opts.wrap === 'mirror' ? gl.MIRRORED_REPEAT : gl.CLAMP_TO_EDGE;
      gl.texParameteri(this.target, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(this.target, gl.TEXTURE_WRAP_T, wrap);
      if (this.cube) gl.texParameteri(this.target, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
      const aniso = opts.aniso === undefined ? (this.mipmaps ? 8 : 0) : opts.aniso;
      if (aniso && glu.ext.aniso && !nearest) {
        gl.texParameterf(this.target, glu.ext.aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(aniso, glu.maxAniso));
      }
      glu.textureBytes += this.bytes();
      if (opts.data) this.upload(opts.data);
      this.disposed = false;
    }
    bytes() {
      const f = this.glu.formats[this.format];
      return Math.round(this.width * this.height * f[3] * (this.cube ? 6 : this.layers) * (this.mipmaps ? 4 / 3 : 1));
    }
    /** data: TypedArray matching format. For cubes pass face 0..5. */
    upload(data, { face = 0, level = 0, x = 0, y = 0, width, height } = {}) {
      const gl = this.glu.gl;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(this.target, this.handle);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      const w = width || Math.max(1, this.width >> level);
      const h = height || Math.max(1, this.height >> level);
      const t = this.cube ? gl.TEXTURE_CUBE_MAP_POSITIVE_X + face : gl.TEXTURE_2D;
      gl.texSubImage2D(t, level, x, y, w, h, this.dataFormat, this.dataType, data);
      return this;
    }
    generateMipmaps() {
      if (!this.mipmaps) return this;
      const gl = this.glu.gl;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(this.target, this.handle);
      gl.generateMipmap(this.target);
      return this;
    }
    dispose() {
      if (this.disposed) return;
      this.disposed = true;
      this.glu.textureBytes -= this.bytes();
      this.glu.gl.deleteTexture(this.handle);
      this.glu.releaseFramebuffersOf(this);
    }
  }

  class Program {
    constructor(glu, vsSource, fsSource, name, opts = {}) {
      this.glu = glu;
      this.name = name || 'program';
      this.vsSource = vsSource;
      this.fsSource = fsSource;
      this.priority = opts.priority ?? 1;
      this.heavy = !!opts.heavy;
      this.status = 'queued';
      this.startedAt = 0;
      this.compiledMs = null;
      this.vs = null;
      this.fs = null;
      this.handle = null;
      this.checked = false;
      this.error = null;
      if (!opts.defer) this.start();
    }
    start() {
      if (this.status !== 'queued') return this;
      const gl = this.glu.gl;
      this.status = 'compiling';
      this.startedAt = performance.now();
      this.glu.compiling.add(this);
      this.vs = gl.createShader(gl.VERTEX_SHADER);
      gl.shaderSource(this.vs, this.vsSource);
      gl.compileShader(this.vs);
      this.fs = gl.createShader(gl.FRAGMENT_SHADER);
      gl.shaderSource(this.fs, this.fsSource);
      gl.compileShader(this.fs);
      this.handle = gl.createProgram();
      gl.attachShader(this.handle, this.vs);
      gl.attachShader(this.handle, this.fs);
      gl.linkProgram(this.handle);
      return this;
    }
    /** true once compilation finished (non-blocking when KHR_parallel_shader_compile exists) */
    ready() {
      if (this.checked) return true;
      if (this.status === 'queued') return false;
      if (this.glu.gl.isContextLost()) return true;
      if (!this.glu.ext.parallel) return true;
      return this.glu.gl.getProgramParameter(this.handle, this.glu.ext.parallel.COMPLETION_STATUS_KHR);
    }
    check() {
      if (this.checked) { if (this.error) throw this.error; return this; }
      if (this.status === 'queued') this.start();
      const gl = this.glu.gl;
      if (gl.isContextLost()) {
        this.checked = true;
        this.status = 'lost';
        this.glu.compiling.delete(this);
        const elapsed = this.startedAt ? Math.round(performance.now() - this.startedAt) : 0;
        const err = new Error(`Graphics context was lost while building shader "${this.name}" (${elapsed} ms).`);
        err.contextLost = true;
        this.error = err;
        throw err;
      }
      this.checked = true;
      this.glu.compiling.delete(this);
      if (!gl.getProgramParameter(this.handle, gl.LINK_STATUS)) {
        this.status = 'error';
        let msg = `Shader "${this.name}" failed to build.\n`;
        for (const [sh, src, label] of [[this.vs, this.vsSource, 'vertex'], [this.fs, this.fsSource, 'fragment']]) {
          if (gl.getShaderParameter(sh, gl.COMPILE_STATUS)) continue;
          const log = gl.getShaderInfoLog(sh) || '';
          msg += `--- ${label} ---\n${log.split('\n').slice(0, 12).join('\n')}\n`;
          const lines = src.split('\n');
          const bad = new Set();
          log.replace(/ERROR:\s*\d+:(\d+)/g, (m, n) => { bad.add(+n); return m; });
          for (const n of [...bad].slice(0, 6)) {
            for (let i = Math.max(1, n - 2); i <= Math.min(lines.length, n + 1); i++) msg += `${i === n ? '>' : ' '}${i}: ${lines[i - 1]}\n`;
          }
        }
        msg += gl.getProgramInfoLog(this.handle) || '';
        this.error = new Error(msg);
        WS.reportError(msg);
        throw this.error;
      }
      this.uniforms = new Map();
      this.samplers = [];
      let unit = 0;
      gl.useProgram(this.handle);
      this.glu.current = this;
      const n = gl.getProgramParameter(this.handle, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) {
        const info = gl.getActiveUniform(this.handle, i);
        const loc = gl.getUniformLocation(this.handle, info.name);
        if (loc === null) continue;
        const name = info.name.replace(/\[0\]$/, '');
        const u = { name, loc, type: info.type, size: info.size };
        const target = this.glu.samplerTarget(info.type);
        if (target) {
          u.target = target;
          u.units = [];
          for (let k = 0; k < info.size; k++) u.units.push(unit++);
          gl.uniform1iv(loc, u.units);
          this.samplers.push(u);
        }
        this.uniforms.set(name, u);
      }
      const z = this.uniforms.get('uZero');
      if (z) gl.uniform1i(z.loc, 0);
      if (unit > this.glu.maxTextureUnits) {
        this.status = 'error';
        this.error = new Error(`Shader "${this.name}" uses ${unit} samplers (max ${this.glu.maxTextureUnits})`);
        throw this.error;
      }
      this.status = 'ready';
      this.compiledMs = this.startedAt ? Math.round(performance.now() - this.startedAt) : 0;
      this.glu.shaderTimings.push({ name: this.name, ms: this.compiledMs, samplers: unit });
      if (window.__ws) window.__ws.shaders = this.glu.compileStats();
      return this;
    }
    use() {
      this.check();
      const gl = this.glu.gl;
      gl.useProgram(this.handle);
      this.glu.current = this;
      // Bind placeholders so stale textures can never create a feedback loop.
      for (const u of this.samplers) {
        for (const unit of u.units) {
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(u.target, this.glu.dummy(u.target));
        }
      }
      return this;
    }
    /** set({ uName: number | array | TypedArray | Texture }) — unknown names are ignored */
    set(values) {
      if (this.glu.current !== this) this.use();
      for (const k in values) this.setOne(k, values[k]);
      return this;
    }
    setOne(name, v) {
      const u = this.uniforms.get(name);
      if (!u || v === undefined || v === null) return;
      const gl = this.glu.gl;
      if (u.units) {
        const list = Array.isArray(v) ? v : [v];
        for (let i = 0; i < Math.min(list.length, u.units.length); i++) {
          gl.activeTexture(gl.TEXTURE0 + u.units[i]);
          gl.bindTexture(u.target, list[i].handle || list[i]);
        }
        return;
      }
      if (typeof v === 'boolean') v = v ? 1 : 0;
      const num = typeof v === 'number';
      switch (u.type) {
        case gl.FLOAT: num ? gl.uniform1f(u.loc, v) : gl.uniform1fv(u.loc, v); break;
        case gl.FLOAT_VEC2: gl.uniform2fv(u.loc, v); break;
        case gl.FLOAT_VEC3: gl.uniform3fv(u.loc, v); break;
        case gl.FLOAT_VEC4: gl.uniform4fv(u.loc, v); break;
        case gl.INT: case gl.BOOL: num ? gl.uniform1i(u.loc, v) : gl.uniform1iv(u.loc, v); break;
        case gl.INT_VEC2: case gl.BOOL_VEC2: gl.uniform2iv(u.loc, v); break;
        case gl.INT_VEC3: case gl.BOOL_VEC3: gl.uniform3iv(u.loc, v); break;
        case gl.INT_VEC4: case gl.BOOL_VEC4: gl.uniform4iv(u.loc, v); break;
        case gl.UNSIGNED_INT: num ? gl.uniform1ui(u.loc, v >>> 0) : gl.uniform1uiv(u.loc, v); break;
        case gl.UNSIGNED_INT_VEC2: gl.uniform2uiv(u.loc, v); break;
        case gl.UNSIGNED_INT_VEC3: gl.uniform3uiv(u.loc, v); break;
        case gl.UNSIGNED_INT_VEC4: gl.uniform4uiv(u.loc, v); break;
        case gl.FLOAT_MAT2: gl.uniformMatrix2fv(u.loc, false, v); break;
        case gl.FLOAT_MAT3: gl.uniformMatrix3fv(u.loc, false, v); break;
        case gl.FLOAT_MAT4: gl.uniformMatrix4fv(u.loc, false, v); break;
        default: console.warn('Unhandled uniform type for ' + name);
      }
    }
    dispose() {
      this.glu.compiling.delete(this);
      const q = this.glu.compileQueue;
      const idx = q.indexOf(this);
      if (idx >= 0) q.splice(idx, 1);
      if (!this.handle) return;
      const gl = this.glu.gl;
      gl.deleteProgram(this.handle);
      gl.deleteShader(this.vs);
      gl.deleteShader(this.fs);
      this.handle = this.vs = this.fs = null;
    }
  }

  /** Spreads GPU work over frames, paced by fence sync, so big bakes never freeze the tab. */
  class TaskQueue {
    constructor(glu) {
      this.glu = glu;
      this.tasks = [];
      this.fence = null;
      this.budget = 4;
      // how far, in ms, a batch may stretch the time between two pumps (the engine shortens it while the viewer steers).
      // Not a fixed frame-rate test: where a frame alone takes longer than 1/60 s the pumps are never 24 ms apart, so
      // such a test could only ever shrink the budget, and a bake then crawled at one tile a frame.
      this.frameTarget = 100;
      this.issuedAt = 0;
      this.done = 0;
    }
    /** run: () => void issuing GL commands. opts: {cost=1, owner, barrier=false, idle=false: it waits behind every task that is not} */
    push(run, { cost = 1, owner = null, barrier = false, idle = false } = {}) {
      const i = idle ? -1 : this.tasks.findIndex((t) => t.idle);
      this.tasks.splice(i < 0 ? this.tasks.length : i, 0, { run, cost, owner, barrier, idle });
    }
    clear(owner) {
      this.tasks = owner ? this.tasks.filter((t) => t.owner !== owner) : [];
    }
    pending(owner) {
      return owner ? this.tasks.reduce((n, t) => n + (t.owner === owner ? 1 : 0), 0) : this.tasks.length;
    }
    /** is anything queued that someone waits for (not only idle work)? */
    urgent() {
      return this.tasks.some((t) => !t.idle);
    }
    /** call once per animation frame */
    pump() {
      const gl = this.glu.gl;
      if (this.fence) {
        const s = gl.clientWaitSync(this.fence, 0, 0);
        if (s === gl.TIMEOUT_EXPIRED) return false;
        gl.deleteSync(this.fence);
        this.fence = null;
        const dt = performance.now() - this.issuedAt;
        // grow while pumps still come within the target (they arrive in whole refresh intervals, so allow a little over)
        if (dt < this.frameTarget * 1.1) this.budget = Math.min(this.budget * 1.5, 64);
        else if (dt > this.frameTarget * 1.3) this.budget = Math.max(1, this.budget * 0.7);
      }
      if (!this.tasks.length) { this.budget = Math.min(this.budget, 4); return false; }   // the next bake starts gently
      let cost = 0;
      // idle work keeps its batches small, so that the picture stays smooth while it goes on
      while (this.tasks.length && (cost === 0 || cost + this.tasks[0].cost <= (this.tasks[0].idle ? Math.min(this.budget, 8) : this.budget))) {
        const t = this.tasks.shift();
        let failed = null;
        try { t.run(); } catch (e) { failed = e; }
        // out of video memory is not thrown: ask at the end of a stage, or the maps go on black
        if (!failed && t.barrier && gl.getError() === gl.OUT_OF_MEMORY) failed = new Error('Not enough video memory at this quality. Choose a lower one under Tune, Rendering.');
        if (failed) {
          WS.reportError('Bake task failed', failed);
          if (t.owner) { t.owner.bakeError = failed; this.clear(t.owner); }   // what would come next builds on what is missing
        }
        cost += t.cost;
        this.done++;
        if (t.barrier) break;
      }
      this.glu.resetState();
      this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      this.issuedAt = performance.now();
      return true;
    }
  }

  class GLU {
    constructor(gl) {
      this.gl = gl;
      this.ext = {
        colorBufferFloat: gl.getExtension('EXT_color_buffer_float'),
        floatLinear: gl.getExtension('OES_texture_float_linear'),
        aniso: gl.getExtension('EXT_texture_filter_anisotropic'),
        parallel: gl.getExtension('KHR_parallel_shader_compile'),
        floatBlend: gl.getExtension('EXT_float_blend'),
      };
      if (!this.ext.colorBufferFloat) throw new Error('This GPU/browser lacks EXT_color_buffer_float (needed for planet baking).');
      if (gl.getParameter(gl.MAX_DRAW_BUFFERS) < 6) throw new Error('This GPU/browser offers fewer than 6 draw buffers (needed for planet baking).');
      this.maxAniso = this.ext.aniso ? gl.getParameter(this.ext.aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 1;
      this.maxTextureUnits = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS);
      this.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
      this.maxCubeSize = gl.getParameter(gl.MAX_CUBE_MAP_TEXTURE_SIZE);
      this.max3DSize = gl.getParameter(gl.MAX_3D_TEXTURE_SIZE) || 2048;
      let rendererName = '';
      try {
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        rendererName = (dbg && gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || '';
      } catch { rendererName = ''; }
      this.rendererName = String(rendererName);
      this.software = /swiftshader|llvmpipe|softpipe|microsoft basic render|software rasterizer|subzero/i.test(this.rendererName);
      // Direct3D's shader compiler (every browser on Windows) and software renderers take minutes over large programs: for
      // them the bakes run as pass chains and the noise is written as a loop (NOISE_LOOP). Everywhere else the programs are
      // the plain ones, so their output is unchanged to the bit. ?passes=split|single overrides.
      let forced = null;
      try { forced = new URLSearchParams(window.location.search).get('passes'); } catch { forced = null; }
      this.slowCompiler = forced === 'split' || (forced !== 'single' && (/direct3d|d3d/i.test(this.rendererName) || this.software));
      this.formats = formatTable(gl);
      this.textureBytes = 0;
      this.programs = new Map();
      this.compiling = new Set();
      this.compileQueue = [];
      this.shaderTimings = [];
      this.maxConcurrentHeavy = this.ext.parallel ? 2 : 1;
      this.current = null;
      this.dummies = new Map();
      this.emptyVao = gl.createVertexArray();
      this.fbos = new Map(); // key -> {fbo, textures}
    }

    // ---- shaders ---------------------------------------------------------
    resolveIncludes(src, seen) {
      return src.replace(/^[ \t]*#include[ \t]+"([^"]+)"[^\n]*$/gm, (m, name) => {
        if (seen.has(name)) return '';
        seen.add(name);
        const chunk = WS.glsl[name];
        if (chunk === undefined) throw new Error('Unknown GLSL include "' + name + '"');
        return this.resolveIncludes(chunk, seen);
      });
    }
    source(body, defines) {
      let defs = this.slowCompiler ? '#define NOISE_LOOP 1\n' : '';
      for (const [k, v] of Object.entries(defines || {})) {
        if (v === false || v === undefined || v === null) continue;
        defs += `#define ${k} ${v === true ? 1 : v}\n`;
      }
      return HEADER + defs + this.resolveIncludes(body, new Set());
    }
    /** Compile (cached by source). Returns a Program immediately; compile may still be running or queued. */
    program(vs, fs, { defines, name, defer = false, priority = 1, heavy = false } = {}) {
      const vsSrc = this.source(vs, defines);
      const fsSrc = this.source(fs, defines);
      const key = vsSrc + '\u0000' + fsSrc;
      let p = this.programs.get(key);
      if (!p) {
        p = new Program(this, vsSrc, fsSrc, name, { defer, priority, heavy });
        this.programs.set(key, p);
        if (defer) {
          this.compileQueue.push(p);
          this.launchQueued();
        }
      } else if (p.status === 'queued') {
        if (priority < p.priority) p.priority = priority;
        if (!defer) {
          const idx = this.compileQueue.indexOf(p);
          if (idx >= 0) this.compileQueue.splice(idx, 1);
          p.start();
        } else this.launchQueued();
      }
      return p;
    }
    /** Full-screen triangle program. Fragment shader gets `in vec2 vUv;` if it declares it. */
    screen(fs, opts) { return this.program(FULLSCREEN_VS, fs, opts); }
    schedule(vs, fs, opts = {}) { return this.program(vs, fs, { defer: true, ...opts }); }
    screenSchedule(fs, opts = {}) { return this.program(FULLSCREEN_VS, fs, { defer: true, ...opts }); }
    launchQueued() {
      if (!this.compileQueue.length || this.gl.isContextLost()) return;
      this.compileQueue.sort((a, b) => a.priority - b.priority);
      let activeHeavy = 0;
      for (const p of this.compiling) if (p.heavy && !p.ready()) activeHeavy++;   // finished (or, without the extension, started) compiles hold no slot
      for (let i = 0; i < this.compileQueue.length; ) {
        const p = this.compileQueue[i];
        if (p.status !== 'queued') { this.compileQueue.splice(i, 1); continue; }
        if (p.heavy && activeHeavy >= this.maxConcurrentHeavy) { i++; continue; }
        this.compileQueue.splice(i, 1);
        p.start();
        if (p.heavy) activeHeavy++;
      }
    }
    pumpCompiles() {
      if (this.gl.isContextLost()) { this.compileQueue.length = 0; return; }
      // without the extension a started compile is done as far as the queue can tell (ready() is true)
      for (const p of [...this.compiling]) {
        if (p.ready()) this.compiling.delete(p);
      }
      this.launchQueued();
    }
    activeCompiles() {
      const now = performance.now();
      return [...this.compiling].map((p) => ({ name: p.name, ms: Math.round(now - p.startedAt) }));
    }
    compileStats() {
      return {
        renderer: this.rendererName,
        software: this.software,
        parallel: !!this.ext.parallel,
        active: this.activeCompiles(),
        compiled: this.shaderTimings,
      };
    }
    /** resolves when every program finished compiling (throws on build errors) */
    compileAll(programs) {
      for (const p of programs) {
        if (p.status === 'queued') {
          const idx = this.compileQueue.indexOf(p);
          if (idx >= 0) this.compileQueue.splice(idx, 1);
          p.start();
        }
      }
      return new Promise((resolve, reject) => {
        const poll = () => {
          try {
            this.launchQueued();
            if (!this.ext.parallel) {
              const next = programs.find((p) => !p.checked);
              if (next) next.check();
              if (programs.every((p) => p.checked)) { resolve(programs); return; }
            } else if (programs.every((p) => p.ready())) {
              programs.forEach((p) => p.check());
              resolve(programs);
              return;
            }
          } catch (e) { reject(e); return; }
          setTimeout(poll, 16);
        };
        poll();
      });
    }
    drawFullscreen() {
      const gl = this.gl;
      gl.bindVertexArray(this.emptyVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
    }

    // ---- textures --------------------------------------------------------
    texture2D(opts) { return new Texture(this, { ...opts, target: '2d' }); }
    textureCube(opts) { return new Texture(this, { ...opts, target: 'cube' }); }
    /** opts: { width, height, layers, format } (no mipmaps, nearest filtering: read with texelFetch) */
    textureArray(opts) { return new Texture(this, { filter: 'nearest', ...opts, target: 'array', mipmaps: false }); }
    /** framebuffer whose colour attachment i is layer layers[i] of the array texture `array` (cached) */
    framebufferLayers(array, layers) {
      const gl = this.gl;
      const key = `L${this.texId(array)}|${layers.join(',')}`;
      let e = this.fbos.get(key);
      if (!e) {
        const fbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        layers.forEach((l, i) => gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, array.handle, 0, l));
        gl.drawBuffers(layers.map((_, i) => gl.COLOR_ATTACHMENT0 + i));   // (no completeness query: it would wait for the GPU process)
        e = { fbo, width: array.width, height: array.height, textures: [array], depth: null };
        e.bind = () => { gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.viewport(0, 0, array.width, array.height); return e; };
        this.fbos.set(key, e);
      }
      return e.bind();
    }
    samplerTarget(type) {
      const gl = this.gl;
      switch (type) {
        case gl.SAMPLER_2D: case gl.SAMPLER_2D_SHADOW: case gl.UNSIGNED_INT_SAMPLER_2D: case gl.INT_SAMPLER_2D: return gl.TEXTURE_2D;
        case gl.SAMPLER_CUBE: case gl.SAMPLER_CUBE_SHADOW: return gl.TEXTURE_CUBE_MAP;
        case gl.SAMPLER_3D: return gl.TEXTURE_3D;
        case gl.SAMPLER_2D_ARRAY: return gl.TEXTURE_2D_ARRAY;
        default: return 0;
      }
    }
    dummy(target) {
      let t = this.dummies.get(target);
      if (t) return t;
      const gl = this.gl;
      t = gl.createTexture();
      gl.bindTexture(target, t);
      const px = new Uint8Array([0, 0, 0, 255]);
      if (target === gl.TEXTURE_CUBE_MAP) {
        for (let f = 0; f < 6; f++) gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + f, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
      } else if (target === gl.TEXTURE_2D) {
        gl.texImage2D(target, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
      } else {
        gl.texImage3D(target, 0, gl.RGBA, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
      }
      gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      this.dummies.set(target, t);
      return t;
    }

    // ---- framebuffers ------------------------------------------------------
    /** colour: Texture[] (MRT). opts: {face=0, level=0, depth: WebGLRenderbuffer|null}. Cached; do not delete yourself. */
    framebuffer(colors, { face = 0, level = 0, depth = null } = {}) {
      const gl = this.gl;
      const list = Array.isArray(colors) ? colors : [colors];
      const ids = list.map((t) => this.texId(t)).join(',');
      const key = `${ids}|${face}|${level}|${depth ? this.texId(depth) : 0}`;
      let e = this.fbos.get(key);
      if (!e) {
        const fbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        const bufs = [];
        list.forEach((t, i) => {
          const tt = t.cube ? gl.TEXTURE_CUBE_MAP_POSITIVE_X + face : gl.TEXTURE_2D;
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, tt, t.handle, level);
          bufs.push(gl.COLOR_ATTACHMENT0 + i);
        });
        if (depth) gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth.handle);
        gl.drawBuffers(bufs);
        const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
        if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`Incomplete framebuffer (0x${status.toString(16)}) for ${list.map((t) => t.format)}`);
        const w = list.length ? Math.max(1, list[0].width >> level) : depth.width;
        const h = list.length ? Math.max(1, list[0].height >> level) : depth.height;
        e = { fbo, width: w, height: h, textures: list, depth };
        e.bind = () => { gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.viewport(0, 0, w, h); return e; };
        this.fbos.set(key, e);
      }
      return e.bind();
    }
    texId(t) {
      if (!t.__id) t.__id = (this._nextId = (this._nextId || 0) + 1);
      return t.__id;
    }
    releaseFramebuffersOf(res) {
      for (const [k, e] of this.fbos) {
        if (e.textures.includes(res) || e.depth === res) { this.gl.deleteFramebuffer(e.fbo); this.fbos.delete(k); }
      }
    }
    depthBuffer(width, height) {
      const gl = this.gl;
      const handle = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, handle);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
      const rb = { handle, width, height, dispose: () => { gl.deleteRenderbuffer(handle); this.releaseFramebuffersOf(rb); } };
      return rb;
    }
    bindScreen(width, height) {
      const gl = this.gl;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
    }
    readFloat(colorTexture, { face = 0, level = 0, x = 0, y = 0, width, height } = {}) {
      const fb = this.framebuffer(colorTexture, { face, level });
      const w = width || fb.width, h = height || fb.height;
      const out = new Float32Array(w * h * 4);
      this.gl.readPixels(x, y, w, h, this.gl.RGBA, this.gl.FLOAT, out);
      return out;
    }
    readBytes(colorTexture, { face = 0, level = 0, x = 0, y = 0, width, height } = {}) {
      const fb = this.framebuffer(colorTexture, { face, level });
      const w = width || fb.width, h = height || fb.height;
      const out = new Uint8Array(w * h * 4);
      this.gl.readPixels(x, y, w, h, this.gl.RGBA, this.gl.UNSIGNED_BYTE, out);
      return out;
    }

    // ---- state -------------------------------------------------------------
    /** 'none' | 'alpha' | 'premultiplied' | 'additive' | 'transmit' (src.rgb + dst.rgb*src.a) | 'max' | 'min' */
    blend(mode) {
      const gl = this.gl;
      if (!mode || mode === 'none') { gl.disable(gl.BLEND); gl.blendEquation(gl.FUNC_ADD); return; }
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.FUNC_ADD);
      if (mode === 'alpha') gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      else if (mode === 'premultiplied') gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      else if (mode === 'additive') gl.blendFunc(gl.ONE, gl.ONE);
      else if (mode === 'transmit') gl.blendFuncSeparate(gl.ONE, gl.SRC_ALPHA, gl.ZERO, gl.ONE);
      else if (mode === 'max') { gl.blendEquation(gl.MAX); gl.blendFunc(gl.ONE, gl.ONE); }
      else if (mode === 'min') { gl.blendEquation(gl.MIN); gl.blendFunc(gl.ONE, gl.ONE); }
    }
    depth(test, write = test) {
      const gl = this.gl;
      if (test) { gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); } else gl.disable(gl.DEPTH_TEST);
      gl.depthMask(!!write);
    }
    resetState() {
      const gl = this.gl;
      this.blend('none');
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.SCISSOR_TEST);
      gl.bindVertexArray(null);
    }

    // ---- meshes ------------------------------------------------------------
    /**
     * attributes: [{ loc, data: TypedArray, size, type=gl.FLOAT, divisor=0, normalized=false, stride=0, offset=0, buffer }]
     * Returns {vao, buffers, count, indexCount, indexType, draw(instances), dispose()}
     */
    mesh({ attributes, indices, count, mode }) {
      const gl = this.gl;
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const buffers = [];
      for (const a of attributes) {
        const buf = a.buffer || gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        if (a.data) gl.bufferData(gl.ARRAY_BUFFER, a.data, a.usage || gl.STATIC_DRAW);
        buffers.push(buf);
        gl.enableVertexAttribArray(a.loc);
        const type = a.type || gl.FLOAT;
        if (a.integer) gl.vertexAttribIPointer(a.loc, a.size, type, a.stride || 0, a.offset || 0);
        else gl.vertexAttribPointer(a.loc, a.size, type, !!a.normalized, a.stride || 0, a.offset || 0);
        if (a.divisor) gl.vertexAttribDivisor(a.loc, a.divisor);
        if (count === undefined && !a.divisor && a.data) count = a.data.length / a.size;
      }
      let ibo = null, indexType = 0;
      if (indices) {
        ibo = gl.createBuffer();
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
        indexType = indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
      }
      gl.bindVertexArray(null);
      const prim = mode === undefined ? gl.TRIANGLES : mode;
      return {
        vao, buffers, count, indexCount: indices ? indices.length : 0, indexType,
        draw: (instances) => {
          gl.bindVertexArray(vao);
          if (ibo) instances ? gl.drawElementsInstanced(prim, indices.length, indexType, 0, instances) : gl.drawElements(prim, indices.length, indexType, 0);
          else instances ? gl.drawArraysInstanced(prim, 0, count, instances) : gl.drawArrays(prim, 0, count);
          gl.bindVertexArray(null);
        },
        dispose: () => { gl.deleteVertexArray(vao); new Set(buffers).forEach((b) => gl.deleteBuffer(b)); if (ibo) gl.deleteBuffer(ibo); }, // attributes may share one buffer
      };
    }

    // ---- cube-map baking ---------------------------------------------------
    /**
     * Queue a full cube-map render as scissored tiles.
     * Shader contract: `uniform int uFace; uniform float uFaceSize;` and writes layout(location=i) outputs for each target.
     * opts: {queue, owner, program, targets: Texture[], uniforms: object | (face)=>object, tile=512, cost (per full 512 tile), onDone}
     */
    bakeCube({ queue, owner, program, targets, uniforms, tile = 512, cost = 1, onDone }) {
      const gl = this.gl;
      const size = targets[0].width;
      const step = Math.min(tile, size);
      for (let face = 0; face < 6; face++) {
        for (let y = 0; y < size; y += step) {
          for (let x = 0; x < size; x += step) {
            queue.push(() => {
              this.framebuffer(targets, { face });
              this.resetState();
              gl.enable(gl.SCISSOR_TEST);
              gl.scissor(x, y, step, step);
              program.use();
              program.set(typeof uniforms === 'function' ? uniforms(face) : uniforms || {});
              program.set({ uFace: face, uFaceSize: size });
              this.drawFullscreen();
              gl.disable(gl.SCISSOR_TEST);
            }, { cost: cost * (step * step) / (512 * 512), owner });
          }
        }
      }
      if (onDone) queue.push(() => { targets.forEach((t) => t.generateMipmaps()); onDone(); }, { cost: 0.1, owner, barrier: true });
    }
  }

  function create(canvas) {
    const gl = canvas.getContext('webgl2', {
      antialias: false, depth: false, stencil: false, alpha: false,
      premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL2 is not available in this browser.');
    return new GLU(gl);
  }

  WS.core.gl = { create, Texture, Program, TaskQueue, HEADER, FULLSCREEN_VS };
})();
