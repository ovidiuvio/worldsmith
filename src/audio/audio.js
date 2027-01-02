// Generative ambient music for Worldsmith: engine, mixer, synth voices, scheduler and the recording tap.
// The compositions themselves (harmony, melody, layering) live in tracks.js and talk to the engine through a small
// "voice" interface (pad, sub, chime, pluck, keys, choir, overtones, swell, crackle, bass, lead), so one score runs
//   - in real time on an AudioContext, fed by a look-ahead scheduler          (A.play, A.startRecording),
//   - offline on an OfflineAudioContext, sample-identical for the same inputs  (A.render, used by test/browser/music-check.mjs),
//   - as a plain list of events without any audio                              (A.plan, used by tests).
// Voices: pad, sub, chime, pluck, keys, choir, overtones, swell, crackle, bass, lead, piano, ping, riser, boom.
// Everything is synthesised with Web Audio nodes; nothing is loaded. Composition decisions use WS.core.rng only (never
// Math.random()); time comes from the audio clock.
//
// File tracks (WS.audio.defineFile) are the other kind of track: your own encoded music, decoded on first use and played from its
// beginning through the same fade, volume, meter and recording tap, looped with a 4 s crossfade when the music outlasts the file.
// They never take part in 'auto' and ignore the energy. The engine does not know where the bytes come from: load() returns them.
// Their path skips the glue compressor and limiter of the generated music (see makeMaster): the level is the file's plus gainDb.
//
//   WS.audio.select('auto'); await WS.audio.play();              // from a click: the browser wants a gesture
//   const rec = await WS.audio.startRecording();                 // -> {track, stop(fade), discard()} | null
//   stream.addTrack(rec.track); ...; await rec.stop(1.5);
//
// Signal flow (one "rig" per playing track):
//   voices -> buses (dry / room / delay sends, optional lowpass and auto-pan) -> tone filter -> trim -> fade
//          -> master: high-pass -> glue compressor -> limiter -> soft clip -> fade -> volume -> out
//   file   -> gain (gainDb) -> fade -> master: safety clip -> fade -> volume -> out
//          out -> analyser (meter) / monitor gain -> speakers / recording gain -> MediaStreamDestination
(function () {
  'use strict';
  const WS = window.WS;
  const A = WS.audio;
  const rngLib = WS.core.rng;

  const AC = window.AudioContext || window.webkitAudioContext || null;
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext || null;
  /** true when music can play, be heard and be recorded into a video here */
  A.supported = !!(AC && OAC && AC.prototype && typeof AC.prototype.createMediaStreamDestination === 'function');

  const LOOKAHEAD = 3.0;   // seconds of music scheduled ahead of the audio clock: a stalled main thread must not cause gaps
  const TICK_MS = 200;     // scheduler period
  const MISSED = 0.05;     // events this far in the past are skipped, never played in a burst

  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // ---------------------------------------------------------------------------------------------------- registry, state
  const defs = new Map();
  /** public track list in display order: [{id, name, mood, blurb}], and for file tracks also {group, seconds, file: true} */
  A.tracks = [];
  const putTrack = (entry) => { // in place: the list a page already holds stays current
    const i = A.tracks.findIndex((t) => t.id === entry.id);
    if (i >= 0) A.tracks[i] = entry; else A.tracks.push(entry);
  };
  /** register a track: {id, name, mood, blurb, trim, room, delay, mix, prepare(rng) -> params, create(env, params) -> {advance(until)}} */
  A.define = (def) => {
    defs.set(def.id, def);
    putTrack({ id: def.id, name: def.name, mood: def.mood, blurb: def.blurb });
  };
  A.get = (id) => defs.get(id) || null;
  const firstGenerated = () => { const t = A.tracks.find((x) => !x.file); return t ? t.id : null; };
  /** the world-to-track mapping; tracks.js replaces this. It only ever names generated tracks */
  A.suggest = () => firstGenerated();

  const state = (A.state = { track: 'off', resolved: null, playing: false, volume: 0.8, monitor: true, energy: 0.5, seed: 1, loading: null });
  const listeners = [];
  A.on = (event, fn) => {
    if (event !== 'change' || typeof fn !== 'function') return () => {};
    listeners.push(fn);
    return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); };
  };
  const emit = () => {
    for (const fn of listeners.slice()) { try { fn(state); } catch (e) { WS.reportError?.('audio listener', e); } }
  };

  let world = null;   // the last spec given to setWorld (what 'auto' follows)
  function resolve() {
    if (state.track === 'off') return null;
    if (state.track === 'auto') { try { return A.suggest(world || {}); } catch { return firstGenerated(); } }
    return defs.has(state.track) ? state.track : null;
  }

  // ------------------------------------------------------------------------------------------------ noise and rooms
  /** twenty-two seconds of seamless pink noise (looped by swells, crackle and risers: longer than any swell, so no texture ever repeats inside one) */
  function makeNoise(ctx, rng) {
    const sr = ctx.sampleRate, fade = Math.floor(sr * 0.25), n = Math.floor(sr * 22) + fade;
    const raw = new Float32Array(n);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < n; i++) { // Paul Kellet's pink filter
      const w = rng.next() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
      raw[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }
    const len = n - fade, buf = ctx.createBuffer(1, len, sr), d = buf.getChannelData(0);
    d.set(raw.subarray(0, len));
    for (let i = 0; i < fade; i++) { // equal-power crossfade of the tail into the head: no click at the loop point
      const x = i / fade;
      d[i] = raw[i] * Math.sqrt(x) + raw[len + i] * Math.sqrt(1 - x);
    }
    return buf;
  }

  /**
   * A seeded stereo room: sparse early reflections, then noise that decays exponentially (-60 dB at `tail`) and darkens as it
   * does (a two pole low-pass gliding from hi0 to hi1). The two channels are decorrelated, which is what makes it wide.
   */
  function impulse(ctx, rng, o) {
    const sr = ctx.sampleRate, n = Math.floor(sr * (o.pre + o.tail * 1.08));
    const buf = ctx.createBuffer(2, n, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch), r = rng.fork('ir' + ch);
      let l1 = 0, l2 = 0, a = 0;
      for (let i = 0; i < n; i++) {
        const t = i / sr - o.pre;
        if (t < 0) continue;
        if ((i & 63) === 0) a = 1 - Math.exp((-2 * Math.PI * (o.hi1 + (o.hi0 - o.hi1) * Math.exp(-t / o.dampTau))) / sr);
        const x = r.next() * 2 - 1;
        l1 += a * (x - l1);
        l2 += a * (l1 - l2);
        d[i] = l2 * Math.exp((-6.9078 * t) / o.tail) * (1 - Math.exp(-t / 0.018));
      }
      let peak = 0;
      for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(d[i]));
      for (let k = 0; k < 7; k++) { // early reflections (a few distinct echoes before the tail blooms)
        const at = Math.floor((o.pre + 0.006 + r.next() * 0.07) * sr);
        if (at < n) d[at] += (r.next() < 0.5 ? -1 : 1) * peak * (0.9 - k * 0.09) * (o.early ?? 1);
      }
    }
    return buf;
  }

  const noises = new WeakMap();
  /** one noise buffer per audio context, always the same noise (seeded), made on first use */
  function noiseFor(ctx) {
    if (!noises.has(ctx)) noises.set(ctx, makeNoise(ctx, rngLib.create(0x6e6f6973)));
    return noises.get(ctx);
  }

  function makeRoom(ctx, rng, cfg, sum) {
    const o = Object.assign({ tail: 6, pre: 0.02, hi0: 7500, hi1: 1500, dampTau: 2.4, wet: 0.8, low: 170, high: 9000 }, cfg || {});
    const input = ctx.createGain();
    input.channelCount = 1; input.channelCountMode = 'explicit'; input.channelInterpretation = 'speakers'; // mono send: wide, pan-independent
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = o.low; hp.Q.value = 0.5;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = o.high; lp.Q.value = 0.5;
    const conv = ctx.createConvolver(); conv.buffer = impulse(ctx, rng, o);
    const wet = ctx.createGain(); wet.gain.value = o.wet;
    input.connect(hp); hp.connect(lp); lp.connect(conv); conv.connect(wet); wet.connect(sum);
    return { input, wet, tail: o.tail };
  }

  /**
   * Ping-pong echo with a darkening feedback path, built without a feedback loop: the loop is unrolled into a chain of delay stages
   * (each echo is one stage further, a little quieter and darker, panned to the other side). A real loop of two delay nodes is
   * processed in an order Chrome chooses differently from run to run, which moves its echoes by one render quantum (2.9 ms) and
   * makes two renders of the same music differ; the chain gives the same sound and exactly the same samples every time.
   */
  function makeDelay(ctx, cfg, sum, room) {
    const o = Object.assign({ left: 0.6, right: 0.9, feedback: 0.45, tone: 3200, level: 0.8, toRoom: 0.35 }, cfg || {});
    const input = ctx.createGain();
    input.channelCount = 1; input.channelCountMode = 'explicit'; input.channelInterpretation = 'speakers';
    const out = ctx.createGain(); out.gain.value = o.level;
    const stages = clamp(Math.ceil(Math.log(0.0015) / Math.log(clamp(o.feedback, 0.2, 0.8))), 4, 16);   // echoes down to about -56 dB
    let prev = input;
    for (let i = 0; i < stages; i++) {
      const d = ctx.createDelay(4);
      d.delayTime.value = i % 2 === 0 ? o.left : o.right;
      if (i === 0) prev.connect(d);
      else {
        const lp = ctx.createBiquadFilter(), fb = ctx.createGain();
        lp.type = 'lowpass'; lp.frequency.value = o.tone; lp.Q.value = 0.4; fb.gain.value = o.feedback;
        prev.connect(lp); lp.connect(fb); fb.connect(d);
      }
      const pan = ctx.createStereoPanner();
      pan.pan.value = i % 2 === 0 ? -0.7 : 0.7;
      d.connect(pan); pan.connect(out);
      prev = d;
    }
    out.connect(sum);
    if (room && o.toRoom) { const r = ctx.createGain(); r.gain.value = o.toRoom; out.connect(r); r.connect(room.input); }
    return { input, out, level: o.level };
  }

  // -------------------------------------------------------------------------------------------------------- master
  const SOFT_CLIP = (() => { // slope 1 at zero, saturating at -1.2 dBFS: a last line of defence, not an effect
    const n = 2048, c = new Float32Array(n), k = 1.15;
    for (let i = 0; i < n; i++) c[i] = Math.tanh((k * ((i / (n - 1)) * 2 - 1))) / k;
    return c;
  })();

  /** the safety clip of file tracks: exactly linear up to -1.4 dBFS, then a smooth saturation towards -0.3 dBFS (a gain of -4 dB on a
   *  mastered file never reaches it; a file pushed past 0 dBFS is rounded, not wrapped) */
  const FILE_CLIP = (() => {
    const n = 4097, c = new Float32Array(n), knee = 0.85, room = 0.12;
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1, a = Math.abs(x); c[i] = Math.sign(x) * (a <= knee ? a : knee + room * Math.tanh((a - knee) / room)); }
    return c;
  })();

  function makeMaster(ctx, live, raw) {
    const m = {};
    m.input = ctx.createGain();            // generated music: high-pass, glue compressor, limiter, soft clip
    m.fileInput = ctx.createGain();        // file tracks: only the safety clip, so their level is exactly the file's plus gainDb (compressor
                                           // makeup gain would add about +3 dB and flatten the dynamics the music was mastered with)
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 26; hp.Q.value = 0.6;
    const glue = ctx.createDynamicsCompressor();
    glue.threshold.value = -18; glue.knee.value = 14; glue.ratio.value = 2; glue.attack.value = 0.08; glue.release.value = 0.8;
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -3; limit.knee.value = 2; limit.ratio.value = 18; limit.attack.value = 0.003; limit.release.value = 0.15;
    const clip = ctx.createWaveShaper(); clip.curve = SOFT_CLIP; clip.oversample = '2x';
    m.fade = ctx.createGain();     // the film's closing fade (A.fadeOut)
    m.volume = ctx.createGain();   // the user's level, heard and recorded
    m.out = ctx.createGain();
    const fileClip = ctx.createWaveShaper(); fileClip.curve = FILE_CLIP;
    m.input.connect(hp);
    if (raw) hp.connect(m.fade); // measuring only: no dynamics
    else { hp.connect(glue); glue.connect(limit); limit.connect(clip); clip.connect(m.fade); }
    m.fileInput.connect(fileClip); fileClip.connect(m.fade);
    m.fade.connect(m.volume); m.volume.connect(m.out);
    if (live) {
      m.analyser = ctx.createAnalyser(); m.analyser.fftSize = 1024; m.analyser.smoothingTimeConstant = 0;
      m.monitor = ctx.createGain();
      m.out.connect(m.analyser);
      m.out.connect(m.monitor); m.monitor.connect(ctx.destination);
    } else m.out.connect(ctx.destination);
    return m;
  }

  // ------------------------------------------------------------------------------------------------------- the rig
  const VOICES = ['pad', 'sub', 'chime', 'pluck', 'keys', 'choir', 'overtones', 'swell', 'crackle', 'bass', 'lead', 'piano', 'ping', 'riser', 'boom'];
  /** formant triples [centre Hz, Q, gain] of sung vowels, for the pseudo-choir */
  const VOWELS = {
    ah: [[730, 5, 1], [1090, 6, 0.55], [2440, 7, 0.22]],
    oh: [[570, 5, 1], [840, 6, 0.5], [2410, 7, 0.14]],
    oo: [[300, 5, 1], [870, 6, 0.32], [2240, 7, 0.1]],
    eh: [[530, 5, 1], [1840, 6, 0.45], [2480, 7, 0.2]],
  };
  A.vowels = VOWELS;

  /** move a gain to `value` from wherever it is: exponentially by default, or along a straight line */
  function rampTo(param, value, at, seconds, linear) {
    param.cancelScheduledValues(at);
    param.setValueAtTime(param.value, at);
    if (seconds <= 0) param.setValueAtTime(value, at);
    else if (linear) param.linearRampToValueAtTime(value, at + seconds);
    else param.setTargetAtTime(value, at, seconds / 4.5);
  }

  /** the per-track audio graph and the voices that play into it */
  function makeRig(ctx, master, def, params, rng, startAt) {
    const R = { ctx };
    const sum = ctx.createGain();
    const tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.Q.value = 0.5; tone.frequency.value = 7100;
    const trim = ctx.createGain(); trim.gain.value = def.trim ?? 1;
    const fade = ctx.createGain(); fade.gain.value = 0;
    sum.connect(tone); tone.connect(trim); trim.connect(fade); fade.connect(master.input);
    const cfg = (v) => (typeof v === 'function' ? v(params) : v);
    const room = makeRoom(ctx, rng.fork('room'), cfg(def.room), sum);
    const delay = makeDelay(ctx, cfg(def.delay), sum, room);
    const noise = noiseFor(ctx);
    const buses = {}, dynamic = [], lfos = [];   // dynamic: nodes that follow the energy; lfos: free-running oscillators to stop on disposal
    Object.assign(R, { sum, tone, trim, fade, room, delay, noise });

    /** a mixing bus for one voice kind: dry level, reverb send, echo send, optional low-pass that follows the energy, optional auto-pan */
    R.bus = (kind) => {
      if (buses[kind]) return buses[kind];
      const mix = Object.assign({ dry: 1, room: 0.3, delay: 0, level: 1 }, (def.mix && def.mix.default) || {}, (def.mix && def.mix[kind]) || {});
      const input = ctx.createGain(); input.gain.value = mix.level;
      let head = input;
      if (mix.lp) { // [Hz at energy 0, Hz at energy 1]
        const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 0.6; f.frequency.value = Math.sqrt(mix.lp[0] * mix.lp[1]);
        head.connect(f); head = f; dynamic.push({ f, lo: mix.lp[0], hi: mix.lp[1] });
      }
      if (mix.pan) { // slow auto-pan (the suitcase tremolo of an electric piano, a drifting pad)
        const p = ctx.createStereoPanner(), lfo = ctx.createOscillator(), depth = ctx.createGain();
        lfo.frequency.value = mix.pan.rate; depth.gain.value = mix.pan.depth; lfo.connect(depth); depth.connect(p.pan); lfo.start(startAt); lfos.push(lfo);
        head.connect(p); head = p;
      }
      if (mix.dry) { const g = ctx.createGain(); g.gain.value = mix.dry; head.connect(g); g.connect(sum); }
      if (mix.room) { const g = ctx.createGain(); g.gain.value = mix.room; head.connect(g); g.connect(room.input); }
      if (mix.delay) { const g = ctx.createGain(); g.gain.value = mix.delay; head.connect(g); g.connect(delay.input); }
      buses[kind] = input;
      return input;
    };
    /** the music's energy (0..1) opens or closes the tone, the level and the lowpassed buses; `tc` is a time constant in s */
    R.applyEnergy = (e, at, tc) => {
      const set = (param, v) => { if (tc > 0) param.setTargetAtTime(v, at, tc); else param.setValueAtTime(v, at); };
      set(tone.frequency, 3600 * Math.pow(14000 / 3600, e));
      set(trim.gain, (def.trim ?? 1) * Math.pow(10, ((e - 0.5) * 3) / 20));
      for (const d of dynamic) set(d.f.frequency, d.lo * Math.pow(d.hi / d.lo, e));
      set(delay.out.gain, delay.level * (0.75 + 0.5 * e));
    };
    /** cached smooth envelope shapes for noise swells: rises over `rise` of the length, then falls */
    const shapes = {};
    R.shape = (rise, peak) => {
      const key = `${rise.toFixed(2)}|${peak.toFixed(4)}`;
      if (shapes[key]) return shapes[key];
      const n = 96, c = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const x = i / (n - 1);
        c[i] = peak * (x < rise ? Math.pow(Math.sin((x / rise) * Math.PI * 0.5), 2) : Math.pow(Math.cos(((x - rise) / (1 - rise)) * Math.PI * 0.5), 2));
      }
      return (shapes[key] = c);
    };
    /** fade the whole composition to `value`: exponential (the default), or a straight ramp for crossfades, where the new
     *  composition's own slow attack must not leave a hole while the old one drains away */
    R.fadeTo = (value, at, seconds, linear) => rampTo(fade.gain, value, at, seconds, linear);
    R.dispose = () => {
      for (const l of lfos) { try { l.stop(); } catch { /* already stopped */ } }
      try { fade.disconnect(); } catch { /* already gone */ }
    };
    R.v = makeVoices(R);
    return R;
  }

  // ------------------------------------------------------------------------------------------------------- voices
  function makeVoices(R) {
    const ctx = R.ctx;
    const late = (t) => t < ctx.currentTime - MISSED;
    /** a sustained note whose start was missed (the scheduler was stalled) still starts, late and shorter, if enough of it is left;
     *  short notes are skipped. Either way nothing is played in a burst of old events. */
    const catchUp = (o) => {
      const now = ctx.currentTime;
      if (o.t >= now - MISSED) return o;
      const lag = now - o.t + 0.02;
      return o.dur - lag < 3 ? null : Object.assign({}, o, { t: now + 0.02, dur: o.dur - lag });
    };
    const osc = (type, f, t0, t1, cents) => {
      const o = ctx.createOscillator();
      o.type = type; o.frequency.value = f;
      if (cents) o.detune.value = cents;
      o.start(t0); o.stop(t1);
      return o;
    };
    const gain = (v) => { const g = ctx.createGain(); g.gain.value = v; return g; };
    const panner = (p) => { const n = ctx.createStereoPanner(); n.pan.value = clamp(p || 0, -1, 1); return n; };
    const noiseAt = (offset) => (Math.abs(offset || 0) % (R.noise.duration - 0.3)) + 0.05;

    return {
      /** sustained analogue pad note: three voices (left, right, a quieter centre) detuned by a few cents, saw + triangle each,
       *  with a low-pass that opens on the attack. Every note gets its own detune, so a chord shimmers at several slow rates
       *  instead of beating like a tremolo. */
      pad(o) {
        o = catchUp(o);
        if (!o) return;
        const t = o.t, end = t + o.dur, f = mtof(o.midi), attack = o.attack ?? 5, release = o.release ?? 9;
        const cut = o.cutoff ?? 1400, cut0 = o.cutoff0 ?? cut * 0.6, cut1 = o.cutoffEnd ?? cut0;
        const level = 0.04 * (o.vel ?? 1), waves = o.waves || ['sawtooth', 'triangle'], wavegain = o.waveGains || [1, 0.7];
        const det = o.detune ?? 5, spread = o.spread ?? 0.8, flip = o.flip ? -1 : 1;
        const stopAt = end + release * 2.4 + 0.2, bus = R.bus(o.bus || 'pad');
        for (const [side, weight] of [[-1, 1], [1, 1], [0, 0.6]]) {
          const g = ctx.createGain(), flt = ctx.createBiquadFilter(), pan = panner((o.pan ?? 0) + side * spread);
          flt.type = 'lowpass'; flt.Q.value = o.q ?? 0.5;
          const cents = side === 0 ? 0.4 * det * flip : side * det;
          g.gain.setValueAtTime(0, t); g.gain.setTargetAtTime(level * weight, t, attack / 3); g.gain.setTargetAtTime(0, end, release / 3);
          flt.frequency.setValueAtTime(cut0, t); flt.frequency.setTargetAtTime(cut, t, attack / 2); flt.frequency.setTargetAtTime(cut1, end, release / 2.2);
          waves.forEach((w, i) => { const ob = osc(w, f, t, stopAt, cents), wg = gain(wavegain[i] ?? 1); ob.connect(wg); wg.connect(g); });
          g.connect(flt); flt.connect(pan); pan.connect(bus);
        }
      },

      /** low sine with a little triangle: the weight under the harmony. `breath` (Hz) makes it swell and ebb slowly; tune 0 keeps
       *  the triangle exactly in tune, so a pedal tone handed from one note to the next (same phase) never cancels */
      sub(o) {
        o = catchUp(o);
        if (!o) return;
        const t = o.t, end = t + o.dur, f = mtof(o.midi), attack = o.attack ?? 3.5, release = o.release ?? 6;
        const stopAt = end + release * 2.4 + 0.2, g = ctx.createGain();
        g.gain.setValueAtTime(0, t); g.gain.setTargetAtTime(0.15 * (o.vel ?? 1), t, attack / 3); g.gain.setTargetAtTime(0, end, release / 3);
        osc('sine', f, t, stopAt).connect(g);
        const tri = osc('triangle', f, t, stopAt, o.tune ?? 3), tg = gain(o.tri ?? 0.3);
        tri.connect(tg); tg.connect(g);
        let head = g;
        if (o.breath) {
          const d = o.breathDepth ?? 0.25, am = ctx.createGain(), lfo = osc('sine', o.breath, t, stopAt), lg = gain(d);
          am.gain.value = 1 - d; lfo.connect(lg); lg.connect(am.gain); g.connect(am); head = am;
        }
        const pan = panner(0); head.connect(pan); pan.connect(R.bus(o.bus || 'sub'));
      },

      /** glass chime: sine partials 1, 2, 3, 4.07 that decay at different rates, plus a slightly detuned twin */
      chime(o) {
        if (late(o.t)) return;
        const t = o.t, f = mtof(o.midi), vel = o.vel ?? 0.7, decay = o.decay ?? 5, bright = o.bright ?? 1, atk = o.attack ?? 0.006;
        const stopAt = t + atk + decay * 1.5, pan = panner(o.pan);
        const parts = [[1, 1, 1, 0], [1, 0.5, 0.9, 3.5], [2, 0.34 * bright, 0.5, 0], [3, 0.16 * bright, 0.32, 0], [4.07, 0.09 * bright, 0.16, 0], [5.95, 0.04 * bright, 0.08, 0]];
        for (const [ratio, amp, dk, cents] of parts) {
          const g = ctx.createGain();
          g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.3 * vel * amp, t + atk); g.gain.setTargetAtTime(0, t + atk, (decay * dk) / 4.6);
          osc('sine', f * ratio, t, stopAt, cents).connect(g); g.connect(pan);
        }
        pan.connect(R.bus(o.bus || 'chime'));
      },

      /** soft plucked tone: triangle (or saw) + octave sine through a low-pass that closes quickly after the attack */
      pluck(o) {
        if (late(o.t)) return;
        const t = o.t, f = mtof(o.midi), vel = o.vel ?? 0.7, decay = o.decay ?? 1.8, stopAt = t + decay * 1.5 + 0.1;
        const peak = clamp((o.cutoff ?? 3600) * (0.5 + 0.9 * vel) * (o.bright ?? 1), 400, 14000);
        const base = Math.min(peak * 0.8, o.cutoffEnd ?? Math.max(f * 2, 700));
        const g = ctx.createGain(), flt = ctx.createBiquadFilter();
        flt.type = 'lowpass'; flt.Q.value = o.q ?? 0.8;
        flt.frequency.setValueAtTime(peak, t); flt.frequency.setTargetAtTime(base, t, o.sweep ?? 0.28);
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.4 * vel, t + 0.004); g.gain.setTargetAtTime(0, t + 0.004, decay / 4.6);
        osc(o.wave || 'triangle', f, t, stopAt).connect(g);
        const oct = osc('sine', f * 2, t, stopAt, 2), og = gain(o.oct ?? 0.22);
        oct.connect(og); og.connect(g);
        const pan = panner(o.pan); g.connect(flt); flt.connect(pan); pan.connect(R.bus(o.bus || 'pluck'));
      },

      /** two operator FM electric piano: a mellow tone with a brief bright "tine" at the start */
      keys(o) {
        if (late(o.t)) return;
        const t = o.t, f = mtof(o.midi), vel = o.vel ?? 0.6, decay = o.decay ?? 4.5, bright = o.bright ?? 1, stopAt = t + decay * 1.5 + 0.1;
        const car = ctx.createOscillator(); car.type = 'sine'; car.frequency.value = f;
        const m1 = osc('sine', f, t, stopAt), m1g = ctx.createGain();
        m1g.gain.setValueAtTime((0.7 + 1.4 * vel) * bright * f, t); m1g.gain.setTargetAtTime((0.1 + 0.2 * vel) * f, t, 0.45);
        m1.connect(m1g); m1g.connect(car.frequency);
        const m2 = osc('sine', f * 14, t, t + 0.4), m2g = ctx.createGain();
        m2g.gain.setValueAtTime(0.4 * vel * bright * f, t); m2g.gain.setTargetAtTime(0, t, 0.02);
        m2.connect(m2g); m2g.connect(car.frequency);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.26 * vel, t + 0.006); g.gain.setTargetAtTime(0, t + 0.006, decay / 5);
        car.start(t); car.stop(stopAt); car.connect(g);
        const pan = panner(o.pan); g.connect(pan); pan.connect(R.bus(o.bus || 'keys'));
      },

      /** pseudo-choir: three detuned saws through vowel formant band-pass filters (morphing between two vowels), growing vibrato */
      choir(o) {
        o = catchUp(o);
        if (!o) return;
        const t = o.t, end = t + o.dur, f = mtof(o.midi), attack = o.attack ?? 7, release = o.release ?? 9, stopAt = end + release * 2.4 + 0.2;
        const src = ctx.createGain(), out = ctx.createGain();
        const lfo = osc('sine', o.vibRate ?? 5.1, t, stopAt), vib = ctx.createGain();
        vib.gain.setValueAtTime(0, t); vib.gain.linearRampToValueAtTime(o.vibrato ?? 14, t + attack + 2.5);
        lfo.connect(vib);
        for (const d of [-9, 0, 8]) { const s = osc('sawtooth', f, t, stopAt, d); vib.connect(s.detune); s.connect(src); }
        const v0 = VOWELS[o.vowel || 'ah'], v1 = VOWELS[o.vowel2 || o.vowel || 'ah'];
        v0.forEach(([fc, q, gn], k) => {
          const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = q;
          bp.frequency.setValueAtTime(fc, t); bp.frequency.linearRampToValueAtTime(v1[k][0], end);
          const bg = gain(gn * 2.2); src.connect(bp); bp.connect(bg); bg.connect(out);
        });
        const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 4200; lp.Q.value = 0.4;
        out.gain.setValueAtTime(0, t); out.gain.setTargetAtTime(0.14 * (o.vel ?? 1), t, attack / 3); out.gain.setTargetAtTime(0, end, release / 3);
        const pan = panner(o.pan); out.connect(lp); lp.connect(pan); pan.connect(R.bus(o.bus || 'choir'));
      },

      /** a few harmonics of a low fundamental, each breathing slowly at its own rate: an overtone choir */
      overtones(o) {
        o = catchUp(o);
        if (!o) return;
        const t = o.t, end = t + o.dur, f0 = mtof(o.midi), attack = o.attack ?? 7, release = o.release ?? 9, stopAt = end + release * 2.4 + 0.2;
        const bus = R.bus(o.bus || 'overtones');
        (o.partials || [4, 5, 6, 8]).forEach((k, i) => {
          const f = f0 * k;
          if (f > 3600) return;
          const g = ctx.createGain(), am = ctx.createGain(), pan = panner(o.pans ? o.pans[i % o.pans.length] : 0);
          const level = ((o.vel ?? 0.5) * 0.12) / Math.pow(k, 0.55);
          g.gain.setValueAtTime(0, t); g.gain.setTargetAtTime(level, t, attack / 3); g.gain.setTargetAtTime(0, end, release / 3);
          am.gain.value = 0.62;
          const lfo = osc('sine', o.rates ? o.rates[i % o.rates.length] : 0.11, t, stopAt, 0), lg = gain(0.38);
          lfo.connect(lg); lg.connect(am.gain);
          osc('sine', f, t, stopAt).connect(g); g.connect(am); am.connect(pan); pan.connect(bus);
        });
      },

      /** band-passed noise that swells and falls (waves, wind, distant swells); the centre frequency sweeps lo -> hi -> lo2 */
      swell(o) {
        if (late(o.t)) return;
        const t = o.t, dur = o.dur, rise = clamp(o.rise ?? 0.5, 0.1, 0.9);
        const src = ctx.createBufferSource(); src.buffer = R.noise; src.loop = true; src.start(t, noiseAt(o.offset)); src.stop(t + dur + 0.05);
        const bp = ctx.createBiquadFilter(); bp.type = o.type || 'bandpass'; bp.Q.value = o.q ?? 0.9;
        const lo = o.lo ?? 300, hi = o.hi ?? 1400;
        bp.frequency.setValueAtTime(lo, t); bp.frequency.exponentialRampToValueAtTime(hi, t + dur * rise); bp.frequency.exponentialRampToValueAtTime(o.lo2 ?? lo * 1.2, t + dur);
        const g = ctx.createGain(); g.gain.value = 0; g.gain.setValueCurveAtTime(R.shape(rise, 0.5 * (o.vel ?? 0.5)), t, dur);
        const pan = ctx.createStereoPanner();
        pan.pan.setValueAtTime(clamp(o.pan0 ?? 0, -1, 1), t); pan.pan.linearRampToValueAtTime(clamp(o.pan1 ?? o.pan0 ?? 0, -1, 1), t + dur);
        src.connect(bp); bp.connect(g); g.connect(pan); pan.connect(R.bus(o.bus || 'swell'));
      },

      /** one tiny ember tick: a few milliseconds of band-passed noise */
      crackle(o) {
        if (late(o.t)) return;
        const t = o.t, vel = o.vel ?? 0.5;
        const src = ctx.createBufferSource(); src.buffer = R.noise; src.start(t, noiseAt(o.offset), 0.05);
        const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = o.freq ?? 3200; bp.Q.value = 1.4;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1.5 * vel, t + 0.0007); g.gain.setTargetAtTime(0, t + 0.0007, o.tau ?? 0.007);
        const pan = panner(o.pan); src.connect(bp); bp.connect(g); g.connect(pan); pan.connect(R.bus(o.bus || 'crackle'));
      },

      /** sequencer voice: saw through a resonant low-pass with a fast filter envelope */
      bass(o) {
        if (late(o.t)) return;
        const t = o.t, f = mtof(o.midi), vel = o.vel ?? 0.7, len = o.dur ?? 0.3, stopAt = t + len * 3 + 0.4;
        const base = o.cutoff ?? 700, peak = Math.min(9000, base * Math.pow(2, (o.sweep ?? 1.6) * (0.5 + 0.5 * vel)));
        const flt = ctx.createBiquadFilter(); flt.type = 'lowpass'; flt.Q.value = o.res ?? 5;
        flt.frequency.setValueAtTime(peak, t); flt.frequency.setTargetAtTime(base, t, o.tau ?? 0.09);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.5 * vel, t + 0.008); g.gain.setValueAtTime(0.5 * vel, t + len * 0.35); g.gain.setTargetAtTime(0, t + len * 0.35, len * 0.28);
        osc('sawtooth', f, t, stopAt, 4).connect(g);
        const sq = osc('square', f, t, stopAt, -5), sg = gain(0.35); sq.connect(sg); sg.connect(g);
        const pan = panner(o.pan); g.connect(flt); flt.connect(pan); pan.connect(R.bus(o.bus || 'bass'));
      },

      /** slow lyrical lead: triangle + saw, soft attack, long release, vibrato that arrives late */
      lead(o) {
        if (late(o.t)) return;
        const t = o.t, end = t + o.dur, f = mtof(o.midi), attack = o.attack ?? 0.4, release = o.release ?? 2.6, stopAt = end + release * 2.4 + 0.2;
        const g = ctx.createGain(), flt = ctx.createBiquadFilter();
        flt.type = 'lowpass'; flt.Q.value = 0.9;
        const cut = o.cutoff ?? 1500;
        flt.frequency.setValueAtTime(cut * 0.5, t); flt.frequency.setTargetAtTime(cut, t, attack * 1.2); flt.frequency.setTargetAtTime(cut * 0.5, end, release / 2);
        g.gain.setValueAtTime(0, t); g.gain.setTargetAtTime(0.17 * (o.vel ?? 0.7), t, attack / 3); g.gain.setTargetAtTime(0, end, release / 3);
        const lfo = osc('sine', 4.8, t, stopAt), vib = ctx.createGain();
        vib.gain.setValueAtTime(0, t); vib.gain.linearRampToValueAtTime(o.vibrato ?? 9, t + attack + 1.4);
        lfo.connect(vib);
        for (const [type, cents, lv] of [['triangle', 0, 1], ['sawtooth', -6, 0.35]]) {
          const s = osc(type, f, t, stopAt, cents), sg = gain(lv);
          vib.connect(s.detune); s.connect(sg); sg.connect(g);
        }
        const pan = panner(o.pan); g.connect(flt); flt.connect(pan); pan.connect(R.bus(o.bus || 'lead'));
      },

      /** felt piano: slightly inharmonic partials that die away faster the higher they are, two strings for the lowest, a soft thump */
      piano(o) {
        if (late(o.t)) return;
        const t = o.t, f = mtof(o.midi), vel = clamp(o.vel ?? 0.6, 0.05, 1.2), bright = o.bright ?? 1, loud = clamp(vel * bright, 0, 1.2);
        const decay = o.decay ?? clamp(10 - (o.midi - 36) * 0.09, 3.2, 9);                     // low notes ring longer
        const stiff = 0.00012 * (1 + Math.max(0, o.midi - 60) / 14), tilt = 1.5 - 0.6 * loud;   // upper partials a little sharp; brighter when played harder
        const body = ctx.createBiquadFilter(); body.type = 'lowpass'; body.frequency.value = 1500 + 4200 * loud; body.Q.value = 0.5;
        const sum = ctx.createGain(); sum.gain.value = 0.2 * vel;
        const pan = panner((o.pan ?? 0) + clamp((o.midi - 66) / 60, -0.4, 0.4));
        for (let k = 1; k <= 10; k++) {
          const fk = f * k * Math.sqrt(1 + stiff * k * k);
          if (fk > 8000) break;
          const amp = Math.pow(k, -tilt), dk = decay / (1 + 0.7 * Math.pow(k - 1, 1.1)), strings = k <= 2 ? [[-1.4, 0.66], [2.2, 0.34]] : [[0, 1]];
          for (const [cents, share] of strings) {
            const g = ctx.createGain();
            g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(amp * share, t + 0.003); g.gain.setTargetAtTime(0, t + 0.003, dk / 4.6);
            osc('sine', fk, t, t + 0.003 + dk * 1.6 + 0.1, cents).connect(g); g.connect(sum);
          }
        }
        const th = ctx.createBufferSource(); th.buffer = R.noise; th.start(t, noiseAt(o.offset), 0.06);
        const tl = ctx.createBiquadFilter(); tl.type = 'lowpass'; tl.frequency.value = 700 + 900 * vel; tl.Q.value = 0.7;
        const tg = ctx.createGain(); tg.gain.setValueAtTime(0, t); tg.gain.linearRampToValueAtTime(0.5 * vel, t + 0.002); tg.gain.setTargetAtTime(0, t + 0.002, 0.012);
        th.connect(tl); tl.connect(tg); tg.connect(body);
        sum.connect(body); body.connect(pan); pan.connect(R.bus(o.bus || 'piano'));
      },

      /** sonar ping, struck metal, a hull groan: sine partials at inharmonic ratios that ring for seconds (each with a twin that beats
       *  slowly against it), a tiny downward chirp at the start and a soft click */
      ping(o) {
        if (late(o.t)) return;
        const t = o.t, f = o.freq ?? mtof(o.midi), vel = o.vel ?? 0.5, decay = o.decay ?? 3.2, beat = o.beat ?? 0;
        const ratios = o.ratios || [1, 2.32, 4.18, 6.71], amps = o.amps || [1, 0.42, 0.2, 0.09], pan = panner(o.pan), stopAt = t + decay * 1.5 + 0.2;
        ratios.forEach((r, i) => {
          const fi = f * r;
          if (fi > 9000) return;
          for (const twin of beat ? [0, 1] : [0]) {
            const g = ctx.createGain(), ob = ctx.createOscillator(), fj = fi + twin * beat * (1 + 0.23 * i);
            g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.22 * vel * (amps[i] ?? 0.05) * (twin ? 0.75 : 1), t + 0.003);
            g.gain.setTargetAtTime(0, t + 0.003, decay / (1 + 0.55 * i) / 4.6);
            ob.type = 'sine'; ob.frequency.setValueAtTime(fj * (1 + (o.chirp ?? 0.03)), t); ob.frequency.exponentialRampToValueAtTime(fj, t + 0.12);
            ob.start(t); ob.stop(stopAt); ob.connect(g); g.connect(pan);
          }
        });
        const src = ctx.createBufferSource(); src.buffer = R.noise; src.start(t, noiseAt(o.offset), 0.03);
        const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = Math.min(6000, f * 1.4); bp.Q.value = 2;
        const cg = ctx.createGain(); cg.gain.setValueAtTime(0, t); cg.gain.linearRampToValueAtTime(0.1 * vel * (o.click ?? 1), t + 0.001); cg.gain.setTargetAtTime(0, t + 0.001, 0.006);
        src.connect(bp); bp.connect(cg); cg.connect(pan);
        pan.connect(R.bus(o.bus || 'ping'));
      },

      /** reverse-style riser: band-passed noise that swells and climbs, then stops dead at t + dur (a boom usually follows) */
      riser(o) {
        if (late(o.t)) return;
        const t = o.t, dur = o.dur ?? 7, vel = o.vel ?? 0.4;
        const src = ctx.createBufferSource(); src.buffer = R.noise; src.loop = true; src.start(t, noiseAt(o.offset)); src.stop(t + dur + 0.12);
        const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = o.q ?? 1.2;
        bp.frequency.setValueAtTime(o.lo ?? 250, t); bp.frequency.exponentialRampToValueAtTime(o.hi ?? 3400, t + dur);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(2 * vel, t + dur); g.gain.linearRampToValueAtTime(0, t + dur + 0.06);
        const pan = panner(o.pan); src.connect(bp); bp.connect(g); g.connect(pan); pan.connect(R.bus(o.bus || 'riser'));
      },

      /** a low boom or throb: a sine that falls in pitch with a soft noise thump; `dur` is how long it rings */
      boom(o) {
        if (late(o.t)) return;
        const t = o.t, f0 = mtof(o.midi), vel = o.vel ?? 0.6, dur = o.dur ?? 3.5, stopAt = t + dur * 1.5 + 0.1;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.5 * vel, t + 0.012); g.gain.setTargetAtTime(0, t + 0.012, dur / 5);
        const ob = ctx.createOscillator(); ob.type = 'sine';
        ob.frequency.setValueAtTime(f0, t); ob.frequency.exponentialRampToValueAtTime(f0 * (o.drop ?? 0.55), t + Math.min(0.9, dur * 0.3));
        ob.start(t); ob.stop(stopAt); ob.connect(g);
        const th = ctx.createBufferSource(); th.buffer = R.noise; th.start(t, noiseAt(o.offset), 0.12);
        const tl = ctx.createBiquadFilter(); tl.type = 'lowpass'; tl.frequency.value = 170; tl.Q.value = 0.7;
        const tg = ctx.createGain(); tg.gain.setValueAtTime(0, t); tg.gain.linearRampToValueAtTime((o.thump ?? 0.5) * vel, t + 0.004); tg.gain.setTargetAtTime(0, t + 0.004, 0.04);
        th.connect(tl); tl.connect(tg);
        const pan = panner(0); g.connect(pan); tg.connect(pan); pan.connect(R.bus(o.bus || 'boom'));
      },
    };
  }

  /** a recording voice interface: same method names, the events are kept as plain objects (A.plan) */
  function makePlanner(events) {
    return new Proxy({}, {
      get(_, kind) {
        if (!VOICES.includes(kind)) throw new Error(`unknown voice "${String(kind)}"`);
        return (o) => { events.push(Object.assign({ kind }, o)); };
      },
    });
  }

  // ------------------------------------------------------------------------------------------------------ file tracks
  const FILE_FADE = 0.6;       // the longest fade-in of a file track: its own intro must be heard
  const LOOP_FADE = 4;         // seconds the end of a file crossfades into a fresh start when the music outlasts it
  let loadCap = 20000;         // ms that play() and startRecording() wait for a file to be loaded and decoded
  const decoded = new Map();   // id -> AudioBuffer of the last two files used (decoded with the live context, so at its sample rate)
  const decoding = new Map();  // id -> Promise<AudioBuffer | null>: one decode per file at a time
  const cuts = new Map();      // id -> {start, end, trimDb}: the part of a file track that plays, and a level of the user's own
  const NO_CUT = { start: 0, end: null, trimDb: 0 };
  const MIN_PART = 1;          // the shortest part of a file that can be cut out, in seconds
  /** the cut of a file track, kept inside a file of `duration` seconds (0: not known yet) */
  function cutFor(id, duration) {
    const c = cuts.get(id) || NO_CUT;
    if (!(duration > 0)) return { ...c };
    const start = clamp(c.start, 0, Math.max(0, duration - MIN_PART));
    const end = c.end === null || c.end >= duration - 0.05 ? null : clamp(c.end, Math.min(duration, start + MIN_PART), duration);
    return { start, end, trimDb: c.trimDb };
  }
  /** what A.tracks shows of a file track: `seconds` is what plays (the cut), `duration` the whole file */
  function fileEntry(d) {
    const c = cutFor(d.id, d.seconds), played = d.seconds > 0 ? (c.end ?? d.seconds) - c.start : 0;
    return { id: d.id, name: d.name, mood: d.mood, blurb: d.blurb, group: d.group, seconds: played, duration: d.seconds, start: c.start, end: c.end, trimDb: c.trimDb, file: true };
  }

  /**
   * Add a track that plays an encoded audio file: {id, name, mood, blurb, group = 'Your music', seconds, gainDb = -3,
   * load: () => Promise<ArrayBuffer | Blob>}. The level of the output is the file's plus `gainDb` exactly: the fade, volume, meter and
   * recording tap apply, but not the glue compressor and limiter of the generated music (see makeMaster).
   * The bytes are fetched and decoded the first time the track is needed (play, startRecording, preload or select).
   */
  A.defineFile = (def) => {
    if (!def || typeof def.load !== 'function') return false;
    const id = String(def.id || '');
    if (!id || id === 'off' || id === 'auto') return false;
    const old = defs.get(id);
    if (old && !old.file) { console.warn(`WS.audio.defineFile: "${id}" is a generated track`); return false; }
    const d = {
      file: true, id, name: String(def.name || id), mood: String(def.mood || ''), blurb: String(def.blurb || ''), group: String(def.group || 'Your music'),
      seconds: Math.max(0, +def.seconds || 0), gainDb: def.gainDb == null || !Number.isFinite(+def.gainDb) ? -3 : +def.gainDb, load: def.load,
    };
    defs.set(id, d);
    decoded.delete(id);                                 // a new definition: whatever was decoded for the old one is stale
    putTrack(fileEntry(d));
    emit();                                             // the list changed: a page that shows it can read A.tracks again
    return true;
  };

  /**
   * Choose the part of a file track that plays, and a level of your own on top of its matched one: {start, end, trimDb}, in
   * seconds of the file and dB (end null: to the file's end; trimDb from -12 to +12). null goes back to the whole file.
   * Music, videos, films and offline renders all play the part from its start, and loop it when the music outlasts it. A cut
   * may be set before its track is defined. Playing music moves to the new start at once, but never under a recording.
   * -> false for a bad value or a generated track
   */
  A.setCut = (id, cut) => {
    id = String(id || '');
    const def = defs.get(id);
    if (!id || (def && !def.file)) return false;
    if (cut === null) cuts.delete(id);
    else {
      const num = (v, dflt) => (v === undefined ? dflt : v === null ? null : Number.isFinite(+v) ? +v : NaN);
      const was = cuts.get(id) || NO_CUT, start = num(cut && cut.start, was.start), end = num(cut && cut.end, was.end), trimDb = num(cut && cut.trimDb, was.trimDb);
      if (!Number.isFinite(start) || start < 0 || (end !== null && !Number.isFinite(end)) || !Number.isFinite(trimDb) || trimDb === null) return false;
      cuts.set(id, { start, end: end !== null && end <= start ? null : end, trimDb: clamp(trimDb, -12, 12) });
    }
    if (!def) return true;
    putTrack(fileEntry(def));
    const cur = current();
    if (live && state.playing && !taps && cur && cur.def.id === id && getDecoded(id)) { retire(0.35); startInstance(id, { fade: 0.25 }); }
    emit();
    return true;
  };
  /** the cut of a file track as it plays: {start, end, trimDb, duration}; null for a track that is not a file */
  A.cutOf = (id) => {
    const def = defs.get(id);
    if (!def || !def.file) return null;
    const buf = getDecoded(id), duration = buf ? buf.duration : def.seconds;
    return { ...cutFor(id, duration), duration };
  };

  /** take a file track off the list. When it was the selected one, the selection moves to `auto` */
  A.undefineFile = (id) => {
    if (!defs.get(id)?.file) return false;
    if (state.track === id) A.select('auto');           // while it is still defined: playing music crossfades away from it
    defs.delete(id);
    cuts.delete(id);
    decoded.delete(id);
    const at = A.tracks.findIndex((t) => t.id === id);
    if (at >= 0) A.tracks.splice(at, 1);
    emit();
    return true;
  };

  /** the encoded bytes as a private ArrayBuffer (decodeAudioData takes its argument away, and the loader may hand out the same one) */
  async function fileBytes(def) {
    let data = await def.load();
    if (data && typeof data.arrayBuffer === 'function' && Object.prototype.toString.call(data) !== '[object ArrayBuffer]') data = await data.arrayBuffer(); // a Blob
    if (ArrayBuffer.isView(data)) return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    if (Object.prototype.toString.call(data) === '[object ArrayBuffer]') return data.slice(0);
    throw new Error(`load() of "${def.id}" must give an ArrayBuffer or a Blob`);
  }
  const getDecoded = (id) => { // most recently used last
    const b = decoded.get(id);
    if (b) { decoded.delete(id); decoded.set(id, b); }
    return b || null;
  };
  const remember = (id, buffer) => {
    decoded.delete(id); decoded.set(id, buffer);
    while (decoded.size > 2) decoded.delete(decoded.keys().next().value);
  };
  /** the decoded buffer of a file track, loading and decoding it first (at most `ms`); null when it fails or takes longer */
  async function ready(def, ms = loadCap) {
    const hit = getDecoded(def.id);
    if (hit) return hit;
    let p = decoding.get(def.id);
    if (!p) {
      let L;
      try { L = ensure(); } catch { return null; }
      state.loading = def.id;
      emit();
      p = fileBytes(def).then((bytes) => L.ctx.decodeAudioData(bytes)).then((buf) => { remember(def.id, buf); return buf; })
        .catch((e) => { console.warn(`Music file "${def.id}" could not be loaded: ${(e && e.message) || e}`); return null; })
        .then((buf) => { decoding.delete(def.id); if (state.loading === def.id) { state.loading = null; emit(); } return buf; });
      decoding.set(def.id, p);
    }
    if (!(ms > 0)) return p;
    let timer = 0;
    const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms); });
    const buf = await Promise.race([p, late]);
    clearTimeout(timer);
    if (!buf && state.loading === def.id && decoding.get(def.id) === p) { state.loading = null; emit(); } // gave up waiting: the UI stops saying "Loading"
    return buf;
  }
  /** decode a file track now (so that play and startRecording start at once). Generated tracks have nothing to load: true */
  A.preload = async (id) => {
    const def = defs.get(id);
    if (!def) return false;
    if (!def.file) return true;
    if (!A.supported) return false;
    return !!(await ready(def, loadCap));
  };

  const FADE_IN_CURVE = (() => { const n = 64, c = new Float32Array(n); for (let i = 0; i < n; i++) c[i] = Math.sin((i / (n - 1)) * Math.PI * 0.5); return c; })();
  const FADE_OUT_CURVE = FADE_IN_CURVE.slice().reverse();

  /**
   * One playing file: a chain of buffer sources, one per pass through the file. Passes overlap by `xf` seconds with an equal power
   * crossfade (the end of one into the start of the next), so a long session or a long film never ends and never has a hole.
   * The first pass starts at the file's beginning at t0. Same instance interface as a generated track.
   */
  function makeFileInstance(ctx, master, def, buffer, t0) {
    const cut = cutFor(def.id, buffer.duration), from = cut.start;   // the part of the file that plays
    const level = ctx.createGain(); level.gain.value = Math.pow(10, (def.gainDb + cut.trimDb) / 20);
    const fade = ctx.createGain(); fade.gain.value = 0;
    level.connect(fade); fade.connect(master.fileInput);
    const playing = new Set();
    const dur = (cut.end ?? buffer.duration) - from, xf = clamp(Math.min(LOOP_FADE, dur / 4), 0.02, LOOP_FADE), hop = Math.max(0.05, dur - xf);
    let pass = 0;
    const rig = {
      ctx, fade, applyEnergy() { /* the music of a file does not follow the energy */ },
      fadeTo: (value, at, seconds, linear) => rampTo(fade.gain, value, at, seconds, linear),
      dispose() {
        for (const src of playing) { try { src.stop(); } catch { /* already stopped */ } }
        playing.clear();
        try { fade.disconnect(); } catch { /* already gone */ }
      },
    };
    function startPass(n) {
      const t = t0 + n * hop, now = ctx.currentTime;
      if (t + dur <= now + 0.02) return;                               // a stall so long that the whole pass is over: the next one is on time
      const src = ctx.createBufferSource(), g = ctx.createGain();
      src.buffer = buffer; g.gain.value = 0;
      const behind = Math.max(0, now - t);                              // a stalled scheduler: join the pass where it should be by now
      if (n === 0) { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + 0.004); } else g.gain.setValueCurveAtTime(FADE_IN_CURVE, t, xf);
      g.gain.setValueCurveAtTime(FADE_OUT_CURVE, t + hop, xf);          // every pass fades out: the next one fades in under it
      src.connect(g); g.connect(level);
      src.start(behind > 0 ? now + 0.005 : t, from + (behind > 0 ? behind + 0.005 : 0));
      src.stop(t + dur + 0.1);
      playing.add(src);
      src.onended = () => { playing.delete(src); try { g.disconnect(); } catch { /* already gone */ } };
    }
    const inst = {
      def, rig, t0, ended: false, failed: false,
      /** where in the file the music is at this time of the audio clock (the newest pass, once it has begun) */
      positionAt(t) {
        if (t <= t0) return from;
        const n = Math.floor((t - t0) / hop);
        return from + Math.min(dur, t - t0 - n * hop);
      },
      advance(until) {
        if (inst.failed) return;
        try { while (t0 + pass * hop < until) { startPass(pass); pass++; } } catch (e) { inst.failed = true; console.warn(`Music file "${def.id}" stopped being scheduled: ${(e && e.message) || e}`); }
      },
      fadeIn(seconds) { fade.gain.setValueAtTime(0, t0); fade.gain.setTargetAtTime(1, t0, Math.max(0.02, Math.min(seconds, FILE_FADE)) / 4.5); },
      fadeOut(seconds, at, linear) { rig.fadeTo(0, at, seconds, linear); },
    };
    return inst;
  }

  // ------------------------------------------------------------------------------------------------ instances
  /** one playing composition: a rig plus the score that feeds it */
  function makeInstance(ctx, master, def, seed, t0, opts) {
    if (def.file) return makeFileInstance(ctx, master, def, opts.buffer, t0);
    const root = rngLib.create(seed >>> 0).fork('track:' + def.id);
    const params = def.prepare ? def.prepare(root.fork('prepare')) : {};
    const rig = makeRig(ctx, master, def, params, root, t0);
    rig.applyEnergy(opts.energy ?? 0.5, t0, 0);
    let voices = rig.v;
    if (opts.solo || opts.mute) { // analysis: play only some voice kinds (the score still runs unchanged)
      voices = {};
      for (const kind of VOICES) voices[kind] = (opts.solo ? opts.solo.includes(kind) : !opts.mute.includes(kind)) ? rig.v[kind] : () => {};
    }
    const env = { id: def.id, rng: root.fork('score'), v: voices, t0, params, energyAt: opts.energyAt || (() => state.energy) };
    const score = def.create(env, params);
    const inst = {
      def, rig, t0, ended: false, failed: false,
      advance(until) {
        if (inst.failed) return;
        try { score.advance(until); } catch (e) { inst.failed = true; WS.reportError?.(`music "${def.id}"`, e); }
      },
      fadeIn(seconds) { rig.fade.gain.setValueAtTime(0, t0); rig.fade.gain.setTargetAtTime(1, t0, Math.max(0.02, seconds) / 4.5); },
      fadeOut(seconds, at, linear) { rig.fadeTo(0, at, seconds, linear); },
    };
    return inst;
  }

  // ------------------------------------------------------------------------------------------------------ real time
  let live = null;                 // {ctx, master, tickTimer}
  const instances = [];            // running compositions (newest last); old ones linger while they fade out
  let worldTimer = 0;
  const stats = (A.stats = { ticks: 0, totalMs: 0, maxMs: 0 });

  function ensure() {
    if (live) return live;
    const ctx = new AC({ latencyHint: 'playback' });
    const master = makeMaster(ctx, true);
    master.volume.gain.value = state.volume;
    master.monitor.gain.value = state.monitor ? 1 : 0;
    live = { ctx, master, timer: 0, analysis: new Float32Array(master.analyser.fftSize) };
    return live;
  }

  function resumeContext(ctx, ms) {
    if (ctx.state === 'running') return Promise.resolve(true);
    const attempt = ctx.resume().then(() => ctx.state === 'running', () => false);
    return Promise.race([attempt, wait(ms).then(() => ctx.state === 'running')]);
  }

  /**
   * A steady tick that keeps its pace in a background tab: Chrome slows the timers of a page there (to once a second, later once a
   * minute) but not those of a worker. A plain interval where no worker can be made.
   */
  function makeTicker(fn, ms) {
    try {
      const url = URL.createObjectURL(new Blob([`setInterval(function () { postMessage(0); }, ${ms});`], { type: 'text/javascript' }));
      const worker = new Worker(url);
      worker.onmessage = fn;
      A.debug.ticker = 'worker';
      return { stop() { worker.terminate(); URL.revokeObjectURL(url); } };
    } catch {
      const id = setInterval(fn, ms);
      A.debug.ticker = 'interval';
      return { stop() { clearInterval(id); } };
    }
  }

  let lastTick = -1e9;
  function tick() {
    if (!live) return;
    const t0 = performance.now(), now = live.ctx.currentTime;
    if (t0 - lastTick < 60) return;                       // messages queued up behind a stalled main thread run once, not one by one
    lastTick = t0;
    for (const inst of instances) if (!inst.ended) inst.advance(now + LOOKAHEAD);
    for (let i = instances.length - 1; i >= 0; i--) { // free the ones that finished fading (their sounds and room tail are gone)
      const inst = instances[i];
      if (inst.endAt !== undefined && now >= inst.endAt) { inst.ended = true; inst.rig.dispose(); instances.splice(i, 1); }
    }
    if (!instances.length && live.timer) { live.timer.stop(); live.timer = 0; }
    const ms = performance.now() - t0;
    stats.ticks++; stats.totalMs += ms; stats.maxMs = Math.max(stats.maxMs, ms);
  }
  function ensureTimer() { if (live && !live.timer) live.timer = makeTicker(tick, TICK_MS); }

  /** start a composition from its beginning; `fade` is its fade-in; `at` seconds from now */
  function startInstance(id, { fade = 2.5, at = 0.06, seed = state.seed } = {}) {
    const L = live, def = defs.get(id);
    if (!L || !def) return null;
    const buffer = def.file ? getDecoded(id) : null;
    if (def.file && !buffer) return null;                  // not decoded yet: callers wait for ready() first
    const t0 = L.ctx.currentTime + at;
    const inst = makeInstance(L.ctx, L.master, def, seed, t0, { energy: state.energy, buffer });
    inst.fadeIn(fade);
    instances.push(inst);
    inst.advance(t0 + LOOKAHEAD);
    ensureTimer();
    return inst;
  }
  /** fade every running composition out (`seconds`), then release it */
  function retire(seconds, { except, linear } = {}) {
    if (!live) return;
    const now = live.ctx.currentTime;
    for (const inst of instances) {
      if (inst === except || inst.endAt !== undefined) continue;
      inst.fadeOut(seconds, now, linear);
      inst.endAt = now + seconds + 0.4;
    }
  }
  const current = () => { for (let i = instances.length - 1; i >= 0; i--) if (instances[i].endAt === undefined) return instances[i]; return null; };

  /** the audio engine's side of select/setWorld: crossfade the running music to `id` */
  function crossfadeTo(id, previous) {
    if (!live || !id) return;
    const cur = current(), def = defs.get(id);
    if (!def || (cur && cur.def.id === id)) return;
    const go = () => { retire(4.5, { linear: true }); startInstance(id, { fade: 2 }); };
    if (!def.file || getDecoded(id)) { go(); return; }
    ready(def, loadCap).then((buf) => { // the old music plays on until the file is decoded
      if (!state.playing || resolve() !== id || (current() && current().def.id === id)) return;
      if (buf) go();
      else if (previous !== undefined && state.track === id) { state.track = previous; state.resolved = resolve(); emit(); } // it could not be loaded: the selection goes back to what is playing
    });
  }

  A.select = (id) => {
    if (id !== 'off' && id !== 'auto' && !defs.has(id)) return;
    const before = state.track;
    state.track = id;
    const next = resolve();
    state.resolved = next;
    clearTimeout(worldTimer);
    const chosen = next ? defs.get(next) : null;
    if (chosen && chosen.file && A.supported) A.preload(next);   // decode while the user is deciding; play() waits for it anyway
    if (state.playing) {
      if (!next) A.stop({ fade: 2 });
      else crossfadeTo(next, before);
    }
    emit();
  };

  /** the track that is selected, once it can start: a file is loaded and decoded first (at most loadCap ms); null if that fails */
  async function startable() {
    for (let n = 0; n < 3; n++) { // the selection may change while a file is decoding
      const id = resolve();
      if (!id) return null;
      const def = defs.get(id);
      if (!def.file || getDecoded(id)) return id;
      if (!(await ready(def, loadCap))) return null;
    }
    return null;
  }

  let playToken = 0;   // a stop() while a file is still being decoded cancels the play() that is waiting for it
  let taps = 0;        // recording taps open: while one is, a new cut waits for the next start

  A.play = async () => {
    if (!A.supported || state.track === 'off') return false;
    const L = ensure(), token = ++playToken;
    L.ctx.resume().catch(() => {});                       // inside the click's task, before any await; its outcome is checked below
    const id = await startable();                         // a file is decoded before anything starts: the music begins at its beginning
    if (!id || token !== playToken) return false;
    const ok = await resumeContext(L.ctx, 900);
    if (!ok || token !== playToken) return false;
    L.master.fade.gain.cancelScheduledValues(L.ctx.currentTime);
    L.master.fade.gain.setValueAtTime(1, L.ctx.currentTime);
    state.resolved = id;
    if (!state.playing || !current()) {
      retire(0.3);
      startInstance(id, { fade: 2.5 });
      state.playing = true;
    }
    emit();
    return true;
  };

  A.stop = async ({ fade = 1.5 } = {}) => {
    clearTimeout(worldTimer);
    playToken++;
    const was = state.playing;
    state.playing = false;
    retire(Math.max(0.05, fade));
    if (was) emit();
    await wait(Math.max(0, fade) * 1000);
  };

  A.setVolume = (v) => {
    state.volume = clamp(+v || 0, 0, 1);
    if (live) live.master.volume.gain.setTargetAtTime(state.volume, live.ctx.currentTime, 0.03);
    emit();
  };
  A.setMonitor = (on) => {
    state.monitor = !!on;
    if (live) live.master.monitor.gain.setTargetAtTime(state.monitor ? 1 : 0, live.ctx.currentTime, 0.03);
    emit();
  };
  A.setEnergy = (e, { smooth = 1.2 } = {}) => {
    state.energy = clamp(+e || 0, 0, 1);
    if (live) for (const inst of instances) if (!inst.ended) inst.rig.applyEnergy(state.energy, live.ctx.currentTime, Math.max(0.02, smooth) / 3);
    // the energy changes continuously (the director sets it every frame): no 'change' event, read A.state.energy
  };

  A.setWorld = (spec) => {
    if (!spec || typeof spec !== 'object') return;
    world = spec;
    const typeId = String(spec.typeId || spec.type || '');
    state.seed = (((spec.seed >>> 0) ^ (WS.gen?.typeHash?.(typeId) ?? rngLib.hashString(typeId))) >>> 0) || 1;
    if (state.track === 'auto') {
      const next = resolve();
      if (next !== state.resolved) {
        if (state.playing) { // let the world settle (type browsing is fast) before the music changes
          clearTimeout(worldTimer);
          worldTimer = setTimeout(() => {
            const again = resolve();
            if (state.track === 'auto' && state.playing && again && again !== state.resolved) { state.resolved = again; crossfadeTo(again); emit(); }
          }, 1500);
        } else { state.resolved = next; emit(); }
      }
    } else state.resolved = resolve();
  };

  A.level = () => {
    if (!live || !state.playing) return { rms: 0, peak: 0, db: -120 };
    const d = live.analysis;
    live.master.analyser.getFloatTimeDomainData(d);
    let sum = 0, peak = 0;
    for (let i = 0; i < d.length; i++) { const x = d[i]; sum += x * x; if (Math.abs(x) > peak) peak = Math.abs(x); }
    const rms = Math.sqrt(sum / d.length);
    return { rms, peak, db: rms > 1e-6 ? 20 * Math.log10(rms) : -120 };
  };

  A.fadeOut = (seconds = 2) => {
    if (!live || !state.playing) return Promise.resolve();
    const g = live.master.fade.gain, now = live.ctx.currentTime;
    g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.setTargetAtTime(0, now, Math.max(0.05, seconds) / 5);
    g.setValueAtTime(0, now + seconds);
    return wait(seconds * 1000);
  };

  /** undo fadeOut: music that plays on after a film comes back up (the film took the master to silence with its last picture) */
  A.unfade = (seconds = 1.2) => {
    if (!live || !state.playing) return;
    const g = live.master.fade.gain, now = live.ctx.currentTime;
    g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(1, now + Math.max(0.05, seconds));
  };

  /**
   * A recording tap for a video: restarts the selected music from its beginning and returns the audio track to put into
   * the MediaStream. null when nothing is selected, music is unsupported or the audio clock cannot run (never hangs).
   */
  A.startRecording = async ({ fadeIn = 1.2 } = {}) => {
    if (!A.supported || state.track === 'off') return null;
    const L = ensure();
    L.ctx.resume().catch(() => {});                       // inside the caller's task, before any await
    const id = await startable();                         // a file is decoded first: the recording never starts silent
    if (!id) return null;
    if (!(await resumeContext(L.ctx, 400))) return null;
    const isFile = !!defs.get(id).file;
    const ctx = L.ctx, now = ctx.currentTime, wasPlaying = state.playing;
    L.master.fade.gain.cancelScheduledValues(now);
    L.master.fade.gain.setValueAtTime(1, now);
    retire(0.05);                                       // the old music is cut quickly: its tail must not leak into the film
    const dest = ctx.createMediaStreamDestination();
    const tap = ctx.createGain();
    // silent while the old music's last 100 ms drain, then open: a file's first notes must not be lost to the ramp
    tap.gain.setValueAtTime(0, now); tap.gain.setValueAtTime(0, now + 0.1); tap.gain.linearRampToValueAtTime(1, now + (isFile ? 0.115 : 0.2));
    L.master.out.connect(tap); tap.connect(dest);
    state.resolved = id;
    startInstance(id, { fade: Math.max(0.2, fadeIn), at: 0.12 });
    state.playing = true;
    taps++;
    emit();
    let finished = false;
    const release = () => { try { L.master.out.disconnect(tap); } catch { /* already gone */ } };
    const close = () => { finished = true; taps = Math.max(0, taps - 1); };
    return {
      track: dest.stream.getAudioTracks()[0],
      async stop(fadeOut = 1.5) {
        if (finished) return;
        close();
        const t = ctx.currentTime;
        tap.gain.cancelScheduledValues(t); tap.gain.setValueAtTime(tap.gain.value, t);
        if (fadeOut > 0) tap.gain.linearRampToValueAtTime(0, t + fadeOut); else tap.gain.setValueAtTime(0, t);
        if (!wasPlaying) A.stop({ fade: Math.max(0.2, fadeOut) });
        await wait(Math.max(0, fadeOut) * 1000 + 60);
        release();
      },
      discard() {
        if (finished) return;
        close();
        const t = ctx.currentTime;
        tap.gain.cancelScheduledValues(t); tap.gain.setValueAtTime(0, t);
        release();
        if (!wasPlaying) A.stop({ fade: 0.3 });
      },
    };
  };

  // ------------------------------------------------------------------------------------------- offline and planning
  /**
   * Render a track with an OfflineAudioContext: the same graph and scheduling as real time. Resolves an AudioBuffer
   * (stereo) of exactly `seconds`. Deterministic for equal arguments. For analysis: raw (no master dynamics), solo / mute
   * (arrays of voice kinds).
   */
  A.render = async (id, opts = {}) => {
    const def = defs.get(id);
    if (!OAC || !def) return null;
    const sr = opts.sampleRate || 44100, seconds = opts.seconds || 60;
    const energyAt = typeof opts.energyCurve === 'function' ? opts.energyCurve : () => (opts.energy ?? 0.5);
    const ctx = new OAC(2, Math.ceil(sr * seconds), sr);
    let buffer = null;
    if (def.file) { // a file is decoded by this context (at its sample rate); the live cache is not touched
      try { buffer = await ctx.decodeAudioData(await fileBytes(def)); } catch (e) { console.warn(`Music file "${def.id}" could not be rendered: ${(e && e.message) || e}`); return null; }
    }
    const master = makeMaster(ctx, false, !!opts.raw);
    master.volume.gain.value = opts.volume ?? 1;
    const inst = makeInstance(ctx, master, def, opts.seed ?? 1, 0, { energy: energyAt(0), energyAt, solo: opts.solo, mute: opts.mute, buffer });
    inst.fadeIn(opts.fadeIn ?? 1.2);
    if (opts.fadeOutAt !== undefined && opts.fadeOutAt !== null) inst.fadeOut(opts.fadeOutSeconds ?? 2, opts.fadeOutAt, !!opts.fadeOutLinear); // a film's music dies away inside the file
    if (typeof opts.energyCurve === 'function' && !def.file) for (let t = 0.25; t < seconds; t += 0.25) inst.rig.applyEnergy(clamp(energyAt(t), 0, 1), t, 0.15);
    inst.advance(seconds + 1);
    return ctx.startRendering();
  };

  /** the notes and sounds a track would play, as plain events {kind, t, ...}; no audio. chunk = scheduling step in s */
  A.plan = (id, { seed = 1, seconds = 60, energy = 0.5, chunk = seconds } = {}) => {
    const def = defs.get(id);
    if (!def) return null;
    if (def.file) return { params: {}, events: [] };        // a file has no notes
    const events = [], root = rngLib.create(seed >>> 0).fork('track:' + def.id);
    const params = def.prepare ? def.prepare(root.fork('prepare')) : {};
    const env = { id: def.id, rng: root.fork('score'), v: makePlanner(events), t0: 0, params, energyAt: typeof energy === 'function' ? energy : () => energy };
    const score = def.create(env, params);
    for (let t = chunk; t < seconds + chunk; t += chunk) score.advance(Math.min(t, seconds));
    return { params, events: events.filter((e) => e.t < seconds).sort((a, b) => a.t - b.t) };
  };

  // for the tools and the console
  /** where the playing file track is: {id, seconds} in seconds of the file; null when no file track plays */
  A.position = () => {
    const c = current();
    if (!live || !state.playing || !c || typeof c.positionAt !== 'function') return null;
    return { id: c.def.id, seconds: c.positionAt(live.ctx.currentTime) };
  };

  A.debug = {
    get ctx() { return live ? live.ctx : null; },
    get master() { return live ? live.master : null; },
    get instances() { return instances; },
    /** seconds since the current composition started (negative before its start) */
    age() { const c = current(); return c && live ? live.ctx.currentTime - c.t0 : null; },
    /** ids of the decoded file tracks kept in memory (the last two used, oldest first) */
    cached() { return [...decoded.keys()]; },
    /** the decoded AudioBuffer of a file track if it is kept in memory (for tools) */
    buffer(id) { return decoded.get(id) || null; },
    /** how long play() and startRecording() wait for a file to be loaded and decoded (ms; 20000 by default) */
    setLoadCap(ms) { loadCap = ms > 0 ? ms : 20000; },
    mtof,
  };
})();
