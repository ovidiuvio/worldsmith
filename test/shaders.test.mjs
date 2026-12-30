// Tests for WS.core.Passes and static shader size/sampler/loop budgets across all world types.
//   node --test test/shaders.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGenerator } from '../tools/spec-loader.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WS = loadGenerator(ROOT, /^src\/render\/(sky-(cosmos|galaxy|nebula|cloud|stars|lens)|sky|system|terrestrial\/(closeup|renderer))\.js$/);
const Passes = WS.core.Passes;

function evalCond(expr, defs) {
  let js = expr.replace(/defined\s*\(\s*([A-Za-z_]\w*)\s*\)/g, (_, k) => (Object.prototype.hasOwnProperty.call(defs, k) ? '1' : '0'));
  js = js.replace(/\b([A-Za-z_]\w*)\b/g, (id) => (Object.prototype.hasOwnProperty.call(defs, id) ? String(defs[id]) : '0'));
  return !!Function(`return (${js});`)();
}

function preprocessGLSL(body, defines = {}) {
  const defs = {};
  for (const [k, v] of Object.entries(defines)) {
    if (v === false || v === undefined || v === null) continue;
    defs[k] = v === true ? 1 : v;
  }
  const seen = new Set();
  const out = [];
  const stack = [];
  const isActive = () => stack.every((s) => s.active);
  const processLines = (src) => {
    for (const line of src.split('\n')) {
      const t = line.trim();
      let m;
      if ((m = t.match(/^#ifdef\s+([A-Za-z_]\w*)/))) {
        const p = isActive();
        const cond = Object.prototype.hasOwnProperty.call(defs, m[1]);
        stack.push({ parentActive: p, matched: cond, active: p && cond });
      } else if ((m = t.match(/^#ifndef\s+([A-Za-z_]\w*)/))) {
        const p = isActive();
        const cond = !Object.prototype.hasOwnProperty.call(defs, m[1]);
        stack.push({ parentActive: p, matched: cond, active: p && cond });
      } else if ((m = t.match(/^#if\s+(.+)/))) {
        const p = isActive();
        const cond = p ? evalCond(m[1], defs) : false;
        stack.push({ parentActive: p, matched: cond, active: p && cond });
      } else if ((m = t.match(/^#elif\s+(.+)/))) {
        const top = stack[stack.length - 1];
        const cond = top.parentActive && !top.matched && evalCond(m[1], defs);
        top.matched = top.matched || cond;
        top.active = cond;
      } else if (/^#else\b/.test(t)) {
        const top = stack[stack.length - 1];
        top.active = top.parentActive && !top.matched;
        top.matched = true;
      } else if (/^#endif\b/.test(t)) {
        stack.pop();
      } else if (isActive()) {
        if ((m = t.match(/^#include\s+"([^"]+)"/))) {
          if (!seen.has(m[1])) {
            seen.add(m[1]);
            const chunk = WS.glsl[m[1]];
            assert.ok(chunk !== undefined, `Unknown GLSL include "${m[1]}"`);
            processLines(chunk);
          }
          continue;
        }
        if ((m = t.match(/^#define\s+([A-Za-z_]\w*)(?:\s+(\S+))?/))) {
          defs[m[1]] = m[2] !== undefined && Number.isFinite(+m[2]) ? +m[2] : 1;
        }
        out.push(line);
      }
    }
  };
  processLines(body);
  return out.join('\n');
}

function countSamplers(glsl) {
  const matches = glsl.match(/uniform\s+(?:highp\s+|mediump\s+|lowp\s+)?u?i?sampler\w+\s+[^;]+;/g) || [];
  return matches.reduce((n, s) => n + s.split(',').length, 0);
}

test('Passes.terrestrialPlan produces minimal valid orbit and closeup plans for all 76 terrestrial types', () => {
  const types = WS.gen.visibleTypes().filter((t) => t.family === 'terrestrial');
  assert.equal(types.length, 76);
  for (const t of types) {
    const spec = WS.gen.createSpec(t.id, 7, {});
    const params = WS.render.terrestrial.resolveRender(spec);
    const high = Passes.terrestrialPlan(spec, params, { id: 'high' }, { hasGiant: false, hasBed: !!spec.surface?.geology });
    assert.equal(high.orbitDefines.CLOSEUP, undefined, `${t.id}: orbit plan never includes CLOSEUP`);
    if (high.needCloseup) {
      assert.equal(high.closeupDefines.CLOSEUP, 1);
      assert.ok([0, 1, 2, 3].includes(high.closeupDefines.CLOSE_KIND), `${t.id}: valid CLOSE_KIND`);
    } else {
      assert.equal(high.closeupDefines, null);
    }
    const low = Passes.terrestrialPlan(spec, params, { id: 'low' }, { hasGiant: false, hasBed: !!spec.surface?.geology });
    assert.equal(low.needCloseup, false, `${t.id}: low quality skips closeup`);
  }

  // Orbit key updates when live toggles change
  const spec = WS.gen.createSpec('terran', 7, {});
  const p1 = WS.render.terrestrial.resolveRender(spec);
  const plan1 = Passes.terrestrialPlan(spec, p1, { id: 'high' });
  const spec2 = WS.gen.createSpec('terran', 7, { rings: { enabled: true } });
  const p2 = WS.render.terrestrial.resolveRender(spec2);
  const plan2 = Passes.terrestrialPlan(spec2, p2, { id: 'high' });
  assert.notEqual(plan1.orbitKey, plan2.orbitKey);
  assert.equal(plan2.orbitDefines.HAS_RINGS, 1);
});

test('Passes.cosmosSkyPlan splits sky passes and gates HAS_LENS across all vistas', () => {
  for (const k of WS.gen.sky.KINDS) {
    const spec = WS.gen.createSpec('terran', 7, { sky: { kind: k.id } });
    const layout = WS.render.skyCosmos.layout(spec, { quality: { id: 'high' } });
    const plan = Passes.cosmosSkyPlan(layout);
    assert.equal(plan.mode, 'cosmos');
    assert.ok(plan.passes.length >= 3 && plan.passes.length <= 4);
    assert.equal(plan.passes[0].first, true);
    assert.equal(plan.passes[plan.passes.length - 1].last, true);
    const expectLens = (layout.uniforms.uLensKind ?? 0) > 0.5;
    assert.equal(plan.hasLens, expectLens, `vista ${k.id}: hasLens`);
    assert.equal(!!plan.pixelDefines.HAS_LENS, expectLens, `vista ${k.id}: pixel HAS_LENS`);
  }
});

test('Passes.Manager schedules needed passes, falls back while compiling, and degrades optional passes on error/timeout', () => {
  let idSeq = 0;
  const scheduled = [];
  const fakeGlu = {
    screenSchedule(fs, opts) {
      const p = { id: ++idSeq, fs, ...opts, status: 'compiling', compiledMs: null, _ready: false, _fail: false,
        ready() { return this._ready; },
        check() { if (this._fail) throw new Error('compile failed'); this.status = 'ready'; this.compiledMs = 12; return this; },
      };
      scheduled.push(p);
      return p;
    },
  };
  const mgr = new Passes.Manager(fakeGlu, [
    { id: 'orbit', stage: 'surface', priority: 0, heavy: true, program: () => ({ fs: 'orbit', name: 'orbit' }) },
    { id: 'close', stage: 'surface', priority: 2, heavy: true, optional: true, timeoutMs: 1000, fallback: 'orbit',
      needed: (s) => s.needClose, readyGate: (_, m) => m.isReady('orbit'), program: (s) => ({ fs: 'close', defines: { K: s.k }, name: 'close' }) },
    { id: 'unused', stage: 'extra', needed: () => false, program: () => ({ fs: 'unused' }) },
  ]);

  mgr.sync({ needClose: true, k: 0 });
  assert.equal(scheduled.length, 1, 'unused and gated passes are not scheduled');
  assert.equal(mgr.isReady('orbit'), false);

  scheduled[0]._ready = true;
  mgr.sync({ needClose: true, k: 0 });
  assert.equal(mgr.isReady('orbit'), true);
  assert.equal(scheduled.length, 2, 'close pass scheduled once orbit is ready');
  assert.equal(mgr.programOf('close').name, 'orbit', 'falls back to orbit while close compiles');

  scheduled[1]._ready = true;
  const res = mgr.sync({ needClose: true, k: 0 });
  assert.equal(res.changed, true);
  assert.equal(mgr.programOf('close').name, 'close', 'promotes close pass once ready');

  // Re-variant failure degrades optional pass back to orbit without throwing
  mgr.sync({ needClose: true, k: 1 });
  assert.equal(mgr.programOf('close').name, 'close', 'keeps previous ready program while new variant compiles');
  scheduled[2]._ready = true;
  scheduled[2]._fail = true;
  mgr.sync({ needClose: true, k: 1 });
  assert.equal(mgr.programOf('close').name, 'orbit', 'degraded optional pass falls back to orbit');
});

test('SURFACE_FS variants stay well within size and sampler budgets across all 76 terrestrial types', () => {
  const seenOrbit = new Map();
  const seenClose = new Map();
  for (const t of WS.gen.visibleTypes().filter((x) => x.family === 'terrestrial')) {
    const spec = WS.gen.createSpec(t.id, 7, {});
    const params = WS.render.terrestrial.resolveRender(spec);
    const plan = Passes.terrestrialPlan(spec, params, { id: 'high' }, { hasBed: !!spec.surface?.geology });
    if (!seenOrbit.has(plan.orbitKey)) seenOrbit.set(plan.orbitKey, { id: t.id, defs: plan.orbitDefines });
    if (plan.needCloseup && !seenClose.has(plan.closeupKey)) seenClose.set(plan.closeupKey, { id: t.id, defs: plan.closeupDefines });
  }
  for (const { id, defs } of seenOrbit.values()) {
    const src = preprocessGLSL(WS.render.terrestrial.SURFACE_FS, defs);
    const kb = src.length / 1024;
    const samp = countSamplers(src);
    assert.ok(kb <= 85, `orbit(${id}) size ${kb.toFixed(1)} KB <= 85 KB`);
    assert.ok(samp <= 16, `orbit(${id}) samplers ${samp} <= 16`);
    if (id === 'terran') {
      assert.ok(kb <= 65, `terran orbit size ${kb.toFixed(1)} KB <= 65 KB`);
      assert.ok(samp <= 13, `terran orbit samplers ${samp} <= 13`);
    }
  }
  for (const { id, defs } of seenClose.values()) {
    const src = preprocessGLSL(WS.render.terrestrial.SURFACE_FS, defs);
    const kb = src.length / 1024;
    const samp = countSamplers(src);
    assert.ok(kb <= 115, `closeup(${id}) size ${kb.toFixed(1)} KB <= 115 KB`);
    assert.ok(samp <= 16, `closeup(${id}) samplers ${samp} <= 16`);
    if (id === 'barren') assert.ok(kb <= 75, `barren closeup size ${kb.toFixed(1)} KB <= 75 KB`);
  }
});

test('Cosmos sky multi-pass bake shaders and pixel passes stay under budget, and Sky.configure has no sync check()', () => {
  for (const hasLens of [false, true]) {
    const passes = Passes.cosmosSkyPlan({ uniforms: { uLayers: 15, uLensKind: hasLens ? 1 : 0 } }).passes;
    const cap = hasLens ? 80 : 55;
    for (const pass of passes) {
      const src = preprocessGLSL(WS.render.skyCosmos.passSource(pass), pass.hasLens ? { SKY_BAKE: 1 } : {});
      const kb = src.length / 1024;
      assert.ok(kb <= cap, `${pass.name} size ${kb.toFixed(1)} KB <= ${cap} KB`);
    }
  }
  const pixelNoLens = preprocessGLSL(WS.render.SKY_FS, { COSMOS: 1 });
  assert.ok(pixelNoLens.length / 1024 <= 50, `sky-cosmos (no lens) ${(pixelNoLens.length / 1024).toFixed(1)} KB <= 50 KB`);

  const glSrc = readFileSync(path.join(ROOT, 'src/core/gl.js'), 'utf8');
  assert.match(glSrc, /uniform int uZero;/);
  const skySrc = readFileSync(path.join(ROOT, 'src/render/sky.js'), 'utf8');
  const cfgBody = skySrc.slice(skySrc.indexOf('configure(spec)'), skySrc.indexOf('update()'));
  assert.doesNotMatch(cfgBody, /p\.bake\.check\(\)|p\.pixel\.check\(\)/, 'Sky.configure does not synchronously check cosmos programs');
});
