// Frame loop, render targets, sky -> body -> accumulation -> post. See docs/ARCHITECTURE.md ("Engine").
(function () {
  'use strict';
  const WS = window.WS;
  const { v3, m3, DEG } = WS.core.math;
  const C = WS.core.color;

  const QUALITY = {
    low: { id: 'low', label: 'Low', cubeSize: 256, previewSize: 128, hydroSize: 128, gasSize: 512, marchSteps: 40, shadowSteps: 12, atmoSteps: 14, cloudDetail: 0, maxPixels: 1.4e6, meshDetail: 0.5, aaFrames: 16 },
    medium: { id: 'medium', label: 'Medium', cubeSize: 512, previewSize: 128, hydroSize: 192, gasSize: 768, marchSteps: 64, shadowSteps: 20, atmoSteps: 20, cloudDetail: 1, maxPixels: 2.4e6, meshDetail: 0.75, aaFrames: 24 },
    high: { id: 'high', label: 'High', cubeSize: 1024, previewSize: 160, hydroSize: 256, gasSize: 1024, marchSteps: 96, shadowSteps: 28, atmoSteps: 28, cloudDetail: 2, maxPixels: 4.2e6, meshDetail: 1.0, aaFrames: 32 },
    ultra: { id: 'ultra', label: 'Ultra', cubeSize: 2048, previewSize: 192, hydroSize: 384, gasSize: 2048, marchSteps: 160, shadowSteps: 48, atmoSteps: 44, cloudDetail: 3, maxPixels: 8.8e6, meshDetail: 1.5, aaFrames: 64 },
    max: { id: 'max', label: 'Max', cubeSize: 6144, previewSize: 192, hydroSize: 768, gasSize: 6144, marchSteps: 320,
           shadowSteps: 96, atmoSteps: 88, cloudDetail: 3, maxPixels: 17.6e6, meshDetail: 3.0, aaFrames: 128 },
  };

  const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };

  // ---- motion: dynamic resolution ------------------------------------------------------------------------------------
  // A still view always accumulates at full size. While something moves, a frame may be traced below full size (with
  // fewer ray steps) and is then rescaled to the full-size canvas by a sharpening filter. How far depends on what moves:
  // under a moving camera frame rate comes first; when only time advances, sharpness does. A machine that keeps up ends
  // at level 0, the full-quality frame.
  const LEVELS = [ // scale: linear, of the full size; reduced: fewer ray steps
    { scale: 1, reduced: false }, { scale: 1, reduced: true }, { scale: 0.85, reduced: true }, { scale: 0.75, reduced: true },
    { scale: 0.67, reduced: true }, { scale: 0.58, reduced: true }, { scale: 0.5, reduced: true },
  ];
  const MODES = {
    // dragged, zoomed or still gliding: aim for 60 fps, never below two thirds of the full width (a half on huge views)
    camera: { budget: 1000 / 60, start: 1, startPixels: 5e6, floor: (pixels) => Math.min(0.67, Math.max(0.5, Math.sqrt(2.1e6 / pixels))) },
    // only time advances (or a slider is dragged): the picture barely moves, 30 sharp frames beat 60 soft ones
    idle: { budget: 1000 / 30, start: 0, startPixels: 2.3e6, floor: () => 0.75 },
  };
  const MOTION = {
    holdMs: 150,             // stillness needed before the full-quality frame is drawn
    burstMs: 220,            // edits closer together than this (a dragged slider) count as motion
    fastEnter: 160,          // camera motion (full-size pixels per second) that selects the camera mode
    fastStay: 80,            // ... and that keeps it
    calmMs: 180,             // time below that before the sharper idle mode takes over again
    sharpness: 0.7,          // of the upscaling filter, 0..1
    minPixels: 9e5,          // small views are not reduced below this
    bakeLevel: 3,            // while a bake runs, slow frames are not blamed on resolution beyond this level
    upMs: 2000,              // time on budget before trying the next sharper level (doubles after a failed try)
    upMaxMs: 24000,
    minGain: 0.12,           // reductions must make frames at least this much faster, or they are undone
    backOffMs: 4000,         // ... and are not tried again for this long (doubling up to the maximum)
    backOffMaxMs: 32000,
  };

  // Upscaling with contrast adaptive sharpening (after AMD FidelityFX CAS, MIT licence): each of the four texels around
  // the output pixel is sharpened according to its own local contrast; they are blended bilinearly, favouring flat ones.
  // 12 texel fetches per output pixel.
  const UPSCALE_FS = `
#include "hash"
#include "film"
uniform sampler2D uTex;        // finished (display referred) picture at the reduced size
uniform vec2 uScale;           // input texels per output pixel
uniform float uSharpness;
out vec4 o;
float lum(vec3 c) { return dot(c, vec3(0.25, 0.5, 0.25)); }
void main() {
  ivec2 last = textureSize(uTex, 0) - 1;
  vec2 pos = gl_FragCoord.xy * uScale - 0.5;
  ivec2 p = ivec2(floor(pos));
  vec2 w1 = pos - vec2(p);
#define TAP(x, y) texelFetch(uTex, clamp(p + ivec2(x, y), ivec2(0), last), 0).rgb
  //      b c
  //    e f g h
  //    i j k l
  //      m n
  vec3 b = TAP(0, -1), c = TAP(1, -1);
  vec3 e = TAP(-1, 0), f = TAP(0, 0), g = TAP(1, 0), h = TAP(2, 0);
  vec3 i = TAP(-1, 1), j = TAP(0, 1), k = TAP(1, 1), l = TAP(2, 1);
  vec3 m = TAP(0, 2), n = TAP(1, 2);
  float lb = lum(b), lc = lum(c), le = lum(e), lf = lum(f), lg = lum(g), lh = lum(h);
  float li = lum(i), lj = lum(j), lk = lum(k), ll = lum(l), lm = lum(m), ln = lum(n);
  // local range of the plus shaped neighbourhood of f, g, j, k
  vec4 lo = vec4(min(min(lb, le), min(lf, min(lg, lj))), min(min(lc, lf), min(lg, min(lh, lk))),
                 min(min(lf, li), min(lj, min(lk, lm))), min(min(lg, lj), min(lk, min(ll, ln))));
  vec4 hi = vec4(max(max(lb, le), max(lf, max(lg, lj))), max(max(lc, lf), max(lg, max(lh, lk))),
                 max(max(lf, li), max(lj, max(lk, lm))), max(max(lg, lj), max(lk, max(ll, ln))));
  vec4 lobe = sqrt(clamp(min(lo, 1.0 - hi) / max(hi, vec4(1e-4)), 0.0, 1.0)) * (-1.0 / mix(8.0, 5.0, uSharpness));
  // a texel that sticks out from all four neighbours is ray march dither or a star: do not amplify it (after FSR RCAS)
  vec4 lone = abs(0.25 * vec4(lb + le + lg + lj, lc + lf + lh + lk, lf + li + lk + lm, lg + lj + ll + ln) - vec4(lf, lg, lj, lk));
  lobe *= 1.0 - 0.8 * clamp(lone / max(hi - lo, vec4(1e-4)), 0.0, 1.0);
  vec4 s = vec4((1.0 - w1.x) * (1.0 - w1.y), w1.x * (1.0 - w1.y), (1.0 - w1.x) * w1.y, w1.x * w1.y);
  s /= 1.0 / 32.0 + hi - lo;
  vec4 r = lobe * s;           // ring weights of f, g, j, k
  float qf = s.x + r.y + r.z, qg = s.y + r.x + r.w, qj = s.z + r.x + r.w, qk = s.w + r.y + r.z;
  vec3 sum = (b + e) * r.x + (c + h) * r.y + (i + m) * r.z + (l + n) * r.w + f * qf + g * qg + j * qj + k * qk;
  float weight = 2.0 * (r.x + r.y + r.z + r.w) + qf + qg + qj + qk;
  o = vec4(filmOutput(clamp(sum / weight, 0.0, 1.0)), 1.0);
}
`;

  /** Chooses a level from the intervals between consecutive moving frames (works with any vsync, without GPU timers). */
  class MotionGovernor {
    constructor(mode) { this.mode = mode; this.reset(); }
    reset() {
      this.level = null;                       // picked on the next moving frame
      this.floor = LEVELS.length - 1;
      this.budget = this.mode.budget;          // raised only if the frame rate turns out not to depend on resolution
      this.upDelay = LEVELS.map(() => MOTION.upMs);
      this.backOff = MOTION.backOffMs;
      this.holdUntil = 0;                      // no reductions before this time
      this.test = null;                        // {dir, from, mean}: a change of level that still has to prove itself
      this.fresh = null;                       // {level, windows}: a sharper level on probation
      this.longFor = 0;                        // consecutive intervals over 400 ms
      this.usable = null;                      // level indices available to the governor, see prepare()
      this.interrupt();
    }
    /** the next intervals are not comparable with the previous ones (level change, pause) */
    interrupt(skip = 3) { this.skip = skip; this.samples = []; this.span = 0; this.good = 0; this.slowFor = 0; this.over = 0; this.longFor = 0; }
    /** before each moving frame: the lowest level allowed for this full size, and the first level to try */
    prepare(pixels, scaleOf = (s) => s) {
      const least = Math.max(this.mode.floor(pixels), Math.min(1, Math.sqrt(MOTION.minPixels / pixels)));
      this.floor = 1;
      while (this.floor + 1 < LEVELS.length && LEVELS[this.floor + 1].scale >= least - 0.01) this.floor++;
      // A renderer may trace moving frames below the size the engine asked for, so some levels draw as many trace
      // pixels as the sharper one. Keep all levels up to the floor; the traced sizes recorded here let a failed
      // reduction test count the levels that really reduce the picture before giving up.
      this.usable = [];
      for (let i = 0; i <= this.floor; i++) this.usable.push(i);
      this.traced = LEVELS.map((l) => scaleOf(l.scale));
      if (this.level === null) {
        const i = LEVELS.findIndex((l) => pixels * l.scale * l.scale <= this.mode.startPixels);
        this.level = i < 0 ? this.floor : Math.max(this.mode.start, i); // start sharp: dropping is quick, climbing slow
      }
      this.level = this.snap(Math.min(this.level, this.floor), this.level);
    }
    /** clamp `level` to the usable range in that direction */
    snap(level, from) {
      const u = this.usable;
      if (!u?.length) return Math.max(0, Math.min(LEVELS.length - 1, level));
      if (from == null || level <= from) {
        let pick = u[0];
        for (const i of u) if (i <= level) pick = i;
        return pick;
      }
      for (const i of u) if (i >= level) return i;
      return u[u.length - 1];
    }
    /** how many levels from `from` (exclusive) to here reduce the traced size or the ray steps */
    steps(from) {
      let n = 0;
      for (let i = from + 1; i <= this.level; i++) {
        if (this.traced[i] < this.traced[i - 1] * (1 - 1e-3) || (LEVELS[i].reduced && !LEVELS[i - 1].reduced)) n++;
      }
      return n;
    }
    /** coarsest usable level at or below the bake cap: set() must not snap past MOTION.bakeLevel */
    bakeFloor() {
      let floor = Math.min(this.floor, MOTION.bakeLevel);
      for (const i of this.usable || []) if (i <= MOTION.bakeLevel && i <= this.floor) floor = i;
      return floor;
    }
    set(level) {
      const from = this.level;
      this.level = this.snap(Math.max(0, Math.min(this.floor, level)), from);
      this.interrupt();
    }
    /** feed one frame interval in ms */
    sample(ms, now, baking) {
      if (this.level === null) return;
      const sharper = this.snap(this.level - 1, this.level);
      if (ms > 400) {                                    // tab switches, shader compiles, or a view too slow to sample
        if (++this.longFor < 2) return;                  // an isolated one proves nothing
        if (this.test?.dir < 0) {                        // a sharper trial itself ran over 400 ms: end it and back off
          this.upDelay[this.level] = Math.min(MOTION.upMaxMs, this.upDelay[this.level] * 2);
          const from = this.test.from;
          this.test = null;
          this.set(from);
          return;
        }
        const floor = baking ? this.bakeFloor() : this.floor;
        this.interrupt();
        if (this.level < floor) this.set(Math.min(floor, this.level + 2));
        return;
      }
      this.longFor = 0;
      if (this.skip > 0) { this.skip--; return; }
      this.samples.push(ms);
      this.span += ms;
      if (this.samples.length < 5 || (this.samples.length < 14 && this.span < 300)) return;
      const sorted = this.samples.sort((a, b) => a - b);
      const n = sorted.length, span = this.span;
      const mean = (span - sorted[n - 1]) / (n - 1);     // without the worst: one hitch must not decide
      const steady = sorted[n - 2] - sorted[0] < 3;      // a fixed pace, not frames that just made it or missed
      this.samples = []; this.span = 0;
      if (mean < this.budget * 0.9) this.budget = Math.max(this.mode.budget, mean);
      const slow = mean > this.budget * 1.18;
      const test = this.test;
      if (test && test.dir < 0) {                        // trying a sharper level
        this.test = null;
        if (!slow || mean < test.mean * 1.08) { this.fresh = { level: this.level, windows: 0 }; return; } // holds, or is free
        this.upDelay[this.level] = Math.min(MOTION.upMaxMs, this.upDelay[this.level] * 2);
        this.set(test.from);
        return;
      }
      if (test) {                                        // judging reductions
        if (!slow || mean <= test.mean * (1 - MOTION.minGain)) { this.test = null; this.backOff = MOTION.backOffMs; }
        else if (this.level >= this.floor || (this.steps(test.from) >= 2 && !(steady && Math.abs(mean - test.mean) < 1.5))) {
          // fewer pixels buy next to nothing (throttled display, another program on the GPU, the CPU): stay sharp.
          // Two levels can show the same interval on a throttled/vsync display though; then try one more before giving up.
          this.test = null;
          if (steady && Math.abs(mean - test.mean) < 1.5) this.budget = Math.min(34, Math.max(this.mode.budget, mean));
          this.holdUntil = now + this.backOff;
          this.backOff = Math.min(MOTION.backOffMaxMs, this.backOff * 2);
          this.set(test.from);
          return;
        }
      }
      if (slow) {
        this.good = 0;
        this.over++;
        this.slowFor += span;
        const ratio = mean / this.budget;
        if (ratio < 1.5 && this.over < 2) return;        // slightly slow once may be noise: wait for a second window
        const floor = baking ? this.bakeFloor() : this.floor;
        if (this.level < floor && now >= this.holdUntil) {
          if (this.fresh?.level === this.level) this.upDelay[this.level] = Math.min(MOTION.upMaxMs, this.upDelay[this.level] * 2);
          this.fresh = null;
          if (!this.test && !baking) this.test = { dir: 1, from: this.level, mean };
          this.set(Math.min(floor, this.level + (ratio > 2.4 ? 3 : ratio > 1.55 ? 2 : 1)));
        } else if (this.level > 0 && !baking && !this.test && this.slowFor >= 4 * this.upDelay[sharper]) {
          this.test = { dir: -1, from: this.level, mean }; // slow for a long while anyway: does resolution still matter?
          this.set(sharper);
        }
        return;
      }
      this.over = 0; this.slowFor = 0;
      if (this.fresh && ++this.fresh.windows >= 8) { this.upDelay[this.fresh.level] = MOTION.upMs; this.fresh = null; }
      if (mean > this.budget * 1.07 || baking || this.level === 0) { this.good = 0; return; }
      this.good += span;
      if (this.good >= this.upDelay[sharper]) {
        this.test = { dir: -1, from: this.level, mean };
        this.set(sharper);
      }
    }
  }

  class Engine {
    constructor(canvas, opts = {}) {
      this.canvas = canvas;
      this.glu = WS.core.gl.create(canvas);
      this.queue = new WS.core.gl.TaskQueue(this.glu);
      this.lost = false;
      canvas.addEventListener('webglcontextlost', (e) => {
        e.preventDefault();
        this.lost = true;
        const active = this.glu.activeCompiles();
        const msg = active.length
          ? `The graphics context was lost while compiling shader "${active[0].name}" (${(active[0].ms / 1000).toFixed(1)}s). Your browser or GPU driver likely timed out compiling it.`
          : 'The graphics context was lost (either video memory ran out or a shader/GPU operation timed out). Try a lower quality (?q=medium).';
        const error = new Error(msg);
        error.contextLost = true;
        WS.reportError('context lost', error);
        window.__ws.fatal = error.message;
        window.__ws.shaders = this.glu.compileStats();
        this.emit('error', error, 'context');
      });
      this.camera = new WS.core.OrbitCamera(canvas);
      this.quality = { ...(Object.hasOwn(QUALITY, opts.quality) ? QUALITY[opts.quality] : QUALITY.high) };
      this.settings = { exposure: 1, bloom: 1, tonemap: 'agx', renderScale: 1, animate: true, timeScale: 1, sunAzimuth: null, sunElevation: null, vignette: 1, grain: 0, flare: 1, dynamicResolution: true, fade: 1, hud: 'off', hudStyle: 'survey', keptWorlds: null, worldMemoryGB: 4.5, skyOnly: false }; // fade: 0..1 multiplies the exposure (the cinematic director opens and closes a film with it)
      const engine = this;
      this.ctx = {
        engine, glu: this.glu, gl: this.glu.gl, queue: this.queue,
        get quality() { return engine.quality; },
        get settings() { return engine.settings; },
      };
      this.sky = new WS.render.Sky(this.ctx);
      this.post = new WS.render.Post(this.ctx);
      this.hud = WS.render.Hud ? new WS.render.Hud(this.ctx) : null; // the in-picture HUD (src/render/hud.js); settings.hud: 'off' | 'title' | 'full'
      this.credits = WS.render.Credits ? new WS.render.Credits(this.ctx) : null; // the end card (src/render/credits.js), driven by the cinematic director
      this.manual = false; // true while the offline film renderer steps the engine itself: tick() then advances but does not draw, and only for a forced call
      this.instance = null;
      this.pending = null;
      this.stash = [];           // worlds kept resident for a quick return (see load's `hold`)
      this.spec = null;
      this.time = 0;
      this.frozen = false;
      this.suspended = false;    // true: tick() does nothing (atlas overlay, offline export)
      this.sizeOverride = null;  // {width, height}: fixed render size regardless of the canvas box (stills, thumbnails)
      this.recording = false;    // true: a fixed-size view is being recorded, so dynamic resolution may still apply
      this.accum = 0;
      this.listeners = {};
      this.dirtyFlag = true;
      this.token = 0;
      this.creating = 0;         // token of a renderer still being created (families may create asynchronously)
      this.targets = null;       // full-quality render targets (their size is the size of the view / of an export)
      this.motionTargets = null; // reduced targets for moving frames
      this.drawn = null;         // targets of the last frame, to restart accumulation when they change
      this.governors = { camera: new MotionGovernor(MODES.camera), idle: new MotionGovernor(MODES.idle) };
      this.motion = { active: false, mode: null, level: 0, scale: 1, size: null, budget: 0 }; // read-only state for tools
      this.motionFrame = null;   // {governor, at}: set when the previous tick drew a moving frame
      this.movedAt = 0;
      this.drawnAt = -1e9;       // when the planet was last redrawn
      this.editedAt = -1e9;
      this.fastAt = -1e9;        // when the camera last moved fast
      this.view = null;          // camera state of the previous tick, to measure its speed
      this.fence = null;         // keeps at most one still (accumulation) frame in flight
      this.lastProgress = -1;
      this.fps = 60;
      this.copyProgram = WS.core.Passes.screen(this.glu, 
        'uniform sampler2D uTex; uniform float uAlpha; out vec4 o; void main(){ o = vec4(texelFetch(uTex, ivec2(gl_FragCoord.xy), 0).rgb, uAlpha); }',
        { name: 'accumulate' },
      );
      this.upscaleProgram = WS.core.Passes.screen(this.glu, UPSCALE_FS, { name: 'upscale' });
    }
    on(ev, fn) { (this.listeners[ev] ||= []).push(fn); return () => { this.listeners[ev] = this.listeners[ev].filter((f) => f !== fn); }; }
    emit(ev, ...a) { for (const f of this.listeners[ev] || []) { try { f(...a); } catch (e) { WS.reportError('listener ' + ev, e); } } }
    invalidate() { this.dirtyFlag = true; }

    /**
     * The frame time (ms) a recording asks for. The motion governor budgets for 60 fps while the camera moves (30 fps when only
     * time advances), which is more than a 24 or 30 fps recording needs: with a longer budget it sheds less. 0 = the defaults.
     */
    setFrameBudget(ms) {
      this.frameBudgetMs = ms > 0 ? ms : 0;
      for (const [key, governor] of Object.entries(this.governors)) {
        governor.mode = { ...MODES[key], budget: Math.max(MODES[key].budget, this.frameBudgetMs) };
        governor.reset();
      }
      this.invalidate();
    }

    setQuality(id) {
      if (!Object.hasOwn(QUALITY, id)) return;
      this.clearStash();        // the worlds kept for a quick return were built at the other tier
      this.quality = { ...QUALITY[id] };
      for (const g of Object.values(this.governors)) g.reset();
      this.invalidate();
    }

    /**
     * Build the renderer for a spec. The previous planet stays on screen until the new one is presentable.
     * opts.hold: going from one body of a system to another (the app's goTo): the picture the viewer has stays until the new world is FINISHED at the
     * tier on screen (it is not shown as a preview that refines), the world just left is kept resident (stash) so that going back is instant, and a world
     * that was kept is taken from the stash with no bake at all.  Max cannot hold two worlds (its cubes are 6k): it rebuilds as it always did.
     */
    async load(spec, opts = {}) {
      const token = ++this.token;
      const def = WS.getFamily(spec.family) || WS.getFamily('placeholder');
      this.drop('pending');
      const hold = !!opts.hold && this.stashLimit() > 0;
      if (!hold) this.clearStash();
      if (hold) {
        const kept = this.takeFromStash(spec);
        if (kept) {
          if (token !== this.token) return false;
          this.creating = 0;
          kept.__spec = spec;
          kept.__keepCamera = false;
          kept.__hold = true;
          this.pending = kept;
          this.lastProgress = -1;
          return true;
        }
      }
      if ((this.quality.id === 'ultra' || this.quality.id === 'max') && !hold) this.drop('instance');
      this.creating = token;
      this.emit('loading', spec);
      try { this.sky.prepare?.(spec); } catch (e) { WS.reportError('sky prepare', e); }
      let inst;
      try {
        inst = await def.create(this.ctx, spec);
      } catch (e) {
        if (token !== this.token) return false; // superseded: nobody wants this world any more
        this.creating = 0;
        WS.reportError(`Failed to create ${spec.typeName}`, e);
        window.__ws.fatal = String(e.message || e);
        this.emit('error', e);
        return false;
      }
      if (token !== this.token) { this.queue.clear(inst); inst.dispose?.(); return false; }
      this.creating = 0;
      inst.__spec = spec;
      inst.__keepCamera = !!opts.keepCamera;
      inst.__hold = hold;
      this.pending = inst;
      this.lastProgress = -1;
      return true;
    }
    drop(slot) {
      const i = this[slot];
      if (!i) return;
      this.queue.clear(i);
      try { i.dispose?.(); } catch (e) { WS.reportError('dispose', e); }
      this[slot] = null;
      this.glu.resetState();
    }
    /** how many worlds are kept resident beside the one on screen, by tier: what a switch between bodies can come back to without a bake */
    stashLimit() {
      const id = this.quality.id, k = this.settings.keptWorlds;
      if (Number.isFinite(k)) return Math.max(0, Math.min(6, Math.round(k)));      // the viewer's own number (Rendering → Worlds kept): a machine with memory to spare keeps more, at any tier
      return id === 'max' ? 0 : id === 'ultra' ? 1 : id === 'high' ? 2 : 3;
    }
    clearStash() { for (const e of this.stash || []) { this.queue.clear(e); try { e.dispose?.(); } catch (er) { WS.reportError('dispose', er); } } this.stash = []; }
    /** keep an instance resident (it was on screen and is finished); the oldest beyond the limit goes */
    keep(inst) {
      this.stash = this.stash || [];
      this.stash.push(inst);
      while (this.stash.length > Math.max(0, this.stashLimit())) { const old = this.stash.shift(); this.queue.clear(old); try { old.dispose?.(); } catch (er) { WS.reportError('dispose', er); } }
    }
    /**
     * A kept instance that serves `spec`: the very same world (an identical spec), or the same type and seed that can take the change live (a giant that comes
     * back with its moon list rewritten, a changed sun).  It leaves the stash; null when there is none.
     */
    takeFromStash(spec) {
      const list = this.stash || [];
      const flat = WS.gen.system && WS.gen.system.flatten;
      const text = JSON.stringify(spec);
      for (let i = 0; i < list.length; i++) {
        const inst = list[i], old = inst.__spec;
        if (!old || old.typeId !== spec.typeId || old.seed !== spec.seed || !inst.isComplete?.()) continue;
        let ok = JSON.stringify(old) === text;
        if (!ok && flat && inst.onSpecChange) {
          try {
            const a = flat(old), b = flat(spec), paths = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
            ok = paths.length > 0 && !!inst.onSpecChange(spec, paths);
          } catch (e) { ok = false; }
        }
        if (ok) { list.splice(i, 1); return inst; }
      }
      return null;
    }
    promote() {
      const next = this.pending;
      this.pending = null;
      const prev = this.instance;
      if (prev && next.__hold && this.stashLimit() > 0 && prev.isComplete?.() && !this.broken) { this.instance = null; this.keep(prev); } else this.drop('instance');
      this.instance = next;
      this.broken = false;
      this.wasComplete = false;
      const keep = next.__keepCamera && this.spec && this.spec.typeId === next.__spec.typeId;
      const sameType = this.spec && this.spec.typeId === next.__spec.typeId;
      for (const g of Object.values(this.governors)) sameType ? g.interrupt() : g.reset(); // another world, another cost
      this.spec = next.__spec;
      const cam = next.cameraDefaults?.() || this.spec.camera;
      this.camera.setDefaults(cam, { keepView: keep });
      this.sky.configure(this.spec);
      try { this.hud?.setWorld(this.spec, next); } catch (e) { WS.reportError('hud', e); }
      this.accum = 0;
      this.settled = false;
      this.invalidate();
      this.emit('shown', this.spec);
    }
    /** apply a changed spec: live when the renderer can, otherwise rebuild */
    async updateSpec(spec, paths = []) {
      const inst = this.instance;
      // never apply live while a replacement is on its way (it was created from the older spec and would win)
      if (inst && !this.pending && !this.creating && inst.__spec.typeId === spec.typeId && inst.__spec.seed === spec.seed && inst.onSpecChange?.(spec, paths)) {
        inst.__spec = spec;
        this.spec = spec;
        if (paths.some((p) => p.startsWith('sky') || p.startsWith('star'))) this.sky.configure(spec);
        this.settled = false;
        this.invalidate();
        return true;
      }
      this.beforeRebuild?.();
      return this.load(spec, { keepCamera: true });
    }

    sunDirection(spec) {
      const az = (this.settings.sunAzimuth ?? spec.star.azimuth) * DEG;
      const el = (this.settings.sunElevation ?? spec.star.elevation) * DEG;
      return v3.fromAzEl(az, el);
    }
    /** object->world rotation of the main body */
    rotationFor(spec, time, sunDir) {
      const d = spec.display;
      if (d.tidallyLocked) { // object +X always faces the star
        const up = Math.abs(sunDir[1]) > 0.95 ? [0, 0, 1] : [0, 1, 0];
        const z = v3.normalize(v3.cross(sunDir, up));
        const y = v3.cross(z, sunDir);
        return m3.fromColumns(sunDir, y, z);
      }
      return m3.mul(m3.rotZ(d.axialTilt), m3.rotY(d.spin + time * d.rotationSpeed));
    }

    /** size of a full-quality frame: the canvas box at device resolution, capped by the quality (or the fixed override) */
    fullSize() {
      if (this.sizeOverride) return [this.sizeOverride.width, this.sizeOverride.height];
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      let w = Math.max(2, Math.round(this.canvas.clientWidth * dpr * this.settings.renderScale));
      let h = Math.max(2, Math.round(this.canvas.clientHeight * dpr * this.settings.renderScale));
      const max = this.quality.maxPixels * Math.max(1, this.settings.renderScale * this.settings.renderScale);
      if (w * h > max) { const k = Math.sqrt(max / (w * h)); w = Math.round(w * k); h = Math.round(h * k); }
      const side = Math.max(w, h), limit = this.glu.maxTextureSize;
      if (side > limit) { w = Math.floor(w * limit / side); h = Math.floor(h * limit / side); }
      return [w, h];
    }

    /** (re)allocate the full-quality targets; true when their size changed */
    ensureTargets() {
      const [w, h] = this.fullSize();
      const t = this.targets;
      if (t && t.width === w && t.height === h) return false;
      if (t) { t.hdr.dispose(); t.accum.dispose(); t.depth.dispose(); }
      this.releaseMotionTargets();
      this.canvas.width = w;
      this.canvas.height = h;
      this.targets = {
        width: w, height: h,
        hdr: this.glu.texture2D({ width: w, height: h, format: 'rgba16f' }),
        accum: this.glu.texture2D({ width: w, height: h, format: 'rgba16f' }),
        depth: this.glu.depthBuffer(w, h),
      };
      return true;
    }

    /** targets of a moving frame at the given scale (not accumulated; `ldr` holds the picture that is rescaled) */
    ensureMotionTargets(scale) {
      const full = this.targets;
      if (scale >= 0.999) return full;
      const w = Math.max(2, Math.round(full.width * scale)), h = Math.max(2, Math.round(full.height * scale));
      const t = this.motionTargets;
      if (t && t.width === w && t.height === h) return t;
      this.releaseMotionTargets();
      this.motionTargets = {
        width: w, height: h,
        hdr: this.glu.texture2D({ width: w, height: h, format: 'rgba16f' }),
        depth: this.glu.depthBuffer(w, h),
        ldr: this.glu.texture2D({ width: w, height: h, format: 'rgb10a2' }),
      };
      return this.motionTargets;
    }
    releaseMotionTargets() {
      const t = this.motionTargets;
      if (!t) return;
      t.hdr.dispose(); t.depth.dispose(); t.ldr.dispose();
      this.motionTargets = null;
    }

    /** fewer ray steps while moving; the structural settings (textures, shader variants, cloud detail) stay */
    motionQuality() {
      const q = this.quality;
      const less = (v, k, min) => Math.min(v, Math.max(min, Math.round(v * k)));
      return { ...q, marchSteps: less(q.marchSteps, 0.8, 48), shadowSteps: less(q.shadowSteps, 0.7, 12), atmoSteps: less(q.atmoSteps, 0.8, 14) };
    }

    buildFrame(jitter, dt, t = this.targets, motion = null) {
      const spec = this.spec;
      const cam = this.camera.frame(t.width, t.height, jitter);
      const sunDir = this.sunDirection(spec);
      const sunColor = C.scale(spec.star.color, spec.star.intensity);
      const rotation = this.instance.rotation?.(this.time, sunDir) || this.rotationFor(spec, this.time, sunDir);
      const invRotation = m3.transpose(rotation);
      // a rescaled frame gets its film grain after the rescaling
      const settings = t === this.targets ? this.settings : { ...this.settings, grain: 0 };
      const frame = {
        engine: this, glu: this.glu, gl: this.glu.gl, quality: motion?.reduced ? this.motionQuality() : this.quality, settings, spec,
        time: this.time, dt, width: t.width, height: t.height, jitter, camera: cam,
        sunDir, sunColor, sunAngularRadius: spec.star.angularRadius, rotation, invRotation,
        accumIndex: this.accum, targets: t,
        dynamicResolution: t !== this.targets, // the engine already reduced this moving frame
        engineScale: t.width / this.targets.width, // ... to this fraction of the full size (1 when not reduced)
        /** (re)bind the HDR colour + depth target (call after rendering into your own buffers) */
        bindTarget: () => this.glu.framebuffer([t.hdr], { depth: t.depth }),
      };
      frame.uniforms = {
        uCamPos: cam.pos, uCamRight: cam.right, uCamUp: cam.up, uCamForward: cam.forward,
        uTanHalfFov: cam.tanHalfFov, uAspect: cam.aspect, uResolution: [t.width, t.height], uJitter: jitter, uViewProj: cam.viewProj,
        uSunDir: sunDir, uSunColor: sunColor, uSunAngularRadius: spec.star.angularRadius, uTime: this.time,
        uObjToWorld: rotation, uWorldToObj: invRotation, uAccum: this.accum,
      };
      return frame;
    }

    animating() { return this.settings.animate && !this.frozen && this.settings.timeScale !== 0; }
    /** moving frames may be reduced only in the live view: never for stills, thumbnails or exports (recording keeps it) */
    reducible() { return this.settings.dynamicResolution !== false && (!this.sizeOverride || this.recording) && !this.settleFrames && !this.frozen; }
    /** effective fraction of the full size a moving frame is traced at (a renderer may downscale on its own) */
    movingScale(scale) {
      const own = this.instance?.movingScale?.(scale);
      return own > 0 && own < scale ? own : scale;
    }
    /** how fast the camera moves the picture, in full-size pixels per second (call once per tick) */
    cameraSpeed(dt) {
      const s = this.camera.state, last = this.view;
      this.view = { yaw: s.yaw, pitch: s.pitch, distance: s.distance, target: [...s.target] };
      if (!last) return 0;
      const half = this.targets.height / 2, focal = half / Math.tan((this.camera.fov * DEG) / 2);
      const surface = this.camera.config.surfaceRadius || 0, altitude = Math.max(0.02, s.distance - surface);
      const turn = (Math.abs(s.yaw - last.yaw) + Math.abs(s.pitch - last.pitch)) * Math.max(1, surface / altitude);
      const pan = v3.len(v3.sub(s.target, last.target)) / Math.max(0.1, s.distance);
      const zoom = Math.abs(s.distance - last.distance) / altitude;
      return ((turn + pan) * focal + zoom * half) / Math.max(dt, 1e-3);
    }
    /** true while a still (accumulation) frame submitted earlier is not finished on the GPU */
    gpuBusy() {
      if (!this.fence) return false;
      const gl = this.glu.gl;
      if (gl.clientWaitSync(this.fence, 0, 0) === gl.TIMEOUT_EXPIRED) return true;
      this.dropFence();
      return false;
    }
    dropFence() {
      if (this.fence) { this.glu.gl.deleteSync(this.fence); this.fence = null; }
    }

    tick(now, force = false) {
      if (this.lost) return;
      if (this.manual && !force) return; // the page's own frames leave an engine alone that is being stepped by the offline renderer
      const dt = this.last ? Math.min(0.1, Math.max(0, (now - this.last) / 1000)) : 1 / 60;
      this.last = now;
      this.fps += (1 / Math.max(dt, 1e-3) - this.fps) * 0.05;
      const previous = this.motionFrame;
      this.motionFrame = null;
      if (this.suspended && !this.manual) return;
      // frames made slow by a bake's batches say nothing about resolution: an idle view keeps its sharpness through them
      const baking = this.queue.pending() > 0;
      if (previous && !(baking && previous.governor === this.governors.idle)) previous.governor.sample(now - previous.at, now, baking);
      const animating = this.animating();
      if (animating) this.time += dt * this.settings.timeScale;
      this.glu.pumpCompiles();
      try { this.sky.update?.(); } catch (e) {
        WS.reportError('sky', e);
        if (e.contextLost) window.__ws.fatal = String(e.message || e);
        this.emit('error', e, 'sky');
      }
      // while the camera is dragged, gliding or directed, bake batches stay short enough for 30 fps; otherwise they may
      // stretch frames to 10 fps, which finishes a heavy bake many times sooner
      const { state, goal } = this.camera;
      const steering = this.camera.pointers.size > 0 || this.camera.directed
        || Math.abs(goal.yaw - state.yaw) + Math.abs(goal.pitch - state.pitch) + Math.abs(goal.distance - state.distance) + v3.len(v3.sub(goal.target, state.target)) > 1e-3;
      this.queue.frameTarget = steering ? 33 : 100;
      this.queue.pump();
      if (window.__ws) {
        window.__ws.shaders = this.glu.compileStats();
        window.__ws.passes = (this.instance || this.pending)?.passInfo?.() || null;
      }
      for (const slot of ['instance', 'pending']) {
        if (!this[slot] || (slot === 'instance' && this.broken)) continue;
        try { if (this[slot].bakeError) throw this[slot].bakeError; this[slot].update?.(dt); } catch (e) { // report once, then stop driving the broken renderer
          WS.reportError('update', e); window.__ws.fatal = String(e.message || e);
          if (slot === 'pending') this.drop('pending'); else this.broken = true;
          this.emit('error', e, 'update');
        }
      }
      let progress = 0;
      try {
        if (this.pending && this.pending.isReady() && (!this.pending.__hold || this.pending.isComplete())) this.promote();
        const busy = this.pending || this.instance;
        progress = busy ? (busy.isComplete() && !this.pending ? 1 : Math.min(0.999, busy.progress ?? 0)) : 0;
      } catch (e) { // a renderer that cannot finish building (late shader errors surface here)
        WS.reportError('build', e); window.__ws.fatal = String(e.message || e);
        if (this.pending) this.drop('pending'); else this.broken = true;
        this.emit('error', e, 'build');
      }
      if (Math.abs(progress - this.lastProgress) > 0.004 || (progress === 1 && this.lastProgress !== 1)) { this.lastProgress = progress; this.emit('progress', progress); }
      if (!this.instance || this.broken) return;
      const camMoved = this.camera.update(dt);
      const resized = this.ensureTargets();
      if (this.manual) return; // stepped: the time, the queue, the renderer and the camera have moved; the frame is drawn by renderOffline()
      // While a bake runs and nobody steers or records, redraw ten times a second: frames drawn at the display rate queue
      // up on the GPU ahead of the bake's batches, and on a slower GPU the bake then hardly gets a turn.
      if (this.queue.urgent() && !steering && !resized && !this.recording && now - this.drawnAt < 90) return;
      this.drawnAt = now;
      const redraw = this.instance.needsRedraw === true || this.sky.needsRedraw === true;
      this.instance.needsRedraw = false;
      this.sky.needsRedraw = false;
      const complete = this.instance.isComplete();
      if (complete && !this.wasComplete) {
        this.dirtyFlag = true; // always re-render once the full bake lands
        for (const g of Object.values(this.governors)) g.reset(); // and judge the refined world afresh, from sharp
      }
      this.wasComplete = complete;
      const changed = camMoved || resized || animating || redraw || this.dirtyFlag;

      // is something moving? time, a dragged or still gliding camera, or a stream of edits (slider, window resize)
      let moving = false, mode = 'idle';
      if (this.reducible()) {
        const edit = this.dirtyFlag || resized;
        const burst = edit && now - this.editedAt < MOTION.burstMs;
        if (edit) this.editedAt = now;
        const s = this.camera.state, g = this.camera.goal;
        const gliding = camMoved && (this.camera.pointers.size > 0 || this.camera.directed // a scripted shot moves like a glide
          || Math.abs(g.yaw - s.yaw) + Math.abs(g.pitch - s.pitch) + Math.abs(g.distance - s.distance) + v3.len(v3.sub(g.target, s.target)) > 1e-4);
        moving = animating || gliding || burst;
        const speed = this.cameraSpeed(dt);
        if (gliding && speed > (this.motion.mode === 'camera' ? MOTION.fastStay : MOTION.fastEnter)) this.fastAt = now;
        if (now - this.fastAt < MOTION.calmMs) mode = 'camera';
      }
      if (moving) this.movedAt = now;
      else if (this.motion.active) {
        // a short pause before the expensive full frame: a drag that hesitates stays fluid
        if (this.reducible() && !resized && now - this.movedAt < MOTION.holdMs) { this.dirtyFlag ||= redraw; return; }
        Object.assign(this.motion, { active: false, mode: null, level: 0, scale: 1, size: null });
        this.dirtyFlag = true;
      }
      const still = !moving && !changed && !this.dirtyFlag;
      if (still && this.accum >= Math.max(this.quality.aaFrames, this.settleFrames || 0)) return;
      if (still && this.gpuBusy()) return; // never queue up slow still frames: input must stay responsive
      this.dropFence();
      this.dirtyFlag = false;
      let plan = null, governor = null;
      if (moving) {
        governor = this.governors[mode];
        if (this.motion.mode !== mode) governor.interrupt();
        governor.prepare(this.targets.width * this.targets.height, (s) => this.movingScale(s));
        plan = LEVELS[governor.level];
        Object.assign(this.motion, { active: true, mode, level: governor.level, budget: governor.budget });
      }
      try {
        this.render(!still, dt, plan);
        if (plan) this.motionFrame = { governor, at: now };
        else {
          const gl = this.glu.gl;
          this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          gl.flush();
        }
      } catch (e) { WS.reportError('render', e); window.__ws.fatal = String(e.message || e); this.broken = true; this.emit('error', e, 'render'); }
    }

    /**
     * Draw one frame. Without `motion` it is a full-quality sample (stills, exports, capture());
     * tick() passes {scale, reduced} for moving frames.
     */
    render(changed = true, dt = 0, motion = null) {
      const gl = this.glu.gl;
      const glu = this.glu;
      this.ensureTargets();
      // asked to add a sample to a still picture that is not there (the last frame was a moving one): draw its first
      if (!motion && !changed && this.drawn !== this.targets) this.render(true, dt);
      const full = this.targets;
      const t = motion ? this.ensureMotionTargets(motion.scale) : full;
      const key = motion ? `m${t.width}x${t.height}` : t;
      if (key !== this.drawn) changed = true; // nothing to accumulate onto
      this.drawn = key;
      if (motion) Object.assign(this.motion, { scale: t.width / full.width, size: [t.width, t.height] });
      if (changed) { this.accum = 0; this.settled = false; }
      const jitter = this.accum > 0 ? [halton(this.accum, 2) - 0.5, halton(this.accum, 3) - 0.5] : [0, 0];
      const frame = this.buildFrame(jitter, dt, t, motion);
      glu.resetState();
      frame.bindTarget();
      gl.clearColor(0, 0, 0, 1);
      gl.clearDepth(1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      this.sky.render(frame);
      glu.resetState();
      frame.bindTarget();
      if (!this.settings.skyOnly) this.instance.render(frame);   // skyOnly: development, the sky and the post stage without the world
      glu.resetState();
      this.accum++;
      let source = t.hdr;
      if (!motion) { // progressive supersampling while nothing moves
        source = t.accum;
        glu.framebuffer([t.accum]);
        if (this.accum > 1) glu.blend('alpha');
        this.copyProgram.use().set({ uTex: t.hdr, uAlpha: 1 / this.accum });
        glu.drawFullscreen();
        glu.resetState();
      }
      this.post.render(source, frame, {
        exposure: this.settings.exposure * (this.settings.fade ?? 1) * (this.spec.display.exposure ?? 1) * (this.instance.exposureScale?.(frame) ?? 1),
        bloom: this.settings.bloom * (this.spec.display.bloom ?? 1),
        tonemap: this.settings.tonemap,
        animating: this.animating(),
        accumulated: this.accum,
        output: t === full ? null : t.ldr,
      });
      glu.resetState();
      if (t !== full) this.upscale(t, frame);
      this.drawHud(frame);
      this.drawCredits(frame);
      if (!motion && !this.settled && this.instance.isComplete() && !this.pending && !this.creating && this.sky.isComplete?.() !== false && this.accum >= (this.settleFrames || 8)) {
        this.settled = true;
        this.emit('settled', this.spec);
      }
    }

    /**
     * Draw one finished frame for an offline render (the film renderer, src/cinema/render.js): `samples` samples of the still pipeline,
     * each jittered over the pixel and every one of them with uAccum >= 1, so that none takes the cheaper paths of a moving frame,
     * accumulated at full size; then the post-processing once, the HUD and the end credits. `index` numbers the frame, so the jitter and
     * the dither of one frame are not those of the next. `pose(k)` may place the scene afresh before each sample (a shutter interval:
     * motion blur). Returns the number of samples drawn.
     */
    renderOffline({ samples = 8, index = 0, dt = 1 / 30, pose = null } = {}) {
      const glu = this.glu, gl = glu.gl;
      this.ensureTargets();
      const full = this.targets;
      let frame = null;
      const count = Math.max(1, Math.round(samples));
      for (let k = 0; k < count; k++) {
        if (pose) pose(k);
        const n = ((index * count + k) % 4093) + 1;
        this.accum = n;
        const jitter = [halton(n, 2) - 0.5, halton(n, 3) - 0.5];
        frame = this.buildFrame(jitter, dt, full, null);
        glu.resetState();
        frame.bindTarget();
        gl.clearColor(0, 0, 0, 1);
        gl.clearDepth(1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        this.sky.render(frame);
        glu.resetState();
        frame.bindTarget();
        if (!this.settings.skyOnly) this.instance.render(frame);   // skyOnly: development, the sky and the post stage without the world
        glu.resetState();
        glu.framebuffer([full.accum]);
        if (k > 0) glu.blend('alpha');
        this.copyProgram.use().set({ uTex: full.hdr, uAlpha: 1 / (k + 1) });
        glu.drawFullscreen();
        glu.resetState();
      }
      this.post.render(full.accum, frame, {
        exposure: this.settings.exposure * (this.settings.fade ?? 1) * (this.spec.display.exposure ?? 1) * (this.instance.exposureScale?.(frame) ?? 1),
        bloom: this.settings.bloom * (this.spec.display.bloom ?? 1),
        tonemap: this.settings.tonemap,
        animating: false,
        accumulated: count,
        output: null,
      });
      glu.resetState();
      this.drawHud(frame);
      this.drawCredits();
      this.drawn = full;
      this.settled = false;
      this.accum = 0;  // what the live view finds afterwards is a picture to draw afresh
      return count;
    }

    /** the end credits go over everything else, when the director has them on (they are part of the canvas too) */
    drawCredits() {
      const c = this.credits;
      if (!c || !c.active) return;
      try { c.render(); } catch (e) { c.hide(); WS.reportError('credits', e); } // a broken card must not take the picture with it
      this.glu.resetState();
    }

    /** the HUD goes over the finished picture on the canvas (so recordings and screenshots carry it); it fades with the film */
    drawHud(frame) {
      const hud = this.hud, mode = this.settings.hud;
      if (!hud || !mode || mode === 'off') return;
      try {
        hud.mode = mode;
        hud.style = this.settings.hudStyle || 'survey';
        hud.render(frame, { alpha: Math.sqrt(Math.max(0, Math.min(1, this.settings.fade ?? 1))) });
      } catch (e) { this.settings.hud = 'off'; WS.reportError('hud', e); } // a broken HUD must not take the picture with it
      this.glu.resetState();
    }

    /** rescale a finished reduced frame to the canvas (adaptive sharpening) and add the film grain at full size */
    upscale(t, frame) {
      const gl = this.glu.gl, w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      this.glu.bindScreen(w, h);
      this.upscaleProgram.use().set({
        uTex: t.ldr, uScale: [t.width / w, t.height / h], uSharpness: MOTION.sharpness,
        uGrain: Math.max(0, this.settings.grain ?? 0), uSeed: (Math.floor((frame.time || 0) * 24) >>> 0) % 65521,
      });
      this.glu.drawFullscreen();
    }

    /** PNG data URL of the current view (rendered synchronously, so preserveDrawingBuffer is not needed) */
    capture() {
      if (!this.instance) return null;
      this.render(false, 0);
      return this.canvas.toDataURL('image/png');
    }
  }

  // Fallback renderer used when a family file did not register (keeps the app usable while developing).
  WS.registerFamily('placeholder', {
    create(ctx, spec) {
      const prog = WS.core.Passes.screen(ctx.glu, `
        #include "frame"
        #include "intersect"
        #include "noise"
        uniform vec3 uColor; uniform uint uSeed; out vec4 o;
        void main() {
          vec3 ro = uCamPos, rd = cameraRay(gl_FragCoord.xy);
          vec2 t = raySphere(ro, rd, 1.0);
          if (t.x > t.y || t.x < 0.0) discard;
          vec3 n = normalize(ro + rd * t.x), p = uWorldToObj * n;
          float f = fbm(p * 2.5, 6, 0.55, uSeed);
          vec3 c = uColor * (0.55 + 0.9 * smoothstep(-0.3, 0.4, f));
          o = vec4(c * uSunColor * max(dot(n, uSunDir), 0.0) + c * 0.003, 0.0);
        }`, { name: 'placeholder' });
      const color = C.hex(WS.gen.type(spec.typeId)?.swatch || '#888888');
      return {
        progress: 1,
        isReady: () => prog.ready(),
        isComplete: () => prog.ready(),
        render(frame) {
          ctx.glu.blend('transmit');
          prog.use().set(frame.uniforms).set({ uColor: color, uSeed: spec.noiseSeed });
          ctx.glu.drawFullscreen();
        },
        dispose() {},
      };
    },
  });

  WS.render.Engine = Engine;
  WS.render.QUALITY = QUALITY;
})();
