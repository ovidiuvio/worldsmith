// Music added inside the app (src/audio/own.js): listing, ids, what is refused, removing, restoring after a reload, a browser
// that will not store, and the loudness measure. No Chrome: storage and decoding are stand-ins.
//   node --test test/music-own.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGenerator } from '../tools/spec-loader.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const plain = (v) => JSON.parse(JSON.stringify(v));
const file = (name, { type = 'audio/mpeg', size = 1000 } = {}) => ({ name, type, size, arrayBuffer: async () => new ArrayBuffer(8) });
/** an IndexedDB stand-in: add refuses a taken id as IndexedDB does */
const memory = (kept = new Map()) => ({
  kept,
  all: async () => [...kept.values()],
  add: async (r) => { if (kept.has(r.id)) throw Object.assign(new Error('Key already exists'), { name: 'ConstraintError' }); kept.set(r.id, r); },
  delete: async (id) => { kept.delete(id); },
});

/** a page with nothing added yet, over this store; `copy` marks the page's own copy of a file */
function page(store = memory()) {
  const A = loadGenerator(root, /^src\/audio\/(audio|own)\.js$/).audio;
  A.own.store = store;
  A.own.copy = async (f) => ({ ...f, copied: true });
  A.own.analyse = async () => ({ seconds: 61.5, gainDb: -2.4 });
  return A;
}

test('an added file is a track of its own group, selectable and stored', async () => {
  const store = memory(), A = page(store);
  const r = plain(await A.own.add([file('My_Song.mp3')]));
  assert.deepEqual(r, { added: ['own:my-song'], known: [], failed: [], unsaved: [] });
  const t = A.tracks.find((x) => x.id === 'own:my-song');
  assert.deepEqual(plain([t.name, t.group, t.seconds, t.file]), ['My Song', 'Your music', 61.5, true]);
  assert.equal(A.own.has('own:my-song'), true);
  assert.equal(store.kept.get('own:my-song').gainDb, -2.4);
  assert.equal(store.kept.get('own:my-song').data.copied, true, 'the stored bytes are a copy, not the picked file');
  A.select('own:my-song');
  assert.equal(A.state.track, 'own:my-song');
});

test('the same file is not added twice, and a different one with the same name gets its own id', async () => {
  const A = page();
  await A.own.add([file('a.mp3')]);
  const r = plain(await A.own.add([file('a.mp3'), file('a.mp3', { size: 2000 })]));
  assert.deepEqual([r.known, r.added], [['own:a'], ['own:a-2']]);
});

test('two additions at once do not share an id', async () => {
  const A = page();
  const [x, y] = await Promise.all([A.own.add([file('a.mp3')]), A.own.add([file('a.mp3', { size: 2000 })])]);
  assert.deepEqual(plain([x.added, y.added]), [['own:a'], ['own:a-2']]);
});

test('what cannot be taken is said and left out', async () => {
  const A = page();
  A.own.analyse = async (f) => {
    if (f.name === 'broken.mp3') throw new Error('bad data');
    if (f.name === 'mix.mp3') throw Object.assign(new Error('too long'), { reason: 'longer than 30 minutes' });
    return { seconds: 1, gainDb: 0 };
  };
  A.own.copy = async (f) => { if (f.name === 'moved.mp3') throw new Error('NotReadableError'); return f; };
  const r = plain(await A.own.add([
    file('notes.txt', { type: 'text/plain' }), file('movie.mp4', { type: 'video/mp4' }), file('huge.wav', { type: 'audio/wav', size: 100 * 1048576 }),
    file('broken.mp3'), file('mix.mp3'), file('moved.mp3'), file('untyped.opus', { type: '' }), file('voice.webm', { type: 'video/webm' }),
  ]));
  assert.deepEqual(r.added, ['own:untyped', 'own:voice'], 'an audio .webm is typed as video, and is taken');
  assert.deepEqual(r.failed, [
    { name: 'notes.txt', reason: 'not an audio file' }, { name: 'movie.mp4', reason: 'not an audio file' },
    { name: 'huge.wav', reason: 'larger than 80 MB' }, { name: 'broken.mp3', reason: 'this browser cannot play it' },
    { name: 'mix.mp3', reason: 'longer than 30 minutes' }, { name: 'moved.mp3', reason: 'it could not be read' },
  ]);
});

