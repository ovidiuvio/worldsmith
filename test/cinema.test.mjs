// Tests for the cinematic camera: no npm dependencies, no Chrome.
//   node --test test/cinema.test.mjs
// Shots are pure functions of time, so they can be checked by sampling: every pose is finite and inside what the world
// allows, nothing jumps (not even at the joins between shots), speeds stay comfortable, the camera never turns back on
// itself (no sway, no step back at a join), the same world gives the same film, and the skim keeps its horizon level.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { loadGenerator } from '../tools/spec-loader.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const gen = loadGenerator(root);
const plain = (v) => JSON.parse(JSON.stringify(v));

// the cinema scripts and the orbit camera in a context of their own (they need nothing but the core maths)
const sandbox = vm.createContext({ console, performance, addEventListener() {}, document: { createElement: () => ({ style: {} }) } });
sandbox.window = sandbox;
for (const file of ['src/core/namespace.js', 'src/core/rng.js', 'src/core/math.js', 'src/core/camera.js', 'src/cinema/shots.js']) {
  vm.runInContext(readFileSync(path.join(root, file), 'utf8'), sandbox, { filename: file });
}
const WS = sandbox.WS;
const { v3, DEG } = WS.core.math;
const types = gen.gen.visibleTypes();
const SEEDS = [1, 7];

/** the camera defaults a renderer reports, close enough for geometry checks */
function worldOf(typeId, seed) {
  const spec = plain(gen.gen.createSpec(typeId, seed));
  const c = spec.camera;
  const config = { ...c, target: c.target || [0, 0, 0], minDistance: c.minDistance ?? 1.08, maxDistance: c.maxDistance ?? 40, surfaceRadius: c.surfaceRadius ?? 1 };
  return { spec, config, ctx: WS.cinema.context({ config, spec }) };
}
const sample = (film, step = 0.1) => { const out = []; for (let t = 0; t <= film.duration + 1e-9; t += step) out.push({ t, p: film.at(t) }); return out; };
const angle = (a, b) => Math.abs(WS.cinema.math.near(a, b) - b);
/**
 * The turn-arounds of a series: its extremes ({i, v}), counting a reversal only once the series has come back by more than
 * `thr` (so noise and tiny dips are not turn-arounds). The first extreme ends the first monotone run.
 */
function extrema(series, thr) {
  const sm = series.map((_, i) => { let a = 0, n = 0; for (let j = Math.max(0, i - 2); j <= Math.min(series.length - 1, i + 2); j++) { a += series[j]; n++; } return a / n; });
  const out = [];
  let dir = 0, ext = 0;
  for (let i = 1; i < sm.length; i++) {
    if (dir >= 0 && sm[i] > sm[ext]) { ext = i; if (!dir) dir = 1; }
    if (dir <= 0 && sm[i] < sm[ext]) { ext = i; if (!dir) dir = -1; }
    if (dir === 1 && sm[ext] - sm[i] > thr) { out.push({ i: ext, v: sm[ext] }); dir = -1; ext = i; }
    else if (dir === -1 && sm[i] - sm[ext] > thr) { out.push({ i: ext, v: sm[ext] }); dir = 1; ext = i; }
  }
  return out;
}
/** how far a series goes back against its overall direction: the moves between consecutive extremes that run the wrong way */
function reversals(list, series) {
  const trend = Math.sign(series[series.length - 1] - series[0]) || 1;
  return list.slice(1).map((e, k) => ({ i: e.i, swing: (e.v - list[k].v) * trend < 0 ? Math.abs(e.v - list[k].v) : 0 }));
}

test('the library has patterns made of known shots', () => {
  assert.ok(WS.cinema.PATTERNS.length >= 6);
  const ids = new Set(WS.cinema.PATTERNS.map((p) => p.id));
  assert.equal(ids.size, WS.cinema.PATTERNS.length, 'unique ids');
  for (const p of WS.cinema.PATTERNS) {
    assert.ok(p.name && p.blurb && p.mood, `${p.id}: text`);
    for (const s of p.steps) {
      const def = WS.cinema.SHOTS[s.shot];
      assert.ok(def, `${p.id}: shot ${s.shot}`);
      if (def.needs) assert.ok(WS.cinema.SHOTS[def.fallback?.shot], `${def.id}: fallback`);
    }
  }
});

