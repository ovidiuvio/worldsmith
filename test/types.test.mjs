// Tests for planet types, derived types and looks: no npm dependencies, no Chrome.
//   node --test test/types.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGenerator } from '../tools/spec-loader.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WS = loadGenerator(root);
const types = WS.gen.visibleTypes();
const derived = types.filter((t) => t.base);
const looks = types.flatMap((t) => WS.gen.looks(t.id).map((l) => ({ type: t.id, look: l })));
const SEEDS = [1, 7, 4096];
// values cross the vm boundary, so compare them as plain data
const plain = (v) => JSON.parse(JSON.stringify(v));
const build = (type, seed, overrides) => WS.gen.createSpec(type, seed, overrides);

test('every generator file is loaded by the page', () => {
  const html = readFileSync(path.join(root, 'index.html'), 'utf8');
  for (const dir of ['src/gen', 'src/gen/features']) {
    for (const file of readdirSync(path.join(root, dir)).filter((f) => f.endsWith('.js'))) assert.ok(html.includes(`${dir}/${file}"`), `${dir}/${file}`);
  }
});

test('every type builds the same world twice, and its terrain features and variants exist', () => {
  for (const t of types) {
    for (const seed of SEEDS) {
      const s = build(t.id, seed);
      assert.deepEqual(plain(build(t.id, seed)), plain(s), `${t.id} ${seed}`);
      assert.equal(s.typeId, t.id);
      assert.equal(s.typeName, t.name);
      assert.ok(s.name && s.game.summary && !s.game.summary.includes('?'), `${t.id}: name and summary`);
      for (const f of s.terrain?.features || []) assert.ok(WS.gen.terrain.feature(f.name || f), `${t.id}: feature ${f.name || f}`);
      if (s.family === 'gas') assert.equal(s.gas.variant, s.gas.builtVariant, `${t.id}: gas variant`);
    }
  }
});

test('derived types name their base, which is a plain type of the same family', () => {
  assert.equal(derived.length, 29);
  for (const t of derived) {
    const base = WS.gen.type(t.base);
    assert.ok(base && !base.base && base.family === t.family, t.id);
    const s = build(t.id, 3);
    assert.equal(s.baseType, t.base);
    assert.equal(s.derivedType, undefined);
    assert.equal(WS.gen.baseOf(s), t.base);
    assert.ok(WS.gen.stats.profiles[t.id], `${t.id}: stats profile`);
  }
});

// The recipe itself, run on one and the same base world: only its own use of the seed can tell the results apart
// (comparing whole worlds would pass on the base type's noise alone).
test('derived recipes change with the seed', () => {
  for (const t of derived) {
    const recipe = WS.gen.derivation(t.id);
    assert.ok(recipe, t.id);
    const seen = new Set();
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const s = build(t.base, 7);
      Object.assign(s, { seed, typeId: t.base, derivedType: t.id });
      recipe(s, WS.core.rng.create(seed * 7919).fork('derive'));
      seen.add(JSON.stringify(plain(s)));
    }
    assert.ok(seen.size >= 4, `${t.id}: ${seen.size} different results from 6 seeds`);
  }
});

test('every type has its preset, including the families whose preset lives with the renderer', () => {
  for (const t of types) assert.ok(WS.gen.hasPreset(t.base || t.id), t.id);
});

test('mosaic worlds carry their painter once, with four colours, in every colour variant', () => {
  const painted = derived.filter((t) => build(t.id, 1).surface?.mosaic);
  assert.equal(painted.length, 10);
  for (const t of painted) {
    const names = new Set();
    for (let seed = 1; seed <= 8; seed++) {
      const s = build(t.id, seed);
      names.add(s.colorway.variant);
      const features = (s.terrain.features || []).filter((f) => f.name === 'mosaic');
      assert.equal(features.length, 1, `${t.id} ${seed}`);
      for (const list of [features[0].colors, s.surface.mosaic.colors]) {
        assert.equal(list.length, 4);
        for (const c of list) assert.ok(Array.isArray(c) && c.length === 3 && c.every((v) => v >= 0 && v <= 1), `${t.id}: ${JSON.stringify(c)}`);
      }
    }
    assert.ok(names.size >= 4, `${t.id}: variants ${[...names]}`);
  }
});

