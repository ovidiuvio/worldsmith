// The size of every program once its functions are inlined (WS.core.shaderCost), which is what slow shader compilers pay
// for (Direct3D's FXC, used by browsers on Windows, takes ~2 s for 20k tokens, ~15 s for 33k, minutes for 60k).
//   node --test test/shader-budget.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGenerator } from '../tools/spec-loader.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WS = loadGenerator(ROOT, /^src\/(core\/(gl|shader-cost)|gen\/terrain\/(shaders-(surface|elevation|clouds)|cloud-systems)|render\/(sky-(cosmos|galaxy|nebula|cloud|stars|lens)|sky|system|terrestrial\/(closeup|renderer)))\.js$/);
const { terrain: T } = WS.gen;
const SC = WS.core.shaderCost, R = WS.render, Passes = WS.core.Passes;
const BUDGET = SC.BUDGET.max;
const size = (fs, defines) => SC.estimate(SC.sourceOf(fs, { NOISE_LOOP: true, ...defines })).tokens;   // as a slow compiler gets it

// Programs that are still over the budget, with a ceiling each: they may shrink, never grow. Delete a line once split.
const OVER = {
  'terra-surface-geology': 30000,       // one function (geologyLand), one pass
  'surface-closeup': 48000,             // optional, compiled when the camera comes near, falls back to the orbit program
  'surface-orbit': 28000,
  'composite-giant': 30000,             // the same, for a moon with its giant in the sky
};
const limit = (name) => OVER[name] ?? BUDGET;
const terrestrial = () => WS.gen.visibleTypes().filter((t) => t.family === 'terrestrial');

test('the terrain bake chains: every pass of every terrestrial type is within its budget', () => {
  const tooBig = new Map();
  for (const t of terrestrial()) {
    const spec = WS.gen.createSpec(t.id, 7, {});
    const features = T.resolveFeatures(spec);
    const plans = [
      T.elevationChain(T.elevationModules(spec), T.composeFeatures(features, 'elevation')),
      T.surfaceChain(spec, T.composeFeatures(features, 'surface')),
      T.cloudChain(spec, T.composeFeatures(features, 'clouds')),
    ];
    for (const plan of plans) {
      for (const p of plan.passes) {
        const n = size(p.fs, p.defines);
        const name = p.name.startsWith('terra-surface-geology') ? 'terra-surface-geology' : p.name;
        if (n > limit(name)) tooBig.set(`${t.id}: ${p.name}`, n);
      }
    }
  }
  assert.deepEqual([...tooBig], []);
});

test('the render and sky programs stay within their ceilings', () => {
  const found = [];
  const check = (name, n) => { if (n > limit(name)) found.push(`${name} ${n} > ${limit(name)}`); };
  check('sky-classic-bake', size(R.CLASSIC_SKY_BAKE_FS));
  check('sky-classic-pixel', size(R.SKY_FS));
  check('sky-cosmos-pixel', size(R.SKY_FS, { COSMOS: 1 }));
  check('sky-cosmos-lens-pixel', size(R.SKY_FS, { COSMOS: 1, HAS_LENS: 1 }));
  check('sky-sun', size(R.SUN_FS));
  check('composite', size(R.terrestrial.COMPOSITE_FS));
  check('composite-giant', size(R.terrestrial.COMPOSITE_FS, { GIANT: 1 }));
  for (const t of terrestrial()) {
    const spec = WS.gen.createSpec(t.id, 7, {});
    const plan = Passes.terrestrialPlan(spec, R.terrestrial.resolveRender(spec), { id: 'high' }, { hasBed: !!spec.surface?.geology });
    check('surface-orbit', size(R.terrestrial.SURFACE_FS, plan.orbitDefines));
    if (plan.needCloseup) check('surface-closeup', size(R.terrestrial.SURFACE_FS, plan.closeupDefines));
  }
  assert.deepEqual([...new Set(found)], []);
});

test('the noise primitives keep their corners in a loop (written out they are copied at every call site)', () => {
  const src = SC.sourceOf('#include "noise"\nvoid main() {}', { NOISE_LOOP: true });
  const e = SC.estimate(src.replace('void main() {}', 'void main() { gnoise(vec3(0.0), 1u); }'));
  assert.ok(e.tokens < 900, `one gnoise call is ${e.tokens} tokens`);
});