test('every pattern on every world type stays finite, inside the camera limits and without jumps', () => {
  for (const t of types) {
    for (const seed of SEEDS) {
      const { ctx } = worldOf(t.id, seed);
      for (const pattern of WS.cinema.PATTERNS) {
        const film = WS.cinema.compile(pattern.id, ctx);
        const tag = `${t.id}#${seed} ${pattern.id}`;
        assert.ok(film.duration > 20 && film.duration < 140, `${tag}: duration ${film.duration}`);
        const list = sample(film);
        for (const { p } of list) {
          for (const k of ['yaw', 'pitch', 'dist', 'roll', 'fov', 'ts', 'energy']) assert.ok(Number.isFinite(p[k]), `${tag}: ${k} is ${p[k]}`);
          assert.ok(p.dist >= ctx.m * 0.985 && p.dist <= ctx.M * 1.001, `${tag}: distance ${p.dist.toFixed(3)} outside ${ctx.m.toFixed(3)}..${ctx.M.toFixed(1)}`);
          assert.ok(Math.abs(p.pitch) < 1.45, `${tag}: pitch ${p.pitch}`);
          assert.ok(p.ts >= 0.9 && p.ts <= 41, `${tag}: time speed ${p.ts}`);
          assert.ok(Math.abs(p.roll) < 0.6, `${tag}: roll ${p.roll}`);
          assert.ok(p.energy >= 0 && p.energy <= 1, `${tag}: energy`);
          if (p.aim) assert.ok(p.aim.every(Number.isFinite), `${tag}: aim`);
          if (!ctx.lit) assert.equal(p.sun, null, `${tag}: no star control without a star`);
        }
        for (let i = 1; i < list.length; i++) {
          const a = list[i - 1].p, b = list[i].p, dt = list[i].t - list[i - 1].t;
          const turn = Math.hypot(angle(b.yaw, a.yaw) * Math.cos((a.pitch + b.pitch) / 2), b.pitch - a.pitch) / dt;
          assert.ok(turn < 55 * DEG, `${tag} at ${list[i].t.toFixed(1)} s: turns ${(turn / DEG).toFixed(1)} deg/s`);
          assert.ok(Math.abs(Math.log((b.dist - ctx.s) / (a.dist - ctx.s))) / dt < 1.5, `${tag} at ${list[i].t.toFixed(1)} s: height changes too fast`);
          assert.ok(Math.abs(b.roll - a.roll) / dt < 0.4, `${tag} at ${list[i].t.toFixed(1)} s: rolls too fast`);
          assert.ok(Math.abs(b.ts - a.ts) / dt < 12, `${tag}: time speed jumps`);
          if (a.aim && b.aim) assert.ok(v3.len(v3.sub(b.aim, a.aim)) / dt < 3.5, `${tag} at ${list[i].t.toFixed(1)} s: aim point jumps`);
          if (a.sun && b.sun) assert.ok(angle(b.sun.az * DEG, a.sun.az * DEG) / DEG / dt < 60, `${tag} at ${list[i].t.toFixed(1)} s: star jumps`);
        }
      }
    }
  }
});

test('shots join without a kink: position and velocity continue across every bridge', () => {
  for (const id of ['terran', 'lava', 'gas-giant', 'ringworld']) {
    const type = types.find((t) => t.id === id) || types[0];
    const { ctx } = worldOf(type.id, 3);
    for (const pattern of WS.cinema.PATTERNS) {
      const film = WS.cinema.compile(pattern.id, ctx);
      const h = 0.02;
      for (const s of film.shots.slice(0, -1)) { // the next shot fades in from where this one ends, and for 1.6 s at most
        const fadeEnd = s.t1 + Math.min(1.6, (film.shots[film.shots.indexOf(s) + 1].t1 - s.t1) * 0.4, (s.t1 - s.t0) * 0.4);
        for (const t of [s.t1, fadeEnd]) {
          const v = (x) => film.at(x);
          const before = v(t - h), at = v(t), after = v(t + h);
          const speed = (a, b, key) => (key === 'yaw' ? angle(b.yaw, a.yaw) * Math.sign(WS.cinema.math.near(b.yaw, a.yaw) - a.yaw) : b[key] - a[key]) / h;
          for (const key of ['yaw', 'pitch']) {
            const d = Math.abs(speed(at, after, key) - speed(before, at, key));
            assert.ok(d < 0.03, `${id} ${pattern.id} ${s.id} join at ${t.toFixed(1)} s: ${key} speed changes by ${d.toFixed(4)} rad/s`);
          }
        }
      }
    }
  }
});