test('look ids are unique in their type and each type has at most one default', () => {
  assert.ok(looks.length >= 55, `${looks.length} looks`);
  for (const t of types) {
    const list = WS.gen.looks(t.id);
    assert.equal(new Set(list.map((l) => l.id)).size, list.length, t.id);
    assert.ok(list.filter((l) => l.isDefault).length <= 1, t.id);
    for (const l of list) assert.ok(/^[a-z0-9-]+$/.test(l.id) && !['default', 'classic'].includes(l.id) && l.name, `${t.id}: ${l.id}`);
  }
});

/** every leaf of `want` that the spec does not carry unchanged (cloud system amounts are checked on their own below) */
function lost(want, got, at = '') {
  if (/^clouds\.systems\.[^.]+\.amount$/.test(at)) return [];
  if (want && typeof want === 'object' && !Array.isArray(want)) return Object.keys(want).flatMap((k) => lost(want[k], got?.[k], at ? `${at}.${k}` : k));
  return JSON.stringify(want) === JSON.stringify(got) ? [] : [`${at}: wanted ${JSON.stringify(want)}, got ${JSON.stringify(got)}`];
}

// An override outside a control's range is clamped and one of the wrong kind is dropped, both silently.
test('no value of a look is clamped, dropped or overwritten, on any seed', () => {
  const problems = [];
  for (const { type, look } of looks) {
    const make = look.make;
    let data;
    look.make = (...args) => (data = make(...args));
    try {
      for (const seed of SEEDS) {
        const s = plain(build(type, seed, look.isDefault ? {} : { look: look.id }));
        assert.equal(s.look, look.id);
        for (const p of lost(plain(data), s)) problems.push(`${type}~${look.id} ${seed} ${p}`);
        assert.ok((s.surface?.regions || []).length <= 12, `${type}~${look.id}: too many regions`);
        for (const name of s.terrain?.without || []) assert.ok(!(s.terrain.features || []).some((f) => (f.name || f) === name), `${type}~${look.id}: ${name}`);
      }
    } finally { look.make = make; }
  }
  assert.deepEqual(problems, []);
});

test('a look survives the share link, and a change of your own wins over it', () => {
  for (const { type, look } of looks) {
    const a = build(type, 11, { look: look.id, star: { temperature: 4321 } });
    // what a link carries: the overrides as JSON in the URL, read back through the sanitizer
    const link = new URLSearchParams({ o: JSON.stringify({ look: look.id, star: { temperature: 4321 } }) });
    const back = WS.controls.sanitize(JSON.parse(link.get('o')));
    assert.deepEqual(plain(build(type, 11, back)), plain(a), `${type}~${look.id}`);
    assert.equal(a.look, look.id);
    assert.equal(a.star.temperature, 4321, `${type}~${look.id}`);
  }
});

test('the look list splits into named sections without losing or repeating a look', () => {
  for (const t of types) {
    const values = (list) => plain(list.map(([v]) => v)).sort();
    assert.deepEqual(values(WS.gen.lookSections(t.id).flatMap((s) => s.options)), values(WS.gen.lookOptions(t.id)), t.id);
  }
  const sections = plain(WS.gen.lookSections('archipelago'));
  assert.deepEqual(sections.map((s) => s.label), ['', 'Earth landscapes', 'Other suns and skies', 'Imagined worlds', 'Art and craft']);
  assert.deepEqual(sections[0].options.map(([v]) => v), ['default', 'classic']);
  assert.deepEqual(plain(WS.gen.lookSections('barren').map((s) => s.label)), ['']);
});

