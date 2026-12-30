// Automated render passes manager: plans minimal shader variants and manages async compilation, fallbacks, and stages.
(function () {
  'use strict';
  const WS = window.WS;

  function stableKey(obj) {
    if (!obj) return '';
    return Object.keys(obj).sort().map((k) => `${k}=${obj[k]}`).join(',');
  }

  function compactDefines(raw) {
    const out = {};
    for (const [k, v] of Object.entries(raw || {})) {
      if (v === false || v === undefined || v === null || v === 0) {
        if (k === 'CLOSE_KIND' && v === 0) out[k] = 0;
        continue;
      }
      out[k] = v === true ? 1 : v;
    }
    return out;
  }

  /**
   * Computes the minimal set of shader defines and pass flags for a terrestrial world.
   * Pure JS (no WebGL), safe to run in Node tests.
   */
  function terrestrialPlan(spec, params, quality, opts = {}) {
    const p = params || {};
    const q = quality || {};
    const airless = !p.atmosphere?.enabled;
    const hasLiquid = !!p.ocean?.enabled || (spec.hydrology?.enabled !== false && spec.hydrology?.rivers?.liquid !== false);
    const craterDensity = spec.terrain?.craters?.density ?? 0;
    const craterDetail = spec.terrain?.iceShell?.enabled
      ? Math.min(0.35, craterDensity)
      : Math.max(0, Math.min(1.1, craterDensity * 0.9 + (airless ? 0.35 : 0)));
    const hasCraters = craterDetail > 0;
    const hasIceDetail = !!spec.terrain?.iceShell?.enabled;
    const hasGeology = !!(spec.surface?.geology && opts.hasBed);
    const hasEmissive = !!(spec.terrain?.lava?.enabled || (spec.terrain?.features || []).length > 0 || (spec.terrain?.volcanoes?.activity ?? 0) > 0);
    const hasLights = !!((spec.surface?.civilization ?? 0) > 0 || (spec.terrain?.features || []).length > 0 || (p.night?.pulse ?? 0) > 0);
    const hasClouds = !!(p.clouds?.enabled && p.clouds.opacity > 0 && p.clouds.amount > 0);
    const hasRings = !!p.rings?.enabled;

    const base = WS.gen?.baseOf ? WS.gen.baseOf(spec) : spec.typeId;
    const closeTypes = WS.CLOSE_TYPES || new Set();
    const r2 = opts.closeR2 || WS.closeR2 || { mid: true, dunes: true, litho: true, types: true, extra: true };

    let closeKind = 0;
    if (base === 'barren') closeKind = 1;
    else if (r2.types !== false && spec.terrain?.lava?.enabled) closeKind = 3;
    else if (r2.types !== false && spec.terrain?.iceShell?.enabled) closeKind = 2;
    else if (airless) closeKind = 1;
    else if (r2.types !== false && spec.hydrology?.enabled === false && craterDetail > 0.15) closeKind = 1;

    let needCloseup = false;
    if (q.id !== 'low' && (opts.closeAll || spec.shading?.closeup !== false)) {
      if (base === 'barren') {
        needCloseup = !spec.terrain?.iceShell?.enabled && airless && hasCraters;
      } else if (r2.types !== false) {
        needCloseup = (closeTypes.has(base) || !!opts.closeAll) && !(closeKind === 1 && !hasCraters);
      } else {
        needCloseup = (closeTypes.has(base) || !!opts.closeAll) && !spec.terrain?.iceShell?.enabled &&
          ((!airless && spec.hydrology?.enabled !== false && !spec.terrain?.lava?.enabled) || (airless && hasCraters));
      }
    }

    const orbitDefines = compactDefines({
      GIANT: opts.hasGiant ? 1 : 0,
      AIRLESS: airless ? 1 : 0,
      HAS_LIQUID: hasLiquid ? 1 : 0,
      CRATERS: hasCraters ? 1 : 0,
      ICE_DETAIL: hasIceDetail ? 1 : 0,
      GEOLOGY: hasGeology ? 1 : 0,
      HAS_EMISSIVE: hasEmissive ? 1 : 0,
      HAS_LIGHTS: hasLights ? 1 : 0,
      HAS_CLOUDS: hasClouds ? 1 : 0,
      HAS_RINGS: hasRings ? 1 : 0,
    });

    const closeupDefines = needCloseup
      ? compactDefines({
          ...orbitDefines,
          CLOSEUP: 1,
          CLOSE_KIND: closeKind,
          CLOSE_R1_DUNES: r2.dunes === false ? 1 : 0,
          CLOSE_LITHO: r2.litho !== false && !hasGeology ? 1 : 0,
        })
      : null;

    return {
      orbitDefines,
      closeupDefines,
      orbitKey: stableKey(orbitDefines),
      closeupKey: closeupDefines ? stableKey(closeupDefines) : '',
      closeKind,
      needCloseup,
      needAurora: !airless && (p.aurora?.intensity ?? 0) > 0,
      needRings: hasRings,
      needMoons: (p.moons || []).length > 0,
      needComposite: true,
    };
  }

  /**
   * Computes the minimal ordered multi-pass bake plan and pixel defines for a cosmos sky.
   * Pure JS (no WebGL), safe to run in Node tests.
   */
  function cosmosSkyPlan(layout) {
    const u = layout?.uniforms || {};
    const mask = u.uLayers ?? 15;
    const hasLens = ((mask & 8) !== 0) && (u.uLensKind ?? 0) > 0.5;
    const ids = [];
    if (mask & 1) ids.push('galaxy');
    if (mask & 2) ids.push(u.uClOn ? 'cloud' : 'nebula');       // a great cloud is marched instead of the nebula module
    if (mask & 4) ids.push('stars');
    if (hasLens) ids.push('lens');
    if (!ids.length) ids.push('void');
    const pulses = !!u.uClPulses;
    const passes = ids.map((id, i) => ({
      id,
      first: i === 0,
      last: i === ids.length - 1,
      hasLens,
      defines: id === 'cloud' && pulses ? { CL_PULSES: 1 } : null,
      name: `sky-bake-${id}${id === 'cloud' && pulses ? '-pulses' : ''}${hasLens ? '-lens' : ''}`,
    }));
    const pixelDefines = hasLens ? { COSMOS: 1, HAS_LENS: 1 } : { COSMOS: 1 };
    return {
      mode: 'cosmos',
      hasLens,
      passes,
      pixelDefines,
      key: `cosmos:${ids.join('+')}${pulses ? '*' : ''}:${hasLens ? 1 : 0}`,
    };
  }

  function ringworldPlan(quality) {
    return {
      needNear: quality?.id !== 'low',
      deferNear: true,
    };
  }

  /**
   * Coordinates shader compilation, readiness promotion, optional pass fallbacks, and stage execution.
   */
  class Manager {
    constructor(glu, defs) {
      this.glu = glu;
      this.entries = new Map();
      this.order = [];
      this.declared = new Set();      // programs declared with add()
      for (const def of defs) {
        const entry = {
          def,
          needed: false,
          desiredKey: null,
          readyKey: null,
          readyProgram: null,
          pendingKey: null,
          pendingProgram: null,
          pendingSince: 0,
          degraded: false,
          error: null,
        };
        this.entries.set(def.id, entry);
        this.order.push(entry);
      }
    }

    /** declare one program as a pass of this manager and start its compile ({defer: true} queues it); identical
     *  declarations share the Program */
    add({ vs, fs, defines, name, priority, heavy, defer }) {
      const opts = { defines, name, priority, heavy };
      const g = this.glu;
      const prog = vs ? (defer ? g.schedule(vs, fs, opts) : g.program(vs, fs, opts)) : (defer ? g.screenSchedule(fs, opts) : g.screen(fs, opts));
      this.declared.add(prog);
      return prog;
    }

    sync(state) {
      let changed = false;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      for (const entry of this.order) {
        const def = entry.def;
        const needed = def.needed ? !!def.needed(state) : true;
        entry.needed = needed;
        if (!needed) {
          entry.desiredKey = null;
          entry.pendingKey = null;
          entry.pendingProgram = null;
          entry.degraded = false;
          continue;
        }
        if (def.readyGate && !def.readyGate(state, this)) continue;

        const spec = def.program(state);
        if (!spec || !spec.fs) continue;
        const key = `${spec.name || def.id}|${stableKey(spec.defines)}|${spec.vs ? 'vs' : 'fs'}`;
        if (key !== entry.desiredKey) {
          entry.desiredKey = key;
          entry.degraded = false;
          entry.error = null;
        }

        if (entry.readyKey !== key && entry.pendingKey !== key && !entry.degraded) {
          const priority = typeof def.priority === 'function' ? def.priority(state) : (def.priority ?? 1);
          const opts = {
            defines: spec.defines,
            name: spec.name || def.id,
            priority,
            heavy: !!def.heavy,
          };
          const prog = spec.vs
            ? this.glu.schedule(spec.vs, spec.fs, opts)
            : this.glu.screenSchedule(spec.fs, opts);
          entry.pendingKey = key;
          entry.pendingProgram = prog;
          entry.pendingSince = now;
        }

        if (entry.pendingProgram) {
          const prog = entry.pendingProgram;
          if (prog.ready()) {
            try {
              prog.check();
              entry.readyProgram = prog;
              entry.readyKey = entry.pendingKey;
              entry.pendingProgram = null;
              entry.pendingKey = null;
              entry.degraded = false;
              changed = true;
            } catch (e) {
              if (def.optional && !e.contextLost) {
                entry.degraded = true;
                entry.error = e;
                entry.pendingProgram = null;
                entry.pendingKey = null;
                if (WS.reportError) WS.reportError(`Optional pass "${def.id}" degraded`, e);
              } else {
                throw e;
              }
            }
          } else if (def.optional && def.timeoutMs && now - entry.pendingSince > def.timeoutMs) {
            entry.degraded = true;
            entry.error = new Error(`Pass "${def.id}" timed out after ${def.timeoutMs} ms`);
            entry.pendingProgram = null;
            entry.pendingKey = null;
            if (WS.reportError) WS.reportError(`Optional pass "${def.id}" timed out; using fallback`);
          }
        }
      }
      return { changed };
    }

    programOf(id, seen = new Set()) {
      if (seen.has(id)) return null;
      seen.add(id);
      const entry = this.entries.get(id);
      if (!entry) return null;
      if (entry.readyProgram && !entry.degraded) return entry.readyProgram;
      if (entry.def.fallback) return this.programOf(entry.def.fallback, seen);
      return null;
    }

    isReady(id) {
      const entry = this.entries.get(id);
      return !!(entry && entry.readyProgram);
    }

    isSettled(id) {
      const entry = this.entries.get(id);
      if (!entry) return true;
      if (!entry.needed || entry.degraded) return true;
      return !entry.pendingProgram && !!entry.readyProgram;
    }

    execute(stage, ctx, state) {
      for (const entry of this.order) {
        const def = entry.def;
        if (def.stage !== stage || !entry.needed) continue;
        if (def.active && !def.active(state)) continue;
        const prog = this.programOf(def.id);
        if (prog && def.run) def.run(ctx, prog, state);
      }
    }

    /** resolves (with the manager) once every needed pass is compiled and checked; rejects with the error of a pass that
     *  is not optional. Replaces glu.compileAll for the bakes: their programs come through the manager like the rest. */
    whenReady(state = {}, { pollMs = 16 } = {}) {
      return new Promise((resolve, reject) => {
        const poll = () => {
          try {
            const gl = this.glu.gl;
            if (gl && gl.isContextLost && gl.isContextLost()) {
              reject(Object.assign(new Error('The graphics context was lost while the shaders were compiling.'), { contextLost: true }));
              return;
            }
            this.sync(state);
            if (this.glu.pumpCompiles) this.glu.pumpCompiles();   // the queue also moves when no frame loop pumps it (tiled export)
            if (this.order.every((e) => !e.needed || e.degraded || (e.readyProgram && !e.pendingProgram))) { resolve(this); return; }
          } catch (e) { reject(e); return; }
          setTimeout(poll, pollMs);
        };
        poll();
      });
    }

    inspect() {
      return {
        passes: this.order.map((e) => {
          let status = 'unused';
          if (e.needed) {
            if (e.degraded) status = 'degraded';
            else if (e.pendingProgram) status = e.pendingProgram.status || 'compiling';
            else if (e.readyProgram) status = 'ready';
            else status = 'gated';
          }
          const prog = e.pendingProgram || e.readyProgram;
          return {
            id: e.def.id,
            stage: e.def.stage,
            needed: e.needed,
            status,
            program: prog ? prog.name : null,
            compileMs: e.readyProgram ? e.readyProgram.compiledMs : null,
            fallback: e.def.fallback || null,
          };
        }),
      };
    }
  }

  /**
   * A program too large for one pass, run as a chain of passes over each tile of a bake. The passes before the last
   * draw into float32 scratch array textures of the tile's size, so every value crosses from one pass to the next
   * unchanged; the last pass draws into the real targets.
   * passes: [{ id, program, writes: 'geo' | 'aux' | 'state' | 'final', layers: [layer per output] (not 'final'),
   * when(uniforms): false skips the pass }]. 'geo' and 'aux' hold what is computed once ('aux' passes may read 'geo'),
   * 'state' is what one step leaves for the next (ping-ponged).
   * Shader contract: the passes before the last have CHAIN_SCRATCH defined and `uniform vec2 uChainOrigin`, which
   * maps their pixel to the target's (pixel + uChainOrigin); every pass reads with
   * texelFetch(uGeoS / uAuxS / uStateS, ivec3(ivec2(gl_FragCoord.xy) - uStateOrigin, layer), 0).
   */
  class Chain {
    constructor(glu, passes, { geoLayers = 1, stateLayers = 1, auxLayers = 0 } = {}) {
      this.glu = glu;
      this.passes = passes;
      this.geoLayers = geoLayers;
      this.auxLayers = auxLayers;
      this.stateLayers = stateLayers;
      this.geo = null;
      this.aux = null;
      this.state = [null, null];
      this.w = 0;
      this.h = 0;
      this.disposed = false;
    }
    get programs() { return this.passes.map((p) => p.program); }
    ensure(w, h) {
      if (this.geo && w <= this.w && h <= this.h) return;
      this.release();
      this.w = Math.max(w, this.w);
      this.h = Math.max(h, this.h);
      const make = (layers) => this.glu.textureArray({ width: this.w, height: this.h, layers, format: 'rgba32f' });
      this.geo = make(this.geoLayers);
      this.aux = this.auxLayers ? make(this.auxLayers) : null;
      this.state = [make(this.stateLayers), make(this.stateLayers)];
    }
    /** draw rect (x, y, w, h) of the target that bindFinal() binds; uniforms and local are set on every pass */
    run({ bindFinal, x, y, w, h, uniforms, local = null }) {
      const glu = this.glu, gl = glu.gl;
      // an even origin and size: the scratch's pixel quads are the target's (texture derivatives)
      const x0 = x - (x & 1), y0 = y - (y & 1);
      const W = (x + w - x0 + 1) & ~1, H = (y + h - y0 + 1) & ~1;
      this.ensure(W, H);
      let read = -1;
      for (const p of this.passes) {
        if (p.when && !p.when(uniforms, local)) continue;
        const prog = p.program;
        const final = p.writes === 'final';
        const into = p.writes === 'state' ? (read === 0 ? 1 : 0) : -1;
        glu.resetState();
        if (final) {
          bindFinal();
          gl.enable(gl.SCISSOR_TEST);
          gl.scissor(x, y, w, h);
        } else {
          glu.framebufferLayers(p.writes === 'geo' ? this.geo : p.writes === 'aux' ? this.aux : this.state[into], p.layers);
          gl.viewport(0, 0, W, H);
        }
        prog.use();
        prog.set(uniforms);
        if (local) prog.set(local);
        prog.set({
          uChainOrigin: [x0, y0],
          uStateOrigin: final ? [x0, y0] : [0, 0],
          uGeoS: p.writes === 'geo' ? null : this.geo,   // never the texture being drawn into
          uAuxS: p.writes === 'aux' ? null : this.aux,
          uStateS: read >= 0 ? this.state[read] : null,
        });
        glu.drawFullscreen();
        if (final) gl.disable(gl.SCISSOR_TEST);
        else if (into >= 0) read = into;
      }
    }
    release() {
      for (const t of [this.geo, this.aux, ...this.state]) if (t) t.dispose();
      this.geo = null;
      this.aux = null;
      this.state = [null, null];
    }
    /** the scratch textures only: the programs are the GL layer's (shared, cached by source) */
    dispose() { this.disposed = true; this.release(); }
  }

  // ---- every program of the app is declared here ------------------------------------------------------------------
  // Renderers that have no staging of their own declare each program in one shared manager per GL layer; compile
  // order, state and size are then visible in one place (report()).
  function shared(glu) { return glu.passManager || (glu.passManager = new Manager(glu, [])); }
  const screen = (glu, fs, opts = {}) => shared(glu).add({ ...opts, fs });
  const program = (glu, vs, fs, opts = {}) => shared(glu).add({ ...opts, vs, fs });
  const screenSchedule = (glu, fs, opts = {}) => shared(glu).add({ ...opts, fs, defer: true });
  const schedule = (glu, vs, fs, opts = {}) => shared(glu).add({ ...opts, vs, fs, defer: true });
  const ready = (glu, programs) => glu.compileAll(programs);
  /** every declared program with its state, compile time and inlined size (WS.core.shaderCost) */
  function report(glu) {
    const SC = WS.core.shaderCost;
    return [...glu.programs.values()].map((p) => ({ name: p.name, status: p.status, ms: p.compiledMs, tokens: SC ? SC.estimate(p.fsSource).tokens : null }))
      .sort((a, b) => b.tokens - a.tokens);
  }

  WS.core.Passes = { terrestrialPlan, cosmosSkyPlan, ringworldPlan, Manager, Chain, screen, program, screenSchedule, schedule, ready, report };
})();
