// Tests for the music system: the track registry, the world-to-track mapping and the composition itself (as plain events,
// without any audio): determinism, independence from scheduling chunks, harmony, energy and the API when audio is unsupported;
// file tracks (defineFile) as far as they can be tested without Web Audio, and in real Web Audio through headless Chrome.
//   node --test test/music.test.mjs                  (the Chrome part is skipped without Google Chrome and ffmpeg, or with SKIP_CHROME=1)
// The sound itself is measured by test/browser/music-check.mjs (headless Chrome and ffmpeg).
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadGenerator } from '../tools/spec-loader.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WS = loadGenerator(root, /^src\/audio\/(audio|tracks)\.js$/);
const A = WS.audio;
const plain = (v) => JSON.parse(JSON.stringify(v));
const PITCHED = ['pad', 'sub', 'chime', 'pluck', 'keys', 'lead', 'bass', 'choir', 'piano'];
const pcOf = (m) => ((Math.round(m) % 12) + 12) % 12;

test('the track list is complete and well formed', () => {
  assert.ok(A.tracks.length >= 6, 'at least six tracks');
  const ids = A.tracks.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length, 'unique ids');
  for (const t of A.tracks) {
    assert.match(t.id, /^[a-z]+$/);
    for (const k of ['name', 'mood', 'blurb']) assert.ok(typeof t[k] === 'string' && t[k].length > 2, `${t.id}.${k}`);
    assert.equal(A.get(t.id).id, t.id);
  }
  assert.equal(A.get('nope'), null);
});

test('every visible world type gets a valid track and every track is used', () => {
  const ids = new Set(A.tracks.map((t) => t.id)), used = {};
  const types = WS.gen.visibleTypes();
  assert.ok(types.length >= 100);
  for (const t of types) {
    const id = A.suggest({ typeId: t.id, family: t.family, category: t.category });
    assert.ok(ids.has(id), `${t.id} -> ${id}`);
    (used[id] ||= []).push(t.id);
    assert.equal(A.suggest({ typeId: t.id }), id, `${t.id}: the table alone decides`);
  }
  for (const id of ids) assert.ok((used[id] || []).length >= 5, `${id} is used by ${(used[id] || []).length} types`);
});

test('the mapping table covers every visible type exactly once and names no type that does not exist', () => {
  const all = new Set(WS.gen.TYPES.map((t) => t.id)), seen = new Map();
  for (const [id, track] of Object.entries(A.theory.BY_TYPE)) { assert.ok(all.has(id), `${id} is not a world type`); seen.set(id, track); }
  for (const t of WS.gen.visibleTypes()) assert.ok(seen.has(t.id), `${t.id} has no track`);
  const flat = Object.values(A.theory.MAP).flat();
  assert.equal(new Set(flat).size, flat.length, 'a type appears under two tracks');
});

test('suggest never throws and falls back sensibly for unknown or partial worlds', () => {
  for (const junk of [undefined, null, 0, 'x', [], {}, { typeId: 42 }, { typeId: {} }, { physical: null }, { physical: { meanTempC: NaN } }]) {
    assert.ok(A.get(A.suggest(junk)), `junk ${JSON.stringify(junk)}`);
  }
  assert.equal(A.suggest({ typeId: 'brand-new', baseType: 'ocean' }), 'tidal', 'a derived type follows its base');
  assert.equal(A.suggest({ typeId: 'brand-new', family: 'ringworld' }), 'transit');
  assert.equal(A.suggest({ typeId: 'brand-new', family: 'asteroids' }), 'belt');
  assert.equal(A.suggest({ typeId: 'brand-new', family: 'dyson' }), 'cathedral');
  assert.equal(A.suggest({ typeId: 'brand-new', family: 'habitat' }), 'outpost');
  assert.equal(A.suggest({ typeId: 'brand-new', family: 'terrestrial', category: 'Special / Artificial' }), 'outpost');
  assert.equal(A.suggest({ typeId: 'brand-new', family: 'terrestrial', category: 'Telluric / Cold' }), 'aurora');
  assert.equal(A.suggest({ typeId: 'brand-new', family: 'terrestrial', category: 'Telluric / Dry' }), 'ember');
  assert.equal(A.suggest({ typeId: 'brand-new', family: 'terrestrial', category: 'Telluric / Wet' }), 'tidal');
  assert.equal(A.suggest({ typeId: 'brand-new', family: 'terrestrial', category: 'Telluric / Temperate' }), 'weightless');
  assert.equal(A.suggest({ typeId: 'brand-new', family: 'terrestrial', category: 'Telluric / Mystery', physical: { meanTempC: 300 } }), 'ember');
  assert.equal(A.suggest({ typeId: 'brand-new', family: 'terrestrial', category: 'Telluric / Mystery', physical: { waterPct: 90 } }), 'tidal');
});