test('the camera never sways or steps back: moves go one way, and joins do not turn round', () => {
  // A camera that rocks to and fro, or has to back up where two shots meet, reads as a wobble. Count the turn-arounds.
  for (const t of types) {
    for (const seed of SEEDS) {
      const { ctx } = worldOf(t.id, seed);
      for (const pattern of WS.cinema.PATTERNS) {
        const film = WS.cinema.compile(pattern.id, ctx);
        const tag = `${t.id}#${seed} ${pattern.id}`;
        const list = sample(film, 0.1);
        let last = list[0].p.yaw;
        const yaw = [], pitch = [], height = [], roll = [];
        for (const { p } of list) {
          last = WS.cinema.math.near(p.yaw, last);
          yaw.push(last / DEG); pitch.push(p.pitch / DEG); height.push(Math.log(p.dist - ctx.s) * 100); roll.push(p.roll / DEG);
        }
        const back = reversals(extrema(yaw, 0.05), yaw).filter((x) => x.swing > 0.4);
        assert.equal(back.length, 0, `${tag}: the camera turns back in yaw by ${back[0]?.swing.toFixed(2)} deg at ${(back[0]?.i * 0.1).toFixed(1)} s`);
        const nods = extrema(pitch, 0.6);
        assert.ok(nods.length <= 3, `${tag}: pitch reverses ${nods.length} times (${nods.map((x) => (x.i * 0.1).toFixed(0) + ' s').join(', ')})`);
        const breaths = extrema(height, 1.5);
        assert.ok(breaths.length <= 3, `${tag}: height reverses ${breaths.length} times (${breaths.map((x) => (x.i * 0.1).toFixed(0) + ' s').join(', ')})`);
        const sways = extrema(roll, 1.2);
        assert.ok(sways.length <= 2, `${tag}: roll reverses ${sways.length} times`);
      }
    }
  }
});

test('the same world gives the same film, another world another', () => {
  const a = worldOf('terran', 4).ctx, b = worldOf('terran', 4).ctx, c = worldOf('terran', 5).ctx;
  for (const pattern of WS.cinema.PATTERNS) {
    const f1 = WS.cinema.compile(pattern.id, a), f2 = WS.cinema.compile(pattern.id, b), f3 = WS.cinema.compile(pattern.id, c);
    assert.equal(f1.duration, f2.duration);
    for (const t of [0, 3.3, f1.duration * 0.37, f1.duration * 0.9, f1.duration]) assert.deepEqual(plain(f1.at(t)), plain(f2.at(t)), `${pattern.id} at ${t}`);
  }
  // another seed picks other directions and angles for at least some patterns
  const differ = WS.cinema.PATTERNS.filter((p) => JSON.stringify(plain(WS.cinema.compile(p.id, a).at(20))) !== JSON.stringify(plain(WS.cinema.compile(p.id, c).at(20))));
  assert.ok(differ.length >= WS.cinema.PATTERNS.length - 2, 'worlds look different');
});

test('pace stretches the film, a film can start from the current camera, a variation is another take', () => {
  const { ctx } = worldOf('terran', 2);
  const base = WS.cinema.compile('descent', ctx);
  const slow = WS.cinema.compile('descent', ctx, { pace: 1.5 }), fast = WS.cinema.compile('descent', ctx, { pace: 0.7 });
  assert.ok(slow.duration > base.duration * 1.3 && fast.duration < base.duration * 0.85);
  const here = WS.cinema.pose(ctx, { yaw: 2.2, pitch: 0.3, dist: ctx.wide * 1.3, energy: 0.4 });
  const cut = WS.cinema.compile('descent', ctx, { from: here, lead: 0 });
  const eased = WS.cinema.compile('descent', ctx, { from: here, lead: 2 });
  assert.equal(eased.duration, base.duration, 'the first shot fades in from the current camera, inside its own time');
  assert.equal(cut.duration, base.duration, 'lead 0 cuts straight in');
  assert.ok(Math.abs(eased.at(0).yaw - 2.2) < 1e-9 && Math.abs(eased.at(0).dist - here.dist) < 1e-9, 'the film starts at the current camera');
  assert.ok(Math.abs(eased.at(2).yaw - base.at(2).yaw) < 1e-9, 'and is on its own course when the fade ends');
  assert.ok(Math.abs(cut.at(0).dist - base.at(0).dist) < 1e-9, 'a cut starts on the first shot');
  const take = WS.cinema.compile('descent', ctx, { variation: 1 });
  assert.notDeepEqual(plain(take.at(14)), plain(base.at(14)));
});

