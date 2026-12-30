// The raymarched great clouds (src/render/sky-cloud.js) as far as they can be checked without a GPU: the plan of their bake,
// that every number their shaders ask for is given, their size for a slow compiler, and the queue that keeps them out of the
// world's way.  The pictures are judged with tools/sky-lab.mjs (docs/SKY.md).
//   node --test test/sky-cloud.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGenerator } from '../tools/spec-loader.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WS = loadGenerator(ROOT, /^src\/(core\/(gl|shader-cost)|render\/(sky-(cosmos|galaxy|nebula|cloud|stars|lens)|sky))\.js$/);
const { skyCloud: Cloud, skyCosmos: Cosmos } = WS.render, { Passes, shaderCost: SC } = WS.core;
const IDS = Object.keys(WS.gen.sky.CLOUDS);

const layoutOf = (id, seed = 1, nebula = {}) => Cosmos.layout(WS.gen.createSpec('terran', 7, { sky: { kind: 'cloud-' + id, seed, cosmos: { nebula } } }), { quality: { id: 'high' } });
const planOf = (id) => Passes.cosmosSkyPlan(layoutOf(id));
const sourceOf = (fs, defines) => SC.preprocess(SC.sourceOf(fs, defines), defines);

test('a cloud is marched in the place of the nebula module, and only a light echo compiles the code for pulses', () => {
  for (const id of IDS) {
    const plan = planOf(id);
    assert.deepEqual([...plan.passes].map((p) => p.id), ['galaxy', 'cloud', 'stars'], id);
    assert.equal(!!plan.passes[1].defines?.CL_PULSES, id === 'echo', `${id}: pulses`);
    assert.equal(plan.passes[1].name, id === 'echo' ? 'sky-bake-cloud-pulses' : 'sky-bake-cloud');
  }
  assert.deepEqual([...Passes.cosmosSkyPlan(Cosmos.layout(WS.gen.createSpec('terran', 7, { sky: { kind: 'nursery' } }), {})).passes].map((p) => p.id), ['galaxy', 'nebula', 'stars']);
});

test('every uniform the cloud shaders declare is given by the layout or by the bake', () => {
  const fromBake = ['uClSteps', 'uClOctaves', 'uClGrain', 'uClShapes', 'uClShadows', 'uClRough', 'uClSlice', 'uClSize', 'uClMeterOn'];
  for (const id of IDS) {
    const { uniforms } = layoutOf(id), plan = planOf(id);
    const given = new Set([...Object.keys(uniforms), ...fromBake]);
    const programs = [Cosmos.passSource(plan.passes[1]), ...Object.values(Cloud.sources)];
    for (const fs of programs) {
      for (const [, list] of sourceOf(fs, plan.passes[1].defines || {}).matchAll(/uniform\s+(?:highp\s+)?\w+\s+(uCl[^;]+);/g)) {
        for (const [, name, length] of list.matchAll(/(uCl\w+)(?:\[(\w+)\])?/g)) {
          assert.ok(given.has(name), `${id}: ${name} is declared and never given`);
          const n = length && +length;      // the arrays are vec4: as many numbers as the shader has room for
          if (n) assert.equal(uniforms[name].length, 4 * n, `${id}: ${name}[${n}]`);
        }
      }
    }
    for (const v of Object.values(uniforms)) if (Array.isArray(v)) assert.ok(v.every(Number.isFinite), `${id}: finite`);
  }
});

test('the first fire of a cloud stands where the vista asks, unless the cloud is left as it is', () => {
  const turn = (m, v) => [0, 1, 2].map((i) => m[i] * v[0] + m[3 + i] * v[1] + m[6 + i] * v[2]);
  for (const id of IDS) {
    const at = [0.4, 0.1], { uniforms: u } = layoutOf(id, 3, { cloudAt: at });
    const spec = WS.gen.createSpec('terran', 7), { v3 } = WS.core.math;
    const fwd = v3.scale(v3.fromAzEl(spec.camera?.yaw ?? 0, spec.camera?.pitch ?? 0.18), -1);
    const right = v3.normalize(v3.cross(fwd, [0, 1, 0])), up = v3.cross(right, fwd);
    const target = v3.normalize(v3.add(fwd, v3.add(v3.scale(right, at[0]), v3.scale(up, at[1]))));
    const fire = v3.normalize([u.uClLamp[0], u.uClLamp[1], u.uClLamp[2]]);
    const got = turn(u.uClRot, target);
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(got[i] - fire[i]) < 1e-9, `${id}: the rotation takes the place beside the world to the fire`);
    assert.deepEqual([...layoutOf(id, 3, { cloudTurn: false }).uniforms.uClRot], [1, 0, 0, 0, 1, 0, 0, 0, 1]);
  }
});

