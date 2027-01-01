// Music the user adds inside the app (the Add music button, or an audio file dropped on the page). Each file becomes a track
// "own:<name>" next to the soundtrack, and a copy of it is kept in this browser (IndexedDB), so it is still there after a
// reload. Nothing leaves the machine. Where the browser will not store it, the track lasts until the page is closed.
//
//   await WS.audio.own.add(files)    // -> {added: [ids], known: [ids], failed: [{name, reason}], unsaved: [ids]}
//   await WS.audio.own.remove(id)    // forgets the track and the browser's copy; the file it came from is not touched
//   WS.audio.own.has(id)
//   await WS.audio.own.ready         // the stored tracks are listed
//
// Tracks that ship with the page, or that tools/pack-music.mjs packed, are in library.js.
(function () {
  'use strict';
  const WS = window.WS;
  const A = WS.audio;

  const MAX_BYTES = 80 * 1024 * 1024;   // as tools/pack-music.mjs
  const MAX_SECONDS = 30 * 60;          // a track is decoded whole to play it: longer ones would take gigabytes
  const ANALYSIS_RATE = 22050;          // the level is measured at this rate: half the memory of 44.1 kHz, within 0.1 dB of it
  const TARGET_LUFS = -16;              // where the generated tracks sit
  const EXTENSIONS = /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm)$/i;
  const records = new Map();            // id -> {id, name, size, seconds, gainDb, added, data: Blob, saved}

  // -------------------------------------------------------------------------------------------------------- loudness
  /** the coefficients of the K weighting's two second-order filters at this sample rate */
  const kWeighting = (rate) => {
    let K = Math.tan(Math.PI * 1681.974450955533 / rate), Q = 0.7071752369554196;
    const Vh = Math.pow(10, 3.999843853973347 / 20), Vb = Math.pow(Vh, 0.4996667741545416);
    let a0 = 1 + K / Q + K * K;
    const shelf = [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
    K = Math.tan(Math.PI * 38.13547087602444 / rate); Q = 0.5003270373238773;
    a0 = 1 + K / Q + K * K;
    return [shelf, [1, -2, 1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0]];   // the K weighting of ITU-R BS.1770: a high shelf, then a high pass
  };
  /**
   * Integrated loudness (LUFS, gated as in BS.1770) and sample peak (dBFS) of up to two channels; -Infinity for silence. Runs in
   * slices and yields between them, so a caller can let the page draw (see analyse).
   */
  function* measuring(channels, rate) {
    const list = channels.slice(0, 2), length = list[0]?.length || 0, step = Math.max(1, Math.round(rate / 10));
    const parts = Math.max(1, Math.floor(length / step)), energy = new Float64Array(parts);   // per 100 ms, summed over the channels
    const [[b0, b1, b2, a1, a2], [c0, c1, c2, d1, d2]] = kWeighting(rate);
    let peak = 0;
    for (const x of list) {
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0, u1 = 0, u2 = 0, z1 = 0, z2 = 0;
      for (let p = 0; p < parts; p++) {
        const from = p * step, to = p === parts - 1 ? length : from + step;
        let sum = 0;
        for (let i = from; i < to; i++) {
          const v = x[i], a = v < 0 ? -v : v;
          if (a > peak) peak = a;
          const y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
          x2 = x1; x1 = v; y2 = y1; y1 = y;
          const z = c0 * y + c1 * u1 + c2 * u2 - d1 * z1 - d2 * z2;
          u2 = u1; u1 = y; z2 = z1; z1 = z;
          sum += z * z;
        }
        energy[p] += sum / Math.max(1, to - from);
        if (p % 600 === 599) yield;   // about a minute of audio per slice
      }
    }
    const blocks = [], size = Math.min(4, parts);   // 400 ms, every 100 ms
    for (let p = 0; p + size <= parts; p++) { let sum = 0; for (let i = 0; i < size; i++) sum += energy[p + i]; blocks.push(sum / size); }
    const lufsOf = (z) => -0.691 + 10 * Math.log10(z);
    const meanAbove = (gate) => { let sum = 0, n = 0; for (const z of blocks) if (lufsOf(z) > gate) { sum += z; n++; } return n ? sum / n : 0; };
    const loud = meanAbove(-70);
    const lufs = loud ? lufsOf(meanAbove(Math.max(-70, lufsOf(loud) - 10))) : -Infinity;
    return { lufs, peak: 20 * Math.log10(peak) };
  }
  /** the same, at once */
  function loudness(channels, rate) {
    const run = measuring(channels, rate);
    for (;;) { const r = run.next(); if (r.done) return r.value; }
  }
  /** the trim in dB, by the same rule as tools/pack-music.mjs: to the generated tracks' level, never past -1 dBFS */
  function gainFor({ lufs, peak }) {
    if (!Number.isFinite(lufs)) return -3;
    let g = Math.min(6, Math.max(-14, TARGET_LUFS - lufs));
    if (Number.isFinite(peak)) g = Math.min(g, -1 - peak);
    return Math.round(g * 10) / 10;
  }

  const frame = () => new Promise((resolve) => setTimeout(resolve, 0));
  /** length and level of an audio file; throws when this browser cannot decode it, or it is too long to play */
  async function analyse(file) {
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const buffer = await new OAC(2, 1, ANALYSIS_RATE).decodeAudioData(await file.arrayBuffer());
    if (buffer.duration > MAX_SECONDS) throw Object.assign(new Error('too long'), { reason: `longer than ${MAX_SECONDS / 60} minutes` });
    const channels = [];
    for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c++) channels.push(buffer.getChannelData(c));
    const run = measuring(channels, buffer.sampleRate);
    let r;
    while (!(r = run.next()).done) await frame();   // the page keeps drawing while a long track is measured
    return { seconds: Math.round(buffer.duration * 10) / 10, gainDb: gainFor(r.value) };
  }
  /** the file's bytes as a Blob of this page's own: a picked or dropped file can no longer be read once it is moved or changed */
  const copy = async (file) => new Blob([await file.arrayBuffer()], { type: file.type || '' });

  // ----------------------------------------------------------------------------------------------------------- storage
  /** {all(), add(record), delete(id)} on IndexedDB, or null where there is none. add fails with a ConstraintError for a taken id */
  function browserStore() {
    if (typeof indexedDB === 'undefined' || !indexedDB) return null;
    let opened = null;
    const open = () => opened || (opened = new Promise((resolve, reject) => {
      const request = indexedDB.open('worldsmith.music', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('tracks', { keyPath: 'id' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch((e) => { opened = null; throw e; }));
    const run = async (mode, action) => {
      const db = await open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction('tracks', mode), request = action(tx.objectStore('tracks'));
        tx.oncomplete = () => resolve(request.result);
        tx.onerror = tx.onabort = () => reject(request.error || tx.error);
      });
    };
    return {
      all: () => run('readonly', (s) => s.getAll()),
      add: (record) => run('readwrite', (s) => s.add(record)),
      delete: (id) => run('readwrite', (s) => s.delete(id)),
    };
  }

  // ------------------------------------------------------------------------------------------------------------ tracks
  const titleOf = (file) => String(file).replace(/\.[^.]*$/, '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim() || 'Track';
  /** the first free id for this name; `taken` holds ids another tab has stored that this one has not listed */
  function idFor(name, taken) {
    const slug = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'track';
    let id = `own:${slug}`;
    for (let n = 2; records.has(id) || taken.has(id); n++) id = `own:${slug}-${n}`;
    return id;
  }
  function list(record) {
    records.set(record.id, record);
    A.defineFile({
      id: record.id, name: record.name, mood: 'Your track', blurb: '', group: 'Your music',
      seconds: record.seconds, gainDb: record.gainDb, load: async () => record.data,
    });
  }
  /** store the record under a free id; true when it is stored */
  async function save(record, taken) {
    if (!own.store) return false;
    for (let n = 0; n < 50; n++) {
      record.id = idFor(record.name, taken);
      try { await own.store.add({ id: record.id, name: record.name, size: record.size, seconds: record.seconds, gainDb: record.gainDb, added: record.added, data: record.data }); return true; } catch (e) {
        if (e && e.name === 'ConstraintError') { taken.add(record.id); continue; }   // another tab stored this id since this page loaded
        console.warn(`"${record.name}" could not be stored: ${(e && e.message) || e}`);
        return false;
      }
    }
    return false;
  }

  let queue = Promise.resolve();
  async function addNow(files) {
    await own.ready;
    const result = { added: [], known: [], failed: [], unsaved: [] }, taken = new Set();
    for (const file of files) {
      const fail = (reason) => result.failed.push({ name: file.name, reason });
      if (!own.accepts(file)) { fail('not an audio file'); continue; }
      if (file.size > MAX_BYTES) { fail(`larger than ${MAX_BYTES / 1048576} MB`); continue; }
      const name = titleOf(file.name);
      const same = [...records.values()].find((r) => r.name === name && r.size === file.size);
      if (same) { result.known.push(same.id); continue; }
      let data, measured;
      try { data = await own.copy(file); } catch { fail('it could not be read'); continue; }
      try { measured = await own.analyse(data); } catch (e) { fail((e && e.reason) || 'this browser cannot play it'); continue; }
      const record = { id: null, name, size: file.size, seconds: measured.seconds, gainDb: measured.gainDb, added: Date.now(), data, saved: false };
      record.saved = await save(record, taken);
      if (!record.saved) record.id = idFor(name, taken);
      list(record);
      result.added.push(record.id);
      if (!record.saved) result.unsaved.push(record.id);
    }
    return result;
  }

  const own = (A.own = {
    store: browserStore(), analyse, copy, loudness, gainFor,
    has: (id) => records.has(id),
    /** true for a file this looks able to take: an audio type, or the name of an audio file (a .webm is typed as video) */
    accepts: (file) => !!file && (/^audio\//i.test(file.type || '') || EXTENSIONS.test(file.name || '')),

    async restore() {
      if (!own.store) return;
      try {
        const stored = await own.store.all();
        for (const record of stored.sort((a, b) => a.added - b.added)) if (!records.has(record.id)) list({ ...record, saved: true });
      } catch (e) { console.warn(`Your added music could not be read: ${(e && e.message) || e}`); }
    },

    /** one call at a time: two drops in a row must not both take the same id */
    add(files) {
      const run = queue.then(() => addNow(Array.from(files || [])));
      queue = run.catch(() => {});
      return run;
    },

    async remove(id) {
      await own.ready;
      const record = records.get(id);
      if (!record) return false;
      if (record.saved && own.store) await own.store.delete(id);   // first: a stored track that cannot be forgotten stays listed
      records.delete(id);
      A.undefineFile(id);
      return true;
    },
  });
  own.ready = own.restore();
})();