test('the look list offers default, classic where the default changed, and ignores unknown names', () => {
  assert.deepEqual(plain(WS.gen.lookOptions('terran').map(([v]) => v)).slice(0, 4), ['default', 'classic', 'inhabited-continents', 'storm-garden']);
  assert.deepEqual(plain(WS.gen.lookOptions('monsoon').map(([v]) => v)).slice(0, 2), ['default', 'classic']);
  assert.deepEqual(plain(WS.gen.lookOptions('hydrocarbon').map(([v]) => v)), ['default', 'classic', 'mustard-moon']);
  assert.equal(WS.gen.lookOptions('crystalline').length, 0);
  assert.equal(build('hydrocarbon', 3).look, 'haze-veil');
  assert.equal(build('hydrocarbon', 3, { look: 'classic' }).look, 'classic');
  assert.equal(build('hydrocarbon', 3, { look: 'classic' }).ocean.enabled, true);
  assert.equal(build('hydrocarbon', 3, { look: 'no-such-look' }).look, 'haze-veil');
  assert.deepEqual(plain(build('terran', 3, { look: 'default' })), plain(build('terran', 3)));
  const a = build('barren', 3), b = build('barren', 3, { look: 'default' });
  delete b.look;
  assert.deepEqual(plain(b), plain(a));
});

// Woven is worked out from each type's own values, so what it promises is about the direction every value moves
test('Woven keeps a type itself: values only move the intended way, and a change of your own wins', () => {
  const woven = looks.filter((l) => l.look.id === 'woven').map((l) => l.type);
  assert.equal(woven.length, 22);
  const islands = ['ocean', 'archipelago', 'atoll'];
  for (const type of woven) {
    for (const seed of SEEDS) {
      const w = build(type, seed), c = build(type, seed, { look: 'classic' }), at = `${type} ${seed}`;
      assert.equal(w.look, 'woven', at);
      assert.equal(w.surface.flow, 1, at);
      assert.ok(!c.surface.flow, `${at}: Classic has no colour zones`);
      assert.ok(w.terrain.continents.shelf >= c.terrain.continents.shelf, `${at}: a shelf was narrowed`);
      if (type !== 'tundra') assert.ok(w.ocean.coverage <= c.ocean.coverage + 1e-12, `${at}: sea was added`);
      if (islands.includes(type)) assert.deepEqual(plain(w.terrain.continents), plain(c.terrain.continents), at);
      assert.ok(w.terrain.relief.roughness >= c.terrain.relief.roughness && w.terrain.relief.hills >= c.terrain.relief.hills, at);
      if (type === 'desert' || type === 'arid') assert.equal(w.clouds.coverage, c.clouds.coverage, at);
      assert.ok(w.atmosphere.aerial <= c.atmosphere.aerial && w.atmosphere.limb.veil <= c.atmosphere.limb.veil, at);
      assert.equal(w.atmosphere.strata.strength, 0, at);
    }
    const own = build(type, 7, { atmosphere: { aerial: 0.7, limb: { veil: 0.2 } }, terrain: { continents: { count: 5 } } });
    assert.deepEqual([own.atmosphere.aerial, own.atmosphere.limb.veil, own.terrain.continents.count], [0.7, 0.2, 5], type);
  }
});

test('gas worlds with a ramp take their cloud colours from it', () => {
  const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const worlds = [...derived.filter((t) => t.family === 'gas').map((t) => build(t.id, 5)),
    ...looks.filter((l) => WS.gen.type(l.type).family === 'gas').map((l) => build(l.type, 5, { look: l.look.id }))];
  for (const s of worlds.filter((w) => w.gas.ramp)) {
    const ramp = s.gas.ramp.map(luma), lo = Math.min(...ramp) - 1e-6, hi = Math.max(...ramp) + 1e-6;
    for (const band of s.gas.bands) for (const c of [band.c, band.c2]) assert.ok(luma(c) >= lo && luma(c) <= hi, `${s.typeId}: band outside its ramp`);
  }
});

// ---------------------------------------------------------------- review fixes
const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

test('a link cannot write onto shared prototypes, through a look or the merge itself', () => {
  const evil = '{"surface":{"__proto__":{"polluted":"x"}},"__proto__":{"polluted":"y"},"constructor":{"prototype":{"polluted":"z"}}}';
  for (const type of ['hydrocarbon', 'terran', 'barren']) {
    const s = build(type, 1, JSON.parse(evil));
    assert.equal(Object.getPrototypeOf(s).polluted, undefined, type);
  }
  const target = {};
  WS.gen.deepMerge(target, JSON.parse(evil));
  assert.equal(Object.getPrototypeOf(target).polluted, undefined);
  assert.ok(!Object.keys(WS.gen.clone(JSON.parse(evil))).some((k) => k === '__proto__' || k === 'constructor'));
});