test('the sky seed gives another cloud of the kind; variant 0 is the cloud as it is written; brightness is its exposure', () => {
  const a = layoutOf('fen', 1), b = layoutOf('fen', 2), own = layoutOf('fen', 2, { cloudVariant: 0 });
  assert.notEqual(a.key.toString(), b.key.toString());
  assert.deepEqual([...own.uniforms.uClOrigin], [...WS.gen.sky.CLOUDS.fen.origin]);
  const half = layoutOf('fen', 2, { brightness: 0.5 });
  assert.ok(Math.abs(half.uniforms.uClExposure - 0.5 * b.uniforms.uClExposure) < 1e-12);
  assert.notEqual(half.key.toString(), b.key.toString(), 'a change of light bakes the sky again');
});

test('the cloud programs are small enough for a slow compiler', () => {
  for (const id of ['storm', 'echo']) {
    const plan = planOf(id);
    const all = { [plan.passes[1].name]: [Cosmos.passSource(plan.passes[1]), plan.passes[1].defines || {}], ...Object.fromEntries(Object.entries(Cloud.sources).map(([k, fs]) => [k, [fs, {}]])) };
    for (const [name, [fs, defines]] of Object.entries(all)) {
      const n = SC.estimate(SC.sourceOf(fs, { NOISE_LOOP: true, ...defines })).tokens;
      assert.ok(n <= SC.BUDGET.max, `${name}: ${n} tokens <= ${SC.BUDGET.max}`);
    }
  }
});

test('queue: an idle task waits behind every other task, whenever that one was pushed', () => {
  const queue = new WS.core.gl.TaskQueue(null), order = () => [...queue.tasks].map((t) => t.run.id).join(' ');
  const task = (id) => Object.assign(() => {}, { id });
  queue.push(task('a'));
  queue.push(task('slow1'), { idle: true });
  queue.push(task('b'));
  queue.push(task('slow2'), { idle: true });
  queue.push(task('c'));
  assert.equal(order(), 'a b c slow1 slow2');
});

test('the meter: a cloud within the limits keeps all its light, a brighter one is dimmed to them, never below the floor', () => {
  const ring = (value) => { const a = new Float32Array(2048 * 4); for (let i = 0; i < 2048; i++) a.set([value, value, value, 1], 4 * i); return a; };
  assert.equal(Cloud.keep(ring(0.1), 1), 1);
  const bright = Cloud.keep(ring(1.0), 0.8);
  assert.ok(Math.abs(bright * 0.8 * 1.0 - 0.20) < 1e-6, 'nine tenths of the ring at the first limit');
  assert.ok(Math.abs(Cloud.keep(ring(100), 0.5) * 0.5 - 0.12) < 1e-9, 'the floor');
  const spot = ring(0.05);
  for (let i = 0; i < 40; i++) spot.set([2, 2, 2, 1], 4 * i);     // a small bright spot (2 % of the ring) meets the second limit
  assert.ok(Math.abs(Cloud.keep(spot, 1) - 0.32 / 2) < 1e-6);
  assert.equal(layoutOf('storm').meter > 0, true);
  assert.equal(layoutOf('storm', 1, { cloudTurn: false }).meter, null, 'left as painted');
});

