// Export: stills at any resolution, planet maps (equirectangular or cube faces) reprojected on the GPU and written
// with our own PNG (8/16 bit) and Radiance HDR encoders into a ZIP, spec JSON copy/download/import, compact world
// files, share links. Everything that comes from a file or a URL is sanitized before it reaches a spec.
//
// Map entries come from instance.getMaps(): {name, texture, kind: 'color'|'data'|'height'|'normal'}. Optional
// extras honoured here: colorSpace: 'srgb' (an 8-bit colour map that already stores encoded values), warp:
// 'quadratic' (cube looked up through the quadratic warp instead of the plain direction), label, units.
(function () {
  'use strict';
  const WS = window.WS;
  const UI = WS.ui;

  let activeRecording = null; // the one video recording in progress, if any

  // ------------------------------------------------------------------ binary writers
  const CRC_TABLE = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  function crc32(bytes, crc = 0) {
    let c = (crc ^ 0xffffffff) >>> 0;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  const utf8 = new TextEncoder();
  /** a finished file: blob plus the crc/size a ZIP directory needs */
  function fileFrom(parts, type) {
    let crc = 0, size = 0;
    for (const p of parts) { crc = crc32(p, crc); size += p.length; }
    return { blob: new Blob(parts, { type }), crc, size };
  }
  function chunk(type, data) {
    const head = new Uint8Array(8), tail = new Uint8Array(4);
    new DataView(head.buffer).setUint32(0, data.length);
    for (let i = 0; i < 4; i++) head[4 + i] = type.charCodeAt(i);
    new DataView(tail.buffer).setUint32(0, crc32(data, crc32(head.subarray(4))));
    return [head, data, tail];
  }

  /** streaming PNG encoder: feed rows top to bottom (16-bit samples big-endian), Paeth filtered, zlib via CompressionStream */
  class PNGWriter {
    constructor({ width, height, channels = 3, depth = 8, srgb = false, text = {} }) {
      if (typeof CompressionStream !== 'function') throw new Error('This browser lacks CompressionStream (needed to write PNG files).');
      this.bpp = channels * (depth / 8);
      this.stride = width * this.bpp;
      this.height = height;
      this.rows = 0;
      this.previous = new Uint8Array(this.stride);
      const ihdr = new Uint8Array(13), v = new DataView(ihdr.buffer);
      v.setUint32(0, width);
      v.setUint32(4, height);
      ihdr[8] = depth;
      ihdr[9] = { 1: 0, 2: 4, 3: 2, 4: 6 }[channels];
      this.parts = [];
      this.crc = 0; // of the whole file, kept up to date for the ZIP directory
      this.size = 0;
      this.add([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), ...chunk('IHDR', ihdr)]);
      if (srgb) this.add(chunk('sRGB', new Uint8Array([0])));
      for (const [k, value] of Object.entries(text)) {
        const latin = `${k}\0${String(value).replace(/[^\x20-\x7e]/g, '?')}`;
        this.add(chunk('tEXt', Uint8Array.from(latin, (c) => c.charCodeAt(0))));
      }
      const zip = new CompressionStream('deflate');
      this.writer = zip.writable.getWriter();
      this.drained = this.drain(zip.readable.getReader());
      this.drained.catch(() => {}); // reported by finish(); an abandoned writer must not raise on its own
    }
    add(parts) {
      for (const p of parts) { this.parts.push(p); this.crc = crc32(p, this.crc); this.size += p.length; }
    }
    /** compressed output becomes a run of IDAT chunks as it arrives, so no step ever hashes the whole image */
    async drain(reader) {
      let held = [], n = 0;
      const emit = () => {
        if (!n) return;
        const data = new Uint8Array(n);
        let o = 0;
        for (const piece of held) { data.set(piece, o); o += piece.length; }
        held = [];
        n = 0;
        this.add(chunk('IDAT', data));
      };
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        held.push(value);
        n += value.length;
        if (n >= 1 << 18) emit();
      }
      emit();
    }
    abort() {
      this.writer.abort().catch(() => {});
    }
    async write(data) {
      const { stride, bpp, previous } = this;
      const n = data.length / stride;
      const out = new Uint8Array(n * (stride + 1));
      for (let y = 0; y < n; y++) {
        const src = y * stride, dst = y * (stride + 1) + 1;
        const up = y ? data : previous, u = y ? src - stride : 0;
        out[dst - 1] = 4;
        for (let x = 0; x < stride; x++) {
          const a = x >= bpp ? data[src + x - bpp] : 0, b = up[u + x], c = x >= bpp ? up[u + x - bpp] : 0;
          let pa = b - c, pb = a - c, pc = pa + pb;
          if (pa < 0) pa = -pa;
          if (pb < 0) pb = -pb;
          if (pc < 0) pc = -pc;
          out[dst + x] = data[src + x] - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
        }
      }
      previous.set(data.subarray((n - 1) * stride, n * stride));
      this.rows += n;
      await this.writer.write(out);
    }
    /** -> {blob, crc, size} */
    async finish() {
      if (this.rows !== this.height) throw new Error(`PNG got ${this.rows} of ${this.height} rows`);
      await this.writer.close();
      await this.drained;
      this.add(chunk('IEND', new Uint8Array(0)));
      return { blob: new Blob(this.parts, { type: 'image/png' }), crc: this.crc, size: this.size };
    }
  }

  /** Radiance .hdr (RGBE, run-length encoded) from RGBA float rows */
  class HDRWriter {
    constructor({ width, height, comment = 'Worldsmith' }) {
      this.width = width;
      this.height = height;
      this.rows = 0;
      this.parts = [utf8.encode(`#?RADIANCE\n# ${comment}\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`)];
    }
    async write(rgba) {
      const w = this.width, n = rgba.length / (w * 4), rle = w >= 8 && w <= 32767;
      const buf = new Uint8Array(n * (4 + 4 * (w + Math.ceil(w / 128) + 2)));
      const line = new Uint8Array(w * 4);
      let o = 0;
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const r = rgba[i] > 0 ? rgba[i] : 0, g = rgba[i + 1] > 0 ? rgba[i + 1] : 0, b = rgba[i + 2] > 0 ? rgba[i + 2] : 0;
          const m = Math.max(r, g, b);
          if (!(m > 1e-32) || !Number.isFinite(m)) { line[x] = line[w + x] = line[2 * w + x] = line[3 * w + x] = 0; continue; }
          let e = Math.floor(Math.log2(m)) + 1;
          if (m / 2 ** e >= 1) e++;
          e = Math.max(-127, Math.min(127, e));
          const k = 256 / 2 ** e;
          line[x] = Math.min(255, r * k); line[w + x] = Math.min(255, g * k); line[2 * w + x] = Math.min(255, b * k); line[3 * w + x] = e + 128;
        }
        if (!rle) { for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) buf[o++] = line[c * w + x]; continue; }
        buf[o++] = 2; buf[o++] = 2; buf[o++] = w >> 8; buf[o++] = w & 255;
        for (let c = 0; c < 4; c++) {
          const d = line.subarray(c * w, (c + 1) * w);
          let i = 0;
          while (i < w) {
            let run = 1;
            while (i + run < w && run < 127 && d[i + run] === d[i]) run++;
            if (run >= 4) { buf[o++] = 128 + run; buf[o++] = d[i]; i += run; continue; }
            const start = i;
            i += run;
            while (i < w && i - start < 128 && !(i + 3 < w && d[i] === d[i + 1] && d[i] === d[i + 2] && d[i] === d[i + 3])) i++;
            buf[o++] = i - start;
            buf.set(d.subarray(start, i), o);
            o += i - start;
          }
        }
      }
      this.parts.push(buf.slice(0, o));
      this.rows += n;
    }
    abort() {}
    async finish() {
      if (this.rows !== this.height) throw new Error(`HDR got ${this.rows} of ${this.height} rows`);
      return fileFrom(this.parts, 'image/vnd.radiance');
    }
  }

  /** store-only ZIP (the images are already compressed). entries: [{name, blob, crc, size}] */
  function zipBlob(entries) {
    const body = [], directory = [];
    const date = ((2026 - 1980) << 9) | (1 << 5) | 1; // fixed stamp: identical input gives identical archives
    let offset = 0;
    for (const e of entries) {
      const name = utf8.encode(e.name);
      const local = new Uint8Array(30 + name.length), l = new DataView(local.buffer);
      l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); l.setUint16(6, 0x0800, true); l.setUint16(12, date, true);
      l.setUint32(14, e.crc, true); l.setUint32(18, e.size, true); l.setUint32(22, e.size, true); l.setUint16(26, name.length, true);
      local.set(name, 30);
      const central = new Uint8Array(46 + name.length), c = new DataView(central.buffer);
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(14, date, true);
      c.setUint32(16, e.crc, true); c.setUint32(20, e.size, true); c.setUint32(24, e.size, true); c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
      central.set(name, 46);
      body.push(local, e.blob);
      directory.push(central);
      offset += local.length + e.size;
    }
    if (offset > 0xffffffff - 65536) throw new Error('The archive would exceed 4 GB; export fewer maps or a lower resolution.');
    const end = new Uint8Array(22), v = new DataView(end.buffer);
    v.setUint32(0, 0x06054b50, true); v.setUint16(8, entries.length, true); v.setUint16(10, entries.length, true);
    v.setUint32(12, directory.reduce((n, d) => n + d.length, 0), true); v.setUint32(16, offset, true);
    return new Blob([...body, ...directory, end], { type: 'application/zip' });
  }

  // ------------------------------------------------------------------ helpers
  function save(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  }
  /** next animation frame, with a timer fallback so background tabs keep going */
  const nextFrame = () => new Promise((resolve) => {
    let done = false;
    const go = () => { if (!done) { done = true; resolve(); } };
    requestAnimationFrame(go);
    setTimeout(go, 100);
  });
  const breathe = () => new Promise((resolve) => setTimeout(resolve, 0));
  function checkAbort(signal) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  }
  async function gpuIdle(gl) {
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    try {
      for (let i = 0; i < 900; i++) {
        await nextFrame();
        if (!sync || gl.isContextLost() || gl.clientWaitSync(sync, 0, 0) !== gl.TIMEOUT_EXPIRED) return;
      }
    } finally { gl.deleteSync(sync); }
  }
  async function whenComplete(engine, signal) {
    for (let i = 0; i < 3000; i++) {
      checkAbort(signal);
      if (engine.instance && !engine.pending && engine.instance.isComplete()) return;
      await nextFrame();
    }
    throw new Error('The world is still generating. Try again in a moment.');
  }

  // ------------------------------------------------------------------ stills
  const maxSurface = (gl) => Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), gl.getParameter(gl.MAX_TEXTURE_SIZE), ...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
  const MAX_AREA = 7680 * 4320; // browsers cap the WebGL drawing buffer at about one 8K UHD frame
  /** requested still size, keeping the view's aspect ratio unless both sides are given, clamped to what can render */
  function captureSize(app, { width, height, scale, longEdge } = {}) {
    const e = app.engine;
    const bw = e.targets?.width || e.canvas.width, bh = e.targets?.height || e.canvas.height;
    let w = width, h = height;
    if (longEdge) { const k = longEdge / Math.max(bw, bh); w = bw * k; h = bh * k; } else if (scale) { w = bw * scale; h = bh * scale; } else if (w && !h) h = (w * bh) / bw; else if (h && !w) w = (h * bw) / bh;
    if (!w || !h) return { width: bw, height: bh, native: true };
    const k = Math.min(1, maxSurface(e.glu.gl) / Math.max(w, h), Math.sqrt(MAX_AREA / (w * h)));
    w = Math.max(2, Math.floor(w * k + 1e-6));
    h = Math.max(2, Math.floor(h * k + 1e-6));
    return { width: w, height: h, native: w === bw && h === bh };
  }
  const canvasBlob = (canvas) => new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The browser could not encode the image (it may be too large).'))), 'image/png'));

  let capturing = false;
  /** PNG of the current view. opts: {width, height, longEdge, scale, samples, hud: 'title' | 'full', onProgress, signal} -> {blob, width, height} */
  async function capture(app, opts = {}) {
    const engine = app.engine, hud = engine.hud;
    const mode = opts.hud && opts.hud !== 'off' && hud ? opts.hud : null;
    if (!mode) return captureNow(app, opts);
    // the HUD in its fully revealed state, drawn into the picture like everything else
    const held = { mode: engine.settings.hud, style: engine.settings.hudStyle };
    engine.settings.hud = mode; hud.mode = mode; if (opts.hudStyle) engine.settings.hudStyle = opts.hudStyle; hud.seek?.(Infinity);
    try { return await captureNow(app, opts); } finally { hud.seek?.(null); engine.settings.hud = held.mode; engine.settings.hudStyle = held.style; engine.invalidate(); }
  }
  async function captureNow(app, opts = {}) {
    const engine = app.engine;
    if (!engine.instance) throw new Error('There is no world on screen yet.');
    if (activeRecording) throw new Error('Stop the video recording first.');
    if (capturing) throw new Error('A capture is already running.');
    const size = captureSize(app, opts);
    if (size.native && !opts.samples) { // exactly what is on screen, immediately
      engine.render(false, 0);
      const pending = canvasBlob(engine.canvas);
      return { blob: await pending, width: size.width, height: size.height };
    }
    capturing = true;
    let held = null;
    try {
      await whenComplete(engine, opts.signal);
      const gl = engine.glu.gl;
      held = { suspended: engine.suspended, frozen: engine.frozen, override: engine.sizeOverride };
      engine.suspended = true;
      engine.frozen = true;
      engine.sizeOverride = size.native ? null : { width: size.width, height: size.height };
      const samples = Math.max(1, Math.min(256, opts.samples || engine.quality.aaFrames));
      while (gl.getError() !== gl.NO_ERROR && !gl.isContextLost()); // start from a clean error state
      engine.render(true, 0);
      if (gl.drawingBufferWidth < size.width || gl.drawingBufferHeight < size.height) {
        // a browser with a smaller limit shrank the buffer: render exactly what it allows
        size.width = gl.drawingBufferWidth;
        size.height = gl.drawingBufferHeight;
        engine.sizeOverride = { width: size.width, height: size.height };
        engine.render(true, 0);
      }
      if (gl.getError() === gl.OUT_OF_MEMORY) throw new Error('Not enough GPU memory for this resolution. Choose a smaller size.');
      for (let i = 1; i < samples; i++) {
        await gpuIdle(gl);
        checkAbort(opts.signal);
        if (gl.isContextLost()) throw new Error('The graphics context was lost while rendering. Choose a smaller size.');
        if (i < samples - 1) engine.render(false, 0);
        opts.onProgress?.(i / samples, `Sample ${i + 1} of ${samples}`);
      }
      if (samples > 1) engine.render(false, 0);
      const pending = canvasBlob(engine.canvas); // must be requested in the same task as the last draw
      opts.onProgress?.(1, 'Encoding PNG');
      const blob = await pending;
      return { blob, width: size.width, height: size.height };
    } finally {
      if (held) {
        engine.sizeOverride = held.override;
        engine.frozen = held.frozen;
        engine.suspended = held.suspended;
        engine.invalidate();
      }
      capturing = false;
    }
  }

  // ------------------------------------------------------------------ video
  // The stream is taken from the WebGL canvas itself, never from the page, so the interface can not leak into the
  // recording. The canvas is given a fixed backing size for the duration, which keeps the output resolution stable.
  // `audio` lists the audio codecs the container can carry for the music, best first (WebM and Matroska take Opus, MP4 takes AAC)
  const VIDEO_FORMATS = [
    { id: 'vp9', label: 'WebM · VP9', mime: 'video/webm;codecs=vp9', ext: 'webm', audio: ['opus'], hint: 'Efficient, the usual choice for WebM.' },
    { id: 'vp8', label: 'WebM · VP8', mime: 'video/webm;codecs=vp8', ext: 'webm', audio: ['opus'], hint: 'Older WebM codec, widely supported.' },
    { id: 'av1', label: 'WebM · AV1', mime: 'video/webm;codecs=av01', ext: 'webm', audio: ['opus'], hint: 'Smallest files, but very slow to encode.' },
    { id: 'h264', label: 'MP4 · H.264', mime: 'video/mp4;codecs=avc1.640033', ext: 'mp4', audio: ['mp4a.40.2', 'opus'], hint: 'Plays almost everywhere, including phones and QuickTime.' },
    { id: 'h265', label: 'MP4 · H.265', mime: 'video/mp4;codecs=hvc1.1.6.L93.B0', ext: 'mp4', audio: ['mp4a.40.2', 'opus'], hint: 'HEVC: efficient 4K and 8K on supported Macs and GPUs.' },
    { id: 'mkv', label: 'MKV · VP9', mime: 'video/x-matroska;codecs=vp9', ext: 'mkv', audio: ['opus'], hint: 'Matroska container (Chromium browsers).' },
  ];
  function videoSupported(mime) {
    if (typeof MediaRecorder !== 'function' || typeof MediaRecorder.isTypeSupported !== 'function') return false;
    try { return MediaRecorder.isTypeSupported(mime); } catch { return false; }
  }
  const videoFormats = () => VIDEO_FORMATS.filter((format) => videoSupported(format.mime));
  const videoExtension = (type) => (/mp4/i.test(type) ? 'mp4' : /matroska/i.test(type) ? 'mkv' : 'webm');
  /** H.265 level for this picture rate; higher levels can still carry smaller frames, but lower ones cannot */
  function hevcMime(width, height, fps) {
    const rate = (width || 1920) * (height || 1080) * (fps || 60);
    const level = rate <= 33177600 ? 'L93' : rate <= 66911424 ? 'L120' : rate <= 267386880 ? 'L150' : rate <= 532676096 ? 'L156' : 'L186';
    return `video/mp4;codecs=hvc1.1.6.${level}.B0`;
  }
  /** the same format with its audio codec added, or null when this browser cannot put music in it */
  function withAudio(format) {
    for (const codec of format.audio || []) {
      const mime = `${format.mime},${codec}`;
      if (videoSupported(mime)) return { ...format, mime, audioCodec: codec };
    }
    return null;
  }
  /** the requested format, or the best supported one; opts: {format: id, mimeType: full mime, width, height, fps} */
  function resolveVideoFormat(opts = {}) {
    const all = videoFormats();
    const wanted = opts.format || opts.mimeType;
    if (wanted) {
      const found = all.find((format) => format.id === wanted || format.mime === wanted);
      if (found) {
        if (found.id !== 'h265') return found;
        const mime = hevcMime(opts.width, opts.height, opts.fps);
        if (!videoSupported(mime)) throw new Error(`H.265 is not available at ${opts.width} × ${opts.height} here. Choose WebM · VP9 or AV1.`);
        return { ...found, mime };
      }
      if (opts.mimeType && videoSupported(opts.mimeType)) return { id: 'custom', label: opts.mimeType, mime: opts.mimeType, ext: videoExtension(opts.mimeType), hint: '' };
    }
    return all[0] || null;
  }

  /**
   * Start a real-time recording of the 3D view. Only the canvas is captured: panels, labels and the cursor stay out.
   * opts: {fps=60, width, height, longEdge, bitrate, filename, format: 'vp9'|'vp8'|'av1'|'h264'|'mkv', mimeType, music, hud: 'title' | 'full'}
   * -> {width, height, fps, mimeType, format, music, elapsed, bytes, active, stop({fade}), discard()}
   * The music chosen in WS.audio is recorded with the picture, starting from its beginning with the first frame, unless
   * `music` is false or no track is chosen; `music` in the handle names the track, or is null when the file has no sound.
   * stop() resolves with {blob, filename, duration, width, height, fps, mimeType, format, music, musicRequested}; its optional
   * `fade` is the seconds the music takes to die away inside the file (default 1.5, 0 for none); discard() resolves with null.
   * opts.onError(error) is called when the recording fails while it runs.
   */
  async function startRecording(app, opts = {}) {
    const engine = app.engine;
    if (!engine?.instance) throw new Error('There is no world on screen yet.');
    if (activeRecording) throw new Error('A recording is already running.');
    if (capturing) throw new Error('A capture is already running.');
    if (engine.suspended) throw new Error('Finish the current export before recording.');
    if (typeof engine.canvas.captureStream !== 'function') throw new Error('This browser cannot capture the 3D view as a video stream.');
    const size = captureSize(app, opts);
    const fps = Math.max(1, Math.min(120, Math.round(opts.fps || 60)));
    const format = resolveVideoFormat({ ...opts, width: size.width, height: size.height, fps });
    if (!format) throw new Error('This browser cannot record video (no supported MediaRecorder format).');
    let mimeType = format.mime;
    const bitrate = Math.max(1e6, Math.min(240e6, Math.round(opts.bitrate || size.width * size.height * fps * 0.1)));
    const held = { size: engine.sizeOverride, recording: engine.recording, hud: engine.settings.hud, hudStyle: engine.settings.hudStyle };
    const audio = WS.audio;
    const musicRequested = opts.music !== false && !!audio?.supported && !!audio.state && audio.state.track !== 'off';
    let stream = null, beforeUnload = null, tap = null, music = null;
    try {
      engine.sizeOverride = { width: size.width, height: size.height };
      engine.recording = true;
      engine.invalidate();
      await nextFrame(); // let tick() resize the canvas before the stream is opened
      if (!engine.instance || engine.suspended) throw new Error('The world was not available when the recording started.');
      engine.render(true, 0);
      stream = engine.canvas.captureStream(fps);
      const track = stream.getVideoTracks()[0];
      if (track && 'contentHint' in track) track.contentHint = 'detail';
      if (musicRequested) { // the music starts here, from its beginning, so its first note and the first frame are one moment
        const carried = withAudio(format);
        if (carried) {
          try { tap = await audio.startRecording({ fadeIn: opts.fadeIn }); } catch (e) { WS.reportError('music', e); }
          if (tap?.track) { stream.addTrack(tap.track); mimeType = carried.mime; music = audio.state.resolved || audio.state.track; } else tap = null;
        }
      }
      const chunks = [];
      const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: bitrate, ...(tap ? { audioBitsPerSecond: 192000 } : {}) });
      let bytes = 0, startedAt = performance.now(), stopping = false, discarded = false, settled = false;
      let resolveStop, rejectStop;
      const finished = new Promise((resolve, reject) => { resolveStop = resolve; rejectStop = reject; });
      finished.catch(() => {}); // an encoder error may come before anybody has asked for the result
      beforeUnload = (e) => { e.preventDefault(); e.returnValue = ''; };
      window.addEventListener('beforeunload', beforeUnload);
      const restore = () => {
        window.removeEventListener('beforeunload', beforeUnload);
        activeRecording = null;
        try { tap?.discard?.(); } catch { /* already released */ }
        try { for (const t of stream.getTracks()) t.stop(); } catch { /* already stopped */ }
        engine.sizeOverride = held.size;
        engine.recording = held.recording;
        engine.setFrameBudget?.(0);
        if (opts.hud && opts.hud !== 'off' && engine.hud) { engine.settings.hud = held.hud ?? 'off'; engine.settings.hudStyle = held.hudStyle ?? 'survey'; }
        engine.invalidate();
      };
      const finish = (drop, { fade = 1.5 } = {}) => {
        if (stopping) return finished;
        stopping = true;
        discarded = !!drop;
        const end = () => { if (recorder.state === 'inactive') complete(); else recorder.stop(); };
        // the music dies away inside the file: the recorder keeps running while it does
        if (tap && !drop && fade > 0 && recorder.state !== 'inactive') Promise.resolve(tap.stop(fade)).then(end, end);
        else { if (tap) Promise.resolve(drop ? tap.discard() : tap.stop(0)).catch(() => {}); end(); }
        return finished;
      };
      const complete = () => {
        if (settled) return;
        settled = true;
        const duration = (performance.now() - startedAt) / 1000;
        restore();
        if (discarded) { resolveStop(null); return; }
        const blob = new Blob(chunks, { type: mimeType });
        if (!blob.size) { rejectStop(new Error('The browser produced no video data. Record a little longer or choose a lower resolution.')); return; }
        const base = String(opts.filename || `worldsmith_${app.type}_${app.seed}_${size.width}x${size.height}_${format.id}`).replace(/\.(webm|mp4|mkv)$/i, '');
        resolveStop({
          blob, filename: `${base}.${format.ext || videoExtension(mimeType)}`,
          duration, width: size.width, height: size.height, fps, mimeType, format: format.id, music, musicRequested,
        });
      };
      const fail = (e) => {
        if (settled) return;
        settled = true;
        restore();
        rejectStop(e);
        if (!stopping) opts.onError?.(e); // nobody is waiting: say so now, not when Stop is pressed
      };
      recorder.addEventListener('dataavailable', (e) => {
        if (!e.data || !e.data.size) return;
        chunks.push(e.data);
        bytes += e.data.size;
      });
      recorder.addEventListener('error', (e) => fail(e.error || new Error('The browser could not encode the recording.')));
      recorder.addEventListener('stop', complete);
      recorder.start(500);
      engine.setFrameBudget?.(1000 / fps); // a 30 fps film does not need the 60 fps budget the live view aims at
      if (opts.hud && opts.hud !== 'off' && engine.hud) { engine.settings.hud = opts.hud; if (opts.hudStyle) engine.settings.hudStyle = opts.hudStyle; engine.hud.mode = opts.hud; engine.hud.begin?.(); } // its intro starts with the recording
      activeRecording = {
        width: size.width, height: size.height, fps, mimeType, format: format.id, music, musicRequested,
        get elapsed() { return (performance.now() - startedAt) / 1000; },
        get bytes() { return bytes; },
        get active() { return !stopping; },
        stop: (o) => finish(false, o),
        discard: () => finish(true),
      };
      return activeRecording;
    } catch (e) {
      if (beforeUnload) window.removeEventListener('beforeunload', beforeUnload);
      try { tap?.discard?.(); } catch { /* already released */ }
      try { if (stream) for (const t of stream.getTracks()) t.stop(); } catch { /* already stopped */ }
      engine.sizeOverride = held.size;
      engine.recording = held.recording;
      engine.invalidate();
      throw e;
    }
  }

  // ------------------------------------------------------------------ planet maps
  const FACES = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];
  const isFloat = (format) => /(16f|32f|11b10f|r11f)/.test(format); // gl.js names the packed HDR format r11g11b10f
  const channelCount = (format) => (/^rgba|^srgb8a8|^rgb10a2/.test(format) ? 4 : /^rgb|^r11/.test(format) ? 3 : /^rg/.test(format) ? 2 : 1);
  const title = (s) => String(s).replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());
  const MODES = {
    srgb8: { channels: 3, depth: 8, srgb: true, text: '8-bit sRGB' },
    data8: { channels: 4, depth: 8, text: '8-bit linear RGBA' },
    alpha8: { channels: 1, depth: 8, text: '8-bit linear' },
    height16: { channels: 1, depth: 16, float: true, text: '16-bit grey' },
    normal16: { channels: 3, depth: 16, float: true, text: '16-bit RGB' },
    tangent8: { channels: 3, depth: 8, text: '8-bit, OpenGL +Y' },
    hdr: { float: true, text: 'Radiance HDR, linear' },
    float16: { channels: 4, depth: 16, float: true, text: '16-bit RGBA' }, // signed or multi-channel data, range-mapped
  };
  /** turn renderer map entries into the list of files we can write */
  function planMaps(maps, { family } = {}) {
    const out = [];
    for (const m of Array.isArray(maps) ? maps : []) {
      const tex = m?.texture;
      if (!tex || !tex.handle || tex.disposed) continue;
      const name = String(m.name || `map${out.length}`).replace(/[^\w.-]+/g, '_');
      const kind = m.kind || 'data', format = tex.format || 'rgba8';
      const add = (id, label, file, mode) => out.push({ id, label, file, mode, map: m, source: name });
      const label = m.label || title(name);
      if (kind === 'height') add(name, label, `${name}.png`, 'height16');
      else if (kind === 'normal') {
        if (tex.cube) { add(`${name}:object`, `${label} · object space`, `${name}_object.png`, 'normal16'); add(`${name}:tangent`, `${label} · tangent space`, `${name}_tangent.png`, 'tangent8'); } else add(name, label, `${name}.png`, 'normal16');
      } else if (kind === 'color') {
        add(name, label, isFloat(format) ? `${name}.hdr` : `${name}.png`, isFloat(format) ? 'hdr' : 'srgb8');
        // terrestrial bakes keep roughness in the albedo alpha channel (docs/ARCHITECTURE.md 4.2)
        if (name === 'albedo' && family === 'terrestrial') add('albedo:alpha', 'Roughness (albedo alpha)', 'roughness.png', 'alpha8');
      } else if (isFloat(format)) add(name, label, `${name}.png`, channelCount(format) === 1 ? 'height16' : 'float16'); // data may be signed
      else add(name, label, `${name}.png`, 'data8');
    }
    return out;
  }

  const REPROJECT = `
#include "common"
#include "color"
#include "cube"
#ifdef SOURCE_2D
uniform sampler2D uSrc;
#else
uniform samplerCube uSrc;
#endif
uniform int uProjection;   // 0 equirectangular, 1 cube face
uniform int uFace;
uniform vec2 uSize;        // full output size in pixels
uniform float uRow;        // first output row of this strip
uniform float uSrcSize;    // source face size
uniform int uFilter;       // 0 trilinear, 1 Catmull-Rom (magnification), 2 four-tap supersampling
uniform float uLod;
uniform int uEncode;       // 0 raw, 1 sRGB, 2 raw rgb, 3 object normal, 4 tangent normal, 5 alpha
uniform int uWarp;
out vec4 o;
vec3 direction(vec2 px) {
  if (uProjection == 1) return cubeDir(uFace, px / uSize);
  float lon = (px.x / uSize.x - 0.5) * TAU, lat = (0.5 - px.y / uSize.y) * PI;
  return vec3(cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon));
}
#ifndef SOURCE_2D
vec3 lookup(vec3 d) {
  if (uWarp == 0) return d;
  vec3 p = d / max(max(abs(d.x), abs(d.y)), abs(d.z));
  return sign(p) * (sqrt(1.0 + 3.0 * abs(p)) - 1.0);
}
void faceST(vec3 d, out int face, out vec2 st) {
  vec3 a = abs(d);
  if (a.x >= a.y && a.x >= a.z) { face = d.x > 0.0 ? 0 : 1; st = vec2(d.x > 0.0 ? -d.z : d.z, -d.y) / a.x; }
  else if (a.y >= a.z) { face = d.y > 0.0 ? 2 : 3; st = vec2(d.x, d.y > 0.0 ? d.z : -d.z) / a.y; }
  else { face = d.z > 0.0 ? 4 : 5; st = vec2(d.z > 0.0 ? d.x : -d.x, -d.y) / a.z; }
  st = st * 0.5 + 0.5;
}
vec4 weights(float t) {
  return 0.5 * vec4(((2.0 - t) * t - 1.0) * t, (3.0 * t - 5.0) * t * t + 2.0, ((4.0 - 3.0 * t) * t + 1.0) * t, (t - 1.0) * t * t);
}
vec4 bicubic(vec3 d) {
  int f; vec2 st; faceST(d, f, st);
  vec2 p = st * uSrcSize - 0.5, i = floor(p), t = p - i;
  vec4 wx = weights(t.x), wy = weights(t.y), sum = vec4(0.0);
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
    vec2 q = (i + vec2(float(x) - 0.5, float(y) - 0.5)) / uSrcSize;
    sum += wx[x] * wy[y] * textureLod(uSrc, cubeDir(f, q), 0.0);
  }
  return sum;
}
#endif
void main() {
  vec2 px = vec2(gl_FragCoord.x, gl_FragCoord.y + uRow);
  vec4 v = vec4(0.0);
#ifdef SOURCE_2D
  v = textureLod(uSrc, px / uSize, uLod);
#else
  if (uFilter == 1) v = bicubic(lookup(direction(px)));
  else if (uFilter == 2) {
    const vec2 tap[4] = vec2[4](vec2(-0.375, -0.125), vec2(0.125, -0.375), vec2(0.375, 0.125), vec2(-0.125, 0.375));
    for (int k = 0; k < 4; k++) v += 0.25 * textureLod(uSrc, lookup(direction(px + tap[k])), uLod);
  } else v = textureLod(uSrc, lookup(direction(px)), uLod);
#endif
  if (uEncode == 1) o = vec4(linearToSrgb(clamp(v.rgb, 0.0, 1.0)), 1.0);
  else if (uEncode == 2) o = vec4(v.rgb, 1.0);
  else if (uEncode == 3) o = vec4(normalize(v.xyz * 2.0 - 1.0) * 0.5 + 0.5, 1.0);
  else if (uEncode == 4) {
    vec3 d = direction(px), n = normalize(v.xyz * 2.0 - 1.0);
    float lon = atan(d.x, d.z);
    vec3 east = vec3(cos(lon), 0.0, -sin(lon)), north = cross(d, east);
    o = vec4(vec3(dot(n, east), dot(n, north), dot(n, d)) * 0.5 + 0.5, 1.0);
  } else if (uEncode == 5) o = vec4(vec3(v.a), 1.0);
  else o = v;
}
`;

  /** min/max over every texel (first `channels` channels) of a float texture */
  async function channelRange(glu, tex, signal, channels = 1) {
    if (!isFloat(tex.format)) return [0, 1];
    let lo = Infinity, hi = -Infinity;
    const T = 512;
    for (let face = 0; face < (tex.cube ? 6 : 1); face++) {
      for (let y = 0; y < tex.height; y += T) {
        for (let x = 0; x < tex.width; x += T) {
          const d = glu.readFloat(tex, { face, x, y, width: Math.min(T, tex.width - x), height: Math.min(T, tex.height - y) });
          for (let i = 0; i < d.length; i += 4) for (let c = 0; c < channels; c++) { const v = d[i + c]; if (v < lo && v > -Infinity) lo = v; if (v > hi && v < Infinity) hi = v; }
        }
      }
      checkAbort(signal);
      await breathe();
    }
    if (!(hi > lo)) { lo = Number.isFinite(lo) ? lo : 0; hi = lo + 1; }
    return [lo, hi];
  }

  function toBytes(px, mode, count, range) {
    if (mode === 'data8') return px;
    if (mode === 'alpha8') { const out = new Uint8Array(count); for (let i = 0; i < count; i++) out[i] = px[i * 4]; return out; }
    if (mode === 'srgb8' || mode === 'tangent8') {
      const out = new Uint8Array(count * 3);
      for (let i = 0, j = 0; i < count * 4; i += 4) { out[j++] = px[i]; out[j++] = px[i + 1]; out[j++] = px[i + 2]; }
      return out;
    }
    const channels = mode === 'height16' ? 1 : mode === 'float16' ? 4 : 3;
    const lo = mode === 'normal16' ? 0 : range[0], k = 65535 / (mode === 'normal16' ? 1 : range[1] - range[0]);
    const out = new Uint8Array(count * channels * 2);
    for (let i = 0, j = 0; i < count; i++) {
      for (let c = 0; c < channels; c++) {
        let v = Math.round((px[i * 4 + c] - lo) * k);
        v = v > 65535 ? 65535 : v > 0 ? v : 0;
        out[j++] = v >> 8;
        out[j++] = v & 255;
      }
    }
    return out;
  }

  /** render one output file. projection: 'equirect' | 'cube' (face 0..5) | 'native' (2D textures) */
  async function renderMap(app, item, { projection, width, height, face = 0, range, signal, onProgress }) {
    const glu = app.engine.glu, gl = glu.gl;
    const tex = item.map.texture, mode = MODES[item.mode];
    const flat = !tex.cube;
    const program = WS.core.Passes.screen(glu, REPROJECT, { name: flat ? 'export-copy' : 'export-reproject', defines: { SOURCE_2D: flat } });
    await WS.core.Passes.ready(glu, [program]);
    let filter = 0, lod = 0;
    if (!flat) {
      const ratio = projection === 'equirect' ? (Math.PI * tex.width) / width : tex.width / width; // output pixel / source texel
      if (ratio <= 1.05) filter = item.mode === 'data8' ? 0 : 1;
      else { filter = 2; lod = Math.max(0, Math.log2(ratio) - 0.5); }
    }
    const encode = item.mode === 'srgb8' ? (item.map.colorSpace === 'srgb' ? 2 : 1) : item.mode === 'normal16' ? 3 : item.mode === 'tangent8' ? 4 : item.mode === 'alpha8' ? 5 : item.mode === 'hdr' || item.mode === 'height16' ? 2 : 0;
    const ranged = item.mode === 'height16' || item.mode === 'float16';
    // small strips keep each step (read back, filter, deflate) short enough for the progress bar to stay alive
    const strip = Math.max(1, Math.min(height, Math.floor((mode.float ? 1 << 18 : 1 << 19) / width)));
    const target = glu.texture2D({ width, height: strip, format: mode.float ? 'rgba32f' : 'rgba8', filter: 'nearest' });
    const meta = { Software: `Worldsmith ${WS.VERSION}`, Comment: `${app.spec.name}, ${app.type} seed ${app.seed}, ${item.source}, ${projection}` };
    if (ranged) meta.Range = `value = ${range[0]} + sample / 65535 * ${range[1] - range[0]}`;
    const writer = item.mode === 'hdr' ? new HDRWriter({ width, height, comment: meta.Comment }) : new PNGWriter({ width, height, channels: mode.channels, depth: mode.depth, srgb: mode.srgb, text: meta });
    const pixels = mode.float ? new Float32Array(width * strip * 4) : new Uint8Array(width * strip * 4);
    let finished = false;
    try {
      for (let y = 0; y < height; y += strip) {
        checkAbort(signal);
        if (gl.isContextLost()) throw new Error('The graphics context was lost during the export.');
        const rows = Math.min(strip, height - y);
        glu.framebuffer([target]);
        glu.resetState();
        gl.viewport(0, 0, width, rows);
        program.use().set({ uSrc: tex, uProjection: projection === 'cube' ? 1 : 0, uFace: face, uSize: [width, height], uRow: y, uSrcSize: tex.width, uFilter: filter, uLod: lod, uEncode: encode, uWarp: item.map.warp === 'quadratic' ? 1 : 0 });
        glu.drawFullscreen();
        gl.readPixels(0, 0, width, rows, gl.RGBA, mode.float ? gl.FLOAT : gl.UNSIGNED_BYTE, pixels);
        const view = pixels.subarray(0, width * rows * 4);
        await writer.write(item.mode === 'hdr' ? view : toBytes(view, item.mode, width * rows, range));
        onProgress?.((y + rows) / height);
        await breathe();
      }
      const file = await writer.finish();
      finished = true;
      return file;
    } finally {
      if (!finished) writer.abort();
      target.dispose();
      glu.resetState();
    }
  }

  function getPlan(app) {
    const inst = app.engine.instance;
    if (!inst || typeof inst.getMaps !== 'function') return [];
    try { return planMaps(inst.getMaps(), { family: inst.__spec?.family }); } catch (e) { WS.reportError('getMaps', e); return []; }
  }

  /**
   * opts: {ids?: string[], projection: 'equirect'|'cube', width (equirect), zip (default true), onProgress, signal}
   * -> {blob, filename, files: [names]}
   */
  async function exportMaps(app, opts = {}) {
    const engine = app.engine;
    if (activeRecording) throw new Error('Stop the video recording first.');
    const { projection = 'equirect', signal, onProgress } = opts;
    await whenComplete(engine, signal);
    let plan = getPlan(app);
    if (opts.ids) plan = plan.filter((p) => opts.ids.includes(p.id));
    if (!plan.length) throw new Error('This world provides no texture maps to export.');
    const gl = engine.glu.gl;
    const width = Math.min(opts.width || 4096, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    const held = engine.suspended;
    engine.suspended = true;
    try {
      const base = `worldsmith_${app.type}_${app.seed}`;
      const files = [], manifest = [];
      const jobs = [];
      for (const item of plan) {
        const tex = item.map.texture;
        if (!tex.cube) jobs.push({ item, projection: 'native', width: tex.width, height: tex.height, name: item.file });
        else if (projection === 'cube') for (let f = 0; f < 6; f++) jobs.push({ item, projection, face: f, width: tex.width, height: tex.width, name: item.file.replace(/(\.\w+)$/, `_${FACES[f]}$1`) });
        else jobs.push({ item, projection, width, height: width >> 1, name: item.file });
      }
      const ranges = new Map();
      for (let i = 0; i < jobs.length; i++) {
        const job = jobs[i];
        const label = `${job.item.label}${job.face === undefined ? '' : ` (${FACES[job.face]})`} · ${job.width} × ${job.height}`;
        onProgress?.(i / jobs.length, label);
        let range = null;
        if (job.item.mode === 'height16' || job.item.mode === 'float16') {
          const channels = job.item.mode === 'float16' ? channelCount(job.item.map.texture.format) : 1;
          if (!ranges.has(job.item.id)) ranges.set(job.item.id, await channelRange(engine.glu, job.item.map.texture, signal, channels));
          range = ranges.get(job.item.id);
        }
        const file = await renderMap(app, job.item, { ...job, range, signal, onProgress: (p) => onProgress?.((i + p) / jobs.length, label) });
        files.push({ name: job.name, ...file });
        manifest.push({
          file: job.name, map: job.item.source, kind: job.item.mode === 'alpha8' ? 'roughness' : job.item.map.kind || 'data', encoding: MODES[job.item.mode].text, width: job.width, height: job.height,
          projection: job.projection === 'cube' ? `cube face ${FACES[job.face]}` : job.projection,
          ...(range ? { min: range[0], max: range[1], decode: 'sample / 65535 * (max - min) + min' } : null),
          ...(job.item.map.units ? { units: job.item.map.units } : null),
        });
      }
      if (opts.zip === false && files.length === 1) {
        return { blob: files[0].blob, filename: `${base}_${files[0].name.replace(/(\.\w+)$/, `_${jobs[0].width}$1`)}`, files: [files[0].name] };
      }
      const info = {
        generator: `Worldsmith ${WS.VERSION}`, type: app.type, seed: app.seed, name: app.spec.name,
        conventions: {
          space: 'object space, +Y is the north pole, planet radius 1',
          equirectangular: 'u = 0.5 looks along +Z, u increases eastward (toward +X), the first row is the north pole',
          cubeFaces: 'OpenGL cube map order and orientation (px nx py ny pz nz), first image row is t = 0',
          tangentNormals: 'tangent = east, bitangent = north (OpenGL, +Y up), equirectangular unwrap',
          height: 'terrain units, 0 = sea level; surface radius = 1 + heightScale * height (liquid surfaces at 0)',
        },
        heightScale: app.spec.terrain?.heightScale ?? null,
        seaLevelAtZero: !!app.spec.ocean?.enabled,
        maps: manifest,
      };
      for (const [name, value] of [['metadata.json', info], ['spec.json', app.spec]]) files.push({ name, ...fileFrom([utf8.encode(JSON.stringify(value, null, 2))], 'application/json') });
      onProgress?.(1, 'Packing archive');
      return { blob: zipBlob(files.map((f) => ({ ...f, name: `${base}/${f.name}` }))), filename: `${base}_${projection === 'cube' ? 'cubemaps' : `equirect_${width}`}.zip`, files: files.map((f) => f.name) };
    } finally {
      engine.suspended = held;
      engine.invalidate();
    }
  }

  // ------------------------------------------------------------------ spec, share links, import
  const specJSON = (app) => JSON.stringify(app.spec, null, 2);
  /** untrusted overrides (URL, file, saved world) never reach a spec without this */
  const clean = (v) => (WS.controls?.sanitize ? WS.controls.sanitize(v) : {});
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* fall back below */ }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;left:-9999px;top:0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
  /** camera, star light, exposure and quality as the URL params main.js understands (degrees/units) */
  function worldView(app) {
    const e = app.engine || {}, deg = 180 / Math.PI, r = (v, n) => +v.toFixed(n), out = {};
    const cam = e.camera?.goal;
    if (cam && Number.isFinite(cam.yaw) && Number.isFinite(cam.pitch) && Number.isFinite(cam.distance)) {
      out.yaw = r(((((cam.yaw * deg + 180) % 360) + 360) % 360) - 180, 2);
      out.pitch = r(cam.pitch * deg, 2);
      out.dist = r(cam.distance, 3);
      if (Number.isFinite(e.camera.fov) && Math.abs(e.camera.fov - (e.camera.config?.fov ?? e.camera.fov)) > 0.01) out.fov = r(e.camera.fov, 2);
    }
    const s = e.settings || {};
    if (s.sunAzimuth !== null && s.sunAzimuth !== undefined && Number.isFinite(+s.sunAzimuth)) out.az = r(+s.sunAzimuth, 1);
    if (s.sunElevation !== null && s.sunElevation !== undefined && Number.isFinite(+s.sunElevation)) out.el = r(+s.sunElevation, 1);
    if (Number.isFinite(+s.exposure) && Math.abs(+s.exposure - 1) > 0.004) out.exposure = r(+s.exposure, 3);
    if (e.quality?.id && e.quality.id !== 'high') out.q = e.quality.id;
    return out;
  }
  /** link base for copying: a hosted page keeps its public URL; a local file must never leak the user's path */
  function linkBase() {
    // file:// pages have no public origin.  Return just the fragment (no path at all); it can be appended to any
    // copy of the app, and it still reopens the same world once the page is served from somewhere shareable.
    if (location.protocol === 'file:' || location.href.startsWith('file:')) return '';
    return location.href.split('#')[0].split('?')[0];
  }
  /** link that reopens this world; view: also camera, star light and exposure */
  function shareURL(app, { view = true } = {}) {
    const p = new URLSearchParams({ type: app.type, seed: String(app.seed) });
    const o = clean(app.overrides);
    if (Object.keys(o).length) p.set('o', JSON.stringify(o));
    if (app.engine?.quality?.id && app.engine.quality.id !== 'high') p.set('q', app.engine.quality.id);
    if (view) for (const [k, v] of Object.entries(worldView(app))) p.set(k, String(v));
    return `${linkBase()}#${p}`;
  }
  /** the compact, portable form of a world (the full spec stays available separately) */
  function worldFile(app) {
    return { app: 'worldsmith', version: 1, type: app.type, seed: app.seed >>> 0, overrides: clean(app.overrides), view: worldView(app) };
  }
  const worldJSON = (app) => JSON.stringify(worldFile(app), null, 2);
  /** link for a saved world, without touching the app or the current view */
  function savedURL(world) {
    const p = new URLSearchParams({ type: world.type, seed: String(world.seed >>> 0) });
    const o = clean(world.overrides);
    if (Object.keys(o).length) p.set('o', JSON.stringify(o));
    for (const [k, v] of Object.entries(clean(world.view))) if (v !== undefined && v !== null) p.set(k, String(v));
    return `${linkBase()}#${p}`;
  }
  /** place the camera after the new world is shown (engine.promote resets it on 'shown') */
  function applyView(app, view, type = app.type) {
    if (!view || typeof view !== 'object' || !app.engine) return;
    const e = app.engine, num = (v) => (v === undefined || v === null || v === '' || !Number.isFinite(+v) ? undefined : +v);
    app.setSetting?.('sunAzimuth', num(view.az) ?? null);
    app.setSetting?.('sunElevation', num(view.el) ?? null);
    app.setSetting?.('exposure', num(view.exposure) ?? 1);
    const cam = {}, yaw = num(view.yaw), pitch = num(view.pitch), dist = num(view.dist), fov = num(view.fov);
    if (yaw !== undefined) cam.yaw = yaw * Math.PI / 180;
    if (pitch !== undefined) cam.pitch = pitch * Math.PI / 180;
    if (dist !== undefined) cam.distance = dist;
    if (fov !== undefined) cam.fov = fov;
    if (!Object.keys(cam).length) return;
    const off = e.on?.('shown', (spec) => {
      if (type && spec?.typeId && spec.typeId !== type) return; // a previous world may still be promoted
      e.camera?.place?.(cam);
      off();
    });
  }
  /** show a sanitized world record: preset, spec, world file or saved world all go through here */
  function loadWorld(app, world) {
    if (!world || typeof world !== 'object') throw new Error('There is no world to load.');
    const type = WS.gen.type(world.type);
    if (!type) throw new Error(`Unknown world type "${world.type}".`);
    const seed = Number.isFinite(+world.seed) ? +world.seed >>> 0 : WS.core?.rng?.hashString(String(world.seed)) >>> 0;
    const overrides = clean(world.overrides), view = clean(world.view);
    // quality is sampled by renderers at construction time, so it must be set before show() starts the bake.  A file may ask for no
    // more than Ultra (Max's 6144 px cube maps can bring a modest machine down); a viewer who chose Max stays there.
    const q = view.q === 'max' && app.engine?.quality?.id !== 'max' ? 'ultra' : view.q;
    if (q && WS.render?.QUALITY?.[q] && app.engine?.quality?.id !== q) app.engine?.setQuality?.(q);
    const result = app.show(type.id, seed, overrides, { keepCamera: type.id === app.type && !Object.keys(view).length });
    // show() emits 'spec' synchronously and the UI clears a hand-set star on a type change; the saved
    // lighting, exposure and camera are applied afterwards
    if (Object.keys(view).length) applyView(app, view, type.id);
    return result;
  }
  const isPlain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
  /** the overrides that turn `base` into `full` */
  function diffSpec(base, full, top = true) {
    const out = {};
    for (const [k, v] of Object.entries(full)) {
      if (top && ['version', 'typeId', 'typeName', 'category', 'description', 'family', 'seed'].includes(k)) continue;
      const b = base?.[k];
      if (isPlain(v) && isPlain(b)) { const d = diffSpec(b, v, false); if (Object.keys(d).length) out[k] = d; } else if (JSON.stringify(v) !== JSON.stringify(b)) out[k] = v;
    }
    return out;
  }
  /** accepts a world file, a full spec, {type, seed, overrides} or a bare overrides object */
  function interpretImport(app, text) {
    let obj;
    try { obj = JSON.parse(text); } catch (e) { throw new Error(`That is not valid JSON. ${e.message}`); }
    if (!isPlain(obj)) throw new Error('Expected a JSON object.');
    const seedOf = (raw) => raw === undefined ? app.seed : Number.isFinite(+raw) ? +raw >>> 0 : WS.core?.rng?.hashString(String(raw)) >>> 0;
    if (obj.app === 'worldsmith') {
      if (obj.version !== undefined && obj.version !== 1) throw new Error(`Unsupported world file version ${obj.version}.`);
      const type = WS.gen.type(obj.type);
      if (!type) throw new Error(`Unknown world type "${obj.type}".`);
      return { kind: 'world', type: type.id, seed: seedOf(obj.seed), overrides: clean(obj.overrides), view: clean(obj.view) };
    }
    const key = obj.typeId ?? obj.type;
    if (key !== undefined) {
      const type = WS.gen.type(key);
      if (!type) throw new Error(`Unknown world type "${key}".`);
      const seed = seedOf(obj.seed);
      if (isPlain(obj.overrides)) return { kind: 'preset', type: type.id, seed, overrides: clean(obj.overrides) };
      const full = isPlain(obj.star) || isPlain(obj.display) || isPlain(obj.camera);
      if (!full) return { kind: 'preset', type: type.id, seed, overrides: {} };
      // compare with the world in the spec's own look; one saved before its type had a default look is the Classic look
      const look = WS.gen.frozenLook?.(type.id, obj);
      const start = typeof look === 'string' ? { look } : {};
      return { kind: 'spec', type: type.id, seed, overrides: clean(Object.assign({}, start, diffSpec(WS.gen.createSpec(type.id, seed, start), obj))) };
    }
    if (!Object.keys(obj).length) throw new Error('The object is empty.');
    const merged = WS.gen.deepMerge(clean(app.overrides), clean(obj)); // both cleaned first: merging raw input could reach prototypes
    return { kind: 'overrides', type: app.type, seed: app.seed, overrides: clean(merged) };
  }

  // ------------------------------------------------------------------ panel
  const bytes = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

  function createPanel(ui) {
    const { app, h } = ui;
    const engine = app.engine;
    const gl = engine.glu.gl;
    const limit = maxSurface(gl), texLimit = gl.getParameter(gl.MAX_TEXTURE_SIZE);

    /** modal progress strip that blocks other interaction while the GPU is busy */
    async function runJob(titleText, task) {
      if (activeRecording) { ui.toast({ title: 'Stop the recording first', message: 'Exports wait until the video is saved or discarded.' }); return null; }
      if (ui.busy) return null;
      const controller = new AbortController();
      const label = h('span', null, titleText);
      const fill = h('i');
      fill.style.transform = 'scaleX(0)';
      const meter = h('div', { class: 'ws-meter', role: 'progressbar', 'aria-label': titleText }, fill);
      const detail = h('div', { class: 'ws-meta-line' }, h('span', null, 'Preparing'), h('span', null, '0%'));
      const overlay = h('div', { class: 'ws-busy' }, h('div', { class: 'ws-panel' }, h('div', { class: 'ws-job-head' }, label, ui.button({ label: 'Cancel', onClick: () => controller.abort() })), meter, detail));
      ui.busy = true;
      ui.modal = { close: () => controller.abort() };
      ui.root.append(overlay);
      try {
        return await task({
          signal: controller.signal,
          onProgress: (p, text) => {
            fill.style.transform = `scaleX(${p})`;
            if (text) detail.firstChild.textContent = text;
            detail.lastChild.textContent = `${Math.round(p * 100)}%`;
          },
        });
      } catch (e) {
        if (e?.name === 'AbortError') ui.toast({ title: `${titleText} cancelled` });
        else { WS.reportError(titleText, e); ui.toast({ kind: 'error', title: `${titleText} failed`, message: String(e.message || e) }); }
        return null;
      } finally {
        overlay.remove();
        ui.busy = false;
        ui.modal = null;
        refresh();
      }
    }
    function deliver(result) {
      if (!result) return;
      UI.export.save(result.blob, result.filename);
      ui.toast({ kind: 'ok', title: 'Export ready', message: `${result.filename} · ${bytes(result.blob.size)}`, timeout: 5000 });
    }

    // stills
    const shotSection = ui.section(ui, 'export:shot', 'Screenshot');
    let shotSize = 'view', shotSamples = 32;
    const sizeSeg = ui.segmented({
      label: 'Resolution',
      options: [{ value: 'view', label: 'View' }, { value: '2x', label: '2×' }, { value: 3840, label: '4K', disabled: limit < 3840, title: '3840 px on the long edge' }, { value: 7680, label: '8K', disabled: limit < 7680, title: '7680 px on the long edge' }],
      value: shotSize, onChange: (v) => { shotSize = v; shotMeta(); },
    });
    const sampleSeg = ui.segmented({ label: 'Antialiasing samples', options: [16, 32, 64, 128].map((n) => ({ value: n, label: String(n) })), value: shotSamples, onChange: (v) => { shotSamples = v; } });
    const shotHud = ui.toggle({ label: 'Burn in the HUD', value: !!ui.prefs.shotHud, hint: 'Put the HUD (name, type, data) into the picture', onChange: (v) => { ui.prefs.shotHud = v; ui.save(); } });
    if (!engine.hud) shotHud.el.classList.add('ws-hidden');
    const sizeLine = h('div', { class: 'ws-meta-line' }, h('span'), h('span'));
    const sizeOptions = () => (shotSize === '2x' ? { scale: 2 } : typeof shotSize === 'number' ? { longEdge: shotSize } : {});
    function shotMeta() {
      if (!engine.targets) return;
      const s = captureSize(app, sizeOptions());
      sizeLine.firstChild.textContent = `${s.width} × ${s.height} px`;
      sizeLine.lastChild.textContent = `${((s.width * s.height) / 1e6).toFixed(1)} MP PNG`;
    }
    const shotButton = ui.button({
      label: 'Save PNG', icon: 'camera', variant: 'primary', cls: 'ws-btn--block',
      onClick: async () => {
        const result = await runJob('Screenshot', async ({ signal, onProgress }) => {
          const r = await capture(app, { ...sizeOptions(), samples: shotSamples, hud: ui.prefs.shotHud ? 'full' : undefined, hudStyle: ui.prefs.hudStyle, signal, onProgress });
          return { blob: r.blob, filename: `${ui.fileName(`${r.width}x${r.height}`)}.png` };
        });
        deliver(result);
      },
    });
    shotSection.body.append(sizeSeg.el, sampleSeg.el, shotHud.el, sizeLine, shotButton);

    // video: the canvas is captured directly, so the interface is never in the file
    const videoSection = ui.section(ui, 'export:video', 'Video');
    const videoFormatOptions = videoFormats();
    // 4K MP4 unless this browser or GPU cannot
    let videoFormat = (videoFormatOptions.find((f) => f.id === 'h264') || videoFormatOptions[0])?.id || '';
    let videoSize = limit >= 3840 ? 3840 : 1920, videoFps = 60, recording = null, recordingStarting = false;
    // 4K keeps the window's shape inside a UHD frame (3840 × 2160, or 2160 × 3840 when tall): 2880 × 2160 for a 4:3 window. A long
    // edge alone would ask for 3840 × 2880 there, which H.264 encoders refuse. The film then fills the window as it is drawn, so
    // what is clicked and labelled on screen is what is recorded.
    const videoSizeOptions = () => {
      if (videoSize === 'view') return {};
      if (videoSize !== 3840) return { longEdge: videoSize };
      const a = Math.max(1e-3, engine.canvas.clientWidth) / Math.max(1e-3, engine.canvas.clientHeight), even = (x) => 2 * Math.round(x / 2);
      if (a >= 1) { const w = Math.min(3840, 2160 * a); return { width: even(w), height: even(w / a) }; }
      const h = Math.min(3840, 2160 / a);
      return { width: even(h * a), height: even(h) };
    };
    // what the Cinema tab films with: the settings chosen here
    UI.export.video = { get fps() { return videoFps; }, get format() { return videoFormat; }, get size() { return videoSize; }, sizeOptions: videoSizeOptions };
    const formatField = ui.selectField({
      label: 'Format',
      options: videoFormatOptions.map((f) => ({ value: f.id, label: f.label })),
      value: videoFormat, onChange: (v) => { videoFormat = v; videoTick(); },
    });
    const formatSelect = formatField.el.querySelector('select');
    const videoSizeSeg = ui.segmented({
      label: 'Resolution',
      options: [
        { value: 'view', label: 'View' },
        { value: 1920, label: '1080p', title: '1920 px on the long edge' },
        { value: 3840, label: '4K', disabled: limit < 3840, title: 'The window\'s shape within 3840 × 2160 (2160 × 3840 when tall)' },
        { value: 7680, label: '8K', disabled: limit < 7680, title: '7680 px on the long edge' },
      ],
      value: videoSize, onChange: (v) => { videoSize = v; videoTick(); },
    });
    const videoSizeDisabled = videoSizeSeg.buttons.map((b) => b.disabled);
    const videoFpsSeg = ui.segmented({
      label: 'Frame rate',
      options: [24, 30, 60].map((n) => ({ value: n, label: `${n} fps` })),
      value: videoFps, onChange: (v) => { videoFps = v; videoTick(); },
    });
    const videoFpsDisabled = videoFpsSeg.buttons.map((b) => b.disabled);
    const videoLine = h('div', { class: 'ws-meta-line' }, h('span'), h('span'));
    const videoNote = h('p', { class: 'ws-note' });
    const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    const videoFormatInfo = () => videoFormatOptions.find((f) => f.id === videoFormat) || null;
    const videoFormatShort = (format) => (format ? `${format.ext.toUpperCase()} · ${format.id === 'h264' ? 'H.264' : format.id === 'h265' ? 'H.265' : format.id.toUpperCase()}` : 'video');
    function videoTick() {
      const format = videoFormatInfo();
      if (recording) {
        videoLine.firstChild.textContent = `${clock(recording.elapsed)} · ${recording.fps} fps`;
        videoLine.lastChild.textContent = `${recording.width} × ${recording.height} · ${bytes(recording.bytes)}`;
      } else if (engine.targets) {
        const s = captureSize(app, videoSizeOptions());
        videoLine.firstChild.textContent = `${s.width} × ${s.height} px`;
        videoLine.lastChild.textContent = `${videoFps} fps · ${videoFormatShort(format)}`;
      }
      const music = WS.audio?.supported && WS.audio.state.track !== 'off' && format && !UI.export.withAudio(format);
      videoNote.textContent = !format ? 'This browser does not offer a video recording format.'
        : music ? `${format.label} cannot carry the music here: the video will be silent. Choose WebM or MP4 to record it with sound.`
        : videoSize === 7680 && format.id === 'h264' ? 'H.264 encoders usually stop at 4K. Choose WebM · VP9 or AV1 for 8K.'
          : videoSize === 7680 && format.id === 'av1' ? '8K AV1 is very slow to encode. WebM · VP9 is the faster 8K choice.'
            : videoSize === 7680 ? `Records the 3D view only as ${format.label}. 8K needs a fast GPU; 24 or 30 fps is safest.`
              : `Records the 3D view only as ${format.label}: panels, labels and the cursor never appear.`;
    }
    function setRecordingUI(on) {
      videoSizeSeg.buttons.forEach((b, i) => { b.disabled = on || videoSizeDisabled[i]; });
      videoFpsSeg.buttons.forEach((b, i) => { b.disabled = on || videoFpsDisabled[i]; });
      formatSelect.disabled = on;
      recordButton.replaceChildren(ui.icon(on ? 'pause' : 'record'), h('span', { class: 'ws-btn-label' }, on ? 'Stop & save' : 'Start recording'));
      discardButton.classList.toggle('ws-hidden', !on);
      recordButton.disabled = !videoFormatOptions.length || (!engine.instance && !on);
      videoTick();
    }
    async function toggleRecording() {
      if (recordingStarting) return;
      if (recording) {
        const active = recording;
        recording = null;
        recordButton.disabled = true;
        try {
          const result = await active.stop();
          if (result) {
            UI.export.save(result.blob, result.filename);
            ui.toast({ kind: 'ok', title: 'Video saved', message: `${result.filename} · ${bytes(result.blob.size)} · ${result.duration.toFixed(1)} s`, timeout: 6000 });
          }
        } catch (e) {
          WS.reportError('record', e);
          ui.toast({ kind: 'error', title: 'Recording failed', message: String(e.message || e) });
        } finally {
          setRecordingUI(false);
          refresh();
        }
        return;
      }
      if (!videoFormat) { ui.toast({ kind: 'error', title: 'This browser cannot record video' }); return; }
      if (ui.busy) { ui.toast({ title: 'Wait for the current export to finish' }); return; }
      recordingStarting = true;
      recordButton.disabled = true;
      try {
        recording = await startRecording(app, { ...videoSizeOptions(), fps: videoFps, format: videoFormat, hud: ui.prefs.videoHud, hudStyle: ui.prefs.hudStyle, onError: recordingFailed });
        setRecordingUI(true);
        ui.toast({ title: 'Recording started', message: 'Only the 3D view is recorded; the interface stays out.', timeout: 2600, key: 'recording' });
      } catch (e) {
        WS.reportError('record', e);
        ui.toast({ kind: 'error', title: 'Could not start recording', message: String(e.message || e) });
        setRecordingUI(false);
      } finally {
        recordingStarting = false;
        if (!recording) recordButton.disabled = false;
      }
    }
    function recordingFailed(e) {
      if (!recording) return;
      recording = null;
      WS.reportError('record', e);
      ui.toast({ kind: 'error', title: 'Recording failed', message: String(e.message || e) });
      setRecordingUI(false);
      refresh();
    }
    async function discardRecording() {
      if (!recording) return;
      const active = recording;
      recording = null;
      recordButton.disabled = true;
      try {
        await active.discard();
        ui.toast({ title: 'Recording discarded' });
      } catch (e) {
        WS.reportError('record', e);
        ui.toast({ kind: 'error', title: 'Could not stop the recording', message: String(e.message || e) });
      } finally {
        setRecordingUI(false);
        refresh();
      }
    }
    const recordButton = ui.button({ label: 'Start recording', icon: 'record', variant: 'primary', cls: 'ws-record', onClick: toggleRecording });
    const discardButton = ui.button({ label: 'Discard', variant: 'quiet', onClick: discardRecording });
    discardButton.classList.add('ws-hidden');
    const hudChoice = ui.segmented({
      label: 'HUD in the picture',
      options: [{ value: 'off', label: 'Off' }, { value: 'title', label: 'Title', title: 'The name and type of the world as a title card at the start' }, { value: 'full', label: 'Full', title: 'Name, type, data and live telemetry' }],
      value: ui.prefs.videoHud || 'off', onChange: (v) => { ui.prefs.videoHud = v; ui.save(); },
    });
    if (!engine.hud) hudChoice.el.classList.add('ws-hidden');
    const hudStyles = WS.render?.Hud?.STYLES || [];
    const hudStyleField = ui.selectField({
      label: 'HUD style', options: hudStyles.map((x) => ({ value: x.id, label: x.name })), value: ui.prefs.hudStyle || hudStyles[0]?.id || 'survey',
      onChange: (v) => { ui.prefs.hudStyle = v; ui.save(); if (app.cinema) app.cinema.hudStyle = v; },
    });
    if (!engine.hud || hudStyles.length < 2) hudStyleField.el.classList.add('ws-hidden');
    const musicChooser = UI.cinema?.musicField?.(ui) || null; // the same choice as in the Cinema tab
    if (musicChooser) WS.audio?.on?.('change', videoTick);
    videoSection.body.append(formatField.el, videoSizeSeg.el, videoFpsSeg.el, hudChoice.el, hudStyleField.el, ...(musicChooser ? [musicChooser.el] : []), videoLine, h('div', { class: 'ws-btn-row' }, recordButton, discardButton), videoNote);
    videoTick();

    // maps
    const mapSection = ui.section(ui, 'export:maps', 'Planet maps');
    let mapWidth = 4096, mapSignature = null;
    const chosen = new Map(); // id -> checked
    const widthSeg = ui.segmented({
      label: 'Equirectangular width',
      options: [2048, 4096, 8192].map((n) => ({ value: n, label: `${n / 1024}K`, disabled: n > texLimit, title: `${n} × ${n / 2}` })),
      value: mapWidth, onChange: (v) => { mapWidth = v; },
    });
    const mapList = h('div', { class: 'ws-maps', role: 'group', 'aria-label': 'Maps to export' });
    const mapNote = h('p', { class: 'ws-note' });
    const selected = () => [...chosen].filter(([, on]) => on).map(([id]) => id);
    const exportSet = (projection) => async () => {
      const ids = selected();
      if (!ids.length) { ui.toast({ title: 'Select at least one map' }); return; }
      deliver(await runJob('Map export', ({ signal, onProgress }) => exportMaps(app, { ids, projection, width: mapWidth, signal, onProgress })));
    };
    const equirectButton = ui.button({ label: 'Equirect ZIP', icon: 'globe', variant: 'primary', title: 'Selected maps as equirectangular images', onClick: exportSet('equirect') });
    const cubeButton = ui.button({ label: 'Cube ZIP', icon: 'cube', title: 'Selected maps as six cube faces each, at their native size', onClick: exportSet('cube') });
    const mapActions = h('div', { class: 'ws-btn-row' }, equirectButton, cubeButton);
    mapSection.body.append(widthSeg.el, mapList, mapNote, mapActions);
    function refreshMaps() {
      const complete = !!engine.instance?.isComplete() && !engine.pending;
      const current = engine.instance && app.spec && engine.instance.__spec?.typeId === app.spec.typeId;
      const plan = current && complete ? getPlan(app) : [];
      const signature = `${app.spec?.typeId}|${complete}|${current}|${plan.map((p) => `${p.id}:${p.map.texture.width}`).join(',')}`;
      if (signature === mapSignature) return;
      mapSignature = signature;
      mapList.replaceChildren();
      for (const item of plan) {
        if (!chosen.has(item.id)) chosen.set(item.id, true);
        const box = h('input', { type: 'checkbox', class: 'ws-check' });
        box.checked = chosen.get(item.id);
        box.addEventListener('change', () => chosen.set(item.id, box.checked));
        const tex = item.map.texture;
        const source = tex.cube ? `${tex.width}² cube` : `${tex.width} × ${tex.height}`;
        mapList.append(h('div', { class: 'ws-map' },
          h('label', null, box, h('span', { class: 'ws-map-text' }, h('b', { title: item.label }, item.label), h('span', null, `${MODES[item.mode].text} · ${source}`))),
          ui.button({ label: `Download ${item.label}`, icon: 'download', iconOnly: true, variant: 'quiet', onClick: async () => deliver(await runJob('Map export', ({ signal, onProgress }) => exportMaps(app, { ids: [item.id], projection: 'equirect', width: mapWidth, zip: false, signal, onProgress }))) })));
      }
      for (const id of [...chosen.keys()]) if (plan.length && !plan.some((p) => p.id === id)) chosen.delete(id);
      const has = plan.length > 0;
      mapList.classList.toggle('ws-hidden', !has);
      widthSeg.el.classList.toggle('ws-hidden', !has);
      mapActions.classList.toggle('ws-hidden', !has);
      mapNote.classList.toggle('ws-hidden', has);
      mapNote.textContent = !current || !complete ? 'Maps become available once the world has finished generating.' : `The ${app.spec.typeName} renderer does not publish texture maps. Screenshots and the spec are still available.`;
    }

    // spec and sharing
    const specSection = ui.section(ui, 'export:spec', 'Spec and sharing');
    const copySpec = ui.button({
      label: 'Copy', icon: 'copy', title: 'Copy the complete spec as JSON',
      onClick: async () => ui.toast((await copyText(specJSON(app))) ? { kind: 'ok', title: 'Spec copied to the clipboard' } : { kind: 'error', title: 'Copy failed', message: 'Use Download instead.' }),
    });
    const saveSpec = ui.button({ label: 'Save', icon: 'download', title: 'Download the complete spec as JSON', onClick: () => { UI.export.save(new Blob([specJSON(app)], { type: 'application/json' }), `${ui.fileName('spec')}.json`); ui.toast({ kind: 'ok', title: 'Spec saved' }); } });
    const copyWorld = ui.button({
      label: 'Copy world file', icon: 'copy', title: 'Copy a compact world file, including the current view',
      onClick: async () => ui.toast((await copyText(worldJSON(app))) ? { kind: 'ok', title: 'World file copied' } : { kind: 'error', title: 'Copy failed', message: 'Use Download world file instead.' }),
    });
    const saveWorld = ui.button({
      label: 'Download world file', icon: 'download', title: 'Download the compact world file as JSON',
      onClick: () => { UI.export.save(new Blob([worldJSON(app)], { type: 'application/json' }), `${ui.fileName('world')}.json`); ui.toast({ kind: 'ok', title: 'World file saved' }); },
    });
    const importButton = ui.button({ label: 'Import', icon: 'upload', title: 'Load a world file, spec, preset or overrides', onClick: () => openImport() });
    const bakedButton = ui.button({ label: 'Open baked planet', icon: 'cube', title: 'Open a .planet file and use its baked maps', onClick: () => openBakedFile() });
    const link = h('input', { type: 'text', readonly: true, 'aria-label': 'Shareable link', spellcheck: 'false' });
    link.addEventListener('focus', () => link.select());
    const includeView = h('input', { type: 'checkbox', class: 'ws-check' });
    includeView.checked = true;
    const refreshLink = () => { if (app.spec && document.activeElement !== link) { const u = shareURL(app, { view: includeView.checked }); if (link.value !== u) link.value = u; } };
    includeView.addEventListener('change', refreshLink);
    const copyLink = ui.button({
      label: 'Copy link', icon: 'link', iconOnly: true,
      onClick: async () => {
        const u = shareURL(app, { view: includeView.checked });
        link.value = u;
        if (!(await copyText(u))) ui.toast({ kind: 'error', title: 'Copy failed', message: 'Select the link and copy it manually.' });
        else if (u.startsWith('#')) ui.toast({ kind: 'ok', title: 'Link ending copied', message: 'This page is a local file, so only the part from # on was copied. Add it to the end of the address of any copy of Worldsmith.', timeout: 9000 });
        else ui.toast({ kind: 'ok', title: 'Link copied' });
      },
    });
    specSection.body.append(
      h('div', { class: 'ws-btn-row' }, copySpec, saveSpec, importButton),
      h('div', { class: 'ws-btn-row' }, bakedButton),
      h('div', { class: 'ws-btn-row' }, copyWorld, saveWorld),
      h('div', { class: 'ws-url' }, link, copyLink),
      h('label', { class: 'ws-inline-check' }, includeView, 'Include view and lighting'),
    );

    function openImport(dropped) {
      if (ui.busy || ui.modal) return;
      const text = h('textarea', { class: 'ws-code', spellcheck: 'false', placeholder: '{"app":"worldsmith","version":1,"type":"terran","seed":42,"overrides":{},"view":{}}\n\nPaste a world file, spec, preset or bare overrides object.', 'aria-label': 'JSON to import' });
      const error = h('div', { class: 'ws-error-text', role: 'alert' });
      const file = h('input', { type: 'file', accept: '.json,application/json', class: 'ws-sr', tabindex: '-1' });
      const read = async (f) => { if (!f) return; if (f.size > 4e6) { error.textContent = 'That file is too large to be a spec.'; return; } text.value = await f.text(); error.textContent = ''; };
      file.addEventListener('change', () => read(file.files[0]));
      const drop = h('div', { class: 'ws-drop' }, h('span', null, 'Drop a .json file here or'), ui.button({ label: 'Choose file', icon: 'file', onClick: () => file.click() }), file);
      const close = () => { back.remove(); ui.modal = null; };
      const apply = () => {
        try {
          const r = interpretImport(app, text.value.trim());
          close();
          loadWorld(app, r);
          const title = { overrides: 'Overrides applied', world: 'World file loaded', spec: 'Spec imported' }[r.kind] || 'World imported';
          ui.toast({ kind: 'ok', title, message: `${WS.gen.type(r.type).name} · seed ${r.seed}` });
        } catch (e) { error.textContent = e.message; }
      };
      const panel = h('div', { class: 'ws-panel ws-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Import a world' },
        h('div', { class: 'ws-modal-head' }, h('h2', null, 'Import a world'), ui.button({ label: 'Close', icon: 'close', iconOnly: true, variant: 'quiet', onClick: close })),
        drop, text, error,
        h('div', { class: 'ws-modal-actions' }, ui.button({ label: 'Cancel', onClick: close }), ui.button({ label: 'Apply', icon: 'check', variant: 'primary', onClick: apply })));
      const back = h('div', { class: 'ws-modal-back' }, panel);
      for (const type of ['dragenter', 'dragover']) back.addEventListener(type, (e) => { e.preventDefault(); drop.classList.add('is-over'); });
      back.addEventListener('dragleave', (e) => { if (!back.contains(e.relatedTarget)) drop.classList.remove('is-over'); });
      back.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('is-over'); read(e.dataTransfer?.files?.[0]); });
      back.addEventListener('pointerdown', (e) => { if (e.target === back) close(); });
      text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) apply(); else if (e.key === 'Escape') { e.preventDefault(); close(); } });
      ui.modal = { close };
      ui.root.append(back);
      text.focus();
      if (dropped) read(dropped);
    }
    const bakedFile = h('input', { type: 'file', accept: '.planet,application/octet-stream', class: 'ws-sr', tabindex: '-1' });
    bakedFile.addEventListener('change', () => { const f = bakedFile.files[0]; if (f) openBakedFile(f); bakedFile.value = ''; });
    async function openBakedFile(file) {
      if (ui.busy || ui.modal) return;
      if (!file) { bakedFile.click(); return; }
      await runJob('Open baked planet', async ({ signal, onProgress }) => {
        const result = await app.openBaked(file, { signal, onProgress });
        ui.toast({ kind: 'ok', title: 'Baked planet opened', message: `${WS.gen.type(result.type)?.name || result.type} · seed ${result.seed} · ${file.name}`, timeout: 5000 });
        return null;
      });
    }

    // music, a spec or a baked planet file dropped anywhere on the page is taken in (instead of the browser navigating to the file)
    const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
    window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
    window.addEventListener('drop', (e) => {
      if (e.defaultPrevented || !hasFiles(e)) return;
      e.preventDefault(); // whatever the file is: the browser would leave the page to show it
      const f = e.dataTransfer.files[0];
      const songs = WS.audio?.supported && UI.cinema?.addMusic ? Array.from(e.dataTransfer.files).filter((x) => WS.audio.own?.accepts(x)) : [];
      if (songs.length) UI.cinema.addMusic(ui, songs);
      else if (f && /\.planet$/i.test(f.name)) openBakedFile(f);
      else if (f && /\.json$|application\/json/i.test(`${f.type} ${f.name}`)) openImport(f);
      else ui.toast({ title: 'That file cannot be opened', message: 'Drop a .json world file, a .planet file or music.', timeout: 3200, key: 'drop' });
    });

    // saved worlds live in their own section, immediately after the spec section
    const savedWorlds = WS.controls?.shareSection ? WS.controls.shareSection(ui) : null;
    const el = h('div', { class: 'ws-export' }, shotSection.el, videoSection.el, mapSection.el, specSection.el, bakedFile, savedWorlds?.el);
    function refresh() {
      // only while on screen: getMaps() may build textures on demand, which nobody needs for a hidden tab
      if (!app.spec || ui.tab !== 'export' || !ui.open.inspector) return;
      shotMeta();
      videoTick();
      refreshMaps();
      refreshLink();
      savedWorlds?.refresh?.();
      shotButton.disabled = !engine.instance;
      recordButton.disabled = !videoFormatOptions.length || recordingStarting || (!engine.instance && !recording);
    }
    return { el, refresh, update: () => refresh(), tick: () => { shotMeta(); videoTick(); refreshLink(); } };
  }

  UI.export = { createPanel, capture, captureSize, startRecording, videoFormats, videoSupported, withAudio, exportMaps, planMaps, getPlan, save, specJSON, worldFile, worldJSON, worldView, savedURL, shareURL, applyView, loadWorld, interpretImport, diffSpec, copyText, PNGWriter, HDRWriter, zipBlob, crc32 };
})();