test('overrides cannot change which type a world is', () => {
  assert.deepEqual(plain(WS.controls.sanitize({ typeId: 'barren', baseType: 'barren', derivedType: 'ember-ice', family: 'gas', seed: 3 })), { seed: 3 });
  const s = build('terran', 1, { baseType: 'barren', derivedType: 'rust-desert' });
  assert.equal(WS.gen.baseOf(s), 'terran');
  assert.equal(s.derivedType, undefined);
  assert.doesNotThrow(() => build('gas-giant', 1, { gas: { variant: 'rose' }, derivedType: 'glacial' }));
});

test('malformed values in the new keys are skipped, not thrown', () => {
  const T = WS.gen.terrain;
  for (const regions of [[null], [5, 'x', []], [{ lat: 'x', lon: null, radius: -4, soft: -1, ring: 9, color: ['a', 'b', 'c'], glow: 'hot' }]]) {
    const s = build('barren', 7, { surface: { regions } });
    const spots = T.regionSpots({ spots: regions });
    assert.ok(spots.every((x) => x && typeof x === 'object' && !Array.isArray(x)));
    const f = T.feature('regions');
    const u = f.uniforms(s, WS.core.rng.create(1), { spots: regions });
    for (const k of ['centre', 'colour', 'shape', 'stretch', 'glow']) assert.ok([...u[k]].every(Number.isFinite), `${JSON.stringify(regions)} ${k}`);
    for (let i = 0; i < u.count; i++) { assert.ok(u.shape[i * 4] >= 0 && u.shape[i * 4] <= 1); assert.ok(u.shape[i * 4 + 2] >= 0 && u.shape[i * 4 + 2] <= 1); }
  }
  for (const bands of [[], [null], [{}]]) {
    for (const type of ['azure-giant', 'rose-giant', 'hot-jupiter']) assert.doesNotThrow(() => build(type, 1, { gas: { bands } }), `${type} ${JSON.stringify(bands)}`);
  }
  assert.doesNotThrow(() => build('hot-jupiter', 1, { look: 'coal-black', gas: { bands: [], rampMix: 'lots' } }));
});

test('colours given as #rrggbb in a link become linear RGB before they reach the painters', () => {
  const s = build('arid', 3, { colorway: { tones: ['#b67048', '#d2a074', '#8a604a'], provinces: 0.3 } });
  const p = s.terrain.features.find((f) => f.name === 'provinces');
  for (const k of ['a', 'b', 'c']) assert.ok(Array.isArray(p[k]) && p[k].length === 3 && p[k].every(Number.isFinite), k);
  const junk = build('arid', 3, { colorway: { tones: ['#zzzzzz', 4, null], provinces: 0.3 } }).terrain.features.find((f) => f.name === 'provinces');
  for (const k of ['a', 'b', 'c']) assert.ok(Array.isArray(junk[k]) && junk[k].every(Number.isFinite), k);
  const ramped = build('gas-giant', 4, { gas: { ramp: ['#102040', '#4080c0', '#c0e0ff'] } });
  assert.ok(ramped.gas.bands.every((b) => luma(b.c) <= luma([0.75, 0.88, 1]) + 1e-6), 'a hex ramp recolours the bands');
});

/** distance from c to the nearest point of the polyline through the ramp's stops */
function offRamp(c, ramp) {
  let best = Infinity;
  for (let i = 0; i + 1 < ramp.length; i++) {
    const a = ramp[i], d = [0, 1, 2].map((k) => ramp[i + 1][k] - a[k]);
    const t = Math.min(1, Math.max(0, [0, 1, 2].reduce((n, k) => n + (c[k] - a[k]) * d[k], 0) / Math.max(1e-12, d.reduce((n, v) => n + v * v, 0))));
    best = Math.min(best, Math.hypot(...[0, 1, 2].map((k) => c[k] - (a[k] + d[k] * t))));
  }
  return best;
}

