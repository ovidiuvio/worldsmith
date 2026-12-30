// Cinematic director: plays an observation pattern (src/cinema/shots.js) on the live camera, and films it.
//
//   WS.app.cinema.patterns()                  // [{id, name, mood, blurb, seconds, shots}] the patterns this world is offered, with their length here
//                                             // (a giant with moons, or a moon under a giant, is also offered the patterns of src/cinema/system-shots.js)
//   const run = WS.app.cinema.play('grand', { pace: 1, loop: false })    // live preview; run.finished resolves when it ends
//   WS.app.cinema.stop()                      // back to the view you had (the camera stays where it is if you grab it)
//   const film = await WS.app.cinema.film('flyby', { longEdge: 3840, fps: 60, format: 'h265' })
//                                             // records the pattern from the first frame, with the selected music, fading in
//                                             // from black and out to it; resolves like WS.app.recordVideo().stop()
//   WS.app.cinema.seek('descent', 30)         // put the camera where a pattern is at 30 s (stills, tests)
//                                             // A system pattern also owns the world's clock for its length (film.time0, then ts * the viewer's speed):
//                                             // the director sets it, and puts it back with the view (see lockWorld).
//
// A film ends on its end credits (src/render/credits.js): the HUD fades, the picture dims, a card says WORLDSMITH, the creator and any
// extra lines that were set (director.credits), and the music plays on under it. See CREDITS below and Director.tail().
//
// The director moves the camera by calling camera.place() once per frame, before the engine draws (main.js calls update()),
// so the picture and the music (WS.audio.setEnergy) follow the same clock. Time is wall-clock time: a recording is real
// time too, so the film and its music stay in step even when frames are dropped.
(function () {
  'use strict';
  const WS = window.WS;
  const C = WS.cinema;
  const { clamp, smooth, wrap180 } = C.math;

  const LIVE = { dip: 0.35, fadeIn: 1.0, tail: 1.6, fadeOut: 1.3 }; // seconds around a preview: dip to black, cut, fade up ... fade down
  const FILM = { fadeIn: 1.6, tail: 3.6, fadeOut: 2.8 };             // and around a recorded film (the picture starts and ends black)
  // The end credits (src/render/credits.js) replace the plain fade-out tail: the HUD goes, the picture dims to `level` behind the card
  // (the card's own clock begins `start` seconds after the pattern ends), the card and the picture leave together, a beat of black
  // follows, and the music fades under the last `musicOut` seconds.
  const CREDITS = { start: 0.8, dim: 1.4, level: 0.55, hudOut: 1.1, black: 0.5, musicOut: 2.8 };
  /** the seconds a run lasts after its pattern: the fade-out tail, or the end credits (a plan from Credits.plan) with their beat of black */
  const tailOf = (timing, cp) => (cp ? CREDITS.start + cp.seconds + CREDITS.black : timing.tail);
  const frames = (n) => new Promise((resolve) => { const step = () => (n-- > 0 ? requestAnimationFrame(step) : resolve()); step(); });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  /** the error of a film stopped before its recording ran: nothing is saved (`reason` as given to stop()) */
  const cancelled = (reason) => {
    const e = new Error(reason === 'world' ? 'The world on screen changed before the recording started. Nothing was saved.' : 'Stopped before the recording started. Nothing was saved.');
    e.name = 'AbortError';
    return e;
  };

  class Director {
    constructor(app) {
      this.app = app;
      this.engine = app.engine;
      this.camera = app.engine.camera;
      this.run = null;
      this.job = null;             // a film being got ready ({reason: why it was stopped}), until its recording runs
      this.fader = null;           // {from, to, t0, seconds}: a fade that outlives a run (back to the view you had)
      this.pattern = 'grand';      // the viewer's choice, remembered by the interface
      this.pace = 1;
      this.loop = false;
      this.plan = null;            // the viewer's plan for a system expedition: {moon id: 'brief' | 'pass' | 'flyby' | 'off'} (see WS.cinema.system.FLIGHTS), remembered by the interface
      this.hud = 'full';           // the in-picture HUD for plays and films: 'off' | 'title' | 'full' (the interface sets it)
      this.hudStyle = 'survey';    // and its look (WS.render.Hud.STYLES)
      this.credits = { enabled: true, creator: '', info: [] }; // the end card of plays and films (the interface sets it): WORLDSMITH, then the creator and any extra lines when they are set
      this.info = { mode: 'idle', pattern: null, name: '', shot: '', t: 0, duration: 0, fade: 1 };
      this.listeners = {};
      // taking hold of the picture ends the film
      const canvas = this.engine.canvas;
      const grab = () => { if (this.run && !this.run.offline) this.stop('user'); };
      canvas.addEventListener('pointerdown', grab, { capture: true, passive: true });
      canvas.addEventListener('wheel', grab, { capture: true, passive: true });
      this.engine.on('shown', () => this.worldChanged());
    }

    on(event, fn) { (this.listeners[event] ||= []).push(fn); return () => { this.listeners[event] = this.listeners[event].filter((f) => f !== fn); }; }
    emit(event, ...args) { for (const f of this.listeners[event] || []) { try { f(...args); } catch (e) { WS.reportError(`cinema ${event}`, e); } } }

    get active() { return !!this.run; }
    /** a film is being got ready and nothing records yet (stop() cancels it, even before there is a run) */
    get preparing() { return !!this.job; }
    get mode() { return this.run ? this.run.mode : 'idle'; }

    /**
     * What the world on screen allows (framing distances, the star as the viewer has it); cached per world and lighting.
     * While a run or a seek has moved the star, "the viewer's lighting" is what it was before, never the director's own.
     */
    context() {
      const engine = this.engine, spec = engine.spec, inst = engine.instance;
      const base = this.run?.saved || this.seeked || engine.settings, star = spec?.star || {};
      const sun = { az: base.sunAzimuth ?? star.azimuth ?? 0, el: base.sunElevation ?? star.elevation ?? 20 };
      const heart = engine.sky?.layout?.hero || null; // where the nebula's heart hangs, for the film that looks at it
      const size = engine.sizeOverride || engine.canvas;       // the picture: a film's own size, or the window
      const aspect = size && size.height ? size.width / size.height : 16 / 9;
      const key = `${sun.az}|${sun.el}|${heart}|${aspect.toFixed(2)}`;
      if (this.cached && this.cached.inst === inst && this.cached.spec === spec && this.cached.key === key) return this.cached.ctx;
      let config = null;
      try { config = inst?.cameraDefaults?.() || null; } catch (e) { WS.reportError('cinema: camera defaults', e); }
      config = { ...(spec?.camera || {}), ...engine.camera.config, ...(config || {}) }; // the renderer's own defaults, not what the panels moved
      const ctx = C.context({ config, spec, sun, heart, aspect });
      this.cached = { inst, spec, key, ctx };
      return ctx;
    }

    /**
     * One pattern's length (without the fade-out tail of a film) and shots in this world at a pace. `available` is false for a pattern this
     * world is not offered (the patterns of src/cinema/system-shots.js need a giant with moons, or a moon with a giant in its sky).
     */
    describe(id, pace = this.pace) {
      const p = C.PATTERNS.find((x) => x.id === id);
      if (!p) return null;
      const out = { id: p.id, name: p.name, mood: p.mood, blurb: p.blurb, seconds: 0, shots: [], available: true };
      if (!this.engine.spec) return out;
      const ctx = this.context();
      if (!C.offers(p.id, ctx)) return { ...out, available: false };
      const film = C.compile(p.id, ctx, { pace, outline: true, plan: this.plan });
      return { ...out, seconds: film.duration, shots: film.shots.map((s) => s.name) };
    }
    /** the patterns this world is offered, with their length in this world at the given pace */
    patterns(pace = this.pace) { return C.PATTERNS.map((p) => this.describe(p.id, pace)).filter((p) => p.available); }
    /** the moons the system expedition can show in the world on screen, with the way each is shown now: [{id, name, flight}] (none for a world without them) */
    planMoons() { return this.engine.spec && C.system && C.system.planMoons ? C.system.planMoons({ ...this.context(), plan: this.plan }) : []; }
    /** whether a pattern is offered to the world on screen */
    offers(id) { return !this.engine.spec || C.offers(id, this.context()); }

    /** snapshot of what a run changes, to put back afterwards */
    snapshot() {
      const cam = this.camera, s = cam.state, st = this.engine.settings;
      return {
        view: { yaw: s.yaw, pitch: s.pitch, distance: s.distance, target: [...s.target], fov: cam.fov, roll: cam.roll, look: cam.look ? [...cam.look] : null },
        timeScale: st.timeScale, sunAzimuth: st.sunAzimuth, sunElevation: st.sunElevation, hud: st.hud, hudStyle: st.hudStyle, dynamicResolution: st.dynamicResolution,
        time: this.engine.time,
      };
    }

    /**
     * The world's clock a film starts from: the time as it stands and the viewer's time speed (what a system pattern reads to know where the
     * bodies are; 0 while the animation is paused, since then nothing moves). `base` is a snapshot.
     */
    clockOf(base, opts = {}) {
      const e = this.engine;
      return { time: opts.time ?? base.time ?? e.time, rate: opts.rate ?? (e.settings.animate !== false && !e.frozen ? base.timeScale : 0) };
    }

    /**
     * A film that moves between bodies owns the world's clock for its length (time0 + rate * ts * t), because the camera reads where the
     * bodies are at each instant. The engine adds its own step (dt * time speed) when it ticks, so the clock is set to land on the value
     * the film wants after that step. A film of the other patterns leaves the clock alone.
     */
    lockWorld(run, x, now) {
      const f = run.film;
      if (!f || f.time0 === null || f.time0 === undefined) return;
      const e = this.engine, st = e.settings;
      const dt = now === undefined || !e.animating() ? 0 : e.last ? Math.min(0.1, Math.max(0, (now - e.last) / 1000)) : 1 / 60;
      e.time = f.worldTime(x) - dt * st.timeScale;
    }

    /** put a pose on the camera and the scene */
    apply(ctx, pose, base, x, peek) {
      const st = this.engine.settings, cam = C.toCamera(ctx, pose);
      // the picture's up goes along with the view when it passes near vertical (see rollKeeper); no film time (a still) is the level horizon.  The keeper is given
      // the view the camera has, as toCamera clamps it (the pitch to 88 degrees, the distance), not the pose: near vertical the horizon depends on the difference
      if (!this.keeper) this.keeper = C.rollKeeper();
      const view = { yaw: cam.yaw, pitch: cam.pitch, dist: cam.distance, target: cam.target, aim: cam.look, roll: pose.roll };
      cam.roll = peek ? this.keeper.peek(view) : this.keeper.step(view, x);
      this.camera.place(cam);
      if (pose.sun) { st.sunAzimuth = wrap180(pose.sun.az); st.sunElevation = clamp(pose.sun.el, -85, 85); }
      st.timeScale = (base?.timeScale ?? 1) * pose.ts;
    }

    /**
     * Put the camera where a pattern is at time t seconds, without playing it (stills, tests); returns the pose.
     * The first seek notes the view, the star and the time speed; release() puts them back.
     */
    seek(id, t, { pace = 1, variation = 0 } = {}) {
      if (this.run) throw new Error('A cinematic is running.');
      if (!this.seeked) this.seeked = this.snapshot();
      const ctx = this.context();
      const film = C.compile(id, ctx, { pace, variation, plan: this.plan, time: this.seeked.time, rate: this.seeked.timeScale });
      const pose = film.at(t);
      if (this.keeper) this.keeper.reset();
      this.apply(ctx, pose, this.seeked);
      if (film.time0 !== null) { this.engine.time = film.worldTime(t); this.seeked.clock = true; } // the bodies where the film has them at t
      this.camera.directed = false;
      this.engine.invalidate();
      return pose;
    }
    /** undo seek(): the view, the star and the time speed as they were */
    release() {
      const s = this.seeked;
      if (!s) return;
      this.seeked = null;
      const st = this.engine.settings;
      st.timeScale = s.timeScale; st.sunAzimuth = s.sunAzimuth; st.sunElevation = s.sunElevation; st.fade = 1;
      if (s.clock) this.engine.time = s.time;
      this.camera.place({ ...s.view });
      this.engine.invalidate();
    }

    /**
     * The end credits a run would have, as a plan (Credits.plan) or null for none. `src` is {enabled, creator, info}, false for none,
     * true or undefined for the viewer's own (this.credits). A loop never ends, so it has none.
     */
    creditsPlan(src, loop = false) {
      const Cr = WS.render?.Credits;
      if (loop || !Cr || !this.engine.credits) return null;
      if (src === undefined || src === true) src = this.credits;
      if (!src || src.enabled === false) return null;
      return Cr.plan(src);
    }
    /** the seconds a film (or a preview) lasts after its pattern ends: the closing fade, or the end credits as well */
    tail(mode = 'film', credits) {
      return tailOf(mode === 'film' ? FILM : LIVE, this.creditsPlan(credits, false));
    }

    /**
     * Play a pattern on the live camera. opts: {pace (0.4..2.5), loop, mode: 'live' | 'film', hud, hudStyle, fullQuality, credits}.
     * credits: {enabled, creator, info: [lines]} for this run, false for none, or left out for the viewer's (this.credits).
     * variation: the take (a number; the same world and pattern give the same film for the same take, another take other directions).
     * from: 'camera' starts the pattern from the camera as it is, held still for `lead` seconds first (or a pose from WS.cinema.poseFromCamera).
     * fullQuality (default true) keeps every frame at the full size and quality of the view. While the camera moves the engine
     * normally draws fewer ray steps and, when the GPU falls behind 60 fps, fewer pixels (down to half the width, then
     * sharpened back up); a cinematic move is moving all the time, so the whole film came out soft. With this on the engine's
     * adaptive resolution is off for the run, and a machine that cannot keep up shows fewer frames per second instead of a
     * blurrier picture. Pass false to give the engine its freedom back.
     * Returns the run: {finished: Promise<reason>, stop()}. Starting another run ends the previous one.
     */
    play(id = this.pattern, opts = {}) {
      if (!this.engine.instance) throw new Error('There is no world on screen yet.');
      if (this.run) this.stop('replaced', { restore: false });
      this.release();
      WS.ui?.instance?.survey?.close?.(); // the survey map follows the camera and flies it: they must not fight
      const mode = opts.mode || 'live';
      const pace = clamp(opts.pace ?? this.pace, 0.4, 2.5);
      const ctx = this.context();
      const saved = this.snapshot();
      const clock = this.clockOf(saved, opts);   // time: where the world's clock is, rate: the viewer's time speed (a system pattern may start the clock elsewhere: film.time0)
      const from = opts.from === 'camera' || opts.from === true ? C.poseFromCamera(ctx, this.camera, this.engine.settings) : opts.from || null;
      const plan = opts.plan ?? this.plan;
      const film = C.compile(id, ctx, { pace, variation: opts.variation || 0, plan, time: clock.time, rate: clock.rate, ...(from ? { from, lead: opts.lead } : {}) });
      const timing = mode === 'film' ? FILM : LIVE;
      const loop = !!(opts.loop ?? this.loop) && mode !== 'film';
      const credits = this.creditsPlan(opts.credits, loop);
      const run = {
        id, mode, pace, loop, ctx, film, clock, plan, iteration: opts.variation || 0, credits, tail: tailOf(timing, credits), creditsOn: false, hud: opts.hud ?? this.hud, hudStyle: opts.hudStyle ?? this.hudStyle, hudStarted: false, hudEnded: false,
        saved, timing, pre: mode === 'film' ? 0 : LIVE.dip,
        t0: null, last: null, hold: false, over: false, lastTick: 0, lastEnergy: 0, audioFaded: false,
      };
      run.finished = new Promise((resolve) => { run.resolve = resolve; });
      run.complete = new Promise((resolve) => { run.markComplete = resolve; }); // the timeline reached its end (a film then waits to be saved)
      this.run = run;
      if (this.keeper) this.keeper.reset(); // a new run: the picture's up starts from the level horizon
      this.fader = null;
      this.camera.directed = true;
      if (credits) this.engine.credits.show(credits.content, { accent: this.engine.hud?.accent }); // in the colour of the world, as the HUD is
      if (opts.fullQuality !== false) this.engine.settings.dynamicResolution = false; // after the snapshot: stop() puts it back
      this.info = { mode, pattern: id, name: film.name, shot: film.shots[0]?.name || '', t: 0, duration: film.duration, fade: 1 };
      this.emit('start', this.info);
      // a film that goes by moons has them all real and finished before the clock starts (see prepare)
      run.prepared = Promise.resolve();
      if (this.filmWorlds(run).length) {
        run.prep = true;
        run.prepared = this.prepare(run).catch((e) => WS.reportError('cinema: worlds', e)).finally(() => { run.prep = false; });
      }
      return { finished: run.finished, stop: () => this.stop('stopped'), run };
    }

    /** the moon worlds a film comes to (indices into the visible moon list, in the order it comes to them): those the camera is at, and the film's cast */
    filmWorlds(run) {
      const sys = run.ctx.system, out = [];
      if (!sys || sys.view !== 'giant' || !sys.byId) return out;
      const add = (id) => { const b = id && sys.byId.get(id), m = /^moon(\d+)$/.exec(id || ''); if (b && b.role === 'moon' && b.kind === 'world' && m && !out.includes(+m[1])) out.push(+m[1]); };
      try { for (const r of (C.hudRuns ? C.hudRuns(run.ctx, run.film) : [])) add(r.id); } catch (e) { WS.reportError('cinema: worlds', e); }
      for (const id of Object.values(run.film.cast || {})) add(id);
      return out;
    }
    /**
     * Every moon world the film goes by is real, at the tier on screen, and finished when the film begins: the giant view draws two worlds at a time,
     * and a moon that is a plain ball when the camera comes to it, or a preview that refines as it passes, would spoil the film.  The worlds that fit in
     * the memory budget (WS.render.worldsAffordable) are baked together; the clock does not start until they are done.
     */
    async prepare(run) {
      const engine = this.engine, inst = engine.instance, want = this.filmWorlds(run);
      if (!inst || !inst.pinWorlds || !want.length) return;
      const pinned = inst.pinWorlds(want);
      run.pinned = pinned > 0;
      if (pinned < 1) return;
      WS.ui?.instance?.toast?.({ title: 'Baking the moons', message: `${Math.min(pinned, want.length)} worlds at ${engine.quality.label || engine.quality.id}, so that the film begins with every one finished.`, timeout: 3600, key: 'cinema-prep' });
      const start = performance.now();
      while (this.run === run && !(inst.isComplete() && !engine.pending && !engine.creating) && performance.now() - start < 600000) await sleep(30);       // (a timer, not a frame: an offline render ticks the engine itself)
    }

    /** end the run. reason 'user' (the viewer took the camera) leaves the camera where it is; others return to the view they had */
    stop(reason = 'stopped', { restore = reason !== 'user' && reason !== 'replaced' } = {}) {
      const run = this.run, job = this.job;
      if (job) job.reason ||= reason;
      if (!run) return !!job;
      this.run = null;
      run.reason = reason;
      const cam = this.camera, st = this.engine.settings;
      cam.directed = false;
      st.timeScale = run.saved.timeScale;
      st.sunAzimuth = run.saved.sunAzimuth;
      st.sunElevation = run.saved.sunElevation;
      st.hud = run.saved.hud ?? 'off';
      st.hudStyle = run.saved.hudStyle ?? 'survey';
      st.dynamicResolution = run.saved.dynamicResolution ?? true;
      if (this.engine.hud) this.engine.hud.caption = null;
      if (this.engine.credits) this.engine.credits.hide();
      if (run.pinned) { try { this.engine.instance?.pinWorlds?.([]); } catch (e) { WS.reportError('cinema: worlds', e); } }     // the usual two worlds again
      if (restore) {
        if (run.film.time0 !== null && run.film.time0 !== undefined) this.engine.time = run.saved.time; // the world's clock goes back with the view
        cam.place({ ...run.saved.view });
        // the picture was fading out or is still black: come back up from black, quickly
        if (st.fade < 0.98) this.fader = { from: st.fade, to: 1, t0: null, seconds: 0.7 };
      } else {
        cam.place({ look: null, roll: 0, fov: run.saved.view.fov }); // take over from where the shot is, level and in the normal field of view
        st.fade = 1;
      }
      WS.audio?.setEnergy?.(0.5);
      this.info = { ...this.info, mode: 'idle', fade: 1 };
      this.engine.invalidate();
      this.app.emit('settings', st); // the sliders catch up with the time speed and the star
      this.emit('end', reason, run);
      run.resolve(reason);
      return true;
    }

    /** the world was replaced (another type or seed): live runs go on with the new world, a recorded film cannot */
    worldChanged() {
      const run = this.run;
      if (!run) return;
      if (run.mode === 'film') { this.stop('world'); return; }
      run.ctx = this.context();
      run.film = C.compile(run.id, run.ctx, { pace: run.pace, variation: run.iteration, plan: run.plan, time: run.clock.time, rate: run.clock.rate });
    }

    /** once per frame, before the engine draws */
    update(now) {
      const st = this.engine.settings;
      if (this.fader) { // fade back up after a run
        const f = this.fader;
        if (f.t0 === null) f.t0 = now;
        const x = clamp((now - f.t0) / 1000 / f.seconds, 0, 1);
        st.fade = f.from + (f.to - f.from) * smooth(x);
        if (x >= 1) { st.fade = f.to; this.fader = null; }
        this.engine.invalidate();
      }
      const run = this.run;
      if (!run) return;
      if (run.offline && !this.stepping) return; // an offline render steps its run itself, on a clock of its own (see step)
      if (run.prep) { run.t0 = null; return; }    // the moons are being baked: the film has not begun
      const engine = this.engine;
      if (run.t0 === null) { run.t0 = now; run.last = now; }
      if ((engine.suspended && !run.offline) || run.hold) { run.t0 += now - run.last; run.last = now; if (run.hold) this.pose(run, 0); return; } // an export, or the recording is starting
      if (run.mode !== 'film' && now - run.last > 700) run.t0 += now - run.last - 16; // a hidden tab: wait, do not skip ahead
      run.last = now;
      const e = (now - run.t0) / 1000;
      const tm = run.timing;
      // 1. a preview first dips the picture to black (the camera still where the viewer left it)
      if (e < run.pre) { st.fade = (1 - smooth(e / run.pre)) ** 2; engine.invalidate(); return; }
      const t = e - run.pre;
      const D = run.film.duration;
      // 2. the film
      if (run.loop && t >= D) { // chain the next take from where this one ended: one more variation, no cut
        run.iteration++;
        const last = run.film.at(D);
        if (run.film.time0 !== null) run.clock = { time: run.film.worldTime(D), rate: run.clock.rate }; // the next take goes on from the world's time, with no jump
        run.film = C.compile(run.id, run.ctx, { pace: run.pace, variation: run.iteration, from: last, lead: 1.6, plan: run.plan, time: run.clock.time, rate: run.clock.rate, resume: true });
        run.t0 += D * 1000;
        if (this.keeper) this.keeper.shift(D);
        run.audioFaded = false;
        return this.update(now);
      }
      const x = Math.min(t, D);
      const pose = run.film.at(x);
      this.apply(run.ctx, pose, run.saved, x);
      this.lockWorld(run, x, now);
      this.hudStep(run, x, t - D);
      // fades: in at the start, out over the tail (a loop never ends, so it never fades out)
      const tail = run.loop ? 0 : t - D;
      const fadeIn = smooth(t / tm.fadeIn);
      const cp = run.credits;
      let fadeOut = 1;
      if (!run.loop && tail > 0) {
        if (cp) { // the picture dims behind the card and goes dark as it leaves
          const outAt = CREDITS.start + cp.seconds - cp.out;
          fadeOut = tail < outAt ? 1 - (1 - CREDITS.level) * smooth(tail / CREDITS.dim) : CREDITS.level * (1 - smooth((tail - outAt) / cp.out));
        } else fadeOut = 1 - smooth((tail - (tm.tail - tm.fadeOut)) / tm.fadeOut);
      }
      st.fade = (fadeIn * fadeOut) ** 2;
      if (cp && this.engine.credits) { // the card runs on the film's clock
        const ct = tail - CREDITS.start, on = ct >= 0 && ct <= cp.seconds;
        if (on) { run.creditsOn = true; this.engine.credits.seek(ct); } else if (run.creditsOn) { run.creditsOn = false; this.engine.credits.seek(null); }
      }
      // the music follows the picture: its energy tracks the shot, and it fades with the picture at the end of a film
      if (!run.offline && WS.audio?.state?.playing && now - run.lastEnergy > 100) { run.lastEnergy = now; WS.audio.setEnergy(pose.energy, { smooth: 0.9 }); }
      const musicOut = cp ? CREDITS.musicOut : tm.fadeOut; // under the card the music ends with it
      if (!run.loop && !run.audioFaded && tail >= run.tail - musicOut) { run.audioFaded = true; if (run.mode === 'film' && !run.offline) WS.audio?.fadeOut?.(musicOut)?.catch?.(() => {}); }
      if (now - run.lastTick > 100) {
        run.lastTick = now;
        this.info = { mode: run.mode, pattern: run.id, name: run.film.name, shot: run.film.shotAt(x).name, t: Math.min(t, D), duration: D, fade: st.fade, iteration: run.iteration };
        this.emit('tick', this.info);
      }
      // 3. the end. A preview returns to the view the viewer had; a film waits, black, until the recording has been stopped.
      if (!run.loop && t >= D + run.tail && !run.over) {
        run.over = true;
        run.markComplete('end');
        if (run.mode !== 'film') this.stop('end');
      }
    }

    /**
     * Advance an offline run (run.offline) to the instant `now` (milliseconds on the renderer's own clock) and set everything a frame
     * needs: the camera, the star, the fade, the HUD and the end card. The first call starts the run's clock.
     */
    step(now) {
      this.stepping = true;
      try { this.update(now); } finally { this.stepping = false; }
    }
    /** put the camera and the scene where the run's pattern is at film time `t` seconds (clamped to the film), without touching its fades: a shutter's samples */
    poseAtTime(run, t) {
      const x = Math.min(Math.max(t, 0), run.film.duration);
      const pose = run.film.at(x);
      this.apply(run.ctx, pose, run.saved, x, true);
      return pose;
    }

    /**
     * the in-picture HUD follows the film: it starts with the clock and ends with the closing fade. It does not name the shots
     * ("arrival", "flyby" and "departure" say what the camera does, which a craft's computer would not know): the HUD names the
     * phase of the flight itself, from the telemetry (approach, medium orbit, descent, surface survey ...).
     */
    hudStep(run, x, tail) {
      const hud = this.engine.hud, st = this.engine.settings;
      if (!hud || !run.hud || run.hud === 'off') return;
      if (!run.hudStarted) { run.hudStarted = true; st.hud = run.hud; st.hudStyle = run.hudStyle; hud.mode = run.hud; try { hud.begin(); } catch (e) { WS.reportError('hud', e); } }
      const tm = run.timing, endAt = run.credits ? 0 : tm.tail - tm.fadeOut, endFor = run.credits ? CREDITS.hudOut : tm.fadeOut; // with credits it goes as the pattern ends
      if (!run.loop && !run.hudEnded && tail >= endAt) { run.hudEnded = true; try { hud.end(endFor); } catch (e) { WS.reportError('hud', e); } }
      // a film that goes by a moon of its giant has the HUD move to that moon while the camera is there (the film says which, since when, and whether the
      // body has had its readout before: it has it once), in the title card as in the full readout
      try {
        const at = run.film.subjectAt && run.hud !== 'off' && !run.hudEnded ? run.film.subjectAt(Math.min(x, run.film.duration)) : null;
        hud.setSubject(at && at.id && C.hudSubject ? C.hudSubject(run.ctx, at.id, at.t0) : null, at && !at.id ? at.t0 : null, !!(at && at.again));
      } catch (e) { WS.reportError('hud', e); }
    }

    /** hold the camera on a pose (the first of a film, while the recording starts) */
    pose(run, t) {
      this.apply(run.ctx, run.film.at(t), run.saved, t);
      this.lockWorld(run, t);
      this.engine.settings.fade = 0;
      this.engine.invalidate();
    }

    /** wait until the world has finished refining, so a film never shows it still loading */
    async whenComplete(timeout = 90000, job = null) {
      const engine = this.engine, start = performance.now();
      for (;;) {
        if (job?.reason) throw cancelled(job.reason);
        if (engine.instance && !engine.pending && !engine.creating && engine.instance.isComplete()) return;
        if (performance.now() - start > timeout) throw new Error('The world is still generating. Try again in a moment.');
        await frames(2);
      }
    }

    /**
     * Record a pattern as a film: waits for the finished world, parks the camera on the first pose in black, starts the
     * recording (and the music from its beginning), plays the pattern, fades out and saves nothing itself: it resolves with
     * what WS.app.recordVideo().stop() resolves with, plus {pattern, interrupted}. Stopped before the recording runs, it
     * rejects with an AbortError and saves nothing.
     * opts: {pace, fps, longEdge, width, height, format, bitrate, filename, music, hud, fullQuality (default true, see play), credits (see play), quality, hudStyle}. quality: a tier id
     * ('high', 'ultra', 'max') above the current one to draw the film at (the world is rebuilt for it, then put back).
     */
    async film(id = this.pattern, opts = {}) {
      const engine = this.engine;
      if (!engine.instance) throw new Error('There is no world on screen yet.');
      this.stop('replaced', { restore: true });
      // A film can be drawn at a higher quality tier than the one you work at: the world is rebuilt at that tier for the
      // recording (the bake takes a while; the interface shows it) and the viewer's tier comes back afterwards.
      const keep = engine.quality.id, want = opts.quality;
      const order = Object.keys(WS.render.QUALITY || {});
      const raise = want && order.indexOf(want) > order.indexOf(keep) ? want : null;
      const job = this.job = { reason: null };
      try {
        if (raise) { this.emit('quality', raise); await this.app.setQuality(raise); }
        return await this.filmNow(id, opts, !!raise, job);
      } finally {
        if (this.job === job) this.job = null;
        if (raise) { this.emit('quality', null); this.app.setQuality(keep); }
      }
    }

    async filmNow(id, opts, rebuilt, job) {
      await this.whenComplete(rebuilt ? 600000 : 90000, job);
      if (job.reason) throw cancelled(job.reason);
      const handle = this.play(id, { pace: opts.pace, mode: 'film', hud: opts.hud, hudStyle: opts.hudStyle, fullQuality: opts.fullQuality, credits: opts.credits });
      const run = handle.run;
      const check = () => { if (this.run !== run) throw cancelled(run.reason); }; // after every wait: the run may have been stopped
      run.hold = true;           // the clock does not start until the recording runs
      await run.prepared;        // the moons the film goes by are baked and finished
      check();
      this.pose(run, 0);
      await frames(6);           // let the first frame be drawn at its size
      check();
      let recording;
      try {
        recording = await this.app.recordVideo({
          fps: opts.fps, longEdge: opts.longEdge, width: opts.width, height: opts.height, format: opts.format, bitrate: opts.bitrate,
          filename: opts.filename || `worldsmith_${this.app.type}_${this.app.seed}_${id}`, music: opts.music,
          onError: () => { if (this.run === run) this.stop('error'); }, // the encoder gave up: no use playing on
        });
      } catch (e) {
        if (this.run === run) this.stop('error', { restore: true });
        throw e;
      }
      if (this.run !== run) { await recording.discard(); throw cancelled(run.reason); } // stopped while the recording started
      if (this.job === job) this.job = null;
      run.hold = false; run.t0 = null; // the clock starts now
      // A page that is not on screen is not drawn (its frames come about once a second): a film made so would be a slideshow.
      // Stop it the moment the page is hidden, and keep what was recorded until then.
      const hidden = () => { if (document.visibilityState === 'hidden' && this.run === run) this.stop('hidden'); };
      document.addEventListener('visibilitychange', hidden);
      if (document.visibilityState === 'hidden') hidden();
      let reason;
      try { reason = await Promise.race([run.complete, run.finished]); } finally { document.removeEventListener('visibilitychange', hidden); }
      await sleep(120);                                    // a last black frame or two
      let result;
      try { result = await recording.stop({ fade: 0 }); }   // the film has faded the music itself
      finally {
        if (this.run === run) this.stop('end');             // only now back to the view the viewer had
        if (run.audioFaded) WS.audio?.unfade?.();           // and music that was on before the film is heard again
      }
      if (!result) throw new Error('The film was discarded.');
      return { ...result, pattern: id, interrupted: reason !== 'end', reason };
    }
  }

  C.Director = Director;
  C.TIMING = { LIVE, FILM, CREDITS }; // seconds around a preview and around a recorded film (the fade-out tail is FILM.tail; Director.tail() says what it is with credits)
})();
