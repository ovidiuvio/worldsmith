// The terrestrial renderer: what the player sees.  Registers family 'terrestrial'.
//
//   pass 1 "surface":   ray marched height relief (footprint-correct mips, analytic limb coverage), run time material
//                       detail, terrain / cloud / ring / eclipse shadows, liquids, lava, night lights
//                       -> radiance + coverage (rgba16f) and hit distance (r32f)
//   pass 2 "composite": volumetric cloud layers, ray marched atmosphere with planet shadow and aerial perspective
//                       -> in-scattered radiance and coloured transmittance (so stars redden behind the limb)
//   then: far moons / rings, transmittance multiply + radiance add, aurora, near rings / moons.
//
// Reusable chunks: terra-noise3 (3D noise textures from WS.render.terrestrial.noiseTextures(ctx)),
// terra-liquid (shadeLiquid), terra-cloudfield, and atmosphere.js / rings.js / moons.js.
(function () {
  'use strict';
  const WS = window.WS;
  WS.render.terrestrial = WS.render.terrestrial || {};
  const R = WS.render.terrestrial;
  const { v3, m3, DEG, clamp, lerp, smoothstep } = WS.core.math;
  /** spec.shading.iceStain as RGB: a link or a file may carry '#rrggbb' or junk, and a uniform takes only numbers */
  const stainColour = (spec, fallback) => {
    const v = spec.shading?.iceStain;
    if (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) return WS.core.color.hex(v);
    return Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every(Number.isFinite) ? v.slice(0, 3) : fallback;
  };

  // ========================================================================================================== noise
  // Tileable 3D noise textures: far cheaper than evaluating lattice noise per pixel and mip mapped, so every octave
  // anti-aliases itself.  A (128^3): gradient noise value + analytic gradient, 16 units per tile.
  // B (64^3): cellular noise (billows, cell borders, cell ids), 8 units per tile.
  WS.glsl['terra-noise3'] = `
uniform highp sampler3D uNoiseA, uNoiseB;
// p in lattice units, fp = footprint in lattice units.  x = value (about +-0.7), yzw = gradient per unit
vec4 noise3d(vec3 p, float fp) {
  vec4 s = textureLod(uNoiseA, p * 0.0625, max(log2(fp * 8.0), 0.0));
  return vec4(s.r * 2.0 - 1.0, (s.gba - 0.5) * 5.0);
}
float noise3(vec3 p, float fp) { return textureLod(uNoiseA, p * 0.0625, max(log2(fp * 8.0), 0.0)).r * 2.0 - 1.0; }
float noise3v(vec3 p) { return textureLod(uNoiseA, p * 0.0625, 0.0).r * 2.0 - 1.0; }
// x billow (1 at cell centres), y border distance F2-F1, z cell id, w billows at twice the frequency
vec4 cell3(vec3 p, float fp) { return textureLod(uNoiseB, p * 0.125, max(log2(fp * 8.0), 0.0)); }
const mat3 OCT_ROT = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
float fbm3(vec3 p, int oct, float fp) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < oct; i++) {
    float w = 1.0 - smoothstep(0.35, 0.9, fp);
    if (w <= 0.0) break;
    s += a * w * noise3(p, fp);
    p = OCT_ROT * p * 2.03 + vec3(7.1, 3.3, 1.7); fp *= 2.03; a *= 0.5;
  }
  return s;
}
`;

  const NOISE_GEN = `
#include "hash"
uniform float uSlice, uSize, uPeriod;
uniform int uKind;
out vec4 o;
vec3 lattice(ivec3 c) { int P = int(uPeriod); ivec3 w = ivec3((c.x % P + P) % P, (c.y % P + P) % P, (c.z % P + P) % P); return hash3(w, 0x2545u); }
vec4 gradientNoise(vec3 x) {
  vec3 p = floor(x), w = x - p; ivec3 i = ivec3(p);
  vec3 u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0), du = 30.0 * w * w * (w * (w - 2.0) + 1.0);
  vec4 s = vec4(0.0);
  for (int c = 0; c < 8; c++) {
    ivec3 o3 = ivec3(c & 1, (c >> 1) & 1, c >> 2); vec3 f = vec3(o3);
    vec3 k = mix(1.0 - u, u, f), dk = mix(-du, du, f);
    vec3 g = normalize(lattice(i + o3) * 2.0 - 1.0 + 1e-4) * 1.55;
    float d = dot(g, w - f), kk = k.x * k.y * k.z;
    s += vec4(kk * d, kk * g + d * vec3(dk.x * k.y * k.z, k.x * dk.y * k.z, k.x * k.y * dk.z));
  }
  return s;
}
vec4 cellular(vec3 x, int period) {
  vec3 p = floor(x), f = x - p; ivec3 ip = ivec3(p);
  float f1 = 9.0, f2 = 9.0, id = 0.0;
  for (int k = -1; k <= 1; k++) for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    ivec3 g = ip + ivec3(i, j, k);
    ivec3 w = ivec3((g.x % period + period) % period, (g.y % period + period) % period, (g.z % period + period) % period);
    vec3 h = hash3(w, 0x7a31u + uint(period));
    vec3 r = vec3(i, j, k) + 0.15 + 0.7 * h - f;
    float d = dot(r, r);
    if (d < f1) { f2 = f1; f1 = d; id = hash3(w, 0x1313u).x; } else if (d < f2) f2 = d;
  }
  return vec4(sqrt(f1), sqrt(f2), id, 0.0);
}
void main() {
  vec3 st = vec3(gl_FragCoord.xy, uSlice + 0.5) / uSize;
  if (uKind == 0) {
    vec4 n = gradientNoise(st * uPeriod);
    o = vec4(n.x * 0.5 + 0.5, n.yzw * 0.2 + 0.5);
  } else {
    vec4 a = cellular(st * uPeriod, int(uPeriod)), b = cellular(st * uPeriod * 2.0, int(uPeriod) * 2);
    o = vec4(clamp(1.0 - a.x * 1.15, 0.0, 1.0), clamp(a.y - a.x, 0.0, 1.0), a.z, clamp(1.0 - b.x * 1.15, 0.0, 1.0));
  }
}
`;

  /** shared (per GL context) 3D noise textures; returns null while the generator shader is still compiling */
  function noiseTextures(ctx) {
    const glu = ctx.glu, gl = glu.gl;
    if (glu.__terraNoise) return glu.__terraNoise;
    const prog = WS.core.Passes.screen(glu, NOISE_GEN, { name: 'terra-noise-gen' });
    if (!prog.ready()) return null;
    const fbo = gl.createFramebuffer();
    const make = (size, period, kind) => {
      const handle = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_3D, handle);
      gl.texStorage3D(gl.TEXTURE_3D, Math.log2(size) + 1, gl.RGBA8, size, size, size);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, axis, gl.REPEAT);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.viewport(0, 0, size, size);
      for (let z = 0; z < size; z++) {
        gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, handle, 0, z);
        prog.use().set({ uSlice: z, uSize: size, uPeriod: period, uKind: kind });
        glu.drawFullscreen();
      }
      gl.bindTexture(gl.TEXTURE_3D, handle);
      gl.generateMipmap(gl.TEXTURE_3D);
      return { handle, size };
    };
    glu.resetState();
    const a = make(128, 16, 0), b = make(64, 8, 1);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fbo);
    glu.__terraNoise = { uNoiseA: a, uNoiseB: b };
    return glu.__terraNoise;
  }
  R.noiseTextures = noiseTextures;

  // ==================================================================================================== cloud field
  WS.glsl['terra-cloudfield'] = `
#include "terra-noise3"
uniform samplerCube uClouds;
uniform vec4 uCloudGeom;       // x base radius, y thickness, z high layer radius, w coverage amount
uniform vec4 uCloudAnim;       // x drift (low), y drift (high), z eddy amplitude, w eddy phase
uniform vec4 uCloudOpt;        // x opacity (0: no clouds), y optical depth scale, z high optical depth, w detail
uniform float uCubeTexel;      // angular size of a cloud texel
uniform int uStormCount;
uniform vec4 uStorm[4];        // storm centre (cloud frame), angular radius
uniform vec4 uStormSpin[4];    // x spin angle phase A, y phase B, z weight of A, w cos(influence radius)

vec3 spinY(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(c * v.x - s * v.z, v.y, s * v.x + c * v.z); }
vec3 rotateAxis(vec3 v, vec3 k, float a) { float c = cos(a), s = sin(a); return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c); }
// bounded, slowly evolving eddies (no accumulating shear, so nothing ever smears)
vec3 cloudEddy(vec3 q) { vec4 e = noise3d(q * 6.5 + vec3(0.0, uCloudAnim.w, 0.0), 0.0); return cross(q, e.yzw) * uCloudAnim.z; }
float cloudLod(float fp) { return max(log2(fp / uCubeTexel), 0.0); }
// baked cloud texel at a cloud-frame direction: hurricanes spin by two-phase advection
vec4 cloudTexel(vec3 q, float lod) {
  vec4 s;
  int hit = -1;
  for (int i = 0; i < uStormCount; i++) if (dot(q, uStorm[i].xyz) > uStormSpin[i].w) { hit = i; break; }
  if (hit >= 0) {
    vec4 st = hit == 0 ? uStorm[0] : (hit == 1 ? uStorm[1] : (hit == 2 ? uStorm[2] : uStorm[3]));
    vec4 sp = hit == 0 ? uStormSpin[0] : (hit == 1 ? uStormSpin[1] : (hit == 2 ? uStormSpin[2] : uStormSpin[3]));
    float d = length(q - st.xyz) / st.w;
    float k = exp(-d * 1.1) * (1.0 - smoothstep(1.4, 2.3, d));
    vec4 a = textureLod(uClouds, rotateAxis(q, st.xyz, sp.x * k), lod);
    vec4 b = textureLod(uClouds, rotateAxis(q, st.xyz, sp.y * k), lod);
    s = mix(b, a, sp.z);
  } else s = textureLod(uClouds, q, lod);
  float amt = uCloudGeom.w;
  if (amt != 1.0) {
    s.r = amt < 1.0 ? saturate((s.r - (1.0 - amt)) / max(amt, 0.05)) : saturate(s.r * (1.0 + (amt - 1.0) * 1.5));
    s.g = saturate(s.g * amt);
  }
  return s;
}
vec3 cloudWarp(vec3 p, float fp) {
  return vec3(noise3(p * 140.0, fp * 140.0), noise3(p * 140.0 + vec3(31.4, 7.7, 11.1), fp * 140.0), noise3(p * 140.0 + vec3(5.3, 23.9, 41.2), fp * 140.0));
}
float cloudThickness(float cov, float top) { return uCloudGeom.y * (0.2 + 0.8 * top) * (0.35 + 0.65 * smoothstep(0.0, 0.7, cov)); }
// extinction density (0..1) of the low / mid layer at radius r; p = position in the cloud frame
// the cover thin cloud keeps however close the camera is; without it the close-up erosion wipes veils out, so they
// flicker and vanish while zooming. Solid cloud has no floor and breaks up as before
float cloudVeil(float baked) { return baked * 0.65 * (1.0 - smoothstep(0.3, 0.65, baked)); }
float cloudDensity(vec4 c, float r, vec3 p, float fp) {
  float cov = c.r;
  if (cov <= 0.004) return 0.0;
  float th = cloudThickness(cov, c.a);
  float h = (r - uCloudGeom.x) / th;
  if (h <= -0.12 || h >= 1.15) return 0.0;
  float w = uCloudOpt.w * (1.0 - smoothstep(0.1, 0.45, fp * 330.0));
  if (w > 0.0) {
    // billowing erosion and lumpy tops once the camera is close enough to resolve them
    vec3 warp = cloudWarp(p, fp);
    vec3 pw = p + warp * 0.0019;
    vec4 a = cell3(pw * 330.0, fp * 330.0);
    float wb = 1.0 - smoothstep(0.2, 0.6, fp * 1050.0);
    float e = (a.r - 0.42) * 0.55 + (a.w - 0.4) * 0.3 + warp.x * 0.42 + noise3(pw * 560.0 + 7.0, fp * 560.0) * 0.4;
    if (wb > 0.0) e += ((cell3(pw * 1050.0 + 3.1, fp * 1050.0).r - 0.42) * 0.3 + noise3(pw * 1700.0, fp * 1700.0) * 0.3) * wb;
    float amp = w * 0.72 * smoothstep(0.0, 0.2, cov) * (1.0 - 0.75 * smoothstep(0.55, 1.0, cov));
    cov = saturate(cov + e * amp);
    cov = mix(cov, smoothstep(0.08, 0.72, cov) * (0.82 + 0.18 * cov), w * 0.75 * (1.0 - smoothstep(0.55, 0.95, c.r)));
    cov = max(cov, cloudVeil(c.r));
    h -= ((a.r - 0.45) * 0.35 + warp.x * 0.3) * w * smoothstep(0.2, 0.55, c.r);
  }
  float profile = smoothstep(-0.12, 0.08, h) * (1.0 - smoothstep(0.45, 1.05, h));
  return pow(cov, 1.65) * profile;
}
`;

  // ========================================================================================================= liquids
  WS.glsl['terra-liquid'] = `
#include "terra-noise3"
#include "pbr"
#ifdef GIANT
#include "terra-giant"
#endif
uniform vec4 uLiqA;            // x ior, y base wind (m/s), z roughness scale, w wave amplitude
uniform vec3 uLiqAbsorb, uLiqDeep, uLiqSediment, uLiqPlankton, uLiqEmissive, uLiqFoamColor;
uniform vec2 uLiqB;            // x foam amount, y plankton amount
// surface wind: latitude belts, weather scale patches, streaks and calm slicks -> patchy sun glint as seen from orbit
float windSpeed(vec3 q, float fp, float t) {
  float lat = abs(q.y);
  float belts = 0.85 + 0.4 * smoothstep(0.55, 0.78, lat) - 0.3 * exp(-sqf((lat - 0.47) / 0.1)) - 0.3 * exp(-pow(lat / 0.07, 2.0));
  vec4 w = noise3d(q * 6.0 + vec3(t * 0.004, 0.0, 0.0), fp * 6.0);
  float n = w.x + 0.5 * noise3(q * 17.0 + w.yzw * 0.35 + 3.7, fp * 17.0);
  // only the belts and the weather patches: stretched noises under the eddy warp drew worms and fingerprint arcs in the glint.
  // 0.94 keeps the mean wind the slicks and lanes left
  return uLiqA.y * max(0.25, belts + 0.42 * n) * 0.94;
}
// wave slopes (tangent vector) from a few travelling noise octaves; resolved = their slope variance
vec3 waveSlope(vec3 q, vec3 n, float U, float fp, float t, out float resolved) {
  vec3 east = normalize(vec3(q.z, 0.0, -q.x) + 1e-5), north = cross(n, east);
  vec3 wind = normalize(east * (abs(q.y) < 0.5 ? -1.0 : 1.0) + north * 0.35);
  // gentle: from orbit the sea reads through roughness (windSpeed), not through individual wave shapes
  float amp = 0.027 * sqrt(max(U, 0.3) / 7.0) * uLiqA.w * saturate(0.9 + 1.1 * noise3(q * 120.0 + 2.0, fp * 120.0));
  vec3 slope = vec3(0.0); resolved = 0.0;
  float freq = 620.0;
  for (int k = 0; k < 4; k++) {
    float c = fp * freq;
    float w = 1.0 - smoothstep(0.22, 0.6, c);
    if (w > 0.0) {
      vec3 side = cross(n, wind);
      // crests elongated across the wind
      vec3 x = q * freq + wind * (dot(q, wind) * freq * 0.65 - t * (0.9 + 0.35 * float(k))) + vec3(float(k) * 7.7);
      vec4 s = noise3d(x, c * 1.4);
      vec3 g = s.yzw + wind * dot(s.yzw, wind) * 0.65;
      g -= n * dot(g, n);
      // the longest components are all but invisible from orbit
      float ak = amp * (k == 0 ? 0.55 : (k == 1 ? 0.8 : 1.0));
      slope -= g * ak * w;
      resolved += w * w * ak * ak * 0.9;
    }
    freq *= 2.55; amp *= 0.82;
  }
  // long swell trains
  float cs = fp * 330.0, ws = 1.0 - smoothstep(0.2, 0.55, cs);
  if (ws > 0.0) {
    vec3 dir = normalize(wind + north * 0.5);
    float ph = dot(q, dir) * 2100.0 + noise3(q * 90.0, fp * 90.0) * 9.0 - t * 2.4;
    float group = saturate(0.45 + noise3(q * 160.0 + 5.0, fp * 160.0) * 1.4);
    float a = 0.014 * uLiqA.w * group * ws;
    slope -= (dir - n * dot(dir, n)) * cos(ph) * a;
    resolved += a * a * 0.5;
  }
  return slope;
}
// radiance of a liquid surface.  q: object-space direction, n: sea level normal, Esun: sun colour times transmittance
// and shadows, Esky: sky irradiance (same units), depth in terrain units, sediment 0..1, inland 1 for rivers / lakes
vec3 shadeLiquid(vec3 q, vec3 n, vec3 V, vec3 L, vec3 floorAlbedo, float depth, float sediment, float inland, float coastal, float fp, float t, vec3 Esun, vec3 Esky, float surfNoise) {
  float U = windSpeed(q, fp, t) * (1.0 - 0.5 * inland);
  float resolved; vec3 slope = waveSlope(q, n, U, fp, t, resolved);
  vec3 N = normalize(n + slope);
  float mss = (0.003 + 0.00512 * U) * uLiqA.z * uLiqA.z;
  float alpha = sqrt(clamp(mss - resolved, mss * 0.25, 0.4));
  alpha = clamp(alpha + inland * 0.02, 0.03, 0.6);
  float f0 = sqf((uLiqA.x - 1.0) / (uLiqA.x + 1.0));
  float NoV = max(dot(N, V), 0.03), NoL = dot(N, L), muS = dot(n, L);
  // sun glint (the horizon of the smooth sphere also limits it)
  vec3 glint = vec3(0.0);
  if (NoL > 0.0 && muS > -0.02) {
    vec3 H = normalize(V + L);
    float NoH = saturate(dot(N, H)), VoH = saturate(dot(V, H));
    float F = f0 + (1.0 - f0) * pow5(1.0 - VoH);
    glint = Esun * (D_GGX(NoH, alpha) * V_SmithGGX(NoV, NoL, alpha) * F * PI * NoL) * smoothstep(-0.02, 0.04, muS);
    // narrow, sheltered inland water: banks, trees and ripples break the glint up, so rivers and lakes read as dark
    // water with a faint sheen rather than grey roads
    glint *= mix(1.0, 0.14, inland);
  }
  float NoVs = max(dot(n, V), 0.0);
  float Fv = f0 + (max(1.0 - alpha * 1.6, f0) - f0) * pow5(1.0 - max(mix(NoV, NoVs, 0.5), 0.0));
  vec3 skyRefl = Fv * Esky * 1.15 * (1.0 - 0.45 * inland);
  // water body: light reaching the floor and coming back, over the optically deep colour
  float cs = sqrt(1.0 - (1.0 - max(muS, 0.0) * max(muS, 0.0)) / (uLiqA.x * uLiqA.x));
  float cv = sqrt(1.0 - (1.0 - NoVs * NoVs) / (uLiqA.x * uLiqA.x));
  vec3 trans = exp(-uLiqAbsorb * depth * (1.0 / max(cs, 0.3) + 1.0 / max(cv, 0.3)) * 0.5);
  vec3 deep = mix(uLiqDeep, uLiqSediment, saturate(sediment));
  if (uLiqB.y > 0.0 && inland < 0.5) {
    // plankton blooms swirl through the cooler and coastal water
    vec3 w = q * 21.0 + noise3d(q * 8.0, fp * 8.0).yzw * 0.9;
    float bloom = smoothstep(0.05, 0.5, noise3(w, fp * 21.0) + 0.6 * noise3(w * 2.7 + noise3(q * 40.0, fp * 40.0), fp * 57.0) + 0.45 * noise3(q * 3.0 + 4.0, fp * 3.0) - 0.15);
    float zone = smoothstep(0.35, 0.65, abs(q.y)) * 0.8 + 0.2 + (1.0 - smoothstep(0.001, 0.01, depth)) * 0.6;
    deep = mix(deep, deep + uLiqPlankton, bloom * zone * uLiqB.y);
  }
  vec3 floorLit = floorAlbedo * mix(vec3(1.0), vec3(0.85), saturate(depth * 400.0)) * mix(vec3(1.0), vec3(0.72, 0.66, 0.5), inland);
  vec3 body = mix(deep, floorLit, trans);
  float Fs = f0 + (1.0 - f0) * pow5(1.0 - max(muS, 0.0));
  vec3 under = body * (Esun * max(muS, 0.0) * (1.0 - Fs) + Esky) * (1.0 - Fv);
  vec3 col = under + skyRefl + glint + uLiqEmissive;
  vec3 foamLight = Esun * max(muS, 0.0) + Esky;
#ifdef GIANT
  {
    // a giant in the sky is a second light: its disc mirrored in the waves (blurred by their roughness), its light under the
    // surface, and its skylight
    vec3 Lg = uGiantA.xyz;
    float sg = uGiantA.w, muG = dot(n, Lg);
    vec3 TG = giantAirT(1.0, muG);
    vec3 skyG = atmoSkyIrradiance(1.0, muG) * uGiantColor;
    vec3 Rr = reflect(-V, N);
    float ang = acos(clamp(dot(Rr, Lg), -1.0, 1.0)), theta = asin(min(sg, 1.0));
    float blur = alpha * 1.1 + 0.004;
    float disc = 1.0 - smoothstep(theta - blur, theta + blur, ang);
    float Fm = f0 + (1.0 - f0) * pow5(1.0 - saturate(dot(N, V)));
    vec3 mirror = Fm * (uGiantColor / max(sg * sg, 1e-3)) * disc * TG;
    float Fsg = f0 + (1.0 - f0) * pow5(1.0 - max(muG, 0.0));
    vec3 Eg = uGiantColor * TG;
    col += mirror + body * (Eg * max(muG, 0.0) * (1.0 - Fsg) + skyG) * (1.0 - Fv) + Fv * skyG * 1.15 * (1.0 - 0.45 * inland);
    foamLight += Eg * max(muG, 0.0) + skyG;
  }
#endif
  // surf along the coasts and whitecaps under strong wind
  if (uLiqB.x > 0.0) {
    float shore = (1.0 - smoothstep(0.00005, 0.00075, depth)) * (1.0 - inland) * coastal;
    float surf = 0.0;
    if (shore > 0.001) {
      float breaker = noise3(q * 900.0 + vec3(t * 0.4), fp * 900.0) + 0.5 * noise3(q * 2600.0 - vec3(t * 0.7), fp * 2600.0);
      float lines = 0.5 + 0.5 * sin(depth * 30000.0 - t * 1.7 + surfNoise * 6.0);
      float lw = 1.0 - smoothstep(0.1, 0.35, fp * 5000.0);
      surf = shore * saturate(breaker * 1.6 + (lines - 0.5) * lw - 0.05) * (0.25 + 0.75 * (1.0 - smoothstep(0.0001, 0.0005, depth))) * 0.7;
    }
    // whitecap cover after Monahan and O'Muircheartaigh (1980), W = 3.84e-6 U^3.41: about 1-3 % at 10-14 m/s, an even
    // brightening at orbital scales, weighted 0.3 because caps reflect about 22 % over their life (Koepke 1984), not the
    // fresh foam colour.  Single caps are far below a pixel, so flecks only come in under about 200 m per pixel
    float cap = min(3.84e-6 * pow(max(U, 0.0), 3.41), 0.06) * 0.3;
    float fleck = 1.0 - smoothstep(0.00002, 0.00004, fp);
    if (fleck > 0.0) cap *= mix(1.0, saturate(noise3(q * 5000.0 + vec3(t), fp * 5000.0) * 3.0) * 2.5, fleck);
    float foam = saturate((surf * 0.75 + cap) * uLiqB.x);
    col = mix(col, uLiqFoamColor * foamLight, foam);
  }
  return col;
}
`;

  // ===================================================================================================== photometry
  // Surface reflectance, returned as a "Lambert equivalent" cosine: radiance = albedo * Esun * photo(...).  The model
  // is normalised to the Lambert value at the standard laboratory geometry (incidence 30, emission 0, phase 30), so
  // the baked albedo palette keeps its meaning and only the angular behaviour changes.
  WS.glsl['terra-photometry'] = `
// Chandrasekhar H function, Hapke (2002) approximation
float hapkeH(float x, float w) {
  float g = sqrt(1.0 - w), r0 = (1.0 - g) / (1.0 + g);
  return 1.0 / (1.0 - w * x * (r0 + (1.0 - 2.0 * r0 * x) * 0.5 * log((1.0 + x) / max(x, 1e-4))));
}
// radiance factor I/F of a particulate surface: Hapke (1984, 2002) with double Henyey-Greenstein grains, shadow
// hiding opposition surge and macroscopic roughness (mean slope angle tb) of everything below the pixel
float hapkeRF(float ci, float ce, float cg, float w, float tb) {
  float si = sqrt(max(1.0 - ci * ci, 0.0)), se = sqrt(max(1.0 - ce * ce, 0.0));
  float cp = clamp((cg - ci * ce) / max(si * se, 1e-4), -1.0, 1.0);
  float psi = acos(cp), s2 = 0.5 * (1.0 - cp);
  float t = tan(tb), chi = 1.0 / sqrt(1.0 + PI * t * t);
  float ki = ci / max(si, 1e-4) / t, ke = ce / max(se, 1e-4) / t;      // cot(angle) * cot(roughness)
  float E1i = exp(-2.0 / PI * ki), E1e = exp(-2.0 / PI * ke);
  float E2i = exp(-ki * ki / PI), E2e = exp(-ke * ke / PI);
  float etai = chi * (ci + si * t * E2i / (2.0 - E1i)), etae = chi * (ce + se * t * E2e / (2.0 - E1e));
  bool lo = ci >= ce;                                                  // incidence angle <= emission angle
  float den = lo ? 2.0 - E1e - psi / PI * E1i : 2.0 - E1i - psi / PI * E1e;
  float mi = chi * (ci + si * t * (lo ? cp * E2e + s2 * E2i : E2i - s2 * E2e) / den);
  float me = chi * (ce + se * t * (lo ? E2e - s2 * E2i : cp * E2i + s2 * E2e) / den);
  float f = exp(-2.0 * tan(min(psi * 0.5, 1.55)));
  float S = (me / etae) * (ci / etai) * chi / (1.0 - f + f * chi * (lo ? ci / etai : ce / etae));
  // lunar-like grains: mostly backscattering
  const float b = 0.24, c = 0.55, B0 = 0.9, hB = 0.065;
  float back = (1.0 - b * b) / pow(1.0 - 2.0 * b * cg + b * b, 1.5), fwd = (1.0 - b * b) / pow(1.0 + 2.0 * b * cg + b * b, 1.5);
  float p = 0.5 * (1.0 + c) * back + 0.5 * (1.0 - c) * fwd;
  float B = B0 / (1.0 + sqrt(max(1.0 - cg, 0.0) / max(1.0 + cg, 1e-4)) / hB);    // tan(g / 2)
  return w * 0.25 * mi / max(mi + me, 1e-4) * (p * (1.0 + B) + hapkeH(mi, w) * hapkeH(me, w) - 1.0) * S;
}
float hapkePhoto(vec3 N, vec3 L, vec3 V, float w, float tb) {
  float ci = dot(N, L);
  if (ci <= 0.0) return 0.0;
  float ce = clamp(dot(N, V), 0.04, 1.0), cg = clamp(dot(L, V), -0.999, 1.0);
  const float C30 = 0.8660254;
  // the last factor fades the model out smoothly at grazing incidence
  return C30 * hapkeRF(min(ci, 0.9999), ce, cg, w, tb) / hapkeRF(C30, 1.0, C30, w, tb) * smoothstep(0.0, 0.02, ci);
}
`;

  // ========================================================================================================= surface
  const SURFACE_FS = `
#include "frame"
#include "common"
#include "hash"
#include "intersect"
#include "dither"
#include "pbr"
#include "terra-atmo-scatter"
#include "terra-noise3"
#ifdef HAS_RINGS
#include "terra-ring"
#else
float ringShadow(vec3 P, vec3 L, float softness) { return 1.0; }
#endif
#include "terra-eclipse"
#ifdef HAS_CLOUDS
#include "terra-cloudfield"
#endif
#ifdef HAS_LIQUID
#include "terra-liquid"
#endif
#if defined(CRATERS) || (defined(CLOSEUP) && (CLOSE_KIND == 1 || CLOSE_KIND == 2))
#include "terra-craters"
#endif
#ifdef AIRLESS
#include "terra-photometry"
#endif

uniform samplerCube uHeight, uNormalMap, uAlbedo, uMaterial;
#ifdef AIRLESS
uniform samplerCube uAO;
#endif
#if defined(HAS_EMISSIVE) || (defined(CLOSEUP) && CLOSE_KIND == 3)
uniform samplerCube uEmissive;
#endif
#ifdef HAS_LIGHTS
uniform samplerCube uLights;
#endif
uniform float uAirless;          // 1 on airless worlds: cast relief shadows, baked sky visibility and Hapke reflectance
uniform vec4 uTerrain;         // x height scale (radius per unit), y relief multiplier, z liquid ocean, w texel angle
uniform vec2 uBounds;          // inner and outer radius of the relief shell
uniform vec3 uSunObj;
uniform int uMarchSteps, uShadowSteps;
uniform float uTexSize, uEmissiveSize, uLightsSize, uDetail, uShadowAmount, uPhotometry, uCloudShadow, uHasLights, uHasEmissive;
uniform float uCraterDetail, uIceDetail, uDrainage;
uniform vec3 uIceStain;          // factor on the ice along the fine lineae (rust by default)
#ifdef GEOLOGY
uniform samplerCube uBed;       // geology: bedrock colour, alpha = regional dip of the beds
uniform samplerCube uDrainMap;  // simulated channel network (r: coverage)
#endif
uniform vec4 uStrata;           // x formations per height unit, y bedding strength, z height gradient per unit slope, w geology on
uniform float uWashes;
uniform float uEmissiveDay;     // visibility of volcanic glows on the sunlit side
uniform uint uDetailSeed;
uniform vec4 uNightGain;       // city lights, emissive glow, ambient, pulse
uniform vec3 uAmbient;
#ifdef CLOSEUP
#include "terra-closeup"
#endif
layout(location = 0) out vec4 oSurf;
layout(location = 1) out vec4 oGeo;

float terrainH(vec3 q, float lod) { float h = textureLod(uHeight, q, lod).r; return uTerrain.z > 0.5 ? max(h, 0.0) : h; }
float shellAlt(vec3 p, float lod) { float r = length(p); return r - 1.0 - uTerrain.x * terrainH(p / r, lod); }
float lodForSize(float fp, float size) { return max(log2(fp / (2.0 / size)), 0.0); }
float lodFor(float fp) { return lodForSize(fp, uTexSize); }

// cubic B-spline lookup (four bilinear taps) for magnified textures
vec3 faceVec(int f, vec2 c) {
  if (f == 0) return vec3(1.0, -c.y, -c.x);
  if (f == 1) return vec3(-1.0, -c.y, c.x);
  if (f == 2) return vec3(c.x, 1.0, c.y);
  if (f == 3) return vec3(c.x, -1.0, -c.y);
  if (f == 4) return vec3(c.x, -c.y, 1.0);
  return vec3(-c.x, -c.y, -1.0);
}
void bicubicSetup(vec3 d, float N, out vec3 d00, out vec3 d10, out vec3 d01, out vec3 d11, out vec2 g) {
  vec3 a = abs(d); int f; vec2 uv;
  if (a.x >= a.y && a.x >= a.z) { f = d.x > 0.0 ? 0 : 1; uv = vec2(d.x > 0.0 ? -d.z : d.z, -d.y) / a.x; }
  else if (a.y >= a.z) { f = d.y > 0.0 ? 2 : 3; uv = vec2(d.x, d.y > 0.0 ? d.z : -d.z) / a.y; }
  else { f = d.z > 0.0 ? 4 : 5; uv = vec2(d.z > 0.0 ? d.x : -d.x, -d.y) / a.z; }
  vec2 tc = (uv * 0.5 + 0.5) * N - 0.5, i = floor(tc), t = tc - i, t2 = t * t, t3 = t2 * t;
  vec2 w0 = (1.0 - 3.0 * t + 3.0 * t2 - t3) / 6.0, w1 = (4.0 - 6.0 * t2 + 3.0 * t3) / 6.0, w3 = t3 / 6.0, w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 p0 = (i - 0.5 + w1 / g0) / N * 2.0 - 1.0, p1 = (i + 1.5 + w3 / g1) / N * 2.0 - 1.0;
  d00 = faceVec(f, vec2(p0.x, p0.y)); d10 = faceVec(f, vec2(p1.x, p0.y)); d01 = faceVec(f, vec2(p0.x, p1.y)); d11 = faceVec(f, vec2(p1.x, p1.y));
  g = g0;
}
#define BICUBIC(tex) (g.y * (g.x * textureLod(tex, d00, 0.0) + (1.0 - g.x) * textureLod(tex, d10, 0.0)) + (1.0 - g.y) * (g.x * textureLod(tex, d01, 0.0) + (1.0 - g.x) * textureLod(tex, d11, 0.0)))

#ifndef AIRLESS
// soft penumbra of the relief toward the sun (Quilez style); the legacy path for worlds with an atmosphere
float terrainShadowSoft(vec3 P, vec3 n, vec3 L, float fp) {
  float texel = uTerrain.w;
  vec3 O = P + n * (uTerrain.x * 0.02 + fp * 0.6);
  float res = 1.0, t = max(fp * 1.5, texel * 0.4);
  for (int i = 0; i < uShadowSteps; i++) {
    vec3 p = O + L * t; float r = length(p);
    if (r > uBounds.y) break;
    float a = r - 1.0 - uTerrain.x * terrainH(p / r, lodFor(max(t * 0.12, fp)));
    res = min(res, a / (t * 0.045));
    if (res < -1.0) break;
    t += max(max(a * 0.45, t * 0.17), texel * 0.35);
  }
  res = max(res, -1.0);
  return 0.25 * (1.0 + res) * (1.0 + res) * (2.0 - res);
}
#else
// Relief self shadowing: a march through the height field toward a point of the solar disc.  Step sizes grow
// geometrically out to where the ray leaves the relief shell (long shadows at the terminator are never cut off), each
// sample is filtered to the step spacing, and every accumulated frame aims at another point of the disc and shifts the
// steps, so the progressive average converges on a clean penumbra.
float terrainShadow(vec3 P, vec3 n, vec3 L, float fp) {
  float texel = uTerrain.w, k = float(uAccum);
  vec3 Ls = L;
  if (uAccum > 0) {
    vec3 t1 = normalize(cross(L, vec3(0.31, 0.83, 0.47))), t2 = cross(L, t1);
    float a = k * 2.39996, rr = sqrt(fract(k * 0.618034)) * uSunAngularRadius;
    Ls = normalize(L + (t1 * cos(a) + t2 * sin(a)) * rr);
  }
  vec3 O = P + n * (uTerrain.x * 0.006 + fp * 0.35);
  float b = dot(O, Ls), disc = b * b - dot(O, O) + uBounds.y * uBounds.y;
  if (disc <= 0.0) return 1.0;
  float t0 = max(fp * 1.1, texel * 0.45), t1 = max(-b + sqrt(disc), t0 * 1.5);
  int steps = min(uShadowSteps, 64);      // accumulation jitter cleans up the penumbra; huge per-frame marches do not
  float g = pow(t1 / t0, 1.0 / float(steps));
  float t = t0 * pow(g, uAccum > 0 ? fract(k * 0.754878) : 0.5);
  float res = 1.0;
  for (int i = 0; i < steps; i++) {
    vec3 p = O + Ls * t; float r = length(p);
    if (r > uBounds.y) break;
    float a = r - 1.0 - uTerrain.x * terrainH(p / r, lodFor(max(t * (g - 1.0) * 0.7, fp)));
    // never sharper than the height field itself: facets of magnified texels must not print into the shadow edges
    float soft = t * max(uSunAngularRadius, 0.004) + fp * 0.12 + texel * uTerrain.x * 2.2;
    res = min(res, a / soft);
    if (res <= -1.0) break;
    t *= g;
  }
  // a soft floor keeps a bowl's sunlit rim and the ground beyond it from letting the floor read as a black hole, but
  // only while the local surface actually faces the sun: beyond the terminator the floor must go to zero
  float shadowFloor = 0.1 * smoothstep(0.0, 0.04, dot(normalize(P), L));
  return mix(shadowFloor, 1.0, smoothstep(-1.0, 1.0, res));
}
#endif
#ifdef HAS_CLOUDS
// sunlight left after the cloud layers above P
float cloudShadow(vec3 P, vec3 L, float fp) {
  if (uCloudShadow <= 0.0) return 1.0;
  float r2 = dot(P, P), b = dot(P, L);
  float Rm = uCloudGeom.x + uCloudGeom.y * 0.3;
  float c = r2 - Rm * Rm;
  if (c >= 0.0) return 1.0;
  float t = min(-b + sqrt(b * b - c), 0.16);
  vec3 n = normalize(P + L * t);
  float muS = max(dot(n, L), 0.0);
  float spread = max(fp, t * 0.012);
  vec3 q = spinY(n, uCloudAnim.x); q = normalize(q + cloudEddy(q));
  vec4 cl = cloudTexel(q, cloudLod(spread));
  float cov = cl.r;
  // the same close-range breakup and fade as the clouds themselves (a hard cut drew a circle of different shadows)
  float breakup = uCloudOpt.w * (1.0 - smoothstep(0.1, 0.45, fp * 330.0));
  if (breakup > 0.0) cov = saturate(cov + (cell3(q * Rm * 330.0, spread * 330.0).r - 0.42) * 0.5 * breakup * smoothstep(0.0, 0.2, cov) * (1.0 - cov));
  float tau = uCloudOpt.y * pow(cov, 1.65);
  float T = exp(-tau * 0.11 / (0.35 + muS));
  float Rh = uCloudGeom.z, ch = r2 - Rh * Rh;
  if (ch < 0.0) {
    float th = min(-b + sqrt(b * b - ch), 0.25);
    vec3 nh = normalize(P + L * th);
    float g = cloudTexel(spinY(nh, uCloudAnim.y), cloudLod(max(fp, th * 0.02))).g;
    T *= 1.0 - 0.28 * g * g;
  }
  return mix(1.0, 0.18 + 0.82 * T, uCloudShadow * uCloudOpt.x);
}
#else
float cloudShadow(vec3 P, vec3 L, float fp) { return 1.0; }
#endif

// ---------------------------------------------------------------------------------------------- close-up detail
struct Detail { vec3 slope; float h; float valley; float gully; };
// oriented stripe noise: gullies running down the fall line
vec4 gullyNoise(vec3 p, vec3 across) {
  vec3 i = floor(p - 0.5), grad = vec3(0.0); float val = 0.0, W = 1e-3;
  for (int c = uZero; c < 8; c++) {
    vec3 cell = i + vec3(c & 1, (c >> 1) & 1, c >> 2);
    vec3 jit = hash3(ivec3(cell), 0x5eedu);
    vec3 r = p - cell - 0.5 - (jit - 0.5) * 0.7;
    float w = max(1.0 - dot(r, r) * 0.8, 0.0); w = w * w * w;
    float ph = dot(r, across) * 7.2 + jit.z * 6.283;
    val += w * cos(ph); grad -= w * sin(ph) * across * 7.2; W += w;
  }
  return vec4(val, grad) / W;
}
Detail surfaceDetail(vec3 n, vec3 slope, vec3 regional, float fp, float mountain, float sand, float ice, float veg) {
  Detail d = Detail(vec3(0.0), 0.0, 0.0, 0.0);
  float F = 0.34 / uTerrain.w;
  if (fp * F > 0.62 || uDetail <= 0.0) return d;
  vec3 acc = vec3(0.0), sum = vec3(0.0); float amp = 0.62, freq = F;
  mat3 Rm = mat3(1.0);
  // crests only where the baked relief is truly steep: on gentle ground a creased noise draws thin loops
  float crest = smoothstep(0.22, 0.85, mountain);
  for (int k = uZero; k < 6; k++) {
    float c = fp * freq;
    float w = 1.0 - smoothstep(0.24, 0.62, c);
    if (w <= 0.0) break;
    vec4 s = noise3d(Rm * n * freq + float(k) * vec3(17.31, 5.77, 11.13), c);
    vec3 g = s.yzw * Rm;
    // ridged crests on mountains (rounded over about a pixel so they never alias), hills elsewhere
    float e = 0.06 + c * 0.7, ax = sqrt(s.x * s.x + e * e);
    float v = mix(s.x, 0.42 - ax * 1.5 + e * 0.6, crest);
    g = mix(g, -(s.x / ax) * 1.5 * g, crest);
    sum += g * w;
    float damp = 1.0 / (1.0 + dot(sum, sum) * 0.2 * mountain);
    d.h += w * amp * v * damp;
    acc += w * g * damp * (0.95 - 0.07 * float(k));
    Rm = OCT_ROT * Rm; freq *= 2.13; amp *= 0.58;
  }
  float strength = mix(0.062, 0.095, mountain) + 0.02 * veg - 0.045 * sand - 0.035 * ice;
  d.slope = -(acc - n * dot(acc, n)) * strength;
  // drainage across the plains: branching channels that run down the regional slope
  if (uDrainage > 0.0 && mountain < 0.8 && sand < 0.6 && ice < 0.6 && fp * F * 0.34 < 0.5) {
    float f = F * 0.34, amp = 1.0;
    vec3 bend = noise3d(n * F * 0.16 + 3.0, fp * F * 0.16).yzw;
    // where the land is flat a steady regional tilt keeps the channels from curling into rings
    vec3 tilt = normalize(vec3(0.62, 0.35, -0.7));
    vec3 fall = regional - n * dot(regional, n) + (tilt - n * dot(tilt, n)) * 0.02 + (bend - n * dot(bend, n)) * 0.003;
    vec3 across = normalize(cross(n, fall) + 1e-6);
    float patches = smoothstep(-0.12, 0.25, noise3(n * F * 0.11 + 41.0, fp * F * 0.11));
    for (int k = uZero; k < 3; k++) {
      float c = fp * f;
      float w = 1.0 - smoothstep(0.2, 0.5, c);
      if (w <= 0.0) break;
      vec4 gl = gullyNoise(n * f + bend * (0.55 - 0.12 * float(k)) + float(k) * 5.9, across);
      float trough = smoothstep(0.35, 0.95, -gl.x);
      float depth = w * amp * patches * (1.0 - mountain) * (1.0 - sand) * (1.0 - ice) * uDrainage;
      d.valley += trough * depth;
      vec3 gg = gl.yzw - n * dot(gl.yzw, n);
      d.slope -= gg * 0.011 * depth;
      d.h -= trough * 0.09 * depth;
      // tributaries meet the parent channel at an angle
      across = normalize(across + cross(n, gg) * 0.045);
      f *= 2.45; amp *= 0.62;
    }
    d.valley = min(d.valley, 1.0);
  }
  // spurs and gullies follow the combined local and regional fall line of any real slope
  vec3 fallG = slope + (regional - n * dot(regional, n)) * 0.9;
  // (water carved, so never on airless or ice-shell worlds)
  float gm = uDrainage > 0.0 ? smoothstep(0.04, 0.32, length(fallG)) * (1.0 - sand) * (1.0 - ice) : 0.0;
  if (gm > 0.02) {
    vec3 across = normalize(cross(n, fallG) + 1e-6);
    float f1 = F * 0.62;
    vec3 bend = noise3d(n * F * 0.3 + 71.0, fp * F * 0.3).yzw * 0.5;
    for (int k = uZero; k < 3; k++) {
      float c = fp * f1;
      float w = 1.0 - smoothstep(0.2, 0.55, c);
      if (w <= 0.0) break;
      // each finer set of gullies branches off the slopes the coarser one has just carved
      vec4 gl = gullyNoise(n * f1 + bend + float(k) * 3.7, across);
      vec3 gg = gl.yzw - n * dot(gl.yzw, n);
      float k2 = w * gm * (k == 0 ? 1.0 : (k == 1 ? 0.65 : 0.42));
      d.slope -= gg * 0.068 * k2;
      d.h += gl.x * 0.34 * k2;
      d.gully += gl.x * k2;
      across = normalize(across + cross(n, gg) * 0.09);
      f1 *= 2.35;
    }
  }
  if (sand > 0.2) {
    // dune trains at two scales, bent and broken by noise, in patches across the sand sheets
    vec3 east = normalize(vec3(n.z, 0.0, -n.x) + 1e-5);
    float sandy = smoothstep(0.2, 0.7, sand);
    for (int k = 0; k < 2; k++) {
      float f = F * (k == 0 ? 0.8 : 2.5), c = fp * f;
      float w = (1.0 - smoothstep(0.1, 0.34, c)) * sandy;
      if (w <= 0.0) break;
      vec3 dir = normalize(east + cross(n, east) * (k == 0 ? 0.45 : 0.1));
      // the bending stays weaker than the carrier wave, so crests fork and curve but never close into rings
      float wn = noise3(n * f * 0.2 + float(k) * 9.0, fp * f * 0.2), wm = noise3(n * f * 0.55 + 3.0, fp * f * 0.55);
      float field = smoothstep(-0.08, 0.22, noise3(n * f * 0.12 + float(k) * 31.0, fp * f * 0.12));
      float ph = dot(n, dir) * f * 6.283 + wn * 4.5 + wm * 1.1;
      // sharp crests: a gentle windward side and a short steep slip face
      float wave = sin(ph + 0.55 * sin(ph));
      float dwave = cos(ph + 0.55 * sin(ph)) * (1.0 + 0.55 * cos(ph));
      d.slope -= (dir - n * dot(dir, n)) * dwave * (k == 0 ? 0.085 : 0.05) * w * field;
      d.h += wave * (k == 0 ? 0.16 : 0.08) * w * field;
    }
  }
  return d;
}
#ifdef AIRLESS
// height (radius units) of the sub-texel fractal relief and dunes that surfaceDetail() turns into normals
float detailRelief(vec3 n, float fp, float mountain, float sand, float ice, float veg) {
  float F = 0.34 / uTerrain.w, crest = smoothstep(0.22, 0.85, mountain);
  float strength = mix(0.062, 0.095, mountain) + 0.02 * veg - 0.045 * sand - 0.035 * ice;
  vec3 sum = vec3(0.0); float h = 0.0, freq = F;
  mat3 Rm = mat3(1.0);
  for (int k = uZero; k < 4; k++) {
    float c = fp * freq;
    float w = 1.0 - smoothstep(0.24, 0.62, c);
    if (w <= 0.0) break;
    vec4 s = noise3d(Rm * n * freq + float(k) * vec3(17.31, 5.77, 11.13), c);
    vec3 g = s.yzw * Rm;
    float e = 0.06 + c * 0.7, ax = sqrt(s.x * s.x + e * e);
    float v = mix(s.x, 0.42 - ax * 1.5 + e * 0.6, crest);
    g = mix(g, -(s.x / ax) * 1.5 * g, crest);
    sum += g * w;
    float damp = 1.0 / (1.0 + dot(sum, sum) * 0.2 * mountain);
    h += w * damp * (0.95 - 0.07 * float(k)) * v / freq;
    Rm = OCT_ROT * Rm; freq *= 2.13;
  }
  h *= strength;
  if (sand > 0.2) {
    vec3 east = normalize(vec3(n.z, 0.0, -n.x) + 1e-5);
    float sandy = smoothstep(0.2, 0.7, sand);
    for (int k = 0; k < 2; k++) {
      float f = F * (k == 0 ? 0.8 : 2.5), c = fp * f;
      float w = (1.0 - smoothstep(0.1, 0.34, c)) * sandy;
      if (w <= 0.0) break;
      vec3 dir = normalize(east + cross(n, east) * (k == 0 ? 0.45 : 0.1));
      float wn = noise3(n * f * 0.2 + float(k) * 9.0, fp * f * 0.2), wm = noise3(n * f * 0.55 + 3.0, fp * f * 0.55);
      float field = smoothstep(-0.08, 0.22, noise3(n * f * 0.12 + float(k) * 31.0, fp * f * 0.12));
      float ph = dot(n, dir) * f * 6.283 + wn * 4.5 + wm * 1.1;
      h += sin(ph + 0.55 * sin(ph)) * (k == 0 ? 0.085 : 0.05) * w * field / (f * 6.283);
    }
  }
  return h;
}
// shadows cast by that relief: compare it along the way to the sun with the ray leaving the baked slope plane
float detailShadow(vec3 n, vec3 nb, vec3 L, float fp, float mountain, float sand, float ice, float veg) {
  float F = 0.34 / uTerrain.w;
  float fade = 1.0 - smoothstep(0.2, 0.45, fp * F);
  float c = dot(nb, L);
  if (fade <= 0.05 || c <= 0.0 || c > 0.55) return 1.0;
  vec3 lt = L - n * dot(L, n);
  float len = length(lt);
  if (len < 1e-4) return 1.0;
  lt /= len;
  float tanE = c / sqrt(max(1.0 - c * c, 1e-4));
  float h0 = detailRelief(n, fp, mountain, sand, ice, veg);
  float jit = uAccum > 0 ? fract(float(uAccum) * 0.569840) : 0.5;
  float d = (0.1 + 0.14 * jit) / F, res = 1.0;
  for (int i = uZero; i < 4; i++) {
    float clear = d * tanE - (detailRelief(normalize(n + lt * d), fp, mountain, sand, ice, veg) - h0);
    res = min(res, clear / (d * 0.025 + fp * 0.06));
    if (res <= -1.0) break;
    d *= 2.1;
  }
  return mix(1.0, smoothstep(-1.0, 1.0, res), fade * (1.0 - smoothstep(0.4, 0.55, c)));
}
#endif
#ifdef CRATERS
// small impact craters below the texel scale (cratered and airless worlds)
void craterDetail(vec3 n, float fp, inout Detail d, inout vec3 albedo) {
  float f = 0.5 / uTerrain.w;
  if (fp * f * 0.45 > 0.5) return;
  vec3 grad = vec3(0.0); float bright = 0.0, depth = 0.0, k = uCraterDetail;
  craters(n, f * 0.45, 0.3 * k, uDetailSeed + 21u, fp, grad, bright, depth);
  craters(n, f * 1.1, 0.42 * k, uDetailSeed + 37u, fp, grad, bright, depth);
  craters(n, f * 2.6, 0.55 * k, uDetailSeed + 53u, fp, grad, bright, depth);
  craters(n, f * 6.2, 0.62 * k, uDetailSeed + 71u, fp, grad, bright, depth);
  d.slope -= (grad - n * dot(grad, n)) * mix(0.65, craterRelief, uAirless);
  d.h += clamp(depth, -0.4, 0.25) * 0.35;
  albedo *= 1.0 + clamp(bright, 0.0, 1.2) * 0.45 + clamp(depth, -0.5, 0.1) * 0.22;
}
#endif
#ifdef ICE_DETAIL
// young ice: long crossing lineae (arcs around a few axes), double ridges flanking stained troughs
void iceDetail(vec3 n, float fp, inout Detail d, inout vec3 albedo) {
  float F = 0.34 / uTerrain.w;
  vec3 warp = noise3d(n * F * 0.12 + 5.0, fp * F * 0.12).yzw * 0.15 + noise3d(n * F * 0.5 + 9.0, fp * F * 0.5).yzw * 0.025;
  for (int k = uZero; k < 6; k++) {
    float f = F * (k < 2 ? 0.11 + 0.05 * float(k) : (k < 4 ? 0.34 + 0.2 * float(k - 2) : 1.1 + 0.9 * float(k - 4)));
    float c = fp * f;
    float w = (1.0 - smoothstep(0.1, 0.32, c)) * uIceDetail;
    if (w <= 0.0) continue;
    vec3 a = normalize(hash3(ivec3(k, 3, 11), uDetailSeed) * 2.0 - 1.0);
    float u = dot(n + warp * (k < 2 ? 0.05 : 0.025), a) * f;
    vec4 s = noise3d(vec3(u, float(k) * 7.31 + 0.37, float(k) * 3.7 + 0.61), c);
    float width = 0.07 + c * 0.55, r = abs(s.x) / width;
    if (r > 2.4) continue;
    // only segments of each arc exist
    float m = smoothstep(0.0, 0.3, noise3(n * (k < 2 ? 5.0 : 14.0) + float(k) * 9.7, fp * (k < 2 ? 5.0 : 14.0))) * w;
    if (m <= 0.0) continue;
    float ridge = exp(-(r - 1.0) * (r - 1.0) * 5.0), trough = exp(-r * r * 5.0);
    float dh = -10.0 * (r - 1.0) * ridge + 4.8 * r * trough;
    vec3 g = a * s.y; g -= n * dot(g, n);
    d.slope -= g * (dh * sign(s.x) / width) * 0.012 * m;
    d.h += (ridge - trough) * 0.09 * m;
    albedo = mix(albedo, albedo * uIceStain, saturate(trough * 0.8 + ridge * 0.3) * m * (k < 2 ? 1.0 : 0.75));
    albedo *= 1.0 + ridge * (1.0 - trough) * 0.09 * m;
  }
}
#endif
#ifdef HAS_LIGHTS
// road network: jittered junctions of a triangular lattice on each cube face (freq cells per radian),
// some neighbours joined; returns an anti-aliased line coverage
vec2 roadJunction(ivec2 c, int face, uint seed) {
  vec3 h = hash3(ivec3(c, face), seed);
  return vec2(float(c.x) + 0.5 * float(c.y), 0.866 * float(c.y)) + (h.xy - 0.5) * 0.62;
}
float roadNet(vec3 q, float freq, float fp, float keep, uint seed) {
  float px = fp * freq;
  if (px > 0.22) return 0.0;
  vec3 a = abs(q);
  int face; vec2 uv;
  if (a.x >= a.y && a.x >= a.z) { face = q.x > 0.0 ? 0 : 1; uv = q.yz / a.x; }
  else if (a.y >= a.z) { face = q.y > 0.0 ? 2 : 3; uv = q.xz / a.y; }
  else { face = q.z > 0.0 ? 4 : 5; uv = q.xy / a.z; }
  uv = atan(uv) * freq;
  // winding: the routes follow a two scale bend
  uv += noise3d(q * freq * 0.8 + 5.0, fp * freq * 0.8).yz * 0.16 + noise3d(q * freq * 2.9 + 1.0, fp * freq * 2.9).yz * 0.035;
  float ay = uv.y / 0.866;
  ivec2 base = ivec2(floor(vec2(uv.x - 0.5 * ay, ay)));
  float d2 = 1e9;
  for (int j = uZero; j < 2; j++) for (int i = 0; i < 2; i++) {
    ivec2 c = base + ivec2(i, j);
    vec2 A = roadJunction(c, face, seed);
    for (int k = uZero; k < 6; k++) {
      int dir = k % 3;
      ivec2 o = dir == 0 ? ivec2(1, 0) : (dir == 1 ? ivec2(0, 1) : ivec2(-1, 1));
      ivec2 lo = k < 3 ? c : c - o;
      // the edge between two junctions is open or closed for both of them alike
      uint e = (uint(lo.x) * 73856093u) ^ (uint(lo.y) * 19349663u) ^ (uint(face * 3 + dir) * 83492791u) ^ seed;
      e = (e ^ (e >> 15)) * 0x2c1b3c6du;
      if (float(e >> 22) / 1024.0 > keep) continue;
      vec2 pa = uv - A, ba = roadJunction(k < 3 ? c + o : c - o, face, seed) - A;
      vec2 v = pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
      d2 = min(d2, dot(v, v));
    }
  }
  return (1.0 - smoothstep(px * 0.35, px * 1.35 + 0.012, sqrt(d2))) * (1.0 - smoothstep(0.08, 0.22, px));
}
// city lights resolve into districts, street networks and lamps close up (about mean preserving)
float cityTexture(vec3 q, float fp, float density) {
  float w0 = 1.0 - smoothstep(0.25, 0.7, fp * 420.0);
  if (w0 <= 0.0) return 1.0;
  vec3 warp = noise3d(q * 260.0, fp * 260.0).yzw;
  float quarters = saturate(0.44 + noise3(q * 540.0 + warp * 0.35, fp * 540.0) * 1.2 + noise3(q * 1300.0 + 7.0, fp * 1300.0) * 0.65);
  float v = 0.1 + 1.8 * quarters * quarters;
  // arterial roads form a connected, irregular web; the outskirts thin out into those ribbons while
  // the dense cores stay filled
  float w1 = 1.0 - smoothstep(0.12, 0.42, fp * 470.0);
  if (w1 > 0.0) {
    float b = cell3(q * 470.0 + warp * 0.55, fp * 470.0).y;
    float line = 1.0 - smoothstep(0.015, 0.05 + fp * 470.0 * 0.9, b);
    float core = smoothstep(0.03, 0.35, density);
    v = mix(v, v * mix(0.22, 0.75, core) + line * (0.25 + 2.2 * quarters) * mix(1.5, 0.8, core), w1);
  }
  // streets and clusters of lamps
  float w2 = 1.0 - smoothstep(0.15, 0.5, fp * 1500.0);
  if (w2 > 0.0) {
    vec4 c = cell3(q * 1500.0 + warp * 1.4 + 17.0, fp * 1500.0);
    float street = 1.0 - smoothstep(0.02, 0.07 + fp * 1500.0 * 0.8, c.y);
    float lamp = pow(c.x, 7.0) * step(0.45, c.z) * 7.0;
    v = mix(v, v * (0.4 + street * 1.5 * quarters + lamp), w2);
  }
  return mix(1.0, v * 1.15, w0);
}
#endif

void main() {
  vec3 ro = uWorldToObj * uCamPos;
  vec3 rd = uWorldToObj * cameraRay(gl_FragCoord.xy);
  float pa = pixelAngle();
  oSurf = vec4(0.0); oGeo = vec4(-1.0, 0.0, 0.0, 0.0);
  vec2 outer = raySphere(ro, rd, uBounds.y);
  if (outer.x > outer.y || outer.y <= 0.0) return;

  // ------------------------------------------------------------------------------------------------- relief march
  float t0 = max(outer.x, 0.0), t1 = outer.y;
  vec2 inner = raySphere(ro, rd, uBounds.x);
  bool core = inner.x <= inner.y && inner.x > 0.0;
  if (core) t1 = inner.x;
  float t = t0, tPrev = t0, aPrev = 1.0, tHit = -1.0, minRel = 1e9, tNear = t0, aHit = 0.0;
  bool liquidOcean = uTerrain.z > 0.5;
  int steps = uMarchSteps;
  if (liquidOcean && core && inner.x - t0 < (uBounds.y - 1.0) * 3.0) {
    // steep rays over open water: a few probes confirm that nothing rises between the shell and the sea surface
    bool clearSea = true;
    for (int k = 0; k < 4; k++) {
      float tk = k == 0 ? inner.x : mix(t0, inner.x, k == 1 ? 0.9 : (k == 2 ? 0.72 : 0.45));
      float h = textureLod(uHeight, normalize(ro + rd * tk), lodFor(k == 0 ? tk * pa : max(tk * pa, (inner.x - t0) * 0.14))).r;
      if (h > (k == 0 ? -0.004 : -0.0006)) { clearSea = false; break; }
    }
    if (clearSea) { tHit = inner.x; steps = -1; t = inner.x; }
  }
  for (int i = 0; i <= steps; i++) {
    float px = t * pa;
    float a = shellAlt(ro + rd * t, lodFor(max(px, (t - tPrev) * 0.35)));
    if (a < 0.0) { tHit = t; aHit = a; break; }
    float rel = a / px; if (rel < minRel) { minRel = rel; tNear = t; }
    if (t >= t1) break;
    float dt = max(max(a * 0.5, px * 0.6), (t1 - t) / float(uMarchSteps - i + 1) * 0.3);
    tPrev = t; aPrev = a; t = min(t + dt, t1);
  }
  if (tHit > 0.0 && tHit > t0 && steps >= 0) {
    float lo = tPrev, hi = tHit, aLo = max(aPrev, 0.0), aHi = aHit;
    for (int k = 0; k < 5; k++) {
      float tm = lo + (hi - lo) * clamp(aLo / max(aLo - aHi, 1e-9), 0.15, 0.85);
      float am = shellAlt(ro + rd * tm, lodFor(tm * pa));
      if (am < 0.0) { hi = tm; aHi = am; } else { lo = tm; aLo = am; }
    }
    tHit = lo + (hi - lo) * clamp(aLo / max(aLo - aHi, 1e-9), 0.0, 1.0);
  } else if (tHit < 0.0 && core) tHit = t1;
  float cov = tHit > 0.0 ? 1.0 : saturate(0.5 - minRel);
  if (liquidOcean) {
    // open sea is an exact sphere: perfectly smooth glint and limb
    vec2 s = raySphere(ro, rd, 1.0);
    if (s.x > 0.0 && s.x <= s.y && (tHit < 0.0 || tHit > s.x - 0.004)) {
      if (terrainH(normalize(ro + rd * s.x), lodFor(s.x * pa)) < 1e-4) { tHit = s.x; cov = 1.0; }
    }
    cov = max(cov, sphereCoverage(ro, rd, 1.0, pa));
  }
  if (cov <= 0.0) return;
  if (tHit < 0.0) tHit = tNear;

  // ------------------------------------------------------------------------------------------ hit point, footprint
  vec3 P = ro + rd * tHit;
  float r = length(P);
  vec3 n = P / r;
  vec3 rdx = uWorldToObj * cameraRay(gl_FragCoord.xy + vec2(1.0, 0.0)) - rd;
  vec3 rdy = uWorldToObj * cameraRay(gl_FragCoord.xy + vec2(0.0, 1.0)) - rd;
  float nr = min(dot(n, rd), -0.07);
  vec3 dpx = tHit * (rdx - rd * dot(n, rdx) / nr) / r, dpy = tHit * (rdy - rd * dot(n, rdy) / nr) / r;
  float fpMin = tHit * pa / r;
  float fp = fpMin / sqrt(max(-nr, 0.07));
  float texel = uTerrain.w;
  float mag = saturate(1.15 - fpMin / (texel * 0.75));
  vec3 qd = n;
  if (mag > 0.0) {
    // a fractal warp hides the texel grid and roughens coasts and biome borders
    float f1 = 0.42 / texel, f2 = 1.35 / texel;
    vec3 w = noise3d(n * f1, fp * f1).yzw * 0.55 + noise3d(n * f2 + 7.3, fp * f2).yzw * 0.22;
    w -= n * dot(w, n);
    qd = normalize(n + w * texel * 0.5 * mag);
  }
  // geology worlds: a finer fractal warp of the colour maps makes magnified contacts ragged instead of soft
  vec3 qa = qd;
#ifdef GEOLOGY
  if (uStrata.w > 0.0 && mag > 0.0) {
    float f3 = 3.4 / texel, f4 = 8.0 / texel;
    vec3 w = noise3d(n * f3 + 11.7, fp * f3).yzw * 0.26 + noise3d(n * f4 + 3.9, fp * f4).yzw * 0.11;
    w -= n * dot(w, n);
    qa = normalize(qd + w * texel * 0.55 * mag);
  }
#endif
  float rawH = textureGrad(uHeight, qd, dpx, dpy).r;
  vec4 mats = textureGrad(uMaterial, qd, dpx, dpy);
  vec4 alb = textureGrad(uAlbedo, qa, dpx, dpy);
  vec3 nm = textureGrad(uNormalMap, qd, dpx, dpy).xyz * 2.0 - 1.0;
  float smoothMag = smoothstep(0.35, 0.75, mag);
  if (smoothMag > 0.0) {
    vec3 d00, d10, d01, d11; vec2 g;
    bicubicSetup(qd, uTexSize, d00, d10, d01, d11, g);
    nm = mix(nm, BICUBIC(uNormalMap).xyz * 2.0 - 1.0, smoothMag);
    {
      vec3 e00, e10, e01, e11; vec2 ga;
      bicubicSetup(qa, uTexSize, e00, e10, e01, e11, ga);
      alb = mix(alb, mix(mix(textureLod(uAlbedo, e11, 0.0), textureLod(uAlbedo, e01, 0.0), ga.x), mix(textureLod(uAlbedo, e10, 0.0), textureLod(uAlbedo, e00, 0.0), ga.x), ga.y), smoothMag);
    }
    mats = mix(mats, BICUBIC(uMaterial), smoothMag);
    rawH = mix(rawH, BICUBIC(uHeight).r, smoothMag);
    // a gentle unsharp mask keeps magnified land crisp (never along shores, where it would outline them)
    float inland = 1.0 - saturate(mats.r * 12.0);
    if (inland > 0.0) alb.rgb = max(alb.rgb + (alb.rgb - textureLod(uAlbedo, qa, 1.7).rgb) * (0.65 + 0.1 * uStrata.w) * smoothMag * inland, alb.rgb * 0.5);
  }
  float visH = liquidOcean ? max(rawH, 0.0) : rawH;

  // relief normal from the baked map (slope = minus the height gradient)
  float nd = dot(nm, n);
  vec3 slope = (nm - n * nd) / max(nd, 0.2) * uTerrain.y;

  float water = mats.r, ice = mats.g, metal = mats.b;
  bool ocean = liquidOcean && rawH < 0.0;
  // shoreline repairs for magnified texels, which blend the land with the sea next to it:
  vec3 uphill = vec3(0.0); float uphillW = 0.0;
  if (liquidOcean && mag > 0.0 && mats.r > 0.02 && mats.r < 0.995) {   // mixed (coastal) pixels only
    float repair = smoothstep(0.0, 0.35, mag);   // eased in: switching on at once drew a circle around the view centre
    vec3 tu = normalize(cross(qd, vec3(0.31, 0.83, 0.47))) * texel * 1.6, tv = cross(qd, tu);
    vec3 a1 = normalize(qd + tu), a2 = normalize(qd - tu), a3 = normalize(qd + tv), a4 = normalize(qd - tv);
    vec4 hn = vec4(textureLod(uHeight, a1, 0.0).r, textureLod(uHeight, a2, 0.0).r, textureLod(uHeight, a3, 0.0).r, textureLod(uHeight, a4, 0.0).r);
    float lo = min(min(hn.x, hn.y), min(hn.z, hn.w)), hi = max(max(hn.x, hn.y), max(hn.z, hn.w));
    // 1. land fragments take (most of) the colour of the ground uphill, not the pale floor of the shallows that
    //    would outline every coast; a thin broken beach remains
    uphill = textureLod(uAlbedo, hn.x >= hi ? a1 : (hn.y >= hi ? a2 : (hn.z >= hi ? a3 : a4)), 0.0).rgb;
    uphillW = saturate(mats.r * 3.0) * smoothstep(-0.0001, 0.0003, hi) * (1.0 - ice) * 0.75 * repair;
    // 2. sea water must not climb the beach: raised ground next to the sea is land, otherwise its blended mask
    //    reads as a deep lake (the depth channel holds the land value there) and the shore becomes a dark moat
    water *= 1.0 - smoothstep(0.0008, 0.0025, rawH) * (1.0 - smoothstep(-0.004, 0.0, lo)) * repair;
  }
  float coastNoise = 0.0;
  if (mag > 0.0) {
    float f = 0.9 / texel;
    coastNoise = noise3(n * f, fp * f) * 0.6 + noise3(n * f * 2.7 + 3.1, fp * f * 2.7) * 0.4 + noise3(n * f * 7.1 + 9.7, fp * f * 7.1) * 0.25;
    float soft = clamp(fpMin / texel, 0.04, 0.5);
    if (water > 0.001 && water < 0.999) {
      // sea coasts crumble into fractal detail; narrow rivers keep their course
      float lake = liquidOcean ? smoothstep(0.0012, 0.004, rawH) : 1.0;
      float edge = mix(0.5, 0.34, lake);
      water = mix(water, smoothstep(edge - soft, edge + soft, water + coastNoise * mix(0.55, 0.12, lake) * min(1.0, 5.0 * water * (1.0 - water))), mag);
    }
    if (ice > 0.02 && ice < 0.98) ice = mix(ice, smoothstep(0.5 - soft * 1.5, 0.5 + soft * 1.5, ice + coastNoise * 0.5 * min(1.0, 5.0 * ice * (1.0 - ice))), mag * 0.8);
  }
  float mountain = smoothstep(0.08, 0.55, length(slope));
  float veg = water < 0.5 && !ocean ? saturate(mats.a) * (1.0 - ice) : 0.0;
  float rough = alb.a;
  float sand = smoothstep(0.848, 0.918, rough) * saturate(1.0 - veg * 2.5) * (1.0 - ice) * (1.0 - mountain) * (1.0 - water);
  vec3 albedo = mix(alb.rgb, uphill, uphillW);

  Detail det = Detail(vec3(0.0), 0.0, 0.0, 0.0);
  if (water < 0.98) {
    // fall line of the surrounding country (a coarse mip of the normal map)
    vec3 rn = uDrainage > 0.0 ? textureLod(uNormalMap, qd, lodFor(fp) + 4.0).xyz * 2.0 - 1.0 : n;
    det = surfaceDetail(n, slope, rn - n * dot(rn, n), fp, mountain, sand, ice, veg);
  }
  float land = 1.0 - water;
  float detW = uDetail * land;
  // material variation: darker hollows, paler rocky crests, patchy canopy, subtle hue drift
  float lum = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
  albedo *= 1.0 + clamp(det.h, -0.7, 0.7) * mix(0.2, 0.34, mountain) * detW;
  albedo = mix(albedo, vec3(lum) * 1.2 + 0.01, smoothstep(0.1, 0.42, det.h) * mountain * 0.35 * detW * (1.0 - veg * 0.7));
  albedo *= 1.0 - (1.0 - smoothstep(-0.35, 0.1, det.h)) * mountain * 0.22 * detW;
  // drainage lines: gallery forest in green country, darker washes and pale sediment in dry country
  // dry washes carry pale sediment, green country shades them with gallery growth
  albedo = mix(albedo, albedo * mix(vec3(1.2, 1.17, 1.12), vec3(0.64, 0.78, 0.6), saturate(veg * 2.2)), smoothstep(0.1, 0.9, det.valley) * detW * (1.0 - ice) * 0.7);
  // ------------------------------------------------------------------------------------------ geology below the texel
#ifdef GEOLOGY
  float geo = uStrata.w * detW;
  if (geo > 0.0 && water < 0.98) {
    vec4 bedT = textureGrad(uBed, qd, dpx, dpy);
    if (smoothMag > 0.0) {
      vec3 d00, d10, d01, d11; vec2 g;
      bicubicSetup(qd, uTexSize, d00, d10, d01, d11, g);
      bedT = mix(bedT, BICUBIC(uBed), smoothMag);
    }
    float sl = length(slope);
    float steepish = smoothstep(0.025, 0.2, sl);
    float spur = smoothstep(0.05, 0.75, det.gully), gut = smoothstep(0.05, 0.75, -det.gully);
    float solid = (1.0 - ice) * (1.0 - sand) * geo;
    // dust and debris leave the spurs bare and collect in the gully floors
    float bare = saturate(spur * steepish * 0.85 + smoothstep(0.16, 0.4, length(slope + det.slope)) * 0.45);
    albedo = mix(albedo, bedT.rgb, bare * solid * (1.0 - veg * 0.75));
    vec3 floorTint = mix(vec3(1.16, 1.12, 1.05), vec3(0.72, 0.85, 0.72), saturate(veg * 2.5));
    albedo *= mix(vec3(1.0), floorTint, gut * steepish * solid * 0.85);
    // bedding: layers follow the contours, so every gully draws them into a branching pattern
    if (uStrata.y > 0.0) {
      float z = rawH * uStrata.x + (bedT.a - 0.5) * 8.0 + det.h * 0.1;
      float dz = sl * uStrata.z * fp * uStrata.x;
      float m = 0.0, tone = 0.0, amp = 1.0, f = 5.0;
      for (int k = 0; k < 2; k++) {
        float zk = z * f + float(k) * 0.37, j = floor(zk), w = clamp(dz * f, 0.12, 0.5);
        float a = hash1(ivec3(int(j), 3, 9 + k), uDetailSeed + 303u), b = hash1(ivec3(int(j) + 1, 3, 9 + k), uDetailSeed + 303u);
        float v = mix(a, b, smoothstep(1.0 - w, 1.0, fract(zk))) - 0.5;
        float vis = 1.0 - smoothstep(0.25, 0.7, dz * f);
        m += v * amp * vis; if (k == 0) tone = v * vis;
        amp *= 0.7; f *= 3.3;
      }
      float K = uStrata.y * (0.2 + 0.8 * smoothstep(0.012, 0.14, sl)) * solid * (1.0 - veg);
      albedo *= max(1.0 + (m * 0.75 + tone * vec3(0.22, -0.02, -0.2)) * K, vec3(0.35));
    }
    // the simulated channels redrawn thin and sharp at screen resolution, with a little meander of their own
    float vis = smoothstep(0.15, 0.7, mag) * uWashes * (1.0 - ice) * (1.0 - water) * (1.0 - sand * 0.8);
    if (vis > 0.0) {
      float f5 = 2.1 / texel;
      vec3 wd = noise3d(n * f5 + 23.1, fp * f5).yzw * 0.2 + noise3d(n * f5 * 2.7 + 5.3, fp * f5 * 2.7).yzw * 0.08;
      wd -= n * dot(wd, n);
      vec3 qc = normalize(qd + wd * texel * 0.6);
      vec3 d00, d10, d01, d11; vec2 g;
      bicubicSetup(qc, uTexSize, d00, d10, d01, d11, g);
      float cov = BICUBIC(uDrainMap).r;
      float soft = 0.05 + clamp(fpMin / texel, 0.0, 0.5) * 0.35;
      float line = smoothstep(0.3 - soft, 0.3 + soft, cov + coastNoise * 0.07);
      float core = smoothstep(0.58 - soft, 0.58 + soft, cov + coastNoise * 0.1);
      float la = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
      // dry country: a bed of bright sediment with a darker thread in the larger channels; green country: dark ribbons
      vec3 bankC = mix(albedo * 1.24 + vec3(0.034, 0.025, 0.014), albedo * vec3(0.78, 0.83, 0.72), saturate(veg * 2.0));
      vec3 coreC = albedo * mix(mix(vec3(1.18, 1.14, 1.1), vec3(0.7, 0.64, 0.6), smoothstep(0.17, 0.3, la)), vec3(0.62, 0.72, 0.64), saturate(veg * 2.0));
      float K = vis * (1.0 - steepish * 0.6);
      albedo = mix(albedo, bankC, line * K * 0.5);
      albedo = mix(albedo, coreC, core * K * 0.6);
    }
    // (snow line below)
    // part-covered texels are redrawn at screen resolution: snow holds in the gullies and blows off the spurs, so
    // the snow line branches instead of fading
    float partial = smoothstep(0.03, 0.22, ice) * (1.0 - smoothstep(0.82, 0.98, ice)) * (1.0 - water) * geo * smoothstep(0.1, 0.6, mag);
    if (partial > 0.0) {
      float si = smoothstep(0.02, 0.98, ice - det.gully * 0.5 - det.h * 0.14 + coastNoise * 0.12);
      // added as a difference, so the redraw vanishes smoothly where a texel is bare or fully covered
      albedo = clamp(albedo + (vec3(0.76, 0.78, 0.81) - bedT.rgb) * (si - ice) * partial * 0.6, vec3(0.025), vec3(0.86));
      // drifts and wind crust: snow is never one flat white
      albedo *= 1.0 + clamp(det.h * 0.16 + coastNoise * 0.07 - gut * 0.06, -0.14, 0.1) * si * partial;
      ice = mix(ice, si, partial * 0.7);
    }
    albedo = mix(albedo, bedT.rgb, spur * ice * steepish * 0.55 * geo);
  }
#endif
  float patchy = 1.0 - 0.88 * uStrata.w;     // the noise tints below give way to the geology above
  {
    float f = 0.62 / texel, c = fp * f;
    float w = (1.0 - smoothstep(0.25, 0.75, c)) * detW;
    if (w > 0.0) {
      vec4 a = cell3(n * f * 1.7, c * 1.7);
      float broad = noise3(n * f * 0.3 + 31.0, c * 0.3) + 0.4 * noise3(n * f * 0.83 + 7.0, c * 0.83);
      float hue = noise3(n * f * 0.7 + 19.0, c * 0.7) + 0.45 * noise3(n * f * 1.9 + 3.0, c * 1.9);
      // hue drift only where the ground has colour of its own (grey rock stays grey)
      float chroma = saturate((max(albedo.r, max(albedo.g, albedo.b)) - min(albedo.r, min(albedo.g, albedo.b))) / max(lum, 1e-3) * 1.6);
      float solid = 1.0 - saturate(uCraterDetail);
      albedo *= 1.0 + vec3(0.2, 0.06, -0.13) * (hue * 0.7 + broad * 0.3) * chroma * w * (1.0 - ice) * patchy;
      albedo *= 1.0 + broad * 0.22 * w * (1.0 - ice * 0.7) * (0.4 + 0.6 * solid) * patchy;
      // stony plateaus (crisp edged, as rock units look from orbit) and pale pans break up the plains
      float su = noise3(n * f * 0.55 + 53.0, c * 0.55) + 0.55 * noise3(n * f * 1.5 + 13.0, c * 1.5) + 0.3 * noise3(n * f * 4.2, c * 4.2);
      float stony = smoothstep(0.17 - c, 0.27 + c, su);
      albedo = mix(albedo, albedo * vec3(0.76, 0.74, 0.74), stony * w * (1.0 - veg) * (1.0 - ice) * 0.62 * solid * patchy);
      // wind streaks drawn out along the latitude across bare ground
      float dry = (1.0 - saturate(veg * 2.5)) * (1.0 - ice) * solid * (1.0 - stony * 0.6);
      if (dry > 0.01) {
        vec3 sw = vec3(n.x * 0.34, n.y * 1.35, n.z * 0.34) * f + noise3d(n * f * 0.3 + 7.0, c * 0.3).yzw * 0.45;
        float streak = noise3(sw * 0.9 + 61.0, c * 1.2) + 0.55 * noise3(sw * 2.7 + 5.0, c * 3.6);
        albedo *= 1.0 + streak * vec3(0.2, 0.18, 0.15) * dry * w * patchy;
      }
      albedo *= 1.0 + ((a.r - 0.42) * 0.5 + (a.z - 0.5) * 0.3) * veg * w;
      albedo *= 1.0 + noise3(n * f * 3.1 + 5.0, c * 3.1) * 0.14 * (1.0 - veg) * (1.0 - ice) * w;
      // bare soil and rock outcrops speckle thin vegetation
      float outcrop = smoothstep(0.1, 0.55, noise3(n * f * 2.3 + 17.0, c * 2.3) + 0.5 * noise3(n * f * 6.1 + 2.0, c * 6.1) + det.h * 0.4);
      albedo = mix(albedo, vec3(dot(albedo, vec3(0.3, 0.55, 0.15))) * vec3(1.35, 1.18, 0.98), outcrop * (1.0 - ice) * (1.0 - sand) * 0.35 * w * (1.0 - veg * 0.6) * chroma * solid * patchy);
    }
    float fine = 3.7 / texel, cf = fp * fine;
    float wf = (1.0 - smoothstep(0.25, 0.7, cf)) * detW;
    if (wf > 0.0) {
      vec4 b = cell3(n * fine, cf);
      albedo *= 1.0 + ((b.r - 0.42) * 0.42 * veg + (noise3(n * fine * 0.8, cf * 0.8)) * 0.12) * wf * (1.0 - ice * 0.8);
      // Cracks and leads belong to sea ice and ice shells, never to snow on land.  The bake marks sea ice
      // only on ocean worlds in a hairline band just above sea level (shaders-surface.js: oceanOn &&
      // h in [0,0.0025) && hSmooth<0.003 && t.ice>0.55).  The renderer has no hSmooth/t.ice, but the baked
      // roughness separates the materials: sea ice is set to 0.5 while land snow is mixed toward 0.55 from
      // much rougher ground (glaciers 0.38, frozen lakes 0.3).  Ice shells keep their leads via uIceDetail.
      bool seaIce = liquidOcean && rawH >= 0.0 && rawH < 0.0025 && rough > 0.48 && rough < 0.53 && ice > 0.55;
      float crackIce = (seaIce || uIceDetail > 0.5) ? 1.0 : 0.0;
      float crack = (1.0 - smoothstep(0.0, 0.09 + cf * 0.4, cell3(n * fine * 0.42 + 5.0, cf * 0.42).y)) * ice * crackIce;
      albedo = mix(albedo, albedo * vec3(0.55, 0.72, 0.86), crack * wf * 0.55);
    }
  }
#ifdef CRATERS
  if (uCraterDetail > 0.0 && water < 0.5) {
    // the craters below the texel scale cast their own shadows: tell them where the sun stands over the local slope
    vec3 nb = normalize(n + slope);
    vec3 lt = uSunObj - n * dot(uSunObj, n);
    float c = dot(nb, uSunObj), len = length(lt);
    craterSunDir = lt / max(len, 1e-4);
    craterAirless = uAirless;
    craterSunParam = vec3(max(c, 0.0) / sqrt(max(1.0 - c * c, 1e-4)), uAirless > 0.5 && len > 1e-4 && uShadowAmount > 0.0 ? 1.0 : 0.0, uSunAngularRadius);
    craterDetail(n, fp, det, albedo);
  }
#endif
#ifdef ICE_DETAIL
  if (uIceDetail > 0.0 && water < 0.5) iceDetail(n, fp, det, albedo);
#endif
  // the baked beach ring reads as an outline when magnified: soften it
  if (liquidOcean) albedo *= 1.0 - 0.22 * mag * saturate(mats.r * 3.0) * (1.0 - ice);
  // airless bodies: restore the contrast between young dark plains and bright ejecta
  if (uPhotometry > 0.0) albedo = mix(albedo, 0.2 * pow(max(albedo, vec3(0.0)) / 0.2, vec3(1.28)), uPhotometry * (1.0 - ice));
  // close range material detail (closeup.js): fades in as the pixel footprint drops well below a texel
  vec3 closeSlope = vec3(0.0), closeGlow = vec3(0.0); float closeShade = 1.0;
#ifdef CLOSEUP
  // (an absolute footprint, so lower quality bakes do not switch it on at the default orbit distance)
  float closeK = uClose * (1.0 - smoothstep(0.0012, 0.0022, fpMin)) * saturate(uDetail);
  // the middle distance layer: coarse structure only, still at work at the default orbit distance
  float midK = uClose * uCloseR2.x * (1.0 - smoothstep(0.0017, 0.0030, fpMin)) * saturate(uDetail);
  // the airless path has no middle distance layer: skip it unless the close range is active
  if (water < 0.4 && (closeK > 0.0 || (midK > 0.0 && uCloseKind != 1))) {
    if (uCloseKind == 0) det.slope *= 1.0 - 0.5 * closeK;
    closeUp(n, qd, fp, closeK, midK, slope, rawH, uSunObj, sand, rough, water, veg, ice, albedo, closeSlope, closeShade, closeGlow);
  }
#endif
  albedo = clamp(albedo, vec3(0.0), vec3(0.97));

  // ------------------------------------------------------------------------------------------------------ lighting
  vec3 N = normalize(n + slope + det.slope * detW + closeSlope);
  vec3 L = uSunObj, V = -rd;
  float muS = dot(n, L);
  vec3 sunT = atmoSunT(r, muS);
  float shadow = 1.0;
  float lightMax = max(sunT.r, max(sunT.g, sunT.b));
  float marchTop = mix(0.62, 0.8, uAirless);
  if (lightMax > 1e-4 && uShadowAmount > 0.0 && muS < marchTop && (water < 0.95 || !ocean)) {
#ifdef AIRLESS
    float s = terrainShadow(P, n, L, fpMin);
#else
    float s = terrainShadowSoft(P, n, L, fpMin);
#endif
    shadow = mix(1.0, s, uShadowAmount * (1.0 - smoothstep(marchTop - 0.2, marchTop, muS)));
  }
  shadow *= closeShade;
  float cshadow = lightMax > 1e-4 ? cloudShadow(P, L, fp) : 1.0;
  float ecl = eclipseVisibility(P, L);
  vec3 Esun = uSunColor * atmoDaylight(sunT, muS) * cshadow * ringShadow(P, L, 0.012) * ecl;
#ifdef GIANT
  vec3 gsun = giantSunT(P, L);                              // the giant hides the star, and reddens it at its limb
  Esun *= gsun;
  ecl *= max(gsun.r, max(gsun.g, gsun.b));
#endif
  vec3 Esky = atmoSkyIrradiance(r, muS) * uSunColor * mix(1.0, cshadow, 0.35) * (0.15 + 0.85 * ecl);

  vec3 col = vec3(0.0);
  float NoV = max(dot(N, V), 1e-3);
  if (water < 0.995) {
    float NoL = dot(N, L);
    // shadows of the relief below the texel scale (fractal ground, dunes, small craters)
    float local = 1.0;
#ifdef AIRLESS
    if (uShadowAmount > 0.0 && lightMax > 1e-4 && shadow > 0.01 && water < 0.5) {
      if (detW > 0.02 && uAccum > 0) local = mix(1.0, detailShadow(n, normalize(n + slope), L, fp, mountain, sand, ice, veg), saturate(detW) * uShadowAmount);
#if defined(CRATERS) || (defined(CLOSEUP) && CLOSE_KIND == 1)
      local *= mix(1.0, craterVis, uShadowAmount * saturate(detW));   // shadows fade with the relief that casts them
#endif
    }
#endif
    // the guard against back-slopes lighting up beyond the terminator is only needed without the march
    float gate = uAirless > 0.5 ? mix(smoothstep(-0.14, 0.02, muS), 1.0, uShadowAmount) : smoothstep(-0.14, 0.02, muS);
    float diff = max(NoL, 0.0) * gate;
    float airless = saturate(uPhotometry / 0.6) * uAirless;
#ifdef AIRLESS
    if (airless > 0.0) {
      // unresolved roughness: a little less of it once the camera resolves more of the slopes
      float tb = mix(0.22, 0.36, smoothstep(0.0002, 0.0016, fp));
      float w = clamp(dot(albedo, vec3(0.2126, 0.7152, 0.0722)) * 1.3, 0.08, 0.75);
      diff = mix(diff, hapkePhoto(N, L, V, w, tb) * gate, airless * (1.0 - metal * 0.6));
    }
#else
    if (uPhotometry > 0.0) {
      // airless regolith: Lommel-Seeliger / Lambert blend with an opposition surge
      float ls = 2.0 * max(NoL, 0.0) / max(max(NoL, 0.0) + max(dot(n, V), 0.0) * 0.35 + NoV * 0.65, 1e-3);
      float ca = clamp(dot(L, V), -1.0, 1.0);
      float surge = 1.0 + 0.28 / (1.0 + tan(0.5 * acos(ca)) / 0.07);
      diff = mix(diff, ls * smoothstep(-0.14, 0.02, muS) * 0.9, uPhotometry) * mix(1.0, surge / 1.08, uPhotometry);
    }
#endif
    // cavity occlusion
    float ao;
    float hb = textureLod(uHeight, qd, lodFor(fp) + 3.0).r;
    if (liquidOcean) hb = max(hb, 0.0);
#ifdef AIRLESS
    // baked sky visibility of the relief (horizons over 1 to 34 texels), a broad regional term and the crevices of
    // the run time detail
    float vis = textureGrad(uAO, qd, dpx, dpy).r;
    ao = vis * clamp(1.0 + (visH - hb) * 0.9, 0.75, 1.08);
    ao *= 1.0 - saturate(-det.h * 1.4) * mix(0.22, 0.45, mountain) * detW;
#else
    ao = clamp(1.0 + (visH - hb) * 1.5, 0.62, 1.1) * (1.0 - 0.3 * saturate(-det.h) * mountain * detW);
#endif
    float rg = clamp(rough, 0.08, 1.0);
    vec3 f0 = mix(vec3(0.035), albedo, metal);
    vec3 H = normalize(V + L);
    float NoH = saturate(dot(N, H)), VoH = saturate(dot(V, H));
    float a2 = max(rg * rg, 0.02);
    vec3 F = F_Schlick(VoH, f0);
    vec3 spec = NoL > 0.0 ? D_GGX(NoH, a2) * V_SmithGGX(NoV, max(NoL, 1e-3), a2) * F * PI * max(NoL, 0.0) * smoothstep(-0.06, 0.06, muS) : vec3(0.0);
    spec *= mix(mix(0.35, 0.0, airless), 1.0, max(metal, ice));
    float lit = shadow * local;
    // Never let overlapping relief/crater shadows multiply down to pitch black.  The small sun gate keeps the floor
    // out of the true night side, where there is no light to bounce.
    lit = max(lit, 0.1 * uAirless * smoothstep(0.0, 0.04, muS));
    vec3 direct = (albedo * (1.0 - metal) * (1.0 - F * 0.5) * diff + spec) * Esun * lit;
    // snow and ice scatter light under the surface: softer, slightly bluish shadows
    direct += albedo * Esun * ice * max(muS + 0.12, 0.0) * 0.06 * vec3(0.85, 0.93, 1.0) * (1.0 - lit * saturate(NoL * 4.0));
    vec3 sky = albedo * Esky * (0.5 + 0.5 * dot(N, n)) * ao + metal * f0 * Esky * 0.5;
    vec3 bounce;
#ifdef AIRLESS
    // Light from the surrounding ground: what hides the sky (cavity walls, slopes below, the sunlit rim of a crater
    // and the ground beyond it) is itself sunlit.  Keep the shadow fill weak and proportional to the sun height;
    // a grazing-light fill strong enough to chase the flat-ground term would flatten the relief into grey sheets.
    float shadeDark = saturate(1.0 - lit) * uShadowAmount;
    float around = saturate((1.0 - min(ao, 1.0)) * 1.2 + 0.5 * (1.0 - saturate(dot(N, n))) + shadeDark * 0.35);
    // (inside a cast shadow most of the surroundings are in shadow too)
    bounce = albedo * albedo * Esun * max(muS, 0.0) * around * 0.6 * mix(0.25, 1.0, shadow);
#else
    bounce = albedo * albedo * Esun * max(muS, 0.0) * (1.0 - saturate(dot(N, n))) * 0.35;
    // under an atmosphere, light scattered off the neighbouring slopes fills back faces and cast shadows, so relief
    // reads as dim rock instead of black holes (airless worlds keep their hard black shadows)
    if (uDrainage > 0.0) bounce += albedo * Esun * max(muS, 0.0) * 0.13 * (1.0 - saturate(max(NoL, 0.0) * shadow / max(muS, 0.05)));
#endif
    vec3 ambient = albedo * uAmbient * (0.6 + 0.4 * ao);
    col = direct + sky + bounce + ambient;
#ifdef GIANT
    {
      // giantshine: the giant's reflected light, wide and soft, on the ground and in the air above it
      vec3 Lg = uGiantA.xyz;
      float muG = dot(n, Lg);
      vec3 Eg = uGiantColor * giantAirT(r, muG);
      float wg = giantWrap(dot(N, Lg), uGiantA.w);
      col += albedo * (1.0 - metal) * Eg * wg * (0.65 + 0.35 * ao) + albedo * atmoSkyIrradiance(r, muG) * uGiantColor * (0.5 + 0.5 * dot(N, n)) * ao;
    }
#endif
  }
#ifdef HAS_LIQUID
  if (water > 0.005) {
    // coastal texels (partly land) are shallow sea; only water standing clearly above sea level is a lake or river
    float inland = liquidOcean ? smoothstep(0.0016, 0.0045, rawH) : 1.0;
    float shallow = max(-rawH, 0.00012);
    if (mag > 0.0) shallow = max(shallow * (1.0 + coastNoise * 0.6 * mag), 0.00006);
    float depth = mix(shallow, saturate(mats.a) * 0.2, inland);
    float sediment = mix(ocean ? saturate(mats.a) : 0.12, 0.15, inland);
    vec3 floorC = alb.rgb * (1.0 + coastNoise * 0.18 * mag);
    vec3 sea = shadeLiquid(n, n, V, L, floorC, depth, sediment, inland, ocean ? 1.0 : 0.0, fp, uTime, Esun * shadow, Esky, coastNoise);
    sea += uAmbient * mix(uLiqDeep, floorC, 0.15) * 0.6;
    col = mix(col, sea, saturate(water));
  }
#endif

  // ----------------------------------------------------------------------------------------- glows and night side
#ifdef HAS_EMISSIVE
  if (uHasEmissive > 0.5) {
    vec3 emi = textureGrad(uEmissive, qd, dpx, dpy).rgb;
    float emiTexel = 2.0 / uEmissiveSize;
    if (smoothMag > 0.0) {
      vec3 d00, d10, d01, d11; vec2 g;
      bicubicSetup(qd, uEmissiveSize, d00, d10, d01, d11, g);
      emi = mix(emi, BICUBIC(uEmissive).rgb, smoothMag);
    }
    float e = emi.r + emi.g + emi.b;
#if defined(CLOSEUP) && CLOSE_KIND == 3
    // molten channels close up: the blurred texel glow resolves into crisp, ragged margins with crusted rafts adrift
    float lavaK = uCloseKind == 3 && uCloseR2.w > 0.5 ? uClose * max(1.0 - smoothstep(0.00043, 0.00098, fpMin), midK * 0.6) : 0.0;
    if (lavaK > 0.0 && e > 0.003) {
      vec3 wq = n + noise3d(n * 150.0 + 3.0, fp * 150.0).yzw * 0.0012;
      float jag = noise3(wq * 190.0, fp * 190.0) * 0.6 + noise3(wq * 520.0 + 9.0, fp * 520.0) * 0.28 + noise3(wq * 1500.0, fp * 1500.0) * 0.12;
      float lv = log2(e + 1e-4) + jag * 1.8;
      float soft = 0.16 + clamp(fpMin / emiTexel, 0.0, 0.5);
      float core = smoothstep(-1.15 - soft, -1.15 + soft, lv);
      float c2 = fp * 230.0;
      vec4 raft = cell3(wq * 230.0 + noise3d(n * 120.0, fp * 120.0).yzw * 0.35 + uTime * 0.01, c2);
      float drift = smoothstep(0.0, 0.3, noise3(n * 90.0 + 21.0, fp * 90.0));                  // rafts gather in places
      float plate = smoothstep(0.14, 0.2 + c2, raft.y) * step(0.45, raft.z) * (1.0 - smoothstep(0.2, 0.5, c2)) * drift;
      // shear bands drawn out along the channel (across the gradient of the glow)
      vec3 ta = normalize(cross(n, vec3(0.31, 0.83, 0.47))), tb = cross(n, ta);
      float r_ = emiTexel * 2.5;
      vec3 ga = textureLod(uEmissive, normalize(qd + ta * r_), 1.5).rgb - textureLod(uEmissive, normalize(qd - ta * r_), 1.5).rgb;
      vec3 gb = textureLod(uEmissive, normalize(qd + tb * r_), 1.5).rgb - textureLod(uEmissive, normalize(qd - tb * r_), 1.5).rgb;
      vec2 gg = vec2(ga.r + ga.g, gb.r + gb.g);
      float cs = fp * 330.0 * 1.3, bands = 0.0;
      if (cAA(cs) > 0.0 && dot(gg, gg) > 1e-6) {
        vec3 acr = normalize(ta * gg.x + tb * gg.y);
        bands = smoothstep(0.1, 0.95, cPhasor(n * 330.0 + noise3d(n * 100.0, fp * 100.0).yzw * 0.2, acr * 1.3, uDetailSeed + 641u).x) * cAA(cs);
      }
      float shaped = mix(0.34, 1.16, core) * (1.0 - 0.72 * plate * core) * (1.0 - 0.4 * bands * core);
      emi *= mix(1.0, shaped, lavaK);
    }
#endif
    if (e > 0.0005) {
      float pulse = 1.0 + 0.16 * sin(uTime * 1.3 + noise3(n * 140.0, fp * 140.0) * 14.0) + 0.08 * sin(uTime * 2.9 + noise3(n * 410.0 + 3.0, fp * 410.0) * 19.0);
      // churning crust close up: dark plates split by bright seams, advected downhill
      float f = 2.2 / emiTexel, c = fp * f, w = 1.0 - smoothstep(0.22, 0.65, c);
      if (w > 0.0) {
        vec3 flow = slope * uTime * 0.02;
        vec4 a = cell3((n - flow * 0.02) * f + noise3d(n * f * 0.5, c * 0.5).yzw * 0.35 + uTime * 0.012, c);
        float seam = 1.0 - smoothstep(0.02, 0.22, a.y);
        float churn = saturate(0.55 + noise3(n * f * 2.3 + uTime * 0.05, c * 2.3) * 1.3);
        float pattern = mix(0.32 + 0.5 * churn, 2.6, seam);
        float hot = smoothstep(0.1, 1.2, e);
        emi *= mix(1.0, mix(pattern, 0.75 + churn * 0.55, hot * 0.5), w * 0.9);
      }
      // faint vents drown in daylight; whole lava worlds keep glowing
      col += emi * pulse * uNightGain.y * mix(1.0, uEmissiveDay, smoothstep(-0.08, 0.2, muS));
    }
    col += closeGlow * uNightGain.y * mix(1.0, uEmissiveDay, smoothstep(-0.08, 0.2, muS));
  }
#endif
#ifdef HAS_LIGHTS
  if (uHasLights > 0.5) {
    float night = (1.0 - smoothstep(-0.13, 0.09, muS)) + (1.0 - ecl) * 0.6;
    if (night > 0.001) {
      vec4 lt = textureGrad(uLights, qd, dpx, dpy);
      float lightTexel = 2.0 / uLightsSize, lightLod = lodForSize(fp, uLightsSize);
      if (smoothMag > 0.0) {
        // ragged, tentacled outlines instead of round magnified blobs
        float f = 1.1 / lightTexel;
        vec3 wob = noise3d(n * f * 0.38 + 7.0, fp * f * 0.38).yzw * 1.35 + noise3d(n * f + 61.0, fp * f).yzw * 0.7
                 + noise3d(n * f * 3.1 + 13.0, fp * f * 3.1).yzw * 0.4;
        vec3 ql = normalize(qd + (wob - n * dot(wob, n)) * lightTexel * 0.85 * smoothMag);
        vec3 d00, d10, d01, d11; vec2 g;
        bicubicSetup(ql, uLightsSize, d00, d10, d01, d11, g);
        lt.rgb = mix(lt.rgb, BICUBIC(uLights).rgb, smoothMag);
        lt.rgb *= mix(1.0, saturate(0.55 + noise3(n * f * 1.9 + 5.0, fp * f * 1.9) * 1.4) * 1.5, smoothMag);
      }
      // light pollution: the glow of whole urban regions
      vec3 halo = textureLod(uLights, qd, lightLod + 3.2).rgb;
      col += halo * uNightGain.x * 0.55 * saturate(night) * (1.0 - water * 0.7);
      if (smoothMag > 0.0 && water < 0.5) {
        // highways and country roads knit neighbouring settlements together
        float rw = 1.0 - smoothstep(0.12, 0.4, fp * 230.0);
        if (rw > 0.0) {
          // surrounding settlement density (a few offset coarse taps so no mip blocks show)
          float lr = lightLod + 3.1;
          vec3 o1 = normalize(cross(n, vec3(0.31, 0.83, 0.47))) * lightTexel * 7.0, o2 = cross(n, o1);
          vec3 region = 0.25 * (textureLod(uLights, qd, lr).rgb + textureLod(uLights, qd + o1, lr).rgb
            + textureLod(uLights, qd - o1 * 0.5 + o2 * 0.87, lr).rgb + textureLod(uLights, qd - o1 * 0.5 - o2 * 0.87, lr).rgb);
          float reg = dot(region, vec3(0.333));
          if (reg > 2e-5) {
            vec3 tint = region / reg;
            // highways between towns, a denser net of local roads close to the cities, beaded with lamps
            float routes = roadNet(n, 68.0, fp, 0.36, uDetailSeed + 3u);
            float local = smoothstep(0.006, 0.04, reg);
            if (local > 0.0) routes += 0.5 * local * roadNet(n, 175.0, fp, 0.34, uDetailSeed + 11u);
            float lamps = pow(cell3(n * 1100.0 + 13.0, fp * 1100.0).x, 7.0) * 6.0;
            float rural = pow(cell3(n * 640.0 + 29.0, fp * 640.0).x, 9.0) * 9.0;
            float lit = min(sqrt(reg) * 1.2, reg * 26.0);
            col += tint * (lit * routes * (0.3 + lamps) + reg * rural) * uNightGain.x * smoothMag * rw * saturate(night);
          }
        }
      }
      float e = lt.r + lt.g + lt.b;
      if (e > 0.0008) {
        float tex = cityTexture(qd, fp, e * 0.333);
        float pulse = 1.0 + uNightGain.w * (0.55 * sin(uTime * 1.1 + lt.a * 6.283 + noise3(n * 60.0, fp * 60.0) * 5.0) + 0.2 * sin(uTime * 2.7 + lt.a * 31.0));
        col += lt.rgb * tex * pulse * uNightGain.x * 3.2 * saturate(night) * (1.0 - water * 0.6);
      }
    }
  }
#endif
  oSurf = vec4(col, cov);
  oGeo = vec4(tHit, r, 0.0, 0.0);
}
`;

  // ======================================================================================================= composite
  const COMPOSITE_FS = `
#include "frame"
#include "common"
#include "hash"
#include "intersect"
#include "dither"
#include "terra-atmo-limb"
#include "terra-noise3"
#include "terra-ring"
#include "terra-eclipse"
#include "terra-cloudfield"
#ifdef GIANT
#include "terra-giant"
#endif

uniform sampler2D uSurf, uGeo;
uniform samplerCube uLights, uEmissive;
uniform vec3 uSunObj;
uniform int uAtmoSteps, uCloudSteps;
uniform float uTop, uAerial, uHasLights, uHasEmissive;
uniform vec3 uLimbArt;         // x limb brightening, y aerial perspective reached at the limb, z extra forward scattering
uniform float uSkySoft;        // 1 over a bright sky (a great cloud): the air lets it through more evenly than physics would
uniform vec3 uCloudColor, uHighColor;
uniform vec2 uCloudStyle;      // x brightness, y 1 for a planet wide overcast deck
uniform float uCloseCloud;
uniform samplerCube uCloudTint;                 // colour per cloud system: r secondary, g dark, b glow, a high secondary
uniform vec3 uCloudColor2, uCloudDark;
uniform vec4 uCloudGlow;       // rgb glow radiance, a share of it visible on the day side
uniform float uHasTint;
uniform vec4 uNightGain;       // city lights, emissive glow, ambient, pulse
uniform vec4 uLightning;       // rgb colour * intensity, a: rate
uniform float uGlowScatter, uAmbientCloud;
layout(location = 0) out vec4 oL;
layout(location = 1) out vec4 oT;

struct Layer { vec3 L; float T; float t; };

float cloudReflect(float tau, float mu) {   // delta-Eddington two stream, conservative scattering, g = 0.85
  const float g = 0.85;
  mu = max(mu, 0.07);
  return ((1.0 - g) * tau + (2.0 / 3.0 - mu) * (1.0 - exp(-(1.0 - g * g) * tau / mu))) / (4.0 / 3.0 + (1.0 - g) * tau);
}
float hgPhase(float c, float g) { float k = 1.0 + g * g - 2.0 * g * c; return (1.0 - g * g) / (4.0 * PI * k * sqrt(k)); }

// flickering flashes inside storm cells on the night side
vec3 lightningGlow(vec3 q, float storm, float fp) {
  if (uLightning.a <= 0.0 || storm < 0.08) return vec3(0.0);
  vec3 p = q * 30.0;
  ivec3 base = ivec3(floor(p - 0.5));
  float acc = 0.0, n1 = noise3(q * 190.0, fp * 190.0);     // the cloud scatters each flash into an uneven blot
  for (int k = uZero; k < 8; k++) {
    ivec3 c = base + ivec3(k & 1, (k >> 1) & 1, k >> 2);
    vec3 h = hash3(c, 0x9d1u);
    float T = mix(0.7, 2.8, h.x);
    float ph = uTime / T + h.y;
    float cycle = floor(ph);
    vec3 h2 = hash3(c + ivec3(int(cycle)) * ivec3(7, 13, 3), 0x3c5u);
    if (h2.x > min(uLightning.a * 0.24 * storm, 0.36)) continue;
    float tau = fract(ph) * T;
    // a few return strokes 40 to 90 ms apart, then the cloud glows on for a moment
    float t1 = 0.05 + h2.y * 0.1, t2 = t1 + 0.06 + h2.z * 0.06, t3 = t2 + 0.1;
    float env = exp(-tau / 0.06) + step(t1, tau) * exp(-(tau - t1) / 0.05) * 0.8 + step(t2, tau) * exp(-(tau - t2) / 0.07)
              + step(t3, tau) * exp(-(tau - t3) / 0.16) * 0.45 + exp(-tau / 0.4) * 0.14;
    vec3 jit = (vec3(h2.z, h.z, h2.y) - 0.5) * 0.45;
    vec3 d = p - (vec3(c) + 0.5 + (h - 0.5) * 0.5 + jit);
    float rr = 0.004 + h2.z * h2.z * h2.z * 0.1;
    // drawn out along its own direction: an ellipse about twice as long as wide.  (The direction was not normalised,
    // so along it the falloff could vanish and the flash ran on until the 2x2x2 cell search cut it off, leaving a
    // flat white wedge with straight edges.)
    float along = dot(d, normalize(h2 - 0.5 + 1e-4));
    float d2 = max(dot(d, d) - along * along * 0.75, 0.0) * exp(n1 * 2.6);
    // every flash fades out within half a cell: flashes outside the search are at least 0.525 cells away
    float win = 1.0 - smoothstep(0.3, 0.5, length(d));
    acc += env * win * (0.2 + 1.1 * h.z * h.z) * (0.75 * exp(-d2 / rr) + 0.34 * exp(-dot(d, d) * exp(n1) / (rr * 10.0)));
  }
  if (acc <= 0.0) return vec3(0.0);
  float detail = 0.4 + 1.2 * saturate(0.5 + n1 * 1.2 + noise3(q * 610.0, fp * 610.0) * 0.7);
  return uLightning.rgb * acc * detail * min(storm * 1.5, 1.0) * 2.6;
}

// light leaving a cloud sample at p toward the camera (radiance before opacity)
vec3 cloudLight(vec3 p, vec3 q, vec3 rd, vec4 c, float tau, float hc, float fp, vec3 eddy, bool selfShadow, float relief, vec3 tint) {
  float r = length(p);
  vec3 n = p / r, L = uSunObj;
  float muS = dot(n, L);
  float muH = -sqrt(max(1.0 - 1.0 / (r * r), 0.0));
  float muSoft = saturate((muS - muH) / (1.0 - muH));
  vec3 sunT = atmoDaylight(atmoSunT(r, muS), muS) * eclipseVisibility(p, L) * ringShadow(p, L, 0.012);
#ifdef GIANT
  sunT *= giantSunT(p, L);
#endif
  float self = 1.0;
  if (selfShadow && muSoft < 0.75 && max(sunT.r, sunT.g) > 1e-4) {
    // optical depth toward the sun through neighbouring towers
    float occ = 0.0;
    for (int k = uZero; k < 3; k++) {
      float s = uCloudGeom.y * (k == 0 ? 0.35 : (k == 1 ? 1.0 : 2.6));
      vec3 ps = p + L * s; float rs = length(ps);
      vec3 qs = normalize(spinY(ps / rs, uCloudAnim.x) + eddy);
      float w = k == 0 ? 0.8 : (k == 1 ? 1.4 : 2.4);
      occ += cloudDensity(cloudTexel(qs, cloudLod(max(fp, s * 0.14))), rs, qs * rs, 1.0) * w;
    }
    self = 0.42 + 0.58 * exp(-occ * 0.95);
  }
  float refl = min(cloudReflect(tau, max(muSoft, 0.1)) * 1.95, 1.4) * uCloudStyle.x;
  vec3 direct = uSunColor * sunT * refl * pow(muSoft, 0.82) * self * relief * mix(0.72, 1.0, smoothstep(0.05, 0.65, hc));
  vec3 amb = atmoSkyIrradiance(r, muS) * uSunColor * (0.55 + 0.45 * hc) * min(refl + 0.35, 1.0)
           + uSunColor * sunT * saturate(muSoft * 1.2) * 0.035;
  // forward scattering: thin edges glow when seen against the light
  float ct = dot(rd, L);
  vec3 silver = uSunColor * sunT * (hgPhase(ct, 0.62) * 0.9 + hgPhase(ct, 0.88) * 0.12) * exp(-tau / 9.0) * smoothstep(-0.2, 0.25, muS) * smoothstep(0.0, 1.5, tau);
  vec3 col = tint * (direct + amb) + silver * mix(vec3(1.0), tint, 0.5);
#ifdef GIANT
  {
    float muG = dot(n, uGiantA.xyz);
    vec3 Eg = uGiantColor * giantAirT(r, muG);
    col += tint * (Eg * giantWrap(muG, uGiantA.w) * min(refl, 1.0) * relief * 0.9 + atmoSkyIrradiance(r, muG) * uGiantColor * (0.55 + 0.45 * hc) * min(refl + 0.35, 1.0));
  }
#endif
  float night = (1.0 - smoothstep(-0.14, 0.1, muS));
  if (night > 0.0) {
    if (uHasLights > 0.5) col += textureLod(uLights, n, 4.6).rgb * uNightGain.x * night * 0.7 * (1.0 - exp(-tau * 0.12)) * vec3(1.0, 0.85, 0.7);
    col += tint * uAmbientCloud * night * relief * (0.55 + 0.45 * hc);
    col += lightningGlow(q, c.b, fp) * night * (1.0 - exp(-tau * 0.25));
  }
  if (uHasEmissive > 0.5) col += textureLod(uEmissive, n, 4.0).rgb * uNightGain.y * 0.3 * (1.0 - exp(-tau * 0.1)) * tint;
  return col;
}

// the tint cube follows the same storm rotation as the densities
vec4 cloudTintAt(vec3 q, float lod) {
  for (int i = 0; i < uStormCount; i++) {
    if (dot(q, uStorm[i].xyz) <= uStormSpin[i].w) continue;
    float d = length(q - uStorm[i].xyz) / uStorm[i].w;
    float k = exp(-d * 1.1) * (1.0 - smoothstep(1.4, 2.3, d));
    return mix(textureLod(uCloudTint, rotateAxis(q, uStorm[i].xyz, uStormSpin[i].y * k), lod),
               textureLod(uCloudTint, rotateAxis(q, uStorm[i].xyz, uStormSpin[i].x * k), lod), uStormSpin[i].z);
  }
  return textureLod(uCloudTint, q, lod);
}

// the low / mid cloud slab: march the density, then light the representative sample
Layer cloudSlab(vec3 ro, vec3 rd, float ta, float tb, float pa, float xi) {
  Layer res = Layer(vec3(0.0), 1.0, ta);
  float len = tb - ta;
  if (len <= 1e-6) return res;
  vec3 qm = spinY(normalize(ro + rd * (0.5 * (ta + tb))), uCloudAnim.x);
  vec3 eddy = cloudEddy(qm);
  if (len < uCloudGeom.y * 4.0) {
    // near vertical rays through clear sky leave early: nothing within reach of the segment
    float reach = max(len * 0.6, ta * pa);
    if (cloudTexel(normalize(qm + eddy), cloudLod(reach) + 1.2).r < 0.0035) return res;
  }
  float stepWant = max(pa * ta * 1.5, uCloudGeom.y * 0.16);
  int n = int(clamp(len / stepWant + 1.0 + fract(xi + 0.5), 3.0, float(uCloudSteps)));   // dithered, to avoid rings
  float dt = len / float(n);
  float sigma = 17.0 / uCloudGeom.y * uCloudOpt.x;
  float Tr = 1.0, wsum = 0.0, tw = 0.0, hw = 0.0;
  for (int i = 0; i < n; i++) {
    float t = ta + (float(i) + xi) * dt;
    vec3 p = ro + rd * t; float r = length(p);
    vec3 q = normalize(spinY(p / r, uCloudAnim.x) + eddy);
    float fp = t * pa / r;
    vec4 c = cloudTexel(q, cloudLod(fp));
    float d = cloudDensity(c, r, q * r, fp);
    if (d <= 1e-4) continue;
    float a = 1.0 - exp(-d * sigma * dt);
    float k = Tr * a;
    wsum += k; tw += k * t; hw += k * saturate((r - uCloudGeom.x) / max(cloudThickness(c.r, c.a), 1e-5));
    Tr *= 1.0 - a;
    if (Tr < 0.015) break;
  }
  if (wsum <= 2e-4) return res;
  float tc = tw / wsum, hc = hw / wsum;
  float opacity = 1.0 - Tr;
  vec3 p = ro + rd * tc; float r = length(p);
  vec3 q = normalize(spinY(p / r, uCloudAnim.x) + eddy);
  float fp = tc * pa / r;
  vec4 c = cloudTexel(q, cloudLod(fp));
  float cov = c.r, relief = 1.0;
  float w = uCloudOpt.w * (1.0 - smoothstep(0.1, 0.45, fp * 330.0));
  if (w > 0.0) {
    // lumps: billow tops catch the light, their far sides and the crevices between them fall into shade
    vec3 warp = cloudWarp(q * r, fp);
    vec3 pc = (q * r + warp * 0.0019) * 330.0;
    vec4 a = cell3(pc, fp * 330.0);
    vec3 n = p / r, tl = uSunObj - n * dot(uSunObj, n);
    tl = spinY(tl / max(length(tl), 1e-3), uCloudAnim.x);
    float h0 = a.r * 0.6 + noise3(pc * 1.7, fp * 560.0) * 0.5, h1 = cell3(pc + tl * 0.45, fp * 330.0).r * 0.6 + noise3((pc + tl * 0.45) * 1.7, fp * 560.0) * 0.5;
    float muS = saturate(dot(n, uSunObj));
    relief = 1.0 + w * (clamp((h0 - h1) * 0.85, -0.2, 0.24) * saturate(muS * 2.2) * (1.0 - muS * 0.55) + (a.r - 0.45) * 0.12 + warp.x * 0.16);
    cov = max(saturate(cov + ((a.r - 0.42) * 0.25 + warp.x * 0.3) * w * (1.0 - cov * 0.6)), cloudVeil(c.r));
  }
  // close range: thin and ragged cloud breaks up into individual puffs, lit on their sunward sides
  float w2 = uCloseCloud * uCloudOpt.w * (1.0 - smoothstep(0.18, 0.46, fp * 1100.0));
  if (w2 > 0.0 && cov > 0.01 && uCloudStyle.y < 0.5) {
    vec3 pf = (q * r + noise3d(q * r * 420.0, fp * 420.0).yzw * 0.0006) * 1100.0;
    vec3 n = p / r, tl = uSunObj - n * dot(uSunObj, n);
    tl = spinY(tl / max(length(tl), 1e-3), uCloudAnim.x);
    float puff = noise3(pf * 0.62, fp * 680.0) * 0.62 + noise3(pf * 1.45 + 7.0, fp * 1600.0) * 0.4;
    float sunward = noise3((pf + tl * 0.55) * 0.62, fp * 680.0) * 0.62 + noise3((pf + tl * 0.55) * 1.45 + 7.0, fp * 1600.0) * 0.4;
    float edge = saturate(cov * (1.0 - cov) * 3.2);
    cov = saturate(cov + puff * 0.42 * edge * w2);
    relief *= 1.0 + clamp((puff - sunward) * 0.16, -0.06, 0.07) * w2 * smoothstep(0.05, 0.4, cov) * saturate(dot(n, uSunObj) * 2.0);
  }
  float tau = uCloudOpt.y * pow(max(cov, 0.03), 1.45);
  vec3 tint = uCloudColor * mix(1.0, 0.86, c.b * smoothstep(0.6, 1.0, cov));
  if (uCloudStyle.y > 0.5) {
    // Venus-like deck: the baked bands and Y shaped shadows show as tonal structure, darkened toward the limb
    float detail = fbm3(vec3(q.x * 9.0, q.y * 34.0, q.z * 9.0) + noise3d(q * 14.0, fp * 14.0).yzw * 0.6, 4, fp * 34.0);
    float tone = smoothstep(0.42, 0.95, cov + detail * 0.22);
    tint = mix(uHighColor * vec3(0.66, 0.55, 0.38), uCloudColor, tone);
    relief *= mix(0.66, 1.0, pow(saturate(abs(dot(p / r, rd))), 0.45));
  }
  vec4 species = uHasTint > 0.5 ? cloudTintAt(q, cloudLod(fp)) : vec4(0.0);
  tint = mix(mix(tint, uCloudColor2, species.r), uCloudDark, species.g);
  vec3 col = cloudLight(p, q, rd, c, tau, hc, fp, eddy, true, relief, tint);
  if (species.b > 0.002) {
    // clouds shining by themselves or lit from below: strongest on the night side, textured by the deck
    float night = 1.0 - smoothstep(-0.16, 0.22, dot(p / r, uSunObj));
    col += uCloudGlow.rgb * species.b * (1.0 - exp(-tau * 0.14)) * mix(uCloudGlow.a, 1.0, night) * (0.55 + 0.9 * cov * hc) * relief;
  }
  res.L = col * opacity; res.T = 1.0 - opacity * mix(0.92, 1.0, smoothstep(3.0, 14.0, tau)); res.t = tc;
  return res;
}

// thin high cirrus / haze sheet
Layer cloudSheet(vec3 ro, vec3 rd, float t, float pa) {
  Layer res = Layer(vec3(0.0), 1.0, t);
  vec3 p = ro + rd * t; float r = length(p); vec3 n = p / r;
  float muV = abs(dot(n, rd));
  float fp = t * pa / r / max(sqrt(muV), 0.3);
  vec3 q = spinY(n, uCloudAnim.y);
  q = normalize(q + cloudEddy(q) * 1.4);
  vec4 c = cloudTexel(q, cloudLod(fp));
  float g = c.g;
  if (g <= 0.003) return res;
  float w = uCloudOpt.w * (1.0 - smoothstep(0.2, 0.6, fp * 420.0));
  if (w > 0.0) {
    // fibres drawn along the cirrus itself: plain noise averaged along the streak (across the gradient of the baked high
    // layer, read a level blurrier), so they bend with the baked flow and cannot fold into whorls the way a stretched,
    // warped domain does.  Where the layer has no clear direction the average shrinks to a point and the fibres fade
    float lg = cloudLod(fp) + 1.0, hg = uCubeTexel * exp2(lg);
    vec3 east = normalize(vec3(q.z, 0.0, -q.x) + vec3(1e-4, 0.0, 0.0)), north = cross(q, east);
    float g0 = 0.0, ge = 0.0, gn = 0.0;
    for (int k = uZero; k < 3; k++) {       // one call site for the three reads
      float v = cloudTexel(k == 0 ? q : normalize(q + (k == 1 ? east : north) * hg), lg).g;
      if (k == 0) g0 = v; else if (k == 1) ge = v; else gn = v;
    }
    vec3 grad = east * (ge - g0) + north * (gn - g0);
    vec3 along = cross(q, grad) / max(length(grad), 0.04);     // unit along a clear streak, shorter where there is none
    float f1 = 0.0, f2 = 0.0;
    for (int k = -2; k <= 2; k++) f1 += noise3(q * 420.0 + along * (float(k) * 0.65), fp * 420.0);
    for (int k = -1; k <= 1; k++) f2 += noise3(q * 1150.0 + along * (float(k) * 0.7) + 1.7, fp * 1150.0);
    g = saturate(g * (1.0 + (f1 * 0.2 + f2 * 0.17) * 0.55 * w * length(along)));
  }
  float tau = uCloudOpt.z * g * g;
  float opacity = (1.0 - exp(-tau / max(muV, 0.16))) * uCloudOpt.x;
  vec3 L = uSunObj;
  float muS = dot(n, L), muH = -sqrt(max(1.0 - 1.0 / (r * r), 0.0));
  float muSoft = saturate((muS - muH) / (1.0 - muH));
  vec3 sunT = atmoDaylight(atmoSunT(r, muS), muS) * eclipseVisibility(p, L) * ringShadow(p, L, 0.012);
#ifdef GIANT
  sunT *= giantSunT(p, L);
#endif
  float ct = dot(rd, L);
  vec3 direct = uSunColor * sunT * (pow(muSoft, 0.7) * 0.84 + (hgPhase(ct, 0.7) * 1.1 + hgPhase(ct, -0.2) * 0.2) * smoothstep(-0.2, 0.2, muS) * 0.55);
  vec3 amb = atmoSkyIrradiance(r, muS) * uSunColor;
  vec3 high = uHasTint > 0.5 ? mix(uHighColor, uCloudColor2, cloudTintAt(q, cloudLod(fp)).a) : uHighColor;
  vec3 col = high * (direct + amb) + high * uAmbientCloud * (1.0 - smoothstep(-0.14, 0.1, muS));
#ifdef GIANT
  {
    float muG = dot(n, uGiantA.xyz);
    col += high * (uGiantColor * giantAirT(r, muG) * giantWrap(muG, uGiantA.w) * 0.8 + atmoSkyIrradiance(r, muG) * uGiantColor);
  }
#endif
  res.L = col * opacity; res.T = 1.0 - opacity * 0.92; res.t = t;
  return res;
}

void main() {
  ivec2 pix = ivec2(gl_FragCoord.xy);
  vec3 ro = uWorldToObj * uCamPos;
  vec3 rd = uWorldToObj * cameraRay(gl_FragCoord.xy);
  float pa = pixelAngle();
  vec4 surf = texelFetch(uSurf, pix, 0);
  float tS = texelFetch(uGeo, pix, 0).x;
  oL = vec4(0.0); oT = vec4(1.0);
  vec2 shell = raySphere(ro, rd, uTop);
#ifdef GIANT
  if (uBodyOccCount > 0 && shell.x <= shell.y && shell.y > 0.0 && bodyInFront(ro, rd, max(shell.x, 0.0))) return;   // a nearer body stands there
#endif
  bool onSurface = surf.a > 0.0 && tS > 0.0;
  if (shell.x > shell.y || shell.y <= 0.0) { if (onSurface) { oL = vec4(surf.rgb * surf.a, 1.0); oT = vec4(vec3(1.0 - surf.a), 1.0); } return; }
  float t0 = max(shell.x, 0.0), t1 = shell.y;
  bool solid = onSurface && surf.a > 0.5;
  if (solid) t1 = max(tS, t0);
  float xi = fract(ign(gl_FragCoord.xy) + float(uAccum) * 0.6180340);

  // ----------------------------------------------------------------------------------------------- cloud layers
  Layer layers[4];
  int nl = 0;
  if (uCloudOpt.x > 0.0) {
    float Rlo = uCloudGeom.x - uCloudGeom.y * 0.14, Rhi = uCloudGeom.x + uCloudGeom.y * 1.1;
    vec2 o = raySphere(ro, rd, Rhi), i = raySphere(ro, rd, Rlo);
    if (o.x <= o.y && o.y > 0.0) {
      float a = max(o.x, 0.0);
      bool through = i.x <= i.y && i.y > 0.0;
      float b = min(through && i.x > 0.0 ? i.x : o.y, t1);
      // the near and the far crossing of the slab, then of the sheet: one call site each, in a loop (uZero keeps it one). A
      // second call copies the whole routine into the program, and slow shader compilers (Direct3D's) pay for every copy.
      // The loops fill plain variables: those compilers handle writes into the layer array badly inside a loop.
      Layer near = Layer(vec3(0.0), 1.0, 0.0), far = near;
      bool hasNear = false, hasFar = false;
      for (int k = uZero; k < 2; k++) {
        float sa = k == 0 ? a : max(i.y, a), sb = k == 0 ? b : min(o.y, t1);
        if (k == 0 ? b > a : through && sa < sb) {
          Layer l = cloudSlab(ro, rd, sa, sb, pa, xi);
          if (l.T < 0.9995) { if (k == 0) { near = l; hasNear = true; } else { far = l; hasFar = true; } }
        }
      }
      if (hasNear) layers[nl++] = near;
      if (hasFar) layers[nl++] = far;
    }
    vec2 h = raySphere(ro, rd, uCloudGeom.z);
    if (h.x <= h.y) {
      Layer near = Layer(vec3(0.0), 1.0, 0.0), far = near;
      bool hasNear = false, hasFar = false;
      for (int k = uZero; k < 2; k++) {
        float t = k == 0 ? h.x : h.y;
        if (t > t0 && t < t1) {
          Layer l = cloudSheet(ro, rd, t, pa);
          if (l.T < 0.9995) { if (k == 0) { near = l; hasNear = true; } else { far = l; hasFar = true; } }
        }
      }
      if (hasNear) layers[nl++] = near;       // at most two slab and two sheet layers: always room
      if (hasFar) layers[nl++] = far;
    }
    for (int a = 1; a < nl; a++) for (int b = a; b > 0; b--) if (layers[b].t < layers[b - 1].t) { Layer tmp = layers[b]; layers[b] = layers[b - 1]; layers[b - 1] = tmp; }
  }

  // -------------------------------------------------------------------------------------- atmosphere with layers
  vec3 Lair = vec3(0.0), Lobj = vec3(0.0), Lglow = vec3(0.0), T = vec3(1.0);
  int next = 0;
  if (uAtmoOn > 0.5) {
    vec2 at = raySphere(ro, rd, uAtmoRt);
    float a0 = max(t0, at.x), a1 = min(t1, at.y);
    if (at.x <= at.y && a1 > a0) {
      float tc = clamp(-dot(ro, rd), a0, a1), la = tc - a0, lb = a1 - tc;
      // fewer samples where the answer is smooth: rays ending on the ground, and rays passing high above it
      float path = (a1 - a0) / sqrt(8.0 * (uAtmoRt - 1.0));
      float graze = length(ro + rd * tc) - 1.0;
      float want = solid ? mix(0.36, 0.7, saturate(path * 1.3 - 0.15)) : mix(0.86, 0.42, saturate(graze / (uAtmoRt - 1.0) * 1.7 - 0.3));
      // dithered rounding: a plain round changed the count in rings around the view centre, each ring a visible step
      float pick = fract(ign(gl_FragCoord.xy + vec2(47.0, 17.0)) + float(uAccum) * 0.7548776662);
      int steps = max(int(float(uAtmoSteps) * want + pick), 6);
      int na = atmoSplit(steps, la, lb);
      vec3 ph[ATMO_NL]; atmoPhases(dot(rd, uSunObj), ph);
      // a sharper forward lobe for the particles: air seen against the light blazes
      float lobe = uLimbArt.z * hgPhase(dot(rd, uSunObj), 0.86) * 0.35;
      for (int j = 1; j < ATMO_NL; j++) if (j < uAtmoLayers) ph[j] += lobe;
      bool shadows = uOccluderCount > 0 || uRingGeom.z > 0.0;
#ifdef GIANT
      shadows = shadows || uGiantSun.y > 0.5;
      vec3 phg[ATMO_NL]; atmoPhases(dot(rd, uGiantA.xyz), phg);
#endif
      for (int k = 0; k < steps; k++) {
        float e0, e1; atmoInterval(k, steps, na, tc, la, lb, e0, e1);
        float dt = e1 - e0;
        float ts = e0 + xi * dt;
        vec3 p = ro + rd * ts; float r = length(p), muS = dot(p, uSunObj) / r;
        vec3 sca, ext, scaPh; atmoCoefficients(r - uAtmoRg, ph, sca, ext, scaPh);
        vec3 vis = atmoSunT(r, muS);
        float occ = 1.0;
        if (shadows) { occ = eclipseVisibility(p, uSunObj) * ringShadow(p, uSunObj, 0.02); vis *= occ; }
#ifdef GIANT
        { vec3 gs = giantSunT(p, uSunObj); vis *= gs; occ *= max(gs.r, max(gs.g, gs.b)); }
#endif
        vec3 S = atmoTwilight(muS, sca * occ, scaPh * vis + sca * atmoMultiScatter(r, muS) * (0.3 + 0.7 * occ));
#ifdef GIANT
        {
          // the giant lights the air too: its own single scattering and its share of the multiple scattering
          float muG = dot(p, uGiantA.xyz) / r;
          vec3 scG, extG, scaPhG; atmoCoefficients(r - uAtmoRg, phg, scG, extG, scaPhG);
          S += uGiantRatio * (scaPhG * giantAirT(r, muG) + sca * atmoMultiScatter(r, muG) * 0.8);
        }
#endif
        vec3 emit = vec3(0.0);
        if (uGlowScatter > 0.0) emit += sca * textureLod(uEmissive, p / r, 5.0).rgb * uGlowScatter * exp(-max(r - 1.0, 0.0) * 70.0);
        float from = 0.0;
        for (int guard = 0; guard < 4; guard++) {
          if (next >= nl || layers[next].t >= e1) break;
          float f = clamp((layers[next].t - e0) / max(dt, 1e-7), from, 1.0);
          float d = (f - from) * dt;
          vec3 st = exp(-ext * d);
          Lair += T * S * (1.0 - st) / max(ext, vec3(1e-6)); Lglow += T * emit * d; T *= st;
          Lobj += T * layers[next].L; T *= layers[next].T;
          from = f; next++;
        }
        float d = (1.0 - from) * dt;
        vec3 st = exp(-ext * d);
        Lair += T * S * (1.0 - st) / max(ext, vec3(1e-6)); Lglow += T * emit * d; T *= st;
      }
    }
  }
  for (int guard = 0; guard < 4; guard++) {
    if (next >= nl) break;
    Lobj += T * layers[next].L; T *= layers[next].T; next++;
  }
  Lair *= PI * uSunColor;
  // art directed aerial perspective: little haze over the middle of the disc keeps the surface crisp, and it deepens
  // toward the limb, where the air also brightens
  float onDisc = surf.a;
  AtmoLimb limb = atmoLimb(ro, rd, uSunObj, onDisc > 0.5, uSunColor);
#ifdef GIANT
  {
    // the limb glows with the star's light unless the giant has hidden it, and with the giant's own light
    vec3 pc = ro + rd * max(-dot(ro, rd), 0.0);
    vec3 gsl = giantSunT(pc, uSunObj);
    // the airglow shines on its own (no light needed): it is neither dimmed with the star nor added a second time with the giant's light
    vec3 air = atmoLimb(ro, rd, uSunObj, onDisc > 0.5, vec3(0.0)).glow;
    limb.glow = (limb.glow - air) * gsl + air; limb.veil *= gsl; limb.veilK *= max(gsl.r, max(gsl.g, gsl.b));
    AtmoLimb lg0 = atmoLimb(ro, rd, uGiantA.xyz, onDisc > 0.5, vec3(0.0));
    AtmoLimb lg = atmoLimb(ro, rd, uGiantA.xyz, onDisc > 0.5, uGiantColor);
    limb.glow += lg.glow - lg0.glow; limb.veil += lg.veil;
  }
#endif
  float edge = 1.0 - limb.muV;
  float aerial = mix(uAerial, uLimbArt.y, edge * edge);
  if (solid) {
    // and along the terminator, where the long reddened and blue paths are the whole point
    float x = (dot(normalize(ro + rd * tS), uSunObj) - 0.05) / 0.12;
    aerial = mix(aerial, max(aerial, 0.56), exp(-x * x));
  }
  Lair *= mix(1.0, aerial, onDisc) * mix(1.0, uLimbArt.x, edge * edge * edge);
  Lair = atmoLimbTint(Lair, vec4(limb.tint.rgb, limb.tint.a * (1.0 - onDisc)));
  vec3 Tsurf = pow(T, vec3(mix(1.0, aerial, onDisc)));
  vec3 L = atmoShoulder((Lair + Lobj + Tsurf * surf.rgb * surf.a) * (1.0 - limb.veilK) + limb.veil + limb.glow, limb.back) + Lglow;
  // what of the sky behind comes through.  Along the night limb the densest air and the clouds seen edge-on are nearly opaque
  // and unlit: over a bright sky they draw a black ring round the world, and the air a red one outside it.  There the sky is let
  // through more evenly (the disc itself covers it as before).  A pixel on the very edge of the disc also shows sky past the
  // ground, through the whole of the air and clouds and not only the near half.
  vec3 Tsky = T;
  if (uSkySoft > 0.0) Tsky = mix(solid ? T * T : T, vec3(1.0), 0.65 * uSkySoft);
  vec3 Tout = Tsky * (1.0 - surf.a) * (1.0 - limb.veilK);
  oL = vec4(max(L, vec3(0.0)), 1.0);
  oT = vec4(clamp(Tout, 0.0, 1.0), 1.0);
}
`;

  // ========================================================================================================== aurora
  const AURORA_FS = `
#include "frame"
#include "common"
#include "intersect"
#include "dither"
#include "terra-noise3"
uniform vec3 uMagAxis, uMidnight, uSunObj;
uniform vec4 uAurora;          // intensity, oval colatitude, width scale, speed
uniform vec3 uAurColor1, uAurColor2, uAurColor3;
uniform int uAurSteps;
out vec4 o;
const float R0 = 1.014, R1 = 1.075;
vec3 auroraAt(vec3 p, float fp) {
  float r = length(p); vec3 n = p / r;
  float c = dot(n, uMagAxis), s = sign(c);
  vec3 u = n - uMagAxis * c; float su = length(u);
  // field lines lean away from the pole with height
  float colat = asin(clamp(su * sqrt(R0 / r), 0.0, 1.0));
  float th0 = uAurora.y;
  if (abs(colat - th0) > 0.2 || su < 1e-4) return vec3(0.0);
  vec3 side = cross(uMagAxis, uMidnight);
  float cx = dot(u, uMidnight) / su, cy = dot(u, side) / su;
  float t = uTime * uAurora.w;
  vec3 ring = vec3(cx, cy, s * 2.3);
  float centre = th0 + 0.045 * cx - 0.015 * cy * cy;
  float m1 = noise3(ring * 2.6 + vec3(0.0, 0.0, t * 0.02), 0.0), m2 = noise3(ring * 8.0 - vec3(t * 0.035, 0.0, 0.0), 0.0);
  float h = (r - R0) / (R1 - R0);
  float W = uAurora.z;
  float arcs = 0.0;
  for (int k = 0; k < 3; k++) {
    float off = (float(k) - 1.0) * 0.036 * W;
    float fold = noise3(ring * (13.0 + 6.0 * float(k)) + vec3(t * 0.05 * (k == 1 ? -1.0 : 1.0), float(k) * 5.0, 0.0), 0.0);
    float d = (colat - centre - off - m1 * 0.055 - m2 * 0.022 - fold * 0.009) / ((k == 1 ? 0.0065 : 0.0045) * W + fp);
    float gate = smoothstep(-0.25, 0.3, noise3(ring * 3.4 + vec3(float(k) * 9.0, t * 0.015, 0.0), 0.0) + (k == 1 ? 0.2 : 0.0));
    arcs += exp(-d * d) * gate * (k == 1 ? 1.0 : 0.6);
  }
  float diffuse = exp(-sqf((colat - centre - m1 * 0.04) / (0.05 * W))) * 0.12;
  // vertical rays: noise along the oval only, so they stand along the field lines
  vec3 rp = vec3(cx * 90.0, cy * 90.0, s * 30.0 + colat * 60.0);
  float ray = noise3(rp + vec3(0.0, 0.0, t * 0.35), fp * 90.0) + 0.6 * noise3(rp * 2.7 - vec3(t * 0.6, 0.0, 0.0), fp * 243.0);
  float rays = 0.25 + 1.6 * pow(saturate(0.5 + ray * 0.9), 2.5);
  float mlt = mix(0.3, 1.0, smoothstep(-0.7, 0.8, cx));
  float green = smoothstep(0.0, 0.05, h) * exp(-max(h - 0.05, 0.0) * 6.5);
  float red = exp(-sqf((h - 0.55) / 0.26)) * 0.13;
  float fringe = exp(-sqf((h - 0.028) / 0.022)) * 0.35;
  vec3 e = uAurColor1 * green * (arcs * rays + diffuse) + uAurColor2 * red * (arcs * (0.6 + 0.4 * rays) + diffuse * 1.6) + uAurColor3 * fringe * arcs * rays;
  return e * mlt;
}
void main() {
  vec3 ro = uWorldToObj * uCamPos, rd = uWorldToObj * cameraRay(gl_FragCoord.xy);
  float pa = pixelAngle();
  vec2 outer = raySphere(ro, rd, R1);
  if (outer.x > outer.y || outer.y <= 0.0) discard;
  vec2 ground = raySphere(ro, rd, 1.001);
  float tEnd = ground.x <= ground.y && ground.x > 0.0 ? ground.x : outer.y;
  vec2 inner = raySphere(ro, rd, R0);
  vec2 seg0 = vec2(max(outer.x, 0.0), inner.x <= inner.y && inner.x > 0.0 ? min(inner.x, tEnd) : tEnd);
  vec2 seg1 = inner.x <= inner.y && inner.y < tEnd ? vec2(max(inner.y, 0.0), tEnd) : vec2(1.0, 0.0);
  float xi = fract(ign(gl_FragCoord.xy) + float(uAccum) * 0.6180340);
  vec3 acc = vec3(0.0);
  for (int s = 0; s < 2; s++) {
    vec2 seg = s == 0 ? seg0 : seg1;
    float len = seg.y - seg.x;
    if (len <= 0.0) continue;
    // reject segments that never come near either oval
    vec3 a = normalize(ro + rd * seg.x), m = normalize(ro + rd * (seg.x + 0.5 * len)), b = normalize(ro + rd * seg.y);
    float ca = max(max(abs(dot(a, uMagAxis)), abs(dot(b, uMagAxis))), abs(dot(m, uMagAxis)));
    if (ca < cos(uAurora.y + 0.3 + len * 0.3)) continue;
    int n = int(clamp(len / 0.0022, 6.0, float(uAurSteps)));
    float dt = len / float(n);
    for (int i = 0; i < n; i++) {
      float t = seg.x + (float(i) + xi) * dt;
      vec3 p = ro + rd * t;
      float day = dot(normalize(p), uSunObj);
      acc += auroraAt(p, max(t * pa, dt * 0.25)) * dt * (0.12 + 0.88 * (1.0 - smoothstep(-0.2, 0.2, day)));
    }
  }
  o = vec4(acc * uAurora.x * 13.0, 1.0);
}
`;

  const COPY_FS = `
uniform sampler2D uTex;
out vec4 o;
void main() { o = vec4(texelFetch(uTex, ivec2(gl_FragCoord.xy), 0).rgb, 1.0); }
`;

  // ========================================================================================================= renderer
  const REBUILD = /^(typeId|seed|noiseSeed|family|terrain|climate|hydrology|surface|ocean\.(enabled|coverage)|clouds\.(coverage|density|style|itcz|subtropics|cyclones|hurricanes|scale|stratocumulus|cumulus|cirrus|streaks|turbulence|orography|banding|storminess|weather|veil|systems)|display\.(tidallyLocked|axialTilt))(\.|$)/;
  const STORM_PERIOD = 36;
  const CLOSE_OCTAVES = { low: 0, medium: 4, high: 6, ultra: 6, max: 6 };  // quality tiers: off on Low, fewer on Medium
  // crater classes kept by the airless close-up layer: [ray craters, crater bowls].  Dropped classes are the smallest
  // features first; Low has the whole layer off, Ultra/Max keep the full set.
  const CLOSE_CRATERS = { low: [0, 0], medium: [1, 0], high: [1, 1], ultra: [3, 3], max: [3, 3] };
  // built or overgrown surfaces: the natural detail stays out of cities and is held back elsewhere
  const CLOSE_BUILT = { 'ecumenopolis': 0, 'machine-world': 0, 'cybernetic': 0.45, 'nanite-world': 0.45, 'hive-world': 0.5, 'geothermal': 0.65 };
  // second round switches, all on by default; set a part to false to fall back for that part only
  const R2 = WS.closeR2 || (WS.closeR2 = { mid: true, dunes: true, litho: true, types: true, extra: true });

  class TerrestrialRenderer {
    /** opts.sky: the giant in this world's sky when another renderer draws it (a moon world in a giant's picture) */
    constructor(ctx, spec, opts = {}) {
      this.ctx = ctx;
      this.glu = ctx.glu;
      this.spec = spec;
      this.params = R.resolveRender(spec);
      this.needsRedraw = false;
      const glu = this.glu;
      // a giant in the sky (src/render/system.js) is a second light, so the shaders are compiled with it; worlds without one are untouched
      this.sky = opts.sky !== undefined ? opts.sky : spec.system?.giant?.enabled && WS.render.SkyGiant ? new WS.render.SkyGiant(ctx, this, spec) : null;
      this.giantDefs = this.sky ? { GIANT: 1 } : undefined;
      this.noise = null;
      noiseTextures(ctx);                       // starts compiling the generator
      this.atmosphere = new R.Atmosphere(ctx, this.params.atmosphere);
      this.rings = new R.Rings(ctx, this.params.rings);
      this.moons = new R.Moons(ctx, this.params.moons, spec);
      this.baker = new WS.gen.terrain.Baker(ctx, spec, this);
      this.version = 0;
      this.targets = null;
      this.programsOk = false;
      this.storms = null;
      this.magnetic = this.magneticAxis(spec);
      this.passes = new WS.core.Passes.Manager(glu, [
        {
          id: 'surface-orbit', stage: 'surface', priority: 0, heavy: true,
          program: (s) => ({ fs: SURFACE_FS, defines: s.plan.orbitDefines, name: 'terra-surface-orbit' }),
        },
        {
          id: 'surface-closeup', stage: 'surface', heavy: true, optional: true, timeoutMs: 25000, fallback: 'surface-orbit',
          priority: (s) => (s.nearCam ? 0 : 2),
          needed: (s) => s.plan.needCloseup,
          readyGate: (s) => s.nearCam,   // the largest variant: compiled only once the camera comes near (a timeout cannot stop a running compile)
          program: (s) => ({ fs: SURFACE_FS, defines: s.plan.closeupDefines, name: `terra-surface-closeup-${s.plan.closeKind}` }),
        },
        {
          id: 'composite', stage: 'composite', priority: 0, heavy: true,
          program: (s) => ({ fs: COMPOSITE_FS, defines: s.giantDefs, name: 'terra-composite' }),
        },
        {
          id: 'copy', stage: 'copy', priority: 0,
          program: () => ({ fs: COPY_FS, name: 'terra-combine' }),
        },
        {
          id: 'aurora', stage: 'aurora', priority: 1, optional: true, timeoutMs: 15000,
          needed: (s) => s.plan.needAurora,
          program: () => ({ fs: AURORA_FS, name: 'terra-aurora' }),
        },
      ]);
      this.passes.sync(this.planState());
    }

    planState() {
      const camDist = this.ctx.engine?.camera?.state?.distance ?? this.spec.camera?.distance ?? 3.75;
      const plan = WS.core.Passes.terrestrialPlan(this.spec, this.params, this.ctx.quality, {
        hasGiant: !!this.sky,
        hasBed: !!this.baker?.geology || !!this.baker?.textures?.bed,
        closeAll: !!WS.closeAll,
        closeR2: R2,
      });
      return { plan, nearCam: camDist < 2.25, giantDefs: this.giantDefs };
    }
    passInfo() { return this.passes.inspect(); }

    // ------------------------------------------------------------------------------------------------- lifecycle
    get progress() {
      const p = this.sky ? this.baker.progress * 0.7 + this.sky.progress * 0.3 : this.baker.progress;
      return this.programsOk ? p : p * 0.9;
    }
    checkPrograms() {
      const { changed } = this.passes.sync(this.planState());
      if (changed) this.needsRedraw = true;
      if (this.programsOk) return true;
      if (!this.passes.isSettled('surface-orbit') || !this.passes.isSettled('composite') || !this.passes.isReady('copy')) return false;
      if (!this.rings.ready() || !this.moons.ready()) return false;
      this.programsOk = true;
      this.needsRedraw = true;
      return true;
    }
    update(dt) {
      if (this.bakeError) throw this.bakeError;     // (a moon world in a giant's picture is not one the engine asks itself)
      this.baker.update();
      this.sky?.update(dt);
      if (!this.noise) this.noise = noiseTextures(this.ctx);
      this.checkPrograms();
      if (this.atmosphere.dirty && this.atmosphere.update()) this.needsRedraw = true;
      if (this.baker.version !== this.version) {
        this.version = this.baker.version;
        this.storms = null;
        this.needsRedraw = true;
      }
    }
    isReady() { return this.baker.previewReady && !!this.baker.textures && this.programsOk && !!this.noise && this.atmosphere.version > 0 && (!this.sky || this.sky.isReady()); }
    isComplete() {
      const st = this.planState();
      const closeSettled = !st.nearCam || !st.plan.needCloseup || this.passes.isSettled('surface-closeup');
      const variantsSettled = this.passes.isSettled('surface-orbit') && this.passes.isSettled('composite');   // a Tune change that flips a define waits for its variant
      return this.baker.done && this.isReady() && closeSettled && variantsSettled && (!this.sky || this.sky.isComplete());
    }
    /** a moon of a giant turns with its orbit (locked) or on its own; any other world is turned by the engine */
    rotation(time, sunDir) { return this.sky ? this.sky.moonRotation(time, sunDir) : null; }

    magneticAxis(spec) {
      const rng = WS.core.rng.create((spec.noiseSeed ^ 0x3a9e1) >>> 0);
      const lon = rng.range(0, Math.PI * 2);
      const tilt = (this.params?.aurora.tilt ?? 11) * DEG;
      return v3.normalize([Math.sin(tilt) * Math.cos(lon), Math.cos(tilt), Math.sin(tilt) * Math.sin(lon)]);
    }

    ensureTargets(w, h) {
      const t = this.targets;
      if (t && t.width === w && t.height === h) return t;
      this.releaseTargets();
      const glu = this.glu;
      const tex = (format) => glu.texture2D({ width: w, height: h, format, filter: 'nearest' });
      this.targets = { width: w, height: h, surf: tex('rgba16f'), geo: tex('r32f'), colL: tex('rgba16f'), colT: tex('rgb10a2') };
      return this.targets;
    }
    releaseTargets() {
      const t = this.targets;
      if (!t) return;
      for (const k of ['surf', 'geo', 'colL', 'colT']) t[k].dispose();
      this.targets = null;
    }

    /** storm centres of the cloud bake (spun by the shader) */
    stormList() {
      if (this.storms) return this.storms;
      const style = this.spec.clouds?.style || 'water';
      let list = [];
      const layout = this.baker.layout;
      if (layout) {
        try {
          list = WS.gen.terrain.cloudSystemSpinners(this.baker.spec, layout);     // megastorms and gyres first
          if ((style === 'water' || style === 'bands') && (this.spec.clouds?.coverage ?? 0) > 0) {
            const s = WS.gen.terrain.cloudStorms(this.baker.spec, layout);
            for (let i = 0; i < s.tcCount; i++) {
              list.push({ c: [s.tcA[i * 4], s.tcA[i * 4 + 1], s.tcA[i * 4 + 2]], radius: s.tcA[i * 4 + 3], strength: s.tcB[i * 4 + 3], hemi: Math.sign(s.tcA[i * 4 + 1]) || 1 });
            }
          }
          list = list.slice(0, 4);
        } catch (e) { WS.reportError('storm layout', e); list = []; }
      }
      this.storms = list;
      return list;
    }

    // ---------------------------------------------------------------------------------------------- uniforms
    cloudUniforms(frame, tex) {
      const c = this.params.clouds, time = frame.time;
      const enabled = c.enabled && c.opacity > 0 && c.amount > 0;
      const TAU = Math.PI * 2;
      const low = c.drift * time, high = c.drift * c.highDrift * time;
      const storms = this.stormList();
      const storm = new Float32Array(16), spin = new Float32Array(16);
      const p0 = ((time / STORM_PERIOD + 0.5) % 1 + 1) % 1, p1 = (p0 + 0.5) % 1;
      const tA = (p0 - 0.5) * STORM_PERIOD, tB = (p1 - 0.5) * STORM_PERIOD, wA = 1 - Math.abs(2 * p0 - 1);
      storms.forEach((s, i) => {
        storm.set([s.c[0], s.c[1], s.c[2], s.radius], i * 4);
        // counter-clockwise in the north: the lookup turns the opposite way
        const omega = 0.02 * c.spin * s.strength * s.hemi;
        spin.set([-omega * tA, -omega * tB, wA, Math.cos(s.radius * 2.35)], i * 4);
      });
      return {
        uClouds: tex.clouds,
        uCloudTint: tex.cloudTint || tex.clouds, uHasTint: tex.cloudTint ? 1 : 0,
        uCubeTexel: 2 / tex.clouds.width,
        uCloudGeom: [1 + c.altitude, c.thickness, 1 + Math.max(c.altitude + c.thickness * 1.25, 0.012), c.amount],
        uCloudAnim: [low % TAU, high % TAU, 0.0032 * c.eddy, time * c.churn],
        uCloudOpt: [enabled ? c.opacity : 0, c.optical, c.highOptical, c.billow],
        uStormCount: storms.length, uStorm: storm, uStormSpin: spin,
      };
    }
    liquidUniforms() {
      const o = this.params.ocean, k = o.optics;
      return {
        uLiqA: [k.ior, k.wind, k.roughness, k.waves * o.waves],
        uLiqAbsorb: k.absorb, uLiqDeep: k.deep, uLiqSediment: k.sediment, uLiqPlankton: k.planktonColor, uLiqEmissive: k.emissive, uLiqFoamColor: k.foamColor,
        uLiqB: [k.foam * o.foam, k.plankton],
      };
    }
    planetShine(frame) {
      const spec = this.spec, p = this.params;
      const land = spec.surface?.palette?.rock || [0.2, 0.17, 0.14];
      let base = p.ocean.enabled ? v3.lerp(land, v3.add(p.ocean.optics.deep, [0.02, 0.035, 0.07]), clamp(spec.ocean?.coverage ?? 0.6, 0, 1)) : (spec.surface?.palette?.sand || land);
      const cover = p.clouds.enabled ? clamp((spec.clouds?.coverage ?? 0.4) * p.clouds.opacity * 0.65, 0, 0.8) : 0;
      base = v3.lerp(base, v3.scale(p.clouds.color, 0.75), cover);
      if (p.atmosphere.enabled) base = v3.add(base, v3.scale(p.atmosphere.rayleigh.tau, 0.35));
      return v3.mul(base, frame.sunColor);
    }

    /** strength of the run time crater layer: cratered terrain, plus a little on every airless body */
    craterDetail() {
      const d = this.spec.terrain?.craters?.density ?? 0;
      const airless = this.params.atmosphere.enabled ? 0 : 0.35;
      return this.spec.terrain?.iceShell?.enabled ? Math.min(0.35, d) : clamp(d * 0.9 + airless, 0, 1.1);
    }

    closeStrength(q) {
      const spec = this.spec, air = this.params.atmosphere.enabled;
      if (q?.id === 'low') return 0;                                     // no sub-texel landform pass on the Low tier
      if (!WS.closeAll && spec.shading?.closeup === false) return 0;     // the per-type toggle switches it off
      // barren worlds keep the first round airless path, its crater counts and strength exactly
      const base = WS.gen.baseOf(spec);
      if (base === 'barren') {
        if (spec.terrain?.iceShell?.enabled) return 0;
        const regolith = !air && this.craterDetail() > 0;
        return regolith ? WS.closeStrength ?? 1 : 0;
      }
      // second round: every listed type gets the detail, built surfaces are held back
      if (R2.types) {
        if (!WS.CLOSE_TYPES.has(base) && !WS.closeAll) return 0;
        if (this.closeKind() === 1 && this.craterDetail() <= 0) return 0;
        return (WS.closeStrength ?? 1) * (CLOSE_BUILT[base] ?? 1);
      }
      // first round fallback (all types opt in; WS.closeAll = true previews it everywhere)
      if (!WS.CLOSE_TYPES.has(base) && !WS.closeAll) return 0;
      if (spec.terrain?.iceShell?.enabled) return 0;
      const carved = air && spec.hydrology?.enabled !== false && !spec.terrain?.lava?.enabled;
      const regolith = !air && this.craterDetail() > 0;
      return carved || regolith ? WS.closeStrength ?? 1 : 0;
    }
    closeKind() {
      const spec = this.spec;
      if (WS.gen.baseOf(spec) === 'barren') return 1;                 // the airless path, regardless of other terrain switches
      if (R2.types && spec.terrain?.lava?.enabled) return 3;
      if (R2.types && spec.terrain?.iceShell?.enabled) return 2;
      if (!this.params.atmosphere.enabled) return 1;
      // cratered rock that no water has ever shaped keeps the regolith treatment, thin air or not
      return R2.types && spec.hydrology?.enabled === false && this.craterDetail() > 0.15 ? 1 : 0;
    }
    closeGeology(hs) {
      const spec = this.spec, P = spec.surface?.palette || {};
      const rock = P.rock || [0.2, 0.17, 0.14], dark = P.rockDark || [0.1, 0.09, 0.08];
      const strata = clamp(spec.terrain?.canyons?.strata ?? 0, 0, 1), s = 0.3 + 0.7 * strata;
      // on worlds without layered country the formations stay close to the local rock
      const base = [v3.scale(rock, 1.35), v3.scale(rock, 0.7), [rock[0] * 1.15, rock[1] * 0.9, rock[2] * 0.75], [rock[0] * 0.95, rock[1] * 1.0, rock[2] * 1.05], dark];
      const keys = ['strata1', 'strata2', 'strata3', 'strata4', 'rockDark'];
      const beds = base.flatMap((c, i) => { const t = P[keys[i]] || c; return [0, 1, 2].map((k) => lerp(c[k], t[k], s)); });
      const dunes = spec.terrain?.dunes || {};
      const veg = spec.surface?.vegetation ?? 0, sea = this.params.ocean.enabled ? spec.ocean?.coverage ?? 0 : 0;
      return {
        uCloseBeds: new Float32Array(beds),
        uCloseSalt: this.params.ocean.enabled && /^(water|brine)$/.test(spec.ocean?.liquid || 'water') ? 1 : 0,
        uCloseGeo: [hs * (spec.terrain?.normalStrength || 1), spec.surface?.geology ? 0 : 0.3 + 0.45 * strata, 12 + 14 * strata, clamp(1 - veg - sea * 1.1, 0, 1)],
        uCloseDunes: [smoothstep(0, 0.4, dunes.coverage ?? 0.35) * (0.45 + 0.55 * clamp(1 - veg - sea * 1.1, 0, 1)), clamp(dunes.scale ?? 1, 0.7, 1.5), dunes.type === 'linear' ? 1 : (dunes.type === 'transverse' ? -1 : 0), dunes.type === 'star' ? 1 : 0],
      };
    }

    // ------------------------------------------------------------------------------------------------- render
    render(frame) {
      if (!this.isReady()) return;
      const tex = this.baker.textures;
      if (!tex) return;
      const glu = this.glu, gl = glu.gl;
      if (this.atmosphere.dirty) this.atmosphere.update();
      const t = this.ensureTargets(frame.width, frame.height);
      const p = this.params, spec = this.spec, q = frame.quality;
      const airless = !p.atmosphere.enabled;     // new relief shadows and reflectance are airless-only for now
      const W2O = frame.invRotation;
      const sk = this.sky ? this.sky.state(frame) : null;       // where the giant is, and the light it throws, at this instant
      const sunObj = v3.normalize(m3.apply(W2O, frame.sunDir));
      const hs = (spec.terrain?.heightScale ?? 0.009) * p.shading.relief;
      const ocean = p.ocean.enabled;
      const peak = 1.75;
      const rmax = 1 + hs * peak + 1e-4, rmin = ocean ? 1 - 2e-5 : 1 - hs * peak;
      const moons = this.moons.state(frame.time);
      const occ = this.moons.occluders(moons, W2O);
      // the solar disc is widened a little so moon shadows keep the broad soft penumbra seen from orbit
      const eclipse = { uOccluder: occ.data, uOccluderCount: occ.count, uEclipseSunRad: Math.max(frame.sunAngularRadius, 0.006) * 3.2 };
      const clouds = this.cloudUniforms(frame, tex);
      const rings = this.rings.uniforms();
      const atm = this.atmosphere.uniforms();
      const common = { uSunObj: sunObj };
      const hasLights = (spec.surface?.civilization ?? 0) > 0 || (spec.terrain?.features || []).length > 0 || p.night.pulse > 0;
      const hasEmissive = !!spec.terrain?.lava?.enabled || (spec.terrain?.features || []).length > 0 || (spec.terrain?.volcanoes?.activity ?? 0) > 0;
      const nightGain = [p.night.lights, p.night.glow, p.night.ambient, p.night.pulse];
      // night fill: starlight and planetshine, tinted toward blue
      const ambient = v3.scale([0.0055, 0.0072, 0.0098], p.night.ambient);   // tiny (ARCHITECTURE: <= 0.01)
      const cloudSteps = [6, 9, 14, 22][clamp(q.cloudDetail ?? 2, 0, 3)];
      const cam = frame.camera;
      const camR = v3.len(cam.pos);

      const top = Math.max(rmax, p.atmosphere.enabled ? this.atmosphere.outerRadius : rmax, clouds.uCloudOpt[0] > 0 ? clouds.uCloudGeom[2] + 0.001 : rmax);
      const rect = R.sphereRect(frame, [0, 0, 0], top * 1.002);
      const common3d = this.noise;

      const wantClose = camR < 2.2 && this.closeStrength(q) > 0;
      const surfProg = wantClose ? this.passes.programOf('surface-closeup') : this.passes.programOf('surface-orbit');
      const compProg = this.passes.programOf('composite');
      const copyProg = this.passes.programOf('copy');
      const aurProg = this.passes.programOf('aurora');

      if (rect && surfProg && compProg) {
        // pass 1: surface
        glu.resetState();
        glu.framebuffer([t.surf, t.geo]);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(rect[0], rect[1], rect[2], rect[3]);
        const s = surfProg.use();
        s.set(frame.uniforms).set(atm).set(common3d).set(clouds).set(rings).set(eclipse).set(this.liquidUniforms()).set(common);
        if (sk) s.set(sk.uniforms);
        s.set({
          uHeight: tex.height, uAO: tex.ao, uAirless: airless ? 1 : 0, uNormalMap: tex.normal, uAlbedo: tex.albedo, uMaterial: tex.material, uEmissive: tex.emissive, uLights: tex.lights,
          uTerrain: [hs, p.shading.relief, ocean ? 1 : 0, 2 / tex.height.width], uTexSize: tex.height.width,
          uEmissiveSize: tex.emissive.width, uLightsSize: tex.lights.width,
          uBounds: [rmin, rmax], uMarchSteps: q.marchSteps, uShadowSteps: q.shadowSteps, uDetail: p.shading.detail,
          uShadowAmount: p.shading.terrainShadows, uPhotometry: p.shading.photometry, uCloudShadow: clouds.uCloudOpt[0] > 0 ? p.clouds.shadow : 0,
          uHasLights: hasLights && p.night.lights > 0 ? 1 : 0, uHasEmissive: hasEmissive && p.night.glow > 0 ? 1 : 0,
          uNightGain: nightGain, uAmbient: ambient,
          uEmissiveDay: spec.terrain?.lava?.enabled || (spec.terrain?.features || []).length > 0 ? 1 : 0.012,
          uBed: tex.bed || tex.albedo, uDrainMap: tex.drain || tex.albedo, uWashes: tex.drain ? spec.surface.geology?.k[3] ?? 0 : 0,
          uStrata: spec.surface?.geology && tex.bed
            ? [spec.surface.geology.style[0], spec.surface.geology.k[0], 1 / Math.max(1e-4, hs * (this.baker.spec.terrain.normalStrength || 1) * (p.shading.relief || 1)), 1]
            : [0, 0, 0, 0],
          uCraterDetail: this.craterDetail(), uIceDetail: spec.terrain?.iceShell?.enabled ? 1 : 0, uIceStain: stainColour(spec, [0.72, 0.54, 0.42]), uDetailSeed: spec.noiseSeed >>> 0,
          uDrainage: spec.hydrology?.enabled !== false && p.atmosphere.enabled && !spec.terrain?.iceShell?.enabled ? 1 : 0,
          // close range detail: listed types only, off on Low, coarser on Medium; the gate keeps it to low orbit
          // (full strength at 1.8 planet radii and closer, gone from 2.2)
          uClose: this.closeStrength(q) * (1 - clamp((camR - 1.8) / 0.4, 0, 1)), uCloseKind: this.closeKind(),
          // worlds with a geology bake already colour rock and drainage: leave that colour alone
          uCloseR2: [R2.mid ? 1 : 0, R2.dunes ? 1 : 0, R2.litho && !spec.surface?.geology ? 1 : 0, R2.extra ? 1 : 0],
          ...this.closeGeology(hs),
          uCloseOct: CLOSE_OCTAVES[q.id] ?? 6,
          uCloseRayCraters: (CLOSE_CRATERS[q.id] ?? [3, 3])[0], uCloseCraters: (CLOSE_CRATERS[q.id] ?? [3, 3])[1],
          uCloseRock: spec.surface?.palette?.rock || [0.2, 0.17, 0.14], uCloseSand: spec.surface?.palette?.sand || [0.5, 0.38, 0.22],
          uCloseSnow: spec.surface?.palette?.snow || [0.82, 0.85, 0.88], uCloseStain: stainColour(spec, [0.74, 0.58, 0.47]),
        });
        glu.drawFullscreen();

        // pass 2: clouds and atmosphere
        glu.framebuffer([t.colL, t.colT]);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(rect[0], rect[1], rect[2], rect[3]);
        const c = compProg.use();
        c.set(frame.uniforms).set(atm).set(common3d).set(clouds).set(rings).set(eclipse).set(common);
        if (sk) c.set(sk.uniforms);
        // from low orbit the same soft glow would swell across the view: it draws in as the camera comes closer
        const near = 0.6 + 0.4 * clamp((camR - 1.3) / 1.7, 0, 1);
        if (atm.uLimbGlow) c.set({ uLimbGlow: [atm.uLimbGlow[0], atm.uLimbGlow[1], atm.uLimbGlow[2], atm.uLimbGlow[3] * near] });
        c.set({
          uSurf: t.surf, uGeo: t.geo, uLights: tex.lights, uEmissive: tex.emissive,
          uAtmoSteps: q.atmoSteps, uCloudSteps: cloudSteps, uTop: top,
          uAerial: p.atmosphere.aerial * (0.72 + 0.28 * clamp((camR - 1.15) / 1.4, 0, 1)),
          uHasLights: hasLights && p.night.lights > 0 ? 1 : 0, uHasEmissive: hasEmissive && p.night.glow > 0 ? 1 : 0,
          uCloudColor: p.clouds.color, uHighColor: p.clouds.highColor, uNightGain: nightGain,
          uCloseCloud: R2.extra ? this.closeStrength(q) * (1 - clamp((camR - 1.8) / 0.4, 0, 1)) : 0, uCloudStyle: [p.clouds.brightness, p.clouds.style === 'overcast' ? 1 : 0],
          uCloudColor2: p.clouds.color2, uCloudDark: p.clouds.darkColor,
          uCloudGlow: [...v3.scale(p.clouds.glowColor, p.clouds.glow * (1 + 0.35 * p.clouds.glowPulse * Math.sin(frame.time * 0.9))), p.clouds.glowDay],
          uLightning: [...v3.scale(p.night.lightningColor, p.night.lightning), p.night.lightning],   // storm strength is baked
          uGlowScatter: spec.terrain?.lava?.enabled ? p.night.scatter * p.night.glow * 0.6 : 0,
          uAmbientCloud: 0.0098 * p.night.ambient,
          uLimbArt: [p.atmosphere.limb.brightness, p.atmosphere.limb.aerial, p.atmosphere.backlight.forward],
          uSkySoft: this.ctx.engine?.sky?.limbSoftness?.() ?? 0,
        });
        glu.drawFullscreen();
        gl.disable(gl.SCISSOR_TEST);
      }

      // ------------------------------------------------------------------------------ composite into the frame
      frame.bindTarget();
      glu.depth(false, false);
      const shine = this.planetShine(frame);
      const moonExtra = { ...atm, ...common3d, uShineColor: shine };
      const ringExtra = {
        ...atm, ...common3d, uRingSun: sunObj, uRingShine: shine,
        uRingOccluders: occ.data, uRingOccluderCount: occ.count,
      };
      if (sk) this.sky.render(frame, sk);                      // the giant, its rings and the other moons: behind everything of this world
      this.moons.render(frame, moons, -1, moonExtra);
      this.rings.render(frame, -1, ringExtra);
      if (rect && copyProg) {
        frame.bindTarget();
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(rect[0], rect[1], rect[2], rect[3]);
        const copy = copyProg;
        gl.enable(gl.BLEND);
        gl.blendEquation(gl.FUNC_ADD);
        gl.blendFunc(gl.ZERO, gl.SRC_COLOR);
        copy.use().set({ uTex: t.colT });
        glu.drawFullscreen();
        glu.blend('additive');
        copy.use().set({ uTex: t.colL });
        glu.drawFullscreen();
        gl.disable(gl.SCISSOR_TEST);
        glu.blend('none');
      }
      if (aurProg && p.aurora.intensity > 0 && camR > 1.02) {
        const aRect = R.sphereRect(frame, [0, 0, 0], 1.08);
        if (aRect) {
          const u = p.aurora;
          const axis = this.magnetic;
          let mid = v3.sub(v3.scale(sunObj, -1), v3.scale(axis, -v3.dot(sunObj, axis)));
          mid = v3.len(mid) < 1e-3 ? v3.perp(axis) : v3.normalize(mid);
          gl.enable(gl.SCISSOR_TEST);
          gl.scissor(aRect[0], aRect[1], aRect[2], aRect[3]);
          glu.blend('additive');
          // like a real exposure: curtains all but vanish while the lit disc fills the view, and open up at night
          const dayView = smoothstep(-0.6, 0.25, v3.dot(v3.scale(cam.pos, 1 / camR), frame.sunDir));
          const gain = lerp(1, 0.1, dayView) / Math.sqrt(this.exposureScale(frame));
          aurProg.use().set(frame.uniforms).set(common3d).set({
            uMagAxis: axis, uMidnight: mid, uSunObj: sunObj,
            uAurora: [u.intensity * gain, (90 - u.latitude) * DEG, u.width, u.speed],
            uAurColor1: u.color, uAurColor2: u.color2, uAurColor3: u.color3, uAurSteps: [16, 22, 32, 48][clamp(q.cloudDetail ?? 2, 0, 3)],
          });
          glu.drawFullscreen();
          gl.disable(gl.SCISSOR_TEST);
          glu.blend('none');
        }
      }
      this.rings.render(frame, 1, ringExtra);
      this.moons.render(frame, moons, 1, moonExtra);
      glu.resetState();
    }

    /** photographic exposure (multiplier): opens up, like a real camera, when the view is mostly night */
    exposureScale(frame) {
      const amount = this.spec.display?.adaptation ?? 1;
      if (!(amount > 0)) return 1;
      const camR = v3.len(frame.camera.pos);
      const phase = v3.dot(v3.scale(frame.camera.pos, 1 / Math.max(camR, 1e-6)), frame.sunDir); // sun height below the camera
      const far = 0.6 * smoothstep(0.1, -0.75, phase);                  // whole globe: lit crescents stay unclipped
      const near = 1.1 * smoothstep(0.45, -0.25, phase);                // low orbit: the ground below sets the exposure
      return 1 + amount * lerp(near, far, smoothstep(1.2, 2.4, camR));
    }

    cameraDefaults() {
      const c = { ...this.spec.camera, target: [0, 0, 0] };
      const hs = (this.spec.terrain?.heightScale ?? 0.009) * this.params.shading.relief;
      c.minDistance = Math.max(c.minDistance ?? 1.08, 1 + hs * 1.75 + 0.02);
      return c;
    }

    // ------------------------------------------------------------------------------------------------ live edits
    onSpecChange(spec, paths) {
      if (!paths || !paths.length || paths.some((path) => REBUILD.test(path))) return false;
      // the giant itself (and whether there is one) is built once; the orbit, the shine and the clock are live
      if (!!spec.system?.giant?.enabled !== !!this.sky || paths.some((path) => /^system\.giant/.test(path))) return false;
      this.spec = spec;
      if (this.sky && paths.some((path) => /^(system|physical|star|sky)/.test(path))) this.sky.setSpec(spec);
      this.params = R.resolveRender(spec);
      this.atmosphere.setParams(this.params.atmosphere);
      this.rings.setParams(this.params.rings);
      if (paths.some((path) => /^(moons|display\.moons|camera)/.test(path))) this.moons.setList(this.params.moons, spec);
      if (paths.some((path) => path.startsWith('aurora'))) this.magnetic = this.magneticAxis(spec);
      this.passes.sync(this.planState());
      this.needsRedraw = true;
      return true;
    }

    controls() {
      const p = this.params, spec = this.spec;
      const s = (path, label, group, min, max, step = 0.01) => ({ path, label, group, min, max, step });
      const list = [];
      const atmoOptions = Object.keys(R.ATMOSPHERES);
      list.push({ path: 'atmosphere.preset', label: 'Preset', group: 'Atmosphere', type: 'select', options: atmoOptions });
      list.push(s('atmosphere.density', 'Density', 'Atmosphere', 0, 3, 0.02));
      list.push(s('atmosphere.haziness', 'Haze', 'Atmosphere', 0, 4, 0.02));
      list.push({ path: 'atmosphere.tint', label: 'Sky tint', group: 'Atmosphere', type: 'color' });
      if (p.atmosphere.enabled) list.push(...R.atmosphereControls(p.atmosphere));
      if (p.clouds.enabled) {
        list.push(s('clouds.coverage', 'Cloud cover (rebakes)', 'Clouds', 0, 1));
        list.push(s('clouds.amount', 'Cloud amount', 'Clouds', 0, 2));
        list.push(s('clouds.opacity', 'Opacity', 'Clouds', 0, 1.6));
        list.push(s('clouds.altitude', 'Altitude', 'Clouds', 0.002, 0.025, 0.0005));
        list.push(s('clouds.thickness', 'Thickness', 'Clouds', 0.002, 0.025, 0.0005));
        list.push(s('clouds.drift', 'Wind drift', 'Clouds', 0, 0.01, 0.0001));
        list.push(s('clouds.shadow', 'Ground shadows', 'Clouds', 0, 1));
        list.push({ path: 'clouds.color', label: 'Cloud colour', group: 'Clouds', type: 'color' });
      }
      if (p.ocean.enabled) {
        list.push(s('ocean.coverage', 'Sea level (rebakes)', 'Ocean', 0, 1));
        list.push(s('ocean.waves', 'Waves', 'Ocean', 0, 2.5));
        list.push(s('ocean.foam', 'Foam', 'Ocean', 0, 2.5));
        list.push({ path: 'ocean.optics.deep', label: 'Deep colour', group: 'Ocean', type: 'color' });
      }
      list.push(s('shading.relief', 'Relief', 'Surface', 0, 2.5));
      list.push(s('shading.detail', 'Close-up detail', 'Surface', 0, 2));
      if (WS.CLOSE_TYPES.has(WS.gen.baseOf(spec))) list.push({ path: 'shading.closeup', label: 'Close-up landforms', group: 'Surface', type: 'toggle' });
      list.push(s('shading.terrainShadows', 'Terrain shadows', 'Surface', 0, 1));
      list.push(s('surface.civilization', 'Civilization (rebakes)', 'Night side', 0, 1, 0.05));
      list.push(s('night.lights', 'City lights', 'Night side', 0, 4));
      list.push(s('night.glow', 'Lava and glows', 'Night side', 0, 3));
      list.push(s('night.ambient', 'Night fill', 'Night side', 0, 6, 0.05));
      list.push(s('night.lightning', 'Lightning', 'Night side', 0, 3));
      if (p.atmosphere.enabled) {
        list.push(s('aurora.intensity', 'Aurora', 'Aurora', 0, 3));
        list.push(s('aurora.latitude', 'Aurora latitude', 'Aurora', 50, 85, 0.5));
        list.push({ path: 'aurora.color', label: 'Aurora colour', group: 'Aurora', type: 'color' });
      }
      list.push({ path: 'rings.enabled', label: 'Rings', group: 'Rings and moons', type: 'toggle' });
      if (spec.rings?.enabled) {
        list.push({ path: 'rings.style', label: 'Ring style', group: 'Rings and moons', type: 'select', options: ['icy', 'pale', 'rocky', 'dusty', 'thin', 'crystal'] });
        list.push(s('rings.opacity', 'Ring density', 'Rings and moons', 0, 2.5));
        list.push(s('rings.inner', 'Inner radius', 'Rings and moons', 1.12, 3, 0.01));
        list.push(s('rings.outer', 'Outer radius', 'Rings and moons', 1.3, 5, 0.01));
        list.push({ path: 'rings.color', label: 'Ring colour', group: 'Rings and moons', type: 'color' });
      }
      if ((spec.moons || []).length) list.push({ path: 'display.moons', label: 'Moons', group: 'Rings and moons', type: 'toggle' });
      list.push(s('display.adaptation', 'Night exposure', 'Night side', 0, 2, 0.05));
      list.push(s('display.rotationSpeed', 'Rotation', 'Motion', 0, 0.08, 0.001));
      return list;
    }

    getMaps() {
      const t = this.baker.textures;
      if (!t) return [];
      const maps = [
        { name: 'albedo', label: 'Albedo', texture: t.albedo, kind: 'color' },
        { name: 'height', label: 'Height', texture: t.height, kind: 'height' },
        { name: 'normal', label: 'Normal', texture: t.normal, kind: 'normal' },
        { name: 'material', label: 'Liquid / ice / metal / mask', texture: t.material, kind: 'data' },
        { name: 'emissive', label: 'Emissive', texture: t.emissive, kind: 'color' },
        { name: 'lights', label: 'Night lights', texture: t.lights, kind: 'color' },
        { name: 'clouds', label: 'Cloud cover / cirrus / storm / height', texture: t.clouds, kind: 'data' },
      ];
      if (this.rings.enabled) maps.push({ name: 'rings', label: 'Ring colour and optical depth', texture: this.rings.colourTex, kind: 'data' });
      return maps;
    }

    dispose() {
      this.baker.dispose();
      this.sky?.dispose();
      this.atmosphere.dispose();
      this.rings.dispose();
      this.moons.dispose();
      this.releaseTargets();
    }
  }

  R.SURFACE_FS = SURFACE_FS;
  R.COMPOSITE_FS = COMPOSITE_FS;
  R.AURORA_FS = AURORA_FS;
  R.COPY_FS = COPY_FS;
  R.Renderer = TerrestrialRenderer;
  WS.registerFamily('terrestrial', { create: (ctx, spec) => new TerrestrialRenderer(ctx, spec) });
})();