test('a gas world rebuilt for another variant takes its ramp once', () => {
  for (const t of derived.filter((x) => x.family === 'gas')) {
    for (const seed of [1, 2, 3]) {
      const own = build(t.id, seed).gas.variant;
      const other = build(t.id, seed + 1).gas.variant === own ? build(t.id, seed + 2).gas.variant : build(t.id, seed + 1).gas.variant;
      if (other === own) continue;
      // with the ramp mixed out, a rebuilt world shows its own colours again, not ones already moved onto the ramp
      const s = build(t.id, seed, { gas: { variant: other, rampMix: 0 } });
      assert.equal(s.gas.variant, other);
      const far = Math.max(...s.gas.bands.flatMap((b) => [b.c, b.c2]).map((c) => offRamp(c, s.gas.ramp)));
      assert.ok(far > 0.02, `${t.id} ${seed} -> ${other}: bands still on the ramp (${far})`);
    }
  }
  // Pink Cream is as bright on the seeds it rebuilds as on the seed that is already faded
  const mean = (s) => s.gas.bands.reduce((n, b) => n + luma(b.c) + luma(b.c2), 0) / (2 * s.gas.bands.length);
  const pink = [1, 2, 3, 4, 5, 6].map((seed) => mean(build('rose-giant', seed, { look: 'pink-cream' })));
  assert.ok(Math.min(...pink) > 0.8 * Math.max(...pink), `Pink Cream band brightness by seed: ${pink.map((v) => v.toFixed(3))}`);
});

test('a rebuilt gas world is lit in the colour of the temperature it was given', () => {
  for (let seed = 1; seed <= 8; seed++) {
    const s = build('hot-jupiter', seed, { look: 'coal-black' });
    assert.equal(s.star.temperature, 5850);
    assert.deepEqual(plain(s.star.color), plain(WS.gen.starColor(5850)), `seed ${seed}`);
    const t = build('hot-jupiter', seed, { look: 'coal-black', star: { temperature: 3500 } });
    assert.deepEqual(plain(t.star.color), plain(WS.gen.starColor(3500)), `seed ${seed} at 3500 K`);
  }
});

test('the ramp recolours the polar hexagon too', () => {
  let seen = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const s = build('cold-gas-giant', seed, { look: 'murky-olive' });
    if (!Array.isArray(s.gas.hexColor)) continue;
    seen++;
    const top = Math.max(...s.gas.ramp.map(luma));
    assert.ok(luma(s.gas.hexColor) <= top + 1e-6, `seed ${seed}: hexagon ${luma(s.gas.hexColor)} brighter than the ramp (${top})`);
  }
  assert.ok(seen > 0);
});

test('looks frame the world they make: no ring framing without rings, regions facing the opening view', () => {
  for (const { type, look } of looks) {
    for (const seed of [1, 2, 3, 5, 8, 11, 13, 21]) {
      const s = build(type, seed, { look: look.id });
      if (s.family === 'gas' && s.gas.rings && !s.gas.rings.enabled) assert.ok(s.camera.distance <= 4.6, `${type}~${look.id} ${seed}: distance ${s.camera.distance}`);
      if ((s.surface?.regions || []).length) assert.equal(s.display.spin, 0, `${type}~${look.id}: regions placed for spin 0`);
    }
  }
  // a derived giant that keeps its rings keeps the framing that shows them
  for (let seed = 1; seed <= 200; seed++) {
    const s = build('haze-dwarf', seed);
    if (s.gas.rings.enabled) assert.ok(s.camera.distance >= Math.max(4.6, s.gas.rings.outer * 2.72) - 1e-9, `haze-dwarf ${seed}`);
  }
});

