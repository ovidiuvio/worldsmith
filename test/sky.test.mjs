// Tests for the pure part of the sky (src/gen/sky-kinds.js): which pipeline draws a world's sky and what it is asked to show.  No npm dependencies, no Chrome.
//   node --test test/sky.test.mjs
// The rendering itself is judged on pictures (tools/sky-lab.mjs, docs/SKY.md); here the choices must be deterministic, well formed and honest to the spec.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGenerator } from '../tools/spec-loader.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WS = loadGenerator(root);
const K = WS.gen.sky;
const plain = (v) => JSON.parse(JSON.stringify(v));
const same = (a, b, msg) => assert.deepEqual(plain(a), plain(b), msg);
const withSky = (sky) => ({ sky });

test('the sky gen module is loaded and knows the four layers', () => {
  assert.ok(K, 'WS.gen.sky exists');
  assert.deepEqual(plain(K.LAYERS), ['galaxy', 'nebula', 'stars', 'lens']);
  assert.ok(Array.isArray(K.KINDS));
});

test('the pipeline: classic and cosmos can be asked for, anything else is the default', () => {
  assert.equal(K.mode(withSky({ kind: 'classic' })), 'classic');
  assert.equal(K.mode(withSky({ kind: 'cosmos' })), 'cosmos');
  assert.equal(K.mode(null), K.mode({}), 'no spec, no sky: the default');
  assert.equal(K.mode(withSky({ kind: 'no-such-kind' })), K.mode({}), 'an unknown kind is ignored');
  for (const k of K.KINDS) assert.equal(K.mode(withSky({ kind: k.id })), 'cosmos', 'a vista is drawn by the cosmos sky: ' + k.id);
});

test('the layer filter is a comma list, in the order of the layers, and an empty one means all of them', () => {
  assert.deepEqual(plain(K.layers(withSky({}))), plain(K.LAYERS));
  assert.deepEqual(plain(K.layers(withSky({ layers: '' }))), plain(K.LAYERS));
  assert.deepEqual(plain(K.layers(withSky({ layers: 'stars, galaxy' }))), ['galaxy', 'stars']);
  assert.deepEqual(plain(K.layers(withSky({ layers: 'lens,nebula,lens,nothing' }))), ['nebula', 'lens']);
  assert.deepEqual(plain(K.layers(withSky({ layers: 42 }))), plain(K.LAYERS), 'a filter that is not text is ignored');
});

test('describe: every module is asked for something, the overlay of spec.sky.cosmos wins module by module, and it is deterministic', () => {
  const spec = WS.gen.createSpec('terran', 11);
  const a = K.describe(spec), b = K.describe(plain(spec));
  assert.deepEqual(plain(a), plain(b));
  assert.ok(K.KINDS.some((k) => k.id === a.kind) || a.kind === 'milky-way');
  for (const id of K.LAYERS) assert.equal(typeof a.intent[id], 'object', 'an intent for ' + id);
  const over = K.describe(withSky({ cosmos: { galaxy: { view: 'outside' }, lens: { kind: 'blackhole', size: 0.03 } } }));
  assert.equal(over.intent.galaxy.view, 'outside');
  assert.equal(over.intent.lens.kind, 'blackhole');
  assert.equal(over.intent.lens.size, 0.03);
  assert.deepEqual(plain(over.intent.nebula), plain(K.describe(withSky({})).intent.nebula), 'the other modules keep the intent of the vista');
});

test('the overlay is merged deeply and never writes into the vista (a recipe is shared by every world that uses it)', () => {
  const before = plain(K.KINDS);
  const spec = withSky({ cosmos: { nebula: { palette: { hero: 'sho' } } } });
  const one = K.describe(spec);
  one.intent.nebula.palette.hero = 'changed';
  one.intent.galaxy.touched = true;
  assert.deepEqual(plain(K.KINDS), before, 'the recipes are untouched');
  assert.equal(K.describe(spec).intent.nebula.palette.hero, 'sho', 'a second description is not affected by changes made to the first');
  assert.equal(K.describe(spec).intent.galaxy.touched, undefined);
});