test('the star keeps its place relative to the camera, the film opens in the viewer\'s lighting, and the real sun is left alone where it is the point', () => {
  const lit = worldOf('terran', 1).ctx;
  const phase = (p) => ((p.sun.az - p.yaw / DEG) % 360 + 360) % 360; // where the star stands as seen from the camera
  // the rig: orbit, descent, polar and the grand tour take the star along with the camera
  for (const id of ['orbit', 'descent', 'polar', 'grand']) {
    const film = WS.cinema.compile(id, lit);
    assert.ok(film.withSun, `${id}: the film holds the star`);
    const first = film.at(0);
    assert.ok(angle(first.sun.az * DEG, lit.sun0.az * DEG) < 1e-6 && Math.abs(first.sun.el - lit.sun0.el) < 1e-6, `${id}: opens in the viewer's lighting`);
    const swing = sample(film, 0.5).filter(({ t }) => !film.shots.some((s) => (s.id === 'phases' || s.id === 'terminator') && t > s.t0 - 2 && t < s.t1 + 2));
    const ref = phase(first);
    for (const { t, p } of swing) assert.ok(angle(phase(p) * DEG, ref * DEG) / DEG < 0.01, `${id} at ${t.toFixed(1)} s: the star drifts away from its place relative to the camera`);
  }
  // the flyby and the time-lapse are about the real day and night: no star control at all
  for (const id of ['flyby', 'timelapse']) assert.equal(WS.cinema.compile(id, lit).withSun, false, `${id} leaves the sun alone`);
  // phases: the star goes all the way round the camera, and is back in its place when the shot ends
  const phases = WS.cinema.compile('phases', lit), shot = phases.shots.find((x) => x.id === 'phases');
  const turned = sample(phases, 0.25).filter(({ t }) => t >= shot.t0 && t <= shot.t1).map(({ p }) => phase(p));
  const unwrappedTurn = (() => { let acc = 0; for (let i = 1; i < turned.length; i++) { let d = turned[i] - turned[i - 1]; d -= 360 * Math.round(d / 360); acc += d; } return Math.abs(acc); })();
  assert.ok(unwrappedTurn > 330 && unwrappedTurn < 390, `a full cycle (${unwrappedTurn.toFixed(0)} degrees)`);
  assert.ok(angle(phase(phases.at(shot.t1 + 1.7)) * DEG, phase(phases.at(0)) * DEG) / DEG < 0.5, 'back in the rig\'s place after the cycle');
  const term = WS.cinema.compile('terminator', lit), tshot = term.shots.find((x) => x.id === 'terminator');
  assert.ok(angle(phase(term.at(tshot.t1 + 1.7)) * DEG, phase(term.at(0)) * DEG) / DEG < 0.5, 'the terminator shot returns the star too');
  // a world without a star of its own to move keeps what it has
  const unlit = WS.cinema.context({ config: { distance: 9, minDistance: 3, maxDistance: 20, surfaceRadius: 1 }, spec: { family: 'dyson', star: { visible: false } } });
  assert.equal(WS.cinema.compile('phases', unlit).withSun, false, 'a scene with its own sun keeps it');
  assert.equal(WS.cinema.compile('descent', unlit).withSun, false);
});