test('worlds with lit cities offer the City lights control', () => {
  const instance = { controls: () => [{ path: 'night.lights', label: 'City lights', min: 0, max: 3, step: 0.05 }] };
  const has = (s) => WS.controls.build(s, instance).some((g) => g.controls.some((c) => c.path === 'night.lights'));
  for (const [type, o] of [['industrial-wasteland', {}], ['terran', { look: 'inhabited-continents' }], ['arctic', { look: 'aurora-harbours' }], ['snow', { look: 'research-snowfields' }]]) {
    const s = build(type, 7, o);
    assert.ok(s.surface.civilization > 0 && s.night.lights > 0, `${type}: cities and lights`);
    assert.ok(has(s), `${type} ${JSON.stringify(o)}: City lights control`);
  }
  assert.ok(!has(build('barren', 7)), 'airless worlds keep it hidden');
});

test('a look is a starting point: the colourway controls and a city light colour of your own act on it', () => {
  const a = build('barren', 3, { look: 'dark-seas' }), b = build('barren', 3, { look: 'dark-seas', colorway: { shifts: { rock: { l: 0.1 } } } });
  const moved = ['regolith', 'highland', 'mare', 'rock', 'basalt'].filter((k) => JSON.stringify(a.surface.palette[k]) !== JSON.stringify(b.surface.palette[k]));
  assert.equal(moved.length, 5, `rock lightness moved ${moved}`);
  const own = build('barren', 3, { look: 'dark-seas', colorway: { shifts: { rock: { l: 0.1 } } }, surface: { palette: { rock: [0.5, 0.1, 0.1] } } });
  assert.deepEqual(plain(own.surface.palette.rock), [0.5, 0.1, 0.1], 'a colour you set yourself still wins');
  assert.ok(!build('terran', 3, { look: 'inhabited-continents' }).surface.paletteLightWarmUser, 'a look is not a palette edit of yours');
  assert.ok(!build('hydrocarbon', 3).surface.paletteLightWarmUser);
  assert.ok(build('terran', 3, { look: 'inhabited-continents', colorway: { variant: 'classic' } }).surface.paletteLightWarmUser);
});

test('a liquid world without its seas does not describe them', () => {
  for (let seed = 1; seed <= 6; seed++) {
    for (const o of [{}, { look: 'mustard-moon' }]) {
      const s = build('hydrocarbon', seed, o);
      assert.equal(s.ocean.enabled, false);
      assert.equal(s.physical.liquidPct, 0, `${seed}`);
      assert.ok(!/\b(seas?|oceans?|lakes?)\b/i.test(s.game.summary), `${seed}: ${s.game.summary}`);
      assert.ok(!s.game.hazards.some((h) => /seas?\b/i.test(h)), `${seed}: ${s.game.hazards}`);
    }
    const c = build('hydrocarbon', seed, { look: 'classic' });
    assert.ok(c.physical.liquidPct > 0, 'Classic keeps its seas');
  }
});

test('cloud systems scale around the cover a recipe or a look chose, and still render as before', () => {
  const T = WS.gen.terrain;
  for (const t of derived.filter((x) => x.family === 'terrestrial')) {
    const s = build(t.id, 3);
    // a recipe that clears the sky keeps the old reference, so raising the cover brings the base type's systems back
    if (s.clouds?.coverageRef > 0 && s.clouds.coverage > 0) assert.equal(s.clouds.coverageRef, s.clouds.coverage, t.id);
  }
  // a look's systems: what it asked for, scaled as the base type's cover would have scaled it, now at a factor of one
  // (looks of derived types are checked against the previous version in the review's comparison script instead)
  for (const { type, look } of looks.filter((l) => !WS.gen.type(l.type).base)) {
    const make = look.make;
    let data;
    look.make = (...args) => (data = make(...args));
    let s;
    try { s = build(type, 3, look.isDefault ? {} : { look: look.id }); } finally { look.make = make; }
    const want = data.clouds?.coverage;
    if (!(s.clouds?.coverageRef > 0) || !(want > 0)) continue;
    assert.equal(s.clouds.coverageRef, s.clouds.coverage, `${type}~${look.id}`);
    const classic = build(type, 3, { look: 'classic' });
    const f = Math.min(1.5, want / classic.clouds.coverageRef);
    const schema = T.cloudSystemSchema();
    for (const sys of T.resolveCloudSystems(s)) {
      const before = classic.clouds.systems?.[sys.name]?.amount ?? schema[sys.name].params.amount.default;
      const asked = data.clouds?.systems?.[sys.name]?.amount ?? before;
      assert.ok(Math.abs(sys.cfg.amount - Math.min(schema[sys.name].params.amount.max, asked * f)) < 1e-9, `${type}~${look.id} ${sys.name}`);
    }
  }
  // the cover control answers again where the cap used to hold the systems still
  const lo = T.resolveCloudSystems(build('storm-marble', 3, { clouds: { coverage: 0.4 } }));
  const hi = T.resolveCloudSystems(build('storm-marble', 3, { clouds: { coverage: 0.7 } }));
  assert.ok(hi.some((x, i) => x.cfg.amount > lo[i].cfg.amount + 1e-6));
});