test('another tab that stored the same id first is never overwritten', async () => {
  const store = memory(), A = page(store);
  store.kept.set('own:song', { id: 'own:song', name: 'Song', size: 5, data: 'other tab' });   // stored after this page listed its tracks
  const r = plain(await A.own.add([file('Song.mp3')]));
  assert.deepEqual(r.added, ['own:song-2']);
  assert.equal(store.kept.get('own:song').data, 'other tab');
  assert.equal(store.kept.get('own:song-2').name, 'Song');
});

test('stored tracks are listed again after a reload, in the order they were added', async () => {
  const store = memory();
  store.kept.set('own:later', { id: 'own:later', name: 'Later', size: 1, seconds: 3, gainDb: -1, added: 2, data: null });
  store.kept.set('own:first', { id: 'own:first', name: 'First', size: 1, seconds: 2, gainDb: -1, added: 1, data: null });
  const A = page(store);
  await A.own.restore();
  assert.deepEqual(plain(A.tracks.filter((t) => t.file).map((t) => t.id)), ['own:first', 'own:later']);
});

test('removing forgets the track and the stored copy, and moves the selection to auto', async () => {
  const store = memory(), A = page(store);
  await A.own.add([file('gone.mp3')]);
  A.select('own:gone');
  let changes = 0;
  A.on('change', () => changes++);
  assert.equal(await A.own.remove('own:gone'), true);
  assert.equal(A.state.track, 'auto');
  assert.equal(A.get('own:gone'), null);
  assert.equal(A.tracks.some((t) => t.id === 'own:gone'), false);
  assert.equal(store.kept.size, 0);
  assert.ok(changes > 0, 'the page hears about it');
  assert.equal(await A.own.remove('own:gone'), false);
});

test('only file tracks can be taken off the list', () => {
  const A = page(), generated = A.tracks.length;
  assert.equal(A.undefineFile('nope'), false);
  A.define({ id: 'made', name: 'Made', mood: 'm', blurb: 'b' });
  assert.equal(A.undefineFile('made'), false);
  assert.equal(A.tracks.length, generated + 1);
});

test('a browser that will not store still plays the track until the page is closed', async () => {
  const A = page({ all: async () => [], add: async () => { throw new Error('quota'); }, delete: async () => {} });
  const r = plain(await A.own.add([file('a.mp3')]));
  assert.deepEqual([r.added, r.unsaved], [['own:a'], ['own:a']]);
  const B = page(null);
  assert.deepEqual(plain((await B.own.add([file('b.mp3')])).unsaved), ['own:b']);
});

test('a track that was never stored can be removed where the store does not open', async () => {
  const broken = async () => { throw new Error('the database could not be opened'); };
  const A = page({ all: broken, add: broken, delete: broken });
  await A.own.add([file('a.mp3')]);
  assert.equal(await A.own.remove('own:a'), true);
  assert.equal(A.own.has('own:a'), false);
});

test('a track whose stored copy cannot be deleted stays listed', async () => {
  const store = memory(), A = page(store);
  await A.own.add([file('a.mp3')]);
  store.delete = async () => { throw new Error('locked'); };
  await assert.rejects(A.own.remove('own:a'), /locked/);
  assert.equal(A.own.has('own:a'), true);
});

test('loudness follows BS.1770: a stereo 997 Hz sine peaking at -20 dBFS reads -20 LUFS, and silence around it is gated out', () => {
  const A = page(), rate = 48000, amp = 10 ** (-20 / 20);
  const tone = Float32Array.from({ length: rate * 5 }, (_, i) => amp * Math.sin((2 * Math.PI * 997 * i) / rate));
  const m = A.own.loudness([tone, tone], rate);
  assert.ok(Math.abs(m.lufs + 20) < 0.1, `${m.lufs} LUFS`);
  assert.ok(Math.abs(m.peak + 20) < 0.01, `${m.peak} dBFS`);
  assert.equal(A.own.gainFor(m), 4);
  const padded = new Float32Array(rate * 15);
  padded.set(tone);
  assert.ok(Math.abs(A.own.loudness([padded, padded], rate).lufs + 20) < 0.3, 'the silent 10 s do not pull it down');
  assert.equal(A.own.loudness([new Float32Array(rate)], rate).lufs, -Infinity);
  assert.equal(A.own.gainFor({ lufs: -Infinity, peak: -Infinity }), -3);
  const low = Float32Array.from({ length: 22050 * 5 }, (_, i) => amp * Math.sin((2 * Math.PI * 997 * i) / 22050));
  assert.ok(Math.abs(A.own.loudness([low, low], 22050).lufs + 20) < 0.1, 'the same at the rate tracks are measured at');
});