const SEEDS = [1, 7, 4096, 99991];

test('a score is a pure function of its seed', () => {
  for (const t of A.tracks) {
    for (const seed of SEEDS) {
      const a = A.plan(t.id, { seed, seconds: 150 }), b = A.plan(t.id, { seed, seconds: 150 });
      assert.deepEqual(plain(a), plain(b), `${t.id} seed ${seed}`);
      assert.ok(a.events.length > 20, `${t.id} seed ${seed} has music`);
    }
    const x = A.plan(t.id, { seed: 1, seconds: 150 }), y = A.plan(t.id, { seed: 2, seconds: 150 });
    assert.notDeepEqual(plain(x.events), plain(y.events), `${t.id}: different seeds differ`);
  }
});

test('the schedule does not depend on how the scheduler chops time', () => {
  for (const t of A.tracks) {
    const whole = A.plan(t.id, { seed: 5, seconds: 120 }).events;
    for (const chunk of [0.2, 3, 7.3, 41]) assert.deepEqual(plain(A.plan(t.id, { seed: 5, seconds: 120, chunk }).events), plain(whole), `${t.id} chunk ${chunk}`);
  }
});

test('events are well formed and the first seconds are an intro, not a wall of notes', () => {
  for (const t of A.tracks) {
    const { events } = A.plan(t.id, { seed: 3, seconds: 90 });
    let last = -1;
    for (const e of events) {
      assert.ok(Number.isFinite(e.t) && e.t >= 0 && e.t >= last, `${t.id}: ordered times`);
      last = e.t;
      if (PITCHED.includes(e.kind)) assert.ok(e.midi >= 20 && e.midi <= 110, `${t.id} ${e.kind} pitch ${e.midi}`);
      if (e.vel !== undefined) assert.ok(e.vel >= 0 && e.vel <= 1.6, `${t.id} ${e.kind} velocity ${e.vel}`);
      if (e.dur !== undefined) assert.ok(e.dur > 0, `${t.id} ${e.kind} duration`);
    }
    assert.ok(events.some((e) => e.t < 3 && ['pad', 'sub', 'keys'].includes(e.kind)), `${t.id}: something sounds within 3 s`);
    const early = events.filter((e) => e.t < 4 && ['chime', 'pluck', 'bass'].includes(e.kind) && e.kind !== 'bass');
    assert.ok(early.length <= 2, `${t.id}: the intro stays sparse`);
  }
});

test('no chromatic accidents: every track stays inside one seven note mode, in every seed', () => {
  for (const t of A.tracks) {
    for (const seed of SEEDS) {
      const pcs = new Set();
      for (const e of A.plan(t.id, { seed, seconds: 240 }).events) if (PITCHED.includes(e.kind)) pcs.add(pcOf(e.midi));
      assert.ok(pcs.size <= 7, `${t.id} seed ${seed} uses ${pcs.size} pitch classes: ${[...pcs].sort((a, b) => a - b)}`);
    }
  }
});

