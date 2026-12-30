// Contract tests of the four sky modules (src/render/sky-{galaxy,nebula,stars,lens}.js) that need no GPU: what layout() hands to the shaders and how the files behave.
// The pictures themselves are judged with tools/sky-lab.mjs (docs/SKY.md).   node --test test/sky-modules.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGenerator } from '../tools/spec-loader.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WS = loadGenerator(root, /^src\/render\/sky-(cosmos|galaxy|nebula|cloud|stars|lens)\.js$/);
const { v3 } = WS.core.math;
const MODULES = { galaxy: { prefix: 'uGal', chunks: ['skygalaxy'] }, nebula: { prefix: 'uNeb', chunks: ['skynebula'] }, stars: { prefix: 'uStar', chunks: ['skystars', 'skystarsbake'] }, lens: { prefix: 'uLens', chunks: ['skylens'] } };
const GLUE = new Set(['uSeed', 'uLayers', 'uQuality', 'uFace', 'uFaceSize']);
/** a layout may stash JavaScript-side data for its frame() under a name ending in JS (uStarJS): the uniform setter ignores names the shader does not declare */
const STASH = /JS$/;
const plain = (v) => JSON.parse(JSON.stringify(v));

/** the context a module is given by src/render/sky-cosmos.js layout() (the world's default camera composes the sky) */
function context(id, seed, quality, intent = {}) {
  const spec = WS.gen.createSpec(['terran', 'barren', 'gas-giant'][seed % 3], seed);
  const rng = WS.core.rng.create(seed * 7919).fork('cosmos').fork(id);
  const yaw = 0, pitch = 0.18, fwd = v3.scale(v3.fromAzEl(yaw, pitch), -1), right = v3.normalize(v3.cross(fwd, [0, 1, 0])), up = v3.cross(right, fwd);
  const onScreen = (x, y) => v3.normalize(v3.add(fwd, v3.add(v3.scale(right, x), v3.scale(up, y))));
  return { spec, rng, intent, view: { fwd, right, up, onScreen, fov: 35, yaw, pitch }, quality, shared: { brightStars: [] }, description: WS.gen.sky.describe(spec) };
}
const finite = (v) => (typeof v === 'number' ? Number.isFinite(v) : typeof v === 'boolean' ? true : Array.isArray(v) ? v.every(finite) : false);
const source = (id) => readFileSync(path.join(root, `src/render/sky-${id}.js`), 'utf8');
const code = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

for (const [id, m] of Object.entries(MODULES)) {
  test(`${id}: the file registers its chunks and layout(), and never reads the clock or Math.random`, () => {
    for (const c of m.chunks) assert.ok(typeof WS.glsl[c] === 'string' && WS.glsl[c].length > 200, `chunk ${c}`);
    assert.equal(typeof WS.render.skyModules[id].layout, 'function');
    assert.doesNotMatch(code(source(id)), /Math\.random|Date\.now|new Date\(|performance\.now/);
  });

  test(`${id}: layout() gives finite uniforms with the module's prefix, a JSON key, and the same answer twice (5 qualities, 8 seeds)`, () => {
    const names = new Set();
    for (const quality of ['low', 'medium', 'high', 'ultra', 'max']) for (let seed = 1; seed <= 8; seed++) {
      const a = WS.render.skyModules[id].layout(context(id, seed, quality)), b = WS.render.skyModules[id].layout(context(id, seed, quality));
      assert.deepEqual(plain(a), plain(b), `${id} seed ${seed} ${quality}: deterministic`);
      JSON.stringify(a.key);
      assert.ok(a.cost === undefined || Number.isFinite(a.cost));
      for (const [k, v] of Object.entries(a.uniforms)) {
        if (STASH.test(k)) continue;
        names.add(k);
        assert.ok(k.startsWith(m.prefix) || GLUE.has(k), `${k} carries the prefix ${m.prefix}`);
        assert.ok(finite(v), `${id} ${k} = ${JSON.stringify(v)} is finite (seed ${seed}, ${quality})`);
      }
    }
    const chunk = m.chunks.map((c) => WS.glsl[c]).join('\n');
    for (const k of names) assert.match(chunk, new RegExp(`uniform[^;]*\\b${k}\\b`), `${k} is declared in the GLSL of ${id}`);
  });

  test(`${id}: different seeds give different skies, and hostile intents neither throw nor produce NaN`, () => {
    const keys = new Set();
    for (let seed = 1; seed <= 8; seed++) keys.add(JSON.stringify(WS.render.skyModules[id].layout(context(id, seed, 'ultra')).uniforms));
    assert.ok(keys.size >= 3 || id === 'lens', `${id}: at least three different layouts in eight seeds (${keys.size})`);
    for (const intent of [{ brightness: -5 }, { brightness: 1e9 }, { nonsense: 1 }, { at: 'x' }, { size: NaN }, { kind: 7 }]) {
      const out = WS.render.skyModules[id].layout(context(id, 3, 'ultra', intent));
      for (const [k, v] of Object.entries(out.uniforms)) if (!STASH.test(k)) assert.ok(finite(v), `${id} ${k} with intent ${JSON.stringify(intent)}`);
    }
  });
}

test('the GLSL chunks define their entry points and keep clear of reserved words', () => {
  const need = { skygalaxy: 'void skyGalaxyLayer(SkyRay r, inout SkyAcc a)', skynebula: 'void skyNebulaLayer(SkyRay r, inout SkyAcc a)', skystars: 'vec3 skyStarsPixel(vec3 rd)', skystarsbake: 'void skyStarsBake(SkyRay r, inout SkyAcc a)', skylens: 'vec3 skyLensDir(vec3 d, out float mag)' };
  for (const [c, sig] of Object.entries(need)) {
    assert.ok(WS.glsl[c].includes(sig), `${c}: ${sig}`);
    const glsl = WS.glsl[c].replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(glsl, /\b(float|int|uint|bool|vec[234]|ivec[234]|uvec[234]|mat[234])\s+(sample|filter|common|input|output|half|active|patch|partition|smooth|flat)\b/, `${c}: a reserved word used as a name`);
  }
  assert.ok(WS.glsl.skylens.includes('SKY_BAKE'), 'skylens keeps its bake-only code behind SKY_BAKE (it is compiled into the per-pixel program too)');
});
