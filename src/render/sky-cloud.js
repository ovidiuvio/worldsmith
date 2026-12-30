// The great clouds: raymarched nebulae all round the world (docs/SKY.md, section 3.5).  A cloud is a field of dust round the viewer,
// lit by a few fires.  Three boxes are worked out once for each sky, then every texel of the sky cube marches a ray through them:
//   grain     256^3 RGBA8: four smooth noises that repeat without a seam, for the small shapes
//   shapes    the large shapes of the dust (xyz: how far the noise is bent, w: the field, above 0 inside a cloud), with every scrap
//             too small to be a cloud taken away
//   shadows   how much dust lies towards each fire (xyz), and how hemmed in a place is (w)
// The march is the pass 'cloud' of the cosmos bake: it takes the place of the nebula module and lays the cloud over the galaxy.
// The boxes are dropped when the sky is done.  What a cloud is made of: src/gen/sky-clouds.js.
(function () {
  'use strict';
  const WS = window.WS;
  const { v3, clamp } = WS.core.math;

  // ---------------------------------------------------------------------------------------------------------------
  // noise, the cloud's numbers and its frame: shared by the box passes and the march
  WS.glsl.skycloudbase = `
const mat3 CL_M = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);   // a turn that no axis survives

uvec3 clPcg(uvec3 a) {
  uvec3 v = a * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 clArrow(ivec3 i) { return vec3(clPcg(uvec3(i + 1048576)) >> 8u) * (2.0 / 16777215.0) - 1.0; }
// smooth noise worked out on the spot, exact at any magnification: for the large shapes
float clNoise(vec3 p) {
  vec3 c = floor(p); ivec3 i = ivec3(c); vec3 f = p - c;
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float s[8];
  for (int n = uZero; n < 8; n++) { ivec3 o = ivec3(n & 1, (n >> 1) & 1, n >> 2); s[n] = dot(clArrow(i + o), f - vec3(o)); }
  return 1.15 * mix(mix(mix(s[0], s[1], u.x), mix(s[2], s[3], u.x), u.y), mix(mix(s[4], s[5], u.x), mix(s[6], s[7], u.x), u.y), u.z);
}
uniform highp sampler3D uClGrain;
vec4 clFine(vec3 p) { return textureLod(uClGrain, p / 32.0, 0.0) * 2.0 - 1.0; }

uniform vec4 uClFrame[3];       // rows of the rotation from the sky to the frame the dust is fixed to; w: where the viewer stands in it
uniform vec4 uClGrainPar;       // how fine the shapes are along each axis of that frame; w: how solid the clouds are
uniform vec3 uClOrigin;         // where in the noise they are cut from
uniform vec4 uClBends;          // large bend: how fine, how strong; small bend: how fine, how strong
uniform vec4 uClShapeF;         // the two large shapes: how fine, how strong
uniform vec4 uClSkin;           // the rough surface: how fine, how strong, how fast it fades, how much it curls
uniform vec4 uClForm;           // heaped octaves; how much the first fire blows the dust out; shift of the small bend; longest step outside
uniform vec4 uClSoft;           // where edges are hard or veils: how fine, shift, and the two ends of the way between them
uniform vec4 uClSlopes;         // depth of a hard and of a soft edge; density of a veil; added to softness
uniform vec4 uClAmount;         // how much dust; how far the volume reaches; empty round the viewer from, to
uniform vec4 uClBall;           // the great cloud: its middle and its radius, 0 for none
uniform vec4 uClEdge;           // how much less dust outside of it; width of its edge; a hollow round the first fire: how empty, how wide
uniform vec3 uClSwallow;        // how fast each colour dies in the dust
uniform vec4 uClGloom;          // light in the shadows; w: how fast it fades where the dust is hemmed in
uniform vec4 uClHaze;           // light of thin gas everywhere; w: how much of a glow shows in shadow
uniform vec4 uClNature;         // a surface with a grain of its own: how fine (0: none), how far it follows the bends; softness of the side away from the first fire; share of silk folds
uniform vec4 uClLanes;          // dark lanes of dust: where the viewer stands among them; w: how much dust they hold (-0.75: none)
uniform vec3 uClBoxLow, uClBoxSize;
uniform vec3 uClShadowReach;    // how far the shadows of each fire are followed; 0 for a fire that is not there
uniform vec4 uClOpen[6];        // openings: (way, how much dust it takes away), (between which cosines)
uniform vec4 uClLamp[15];       // 3 fires of 5: (place, size) (colour) (how fast dust swallows it, how much of its glow shows in shadow) (glow close by, fall-off) (further out, fall-off)

// a smoothstep whose edges may run downwards
float clStep(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
// a place in the frame that the dust is fixed to
vec3 clOwn(vec3 p) { return vec3(dot(uClFrame[0].xyz, p), dot(uClFrame[1].xyz, p), dot(uClFrame[2].xyz, p)) + vec3(uClFrame[0].w, uClFrame[1].w, uClFrame[2].w); }
// where a place lies in the noise, before it is bent
vec3 clDomain(vec3 p) {
  vec3 q = clOwn(p) * uClGrainPar.xyz;
  if (uClForm.y > 0.0) {
    // drawn out along the wind that blows from the first fire
    vec3 v = clOwn(p) - clOwn(uClLamp[0].xyz); float dl = length(v); vec3 e = v / dl;
    return mix(e * 2.1 + uClOrigin + e * log(dl + 0.3) * 0.55, (q + 4.0) * 1.6, 0.35 / uClForm.y);
  }
  return q + uClOrigin;
}
vec3 clInBox(vec3 p) { return (p - uClBoxLow) / uClBoxSize; }
// 0 a hard edge, 1 a veil
float clSoftness(vec3 p) { return smoothstep(uClSoft.z, uClSoft.w, clNoise(clOwn(p) * uClSoft.x + uClSoft.y) + uClSlopes.w); }
float clSlope(float so) { return mix(uClSlopes.x, uClSlopes.y, so); }
float clDensity(float n, float so) { return smoothstep(0.0, clSlope(so), n) * mix(1.0, uClSlopes.z, so) * uClGrainPar.w; }
`;

  // reads the large shapes back and puts the rough surface on them, octave by octave: heaped at the large sizes, torn at the small ones
  WS.glsl.skycloudskin = `
uniform highp sampler3D uClShapes;
struct ClSkin { vec3 at; float strength; float fade; float n; int i; };
// adds octaves until there are so many, or until the finer ones could no longer change what is cloud and what is not (low .. high are the ends of the edge)
void clGrow(inout ClSkin k, float octaves, float low, float high) {
  float rest = 1.0 / (1.0 - k.fade);
  for (int j = uZero; j < 12; j++) {
    if (float(k.i) >= octaves) break;
    float a = k.strength * min(octaves - float(k.i), 1.0);
    if (k.n < low - 0.86 * rest * a || k.n > high + 1.08 * rest * a) break;
    vec4 t = clFine(k.at);
    k.n += k.i < int(uClForm.x) ? a * (abs(t.x) * 2.6 - 0.62) : a * (0.50 - abs(t.x + 0.35 * t.y) * 2.1);
    k.at = CL_M * k.at * 2.05 + 1.3 + t.yzw * uClSkin.w;
    k.strength *= k.fade;
    k.i++;
  }
}
// a veil needs more of the fine sizes than a hard edge, or it looks blurred
ClSkin clBegin(vec3 p, float so) {
  vec4 s = textureLod(uClShapes, clInBox(p), 0.0);
  vec3 at = uClNature.x > 0.0 ? clOwn(p) * uClNature.x + uClOrigin + s.xyz * uClNature.y : clDomain(p) + s.xyz;
  return ClSkin(at * uClSkin.x, uClSkin.y, mix(uClSkin.z, 0.72, so), s.w, 0);
}
float clCoarse(vec3 p, float octaves, float so) {
  ClSkin k = clBegin(p, so);
  clGrow(k, octaves, 0.0, clSlope(so));
  return k.n;
}
`;

  // ---------------------------------------------------------------------------------------------------------------
  // the box passes: one slice of a 3D texture per draw
  const GRAIN_FS = `
uniform int uClSlice;
uniform float uClSize;
out vec4 o;
uvec3 clPcg(uvec3 a) {
  uvec3 v = a * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
// gradient noise on a lattice of 32 cells that wraps round
float clTiled(vec3 p, int k) {
  vec3 c = floor(p); ivec3 i = ivec3(c); vec3 f = p - c;
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float s[8];
  for (int n = uZero; n < 8; n++) {
    ivec3 o = ivec3(n & 1, (n >> 1) & 1, n >> 2);
    ivec3 cell = (i + o) % 32 + ivec3(k * 64, k * 7, 0);
    s[n] = dot(vec3(clPcg(uvec3(cell)) >> 8u) * (2.0 / 16777215.0) - 1.0, f - vec3(o));
  }
  return 1.15 * mix(mix(mix(s[0], s[1], u.x), mix(s[2], s[3], u.x), u.y), mix(mix(s[4], s[5], u.x), mix(s[6], s[7], u.x), u.y), u.z);
}
void main() {
  vec3 p = vec3(gl_FragCoord.xy, float(uClSlice) + 0.5) * (32.0 / uClSize);
  o = vec4(clTiled(p, 0), clTiled(p, 1), clTiled(p, 2), clTiled(p, 3)) * 0.5 + 0.5;
}
`;

  const SHAPES_FS = `
#include "skycloudbase"
uniform int uClSlice;
uniform float uClSize;
out vec4 o;
vec3 clBend(vec3 p) { return vec3(clNoise(p), clNoise(p.yzx + 17.3), clNoise(p.zxy - 9.7)); }
// how much dust is kept away from a direction
float clOpened(vec3 p) {
  vec3 d = normalize(p); float sum = 0.0;
  for (int i = uZero; i < 3; i++) { vec4 way = uClOpen[2 * i], reach = uClOpen[2 * i + 1]; sum += way.w * smoothstep(reach.x, reach.y, dot(d, way.xyz)); }
  return sum;
}
// dark lanes of dust beside the great cloud, drawn out along the galaxy
vec4 clLanes(vec3 p) {
  vec3 q = (uClLanes.xyz + p) * vec3(0.16, 0.62, 0.30) + 3.7;
  vec3 w = clBend(q * 1.05) * 0.50; w += clFine((q + w) * 2.9 + 5.0).xyz * 0.085;
  float n = clNoise((q + w) * 1.55) * 0.80 + clNoise(CL_M * (q + w) * 3.2) * 0.36 + uClLanes.w - clOpened(p);
  if (uClBall.w > 0.0) n -= 1.2 * (1.0 - smoothstep(0.90, 1.25, length(p - uClBall.xyz) / uClBall.w));   // a great cloud keeps them out
  return vec4(w, n);
}
// how far the noise is bent, and the large shapes: above 0 is inside a cloud
vec4 clLarge(vec3 p) {
  vec3 q = clDomain(p);
  vec3 w = clBend((uClForm.y > 0.0 ? clOwn(p) * uClGrainPar.xyz + 4.0 : q) * uClBends.x) * uClBends.y;
  w += clFine((q + w) * uClBends.z + uClForm.z).xyz * uClBends.w;
  vec3 r = q + w;
  float n = clNoise(r * uClShapeF.x) * uClShapeF.y + clNoise(CL_M * r * uClShapeF.z) * uClShapeF.w + uClAmount.x;
  n -= clOpened(p);
  if (uClBall.w > 0.0) n -= uClEdge.x * smoothstep(1.0 - uClEdge.y, 1.0 + uClEdge.y, length(p - uClBall.xyz) / uClBall.w);
  n -= uClEdge.z * clStep(uClEdge.w * 1.35, uClEdge.w * 0.35, length(p - uClLamp[0].xyz));
  if (uClLanes.w > -0.75) { vec4 other = clLanes(p); if (other.w > n) return other; }
  return vec4(w, n);
}
void main() { o = clLarge(uClBoxLow + vec3(gl_FragCoord.xy, float(uClSlice) + 0.5) / uClSize * uClBoxSize); }
`;

  // takes away every cloud that is too small to be one: it would hang in the sky like a scrap of paper
  const MEND_FS = `
uniform highp sampler3D uClRough;
uniform vec3 uClBoxSize;
uniform int uClSlice;
out vec4 o;
void main() {
  ivec3 at = ivec3(gl_FragCoord.xy, uClSlice);
  vec3 here = (vec3(at) + 0.5) / vec3(textureSize(uClRough, 0));
  // the share of cloud in a ball round here, from 26 directions
  float share = 0.0, total = 0.0;
  for (int i = uZero; i < 27; i++) {
    if (i == 13) continue;
    vec3 way = normalize(vec3(i % 3, (i / 3) % 3, i / 9) - 1.0) * 0.95 / uClBoxSize;
    for (int j = 0; j < 2; j++) {
      float far = 0.30 + 0.35 * float(j);
      share += smoothstep(-0.06, 0.06, textureLod(uClRough, here + way * far, 0.0).w) * far * far;
      total += far * far;
    }
  }
  vec4 s = texelFetch(uClRough, at, 0);
  s.w -= 0.6 * (1.0 - smoothstep(0.10, 0.24, share / total));
  o = s;
}
`;

  const SHADOW_FS = `
#include "skycloudbase"
#include "skycloudskin"
uniform int uClSlice;
uniform float uClSize;
out vec4 o;
float clDustToFire(vec3 p, vec3 fire, float reach, float so) {
  vec3 L = fire - p; float away = length(L); L /= away;
  float len = min(away * 0.94, reach);
  float sum = 0.0, s0 = 0.0;
  for (int i = uZero + 1; i <= 28; i++) {
    float s1 = len * pow(float(i) / 28.0, 1.6);
    sum += clDensity(clCoarse(p + L * (s0 + s1) * 0.5, 3.0, so), so) * (s1 - s0);
    s0 = s1;
  }
  return sum;
}
void main() {
  vec3 p = uClBoxLow + vec3(gl_FragCoord.xy, float(uClSlice) + 0.5) / uClSize * uClBoxSize;
  float so = clSoftness(p);
  vec4 res = vec4(0.0);
  for (int i = uZero; i < 3; i++) if (uClShadowReach[i] > 0.0) res[i] = clDustToFire(p, uClLamp[5 * i].xyz, uClShadowReach[i], so);
  // four ways out
  vec3 ways[4] = vec3[4](vec3(0.577, 0.577, 0.577), vec3(-0.577, -0.577, 0.577), vec3(-0.577, 0.577, -0.577), vec3(0.577, -0.577, -0.577));
  for (int i = uZero; i < 4; i++) for (int j = uZero; j < 2; j++)
    res.w += 0.25 * clDensity(clCoarse(p + ways[i] * (j == 0 ? 0.10 : 0.26), 3.0, so), so) * (j == 0 ? 0.12 : 0.2);
  o = res;
}
`;

  // ---------------------------------------------------------------------------------------------------------------
  // the march.  Uses SkyRay, SkyAcc and skyOver of skycosmos, and SKY_PX of the bake pass.
  WS.glsl.skycloud = `
#include "skycloudbase"
#include "skycloudskin"
#include "tonemapAgxInverse"
uniform highp sampler3D uClShadows;
uniform mat3 uClRot;            // from the sky of the world to the sky of the cloud: it puts the first fire beside the world
uniform float uClExposure;
uniform float uClSteps;         // steps inside the clouds for every e times further away
uniform float uClOctaves;       // sizes of noise at most; far away fewer are used
uniform vec4 uClWispsPar;       // share of the glowing gas that is drawn as wisps; how much fine dust; how fine; how curled
uniform vec3 uClContrast;       // of the gas, of the dust; z: how fine the folds of silk are
uniform vec4 uClRim;            // glow of the gas where the first fire eats into a cloud: colour; w: how far out it reaches (0: none)
uniform float uClBehind;        // how much more shadow light and haze one finds looking away from the first fire: for a far side that would be black
uniform int uClMeterOn;         // 1: not the sky but a reading of its light round the world, for the exposure
uniform vec3 uClMeterAxis;      // the middle of the default view, in the sky of the cloud
uniform vec2 uClMeterRing;      // cosines of the inner and the outer edge of the ring that is read: from the edge of the world to the corners of the picture
float clBehind(vec3 d) { return 1.0 + uClBehind * clStep(0.15, -0.55, dot(d, normalize(uClLamp[0].xyz))); }

// no more octaves than make sense at a distance: finer ones than two and a half pixels would be nothing but grain
float clOctavesAt(float t, float pixel, float fine) { return clamp(log2(0.4 / (t * pixel * fine)) * 0.966 + 1.0, 1.0, uClOctaves); }
// 1 on the side of a cloud that is turned away from the first fire, 0 on the side that faces it
float clLeeward(vec3 p) {
  vec3 L = normalize(uClLamp[0].xyz - p) * 0.14;
  return smoothstep(-0.05, 0.16, textureLod(uClShapes, clInBox(p + L), 0.0).w - textureLod(uClShapes, clInBox(p - L), 0.0).w);
}

// ---- solid clouds: how they are lit ----
// how much light a fire throws towards the viewer
vec3 clTowards(vec3 p, int i, vec3 rd, float g) {
  vec4 at = uClLamp[5 * i];
  vec3 L = at.xyz - p; float d2 = dot(L, L);
  float x = 1.0 + g * g - 2.0 * g * dot(rd, L) / sqrt(d2);
  return uClLamp[5 * i + 1].rgb * (0.35 + 0.65 * (1.0 - g * g) / (x * sqrt(x))) / (d2 + at.w * at.w);
}
vec3 clLamplight(vec3 p, vec3 d, float so, float octaves) {
  float hemmed = textureLod(uClShadows, clInBox(p), 0.0).w;
  vec3 sum = uClGloom.rgb * clBehind(d) * (0.30 + 0.70 * exp(-hemmed * uClGloom.w));
  // folded sheets shine where they face the fire, as silk does
  float sheen = uClNature.w > 0.0 ? mix(1.0, 1.70 - 1.45 * clLeeward(p), uClNature.w) : 1.0;
  // (one place in the code for all three fires, or the compiler copies it three times)
  for (int lamp = uZero; lamp < 3; lamp++) {
    if (lamp > 0 && uClShadowReach[lamp] <= 0.0) continue;
    // dust between here and the fire: the first bit worked out finely, the rest looked up in the box
    vec3 L = normalize(uClLamp[5 * lamp].xyz - p);
    int taps = lamp == 0 ? 4 : 2;
    float most = min(octaves, lamp == 0 ? 6.0 : 4.0);
    float dust = 0.0, s0 = 0.0;
    for (int i = uZero + 1; i <= taps; i++) {
      float x = float(i) / float(taps), s1 = 0.16 * x * sqrt(x) * mix(1.0, sqrt(x), 0.4);
      dust += clDensity(clCoarse(p + L * (s0 + s1) * 0.5, most, so), so) * (s1 - s0);
      s0 = s1;
    }
    dust += textureLod(uClShadows, clInBox(p + L * 0.16), 0.0)[lamp];
    // light that is thrown on again and again reaches deeper than light that comes straight
    vec3 b = uClLamp[5 * lamp + 2].rgb * dust;
    vec3 left = exp(-b) + 0.42 * exp(-0.30 * b) + 0.176 * exp(-0.09 * b) + 0.074 * exp(-0.027 * b);
    sum += clTowards(p, lamp, d, lamp == 1 ? 0.20 : 0.42) * left * (lamp == 0 ? sheen : 1.0);
  }
  return sum;
}
// the gas that the first fire boils off the clouds it shines on, close above their surface: its mean light between two places
vec3 clRimGlow(vec3 p, float n, float before) {
  vec2 t = clamp(vec2(before, n) / uClRim.w + 1.0, 0.0, 1.0); vec2 sum = uClRim.w * t * t * t * (1.0 - 0.5 * t);
  float there = abs(n - before) < 1e-4 ? t.x * t.x * (3.0 - 2.0 * t.x) : (sum.y - sum.x) / (n - before);
  vec3 L = uClLamp[0].xyz - p;
  return uClRim.rgb * there * exp(-textureLod(uClShadows, clInBox(p), 0.0).x * 60.0) / (dot(L, L) + 0.3);
}
// how thick the folded sheets lie between two places inside a cloud, for a mean of 1: known exactly, so that folds too fine to
// be seen turn into their mean and not into grain
float clFolds(float a, float b) {
  float k = uClContrast.z, way = b - a;
  if (abs(way) * k < 0.02) { float c = 0.5 + 0.5 * cos(k * 0.5 * (a + b)); return c * c * c * 3.2; }
  vec2 ab = vec2(a, b);
  vec2 s = sin(k * ab) * 15.0 / 32.0 + sin(2.0 * k * ab) * 3.0 / 32.0 + sin(3.0 * k * ab) / 96.0;
  return (0.3125 + (s.y - s.x) / (k * way)) * 3.2;
}
// the mean density between two places, if the field runs in a straight line from one value to the other
float clMeanDensity(float a, float b, float so) {
  if (abs(b - a) < 1e-4) return clDensity(0.5 * (a + b), so);
  float w = clSlope(so);
  vec2 u = clamp(vec2(a, b) / w, 0.0, 1.0);
  vec2 below = w * u * u * u * (1.0 - 0.5 * u) + max(vec2(a, b) - w, 0.0);   // the integral of the edge
  return (below.y - below.x) / (b - a) * mix(1.0, uClSlopes.z, so) * uClGrainPar.w;
}

// ---- wisps: thin gas and fine dust near by, on sheets round the viewer that are the same for every ray ----
#define CL_SHEETS 14
#define CL_NEAREST 1.15
vec2 clWisps(vec3 p, float octaves) {
  vec3 s = p; float a = 0.46; vec2 n = vec2(0.0);
  for (int i = uZero; i < 10; i++) {
    if (float(i) >= octaves) break;
    a *= min(octaves - float(i), 1.0);
    vec4 t = clFine(s);
    vec2 heaps = abs(t.xz) * 1.7 - 0.40, threads = 0.40 - abs(t.xz + 0.35 * t.yy) * 1.75;
    n += a * mix(i > 0 ? threads : heaps, t.xz, i > 4 ? 0.60 : 0.30);
    s = CL_M * s * 2.03 + 2.7 + t.yzw * uClWispsPar.w;
    a *= 0.60;
  }
  return n;
}
// gas glows brightest where it is pushed together: it rises quickly on the one side and trails away on the other
float clPushed(float n) {
  float k = uClContrast.x;
  float a = n + 0.03, b = n - 0.16;
  float folds = smoothstep(-0.075, 0.03, a) * exp(-max(a, 0.0) * 1.9 * k) + 0.8 * smoothstep(-0.06, 0.03, b) * exp(-max(b, 0.0) * 2.2 * k);
  return 0.52 * exp(n * k * 0.62) + 0.125 * k * folds;
}
void clSheet(vec3 d, float t, float thick, float octaves, out vec3 light, out vec3 through) {
  vec3 p = d * t;
  vec3 at = clOwn(p) * (uClNature.x > 0.0 ? vec3(uClNature.x) : uClGrainPar.xyz) + uClOrigin;   // not blown out with the clouds: that would draw an iris round the fire
  float edge = 1.0 - smoothstep(uClAmount.y * 0.62, uClAmount.y * 0.98, t);
  float air = 1.0 - smoothstep(8.0, 16.0, t);              // haze and fine dust end here, however far the great cloud stands
  vec3 q = clInBox(p);
  vec3 known = smoothstep(vec3(0.0), vec3(0.12), q) * (1.0 - smoothstep(vec3(0.88), vec3(1.0), q));   // the sheets reach further than the box
  vec4 box = textureLod(uClShadows, q, 0.0) * known.x * known.y * known.z;
  vec2 n = clWisps((at + clFine(at * uClBends.x + 3.7).xyz * uClBends.y * 0.5) * uClWispsPar.z, octaves);
  // the gas that the fires make glow, on average between the two ends of the sheet
  vec3 shaft = exp(-box.xyz * vec3(uClLamp[2].w, uClLamp[7].w, uClLamp[12].w));
  vec3 glow = vec3(0.0);
  for (int k = uZero; k < 3; k++) {
    vec3 g = d * mix(t - thick * 0.5, t + thick * 0.5, (float(k) + 0.5) / 3.0);
    for (int i = uZero; i < 3; i++) {
      vec4 close = uClLamp[5 * i + 3], wide = uClLamp[5 * i + 4];
      float away = distance(g, uClLamp[5 * i].xyz);
      glow += (close.rgb * exp(-away * close.w) + wide.rgb * exp(-away * wide.w)) * (uClHaze.w + (1.0 - uClHaze.w) * shaft[i]);
    }
  }
  glow /= 3.0;
  float patchy = clamp(0.5 + 1.3 * clFine(at * 0.95 + 23.0).w, 0.0, 1.0);   // thin gas gathers in wide patches
  float fold = mix(1.0, clPushed(n.x), uClWispsPar.x);
  light = glow * fold * edge + uClHaze.rgb * clBehind(d) * 1.55 * patchy * patchy * fold * air;
  float open = 1.0;
  for (int i = uZero; i < 3; i++) { vec4 way = uClOpen[2 * i], reach = uClOpen[2 * i + 1]; open *= 1.0 - min(way.w * 2.8, 0.8) * smoothstep(reach.x, reach.y, dot(d, way.xyz)); }
  float dust = uClWispsPar.y * air * open * pow(max(n.y + uClContrast.y, 0.0), 1.35) * 3.0;
  if (dust > 0.0) {
    vec3 lamps = uClGloom.rgb;
    for (int i = uZero; i < 3; i++) {
      // the heart is far beyond all wisps: its fire stands in for it much nearer, so no wisp may come close to that
      lamps += clTowards(i == 2 ? d * min(t, 5.0) : p, i, d, 0.45) * exp(-box[i] * 0.55 * uClLamp[5 * i + 2].rgb);
    }
    light += dust * uClSwallow * lamps;
  }
  through = exp(-uClSwallow * dust * thick);
  light *= thick * (0.5 + 0.5 * through);
}

#ifdef CL_PULSES
// ---- old pulses of light on their way out through the dust, worked out exactly where a ray crosses them ----
#define CL_MOST 16
uniform vec4 uClPulses;          // how strong, how thick for the way they have come, how many, how much of one shows where one looks straight through it
uniform vec4 uClPulseColor[2];   // of the youngest and of the oldest one
uniform vec4 uClPulseReach[2];   // how far each one has come
float gClShellAt[CL_MOST];
vec3 gClShellLight[CL_MOST];
int gClShells;
void clInsert(float at, vec3 light) {
  if (gClShells >= CL_MOST) return;
  int k = gClShells;
  for (int j = uZero; j < CL_MOST; j++) {
    if (k <= 0 || gClShellAt[k - 1] <= at) break;
    gClShellAt[k] = gClShellAt[k - 1]; gClShellLight[k] = gClShellLight[k - 1]; k--;
  }
  gClShellAt[k] = at; gClShellLight[k] = light; gClShells++;
}
// how much dust a pulse lights up at a place: marbled sheets, and wide hollows without any
float clLitDust(vec3 p, float octaves, float clear) {
  vec3 q = clOwn(p) + uClOrigin;
  vec4 wide = clFine(q * 0.50 + 3.0), close = clFine(CL_M * q * 1.15 + wide.yzw * 0.4);
  float there = smoothstep(-0.06, 0.36, 0.62 * wide.x + 0.44 * close.x - 0.02);
  if (there <= 0.0) return 0.0;
  vec3 s = CL_M * (q * 1.9 + close.yzw * 0.26); float n = 0.0, a = 0.5;
  for (int k = uZero; k < 9; k++) {
    if (float(k) >= octaves) break;
    vec4 t = clFine(s);
    n += a * min(octaves - float(k), 1.0) * mix(t.x, 0.42 - abs(t.x + 0.3 * t.y) * 1.9, k > 3 ? 0.45 : 0.78);
    s = CL_M * s * vec3(2.02, 2.10, 1.94) + t.yzw * 0.28 + 1.7; a *= 0.64;
  }
  return there * exp((5.0 * n - 0.55) * clear - 0.30);
}
// the dust slows a pulse a little here and there, so it is no perfect sphere; way: a direction out of the first fire
float clSlowed(vec3 way, float r, int i) {
  vec3 q = way * 1.15 + float(i) * 0.35; vec4 t = clFine(q), u = clFine(q * 2.3 + t.yzw * 0.4 + 4.0);
  return r * (1.0 + 0.050 * t.x + 0.022 * u.x);
}
float clWayThrough(float h, float thick) { return h / (1.0 + h * h / thick); }
// all pulses that a ray crosses, near ones first
void clCrossings(vec3 d, float pixel) {
  gClShells = 0;
  int shells = int(uClPulses.z);
  vec3 c = uClLamp[0].xyz; float along = dot(c, d); vec3 nearest = d * along - c; float b2 = dot(nearest, nearest);
  for (int i = uZero; i < shells; i++) {
    float full = uClPulseReach[i / 4][i % 4], thick = uClPulses.y;
    float edge = clSlowed(nearest / max(sqrt(b2), 1e-4), full, i);   // its outline is where the ray just touches it
    if (b2 >= edge * edge) continue;
    float touch = sqrt(edge * edge - b2);
    float age = float(i) / float(max(shells - 1, 1));                // young ones are bright, old ones have changed their colour
    vec3 light = mix(uClPulseColor[0].rgb, uClPulseColor[1].rgb, age) * mix(1.0, 0.50, age) * uClPulses.x;
    for (int side = uZero; side < 2; side++) {
      float sgn = float(side) * 2.0 - 1.0;
      float r = clSlowed(normalize(d * (along + sgn * touch) - c), full, i);
      float h = mix(sqrt(max(r * r - b2, 0.0)), touch, exp(-6.0 * touch / full));   // near the outline both agree
      float at = along + sgn * h;
      if (at < 0.35) continue;
      float octaves = clamp(log2(0.4 / (at * pixel * 1.9)) + 1.0, 1.0, 8.0);
      // where the ray runs along a pulse it crosses more of it: the bright rim.  It crosses so much dust there that the marbling blurs
      float clear = mix(0.30, 1.0, smoothstep(0.05, 0.60, h / full));
      // a thin front, and a faint glow left behind it; where one looks straight through a pulse it is nearly empty
      float way = clWayThrough(h / full, thick) + 0.10 * clWayThrough(h / full, thick * 6.0);
      float much = mix(uClPulses.w, 1.0, exp(-5.0 * h / full));
      clInsert(at, light * way * much * clLitDust(d * at, octaves, clear) * smoothstep(0.35, 1.3, at));
    }
  }
}
#endif

// ---- all thin things of a ray in the order in which it meets them ----
struct ClThin { int sheet; float at; float every; int shell; };
bool clGone(vec3 through) { return max(through.x, max(through.y, through.z)) < 0.006; }
void clPassThin(inout vec3 light, inout vec3 through, inout ClThin th, vec3 d, float upTo, float pixel) {
  for (int j = uZero; j < 32; j++) {
    float shell = 1e9;
#ifdef CL_PULSES
    if (th.shell < gClShells) shell = gClShellAt[th.shell];
#endif
    float sheet = th.sheet < CL_SHEETS ? th.at : 1e9;
    if (min(shell, sheet) > upTo || clGone(through)) return;
    if (shell < sheet) {
#ifdef CL_PULSES
      light += through * gClShellLight[th.shell];
#endif
      th.shell++;
    } else {
      vec3 l, t;
      clSheet(d, sheet, sheet * (th.every - 1.0), clOctavesAt(sheet, pixel, uClWispsPar.z), l, t);
      light += through * l; through *= t;
      th.sheet++; th.at *= th.every;
    }
  }
}

// looks along a ray and gathers light: from the solid clouds step by step, from the wisps sheet by sheet, and from the pulses where the ray crosses them
void clLook(vec3 d, float start, float pixel, out vec3 light, out vec3 through) {
  light = vec3(0.0); through = vec3(1.0);
#ifdef CL_PULSES
  clCrossings(d, pixel);
#endif
  ClThin th;
  th.shell = 0; th.sheet = 0;
  th.every = pow(max(uClAmount.y, 16.0) / CL_NEAREST, 1.0 / float(CL_SHEETS)); th.at = CL_NEAREST * sqrt(th.every);
  // how far the ray runs before it leaves the box or the reach of the volume
  vec3 way = mix(d, vec3(1e-6), lessThan(abs(d), vec3(1e-6)));
  vec3 m = max(uClBoxLow / way, (uClBoxLow + uClBoxSize) / way);
  float leave = min(min(m.x, min(m.y, m.z)), uClAmount.y);
  float h = 1.0 / uClSteps;
  float so = 0.0, soft = 0.0, softAt = -1.0;
  // Between two finds the field is taken as a straight line, and the dust along that line is known exactly.  Where a ray enters
  // a cloud it goes back to the surface and takes its steps from there.  So neighbouring rays see the same thing, wherever they
  // started, and neither grain nor rings appear.
  float t = exp(h * start), ds = 0.0, before = -1.0, litAt = -1.0, pace = 1.0;
  vec3 shine = vec3(0.0);
  for (int j = uZero; j < 2000; j++) {
    vec3 p = d * t;
    // far clouds are softer: air lies in between
    if (t - softAt > 0.12) {
      softAt = t;
      soft = max(clSoftness(p), uClNature.x > 0.0 ? 0.62 * smoothstep(2.0, 6.0, t) : 0.40 * smoothstep(5.0, 13.0, t));
    }
    so = uClNature.z > 0.0 ? mix(soft, 1.0, uClNature.z * clLeeward(p)) : soft;
    float clear = (1.0 - smoothstep(uClAmount.z, uClAmount.w, t)) * 0.8;
    float most = clOctavesAt(t, pixel, uClSkin.x * uClGrainPar.x);
    float fine = min(t * h, 0.035);
    float n = 0.0;
    for (int back = uZero; back < 2; back++) {
      ClSkin k = clBegin(d * t, so); k.n -= clear;
      clGrow(k, most, -0.03, clSlope(so));
      n = k.n;
      if (back > 0 || n <= 0.0 || before > 0.0) break;
      pace = 0.16;                                // just came in: go back to the surface
      if (ds <= fine * 0.25) break;
      float over = ds * n / (n - before) - fine * 0.10;
      ds = max(ds - over, 1e-5); t -= over; before = min(before, -1e-4);
    }
    // Outside, the way to the next surface is guessed from how far below 0 the field is.  A ray that runs close along one looks closely.
    if (n > 0.0) pace = min(pace * 1.6, 1.0);
    float outside = clamp((-n - 0.12) * uClForm.w, fine * mix(0.14, 1.1, smoothstep(0.012, 0.09, -n)), 0.60 * uClForm.w);
    float nextStep = n <= 0.0 ? outside : fine * 1.5 * pace;
    clPassThin(light, through, th, d, t, pixel);
    if (uClRim.w > 0.0 && max(n, before) > -uClRim.w && min(n, before) < 0.0) light += through * clRimGlow(p, n, before) * ds;
    if (max(n, before) > 0.0) {
      if (t - litAt > fine * 0.9 * pace) {
        vec3 lit = clLamplight(d * t, d, so, most);
        shine = before <= 0.0 || litAt < 0.0 ? lit : 0.5 * (shine + lit);
        litAt = t;
      }
      float dust = clMeanDensity(before, n, so);
      if (uClNature.w > 0.0) dust *= mix(1.0, clFolds(before, n), uClNature.w);
      vec3 a = exp(-uClSwallow * dust * ds);
      light += through * shine * (1.0 - a);
      through *= a;
    }
    if (t >= leave || clGone(through)) break;
    ds = min(nextStep, max(leave - t, 1e-4)); before = n;
    t += ds;
  }
  clPassThin(light, through, th, d, 1e8, pixel);
}

const float CL_STARS_BEFORE = 0.3;      // the share of a sky's stars that stand before the cloud
void skyCloudLayer(SkyRay r, inout SkyAcc a) {
  // the angle of a pixel: a texel covers less of the sky towards the edges of a cube face
  float pixel = r.fp * max(abs(r.d.x), max(abs(r.d.y), abs(r.d.z)));
  // every ray starts its steps somewhere else, or they would draw rings
  float start = float(clPcg(uvec3(uvec2(SKY_PX), uint(uFace))).x >> 8u) / 16777216.0;
  vec3 d = uClRot * r.d;
  if (uClMeterOn == 1) {
    // 64 x 32 directions on a golden spiral over the ring, spread evenly over its area
    float i = floor(SKY_PX.x) + 64.0 * floor(SKY_PX.y);
    float z = mix(uClMeterRing.x, uClMeterRing.y, (i + 0.5) / 2048.0), phi = i * 2.39996323;
    vec3 side = normalize(cross(uClMeterAxis, abs(uClMeterAxis.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
    d = uClMeterAxis * z + (side * cos(phi) + cross(uClMeterAxis, side) * sin(phi)) * sqrt(max(1.0 - z * z, 0.0));
    pixel = 2.0 / 256.0; start = 0.5;
  }
  vec3 light, through;
  clLook(d, start, pixel, light, through);
  if (uClMeterOn == 1) { a.L = light; return; }
  // The clouds were painted to be seen through the film curve of the ACES tone map.  The post stage shows the sky through AgX, which
  // is flatter: gaps would turn navy and the colours grey.  So the light is developed here as it was painted, then carried back
  // through AgX: at exposure 1 the default tone map shows the colours as painted.
  vec3 tint = a.pop.rgb;
  float behind = a.dens;                    // the stars there are in this direction, before the cloud
  skyOver(a, tonemapAgxInverse(tonemapAces(light * uClExposure)), through, 0.0);
  // a cloud hides the stars behind it sooner than it hides light, and does not colour those that still show.  Some stars stand
  // before the dust, though: without them a viewer deep inside, with thick cloud every way, would see none at all.
  float open = dot(through, vec3(0.3333333));
  a.dens = behind * mix(CL_STARS_BEFORE, 1.0, open * open);
  a.pop.rgb = mix(a.pop.rgb, tint, 0.8);
}
`;

  // ---------------------------------------------------------------------------------------------------------------
  // CPU side

  // How bright a cloud may be round the world: [a share of the ring, the light that share must stay below], in the units the clouds
  // were painted in.  The planet stays the hero: 0.32 shows as about 175 of 255, below its own clouds.  Never dimmer than this.
  const LIMITS = [[0.90, 0.20], [0.99, 0.32]];
  const DIMMEST = 0.12;

  /**
   * The share of its light a cloud keeps, from a reading of it (RGBA floats) and the exposure it was painted for: all of it where
   * it is within the limits, less where it is brighter, and never more than painted.
   */
  function keep(rgba, painted) {
    const light = [];
    for (let i = 0; i < rgba.length; i += 4) light.push(0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]);
    light.sort((a, b) => a - b);
    const below = (share) => light[Math.min(light.length - 1, Math.floor(light.length * share))];
    const most = Math.min(1, ...LIMITS.map(([share, limit]) => limit / Math.max(below(share) * painted, 1e-6)));
    return Math.max(most, Math.min(1, DIMMEST / painted));
  }

  /** steps and octaves of the march by quality tier; the preview cube uses the first */
  const DETAIL = { preview: [60, 7], low: [60, 7], medium: [80, 8], high: [100, 9], ultra: [100, 9], max: [120, 9] };
  const GRAIN = 256;

  const frameOf = (f) => { const r = v3.normalize(v3.cross(f, [0, 1, 0])); return [r, v3.cross(r, f), f]; };   // right, up, forward
  /** the product a b of two column-major 3 x 3 matrices */
  const mul = (a, b) => [0, 1, 2].flatMap((col) => [0, 1, 2].map((row) => a[row] * b[3 * col] + a[3 + row] * b[3 * col + 1] + a[6 + row] * b[3 * col + 2]));
  /** a turn by `angle` round the unit axis n (column-major) */
  function about(n, angle) {
    const c = Math.cos(angle), s = Math.sin(angle), t = 1 - c, [x, y, z] = n;
    return [t * x * x + c, t * x * y + s * z, t * x * z - s * y, t * x * y - s * z, t * y * y + c, t * y * z + s * x, t * x * z + s * y, t * y * z - s * x, t * z * z + c];
  }
  /** the rotation (column-major, for a mat3) that takes the direction a to the direction b and keeps up up as far as it can */
  function turnOnto(a, b) {
    const A = frameOf(a), B = frameOf(b), m = [];
    for (let col = 0; col < 3; col++) for (let row = 0; row < 3; row++) m.push(B[0][row] * A[0][col] + B[1][row] * A[1][col] + B[2][row] * A[2][col]);
    return m;
  }

  /**
   * The cloud of a cosmos sky, asked for by the nebula intent {cloud, cloudAt, cloudTurn, cloudVariant, brightness} and the
   * options of WS.gen.sky.NEBULA: the uniforms of its passes.  The nebula module hands over to this when the intent names a cloud.
   *   cloudAt      [x, y] on the default picture where the first fire stands        cloudTurn false: leave the cloud's sky as it is
   *   cloudVariant 0: the cloud as it is written down, not another one of its kind  brightness: multiplier of its light
   * `meter`: the exposure it was painted for, when the sky is to be read and dimmed round the world (not when it is left as it is).
   */
  function layout(ctx) {
    const I = ctx.intent;
    const written = WS.gen.sky.cloudRecipe(I.cloud, ctx.rng.fork('cloud'), I.cloudVariant !== 0);
    if (!written) return null;
    const c = WS.gen.sky.shapeCloud(written, I);
    const move = (key, most) => clamp(Number(I[key]) || 0, -most, most);
    const at = I.cloudAt || [0.44, 0.04];
    // (seen from outside the heart stands a little further from the world, or the world would hide the cloud)
    const out = 1 + 0.35 * clamp(Number(I.distance) || 0, 0, 1);
    const target = ctx.view.onScreen(at[0] * out + move('heartX', 0.5), at[1] + move('heartY', 0.3));
    const fire = v3.normalize(c.lamps[0].at);
    let rot = I.cloudTurn === false ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : turnOnto(target, fire);
    // turned round the heart: the first fire stays where it is, the rest of the cloud goes round it
    const roll = (Number(I.roll) || 0) * (Math.PI / 180);
    if (roll && I.cloudTurn !== false) rot = mul(about(fire, roll), rot);
    const painted = Math.sqrt(c.gain), exposure = painted * clamp(I.brightness ?? 1, 0, 3);
    // the ring round the world that the meter reads: from the edge of the disc to the corners of a 16:9 picture
    const tanY = Math.tan(((ctx.view.fov ?? 35) * Math.PI) / 360), axis = [0, 1, 2].map((i) => rot[i] * ctx.view.fwd[0] + rot[3 + i] * ctx.view.fwd[1] + rot[6 + i] * ctx.view.fwd[2]);
    if (ctx.shared) {
      ctx.shared.hero = { dir: target };
      // the star at the source of the pulses of a light echo (cloud to world: the transpose of the rotation)
      const dir = [0, 1, 2].map((i) => rot[3 * i] * fire[0] + rot[3 * i + 1] * fire[1] + rot[3 * i + 2] * fire[2]);
      if (c.beacon && ctx.shared.brightStars) ctx.shared.brightStars.push({ dir, flux: c.beacon.flux, color: c.beacon.color, spikes: 0.5 });
    }
    const [cos, sin] = c.turn, stand = c.stand || [0, 0, 0];
    const uniforms = {
      uClOn: 1,                               // not a shader uniform: tells the bake plan to march a cloud
      uClRot: rot, uClExposure: exposure,
      uClMeterAxis: axis, uClMeterRing: [Math.cos(Math.atan(0.98 * tanY)), Math.cos(Math.atan(Math.hypot(1, 16 / 9) * tanY))],
      uClFrame: [cos, 0, sin, stand[0], 0, 1, 0, stand[1], -sin, 0, cos, stand[2]],
      uClGrainPar: c.grain, uClOrigin: c.origin, uClBends: c.bends, uClShapeF: c.shapes, uClSkin: c.skin, uClForm: c.form,
      uClSoft: c.soft, uClSlopes: c.slopes, uClAmount: c.amount, uClBall: c.ball, uClEdge: c.edge, uClSwallow: c.swallow,
      uClGloom: c.gloom, uClHaze: c.haze, uClBehind: c.behind, uClWispsPar: c.wisps, uClContrast: c.contrast, uClNature: c.nature, uClRim: c.rim, uClLanes: c.lanes,
      uClBoxLow: c.boxLow, uClBoxSize: c.boxSize, uClShadowReach: c.shadowReach,
      uClOpen: c.openings.flatMap(([x, y, z, much, from, to]) => [x, y, z, much, from, to, 0, 0]),
      uClLamp: c.lamps.flatMap((l) => [...l.at, l.size, ...l.color, 0, ...l.bite, l.shaft, ...l.near, ...l.wide]),
    };
    if (c.pulses) Object.assign(uniforms, { uClPulses: c.pulses, uClPulseColor: c.pulseColors.flatMap((v) => [...v, 0]), uClPulseReach: c.pulseReach });
    // anything that changes what is marched bakes the sky again
    const key = [I.cloud, ...Object.values(uniforms).map((x) => (Array.isArray(x) ? x.map((v) => +(+v).toFixed(4)) : typeof x === 'number' ? +x.toFixed(4) : x))];
    return { uniforms, key, cost: 2, meter: I.cloudTurn === false ? null : painted };
  }

  /** the programs of the box passes (created on first use) */
  function programs(glu) {
    const make = (fs, name) => WS.core.Passes.screenSchedule(glu, fs, { name, priority: 1, heavy: true });
    return { grain: make(GRAIN_FS, 'sky-cloud-grain'), shapes: make(SHAPES_FS, 'sky-cloud-shapes'), mend: make(MEND_FS, 'sky-cloud-mend'), shadow: make(SHADOW_FS, 'sky-cloud-shadow') };
  }

  /**
   * The boxes of one cloud.  Nothing is worked out yet: `tasks` is the list of short draws that fill them, in order, for a task queue.
   * After they have run, `textures()` gives the uniforms of the march.  dispose() frees the video memory.
   */
  function boxes(glu, uniforms, quality) {
    const gl = glu.gl, progs = programs(glu);
    const size = quality === 'low' || quality === 'medium' ? 128 : 192;
    const made = [];
    const texture = (n, format, wrap) => {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_3D, t);
      gl.texStorage3D(gl.TEXTURE_3D, 1, format, n, n, n);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, axis, wrap);
      gl.bindTexture(gl.TEXTURE_3D, null);
      made.push(t);
      return t;
    };
    const tex = {};
    let fbo = null;
    const slice = (target, n, z, prog, values) => {
      fbo ||= gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, target, 0, z);
      gl.viewport(0, 0, n, n);
      glu.resetState();
      prog.use().set(values).set({ uClSlice: z, uClSize: n });
      glu.drawFullscreen();
    };
    const drop = (t) => { gl.deleteTexture(t); made.splice(made.indexOf(t), 1); };
    const tasks = [];
    // so many slices in one task, and what the task counts for on the queue
    const stage = (n, per, first, draw) => {
      for (let z0 = 0; z0 < n; z0 += per) {
        tasks.push({ run: () => { if (z0 === 0) first(); for (let z = z0; z < Math.min(n, z0 + per); z++) draw(z); }, cost: 2 });
      }
    };
    stage(GRAIN, 32, () => { tex.grain = texture(GRAIN, gl.RGBA8, gl.REPEAT); }, (z) => slice(tex.grain, GRAIN, z, progs.grain, {}));
    stage(size, 16, () => { tex.rough = texture(size, gl.RGBA16F, gl.CLAMP_TO_EDGE); },
      (z) => slice(tex.rough, size, z, progs.shapes, { ...uniforms, uClGrain: tex.grain }));
    stage(size, 16, () => { tex.shapes = texture(size, gl.RGBA16F, gl.CLAMP_TO_EDGE); },
      (z) => slice(tex.shapes, size, z, progs.mend, { uClRough: tex.rough, uClBoxSize: uniforms.uClBoxSize }));
    stage(size, 4, () => { drop(tex.rough); tex.shadows = texture(size, gl.RGBA16F, gl.CLAMP_TO_EDGE); },
      (z) => slice(tex.shadows, size, z, progs.shadow, { ...uniforms, uClGrain: tex.grain, uClShapes: tex.shapes }));
    return {
      tasks,
      textures: () => ({ uClGrain: tex.grain, uClShapes: tex.shapes, uClShadows: tex.shadows }),
      dispose() {
        for (const t of made.splice(0)) gl.deleteTexture(t);
        if (fbo) gl.deleteFramebuffer(fbo);
        fbo = null;
        tasks.length = 0;
      },
    };
  }

  WS.render.skyCloud = {
    DETAIL, LIMITS, layout, programs, boxes, keep,
    sources: { grain: GRAIN_FS, shapes: SHAPES_FS, mend: MEND_FS, shadow: SHADOW_FS },     // for the tests
    /** the march's steps and octaves for a quality tier */
    detail: (quality) => { const [uClSteps, uClOctaves] = DETAIL[quality] || DETAIL.high; return { uClSteps, uClOctaves }; },
  };
})();
