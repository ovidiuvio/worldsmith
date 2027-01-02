// Evaluated in the page by `node test/browser/music-check.mjs --files`: the file-backed tracks (WS.audio.defineFile) in real Web Audio.
// A 6 s test file is built here as a WAV (0-1 s a 440 Hz tone, 1-3 s 880 Hz, 3-6 s a fifth of 330 + 495 Hz, constant level, an abrupt
// start and end), so the file's beginning can be told from anything else. Resolves {checks: [{name, ok, detail}], ...numbers}.
// Takes about a minute (it plays the file for 20 s to hear the loop crossfade).
(async () => {
  const A = WS.audio, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const db = (x) => (x > 1e-6 ? +(20 * Math.log10(x)).toFixed(1) : -120);
  const checks = [], out = {};
  const check = (name, ok, detail) => { checks.push({ name, ok: !!ok, detail }); };
  if (!A.supported) return { checks: [{ name: 'supported', ok: false, detail: 'no AudioContext here' }] };

  const SR = 44100;
  /** stereo 16-bit PCM WAV; also returns the samples so the expected level can be computed exactly */
  function makeWav(seconds) {
    const n = Math.floor(SR * seconds), pcm = new Int16Array(n * 2), left = new Float32Array(n);
    let seed = 12345;
    const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed / 4294967296) * 2 - 1; };
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const x = t < 1 ? 0.17 * Math.sin(2 * Math.PI * 440 * t) : t < 3 ? 0.17 * Math.sin(2 * Math.PI * 880 * t) : 0.12 * (Math.sin(2 * Math.PI * 330 * t) + Math.sin(2 * Math.PI * 495 * t + 1)) + 0;
      const v = x + 0.01 * rnd();
      left[i] = v;
      pcm[2 * i] = pcm[2 * i + 1] = Math.round(Math.max(-1, Math.min(1, v)) * 32767);
    }
    const buf = new ArrayBuffer(44 + pcm.byteLength), dv = new DataView(buf), w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); dv.setUint32(4, 36 + pcm.byteLength, true); w(8, 'WAVEfmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 2, true);
    dv.setUint32(24, SR, true); dv.setUint32(28, SR * 4, true); dv.setUint16(32, 4, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, pcm.byteLength, true);
    new Int16Array(buf, 44).set(pcm);
    return { buf, left };
  }
  const rmsDb = (x, a, b) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return 10 * Math.log10(s / Math.max(1, b - a) + 1e-20); };
  const goertzel = (x, sr, f) => { const c = 2 * Math.cos((2 * Math.PI * f) / sr); let s1 = 0, s2 = 0; for (let i = 0; i < x.length; i++) { const s = x[i] + c * s1 - s2; s2 = s1; s1 = s; } return (s1 * s1 + s2 * s2 - c * s1 * s2) / x.length; };
  const tone = (x, sr, a, b, f) => goertzel(x.subarray(Math.floor(a * sr), Math.floor(b * sr)), sr, f);

  const wav = makeWav(6);
  let loads = 0;
  const fresh = () => wav.buf.slice(0);

  // ---- registration, listing, guards
  const ok = A.defineFile({ id: 'zz-test', name: 'Test file', mood: 'two tones', blurb: 'A synthetic file.', seconds: 6, gainDb: -6, load: async () => { loads++; await sleep(300); return fresh(); } });
  const entry = A.tracks.find((t) => t.id === 'zz-test');
  check('defineFile returns true and lists the track with its file fields', ok === true && entry && entry.file === true && entry.group === 'Your music' && entry.seconds === 6 && entry.name === 'Test file' && entry.mood === 'two tones' && A.get('zz-test').gainDb === -6, JSON.stringify(entry));
  A.defineFile({ id: 'zz-default', load: async () => fresh() });
  check('the defaults are gainDb -3 and group "Your music"', A.get('zz-default').gainDb === -3 && A.tracks.find((t) => t.id === 'zz-default').group === 'Your music', JSON.stringify(A.tracks.find((t) => t.id === 'zz-default')));
  check('a generated track\'s id is refused, and so are bad definitions',
    A.defineFile({ id: 'weightless', load: async () => fresh() }) === false && !A.get('weightless').file && A.defineFile({ id: 'zz-noload' }) === false && A.defineFile({ id: 'auto', load: async () => fresh() }) === false && A.defineFile(null) === false, '');
  check('the generated tracks come first and file tracks are listed after them', A.tracks.findIndex((t) => t.file) > A.tracks.findIndex((t) => t.id === 'transit'), A.tracks.map((t) => t.id).join(','));
  const types = ['terran', 'ocean', 'lava', 'ring-world', 'asteroids', 'gas-giant', 'arctic', 'unknown-type', 'crescent', 'tomb-world'];
  check('suggest never names a file track', types.every((id) => !A.get(A.suggest({ typeId: id })).file) && !A.get(A.suggest({})).file, '');

  // ---- preload and state.loading
  const seen = [];
  const off = A.on('change', (s) => seen.push(s.loading));
  const pre = A.preload('zz-test');
  const during = A.state.loading;
  const preOk = await pre;
  check('preload says what is loading, then null, and reports true', during === 'zz-test' && A.state.loading === null && preOk === true, `${during} -> ${A.state.loading}`);
  check('the change events carried the loading id and then null', seen.includes('zz-test') && seen[seen.length - 1] === null, JSON.stringify(seen));
  check('the file was loaded once and is cached', loads === 1 && A.debug.cached().includes('zz-test'), `${loads} loads, cached ${A.debug.cached()}`);
  const t1 = performance.now();
  await A.preload('zz-test');
  check('a second preload is instant and loads nothing', performance.now() - t1 < 60 && loads === 1, `${(performance.now() - t1).toFixed(0)} ms`);
  check('preload of a generated track is true and of an unknown id false', (await A.preload('weightless')) === true && (await A.preload('nope')) === false, '');
  off();

  // ---- failures never leave the music system stuck
  A.defineFile({ id: 'zz-bad', load: async () => { throw new Error('no such file'); } });
  A.defineFile({ id: 'zz-junk', load: async () => new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer });
  A.defineFile({ id: 'zz-slow', load: () => new Promise(() => {}) });
  check('a loader that fails: preload false and loading null', (await A.preload('zz-bad')) === false && A.state.loading === null, '');
  check('bytes that are not audio: preload false', (await A.preload('zz-junk')) === false && A.state.loading === null, '');
  A.select('zz-bad');
  check('play() of a broken file resolves false and nothing plays', (await A.play()) === false && !A.state.playing, '');
  A.debug.setLoadCap(1200);
  A.select('zz-slow');
  const g0 = performance.now(), gp = await A.play();
  check('a loader that never answers: play() gives up after the cap and loading clears', gp === false && performance.now() - g0 < 3500 && A.state.loading === null, `${(performance.now() - g0).toFixed(0)} ms`);
  const gr = await A.startRecording();
  check('and startRecording() returns null', gr === null, '');
  A.debug.setLoadCap(20000);
  A.defineFile({ id: 'zz-blob', load: async () => new Blob([wav.buf]) });
  A.defineFile({ id: 'zz-u8', load: async () => new Uint8Array(wav.buf) });
  check('Blob and typed array loaders are decoded too', (await A.preload('zz-blob')) === true && (await A.preload('zz-u8')) === true, '');
  A.defineFile({ id: 'zz-same', load: (() => { const shared = wav.buf.slice(0); return async () => shared; })() });
  check('a loader that hands out the same ArrayBuffer every time still works twice', (await A.preload('zz-same')) === true, '');

  // ---- only the last two decoded files are kept
  for (const id of ['zz-a', 'zz-b', 'zz-c']) A.defineFile({ id, load: async () => fresh() });
  await A.preload('zz-a'); await A.preload('zz-b'); await A.preload('zz-c');
  check('only the last two files used stay decoded', JSON.stringify(A.debug.cached()) === '["zz-b","zz-c"]', JSON.stringify(A.debug.cached()));
  await A.preload('zz-b'); await A.preload('zz-a');
  check('using a file again keeps it', JSON.stringify(A.debug.cached()) === '["zz-b","zz-a"]', JSON.stringify(A.debug.cached()));

  // ---- the level is the file's level plus gainDb (offline, raw master: no dynamics), and the file starts at its beginning
  const raw = await A.render('zz-test', { seconds: 8, raw: true, sampleRate: SR });
  const rl = raw.getChannelData(0);
  const want = rmsDb(wav.left, Math.floor(1.2 * SR), Math.floor(2.8 * SR)) - 6, got = rmsDb(rl, Math.floor(1.2 * SR), Math.floor(2.8 * SR));
  check('gainDb scales the file exactly (-6 dB, offline, no dynamics)', Math.abs(want - got) < 0.2, `file ${want.toFixed(2)} dB expected, rendered ${got.toFixed(2)} dB`);
  check('the render starts with the file\'s first tone', tone(rl, SR, 0.15, 0.85, 440) > 20 * tone(rl, SR, 0.15, 0.85, 880), '');
  out.gainDb = { expected: +want.toFixed(2), rendered: +got.toFixed(2) };

  // ---- a cut: 2.5-4.5 s of the file (0.5 s of 880 Hz, then the fifth), looped, and a level of its own
  A.setCut('zz-test', { start: 2.5, end: 4.5 });
  const cutRaw = (await A.render('zz-test', { seconds: 4, raw: true, sampleRate: SR })).getChannelData(0);
  check('a cut starts where it is set (880 Hz first, not the file\'s 440 Hz start)', tone(cutRaw, SR, 0.1, 0.4, 880) > 20 * tone(cutRaw, SR, 0.1, 0.4, 440), '');
  check('and plays on into the file (the fifth after 0.5 s)', tone(cutRaw, SR, 0.8, 1.4, 330) > 20 * tone(cutRaw, SR, 0.8, 1.4, 880), '');
  // 2 s long, so it crossfades over 0.5 s: from 1.5 s the next pass fades in with the 880 Hz of its start
  const again = tone(cutRaw, SR, 1.7, 2.0, 880), first = tone(cutRaw, SR, 0.1, 0.4, 880);
  check('at its end it loops to its own start, not the file\'s (880 Hz again at 1.7-2.0 s, no 440 Hz)', again > 0.3 * first && again > 20 * tone(cutRaw, SR, 1.7, 2.0, 440), `${(again / first).toFixed(2)} of the first 880 Hz`);
  A.setCut('zz-test', { trimDb: -6 });
  const quieter = rmsDb((await A.render('zz-test', { seconds: 4, raw: true, sampleRate: SR })).getChannelData(0), Math.floor(0.8 * SR), Math.floor(1.4 * SR));
  const asCut = rmsDb(cutRaw, Math.floor(0.8 * SR), Math.floor(1.4 * SR));
  check('the cut\'s own level is added to the matched one (-6 dB)', Math.abs(asCut - quieter - 6) < 0.2, `${asCut.toFixed(2)} -> ${quieter.toFixed(2)} dB`);
  A.setCut('zz-test', null);
  const fullChain = await A.render('zz-test', { seconds: 8, sampleRate: SR });
  const gotFull = rmsDb(fullChain.getChannelData(0), Math.floor(1.2 * SR), Math.floor(2.8 * SR));
  check('through the whole master chain the level is still exactly file + gainDb (no compressor makeup, no squash)', Math.abs(want - gotFull) < 0.2, `expected ${want.toFixed(2)} dB, rendered ${gotFull.toFixed(2)} dB`);
  const hot = A.defineFile({ id: 'zz-hot', gainDb: 20, load: async () => fresh() }) && (await A.render('zz-hot', { seconds: 4, sampleRate: SR }));
  let hotPeak = 0; const hl = hot.getChannelData(0); for (let i = 0; i < hl.length; i++) hotPeak = Math.max(hotPeak, Math.abs(hl[i]));
  check('a file pushed far past 0 dBFS (+20 dB) is rounded by the safety clip, never above -0.3 dBFS', hotPeak <= 0.975 && hotPeak > 0.9, `peak ${(20 * Math.log10(hotPeak)).toFixed(2)} dBFS`);

  // ---- looping: the 6 s file for 20 s, offline and in real time, with no hole and no click at the crossfades
  const long = await A.render('zz-test', { seconds: 20, sampleRate: SR });
  const ll = long.getChannelData(0), win = Math.floor(SR * 0.1), levels = [];
  for (let at = 0; at + win <= ll.length; at += win) levels.push(rmsDb(ll, at, at + win));
  const sorted = levels.slice(8).sort((a, b) => a - b), median = sorted[Math.floor(sorted.length / 2)];
  const lowest = Math.min(...levels.slice(8, -2));
  check('offline: a 6 s file played for 20 s has no hole at the loop (lowest 100 ms within 3 dB of the median)', lowest > median - 3, `lowest ${lowest.toFixed(1)} dB, median ${median.toFixed(1)} dB`);
  const hop = 6 - 1.5;
  let stepIn = 0, stepOut = 0;
  for (let i = 1; i < ll.length; i++) {
    const d = Math.abs(ll[i] - ll[i - 1]), t = i / SR, nearJoin = [1, 2, 3, 4].some((k) => t > k * hop - 0.05 && t < k * hop + 1.6);
    if (nearJoin) stepIn = Math.max(stepIn, d); else if (t > 1) stepOut = Math.max(stepOut, d);
  }
  check('offline: the crossfades add no click (largest sample step at the joins is not above the steps elsewhere)', stepIn <= stepOut * 1.2 + 1e-4, `joins ${stepIn.toFixed(4)}, elsewhere ${stepOut.toFixed(4)}`);
  out.loopOffline = { medianDb: +median.toFixed(1), lowestDb: +lowest.toFixed(1) };

  // ---- real time: select, play, look at the meter for the whole 20 s
  A.setWorld({ typeId: 'terran', seed: 3 });
  A.select('zz-test');
  A.setVolume(1);
  const p0 = performance.now(), played = await A.play();
  check('play() resolves true, the track is resolved to the file and playing', played === true && A.state.playing && A.state.resolved === 'zz-test' && A.state.loading === null, JSON.stringify(A.state));
  const age0 = A.debug.age();
  check('the music starts at the file\'s beginning (age about 0 right after play)', age0 !== null && age0 < 0.3, `${age0?.toFixed(2)} s`);
  const pos0 = A.position();
  check('position() follows the file from its start', pos0 && pos0.id === 'zz-test' && pos0.seconds < 0.4, JSON.stringify(pos0));
  A.setCut('zz-test', { start: 3 });
  await sleep(700);
  const pos1 = A.position();
  check('a new start moves the playing music there at once', pos1 && pos1.seconds > 3.2 && pos1.seconds < 4.2, JSON.stringify(pos1));
  A.setCut('zz-test', null);
  await sleep(700);
  const meter = [];
  for (let i = 0; i < 200; i++) { await sleep(100); meter.push(db(A.level().rms)); }
  const m = meter.slice(10).sort((a, b) => a - b), mMedian = m[Math.floor(m.length / 2)];
  check('real time: 20 s of a 6 s file has no hole at the loops', Math.min(...meter.slice(8)) > mMedian - 4, `lowest ${Math.min(...meter.slice(8))} dB, median ${mMedian} dB`);
  check('the level is audible and plausible (-45 .. -5 dB rms)', mMedian > -45 && mMedian < -5, `${mMedian} dB`);
  out.loopRealtime = { medianDb: mMedian, lowestDb: Math.min(...meter.slice(8)), perSecond: meter.filter((_, i) => i % 10 === 0) };

  // ---- the file ignores the energy and the world
  const avg = async () => { let s = 0; for (let i = 0; i < 8; i++) { await sleep(100); s += A.level().rms ** 2; } return db(Math.sqrt(s / 8)); };
  A.setEnergy(0.1, { smooth: 0.1 }); await sleep(700); const lo = await avg();
  A.setEnergy(0.9, { smooth: 0.1 }); await sleep(700); const hi = await avg();
  A.setEnergy(0.5);
  check('setEnergy has no effect on a file track', Math.abs(hi - lo) < 1, `${lo} dB at energy 0.1, ${hi} dB at 0.9`);
  const ageA = A.debug.age();
  A.setWorld({ typeId: 'lava', seed: 77 });
  await sleep(2300);
  const ageB = A.debug.age();
  check('setWorld does not change or restart a file track', A.state.resolved === 'zz-test' && ageB > ageA + 2, `age ${ageA?.toFixed(1)} -> ${ageB?.toFixed(1)}, resolved ${A.state.resolved}`);
  A.select('auto');
  check('and choosing "auto" goes back to a generated track', !A.get(A.state.resolved).file, A.state.resolved);
  A.select('zz-test');
  await sleep(2500);

  // ---- volume, monitor, level
  A.setVolume(0.5); await sleep(500);
  const half = await avg();
  A.setVolume(1); await sleep(400);
  const full = await avg();
  check('setVolume scales a file track like any other (half is about -6 dB)', Math.abs(full - half - 6) < 1.5, `${full} dB at 1, ${half} dB at 0.5`);
  A.setMonitor(false); await sleep(400);
  check('monitor off: the meter still sees the file', (await avg()) > -45, '');
  A.setMonitor(true);

  // ---- fadeOut
  const fadeLevels = [];
  A.fadeOut(1).then(() => {});
  for (let i = 0; i < 16; i++) { await sleep(100); fadeLevels.push(db(A.level().rms)); }
  check('fadeOut(1) fades a file to silence', fadeLevels[fadeLevels.length - 1] < -60, fadeLevels.join(' '));
  await A.stop({ fade: 0.1 });

  // ---- recording: the first second of the recording is the first second of the file
  const record = async (ms, opts = {}) => {
    const t = performance.now(), rec = await A.startRecording(opts), waited = performance.now() - t;
    if (!rec) return null;
    const age = A.debug.age();
    const mr = new MediaRecorder(new MediaStream([rec.track]), { mimeType: 'audio/webm;codecs=opus' }), chunks = [];
    mr.ondataavailable = (e) => chunks.push(e.data);
    mr.start(250);
    await sleep(ms);
    await rec.stop(opts.fadeOut ?? 0.3);
    mr.stop();
    await new Promise((r) => { mr.onstop = r; });
    const audio = await new OfflineAudioContext(1, 1, SR).decodeAudioData(await new Blob(chunks).arrayBuffer());
    return { age, waited, x: audio.getChannelData(0), sr: audio.sampleRate, duration: audio.duration };
  };
  A.select('zz-test');
  const r1 = await record(3600);
  check('startRecording() with a file returns a track', !!r1, '');
  if (r1) {
    const first = rmsDb(r1.x, 0, r1.sr), t440 = tone(r1.x, r1.sr, 0.3, 0.9, 440), t880a = tone(r1.x, r1.sr, 0.3, 0.9, 880), t880b = tone(r1.x, r1.sr, 1.35, 1.9, 880), t440b = tone(r1.x, r1.sr, 1.35, 1.9, 440);
    check('the recording\'s first second holds audible music (not silent)', first > -45, `${first.toFixed(1)} dB rms in the first second`);
    check('and it is the file\'s beginning: 440 Hz first, then 880 Hz', t440 > 30 * t880a && t880b > 30 * t440b, `440 Hz at 0.3-0.9 s: ${(10 * Math.log10(t440 / t880a)).toFixed(0)} dB over 880 Hz; 880 Hz at 1.35-1.9 s: ${(10 * Math.log10(t880b / t440b)).toFixed(0)} dB over 440 Hz`);
    check('the music begins when startRecording() returns (age about 0)', r1.age !== null && r1.age < 0.3, `${r1.age?.toFixed(2)} s`);
    out.recording = { firstSecondDb: +first.toFixed(1), duration: +r1.duration.toFixed(2) };
  }
  await sleep(1200);
  check('after a recording the music stops when it was not playing before', !A.state.playing, JSON.stringify(A.state));

  // ---- recording while the file is already playing: it restarts at the beginning, nothing of the old pass leaks in
  await A.play();
  await sleep(3200);                                  // well into the second part of the file
  const r2 = await record(2400);
  check('a recording over a playing file restarts it from its beginning (440 Hz first)', r2 && tone(r2.x, r2.sr, 0.3, 0.9, 440) > 30 * tone(r2.x, r2.sr, 0.3, 0.9, 880), '');
  check('and the music keeps playing afterwards (it was playing before)', A.state.playing, '');
  await A.stop({ fade: 0.1 });

  // ---- selecting a file while generated music plays: the file is decoded, then the music crossfades to it
  A.defineFile({ id: 'zz-later', gainDb: -6, load: async () => { await sleep(700); return fresh(); } });
  A.select('weightless');
  await A.play();
  await sleep(2500);
  A.select('zz-later');
  const loadingNow = A.state.loading;
  check('selecting an undecoded file while playing shows "loading" and keeps the old music', loadingNow === 'zz-later' && A.state.resolved === 'zz-later' && A.debug.instances.filter((i) => i.endAt === undefined)[0].def.id === 'weightless', `${loadingNow}`);
  await sleep(6500);
  const nowPlaying = A.debug.instances.filter((i) => i.endAt === undefined).map((i) => i.def.id);
  check('then the music crossfades to the file', JSON.stringify(nowPlaying) === '["zz-later"]' && A.state.loading === null && db(A.level().rms) > -45, `${nowPlaying} ${db(A.level().rms)} dB`);
  A.select('tidal');
  await sleep(6500);
  check('and back to a generated track', JSON.stringify(A.debug.instances.filter((i) => i.endAt === undefined).map((i) => i.def.id)) === '["tidal"]', '');
  await A.stop({ fade: 0.1 });

  // ---- stop() while a file is still being decoded: the play() that waits for it gives up, nothing starts afterwards
  A.defineFile({ id: 'zz-late', load: async () => { await sleep(900); return fresh(); } });
  A.select('zz-late');
  const waiting = A.play();
  await sleep(200);
  await A.stop({ fade: 0.1 });
  const started = await waiting;
  await sleep(300);
  check('stop() during a decode cancels the pending play(): it resolves false and nothing starts', started === false && !A.state.playing && A.debug.instances.filter((i) => i.endAt === undefined).length === 0, `${started} ${JSON.stringify(A.state)}`);

  // ---- a file that cannot be loaded while music plays: the old music goes on and the selection goes back to it
  A.defineFile({ id: 'zz-broken', load: async () => { await sleep(300); throw new Error('gone'); } });
  A.select('transit');
  await A.play();
  await sleep(1500);
  A.select('zz-broken');
  await sleep(1500);
  check('a file that fails to load while music plays: the selection goes back to what is playing', A.state.track === 'transit' && A.state.resolved === 'transit' && A.state.playing && A.state.loading === null, JSON.stringify(A.state));
  await A.stop({ fade: 0.1 });

  // ---- a recording that has to wait for the decode returns only when the music can start
  A.defineFile({ id: 'zz-wait', load: async () => { await sleep(900); return fresh(); } });
  A.select('zz-wait');
  const r3 = await record(1600);
  check('startRecording() waits for the decode and the music begins with its first frame', r3 && r3.waited > 700 && r3.age < 0.3 && tone(r3.x, r3.sr, 0.3, 0.9, 440) > 30 * tone(r3.x, r3.sr, 0.3, 0.9, 880), r3 && `${r3.waited.toFixed(0)} ms wait, age ${r3.age?.toFixed(2)}`);
  A.select('off');
  check('no errors were reported by the page', window.__ws.errors.length === 0, window.__ws.errors.join(' | '));
  return { ...out, failed: checks.filter((c) => !c.ok).length, checks };
})()
