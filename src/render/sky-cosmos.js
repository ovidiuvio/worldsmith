// The cosmos sky: the glue of the modules that draw it.  See docs/SKY.md (the contract of every module is there).
//
//   BAKE (once per sky, tiled into an RGBA16F cube + an RGBA8 population cube; the classic sky bakes one cube):
//       d  = lens(direction of the texel)                          src/render/sky-lens.js     skyLensDir
//       a  = haze floor
//       skyGalaxyLayer   the 3D galaxy, seen from inside (the Milky Way) and from outside (other galaxies)       sky-galaxy.js
//       skyNebulaLayer   nebulae, dark clouds, remnants, planetary nebulae, composited far to near               sky-nebula.js
//       skyStarsBake     the unresolved glow and the density of star clusters                                     sky-stars.js
//       skyLensBake      what the lens itself shows (the disc of a black hole); a ray with mag <= 0 ended in the lens: its background is cleared first  sky-lens.js
//       cube0 = (a.L, a.dens)     cube1 = a.pop
//   PER PIXEL (every frame): cube sample + skyStarsPixel(rd) (+ the star disc and corona, in sky.js).
//
// Every module is a file that registers `WS.render.skyModules.<id> = { layout(ctx), frame?(ctx, frame) }` and a GLSL chunk.
(function () {
  'use strict';
  const WS = window.WS;
  const { v3 } = WS.core.math;
  const mods = (WS.render.skyModules = WS.render.skyModules || {});

  /** the order the modules are asked for their layout in: the stars come last, so they can show the bright stars the others place */
  const ORDER = ['galaxy', 'nebula', 'lens', 'stars'];
  /** bits of uLayers, in the order of WS.gen.sky.LAYERS */
  const BIT = { galaxy: 1, nebula: 2, stars: 4, lens: 8 };

  // ---------------------------------------------------------------------------------------------------------------
  // shared GLSL: the ray a texel looks along and what a layer adds to it
  WS.glsl.skycosmos = `
// A texel of the sky cube: d = unit direction (after the lens), fp = angle of one texel in radians (the footprint, for level of detail).
struct SkyRay { vec3 d; float fp; };
// What the layers have put together along the ray so far.
//   L    linear HDR radiance of the diffuse background (no resolved point stars)
//   dens relative density of the stars one can resolve there (1 = an ordinary direction, a few tens in the heart of the band)
//   pop  tint and age of those stars: rgb = multiplicative tint (dust reddens: the blue channel falls first), a = 0 old (red, orange) .. 1 young (blue, white)
struct SkyAcc { vec3 L; float dens; vec4 pop; };
SkyAcc skyAccInit() { SkyAcc a; a.L = vec3(0.0); a.dens = 1.0; a.pop = vec4(1.0, 1.0, 1.0, 0.5); return a; }
// Lay a medium over what is behind it: it adds the radiance E and the stars of density dens, and dims what is behind it by T (per channel).
void skyOver(inout SkyAcc a, vec3 E, vec3 T, float dens) {
  a.L = a.L * T + E;
  a.dens = a.dens * dot(T, vec3(0.3333333)) + dens;
  a.pop.rgb *= mix(vec3(1.0), T / max(max(T.r, max(T.g, T.b)), 1e-4), 0.85);
}
`;

  // ---------------------------------------------------------------------------------------------------------------
  /** the bake shader, assembled from the chunks of the modules */
  function bakeSource() {
    return `
#include "cube"
#include "noise"
#include "color"
uniform int uFace;
uniform float uFaceSize;
uniform uint uSeed;        // base seed of the noise of the whole sky
uniform int uLayers;       // bit 0 galaxy, 1 nebula, 2 stars, 3 lens: the layers that are drawn
uniform int uQuality;      // 0 low .. 4 max: steps and octaves
#include "skycosmos"
#include "skylens"
#include "skygalaxy"
#include "skynebula"
#include "skystarsbake"
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 o1;
void main() {
  vec3 d0 = cubeDir(uFace, gl_FragCoord.xy / uFaceSize);
  SkyRay r;
  r.fp = 2.0 / uFaceSize;
  float mag;
  r.d = skyLensDir(d0, mag);
  SkyAcc a = skyAccInit();
  a.L = vec3(0.0010, 0.0011, 0.0016);      // the faintest light of the void: not a flat zero
  if ((uLayers & 1) != 0) skyGalaxyLayer(r, a);
  if ((uLayers & 2) != 0) skyNebulaLayer(r, a);
  if ((uLayers & 4) != 0) skyStarsBake(r, a);
  if (mag <= 0.0) { a.L = vec3(0.0); a.dens = 0.0; }      // the ray ended in the lens (a horizon): nothing behind it is seen
  if ((uLayers & 8) != 0) skyLensBake(d0, r, a);
  o = vec4(max(a.L, 0.0), clamp(a.dens, 0.0, 64.0));
  o1 = clamp(a.pop, 0.0, 1.0);
}
`;
  }

  /** single-layer bake shader for tiled multi-pass cosmos sky baking */
  function passSource(pass) {
    const id = pass.id;
    const chunk = id === 'galaxy' ? '#include "skygalaxy"'
      : id === 'nebula' ? '#include "skynebula"'
      : id === 'stars' ? '#include "skystarsbake"'
      : id === 'cloud' ? '#include "skycloud"'
      : '';
    const call = id === 'galaxy' ? 'skyGalaxyLayer(r, a);'
      : id === 'nebula' ? 'skyNebulaLayer(r, a);'
      : id === 'stars' ? 'skyStarsBake(r, a);'
      : id === 'cloud' ? 'skyCloudLayer(r, a);'
      : id === 'lens' ? 'if (mag <= 0.0) { a.L = vec3(0.0); a.dens = 0.0; }\n  skyLensBake(d0, r, a);'
      : '';
    return `
#include "cube"
#include "noise"
#include "color"
uniform int uFace;
uniform float uFaceSize;
uniform uint uSeed;
uniform int uLayers;
uniform int uQuality;
uniform vec2 uTileOrigin;
#define SKY_PX (gl_FragCoord.xy + uTileOrigin)
#include "skycosmos"
${pass.first ? '' : 'uniform sampler2D uPrevL, uPrevP;\nuniform ivec2 uScratchOrigin;'}
${pass.hasLens ? '#include "skylens"' : ''}
${chunk}
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 o1;
void main() {
  vec2 facePx = gl_FragCoord.xy + uTileOrigin;
  vec3 d0 = cubeDir(uFace, facePx / uFaceSize);
  SkyRay r;
  r.fp = 2.0 / uFaceSize;
  float mag = 1.0;
  ${pass.hasLens ? 'r.d = skyLensDir(d0, mag);' : 'r.d = d0;'}
  ${pass.first
    ? 'SkyAcc a = skyAccInit();\n  a.L = vec3(0.0010, 0.0011, 0.0016);'
    : 'ivec2 sp = ivec2(gl_FragCoord.xy) - uScratchOrigin;\n  vec4 pL = texelFetch(uPrevL, sp, 0);\n  vec4 pP = texelFetch(uPrevP, sp, 0);\n  SkyAcc a;\n  a.L = pL.rgb; a.dens = pL.a; a.pop = pP;'}
  ${call}
  ${pass.last
    ? 'o = vec4(max(a.L, 0.0), clamp(a.dens, 0.0, 64.0));\n  o1 = clamp(a.pop, 0.0, 1.0);'
    : 'o = vec4(a.L, a.dens);\n  o1 = a.pop;'}
}
`;
  }

  // ---------------------------------------------------------------------------------------------------------------
  /**
   * The sky of a spec as uniforms.  Every module is asked for its part (ctx: {spec, rng, intent, view, quality, shared, description}), in
   * ORDER; the keys they return, with the description, say when a sky has to be baked again.
   */
  function layout(spec, engineCtx) {
    const sky = spec.sky || {};
    const seed = (Number(sky.seed) || 1) >>> 0;
    const rng = WS.core.rng.create(seed).fork('cosmos');
    const quality = (engineCtx && engineCtx.quality && engineCtx.quality.id) || 'high';
    // the world's default view composes the sky, as the classic layout does: modules place their heroes relative to it
    const yaw = spec.camera?.yaw ?? 0, pitch = spec.camera?.pitch ?? 0.18;
    const fwd = v3.scale(v3.fromAzEl(yaw, pitch), -1);
    const right = v3.normalize(v3.cross(fwd, [0, 1, 0]));
    const up = v3.cross(right, fwd);
    const onScreen = (x, y) => v3.normalize(v3.add(fwd, v3.add(v3.scale(right, x), v3.scale(up, y))));
    const view = { fwd, right, up, onScreen, fov: spec.camera?.fov ?? 35, yaw, pitch };
    const description = WS.gen.sky.describe(spec);
    const shared = { brightStars: [] };
    let mask = 0;
    for (const id of description.layers) mask |= BIT[id] || 0;
    const uniforms = { uSeed: rng.fork('noise').int(1, 0x3fffffff) >>> 0, uLayers: mask };
    const keys = {};
    let cost = 3, meter = null;
    for (const id of ORDER) {
      const m = mods[id];
      if (!m || !m.layout) continue;
      const out = m.layout({ spec, rng: rng.fork(id), intent: description.intent[id] || {}, view, quality, shared, description }) || {};
      Object.assign(uniforms, out.uniforms || {});
      keys[id] = out.key === undefined ? null : out.key;
      if (out.cost > cost) cost = out.cost;
      if (out.meter) meter = out.meter;
    }
    return {
      uniforms, cost, meter, description, starSeed: rng.fork('stars').int(1, 0x3fffffff) >>> 0,
      hero: shared.hero ? shared.hero.dir : null,   // the direction of the main nebula, if there is one (the films look at it)
      key: JSON.stringify([seed, description.kind, mask, quality, +yaw.toFixed(4), +pitch.toFixed(4), description.intent, keys]),
    };
  }

  /** the uniforms the per-pixel pass needs from the modules, every frame */
  function frameUniforms(sky, frame, info) {
    const out = {};
    const ctx = { sky, spec: frame.spec, layout: sky.layout, pixelAngle: info.pixelAngle, resScale: info.resScale, height: frame.height };
    for (const id of ORDER) {
      const m = mods[id];
      if (m && m.frame) Object.assign(out, m.frame(ctx, frame) || {});
    }
    return out;
  }

  WS.render.skyCosmos = { ORDER, BIT, bakeSource, passSource, layout, frameUniforms };
})();