// ---- the options of Tune, Nebula ------------------------------------------------------------------------------------
const CT = WS.controls, G = WS.gen.sky;
const plain = (v) => JSON.parse(JSON.stringify(v));
const groupOf = (kind) => CT.build(WS.gen.createSpec('terran', 3, { sky: { kind } }), null, { raw: true }).find((g) => g.id === 'nebula');
const near = (a, b, msg) => {
  if (typeof b === 'number') return assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} ~ ${b}`);
  if (b && typeof b === 'object') { assert.deepEqual(Object.keys(a), Object.keys(b), msg); for (const k of Object.keys(b)) near(a[k], b[k], `${msg}.${k}`); } else assert.equal(a, b, msg);
};
const dice = (seed) => () => (seed = (seed * 48271) % 2147483647) / 2147483647;

test('the Nebula group: only for a great cloud, with its colours; every control hinted, live and never randomised', () => {
  for (const kind of ['classic', 'nursery', 'milky-way']) assert.equal(groupOf(kind), undefined, kind);
  const g = groupOf('cloud-rose');
  assert.equal(g.title, 'Rose nebula');
  assert.deepEqual(plain(g.controls.map((c) => c.path.split('.').pop())), ['heartColour', 'secondColour', 'shadeColour', ...plain(G.NEBULA.map((o) => o.key))]);
  for (const c of g.controls) assert.ok(c.hint && c.random === false && c.cost === 'live', c.path);
  assert.deepEqual(plain(g.actions.map((a) => a.label)), ['Surprise me', 'New cloud']);
  assert.ok(!groupOf('cloud-echo').controls.some((c) => c.path.endsWith('secondColour')), 'an echo has one light');
});

test('shapeCloud(): nothing picked, or its own colours, leaves a cloud as it is; every option stays finite at both ends', () => {
  for (const id of IDS) {
    const cloud = G.CLOUDS[id];
    near(plain(G.shapeCloud(cloud, {})), plain(cloud), id);
    near(plain(G.shapeCloud(cloud, G.nebulaColours(cloud))), plain(cloud), `${id} in its own colours`);
    for (const o of G.NEBULA) for (const v of [o.min, o.max]) {
      const flat = Object.values(plain(G.shapeCloud(cloud, { [o.key]: v }))).flat(3).filter((x) => typeof x === 'number');
      assert.ok(flat.every(Number.isFinite), `${id}: ${o.key} = ${v}`);
    }
    assert.equal(G.shapeCloud(cloud, { amount: 0.1 }).amount[0], cloud.amount[0] + 0.1);
    assert.equal(G.shapeCloud(cloud, { amount: 9 }).amount[0], cloud.amount[0] + 0.35, 'out of range is held at the end');
  }
});

test('a picked colour turns a light and what glows with it, and keeps its strength', () => {
  const cloud = G.CLOUDS.rose, blue = G.shapeCloud(cloud, { heartColour: [0.2, 0.3, 1] });
  const [r, g, b] = blue.lamps[0].color;
  assert.ok(b > g && g > r, 'blue now');
  assert.ok(Math.abs(Math.max(r, g, b) - Math.max(...cloud.lamps[0].color)) < 1e-9, 'as strong as before');
  assert.ok(blue.lamps[0].wide[2] > blue.lamps[0].wide[0], 'its glow turns with it');
  near(plain(blue.lamps[1]), plain(cloud.lamps[1]), 'the other light is left alone');
  const dim = G.shapeCloud(cloud, { heartColour: G.nebulaColours(cloud).heartColour.map((x) => x / 2) });
  assert.ok(Math.abs(Math.max(...dim.lamps[0].color) - Math.max(...cloud.lamps[0].color) / 2) < 1e-9, 'a darker pick dims it');
});

test('the options reach the march, and the composition keeps the first fire where the sliders put it', () => {
  const turn = (m, v) => [0, 1, 2].map((i) => m[i] * v[0] + m[3 + i] * v[1] + m[6 + i] * v[2]);
  const base = layoutOf('fen', 4).uniforms, more = layoutOf('fen', 4, { amount: 0.2, size: 2 });
  assert.ok(Math.abs(more.uniforms.uClAmount[0] - base.uClAmount[0] - 0.2) < 1e-9);
  assert.ok(Math.abs(more.uniforms.uClGrainPar[0] - base.uClGrainPar[0] / 1.8) < 1e-9, 'size is held at its end');
  assert.notEqual(more.key.toString(), layoutOf('fen', 4).key.toString(), 'a change bakes the sky again');
  const { v3 } = WS.core.math, fire = (u) => v3.normalize([u.uClLamp[0], u.uClLamp[1], u.uClLamp[2]]);
  const rolled = layoutOf('fen', 4, { roll: 90 }).uniforms, moved = layoutOf('fen', 4, { heartX: -0.3 }).uniforms;
  // the direction of the world that shows the fire: the transpose of the rotation
  const shows = (u) => [0, 1, 2].map((i) => u.uClRot[3 * i] * fire(u)[0] + u.uClRot[3 * i + 1] * fire(u)[1] + u.uClRot[3 * i + 2] * fire(u)[2]);
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(shows(rolled)[i] - shows(base)[i]) < 1e-9, 'turned round the heart: it stays');
  assert.ok(Math.hypot(...[0, 1, 2].map((i) => turn(rolled.uClRot, [0, 1, 0])[i] - turn(base.uClRot, [0, 1, 0])[i])) > 0.1, 'and the rest goes round');
  assert.ok(Math.hypot(...[0, 1, 2].map((i) => shows(moved)[i] - shows(base)[i])) > 0.1, 'the heart moves');
});

test('randomNebula(): the same dice give the same nebula, in range and without violet, and the link keeps all of it', () => {
  const hue = ([r, g, b]) => { const v = Math.max(r, g, b), d = v - Math.min(r, g, b); return d === 0 ? 0 : (v === r ? ((g - b) / d + 6) % 6 : v === g ? (b - r) / d + 2 : (r - g) / d + 4) / 6; };
  const kinds = new Set();
  for (let s = 1; s <= 300; s++) {
    const changes = G.randomNebula(dice(s));
    assert.deepEqual(plain(changes), plain(G.randomNebula(dice(s))));
    const over = {};
    for (const [at, v] of plain(changes)) WS.gen.setPath(over, at, v);
    kinds.add(over.sky.kind);
    const n = over.sky.cosmos.nebula;
    for (const o of G.NEBULA) assert.ok(n[o.key] >= o.min && n[o.key] <= o.max, `${o.key} = ${n[o.key]}`);
    for (const key of G.NEBULA_COLOURS) assert.ok(!(hue(n[key]) > 0.682 && hue(n[key]) < 0.878), `${key}: ${n[key]}`);
    if (s % 30 === 0) {
      const kept = CT.sanitize(over, WS.gen.createSpec('terran', 3));
      assert.deepEqual(plain(kept.sky.cosmos.nebula), plain(n));
      const l = Cosmos.layout(WS.gen.createSpec('terran', 7, over), { quality: { id: 'high' } });
      assert.ok(Object.values(l.uniforms).flat().every((x) => typeof x !== 'number' || Number.isFinite(x)));
    }
  }
  assert.ok(kinds.size > 10 && [...kinds].every((k) => k.startsWith('cloud-')), `${kinds.size} kinds`);
});

test('Distance: inside, the viewer is at the middle with no windows; outside, the cloud is off along its heart, seen whole', () => {
  const dir = (v) => v.map((x) => x / Math.hypot(...v));
  // where a place of the sky lies in the noise the cloud is cut from
  const own = (c, p) => { const [cos, sin] = c.turn, s = c.stand || [0, 0, 0]; return [cos * p[0] + sin * p[2] + s[0], p[1] + s[1], cos * p[2] - sin * p[0] + s[2]]; };
  for (const id of IDS) {
    const cloud = G.CLOUDS[id], inside = G.shapeCloud(cloud, { distance: -1 }), out = G.shapeCloud(cloud, { distance: 1 });
    assert.equal(G.shapeCloud(cloud, { distance: 0 }).stand, undefined, `${id}: as written`);
    assert.ok(Math.abs(inside.ball[1]) < 1e-9, `${id}: at its middle`);
    assert.ok(inside.openings.every((o) => Math.abs(o[3]) < 1e-9), `${id}: no windows`);
    assert.ok(Math.hypot(...out.ball.slice(0, 3)) > out.ball[3], `${id}: outside it`);
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(dir(out.lamps[0].at)[i] - dir(cloud.lamps[0].at)[i]) < 1e-9, `${id}: the heart keeps its direction`);
    for (let i = 0; i < 3; i++) assert.ok(out.boxLow[i] <= out.ball[i] - out.ball[3] && out.boxLow[i] + out.boxSize[i] >= out.ball[i] + out.ball[3], `${id}: the boxes hold it`);
    assert.ok(out.amount[1] >= Math.hypot(...out.ball.slice(0, 3)) + out.ball[3], `${id}: the march reaches it`);
    for (const moved of [inside, out]) for (let i = 0; i < 3; i++) assert.ok(Math.abs(own(moved, moved.lamps[0].at)[i] - own(cloud, cloud.lamps[0].at)[i]) < 1e-9, `${id}: the noise moves with the cloud`);
  }
});
