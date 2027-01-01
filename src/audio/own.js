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

  const MAX_BYTES = 80 * 1024 * 1024;   // as tools/pack-music.mjs: a whole file is held and decoded in memory
  const TARGET_LUFS = -16;              // where the generated tracks sit
  const EXTENSIONS = /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm)$/i;
  const records = new Map();            // id -> {id, name, size, seconds, gainDb, added, data: Blob}

  // -------------------------------------------------------------------------------------------------------- loudness
  /** one second-order filter run over a copy of the samples */
  function biquad(x, b0, b1, b2, a1, a2) {
    const y = new Float32Array(x.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) {
      const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
    }
    return y;
  }
  /** the K weighting of ITU-R BS.1770 (a high shelf, then a high pass) at this sample rate */
  function kWeighted(x, rate) {
    let K = Math.tan(Math.PI * 1681.974450955533 / rate), Q = 0.7071752369554196;
    const Vh = Math.pow(10, 3.999843853973347 / 20), Vb = Math.pow(Vh, 0.4996667741545416);
    let a0 = 1 + K / Q + K * K;
    const shelved = biquad(x, (Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0);
    K = Math.tan(Math.PI * 38.13547087602444 / rate); Q = 0.5003270373238773;
    a0 = 1 + K / Q + K * K;
    return biquad(shelved, 1, -2, 1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0);
  }
  /** integrated loudness (LUFS, gated as in BS.1770) and sample peak (dBFS) of up to two channels; -Infinity for silence */
  function loudness(channels, rate) {
    const length = channels[0]?.length || 0, step = Math.max(1, Math.round(rate / 10));
    const parts = Math.max(1, Math.floor(length / step)), energy = new Float64Array(parts);   // per 100 ms, summed over the channels
    let peak = 0;
    for (const samples of channels.slice(0, 2)) {
      for (let i = 0; i < samples.length; i++) { const v = Math.abs(samples[i]); if (v > peak) peak = v; }
      const y = kWeighted(samples, rate);
      for (let p = 0; p < parts; p++) {
        const from = p * step, to = Math.min(length, from + step);
        let sum = 0;
        for (let i = from; i < to; i++) sum += y[i] * y[i];
        energy[p] += sum / Math.max(1, to - from);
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
  /** the trim in dB, by the same rule as tools/pack-music.mjs: to the generated tracks' level, never past -1 dBFS */
  function gainFor({ lufs, peak }) {
    if (!Number.isFinite(lufs)) return -3;
    let g = Math.min(6, Math.max(-14, TARGET_LUFS - lufs));
    if (Number.isFinite(peak)) g = Math.min(g, -1 - peak);
    return Math.round(g * 10) / 10;
  }

  /** length and level of an audio file; throws when this browser cannot decode it */
  async function analyse(file) {
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const buffer = await new OAC(2, 1, 44100).decodeAudioData(await file.arrayBuffer());
    const channels = [];
    for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c++) channels.push(buffer.getChannelData(c));
    return { seconds: Math.round(buffer.duration * 10) / 10, gainDb: gainFor(loudness(channels, buffer.sampleRate)) };
  }

  // ----------------------------------------------------------------------------------------------------------- storage
  /** {all(), put(record), delete(id)} on IndexedDB, or null where there is none */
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
        tx.onerror = tx.onabort = () => reject(tx.error || request.error);
      });
    };
    return {
      all: () => run('readonly', (s) => s.getAll()),
      put: (record) => run('readwrite', (s) => s.put(record)),
      delete: (id) => run('readwrite', (s) => s.delete(id)),
    };
  }

  // ------------------------------------------------------------------------------------------------------------ tracks
  const titleOf = (file) => String(file).replace(/\.[^.]*$/, '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim() || 'Track';
  function idFor(name) {
    const slug = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'track';
    let id = `own:${slug}`;
    for (let n = 2; records.has(id); n++) id = `own:${slug}-${n}`;
    return id;
  }
  function list(record) {
    records.set(record.id, record);
    A.defineFile({
      id: record.id, name: record.name, mood: 'Your track', blurb: '', group: 'Your music',
      seconds: record.seconds, gainDb: record.gainDb, load: async () => record.data,
    });
  }

  let queue = Promise.resolve();
  async function addNow(files) {
    await own.ready;
    const result = { added: [], known: [], failed: [], unsaved: [] };
    for (const file of files) {
      const fail = (reason) => result.failed.push({ name: file.name, reason });
      if (!own.accepts(file)) { fail('not an audio file'); continue; }
      if (file.size > MAX_BYTES) { fail(`larger than ${MAX_BYTES / 1048576} MB`); continue; }
      const name = titleOf(file.name);
      const same = [...records.values()].find((r) => r.name === name && r.size === file.size);
      if (same) { result.known.push(same.id); continue; }
      let measured;
      try { measured = await own.analyse(file); } catch { fail('this browser cannot play it'); continue; }
      const record = { id: idFor(name), name, size: file.size, seconds: measured.seconds, gainDb: measured.gainDb, added: Date.now(), data: file };
      let saved = false;
      if (own.store) { try { await own.store.put(record); saved = true; } catch (e) { console.warn(`"${name}" could not be stored: ${(e && e.message) || e}`); } }
      list(record);
      result.added.push(record.id);
      if (!saved) result.unsaved.push(record.id);
    }
    return result;
  }

  const own = (A.own = {
    store: browserStore(), analyse, loudness, gainFor,
    has: (id) => records.has(id),
    /** true for a file this looks able to take: an audio type, or an audio file name the system gave no audio type */
    accepts: (file) => !!file && (/^audio\//i.test(file.type || '') || (EXTENSIONS.test(file.name || '') && !/^video\/(webm|mp4)/i.test(file.type || ''))),

    async restore() {
      if (!own.store) return;
      try {
        const stored = await own.store.all();
        for (const record of stored.sort((a, b) => a.added - b.added)) if (!records.has(record.id)) list(record);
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
      if (!records.has(id)) return false;
      if (own.store) await own.store.delete(id);   // first: a track that cannot be forgotten stays listed
      records.delete(id);
      A.undefineFile(id);
      return true;
    },
  });
  own.ready = own.restore();
})();