test('a film opens facing the star, whatever lighting the viewer has set, and leaves the world\'s own lighting as it is', () => {
  // how much of the star's side the camera sees: 1 = the star behind the camera, 0 = a half-lit disc, below 0 = the night side
  const seen = (ctx, p) => { const sun = p.sun || ctx.sun0; return v3.dot(v3.fromAzEl(p.yaw, p.pitch), v3.fromAzEl(sun.az * DEG, sun.el * DEG)); };
  let kept = 0, turned = 0;
  for (const t of types) {
    for (const seed of SEEDS) {
      const { spec, config } = worldOf(t.id, seed);
      const own = WS.cinema.context({ config, spec });
      if (!own.lit) continue;
      const yaw = config.yaw ?? 0, pitch = config.pitch ?? 0.15;
      // the world's own lighting, the Crescent view's (the star behind the world), a star to one side, and one low on the other side
      const setups = [null, { az: yaw / DEG + 148, el: 8 }, { az: yaw / DEG + 100, el: 15 }, { az: yaw / DEG - 120, el: 30 }];
      for (const sun of setups) {
        const ctx = sun ? WS.cinema.context({ config, spec, sun }) : own;
        const view = v3.dot(v3.fromAzEl(yaw, pitch), v3.fromAzEl(ctx.sun0.az * DEG, ctx.sun0.el * DEG));
        if (view >= 0.55) { assert.equal(ctx.yaw0, yaw, `${t.id}#${seed}: a default view that sees the star's side is not turned`); kept++; } else turned++;
        for (const pattern of WS.cinema.PATTERNS) {
          const film = WS.cinema.compile(pattern.id, ctx);
          const tag = `${t.id}#${seed} ${pattern.id}, star at ${sun ? `${sun.az.toFixed(0)}/${sun.el}` : 'its own place'}`;
          for (const x of [0, 3, 6]) { // the arrival: before any shot moves the star on purpose
            const c = seen(ctx, film.at(x));
            assert.ok(c >= 0.1, `${tag}: the camera sees ${c.toFixed(2)} of the star's side at ${x} s (the night side is below 0)`);
          }
        }
      }
    }
  }
  assert.ok(kept > 100, `the world's own lighting was left alone in ${kept} cases`);
  assert.ok(turned > 40, `and ${turned} cases of lighting that faced away were turned round`);
  // the film still goes on in the viewer's lighting: only the camera turns, and the patterns that hold the star keep it where it was set
  const { spec, config } = worldOf('terran', 1);
  const crescent = { az: (config.yaw ?? 0) / DEG + 148, el: 8 };
  const ctx = WS.cinema.context({ config, spec, sun: crescent });
  assert.ok(Math.abs(angle(ctx.yaw0, config.yaw ?? 0)) > 0.5, 'the opening was turned');
  for (const id of ['orbit', 'descent', 'grand']) {
    const first = WS.cinema.compile(id, ctx).at(0);
    assert.ok(angle(first.sun.az * DEG, crescent.az * DEG) < 1e-6 && Math.abs(first.sun.el - crescent.el) < 1e-6, `${id}: opens in the viewer's own star`);
  }
  for (const id of ['flyby', 'timelapse']) assert.equal(WS.cinema.compile(id, ctx).withSun, false, `${id} still leaves the sun alone`);
  // the turn goes the short way round, and a star straight overhead (which turning cannot face) leaves the default view alone
  assert.ok(angle(ctx.yaw0, config.yaw ?? 0) < Math.PI, 'the shorter way');
  const overhead = WS.cinema.context({ config, spec, sun: { az: 0, el: -85 } });
  assert.equal(overhead.yaw0, config.yaw ?? 0, 'nothing to turn towards');
});

test('the skim keeps its horizon level and looks ahead and down at first, along the horizon later', () => {
  const { ctx } = worldOf('terran', 1);
  const film = WS.cinema.compile('descent', ctx);
  const skim = film.shots.find((s) => s.id === 'skim');
  assert.ok(skim, 'a globe gets its skim');
  const camera = new WS.core.OrbitCamera({ style: {}, addEventListener() {}, setPointerCapture() {}, clientHeight: 720 });
  let worst = 0, tilts = [];
  for (let t = skim.t0; t <= skim.t1; t += 0.25) {
    const p = film.at(t);
    camera.place(WS.cinema.toCamera(ctx, p));
    const b = camera.basis();
    const up = v3.normalize(b.position);
    assert.ok(v3.dot(b.up, up) > -0.05, `at ${t.toFixed(1)} s the picture is not upside down`);
    worst = Math.max(worst, Math.abs(v3.dot(b.right, up))); // the right-hand side of the picture is level with the surface
    tilts.push(Math.asin(clamp(-v3.dot(b.forward, up), -1, 1)) / DEG);
    assert.ok(v3.len(b.position) - ctx.s > (ctx.m - ctx.s) * 0.98, 'above the lowest allowed height');
  }
  assert.ok(worst < 0.09, `horizon level to within ${(Math.asin(worst) / DEG).toFixed(1)} degrees`);
  assert.ok(tilts[0] > tilts[tilts.length - 1] + 8, `the view lifts towards the horizon (${tilts[0].toFixed(0)} -> ${tilts[tilts.length - 1].toFixed(0)} degrees below level)`);
});