// ---- the vistas (kinds of sky) --------------------------------------------------------------------------------------
const IDS = K.KINDS.map((k) => k.id);
const finite = (v) => (typeof v === 'number' ? Number.isFinite(v) : Array.isArray(v) ? v.every(finite) : v && typeof v === 'object' ? Object.values(v).every(finite) : typeof v !== 'function');
/** a world of one type whose sky seed is `seed` (choose() and describe() read only the type and that seed) */
const world = (type = 'terran', seed = 1, sky = {}) => { const s = WS.gen.createSpec(type, 3); Object.assign(s.sky, { seed }, sky); return s; };

test('the vistas: unique kebab-case ids, a label and a blurb, a weight (0: by name only), recipes for the four modules only', () => {
  assert.ok(IDS.length >= 10 && IDS.includes('milky-way'));
  assert.equal(new Set(IDS).size, IDS.length, 'ids are unique');
  for (const k of K.KINDS) {
    assert.match(k.id, /^[a-z]+(-[a-z]+)*$/);
    assert.ok(k.label && k.blurb, `${k.id}: label and blurb`);
    assert.ok(Number.isFinite(k.weight) && (k.id.startsWith('cloud-') ? k.weight === 0 : k.weight > 0), `${k.id}: weight`);
    for (const m of Object.keys(k.intent)) assert.ok(K.LAYERS.includes(m), `${k.id}: ${m} is a module`);
  }
});

test('mode(): the classic sky is the default; the cosmos sky is asked for by name or by a vista', () => {
  for (const s of [undefined, {}, { sky: {} }, { sky: { kind: 'auto' } }, { sky: { kind: 'nope' } }, { sky: { kind: 'classic' } }]) assert.equal(K.mode(s), 'classic');
  for (const s of [{ sky: { kind: 'cosmos' } }, ...IDS.map((id) => ({ sky: { kind: id } }))]) assert.equal(K.mode(s), 'cosmos');
  assert.equal(K.DEFAULT_MODE, 'classic');
});

test('choose(): deterministic, follows the seed and the type of the world, and always names a real vista', () => {
  const share = (type, ids) => { const w = world(type); let n = 0; for (let s = 1; s <= 3000; s++) { w.sky.seed = s; if (ids.includes(K.choose(w))) n++; } return n / 3000; };
  assert.equal(K.choose(world('terran', 77)), K.choose(plain(world('terran', 77))));
  const w = world('terran'), seen = new Set();
  for (let s = 1; s <= 3000; s++) { w.sky.seed = s; seen.add(K.choose(w)); }
  for (const k of K.KINDS) assert.equal(seen.has(k.id), k.weight > 0, `${k.id}: drawn if it has a weight, never if it has none`);
  assert.ok([...seen].every((id) => IDS.includes(id)));
  const mw = share('terran', ['milky-way']);
  assert.ok(mw > 0.15 && mw < 0.45, `the Milky Way is the common sky, not the only one (${mw})`);
  assert.ok(share('lava', ['nursery', 'remnant']) > share('terran', ['nursery', 'remnant']), 'fiery worlds lean to nurseries and remnants');
  assert.ok(share('terran', ['singularity', 'einstein']) < 0.12, 'wonders are rare');
  assert.ok(IDS.includes(K.choose({ sky: { seed: 5 } })), 'a spec without a type still gets a vista');
});

test('describe() of every vista: plain finite JSON, the vista asked for, valid module keys, deterministic', () => {
  for (const k of K.KINDS) {
    for (let s = 1; s <= 10; s++) {
      const spec = world('terran', s * 7919, { kind: k.id }), d = K.describe(spec);
      assert.equal(d.kind, k.id);
      assert.ok(finite(d.intent), `${k.id}: finite values, no functions left`);
      same(d, K.describe(plain(spec)), `${k.id}: deterministic`);
      const I = d.intent;
      assert.ok(['none', 'blackhole', 'einstein', 'cluster'].includes(I.lens.kind ?? 'none'), `${k.id}: lens.kind`);
      assert.ok(['auto', 'none', 'pillars', 'bubble', 'remnant', 'reflection', 'planetary'].includes(I.nebula.hero ?? 'auto'), `${k.id}: nebula.hero`);
      assert.ok(['inside', 'outside', 'none'].includes(I.galaxy.view ?? 'inside'), `${k.id}: galaxy.view`);
      assert.ok(['none', 'open', 'globular'].includes(I.stars.hero ?? 'none'), `${k.id}: stars.hero`);
      for (const m of K.LAYERS) for (const key of ['at', 'heroAt', 'centre']) if (Array.isArray(I[m][key])) assert.ok(I[m][key].every((x) => Math.abs(x) <= 1.5), `${k.id}: ${m}.${key} stays near the picture`);
    }
  }
});