test('melodic notes never rub against the pad: no minor second or minor ninth to a sounding note', () => {
  for (const t of A.tracks) {
    let checked = 0, clashes = 0, keys = 0, keyClashes = 0;
    for (const seed of [2, 11, 305, 8080]) {
      const { events } = A.plan(t.id, { seed, seconds: 200 });
      const pads = events.filter((e) => e.kind === 'pad');
      for (const e of events) {
        if (!['chime', 'pluck', 'lead', 'keys', 'piano', 'ping'].includes(e.kind) || e.midi < 60) continue;
        // pad notes in their sustain (not the release of the chord that just ended, not the attack of a new one)
        const sounding = pads.filter((p) => p.t + 2 <= e.t && e.t <= p.t + p.dur - 3.5);
        if (!sounding.length) continue;
        const rubs = sounding.some((p) => { const d = Math.abs(e.midi - p.midi); return d === 1 || d === 13; });
        if (e.kind === 'keys') { keys++; if (rubs) keyClashes++; } else { checked++; if (rubs) clashes++; }
      }
    }
    assert.ok(checked + keys >= 5 || t.id === 'cathedral', `${t.id}: ${checked + keys} melodic notes checked`); // the cathedral has no melody, only chords
    assert.equal(clashes, 0, `${t.id}: ${clashes} of ${checked} melodic notes rub against a pad note`);
    // the electric piano also rolls whole chords, whose own voicing may hold a wide major seventh against a held note
    assert.ok(keyClashes <= keys * 0.01, `${t.id}: ${keyClashes} of ${keys} keys notes rub against a pad note`);
  }
});

test('energy changes the density of notes, not the piece', () => {
  for (const id of ['weightless', 'aurora', 'tidal', 'transit']) {
    const kinds = { weightless: ['chime'], aurora: ['pluck'], tidal: ['keys'], transit: ['bass'] }[id];
    const count = (energy) => A.plan(id, { seed: 9, seconds: 180, energy }).events.filter((e) => kinds.includes(e.kind)).length;
    const low = count(0.1), high = count(0.9);
    assert.ok(high > low * 1.15, `${id}: ${low} notes at energy 0.1 against ${high} at 0.9`);
    assert.ok(high < low * 4, `${id}: not a different piece`);
  }
});

test('the registry and state degrade quietly where Web Audio is unavailable', async () => {
  assert.equal(A.supported, false, 'no AudioContext in this context');
  assert.deepEqual(plain(A.state), { track: 'off', resolved: null, playing: false, volume: 0.8, monitor: true, energy: 0.5, seed: 1, loading: null });
  assert.equal(await A.play(), false);
  assert.equal(await A.startRecording(), null);
  assert.equal(await A.render('weightless', { seconds: 1 }), null);
  assert.deepEqual(plain(A.level()), { rms: 0, peak: 0, db: -120 });
  await A.fadeOut(0.01);
  await A.stop({ fade: 0 });
  const seen = [];
  const off = A.on('change', (s) => seen.push(s.track));
  A.select('nope');
  assert.equal(A.state.track, 'off', 'an unknown track is ignored');
  A.select('abyss');
  assert.equal(A.state.track, 'abyss');
  assert.equal(A.state.resolved, 'abyss');
  A.select('auto');
  A.setWorld({ typeId: 'ocean', seed: 12 });
  assert.equal(A.state.resolved, 'tidal');
  assert.equal(A.state.seed, ((12 ^ WS.core.rng.hashString('ocean')) >>> 0));
  A.setWorld({ typeId: 'lava', seed: 12 });
  assert.equal(A.state.resolved, 'ember');
  A.setVolume(7); assert.equal(A.state.volume, 1);
  A.setVolume(-2); assert.equal(A.state.volume, 0);
  A.setVolume(0.8);
  A.setMonitor(false); assert.equal(A.state.monitor, false);
  A.setMonitor(true);
  A.setEnergy(3); assert.equal(A.state.energy, 1);
  A.setEnergy(0.5);
  A.select('off');
  assert.equal(A.state.resolved, null);
  assert.ok(seen.includes('abyss') && seen.includes('auto') && seen.includes('off'));
  off();
  const n = seen.length;
  A.select('tidal');
  assert.equal(seen.length, n, 'a removed listener stays quiet');
  A.select('off');
});