test('the flyby is fastest at the closest approach and never closer than the world allows', () => {
  const { ctx } = worldOf('terran', 1);
  const film = WS.cinema.compile('flyby', ctx);
  const fly = film.shots.find((s) => s.id === 'flyby');
  const list = sample(film, 0.05).filter((s) => s.t >= fly.t0 + 1 && s.t <= fly.t1 - 1);
  const closest = list.reduce((m, s) => (s.p.dist < m.p.dist ? s : m));
  assert.ok(Math.abs(closest.t - (fly.t0 + fly.t1) / 2) < 1.5, 'closest approach in the middle of the shot');
  const speeds = list.slice(1).map((s, i) => angle(s.p.yaw, list[i].p.yaw) / 0.05);
  const fastest = list[speeds.indexOf(Math.max(...speeds)) + 1];
  assert.ok(Math.abs(fastest.t - closest.t) < 3, 'fastest turning near the closest approach');
  assert.ok(Math.max(...speeds) < 24 * DEG, `peak turn ${(Math.max(...speeds) / DEG).toFixed(1)} deg/s`);
  assert.ok(closest.p.dist >= ctx.m * 1.2);
  assert.ok(Math.abs(closest.p.roll) > 0.05, 'banks into the pass');
});

test('worlds without a globe still get every pattern', () => {
  for (const id of ['asteroids', 'broken', 'dyson', 'ringworld'].map((x) => types.find((t) => t.id === x)?.id).filter(Boolean)) {
    const { ctx } = worldOf(id, 1);
    assert.equal(ctx.globe, false, id);
    for (const p of WS.cinema.PATTERNS) {
      const film = WS.cinema.compile(p.id, ctx);
      const gazes = film.shots.some((s) => s.id === 'gaze'); // (the nebula film looks past the world at the sky, whatever the world is)
      assert.ok((gazes || !film.withAim) && !film.withSun, `${id} ${p.id}: only plain orbit shots`);
    }
  }
});

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

test('the nebula film is for a sky with a nebula: it stays off, keeps the whole world in the picture and looks at the heart', () => {
  const heart = v3.normalize([0.5, 0.15, -0.8]);
  for (const seed of SEEDS) {
    const { ctx: bare, config, spec } = worldOf('terran', seed);
    assert.equal(WS.cinema.offers('nebula', bare), false, 'no nebula, no nebula film');
    for (const aspect of [16 / 9, 1, 0.6]) { // a wide screen, a square window, a tall one
      const ctx = WS.cinema.context({ config, spec, heart, aspect });
      assert.equal(WS.cinema.offers('nebula', ctx), true);
      const film = WS.cinema.compile('nebula', ctx);
      assert.ok(film.withAim, 'it looks past the world');
      const last = film.shots[film.shots.length - 1];
      for (const { t, p } of sample(film, 0.25)) {
        const at = `#${seed} ${aspect.toFixed(2)} at ${t.toFixed(1)} s`;
        assert.ok(p.dist - ctx.s > (ctx.wide - ctx.s) * 1.3, `${at}: it stays off`);
        const eye = v3.scale(v3.fromAzEl(p.yaw, p.pitch), p.dist), way = v3.normalize(v3.sub(p.aim || [0, 0, 0], eye));
        const right = v3.normalize(v3.cross(way, [0, 1, 0])), over = v3.cross(right, way);
        const tall = (p.fov / 2) * DEG, wide = Math.atan(Math.tan(tall) * aspect), size = Math.asin(ctx.s / p.dist);
        const off = (d) => ({ x: Math.atan(v3.dot(d, right) / v3.dot(d, way)), y: Math.atan(v3.dot(d, over) / v3.dot(d, way)) });
        const world = off(v3.normalize(v3.scale(eye, -1)));
        assert.ok(Math.abs(world.x) + size < wide && Math.abs(world.y) + size < tall, `${at}: all of the world is in the picture`);
        if (aspect > 1.5 && t < last.t0) assert.ok(Math.acos(v3.dot(way, heart)) < wide, `${at}: the heart is in a wide picture`);
      }
    }
  }
});