test('composition: the hero of a vista stands on one side of the world and the heart of the band on the other; heroes match their vista', () => {
  const HERO = { nursery: 'pillars', bubble: 'bubble', planetary: 'planetary', remnant: 'remnant', reflection: 'reflection' };
  for (const k of K.KINDS) for (let s = 1; s <= 10; s++) {
    const I = K.describe(world('terran', s * 104729, { kind: k.id })).intent;
    if (Array.isArray(I.nebula.heroAt) && Array.isArray(I.galaxy.centre)) assert.ok(I.nebula.heroAt[0] * I.galaxy.centre[0] < 0, `${k.id}: opposite sides`);
    if (HERO[k.id]) assert.equal(I.nebula.hero, HERO[k.id]);
  }
});

test('the overlay of spec.sky.cosmos wins key by key over a value a vista drew, and the layer filter leaves the intent whole', () => {
  const spec = world('terran', 9, { kind: 'nursery', cosmos: { nebula: { heroAt: [0.1, 0.2] } }, layers: 'galaxy,stars' });
  const d = K.describe(spec);
  same(d.intent.nebula.heroAt, [0.1, 0.2]);
  assert.equal(d.intent.nebula.hero, 'pillars', 'the rest of the recipe stays');
  same(d.layers, ['galaxy', 'stars']);
  same(Object.keys(d.intent).sort(), ['galaxy', 'lens', 'nebula', 'stars']);
});

// ---- the great clouds (raymarched) ----------------------------------------------------------------------------------
test('every cloud vista names a cloud that is written down, stands its fire beside the world and leaves no nebula', () => {
  const clouds = K.KINDS.filter((k) => k.id.startsWith('cloud-'));
  assert.deepEqual(plain(clouds.map((k) => k.id.slice(6))).sort(), plain(Object.keys(K.CLOUDS)).sort());
  for (const k of clouds) for (let s = 1; s <= 10; s++) {
    const d = K.describe(world('terran', s * 7919, { kind: k.id })), N = d.intent.nebula;
    assert.equal(N.cloud, k.id.slice(6));
    assert.ok(Math.abs(N.cloudAt[0]) > 0.3 && Math.abs(N.cloudAt[0]) < 0.6, `${k.id}: beside the disc`);
    assert.ok(N.cloudAt[0] * d.intent.galaxy.centre[0] < 0, `${k.id}: the heart of the band on the other side`);
    assert.equal(N.hero, 'none');
    assert.equal(N.extra, 0);
  }
});

test('cloudRecipe(): the cloud as written, or another of its kind: deterministic, finite, and only what may differ does', () => {
  const rng = (seed) => WS.core.rng.create(seed).fork('cloud');
  for (const id of Object.keys(K.CLOUDS)) {
    const own = K.cloudRecipe(id, rng(1), false), other = K.cloudRecipe(id, rng(1));
    assert.deepEqual(plain(own), plain(K.CLOUDS[id]), `${id}: as written`);
    assert.deepEqual(plain(other), plain(K.cloudRecipe(id, rng(1))), `${id}: deterministic`);
    assert.notDeepEqual(plain(other.origin), plain(K.cloudRecipe(id, rng(2)).origin), `${id}: another seed, another cloud`);
    assert.ok(finite(other) && other.lamps.length === 3 && other.openings.length === 3);
    for (const key of ['grain', 'bends', 'shapes', 'skin', 'soft', 'amount', 'ball', 'edge', 'swallow']) assert.deepEqual(plain(other[key]), plain(K.CLOUDS[id][key]), `${id}: ${key}`);
    const reach = (l) => Math.hypot(...l.at);
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(reach(other.lamps[i]) - reach(own.lamps[i])) < 1e-9, `${id}: fire ${i} keeps its distance`);
    assert.ok(Math.abs(Math.hypot(...other.openings[0].slice(0, 3)) - 1) < 1e-4, `${id}: the opening is still a direction`);
  }
  assert.equal(K.cloudRecipe('nope', rng(1)), null);
});