// ------------------------------------------------------------------------------------------------------ file tracks
/** a WAV as an ArrayBuffer, built here: what a loader would hand to defineFile */
function wavBytes(seconds, sr = 8000) {
  const n = Math.floor(sr * seconds), buf = new ArrayBuffer(44 + n * 2), dv = new DataView(buf), w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, sr, true); dv.setUint32(28, sr * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, Math.round(Math.sin((2 * Math.PI * 440 * i) / sr) * 0.3 * 32767), true);
  return buf;
}

test('file tracks: defineFile lists a track, keeps the generated ones and never joins "auto"', async () => {
  const W = loadGenerator(root, /^src\/audio\/(audio|tracks)\.js$/); // a context of its own: the registry is global state
  const F = W.audio, generated = F.tracks.map((t) => t.id);
  const list = F.tracks;                                              // a page that holds the list keeps seeing it grow
  let loads = 0;
  assert.equal(F.defineFile({ id: 'my-song', name: 'My song', mood: 'slow, wide', blurb: 'My own music.', seconds: 88, load: async () => { loads++; return wavBytes(1); } }), true);
  assert.equal(F.tracks, list, 'the list is extended in place');
  assert.deepEqual(plain(F.tracks.map((t) => t.id)), [...generated, 'my-song'], 'file tracks come after the generated ones');
  assert.deepEqual(plain(F.tracks.at(-1)), { id: 'my-song', name: 'My song', mood: 'slow, wide', blurb: 'My own music.', group: 'Your music', seconds: 88, duration: 88, start: 0, end: null, trimDb: 0, file: true });
  assert.equal(F.get('my-song').gainDb, -3, 'the default gainDb');
  assert.equal(F.get('my-song').file, true);
  assert.ok(F.tracks.slice(0, -1).every((t) => !t.file && t.group === undefined), 'generated entries keep their shape');
  F.defineFile({ id: 'my-other', group: 'Elsewhere', gainDb: -5.5, load: async () => wavBytes(1) });
  assert.deepEqual(plain([F.get('my-other').group, F.get('my-other').gainDb, F.get('my-other').name]), ['Elsewhere', -5.5, 'my-other']);
  F.defineFile({ id: 'my-song', name: 'My song again', load: async () => wavBytes(1) });
  assert.equal(F.tracks.filter((t) => t.id === 'my-song').length, 1, 'defining an id again replaces it');
  assert.equal(F.tracks.find((t) => t.id === 'my-song').name, 'My song again');
  // refused
  assert.equal(F.defineFile({ id: 'weightless', load: async () => wavBytes(1) }), false, 'a generated track keeps its id');
  assert.equal(F.get('weightless').file, undefined);
  for (const bad of [null, undefined, {}, { id: 'x' }, { id: '', load: async () => 0 }, { id: 'off', load: async () => 0 }, { id: 'auto', load: async () => 0 }, { load: async () => 0 }]) assert.equal(F.defineFile(bad), false, JSON.stringify(bad));
  // 'auto' and the world only ever name generated tracks
  const types = W.gen.visibleTypes();
  for (const t of types) assert.equal(F.get(F.suggest({ typeId: t.id, family: t.family, category: t.category })).file, undefined, `${t.id} must not map to a file`);
  assert.equal(F.get(F.suggest({})).file, undefined);
  F.select('my-song');
  assert.deepEqual(plain([F.state.track, F.state.resolved]), ['my-song', 'my-song']);
  F.setWorld({ typeId: 'lava', seed: 3 });
  assert.equal(F.state.resolved, 'my-song', 'the world does not change a file track');
  F.select('auto');
  assert.equal(F.get(F.state.resolved).file, undefined, 'auto picks a generated track');
  F.select('my-song');
  // without Web Audio nothing can play, nothing loads and nothing hangs
  assert.equal(await F.play(), false);
  assert.equal(await F.startRecording(), null);
  assert.equal(await F.preload('my-song'), false);
  assert.equal(await F.preload('weightless'), true);
  assert.equal(await F.preload('nobody'), false);
  assert.equal(loads, 0, 'nothing was loaded');
  assert.equal(F.state.loading, null);
  assert.equal(F.plan('my-song').events.length, 0, 'a file has no notes');
  assert.equal(await F.render('my-song', { seconds: 1 }), null);
});

