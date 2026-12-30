// The offline film renderer. A film made in real time (Director.film) is whatever the machine could draw while the clock ran: on a
// busy or slow one, fewer frames, and soft ones. This renders a film frame by frame instead, on a clock of its own: the camera, the star,
// the HUD and the credits are stepped to the exact instant of each frame, every frame is drawn from several samples (jittered over the
// pixel, and over a shutter interval for motion blur) at full size, and the result is encoded with WebCodecs and written as MP4, WebM or
// Matroska, with the music rendered offline and encoded beside it. How long it takes depends on the machine; what it makes does not,
// and it does not matter whether the window is in front.
//
//   const result = await WS.app.cinema.render('grand', {
//     pace: 1, fps: 30, width: 3840, height: 2160, format: 'h264', samples: 16, shutter: 0.5,
//     music: 'auto', hud: 'full', hudStyle: 'cockpit', credits: { creator: 'Ada', info: ['Music: Weightless'] },
//     onProgress: (p) => console.log(p.fraction), signal: abortController.signal,
//   });
//   // -> {blob, filename, mimeType, width, height, fps, frames, duration, samples, shutter, format, codec, ...}
//
// WS.cinema.RENDER_PARAMS lists every parameter (name, type, default, what it does); WS.cinema.renderParams(raw, env) checks and
// completes a set of them and says what it changed. tools/cinema-render.mjs is the same thing from a shell.
(function () {
  'use strict';
  const WS = window.WS;
  const C = WS.cinema;
  const { clamp } = C.math;

  // ------------------------------------------------------------------------------------------------------------------ formats
  const FORMATS = {
    h264: { id: 'h264', label: 'MP4 · H.264', container: 'mp4', video: 'avc', audio: 'aac' },
    h265: { id: 'h265', label: 'MP4 · H.265', container: 'mp4', video: 'hevc', audio: 'aac' },
    vp9: { id: 'vp9', label: 'WebM · VP9', container: 'webm', video: 'vp9', audio: 'opus' },
    vp8: { id: 'vp8', label: 'WebM · VP8', container: 'webm', video: 'vp8', audio: 'opus' },
    av1: { id: 'av1', label: 'WebM · AV1', container: 'webm', video: 'av1', audio: 'opus' },
    mkv: { id: 'mkv', label: 'MKV · VP9', container: 'mkv', video: 'vp9', audio: 'opus' },
  };
  const VIDEO_OF = { h264: 'avc', h265: 'hevc', vp9: 'vp9', vp8: 'vp8', av1: 'av1' };
  const MAX_AREA = 7680 * 4320;

  /** the WebCodecs codec strings to try, in order, for a picture of this size and rate (levels rise with the size and the rate) */
  function codecCandidates(video, width, height, fps) {
    const area = width * height, rate = area * fps;
    if (video === 'vp8') return ['vp8'];
    if (video === 'avc') {
      const mbs = Math.ceil(width / 16) * Math.ceil(height / 16), mbps = mbs * fps;
      // level, macroblocks in a frame, macroblocks a second (H.264 table A-1)
      const levels = [['28', 8192, 245760], ['2a', 8192, 245760], ['2a', 22080, 589824], ['32', 22080, 589824], ['33', 36864, 983040], ['34', 36864, 2073600], ['3c', 139264, 4177920], ['3d', 139264, 8355840], ['3e', 139264, 16711680]];
      const ok = levels.filter(([, f, r]) => mbs <= f && mbps <= r).map(([l]) => l);
      return [...new Set(ok)].flatMap((l) => [`avc1.6400${l}`, `avc1.4d00${l}`]);
    }
    if (video === 'hevc') {
      const level = rate <= 33177600 && area <= 983040 ? 'L93' : area <= 2228224 && rate <= 66911424 ? 'L120' : area <= 8912896 && rate <= 267386880 ? 'L150' : area <= 8912896 && rate <= 534773760 ? 'L156' : area <= 35651584 ? 'L180' : 'L186';
      const all = ['L93', 'L120', 'L150', 'L153', 'L156', 'L180', 'L183', 'L186'];
      const at = all.indexOf(level);
      return all.slice(Math.max(0, at)).map((l) => `hvc1.1.6.${l}.B0`);
    }
    if (video === 'vp9') {
      const all = [['41', 2228224], ['50', 8912896], ['51', 8912896], ['52', 8912896], ['61', 35651584], ['62', 35651584]];
      return all.filter(([, f]) => area <= f).map(([l]) => `vp09.00.${l}.08`);
    }
    if (video === 'av1') {
      const all = [['08', 2228224], ['09', 2228224], ['12', 8912896], ['13', 8912896], ['14', 8912896], ['15', 8912896], ['16', 35651584], ['17', 35651584], ['18', 35651584]];
      return all.filter(([, f]) => area <= f).map(([l]) => `av01.0.${l}M.08`);
    }
    return [];
  }

  // ---------------------------------------------------------------------------------------------------------------- parameters
  const HUD_MODES = ['off', 'title', 'full'];
  const TIERS = ['current', 'low', 'medium', 'high', 'ultra', 'max'];
  /**
   * Every parameter of a render: name, type, default (null = taken from the current view or settings), range or choices, and what it does.
   * `group` orders them for a help text.
   */
  const RENDER_PARAMS = [
    { group: 'film', name: 'pattern', type: 'string', default: null, doc: 'The observation pattern (WS.cinema.PATTERNS): grand, orbit, nebula (skies with a nebula), descent, flyby, terminator, phases, polar, timelapse. Default: the one chosen in the Cinema tab.' },
    { group: 'film', name: 'pace', type: 'number | "fit"', default: 1, min: 0.4, max: 2.5, doc: 'How slowly the shots play (1 = as designed, above 1 slower). "fit" sets the pace so that the film, and its closing credits, last as long as the music (a file track, or fitSeconds).' },
    { group: 'film', name: 'fitSeconds', type: 'number', default: null, min: 5, max: 3600, doc: 'With pace "fit" and a music track that has no length of its own: the length to fit the film to.' },
    { group: 'film', name: 'variation', type: 'integer', default: 0, min: 0, max: 9999, doc: 'The take. The same world, pattern and take give the same film; another take, other directions.' },
    { group: 'film', name: 'from', type: '"camera" | null', default: null, doc: 'Start from the camera as it is now, held still for `lead` seconds, instead of from the pattern\'s own first pose.' },
    { group: 'film', name: 'plan', type: 'object | null', default: null, doc: 'For the System expedition: which moons it shows and how, as {moon id: "brief" | "pass" | "flyby" | "off"}, by the ids the system gives them (moon0 is the first of the giant\'s list). A pass is the usual 22 s, a brief pass 15 s, a full flyby 44 s, slow, with the approach and the going away; "off" leaves the moon out. A moon that is not in it is as the expedition has it: the usual pass for its living worlds (for the three largest bodies in a system that has none), left out for the others. Default: the plan the interface has.' },
    { group: 'film', name: 'lead', type: 'number', default: 1.6, min: 0, max: 10, doc: 'With from: "camera", seconds the first pose is held before the pattern moves.' },
    { group: 'film', name: 'time', type: 'number | "now"', default: null, min: 0, doc: 'The world\'s own clock, in seconds, at the first frame: where its rotation, clouds and sea are. By default 0 (with from: "camera", the clock as it stands), so the same world, pattern and take make the same film whenever they are rendered, and a small preview shows what the final render will. "now" takes the clock as it stands, whatever the film. A pattern that waits for an event (an eclipse, a transit) or wants its moons in good light starts the film at the best moment from this time on.' },
    { group: 'film', name: 'start', type: 'number', default: 0, min: 0, doc: 'Render only from this many seconds into the film (the earlier frames are stepped, not drawn). For previews and for splitting a long render.' },
    { group: 'film', name: 'end', type: 'number', default: null, min: 0, doc: 'Render only up to this many seconds into the film. Default: to the end of the credits.' },
    { group: 'picture', name: 'fps', type: 'number', default: 30, min: 10, max: 240, doc: 'Frames a second. Every frame is drawn at its own instant, so any rate is as smooth as it is high.' },
    { group: 'picture', name: 'width', type: 'integer', default: null, min: 64, doc: 'Width in pixels (made even). With only one of width and height given, the other follows the view\'s aspect.' },
    { group: 'picture', name: 'height', type: 'integer', default: null, min: 64, doc: 'Height in pixels (made even).' },
    { group: 'picture', name: 'longEdge', type: 'integer', default: 1920, min: 64, doc: 'The longer side, when width and height are not both given: 1920 is 1080p, 3840 is 4K, 7680 is 8K.' },
    { group: 'picture', name: 'samples', type: 'integer', default: 8, min: 1, max: 512, doc: 'Samples drawn and averaged for every frame. More is cleaner edges, thin clouds and shadows, and a longer render; 1 is as rough as live view, 8 is good, 16 to 32 is very clean.' },
    { group: 'picture', name: 'shutter', type: 'number', default: 0.5, min: 0, max: 1, doc: 'The shutter, as a fraction of the frame\'s time over which the samples are spread: motion blur. 0.5 is a 180 degree film shutter, 0 is none (every sample at the frame\'s instant).' },
    { group: 'picture', name: 'quality', type: '"current" | "low" | "medium" | "high" | "ultra" | "max"', default: 'current', doc: 'Rebuild the world at this quality tier for the render and put your tier back afterwards (a tier at or below the current one is ignored).' },
    { group: 'overlays', name: 'hud', type: '"off" | "title" | "full"', default: null, doc: 'The in-picture HUD. Default: the Cinema tab\'s choice.' },
    { group: 'overlays', name: 'hudStyle', type: 'string', default: null, doc: 'The HUD\'s style (WS.render.Hud.STYLES): survey, cockpit, mission, terminal, holo, documentary, arcade.' },
    { group: 'overlays', name: 'credits', type: 'boolean | {enabled, creator, info}', default: null, doc: 'The end credits: false for none, or {creator: "Name", info: ["Music: Track", "A line"]}. Default: the Cinema tab\'s.' },
    { group: 'sound', name: 'music', type: '"off" | "auto" | track id | false', default: null, doc: 'The music rendered into the file, from its first note (a file track from its beginning). Default: the track selected in the Cinema tab.' },
    { group: 'sound', name: 'volume', type: 'number', default: null, min: 0, max: 1, doc: 'The music\'s volume. Default: the volume slider.' },
    { group: 'sound', name: 'audioBitrate', type: 'integer', default: null, min: 32000, max: 512000, doc: 'Bits a second of the audio. Default: 192000 for AAC, 128000 for Opus.' },
    { group: 'sound', name: 'audioCodec', type: '"aac" | "opus" | "none"', default: null, doc: 'The audio codec, if not the container\'s usual one (MP4: AAC; WebM: Opus; MKV with H.264 or H.265: AAC). "none" leaves the sound out.' },
    { group: 'file', name: 'format', type: '"h264" | "h265" | "vp9" | "vp8" | "av1" | "mkv"', default: 'h264', doc: 'The video format: MP4 with H.264 or H.265, WebM with VP9, VP8 or AV1, or Matroska with VP9.' },
    { group: 'file', name: 'container', type: '"mp4" | "webm" | "mkv"', default: null, doc: 'Put the video in another container than the format\'s own (MKV takes any of the codecs).' },
    { group: 'file', name: 'codec', type: 'string', default: null, doc: 'An exact WebCodecs codec string, for example "avc1.640033" or "vp09.00.51.08", instead of one chosen for the picture\'s size and rate.' },
    { group: 'file', name: 'bitrate', type: 'integer', default: null, min: 500000, max: 400000000, doc: 'Bits a second of the video. Default: a tenth of a bit a pixel for every frame.' },
    { group: 'file', name: 'bitrateMode', type: '"variable" | "constant"', default: 'variable', doc: 'Variable bitrate spends more where the picture needs it; constant keeps it level.' },
    { group: 'file', name: 'keyframeInterval', type: 'number', default: 2, min: 0.25, max: 30, doc: 'Seconds between key frames (the points a player can seek to).' },
    { group: 'file', name: 'hardware', type: '"no-preference" | "prefer-hardware" | "prefer-software"', default: 'no-preference', doc: 'Whether the video encoder should be the machine\'s hardware one or a software one.' },
    { group: 'file', name: 'filename', type: 'string', default: null, doc: 'The file\'s name (the extension is added if it has none). Default: worldsmith_<type>_<seed>_<pattern>.' },
    { group: 'control', name: 'onProgress', type: 'function', default: null, doc: 'Called with {stage, frame, frames, fraction, elapsed, eta, bytes, message} as the render goes.' },
    { group: 'control', name: 'signal', type: 'AbortSignal', default: null, doc: 'Aborts the render (the promise rejects with an AbortError, and everything is put back).' },
  ];
  const KNOWN = new Set(RENDER_PARAMS.map((p) => p.name));
  const ALIASES = { long_edge: 'longEdge', longedge: 'longEdge', hud_style: 'hudStyle', fit_seconds: 'fitSeconds', audio_bitrate: 'audioBitrate', audio_codec: 'audioCodec', bitrate_mode: 'bitrateMode', keyframe_interval: 'keyframeInterval', fps_: 'fps', take: 'variation' };

  const even = (n) => Math.max(2, Math.floor(n / 2) * 2);
  const num = (v) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v) ? +v : NaN);
  /** the picture's size: from width and height, or one of them and the view's aspect, or the long edge; even sides, within what can be drawn */
  function sizeOf(p, view, maxSide) {
    const aspect = view && view.width && view.height ? view.width / view.height : 16 / 9;
    let w = p.width, h = p.height;
    if (w && h) { /* both given */ } else if (w) h = w / aspect; else if (h) w = h * aspect;
    else if (aspect >= 1) { w = p.longEdge; h = w / aspect; } else { h = p.longEdge; w = h * aspect; }
    let k = 1;
    if (w * h > MAX_AREA) k = Math.sqrt(MAX_AREA / (w * h));
    if (maxSide && Math.max(w, h) * k > maxSide) k = maxSide / Math.max(w, h);
    return { width: even(w * k), height: even(h * k), shrunk: k < 1 };
  }

  /**
   * Check a set of parameters and complete them. raw: what the caller gave; env: what the page knows (all optional):
   * {patterns: [ids], hudStyles: [ids], tracks: [ids], defaults: {pattern, hud, hudStyle, credits, music, volume}, view: {width, height}, maxSide}.
   * Returns {params, warnings}; throws an Error for a value that cannot be repaired (an unknown pattern or format).
   */
  function renderParams(raw = {}, env = {}) {
    const warnings = [], p = {}, d = env.defaults || {};
    const input = {};
    for (const [k, v] of Object.entries(raw || {})) {
      const key = ALIASES[k] || k;
      if (!KNOWN.has(key)) { warnings.push(`"${k}" is not a render parameter and was ignored`); continue; }
      if (v !== undefined) input[key] = v;
    }
    const clampNum = (name, v, def, lo, hi, integer) => {
      if (v === undefined || v === null || v === '') return def;
      let n = num(v);
      if (!Number.isFinite(n)) { warnings.push(`${name}: "${v}" is not a number; ${def} was used`); return def; }
      if (integer) n = Math.round(n);
      const c = clamp(n, lo ?? -Infinity, hi ?? Infinity);
      if (c !== n) warnings.push(`${name}: ${n} is outside ${lo ?? '-'}..${hi ?? '-'}; ${c} was used`);
      return c;
    };
    const oneOf = (name, v, choices, def) => {
      if (v === undefined || v === null) return def;
      if (choices.includes(v)) return v;
      throw new Error(`${name}: "${v}" is not one of ${choices.map((c) => `"${c}"`).join(', ')}`);
    };

    p.pattern = input.pattern ?? d.pattern ?? 'grand';
    if (env.patterns && !env.patterns.includes(p.pattern)) throw new Error(`pattern: "${p.pattern}" is not a pattern. They are ${env.patterns.join(', ')}.`);
    if (input.pace === 'fit') p.pace = 'fit'; else p.pace = clampNum('pace', input.pace, 1, 0.4, 2.5);
    p.fitSeconds = input.fitSeconds === undefined || input.fitSeconds === null ? null : clampNum('fitSeconds', input.fitSeconds, null, 5, 3600);
    p.variation = clampNum('variation', input.variation, 0, 0, 9999, true);
    p.from = input.from === 'camera' || input.from === true ? 'camera' : null;
    p.lead = clampNum('lead', input.lead, 1.6, 0, 10);
    p.plan = input.plan === undefined || input.plan === null ? null : C.system && C.system.cleanPlan ? C.system.cleanPlan(input.plan) : null;
    p.time = input.time === 'now' ? 'now' : input.time === undefined || input.time === null ? null : clampNum('time', input.time, null, 0, 1e7);
    p.start = clampNum('start', input.start, 0, 0, Infinity);
    p.end = input.end === undefined || input.end === null ? null : clampNum('end', input.end, null, 0, Infinity);
    if (p.end !== null && p.end <= p.start) throw new Error(`end (${p.end} s) must come after start (${p.start} s)`);
    p.fps = Math.round(clampNum('fps', input.fps, 30, 10, 240) * 1000) / 1000;

    p.width = input.width === undefined || input.width === null ? null : clampNum('width', input.width, null, 64, 16384, true);
    p.height = input.height === undefined || input.height === null ? null : clampNum('height', input.height, null, 64, 16384, true);
    p.longEdge = clampNum('longEdge', input.longEdge, 1920, 64, 16384, true);
    const size = sizeOf(p, env.view, env.maxSide);
    if (size.shrunk) warnings.push(`the picture was made smaller to ${size.width} x ${size.height}, the most this browser can draw`);
    p.width = size.width; p.height = size.height;

    p.samples = clampNum('samples', input.samples, 8, 1, 512, true);
    p.shutter = clampNum('shutter', input.shutter, 0.5, 0, 1);
    p.quality = oneOf('quality', input.quality, TIERS, 'current');

    p.hud = oneOf('hud', input.hud === false ? 'off' : input.hud === true ? 'full' : input.hud, HUD_MODES, d.hud ?? 'full');
    p.hudStyle = input.hudStyle ?? d.hudStyle ?? 'survey';
    if (env.hudStyles && !env.hudStyles.includes(p.hudStyle)) { warnings.push(`hudStyle: "${p.hudStyle}" is not a style (${env.hudStyles.join(', ')}); survey was used`); p.hudStyle = 'survey'; }
    p.credits = input.credits === undefined ? (d.credits ?? true) : input.credits;
    if (p.credits === true) p.credits = d.credits && typeof d.credits === 'object' ? d.credits : { enabled: true, creator: '', info: [] };
    if (p.credits && typeof p.credits === 'object' && p.credits.enabled === undefined) p.credits = { ...p.credits, enabled: true };
    if (!p.credits || p.credits.enabled === false) p.credits = false;

    let music = input.music === false ? 'off' : input.music ?? d.music ?? 'off';
    if (music !== 'off' && music !== 'auto' && env.tracks && !env.tracks.includes(music)) { warnings.push(`music: "${music}" is not a track (${env.tracks.join(', ')}); the film has no music`); music = 'off'; }
    p.music = music;
    p.volume = clampNum('volume', input.volume, d.volume ?? 0.8, 0, 1);
    p.audioBitrate = input.audioBitrate === undefined ? null : clampNum('audioBitrate', input.audioBitrate, null, 32000, 512000, true);
    p.audioCodec = oneOf('audioCodec', input.audioCodec, ['aac', 'opus', 'none'], null);

    p.format = oneOf('format', input.format, Object.keys(FORMATS), 'h264');
    p.container = oneOf('container', input.container, ['mp4', 'webm', 'mkv'], null);
    p.codec = input.codec === undefined || input.codec === null ? null : String(input.codec);
    p.bitrate = input.bitrate === undefined || input.bitrate === null ? null : clampNum('bitrate', input.bitrate, null, 5e5, 4e8, true);
    p.bitrateMode = oneOf('bitrateMode', input.bitrateMode, ['variable', 'constant'], 'variable');
    p.keyframeInterval = clampNum('keyframeInterval', input.keyframeInterval, 2, 0.25, 30);
    p.hardware = oneOf('hardware', input.hardware, ['no-preference', 'prefer-hardware', 'prefer-software'], 'no-preference');
    p.filename = input.filename === undefined || input.filename === null ? null : String(input.filename);
    p.onProgress = typeof input.onProgress === 'function' ? input.onProgress : null;
    p.signal = input.signal || null;

    // what the format and the container leave of each other
    const f = FORMATS[p.format];
    p.videoCodec = p.codec ? (/^avc|^h264/i.test(p.codec) ? 'avc' : /^hvc|^hev|^h265/i.test(p.codec) ? 'hevc' : /^vp09|^vp9/i.test(p.codec) ? 'vp9' : /^vp8/i.test(p.codec) ? 'vp8' : /^av01|^av1/i.test(p.codec) ? 'av1' : f.video) : f.video;
    p.containerId = p.container || (p.codec ? (['avc', 'hevc'].includes(p.videoCodec) ? 'mp4' : 'webm') : f.container);
    const carries = WS.cinema.mux ? WS.cinema.mux.carries(p.containerId, p.videoCodec, null) : true;
    if (carries !== true) throw new Error(`${carries}. Choose another container or format.`);
    const wanted = p.audioCodec || (p.containerId === 'mp4' ? 'aac' : p.containerId === 'webm' ? 'opus' : ['avc', 'hevc'].includes(p.videoCodec) ? 'aac' : 'opus');
    if (p.audioCodec !== 'none' && WS.cinema.mux) {
      const ok = WS.cinema.mux.carries(p.containerId, p.videoCodec, wanted);
      if (ok !== true) throw new Error(`${ok}. Choose another audio codec.`);
    }
    p.audioCodec = p.audioCodec === 'none' ? 'none' : wanted;
    if (p.audioCodec === 'none') p.music = 'off';
    if (p.audioBitrate === null) p.audioBitrate = p.audioCodec === 'opus' ? 128000 : 192000;
    p.bitrate = p.bitrate ?? Math.max(1e6, Math.min(240e6, Math.round(p.width * p.height * p.fps * 0.1)));
    return { params: p, warnings };
  }

  // ----------------------------------------------------------------------------------------------------------------- helpers
  let channel = null;
  /** give the event loop a turn without waiting for a timer (a hidden page's timers are held to one a second; messages are not) */
  const yieldNow = () => new Promise((resolve) => {
    if (!channel) { channel = new MessageChannel(); }
    channel.port1.onmessage = () => resolve();
    channel.port2.postMessage(0);
  });
  const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };
  const abortError = () => { try { return new DOMException('The render was cancelled.', 'AbortError'); } catch { const e = new Error('The render was cancelled.'); e.name = 'AbortError'; return e; } };
  const bytesOf = (chunk) => { const b = new Uint8Array(chunk.byteLength); chunk.copyTo(b); return b; };
  const descriptionOf = (meta) => { const d = meta && meta.decoderConfig && meta.decoderConfig.description; return d ? new Uint8Array(d instanceof ArrayBuffer ? d : d.buffer ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d) : null; };
  const clock = (s) => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

  /** a video encoder configuration this browser accepts, for the format and the picture; the first of the codec strings that works */
  async function chooseVideoConfig(P) {
    if (typeof VideoEncoder !== 'function') throw new Error('This browser cannot encode video (no WebCodecs). Use Record film, or a Chromium browser.');
    const tried = [];
    const strings = P.codec ? [P.codec] : codecCandidates(P.videoCodec, P.width, P.height, P.fps);
    for (const codec of strings) {
      const config = { codec, width: P.width, height: P.height, bitrate: P.bitrate, framerate: P.fps, bitrateMode: P.bitrateMode, latencyMode: 'quality', hardwareAcceleration: P.hardware };
      if (P.videoCodec === 'avc') config.avc = { format: 'avc' };
      if (P.videoCodec === 'hevc') config.hevc = { format: 'hevc' };
      tried.push(codec);
      try {
        const r = await VideoEncoder.isConfigSupported(config);
        if (r && r.supported) return { ...config, ...(r.config || {}), codec };
      } catch { /* not this one */ }
    }
    throw new Error(`This browser cannot encode ${P.width} x ${P.height} at ${P.fps} fps as ${(FORMATS[P.format] || {}).label || P.format} (${tried.slice(0, 4).join(', ') || 'no codec'}). Try a smaller size, a lower frame rate or another format.`);
  }
  async function chooseAudioConfig(P) {
    if (typeof AudioEncoder !== 'function') return null;
    const codec = P.audioCodec === 'opus' ? 'opus' : 'mp4a.40.2';
    const config = { codec, sampleRate: 48000, numberOfChannels: 2, bitrate: P.audioBitrate };
    try { const r = await AudioEncoder.isConfigSupported(config); return r && r.supported ? { ...config, ...(r.config || {}) } : null; } catch { return null; }
  }

  /**
   * How many samples the audio encoder's output is late against its input: what a decoder produces before the music begins. An AAC
   * encoder has priming that differs from one platform to another, so it is measured: a burst is encoded and decoded again and found.
   */
  async function measureAudioDelay(config) {
    if (typeof AudioDecoder !== 'function') return 2112;
    const chunks = []; let decoderConfig = null, failed = null;
    const enc = new AudioEncoder({ output: (c, m) => { chunks.push(c); if (m && m.decoderConfig && !decoderConfig) decoderConfig = m.decoderConfig; }, error: (e) => { failed = e; } });
    enc.configure(config);
    const n = 48000, at = 20000, data = new Float32Array(n * 2);
    for (let i = 0; i < 480; i++) { const v = Math.sin((i * 2 * Math.PI * 3000) / 48000) * 0.9 * Math.min(1, i / 8); data[at + i] = v; data[n + at + i] = v; }
    enc.encode(new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: n, numberOfChannels: 2, timestamp: 0, data }));
    await enc.flush(); enc.close();
    if (failed || !decoderConfig) return 2112;
    const out = [];
    const dec = new AudioDecoder({ output: (ad) => { const a = new Float32Array(ad.numberOfFrames); ad.copyTo(a, { planeIndex: 0, format: 'f32-planar' }); out.push(a); ad.close(); }, error: (e) => { failed = e; } });
    dec.configure(decoderConfig);
    for (const c of chunks) dec.decode(c);
    await dec.flush(); dec.close();
    if (failed) return 2112;
    const all = new Float32Array(out.reduce((s, a) => s + a.length, 0));
    let o = 0; for (const a of out) { all.set(a, o); o += a.length; }
    let peak = 0; for (const v of all) peak = Math.max(peak, Math.abs(v));
    if (peak < 0.1) return 2112;
    let first = -1; for (let i = 0; i < all.length; i++) if (Math.abs(all[i]) > peak * 0.4) { first = i; break; }
    return first < 0 ? 2112 : clamp(first - at, 0, 4096);
  }

  /** the whole film's music, rendered offline: a stereo AudioBuffer at 48 kHz exactly as long as the film, or null when there is none */
  async function renderMusic(director, P, run, total, warn, state) {
    const A = WS.audio;
    if (!A || !A.supported || P.music === 'off') return null;
    const chosen = A.state.track;
    if (A.state.playing) { state.resume = true; A.stop({ fade: 0.2 }); } // (render() starts it again at the end)
    A.select(P.music);
    const id = A.state.resolved;
    if (!id) { A.select(chosen); return null; }
    const film = run.film, D = film.duration, cp = run.credits;
    const fadeOutSeconds = cp ? WS.cinema.TIMING.CREDITS.musicOut : WS.cinema.TIMING.FILM.fadeOut;
    let buffer = null;
    try {
      buffer = await A.render(id, {
        sampleRate: 48000, seconds: total, seed: A.state.seed, volume: P.volume, fadeIn: 1.2,
        energyCurve: (t) => film.at(clamp(t, 0, D)).energy, fadeOutAt: Math.max(0, total - fadeOutSeconds), fadeOutSeconds,
      });
    } catch (e) { warn(`the music could not be rendered: ${(e && e.message) || e}`); } finally { A.select(chosen); }
    if (!buffer) { warn('the music could not be rendered; the film has none'); return null; }
    return { buffer, id };
  }

  // ----------------------------------------------------------------------------------------------------------------- the render
  let active = null; // one offline render at a time
  const D = C.Director.prototype;

  /** the parameters of a render of a pattern in the world on screen, checked and completed (see RENDER_PARAMS) */
  D.renderParams = function (id, raw = {}) {
    const gl = this.engine.glu && this.engine.glu.gl;
    const view = this.engine.targets ? { width: this.engine.targets.width, height: this.engine.targets.height } : { width: this.engine.canvas.width, height: this.engine.canvas.height };
    const maxSide = gl ? Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), gl.getParameter(gl.MAX_TEXTURE_SIZE), ...gl.getParameter(gl.MAX_VIEWPORT_DIMS)) : 0;
    const audio = WS.audio;
    const env = {
      patterns: C.PATTERNS.filter((x) => this.offers(x.id)).map((x) => x.id), hudStyles: (WS.render.Hud && WS.render.Hud.STYLES || []).map((x) => x.id), tracks: audio && audio.tracks ? audio.tracks.map((x) => x.id) : undefined,
      view, maxSide,
      defaults: { pattern: id || this.pattern, hud: this.hud, hudStyle: this.hudStyle, credits: this.credits, music: audio && audio.state ? audio.state.track : 'off', volume: audio && audio.state ? audio.state.volume : 0.8 },
    };
    return renderParams({ ...raw, pattern: raw.pattern ?? id }, env);
  };

  /**
   * Render a pattern as a film, offline. See the header of this file and RENDER_PARAMS. Resolves with the file and what is known about
   * it; rejects if the render is cancelled or cannot be done. Everything the render changes (the picture size, the director's run, the
   * quality tier, the HUD's clock) is put back, however it ends.
   */
  D.render = async function (id = this.pattern, raw = {}) {
    if (active) throw new Error('A film is already being rendered.');
    const director = this, engine = this.engine, gl = engine.glu.gl;
    if (!engine.instance) throw new Error('There is no world on screen yet.');
    if (engine.suspended || engine.recording) throw new Error('Finish the current export or recording before rendering a film.');
    const { params: P, warnings } = this.renderParams(id, raw);
    const warn = (m) => { warnings.push(m); };
    const t0 = performance.now();
    let last = 0;
    const report = (stage, o = {}) => {
      if (!P.onProgress) return;
      const now = performance.now();
      if (stage === 'render' && now - last < 120 && o.frame < o.frames - 1) return;
      last = now;
      try { P.onProgress({ stage, elapsed: (now - t0) / 1000, ...o }); } catch (e) { WS.reportError('render progress', e); }
    };
    const check = () => { if (P.signal && P.signal.aborted) throw abortError(); };
    const state = { held: null, raised: null, run: null, venc: null, aenc: null, clock: 0, resume: false };
    active = state;

    const keep = engine.quality.id;
    const order = Object.keys(WS.render.QUALITY || {});
    const raise = P.quality !== 'current' && order.indexOf(P.quality) > order.indexOf(keep) ? P.quality : null;
    try {
      report('prepare', { message: 'Preparing', frame: 0, frames: 0, fraction: 0 });
      if (this.run) this.stop('replaced', { restore: true });
      this.release();
      if (raise) { this.emit('quality', raise); state.raised = true; await this.app.setQuality(raise); } // (set first: the tier is put back even if this fails)
      check();

      // wait for the finished world. The engine stays in its live mode for this: the page's own frames draw a half-built world the way the
      // live view does, at the cheap sizes the motion governor picks, and a bake's fence-paced GPU work is tuned to that rhythm (a full-size
      // frame of a half-built world makes every fence slow and the bake crawl). A page that is not on screen has no frames to give; then
      // this renderer makes the same call a frame would, about every 8 ms. The turns in between go to the event loop by message, because
      // a timer is throttled in a hidden page.
      const waitStart = performance.now();
      let beatAt = waitStart, beating = true, lastTick = 0, polls = 0;
      const beat = () => { beatAt = performance.now(); if (beating) requestAnimationFrame(beat); };
      requestAnimationFrame(beat);
      try {
        for (;;) {
          check();
          if (engine.instance && !engine.pending && !engine.creating && engine.instance.isComplete()) break;
          const now = performance.now();
          if (now - waitStart > 600000) throw new Error('The world is still generating. Try again in a moment.');
          const framesComeByThemselves = now - beatAt < 100;
          if (!framesComeByThemselves && now - lastTick >= 8) { lastTick = now; engine.tick(now); }
          if (++polls % (framesComeByThemselves ? 12 : 400) === 0) report('prepare', { message: `Building the world · ${Math.round((((engine.pending || engine.instance) || {}).progress || 0) * 100)} %`, frame: 0, frames: 0, fraction: 0 });
          if (framesComeByThemselves) await new Promise((r) => setTimeout(r, 16)); else await yieldNow();
        }
      } finally { beating = false; }

      // the engine is stepped by this renderer from here on; the page's own frames leave it alone
      state.held = { suspended: engine.suspended, manual: engine.manual, override: engine.sizeOverride, recording: engine.recording };
      engine.suspended = true; engine.manual = true; engine.recording = true;
      let virtual = performance.now();
      state.clock = virtual;
      WS.render.Hud.setClock(() => state.clock);

      // the picture
      engine.sizeOverride = { width: P.width, height: P.height };
      engine.ensureTargets();
      while (gl.getError() !== gl.NO_ERROR && !gl.isContextLost()); // a clean error state
      if (gl.drawingBufferWidth !== P.width || gl.drawingBufferHeight !== P.height) {
        warn(`this browser draws at most ${gl.drawingBufferWidth} x ${gl.drawingBufferHeight}; the film is that size`);
        P.width = even(gl.drawingBufferWidth); P.height = even(gl.drawingBufferHeight);
        engine.sizeOverride = { width: P.width, height: P.height };
        engine.ensureTargets();
      }

      // The world's own clock is the film's too: where the rotation, the clouds and the sea are at the first frame. Left alone it would be
      // wherever the page's animation had got to, and the same render twice would not be the same film. The first step of the film is no step.
      // (A pattern of src/cinema/system-shots.js stages the clock itself, from this time on: where the bodies are is part of its design.)
      const clock0 = P.time === 'now' || (P.time === null && P.from === 'camera') ? engine.time : P.time ?? 0;

      // the film: the director's run, stepped on our clock
      const handle = this.play(P.pattern, { pace: P.pace === 'fit' ? 1 : P.pace, mode: 'film', hud: P.hud, hudStyle: P.hudStyle, credits: P.credits, variation: P.variation, from: P.from || undefined, lead: P.lead, fullQuality: true, time: clock0, plan: P.plan || undefined });
      const run = state.run = handle.run;
      run.offline = true;
      // the moons the film goes by are baked before its first frame (Director.prepare): the engine is stepped by this renderer from here on, so it drives the bake too
      for (let polls = 0; run.prep; polls++) {
        check();
        engine.tick(performance.now(), true);
        if (polls % 60 === 0) report('prepare', { message: `Baking the moons · ${Math.round(((engine.instance || {}).progress || 0) * 100)} %`, frame: 0, frames: 0, fraction: 0 });
        await yieldNow();
      }
      if (P.pace === 'fit') {
        // the pace that makes the pattern and its closing credits as long as the music
        const track = WS.audio && WS.audio.tracks && WS.audio.tracks.find((x) => x.id === (P.music === 'auto' ? WS.audio.state.resolved : P.music));
        const want = (track && track.seconds) || P.fitSeconds;
        if (!want) throw new Error('pace "fit" needs a music track with a length of its own (a file), or fitSeconds.');
        const base = this.describe(P.pattern, 1).seconds;
        const pace = clamp((want - run.tail) / base, 0.4, 2.5);
        const again = C.compile(P.pattern, run.ctx, { pace, variation: P.variation, plan: run.plan, time: run.clock.time, rate: run.clock.rate, ...(P.from ? { from: C.poseFromCamera(run.ctx, this.camera, engine.settings), lead: P.lead } : {}) });
        run.film = again; run.pace = pace; P.pace = pace;
        if (Math.abs(again.duration + run.tail - want) > 2) warn(`the film is ${(again.duration + run.tail).toFixed(1)} s, not ${want.toFixed(1)} s: the pace is limited to 0.4..2.5`);
      }
      const total = run.film.duration + run.tail;
      const startT = Math.min(P.start, total), endT = P.end === null ? total : Math.min(P.end, total);
      if (startT >= endT) throw new Error(`There is nothing to render between ${startT.toFixed(1)} s and ${endT.toFixed(1)} s (the film is ${total.toFixed(1)} s).`);
      const first = Math.floor(startT * P.fps + 1e-6), count = Math.max(1, Math.round(endT * P.fps) - first);
      const frames = count;
      const frameUs = Math.round(1e6 / P.fps);

      // the encoders and the file
      const vconf = await chooseVideoConfig(P);
      const aconf = P.audioCodec === 'none' ? null : await chooseAudioConfig(P);
      if (P.audioCodec !== 'none' && !aconf && P.music !== 'off') warn(`this browser cannot encode ${P.audioCodec === 'opus' ? 'Opus' : 'AAC'}; the film has no music`);
      const muxer = WS.cinema.mux.create(P.containerId, {
        width: P.width, height: P.height, fps: P.fps,
        video: { codec: P.videoCodec, description: null },
        audio: aconf && P.music !== 'off' ? { codec: P.audioCodec === 'opus' ? 'opus' : 'aac', sampleRate: 48000, channels: 2, description: null, priming: 0 } : undefined,
      });
      let encodeError = null, vbytes = 0;
      const venc = state.venc = new VideoEncoder({
        output: (chunk, meta) => {
          const d = descriptionOf(meta);
          if (d && !muxer.o.video.description) muxer.o.video.description = d;
          const b = bytesOf(chunk); vbytes += b.length;
          muxer.addVideo(b, chunk.timestamp, chunk.duration || frameUs, chunk.type === 'key');
        },
        error: (e) => { encodeError = e; },
      });
      venc.configure(vconf);

      // the music: rendered whole (it is quicker than real time), cut to the range, then encoded as the film goes
      let music = null, audioPriming = 0, audioFed = 0, audioSamples = 0, aenc = null, planar = null;
      if (!aconf || P.music === 'off') muxer.o.audio = undefined;
      if (aconf && P.music !== 'off') {
        report('audio', { message: 'Rendering the music', frame: 0, frames, fraction: 0 });
        music = await renderMusic(director, P, run, total, warn, state);
        check();
        if (!music) muxer.o.audio = undefined; // no sound after all: the file has no audio track
        if (music) {
          audioPriming = P.audioCodec === 'opus' ? 312 : await measureAudioDelay(aconf);
          if (muxer.o.audio) muxer.o.audio.priming = audioPriming;
          const sr = 48000, from = Math.round((first / P.fps) * sr), to = Math.min(music.buffer.length, from + Math.round((frames / P.fps) * sr));
          audioSamples = Math.max(0, to - from);
          planar = [music.buffer.getChannelData(0).subarray(from, to), (music.buffer.numberOfChannels > 1 ? music.buffer.getChannelData(1) : music.buffer.getChannelData(0)).subarray(from, to)];
          aenc = state.aenc = new AudioEncoder({
            output: (chunk, meta) => {
              const d = descriptionOf(meta);
              if (d && muxer.o.audio && !muxer.o.audio.description) {
                muxer.o.audio.description = d;
                if (P.audioCodec === 'opus' && d.length >= 12) muxer.o.audio.priming = d[10] | (d[11] << 8); // the pre-skip the encoder reports
              }
              muxer.addAudio(bytesOf(chunk), chunk.timestamp, chunk.duration || 20000);
            },
            error: (e) => { encodeError = e; },
          });
          aenc.configure(aconf);
        }
      }
      const feedAudio = (untilSeconds) => {
        if (!aenc || !planar) return;
        const sr = 48000, block = 4800;
        const target = Math.min(audioSamples, Math.round(untilSeconds * sr));
        while (audioFed < target) {
          const n = Math.min(block, audioSamples - audioFed);
          const data = new Float32Array(n * 2);
          data.set(planar[0].subarray(audioFed, audioFed + n), 0);
          data.set(planar[1].subarray(audioFed, audioFed + n), n);
          aenc.encode(new AudioData({ format: 'f32-planar', sampleRate: sr, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((audioFed * 1e6) / sr), data }));
          audioFed += n;
        }
      };

      // ---- the frames
      const dtMs = 1000 / P.fps, keyEvery = Math.max(1, Math.round(P.keyframeInterval * P.fps));
      const base = virtual;
      state.time = engine.time;
      const start0 = run.film.time0 ?? clock0;                  // a system pattern's own start, else the clock asked for
      engine.time = start0;
      engine.last = base;
      const samples = P.samples, shutter = P.shutter;
      let rendered = 0, slowest = 0, started = performance.now();
      for (let i = 0; i < first + frames; i++) {
        check();
        if (encodeError) throw new Error(`The video encoder stopped: ${(encodeError && encodeError.message) || encodeError}`);
        if (this.run !== run) throw new Error('The world on screen was changed during the render, so the film cannot go on. Start it again.'); // worldChanged() ends a film's run
        state.clock = base + i * dtMs;
        this.step(state.clock);              // the camera, the star, the fade, the HUD and the credits for the film time of this frame
        engine.tick(state.clock, true);       // the world's time, its queue, its renderer and the camera
        if (i < first) continue;
        const k = i - first, tFrame = i / P.fps, timeFrame = engine.time;
        const pose = shutter > 0 && samples > 1 ? (s) => {
          const n = ((i * samples + s) % 4093) + 1;
          const off = ((halton(n, 5) - 0.5) * shutter) / P.fps;
          director.poseAtTime(run, tFrame + off);
          engine.time = timeFrame + off * engine.settings.timeScale;
        } : null;
        const frameStart = performance.now();
        engine.renderOffline({ samples, index: i, dt: 1 / P.fps, pose });
        engine.time = timeFrame;
        if (pose) director.poseAtTime(run, tFrame);
        if (k === 0 && gl.getError() === gl.OUT_OF_MEMORY) throw new Error('Not enough GPU memory for this size and quality. Choose a smaller picture or fewer samples.');
        if (gl.isContextLost()) throw new Error('The graphics context was lost while rendering. Choose a smaller picture or fewer samples.');
        // the finished picture is on the canvas now: take it in the same task as it was drawn
        const vf = new VideoFrame(engine.canvas, { timestamp: Math.round((k * 1e6) / P.fps), duration: frameUs });
        venc.encode(vf, { keyFrame: k % keyEvery === 0 });
        vf.close();
        rendered++;
        slowest = Math.max(slowest, performance.now() - frameStart);
        feedAudio((k + 1) / P.fps + 0.5);
        muxer.flush(((k - 2 * P.fps) / P.fps)); // the oldest seconds go to the file's pieces
        while (venc.encodeQueueSize > 6) await yieldNow();
        const elapsed = (performance.now() - started) / 1000, per = elapsed / rendered;
        report('render', { frame: k, frames, fraction: (k + 1) / frames, eta: per * (frames - k - 1), secondsPerFrame: per, bytes: vbytes, message: `Frame ${k + 1} of ${frames}` });
        await yieldNow();
      }

      // ---- finish
      report('finish', { frame: frames, frames, fraction: 1, message: 'Writing the file' });
      feedAudio(Infinity);
      await venc.flush();
      if (aenc) await aenc.flush();
      if (encodeError) throw new Error(`The encoder stopped: ${(encodeError && encodeError.message) || encodeError}`);
      const blob = muxer.finish();
      const ext = WS.cinema.mux.extension(P.containerId);
      const name = P.filename ? (/\.\w{2,4}$/.test(P.filename) ? P.filename : `${P.filename}.${ext}`) : `worldsmith_${this.app.type}_${this.app.seed}_${P.pattern}.${ext}`;
      const result = {
        blob, filename: name, mimeType: muxer.mimeType, width: P.width, height: P.height, fps: P.fps, frames, duration: frames / P.fps, samples, shutter,
        format: P.format, container: P.containerId, codec: vconf.codec, bitrate: P.bitrate, bytes: blob.size, pattern: P.pattern, pace: P.pace, variation: P.variation,
        music: music ? music.id : null, musicRequested: P.music !== 'off', audio: music ? { codec: P.audioCodec, bitrate: P.audioBitrate, priming: audioPriming, seconds: audioSamples / 48000 } : null,
        credits: !!P.credits, hud: P.hud, hudStyle: P.hudStyle, start: first / P.fps, time: start0, filmSeconds: total, seconds: (performance.now() - t0) / 1000, slowestFrame: slowest / 1000,
        reason: 'end', interrupted: false, warnings, params: { ...P, onProgress: undefined, signal: undefined },
      };
      report('done', { frame: frames, frames, fraction: 1, bytes: blob.size, message: `Done in ${clock(result.seconds)}` });
      return result;
    } finally {
      // everything the render changed, put back
      try { if (state.venc && state.venc.state !== 'closed') state.venc.close(); } catch { /* closed */ }
      try { if (state.aenc && state.aenc.state !== 'closed') state.aenc.close(); } catch { /* closed */ }
      WS.render.Hud.setClock(null);
      if (this.run) this.stop('end', { restore: true });
      if (state.held) { engine.sizeOverride = state.held.override; engine.manual = state.held.manual; engine.suspended = state.held.suspended; engine.recording = state.held.recording; }
      if (state.time !== undefined) { engine.time = state.time; engine.last = 0; } // the page's own animation goes on from where it was
      if (engine.credits) engine.credits.hide();
      if (state.resume) Promise.resolve(WS.audio.play()).catch((e) => WS.reportError('music', e)); // the music that was playing before
      if (state.raised) { this.emit('quality', null); try { await this.app.setQuality(keep); } catch (e) { WS.reportError('render quality', e); } }
      engine.invalidate();
      active = null;
    }
  };

  /**
   * A rough time for a render: a few samples are timed at the output size (the engine is held for a moment), and the frames of the film are
   * counted. {frames, filmSeconds, perSample (ms), seconds}. Close views and the dive cost more than the view that is timed, so it is a guide.
   */
  D.estimateRender = async function (id = this.pattern, raw = {}) {
    if (active) throw new Error('A film is being rendered.');
    const engine = this.engine, gl = engine.glu.gl;
    if (!engine.instance) throw new Error('There is no world on screen yet.');
    if (engine.suspended || engine.recording) throw new Error('Finish the current export or recording first.');
    const { params: P } = this.renderParams(id, raw);
    const pace = P.pace === 'fit' ? 1 : P.pace;
    const film = C.compile(P.pattern, this.context(), { pace, variation: P.variation, plan: P.plan || this.plan });
    const total = film.duration + this.tail('film', P.credits);
    const from = Math.min(P.start, total), to = P.end === null ? total : Math.min(P.end, total);
    const frames = Math.max(1, Math.round(to * P.fps) - Math.floor(from * P.fps + 1e-6));
    const held = { suspended: engine.suspended, manual: engine.manual, override: engine.sizeOverride };
    engine.suspended = true; engine.manual = true;
    try {
      engine.sizeOverride = { width: P.width, height: P.height };
      engine.ensureTargets();
      engine.renderOffline({ samples: 2, index: 0 });  // the first draw pays for the targets and the shaders
      gl.finish();
      const n = 4, t0 = performance.now();
      engine.renderOffline({ samples: n, index: 1 });
      gl.finish();
      const perSample = (performance.now() - t0) / n;
      const perFrame = P.samples * perSample + 8 + (P.width * P.height) / 1.5e6; // draws, then a few milliseconds of reading back and encoding
      return { frames, filmSeconds: to - from, perSample, seconds: (frames * perFrame) / 1000 * 1.08 + 8 };
    } finally {
      engine.sizeOverride = held.override; engine.manual = held.manual; engine.suspended = held.suspended;
      engine.invalidate();
    }
  };

  C._render = { chooseVideoConfig, chooseAudioConfig, measureAudioDelay, yieldNow, halton }; // for the tools that check the pieces
  C.RENDER_PARAMS = RENDER_PARAMS;
  C.RENDER_FORMATS = FORMATS;
  C.renderParams = renderParams;
  C.codecCandidates = codecCandidates;
  C.renderHelp = () => RENDER_PARAMS.map((p) => `${p.name} (${p.type}${p.default !== null && p.default !== undefined ? `, default ${p.default}` : ''}): ${p.doc}`).join('\n');
})();
