// Shared GLSL chunks. Use with  #include "noise"  inside any shader passed to glu.program/glu.screen.
(function () {
  'use strict';
  const G = window.WS.glsl;

  G.common = `
#ifndef PI
#define PI 3.14159265358979
#define TAU 6.28318530717959
#endif
float saturate(float x) { return clamp(x, 0.0, 1.0); }
vec2 saturate(vec2 x) { return clamp(x, 0.0, 1.0); }
vec3 saturate(vec3 x) { return clamp(x, 0.0, 1.0); }
float remap(float x, float a, float b, float c, float d) { return c + (d - c) * (x - a) / (b - a); }
float linstep(float a, float b, float x) { return clamp((x - a) / (b - a), 0.0, 1.0); }
float smin(float a, float b, float k) { float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }
float smax(float a, float b, float k) { return -smin(-a, -b, k); }
float pow2(float x) { return x * x; }
float pow5(float x) { float x2 = x * x; return x2 * x2 * x; }
`;

  // Integer hashing (PCG family). Stable on every GPU.
  G.hash = `
uint hashU(uint x) { x ^= x >> 16u; x *= 0x7feb352du; x ^= x >> 15u; x *= 0x846ca68bu; x ^= x >> 16u; return x; }
uvec3 pcg3d(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 hash3(ivec3 c, uint seed) { uvec3 h = pcg3d(uvec3(c) + uvec3(seed, seed * 1597334677u, seed * 3812015801u)); return vec3(h >> 8u) * (1.0 / 16777216.0); }
float hash1(ivec3 c, uint seed) { return hash3(c, seed ^ 0x5bd1e995u).x; }
vec3 hash31(float p, uint seed) { return hash3(ivec3(int(floor(p)), 17, 31), seed); }
float hash11(float p) { return float(hashU(floatBitsToUint(p)) >> 8u) * (1.0 / 16777216.0); }
float hash12(vec2 p) { uvec2 q = floatBitsToUint(p); return float(hashU(q.x ^ hashU(q.y)) >> 8u) * (1.0 / 16777216.0); }
`;

  // 3D gradient noise with analytic derivatives, fBm family, cellular noise.
  // All noise returns roughly [-1,1]. 'seed' decorrelates layers.
  G.noise = `
#include "common"
#include "hash"
const mat3 NOISE_ROT = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
vec3 gradAt(ivec3 c, uint seed) { return hash3(c, seed) * 2.0 - 1.0; }
#ifdef NOISE_LOOP
// The eight corners are a loop with a uniform bound (uZero), not written out: noise is inlined at every call site and
// eight copies of the hash at each made the D3D compiler on Windows take minutes. The operations per corner and the
// blend are the written-out ones.
float gnoise(vec3 x, uint seed) {
  vec3 p = floor(x), w = x - p; ivec3 i = ivec3(p);
  vec3 u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0);
  float v[8];
  for (int c = uZero; c < 8; c++) {
    ivec3 o = ivec3(c & 1, (c >> 1) & 1, c >> 2);
    v[c] = dot(gradAt(i + o, seed), w - vec3(o));
  }
  return mix(mix(mix(v[0], v[1], u.x), mix(v[2], v[3], u.x), u.y), mix(mix(v[4], v[5], u.x), mix(v[6], v[7], u.x), u.y), u.z);
}
// returns vec4(value, gradient)
vec4 gnoised(vec3 x, uint seed) {
  vec3 p = floor(x), w = x - p; ivec3 i = ivec3(p);
  vec3 u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0);
  vec3 du = 30.0 * w * w * (w * (w - 2.0) + 1.0);
  vec3 G[8]; float V[8];
  for (int c = uZero; c < 8; c++) {
    ivec3 o = ivec3(c & 1, (c >> 1) & 1, c >> 2);
    G[c] = gradAt(i + o, seed);
    V[c] = dot(G[c], w - vec3(o));
  }
  vec3 ga = G[0], gb = G[1], gc = G[2], gd = G[3], ge = G[4], gf = G[5], gg = G[6], gh = G[7];
  float va = V[0], vb = V[1], vc = V[2], vd = V[3], ve = V[4], vf = V[5], vg = V[6], vh = V[7];
#else
float gnoise(vec3 x, uint seed) {
  vec3 p = floor(x), w = x - p; ivec3 i = ivec3(p);
  vec3 u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0);
  float va = dot(gradAt(i, seed), w);
  float vb = dot(gradAt(i + ivec3(1, 0, 0), seed), w - vec3(1, 0, 0));
  float vc = dot(gradAt(i + ivec3(0, 1, 0), seed), w - vec3(0, 1, 0));
  float vd = dot(gradAt(i + ivec3(1, 1, 0), seed), w - vec3(1, 1, 0));
  float ve = dot(gradAt(i + ivec3(0, 0, 1), seed), w - vec3(0, 0, 1));
  float vf = dot(gradAt(i + ivec3(1, 0, 1), seed), w - vec3(1, 0, 1));
  float vg = dot(gradAt(i + ivec3(0, 1, 1), seed), w - vec3(0, 1, 1));
  float vh = dot(gradAt(i + ivec3(1, 1, 1), seed), w - vec3(1, 1, 1));
  return mix(mix(mix(va, vb, u.x), mix(vc, vd, u.x), u.y), mix(mix(ve, vf, u.x), mix(vg, vh, u.x), u.y), u.z);
}
// returns vec4(value, gradient)
vec4 gnoised(vec3 x, uint seed) {
  vec3 p = floor(x), w = x - p; ivec3 i = ivec3(p);
  vec3 u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0);
  vec3 du = 30.0 * w * w * (w * (w - 2.0) + 1.0);
  vec3 ga = gradAt(i, seed), gb = gradAt(i + ivec3(1, 0, 0), seed), gc = gradAt(i + ivec3(0, 1, 0), seed), gd = gradAt(i + ivec3(1, 1, 0), seed);
  vec3 ge = gradAt(i + ivec3(0, 0, 1), seed), gf = gradAt(i + ivec3(1, 0, 1), seed), gg = gradAt(i + ivec3(0, 1, 1), seed), gh = gradAt(i + ivec3(1, 1, 1), seed);
  float va = dot(ga, w), vb = dot(gb, w - vec3(1, 0, 0)), vc = dot(gc, w - vec3(0, 1, 0)), vd = dot(gd, w - vec3(1, 1, 0));
  float ve = dot(ge, w - vec3(0, 0, 1)), vf = dot(gf, w - vec3(1, 0, 1)), vg = dot(gg, w - vec3(0, 1, 1)), vh = dot(gh, w - vec3(1, 1, 1));
#endif
  float k1 = vb - va, k2 = vc - va, k3 = ve - va, k4 = va - vb - vc + vd, k5 = va - vc - ve + vg, k6 = va - vb - ve + vf, k7 = -va + vb + vc - vd + ve - vf - vg + vh;
  float v = va + u.x * k1 + u.y * k2 + u.z * k3 + u.x * u.y * k4 + u.y * u.z * k5 + u.z * u.x * k6 + u.x * u.y * u.z * k7;
  vec3 g = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.z * (ge - ga) + u.x * u.y * (ga - gb - gc + gd) + u.y * u.z * (ga - gc - ge + gg)
    + u.z * u.x * (ga - gb - ge + gf) + u.x * u.y * u.z * (-ga + gb + gc - gd + ge - gf - gg + gh)
    + du * vec3(k1 + u.y * k4 + u.z * k6 + u.y * u.z * k7, k2 + u.z * k5 + u.x * k4 + u.z * u.x * k7, k3 + u.x * k6 + u.y * k5 + u.x * u.y * k7);
  return vec4(v, g);
}
float fbm(vec3 p, int oct, float gain, uint seed) {
  float s = 0.0, a = 0.5;
  for (int i = uZero; i < oct; i++) { s += a * gnoise(p, seed + uint(i) * 131u); p = NOISE_ROT * p * 2.03; a *= gain; }
  return s;
}
// fbm whose octaves fade out once their feature size drops below 'footprint' (in noise space) -> no aliasing
float fbmAA(vec3 p, int oct, float gain, uint seed, float footprint) {
  float s = 0.0, a = 0.5, f = 1.0;
  for (int i = uZero; i < oct; i++) {
    float w = 1.0 - smoothstep(0.35, 0.9, footprint * f);
    if (w <= 0.0) break;
    s += a * w * gnoise(p, seed + uint(i) * 131u); p = NOISE_ROT * p * 2.03; a *= gain; f *= 2.03;
  }
  return s;
}
// ridged multifractal, ~[0,1]
float ridged(vec3 p, int oct, float gain, uint seed) {
  float s = 0.0, a = 0.5, prev = 1.0;
  for (int i = uZero; i < oct; i++) {
    float n = 1.0 - abs(gnoise(p, seed + uint(i) * 131u)); n *= n;
    s += a * n * prev; prev = clamp(n * 1.8, 0.0, 1.0); p = NOISE_ROT * p * 2.07; a *= gain;
  }
  return s;
}
// derivative-damped fbm: flat valleys, sharp ridges, erosion-like (after I. Quilez's idea)
float fbmEroded(vec3 p, int oct, float gain, float damp, uint seed) {
  float s = 0.0, a = 0.5; vec3 d = vec3(0.0); mat3 acc = mat3(1.0);
  for (int i = uZero; i < oct; i++) {
    vec4 n = gnoised(p, seed + uint(i) * 131u);
    d += transpose(acc) * n.yzw;
    s += a * n.x / (1.0 + damp * dot(d, d));
    p = NOISE_ROT * p * 2.01; acc = NOISE_ROT * acc; a *= gain;
  }
  return s;
}
float billow(vec3 p, int oct, float gain, uint seed) {
  float s = 0.0, a = 0.5;
  for (int i = uZero; i < oct; i++) { s += a * (abs(gnoise(p, seed + uint(i) * 131u)) * 2.0 - 0.6); p = NOISE_ROT * p * 2.03; a *= gain; }
  return s;
}
vec3 noiseVec(vec3 p, uint seed) { return vec3(gnoise(p, seed), gnoise(p + vec3(19.1, 7.3, 3.7), seed + 7u), gnoise(p + vec3(5.2, 31.7, 11.9), seed + 13u)); }
vec3 fbmVec(vec3 p, int oct, uint seed) { return vec3(fbm(p, oct, 0.5, seed), fbm(p + vec3(19.1, 7.3, 3.7), oct, 0.5, seed + 7u), fbm(p + vec3(5.2, 31.7, 11.9), oct, 0.5, seed + 13u)); }
// divergence-free tangential flow on the unit sphere: p x grad(psi)
vec3 curlSphere(vec3 p, float freq, uint seed) { vec4 n = gnoised(p * freq, seed); return cross(p, n.yzw); }
// cellular noise: x = F1, y = F2, z = random id [0,1) of nearest cell, w = second id
vec4 worley(vec3 x, uint seed, float jitter) {
  vec3 p = floor(x), f = x - p; ivec3 ip = ivec3(p);
  float f1 = 64.0, f2 = 64.0; ivec3 best = ip; ivec3 second = ip;
  for (int k = -1 + uZero; k <= 1; k++) for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    ivec3 o = ivec3(i, j, k);
    vec3 r = vec3(o) + 0.5 + (hash3(ip + o, seed) - 0.5) * jitter - f;
    float d = dot(r, r);
    if (d < f1) { f2 = f1; second = best; f1 = d; best = ip + o; } else if (d < f2) { f2 = d; second = ip + o; }
  }
  return vec4(sqrt(f1), sqrt(f2), hash1(best, seed), hash1(second, seed));
}
// distance to Voronoi cell border (accurate), x = border distance, y = id, z = F1
vec3 voronoiBorder(vec3 x, uint seed, float jitter) {
  vec3 p = floor(x), f = x - p; ivec3 ip = ivec3(p);
  ivec3 mg = ivec3(0); vec3 mr = vec3(0.0); float md = 64.0;
  for (int k = -1 + uZero; k <= 1; k++) for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    ivec3 g = ivec3(i, j, k);
    vec3 r = vec3(g) + 0.5 + (hash3(ip + g, seed) - 0.5) * jitter - f;
    float d = dot(r, r);
    if (d < md) { md = d; mr = r; mg = g; }
  }
  float F1 = sqrt(md); md = 64.0;
  for (int k = -1 + uZero; k <= 1; k++) for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    ivec3 g = mg + ivec3(i, j, k);
    vec3 r = vec3(g) + 0.5 + (hash3(ip + g, seed) - 0.5) * jitter - f;
    vec3 d = r - mr;
    if (dot(d, d) > 1e-5) md = min(md, dot(0.5 * (mr + r), normalize(d)));
  }
  return vec3(md, hash1(ip + mg, seed), F1);
}
`;

  G.color = `
#include "common"
vec3 srgbToLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 linearToSrgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
// Planck chromaticity at RGB representative wavelengths, max channel = 1. T in kelvin (>=500).
vec3 blackbodyChroma(float T) {
  vec3 l = vec3(0.612, 0.549, 0.465);
  vec3 B = 1.0 / (pow(l, vec3(5.0)) * (exp(vec3(14388.0) / (l * max(T, 500.0))) - 1.0));
  return B / max(max(B.r, B.g), max(B.b, 1e-30));
}
// glow colour+intensity for incandescent rock: ~0 below 700K, 1 at 1400K, bright above
vec3 incandescence(float T) {
  float k = max(T - 650.0, 0.0) / 750.0;
  return blackbodyChroma(T) * k * k * (1.0 + 0.5 * k);
}
// multi-stop gradient helper
vec3 grad3stops(vec3 a, vec3 b, vec3 c, float t) { return t < 0.5 ? mix(a, b, t * 2.0) : mix(b, c, t * 2.0 - 1.0); }
`;

  G.intersect = `
#include "common"
vec2 raySphere(vec3 ro, vec3 rd, float r) {
  float b = dot(ro, rd); vec3 q = ro - b * rd; float h = r * r - dot(q, q);
  if (h < 0.0) return vec2(1e20, -1e20);
  h = sqrt(h); return vec2(-b - h, -b + h);
}
vec2 raySphereAt(vec3 ro, vec3 rd, vec3 c, float r) { return raySphere(ro - c, rd, r); }
// ellipsoid with radii r: returns t in the original ray parameterisation
vec2 rayEllipsoid(vec3 ro, vec3 rd, vec3 r) {
  vec3 o = ro / r, d = rd / r; float L = length(d); d /= L;
  vec2 t = raySphere(o, d, 1.0); return t.x > t.y ? t : t / L;
}
float rayPlane(vec3 ro, vec3 rd, vec3 n, float h) { float d = dot(rd, n); return abs(d) < 1e-7 ? -1.0 : (h - dot(ro, n)) / d; }
// infinite cylinder around +Y of radius r
vec2 rayCylinderY(vec3 ro, vec3 rd, float r) {
  float a = dot(rd.xz, rd.xz); if (a < 1e-9) return vec2(1e20, -1e20);
  float b = dot(ro.xz, rd.xz), c = dot(ro.xz, ro.xz) - r * r, h = b * b - a * c;
  if (h < 0.0) return vec2(1e20, -1e20);
  h = sqrt(h); return vec2(-b - h, -b + h) / a;
}
vec2 rayBox(vec3 ro, vec3 rd, vec3 half_) {
  vec3 m = 1.0 / rd, n = m * ro, k = abs(m) * half_; vec3 t1 = -n - k, t2 = -n + k;
  float tn = max(max(t1.x, t1.y), t1.z), tf = min(min(t2.x, t2.y), t2.z);
  return (tn > tf || tf < 0.0) ? vec2(1e20, -1e20) : vec2(tn, tf);
}
// anti-aliased coverage of a sphere silhouette: 1 inside, fades over one pixel at the limb
float sphereCoverage(vec3 ro, vec3 rd, float r, float pixAngle) {
  float b = dot(ro, rd); vec3 q = ro - b * rd; float d = length(q);
  float px = pixAngle * max(-b, 0.0);
  return saturate((r - d) / max(px, 1e-6) + 0.5);
}
`;

  // Cube map face <-> direction, matching the GL sampling convention.
  G.cube = `
vec3 cubeDir(int face, vec2 st) {
  vec2 c = st * 2.0 - 1.0; float u = c.x, v = c.y; vec3 d;
  if (face == 0) d = vec3(1.0, -v, -u);
  else if (face == 1) d = vec3(-1.0, -v, u);
  else if (face == 2) d = vec3(u, 1.0, v);
  else if (face == 3) d = vec3(u, -1.0, -v);
  else if (face == 4) d = vec3(u, -v, 1.0);
  else d = vec3(-u, -v, -1.0);
  return normalize(d);
}
// angular size of one texel (radians, centre of face)
float cubeTexelAngle(float faceSize) { return 2.0 / faceSize; }
`;

  // Uniforms every renderer receives via frame.uniforms (see docs/ARCHITECTURE.md).
  G.frame = `
uniform vec3 uCamPos, uCamRight, uCamUp, uCamForward;
uniform float uTanHalfFov, uAspect;
uniform vec2 uResolution, uJitter;
uniform mat4 uViewProj;
uniform vec3 uSunDir;            // world-space direction TOWARDS the star
uniform vec3 uSunColor;          // radiance of a white Lambert surface facing the star
uniform float uSunAngularRadius; // radians
uniform float uTime;             // seconds of animation time
uniform mat3 uObjToWorld, uWorldToObj; // planet rotation
uniform int uAccum;              // 0 while animating; 1,2,3... while a still image is being supersampled (use for dithering)
vec3 cameraRay(vec2 fragCoord) {
  vec2 ndc = (fragCoord + uJitter) / uResolution * 2.0 - 1.0;
  return normalize(uCamForward + ndc.x * uAspect * uTanHalfFov * uCamRight + ndc.y * uTanHalfFov * uCamUp);
}
float pixelAngle() { return 2.0 * uTanHalfFov / uResolution.y; }
float worldToDepth(vec3 p) { vec4 c = uViewProj * vec4(p, 1.0); return clamp(c.z / c.w * 0.5 + 0.5, 0.0, 1.0); }
`;

  // dithering / jitter noise
  G.dither = `
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

  // the tone maps of the post stage, and the way back through the default one
  G.tonemaps = `
// ---- tonemapping --------------------------------------------------------------------------------------------------
// AgX (after T. Sobotka): inset matrix, log2 encoding over [-12.47, 4.03] EV, sigmoid, outset matrix. The sigmoid is
// an analytic fit of the base contrast curve (power sigmoid through (0,0), pivot (0.603,0.494), (1,1); monotonic by
// construction, RMS error 0.002).
const mat3 AGX_IN = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051,
                         0.0784335999999992, 0.878468636469772, 0.0784336,
                         0.0792237451477643, 0.0791661274605434, 0.879142973793104);
const mat3 AGX_OUT = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438,
                          -0.0980208811401368, 1.15190312639708, -0.0980434501171241,
                          -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
vec3 agxSigmoid(vec3 x) {
  vec3 toe = step(x, vec3(0.60315));
  vec3 s = mix(vec3(0.554311), vec3(-0.506641), toe);
  vec3 p = mix(vec3(3.11931), vec3(2.98110), toe);
  vec3 t = max(1.99032 * (x - 0.60315) / s, vec3(0.0));
  return s * t * pow(1.0 + pow(t, p), -1.0 / p) + 0.49428;
}
vec3 tonemapAgx(vec3 c) {
  c = AGX_IN * c;
  c = clamp(log2(max(c, vec3(1e-10))), -12.47393, 4.026069);
  c = agxSigmoid((c + 12.47393) / 16.5);
  // a restrained 'look': a little more contrast around the pivot (black, mid grey and white stay put) and saturation
  vec3 lo = 0.49428 * pow(max(c, vec3(0.0)) / 0.49428, vec3(1.12));
  vec3 hiC = 1.0 - 0.50572 * pow(max(1.0 - c, vec3(0.0)) / 0.50572, vec3(1.12));
  c = mix(lo, hiC, step(vec3(0.49428), c));
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = l + 1.14 * (c - l);
  c = AGX_OUT * c;
  return pow(clamp(c, 0.0, 1.0), vec3(2.2));
}
// ACES: S. Hill's fit of RRT + sRGB ODT
const mat3 ACES_IN = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
const mat3 ACES_OUT = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
vec3 tonemapAces(vec3 c) {
  c = ACES_IN * (c / 0.6);
  vec3 a = c * (c + 0.0245786) - 0.000090537;
  vec3 b = c * (0.983729 * c + 0.4329510) + 0.238081;
  return clamp(ACES_OUT * (a / b), 0.0, 1.0);
}
// Khronos PBR Neutral
vec3 tonemapNeutral(vec3 c) {
  const float start = 0.76, desat = 0.15;
  float x = min(c.r, min(c.g, c.b));
  float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  c -= offset;
  float peak = max(c.r, max(c.g, c.b));
  if (peak < start) return clamp(c, 0.0, 1.0);
  float d = 1.0 - start;
  float newPeak = 1.0 - d * d / (peak + d - start);
  c *= newPeak / peak;
  float g = 1.0 - 1.0 / (desat * (peak - newPeak) + 1.0);
  return clamp(mix(c, vec3(newPeak), g), 0.0, 1.0);
}
`;

  // AgX backwards: the linear light that tonemapAgx above shows as the colour c (as linear as it returns it).  Every step of it
  // can be undone: the outset and inset matrices, the saturation and contrast of the look, the sigmoid, the log encoding.
  G.tonemapAgxInverse = `
#include "tonemaps"
vec3 tonemapAgxInverse(vec3 c) {
  c = inverse(AGX_OUT) * pow(clamp(c, 0.0, 0.96), vec3(1.0 / 2.2));      // (never quite white: that would take light without end)
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = clamp(l + (c - l) / 1.14, 1e-6, 0.995);
  vec3 lo = 0.49428 * pow(c / 0.49428, vec3(1.0 / 1.12));
  vec3 hiC = 1.0 - 0.50572 * pow((1.0 - c) / 0.50572, vec3(1.0 / 1.12));
  c = mix(lo, hiC, step(vec3(0.49428), c));
  vec3 toe = step(c, vec3(0.49428));
  vec3 s = mix(vec3(0.554311), vec3(-0.506641), toe);
  vec3 p = mix(vec3(3.11931), vec3(2.98110), toe);
  vec3 u = clamp((c - 0.49428) / s, 0.0, 0.9999);
  c = u * pow(1.0 - pow(u, p), -1.0 / p) * s / 1.99032 + 0.60315;
  return inverse(AGX_IN) * exp2(c * 16.5 - 12.47393);
}
`;

  // Physically based shading (GGX). Convention: lightColor = radiance of a white Lambert surface facing the light,
  // so no 1/PI factors appear: diffuse = albedo * NdotL * lightColor.
  G.pbr = `
#include "common"
float D_GGX(float NoH, float a) { float a2 = a * a; float d = (NoH * a2 - NoH) * NoH + 1.0; return a2 / max(PI * d * d, 1e-7); }
float V_SmithGGX(float NoV, float NoL, float a) {
  float a2 = a * a; float gv = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2); float gl = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2);
  return 0.5 / max(gv + gl, 1e-5);
}
vec3 F_Schlick(float VoH, vec3 f0) { return f0 + (1.0 - f0) * pow5(1.0 - VoH); }
// returns outgoing radiance for one directional light
vec3 brdf(vec3 N, vec3 V, vec3 L, vec3 albedo, float rough, float metal, vec3 lightColor) {
  float NoL = dot(N, L); if (NoL <= 0.0) return vec3(0.0);
  float NoV = max(dot(N, V), 1e-4); vec3 H = normalize(V + L); float NoH = saturate(dot(N, H)), VoH = saturate(dot(V, H));
  float a = max(rough * rough, 0.002);
  vec3 f0 = mix(vec3(0.04), albedo, metal); vec3 F = F_Schlick(VoH, f0);
  vec3 spec = D_GGX(NoH, a) * V_SmithGGX(NoV, NoL, a) * F * PI;
  vec3 diff = (1.0 - F) * (1.0 - metal) * albedo;
  return (diff + spec) * NoL * lightColor;
}
// regolith / airless-body diffuse (Lommel-Seeliger blend): flatter disc, bright limb like the Moon
float lunarDiffuse(float NoL, float NoV, float k) { return NoL <= 0.0 ? 0.0 : mix(NoL, 2.0 * NoL / max(NoL + NoV, 1e-3), k); }
`;
})();