test('file tracks: a cut chooses the part that plays and its level, and the list shows what plays', () => {
  const F = loadGenerator(root, /^src\/audio\/(audio|tracks)\.js$/).audio;
  let changes = 0;
  F.on('change', () => changes++);
  assert.equal(F.setCut('later-song', { start: 12, end: 50 }), true, 'a cut can wait for its track');
  F.defineFile({ id: 'later-song', seconds: 100, load: async () => wavBytes(1) });
  const entry = () => plain(F.tracks.find((t) => t.id === 'later-song'));
  assert.deepEqual([entry().start, entry().end, entry().seconds, entry().duration], [12, 50, 38, 100], 'seconds is what plays, duration the whole file');
  const before = changes;
  assert.equal(F.setCut('later-song', { end: null }), true);
  assert.deepEqual([entry().start, entry().end, entry().seconds], [12, null, 88], 'fields not given are kept');
  assert.ok(changes > before, 'the page hears about it');
  F.setCut('later-song', { trimDb: 30 });
  assert.equal(F.cutOf('later-song').trimDb, 12, 'the level is kept within 12 dB');
  // kept inside the file: a part is at least a second long, and an end before the start plays to the end
  F.setCut('later-song', { start: 150 });
  assert.deepEqual(plain(F.cutOf('later-song')), { start: 99, end: null, trimDb: 12, duration: 100 });
  F.setCut('later-song', { start: 40, end: 40.5 });
  assert.deepEqual([F.cutOf('later-song').start, F.cutOf('later-song').end], [40, 41]);
  F.setCut('later-song', { start: 40, end: 10 });
  assert.equal(F.cutOf('later-song').end, null);
  F.setCut('later-song', { start: 5, end: 99.99 });
  assert.equal(F.cutOf('later-song').end, null, 'an end at the file\'s end is no end');
  // refused, and nothing changes
  for (const bad of [{ start: -1 }, { start: 'x' }, { end: NaN }, { trimDb: null }]) assert.equal(F.setCut('later-song', bad), false, JSON.stringify(bad));
  assert.equal(F.setCut('weightless', { start: 3 }), false, 'a generated track has no cut');
  assert.equal(F.setCut('', { start: 3 }), false);
  assert.equal(F.cutOf('weightless'), null);
  assert.equal(F.cutOf('later-song').start, 5);
  // back to the whole file; a track taken away forgets its cut
  F.setCut('later-song', null);
  assert.deepEqual(plain(F.cutOf('later-song')), { start: 0, end: null, trimDb: 0, duration: 100 });
  F.setCut('later-song', { start: 20 });
  F.undefineFile('later-song');
  F.defineFile({ id: 'later-song', seconds: 100, load: async () => wavBytes(1) });
  assert.equal(F.cutOf('later-song').start, 0);
  assert.equal(F.position(), null, 'nothing plays without Web Audio');
});

const CHROME = process.env.CHROME_BIN || ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => existsSync(p));
const HAS_FFMPEG = spawnSync('ffmpeg', ['-version']).status === 0;
test('file tracks in real Web Audio: decode, play, record from the first frame, loop without a hole, fade, preload (headless Chrome)', {
  skip: !CHROME || !HAS_FFMPEG || process.env.SKIP_CHROME ? 'needs Google Chrome and ffmpeg (SKIP_CHROME=1 skips it)' : false, timeout: 400000,
}, () => {
  // builds a WAV in the page and runs test/browser/music-files.js: about a minute, nothing is played aloud
  const r = spawnSync(process.execPath, [path.join(root, 'test', 'browser', 'music-check.mjs'), '--files', '--out', os.tmpdir()], { encoding: 'utf8', timeout: 380000 });
  assert.equal(r.status, 0, `${r.stdout.split('\n').filter((l) => /^FAIL|checks FAILED/.test(l)).join('\n')}\n${r.stderr.slice(-1500)}`);
  assert.match(r.stdout, /all \d+ checks passed/);
});