test('a whole spec saved before its type had a default look reopens in Classic', () => {
  assert.equal(WS.gen.frozenLook('hydrocarbon', { typeId: 'hydrocarbon' }), 'classic');
  assert.equal(WS.gen.frozenLook('hydrocarbon', { look: 'mustard-moon' }), 'mustard-moon');
  assert.equal(WS.gen.frozenLook('terran', { typeId: 'terran' }), 'classic');
  assert.equal(WS.gen.frozenLook('barren', {}), undefined);
});

test('mosaic worlds offer their own colours, and a picked one wins over the colour variant', () => {
  const s = build('teal-ice', 2);
  const groups = WS.controls.build(s, null);
  const paths = groups.flatMap((g) => g.controls.map((c) => c.path));
  assert.ok(paths.includes('surface.mosaic.paint.base'));
  assert.ok(!paths.some((p) => p.startsWith('surface.palette.') || p.startsWith('colorway.shifts.') || p === 'colorway.strength' || p === 'colorway.provinces'), paths.filter((p) => /palette|colorway/.test(p)).join(' '));
  const picked = build('teal-ice', 2, WS.controls.sanitize({ surface: { mosaic: { paint: { base: '#ff0000' } } } }));
  const f = picked.terrain.features.find((x) => x.name === 'mosaic');
  const u = WS.gen.terrain.feature('mosaic').uniforms(picked, WS.core.rng.create(1), f, {});
  assert.ok(u.base[0] > 0.9 && u.base[1] < 0.05, JSON.stringify(plain(u.base)));
  assert.equal(u.arcs.length, 128 * 3 * 4);
});

// ---------------------------------------------------------------- the green worlds
test('the green types stay green: Emerald World on every seed, and the green looks of the two green giants', () => {
  for (let seed = 1; seed <= 24; seed++) {
    const s = build('emerald-world', seed), P = s.surface.palette;
    for (const k of ['rainforest', 'forestTropical', 'forest', 'forestDry', 'grass', 'savanna', 'shrub', 'steppe']) {
      assert.ok(P[k][1] > P[k][0] && P[k][1] > 1.5 * P[k][2], `emerald-world ${seed}: ${k} is not green`);
    }
    const deep = s.ocean.optics.deep, shallow = P.seabedShallow;
    assert.ok(deep[1] > 5 * deep[0] && deep[2] < 1.2 * deep[1], `emerald-world ${seed}: the deep sea is not teal-green`);
    assert.ok(shallow[1] > 3 * shallow[0] && shallow[2] < shallow[1], `emerald-world ${seed}: the shelves are not jade`);
  }
  // a look is chosen, never forced: the giants open exactly as before without one
  assert.ok(!build('biosphere-giant', 852157).look && !build('verdant-giant', 1).look);
  for (const [type, look] of [['biosphere-giant', 'jade-bands'], ['biosphere-giant', 'teal-bands'], ['verdant-giant', 'milk-jade'], ['verdant-giant', 'aurora-crown']]) {
    for (const seed of [1, 5, 274038, 852157]) {
      const bands = build(type, seed, { look }).gas.bands;
      const mean = [0, 1, 2].map((i) => bands.reduce((n, b) => n + b.c[i] + b.c2[i], 0) / (2 * bands.length));
      assert.ok(mean[1] > 1.3 * mean[0] && mean[1] > 1.15 * mean[2], `${type}~${look} ${seed}: the bands are not green (${mean.map((v) => v.toFixed(3))})`);
    }
  }
});
