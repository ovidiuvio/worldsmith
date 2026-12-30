// Stars: what is resolved one by one.  See docs/SKY.md (module "stars").  Variant A ("stars-a"): photometric, the stars of a population.
//
//   chunk "skystars"      per pixel, every frame:  vec3 stars(vec3 rd)          the classic five layers (kept as they were: the classic sky uses them)
//                                                   vec3 skyStarsPixel(vec3 rd)  the cosmos stars: the field, the heroes, the clusters and the grain of the glow
//   chunk "skystarsbake"  in the bake:             void skyStarsBake(SkyRay r, inout SkyAcc a)   the glow, the density and the age of the star clusters
//   WS.render.skyModules.stars = { layout(ctx), frame(ctx, frame) }
//
// What the sky cube gives the per-pixel pass: uSkyCube.a = how many stars there are to resolve in this direction (relative; 1 = ordinary), and
// uSkyPop (cosmos only) = their tint (rgb, dust reddens) and age (a: 0 old and red .. 1 young and blue).
//
// THE MODEL.  The stars are a population drawn from a luminosity function, not a texture.
//   * The field: N(>F) = count * F^-slope above F = 1 and F^-faint below (many faint, few bright), cut into nine flux bins (a geometric ladder of peak
//     flux F, from 0.012/depth to 12, and a ninth one, 12 to 70, with the few brightest).  A bin is a grid of cells on the six faces of a cube (a map of
//     nearly equal angle: all cells are about as large; the cells of a bin are 1.62 times larger than those of the bin before it), at most one star per cell, at
//     a position and with a flux that are hashes of the cell.  The chance of a star in a cell is the number the luminosity function gives for the
//     bin, times (the density of the baked sky)^gamma: the stars crowd where the sky is dense (the band, the clusters) and thin out in the dark.
//     The grids do not turn with the layers and are not related to the view: a star is where it is whatever the picture, and a picture is a lookup.
//   * Colour: the temperature of a star follows the population of the direction (uSkyPop.a: young = hot and blue-white, old = cool and orange; the
//     brightest stars of a field are often cool giants), tinted by the dust (uSkyPop.rgb).  A 16 step ramp of blackbody colours, 2400 .. 25000 K.
//   * The point spread function conserves flux: a Gaussian core of at least 0.55 px (so a sub-pixel star is a dim point and never a flicker when
//     the camera moves) and Moffat wings; a layer fades out where its cells are only a few pixels wide (the stars there are the grain of the glow).
//   * Heroes: the few brightest stars (flux 12 .. 70, HDR: the post blooms them) and the named stars of the other modules (ctx.shared.brightStars)
//     get diffraction spikes (the same pattern for all, as in a photograph; short, and only on the very brightest: more of them reads as stickers),
//     wings and a little chromatic dispersion at the tips of the spikes.
//   * Lensing: near a black hole a star's image stays a round point (its offset on the screen goes through the inverse derivative of the lens map)
//     and has no spikes: spikes are made in the camera, and bent ones look like drawn curls.
//   * Clusters: a hero cluster beside the planet (open: a few dozen blue-white stars, a faint blue haze and a red giant or two; globular: a dense
//     round swarm that melts into a warm unresolved glow at its heart and resolves to single stars at its edge) and a few small ones across the sky.
//     Each cluster is its own population (its own luminosity function, profile and age); its glow and density are baked, its stars are per pixel.
//   * Grain: the glow of the band is not smooth fog (kept gentle: strong grain reads as static).  A positive-skew noise of the direction, about two pixels wide, modulates it where the sky is
//     dense (the unresolved stars): it fades at the far corners of a very wide picture, where a flat projection stretches everything.
//
// INTENT (spec.sky.cosmos.stars, or the skycfg URL parameter {"stars": {...}}; every key is optional, {} is the default sky; out of range values are clamped).
//   density   0 .. 8      (1)    how many stars, everywhere (the luminosity function times this)
//   depth     0.25 .. 4   (1)    how faint the faintest star is (the faint limit is 0.012 / depth): more makes dust of stars when one looks closely
//   band      0 .. 3      (1)    how strongly the stars follow the density of the sky (the Milky Way): 0 = an even field, 3 = a field that empties away from the band
//   slope     0.8 .. 2    (1.3)  the slope of the luminosity function for the stars brighter than 1: larger = fewer bright stars
//   faint     0.8 .. 2.6  (slope + 0.4)  the slope below 1: larger = more faint stars per bright one
//   dust      0 .. 1      (0.15) the share of the faintest stars that is spread over the whole sky instead of only where the sky is dense
//   count     50 .. 20000 (800)  the number of stars brighter than flux 1 in the whole sky (the scale of the luminosity function)
//   bright    0.25 .. 4   (1)    how bright the heroes are (the flux scale of the few stars with spikes: 12 .. 70 times this; and of the composed one)
//   heroes    0 .. 4      (1)    how many stars with spikes (0 = none, not even the composed one)
//   spikes    0 | 4 | 6 | 8 (random: 4 or 6)   the number of arms of the diffraction spikes (0 = none)
//   spikeAngle  degrees   (random) the angle of the spike pattern
//   colour    0 .. 1.5    (1)    the saturation of the star colours: 0 = white stars
//   size      0.5 .. 2.5  (1)    how large the dot of a star is: larger is rounder and, its peak being the same, brighter (the great clouds use it)
//   grain     0 .. 2      (0.26) the strength of the grain of the glow
//   hero      "none" | "open" | "globular"  (drawn: 60 % none, 24 % open, 16 % globular)   the cluster that is composed beside the planet
//   clusters  0 .. 4      (3)    small clusters of random kinds across the sky
//
// COST.  per pixel ~1.3 (35 deg) .. 1.7 ms (100 deg) at 1080p on an Apple GPU through ANGLE, measured as the minimum over rounds on a loaded machine (the
// hash of the four cells of a layer is done in one vector, the density is fetched twice per pixel, once more for the few stars that are in reach);
// the bake adds only the clusters (a few ms).  Uniforms: 106 vec4 in the per-pixel program, 40 in the bake.
(function () {
  'use strict';
  const WS = window.WS;

  WS.glsl.skystars = `
#ifdef HAS_LENS
#include "skylens"
#else
const float uLensKind = 0.0;
const vec3 uLensPos = vec3(0.0);
const vec4 uLensA = vec4(0.0);
vec3 skyLensDir(vec3 d, out float mag) { mag = 1.0; return d; }
#endif
const float PI4 = 0.78539816339744831;
vec3 faceDir(int f, vec2 uv) { return cubeDir(f, tan(uv * PI4) * 0.5 + 0.5); }
// equi-angular cube coordinates in [-1,1] (nearly uniform solid angle per cell)
void faceCoords(vec3 d, out int f, out vec2 uv) {
  vec3 a = abs(d);
  vec2 c;
  if (a.x >= a.y && a.x >= a.z) { f = d.x > 0.0 ? 0 : 1; c = vec2(d.x > 0.0 ? -d.z : d.z, -d.y) / a.x; }
  else if (a.y >= a.z) { f = d.y > 0.0 ? 2 : 3; c = vec2(d.x, d.y > 0.0 ? d.z : -d.z) / a.y; }
  else { f = d.z > 0.0 ? 4 : 5; c = vec2(d.z > 0.0 ? d.x : -d.x, -d.y) / a.z; }
  uv = atan(c) / PI4;
}
float u01(uint h) { return float(h >> 8u) * (1.0 / 16777216.0); }
// visual sky population: mostly A..K, a few blue giants and red dwarfs
vec3 starColor(float u) {
  float T = u < 0.08 ? mix(14000.0, 30000.0, u / 0.08)
    : u < 0.30 ? mix(7600.0, 11500.0, (u - 0.08) / 0.22)
    : u < 0.46 ? mix(6100.0, 7600.0, (u - 0.30) / 0.16)
    : u < 0.63 ? mix(5100.0, 6100.0, (u - 0.46) / 0.17)
    : u < 0.88 ? mix(3700.0, 5100.0, (u - 0.63) / 0.25)
    : mix(2600.0, 3700.0, (u - 0.88) / 0.12);
  vec3 c = blackbodyChroma(T);
  c /= max(luma(c), 0.05);
  return mix(vec3(1.0), c, 0.92);
}
vec2 toPixel(vec3 d) {
  float z = max(dot(d, uCamForward), 1e-3);
  vec2 ndc = vec2(dot(d, uCamRight) / (uAspect * uTanHalfFov), dot(d, uCamUp) / uTanHalfFov) / z;
  return (ndc * 0.5 + 0.5) * uResolution;
}

// one candidate star of a cell grid; returns radiance at this pixel
vec3 starCell(ivec2 cell, int face, vec2 g, float N, float prob, vec2 flux, float aff, float margin, uint seed,
              float cut, float pxCell) {
  uvec3 h = pcg3d(uvec3(uvec2(cell), uint(face)) + uvec3(seed, seed * 3u + 11u, seed * 7u + 5u));
  float u0 = u01(h.x);
  if (u0 >= prob * (1.0 + 11.0 * aff)) return vec3(0.0);
  vec2 sp = vec2(cell) + margin + vec2(u01(h.y), u01(h.z)) * (1.0 - 2.0 * margin);
  vec2 dg = (g - sp) * pxCell;
  if (dot(dg, dg) > cut * cut * 2.2) return vec3(0.0);
  vec3 sd = faceDir(face, sp / N * 2.0 - 1.0);
  float dens = textureLod(uSkyCube, sd, 1.0).a;
  if (u0 >= prob * mix(1.0, dens, aff)) return vec3(0.0);
  vec2 dp = gl_FragCoord.xy - toPixel(sd);
  float r2 = dot(dp, dp);
  if (r2 >= cut * cut) return vec3(0.0);
  uvec3 h2 = pcg3d(h ^ uvec3(0x68bc21ebu, 0x02e5be93u, 0x967a889bu));
  // Euclidean luminosity function: many faint, few bright
  float F = flux.x * pow(1.0 - u01(h2.x) * (1.0 - pow(flux.x / flux.y, 1.5)), -0.66667);
  float w = 1.0 - r2 / (cut * cut);
  return starColor(u01(h2.y)) * F * exp(-r2 / (2.0 * uStarSigma * uStarSigma)) * saturate(w * 3.0);
}

vec3 starLayer(int face, vec2 uv, float N, float prob, vec2 flux, float aff, float margin, uint seed, bool quad) {
  vec2 g = (uv * 0.5 + 0.5) * N;
  float pxCell = (2.0 * PI4 / N) / uPixelAngle;
  float fade = smoothstep(2.6, 4.2, pxCell);
  float cut = uStarSigma * 3.1;
  prob = min(prob * uStarDensity, 0.98);
  vec3 s = vec3(0.0);
  if (fade > 0.0) {
    if (quad) {
      ivec2 b = ivec2(floor(g - 0.5));
      for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) {
        ivec2 c = b + ivec2(i, j);
        if (c.x < 0 || c.y < 0 || c.x >= int(N) || c.y >= int(N)) continue;
        s += starCell(c, face, g, N, prob, flux, aff, margin, seed, cut, pxCell);
      }
    } else {
      ivec2 c = clamp(ivec2(floor(g)), ivec2(0), ivec2(int(N) - 1));
      s = starCell(c, face, g, N, prob, flux, aff, margin, seed, cut, pxCell);
    }
  }
  return s * fade;
}

// the few bright stars: core, soft halo and a faint four-point diffraction cross
vec3 brightStars(int face, vec2 uv, uint seed) {
  const float N = 5.0;
  vec2 g = (uv * 0.5 + 0.5) * N;
  ivec2 c = clamp(ivec2(floor(g)), ivec2(0), ivec2(int(N) - 1));
  uvec3 h = pcg3d(uvec3(uvec2(c), uint(face)) + uvec3(seed, seed * 3u + 11u, seed * 7u + 5u));
  if (u01(h.x) >= min(0.52 * sqrt(uStarDensity), 0.85)) return vec3(0.0);
  const float margin = 0.14;
  vec2 sp = vec2(c) + margin + vec2(u01(h.y), u01(h.z)) * (1.0 - 2.0 * margin);
  float pxCell = (2.0 * PI4 / N) / uPixelAngle;
  float cut = 52.0 * uResScale;
  vec2 dg = (g - sp) * pxCell;
  if (dot(dg, dg) > cut * cut * 2.2) return vec3(0.0);
  vec3 sd = faceDir(face, sp / N * 2.0 - 1.0);
  vec2 dp = gl_FragCoord.xy - toPixel(sd);
  float r = length(dp);
  if (r >= cut) return vec3(0.0);
  uvec3 h2 = pcg3d(h ^ uvec3(0x68bc21ebu, 0x02e5be93u, 0x967a889bu));
  float u = u01(h2.x);
  float F = 2.2 * pow(1.0 - u * (1.0 - pow(2.2 / 34.0, 1.2)), -0.8333);
  vec3 col = starColor(u01(h2.y));
  float s2 = uStarSigma * uStarSigma * 1.35;
  float core = exp(-r * r / (2.0 * s2));
  float k = uResScale;
  float halo = 0.028 * exp(-r / (2.4 * k)) + 0.0045 * exp(-r / (10.0 * k));
  float glint = smoothstep(4.0, 16.0, F);
  vec2 q = abs(dp);
  float len = (2.0 + 1.7 * sqrt(F)) * k;
  float spikes = exp(-q.y * q.y * 1.5) * exp(-q.x / len) + exp(-q.x * q.x * 1.5) * exp(-q.y / len);
  float window = 1.0 - smoothstep(cut * 0.6, cut, r);
  return col * F * (core + (halo * mix(0.45, 1.0, glint) + spikes * 0.026 * glint) * window);
}

vec3 stars(vec3 rd) {
  int f; vec2 uv; faceCoords(rd, f, uv);
  uint s = uStarSeed;
  vec3 c = brightStars(f, uv, s + 1u);
  c += starLayer(f, uv, 22.0, 0.50, vec2(0.34, 3.0), 0.22, 0.06, s + 2u, false);
  c += starLayer(f, uv, 62.0, 0.42, vec2(0.085, 0.95), 0.5, 0.10, s + 3u, false);
  c += starLayer(f, uv, 156.0, 0.29, vec2(0.022, 0.28), 0.8, 0.16, s + 4u, false);
  c += starLayer(f, uv, 390.0, 0.042, vec2(0.010, 0.09), 1.0, 0.04, s + 5u, true);
  return c * uStarGain;
}

// ---- the cosmos stars: the stars of a population ------------------------------------------------------------------
// FIELD: magnitude layers.  A layer is a grid of cells on the six faces of a cube (a map of nearly equal angle, so the cells are all about as large);
// a cell holds one star at most, with the probability the density of the sky allows.  A pixel looks at the four cells round it (and, near the edge
// of a face, at those of the face beyond), so no star is cut and no seam shows.  A star is a flux-conserving blob (a Gaussian core of 0.55 px or
// more, soft wings); a layer fades out where its cells are smaller than a few pixels (the stars there are the grain of the glow).
// HEROES: the few named bright stars (the composed one, those of the other modules) come as a list from layout(), with spikes.
uniform int uStarNL;
uniform vec4 uStarLay[10];    // layer: x cells along a face axis, y probability of a star per cell at density 1, z exponent of the density, w cap
uniform vec4 uStarFx[10];     // layer: x flux low, y 1-(low/high)^slope, z -1/slope, w looseness of the gate (per frame: 1 + how much the density may change over the reach of a star)
uniform vec4 uStarFr[10];     // layer, per frame: x fade, y cut radius (px), z reach (cells), w which density (0 fine .. 1 coarse)
uniform int uStarNH;
uniform vec4 uStarHA[8];      // hero: xyz direction, w flux (peak)
uniform vec4 uStarHB[8];      // hero: rgb colour, a spike weight
uniform vec3 uStarPal[16];    // colour of a star by temperature (a log ramp from 2400 K to 25000 K)
uniform vec4 uStarPar;        // x spike arms (0, 4, 6, 8), y spike angle, z chromatic dispersion of the spikes, w grain
uniform vec4 uStarFrame;      // per frame: x cosine of the loose cut of the heroes, y and z mip levels of the density (fine, coarse), w margin to the edge of a face
uniform vec4 uStarFrame2;     // per frame: x frequency of the grain (1 / radians)
uniform int uStarNC;          // clusters: 8 vec4 each
uniform vec4 uStarCl[40];     // cluster: A dir, cos(footprint) | B t1, a (scale radius) | C t2, type (0 open, 1 globular) | D age, share of odd stars, footprint (rad), flux scale
                              //          E cells of the three layers (rad) | F flux bounds of the layers | G star probability of the layers at the heart | H glow rgb, density (bake only)

uint stPcg(uint v) {
  uint s = v * 747796405u + 2891336453u;
  uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
float stU(uint h) { return float(h >> 8u) * (1.0 / 16777216.0); }

// cube faces: face f = 2 * axis + (negative ? 1 : 0); the coordinates on it are the two other components over the major one, bent to nearly equal angle
vec2 stEq(vec2 c) { vec2 a = abs(c); return sign(c) * a * (1.348 - 0.348 * a); }
vec2 stEqInv(vec2 u) { return sign(u) * (1.348 - sqrt(1.817104 - 1.392 * abs(u))) * (1.0 / 0.696); }
ivec2 stAxes(int ia) { return ivec2(ia == 2 ? 0 : ia + 1, ia == 0 ? 2 : ia - 1); }
vec2 stFaceUV(vec3 v, int f) {
  int ia = f >> 1;
  ivec2 ax = stAxes(ia);
  return stEq(vec2(v[ax.x], v[ax.y]) / abs(v[ia]));
}
int stFace(vec3 v, out vec2 uv) {
  vec3 a = abs(v);
  int ia = a.x >= a.y && a.x >= a.z ? 0 : (a.y >= a.z ? 1 : 2);
  int f = ia * 2 + (v[ia] < 0.0 ? 1 : 0);
  uv = stFaceUV(v, f);
  return f;
}
vec3 stFaceDir(int f, vec2 c) {
  int ia = f >> 1;
  ivec2 ax = stAxes(ia);
  vec3 v = vec3(0.0);
  v[ia] = (f & 1) == 1 ? -1.0 : 1.0;
  v[ax.x] = c.x;
  v[ax.y] = c.y;
  return normalize(v);
}

vec3 stPal(float t) {
  float x = clamp(t, 0.0, 1.0) * 15.0;
  float i = min(floor(x), 14.0);
  return mix(uStarPal[int(i)], uStarPal[int(i) + 1], x - i);
}
// the temperature coordinate (0 cool .. 1 hot) of a star of a population: age 0 old (orange) .. 1 young (blue-white); u: four uniform numbers
float stTemp(vec4 u, float age, float F, float giant) {
  float z = (u.x + u.y + u.z + u.w - 2.0) * 1.7320508;
  float t = mix(0.25, 0.60, age) + mix(0.10, 0.17, age) * z;
  // the brightest stars of a field are often cool giants
  if (giant < 0.22 * smoothstep(0.4, 5.0, F)) t = mix(t, 0.10 + 0.14 * u.x, 0.9);
  return clamp(t, 0.0, 1.0);
}

// PSF: a Gaussian core and Moffat wings.  The wings are cut where they have fallen to 0.0005 (stRadius), with a smooth window.
float stWingA() { return 1.4 * uResScale; }
float stRadius(float F) {
  float a = stWingA();
  return max(3.3 * uStarSigma, a * sqrt(max(pow(0.04 * F / 0.0005, 0.66667) - 1.0, 0.0)));
}
vec3 stBlob(float r2, float F, float R, vec3 col) {
  float s2 = uStarSigma * uStarSigma;
  float core = exp(-0.5 * r2 / s2);
  float a = stWingA();
  float x = 1.0 + r2 / (a * a);
  float wing = 0.04 / (x * sqrt(x));
  float t = saturate(1.0 - r2 / (R * R));
  return col * (F * (core + wing) * t * t);
}
// diffraction spikes: arms/2 lines through the star; the long wavelengths reach farther
float stSpikeLen(float F) { return (5.0 + 3.6 * sqrt(F)) * uResScale; }
vec3 stSpikes(vec2 dp, float F, vec3 col, float weight, float Rmax) {
  int arms = int(uStarPar.x + 0.5);
  if (arms == 0 || weight <= 0.0) return vec3(0.0);
  float k = uResScale;
  float L = min(stSpikeLen(F), Rmax);
  int lines = arms / 2;
  vec3 lam = vec3(1.0 + uStarPar.z, 1.0, 1.0 - uStarPar.z);
  vec3 acc = vec3(0.0);
  for (int i = 0; i < lines; i++) {
    float th = uStarPar.y + float(i) * 3.14159265 / float(lines);
    vec2 u = vec2(cos(th), sin(th));
    float x = abs(dot(dp, u)), y = dot(dp, vec2(-u.y, u.x));
    vec3 xs = vec3(x) / lam;
    vec3 prof = pow(1.0 + xs / (2.5 * k), vec3(-1.25)) * (1.0 - smoothstep(0.45 * L, L, xs));
    float w = uStarSigma * (0.85 + 0.012 * x / k);
    acc += prof * exp(-0.5 * y * y / (w * w));
  }
  return col * acc * (0.075 * F * weight);
}
vec3 stStar(vec2 dp, float F, float R, vec3 col, float spike) {
  vec3 c = stBlob(dot(dp, dp), F, R, col);
  float sw = spike * smoothstep(13.0, 34.0, F);      // only the very brightest stars of a picture show them
  if (sw > 0.0) c += stSpikes(dp, F, col, sw, R);
  return c;
}

// Near a black hole the image of a star is still a point.  Its place on the screen comes from its offset in the sky through the
// inverse of the local derivative of the lens map, so it stays round instead of being smeared into a dash (and its spikes, which
// belong to the camera and not to the sky, are left out: see stSpikeWeight).
bool stBent = false;                       // this pixel is inside the reach of a black hole
vec3 stJx, stJy, stTx, stTy;               // change of the sky direction per radian to the right / up on the screen, and those two screen directions
mat2 stGi;                                 // inverse of J^T J
float stSmax = 1.0;                        // largest stretch of the map: how far in the sky a star within reach of the pixel can be
void stBend(vec3 rd, vec3 d) {
  if (uLensKind < 0.5 || uLensKind > 1.5 || dot(rd, uLensPos) < uLensA.z) return;
  stTx = normalize(uCamRight - rd * dot(rd, uCamRight));
  stTy = cross(stTx, rd);
  if (dot(stTy, uCamUp) < 0.0) stTy = -stTy;
  float h = 2.0 * uPixelAngle, m;
  stJx = (skyLensDir(normalize(rd + stTx * h), m) - d) / h;
  stJy = (skyLensDir(normalize(rd + stTy * h), m) - d) / h;
  float a = dot(stJx, stJx), b = dot(stJx, stJy), c = dot(stJy, stJy);
  float det = a * c - b * b;
  if (det < 1e-8) return;
  stGi = mat2(c, -b, -b, a) / det;
  stSmax = clamp(sqrt(0.5 * (a + c + sqrt((a - c) * (a - c) + 4.0 * b * b))), 0.05, 3.0);
  stBent = true;
}
// the offset on the screen (px) of this pixel from the image of the star at sd
vec2 stOffset(vec3 rd, vec3 d, vec3 sd, float sm) {
  if (!stBent) return (toPixel(rd + sd - d) - gl_FragCoord.xy) * sm;
  vec3 e = sd - d;
  vec2 q = stGi * vec2(dot(stJx, e), dot(stJy, e));
  return toPixel(rd + stTx * q.x + stTy * q.y) - gl_FragCoord.xy;
}
float stSpikeWeight(vec3 sd) {
  return uLensKind > 0.5 && uLensKind < 1.5 && dot(sd, uLensPos) > uLensA.z ? 0.0 : 1.0;
}
// The sky cube holds the sky as it is seen, lens and all: what it knows about the star at sd (the density there) is where its image is, not at sd.
// Looking it up at sd would go through the lens twice, and leave a ring without stars where the second pass ends in the shadow.
vec3 stSeenAt(vec3 rd, vec3 d, vec3 sd) {
  if (!stBent) return sd;
  vec3 e = sd - d;
  vec2 q = stGi * vec2(dot(stJx, e), dot(stJy, e));
  return normalize(rd + stTx * q.x + stTy * q.y);
}

vec3 stLayers(vec3 rd, vec3 d, float mag) {
  vec3 acc = vec3(0.0);
  float sm = sqrt(max(mag, 0.0));
  float ms = inversesqrt(max(mag, 0.2));
  // the density of the sky here, at a fine and at a coarse scale (a layer takes a blend of them)
  vec3 seen = stBent ? rd : d;
  float lgA = log2(max(textureLod(uSkyCube, seen, uStarFrame.y).a, 0.002));
  float lgB = log2(max(textureLod(uSkyCube, seen, uStarFrame.z).a, 0.002));
  vec2 uv0;
  int f0 = stFace(d, uv0);
  // the solid angle of the cells here, relative to the mean (the map is not exactly of equal area)
  vec2 cg = stEqInv(uv0);
  vec2 dc = 1.0 / (1.348 - 0.696 * abs(cg));
  float r2c = 1.0 + dot(cg, cg);
  float wcell = dc.x * dc.y * 1.9099 / (r2c * sqrt(r2c));
  // near the edge of the face the faces beyond have cells in reach
  vec2 mg = 1.0 - abs(uv0);
  // the cells are narrower by up to 0.725 near the middle of a face edge: the reach in cells grows from 1 (face centre) to 1.38 there
  float em = max(abs(uv0.x), abs(uv0.y));
  float aniso = (1.0 + 0.38 * em * em) * (1.0 / 1.4);
  int fN1 = f0, fN2 = f0;
  vec2 uvN1 = uv0, uvN2 = uv0;
  int npass = 1;
  if (min(mg.x, mg.y) < uStarFrame.w) {
    ivec2 ax = stAxes(f0 >> 1);
    fN1 = ax.x * 2 + (uv0.x < 0.0 ? 1 : 0);
    fN2 = ax.y * 2 + (uv0.y < 0.0 ? 1 : 0);
    uvN1 = stFaceUV(d, fN1);
    uvN2 = stFaceUV(d, fN2);
    npass = 3;
  }
  vec4 pop = vec4(1.0, 1.0, 1.0, 0.5);
  bool havePop = false;
  for (int k = 0; k < uStarNL; k++) {
    vec4 fr = uStarFr[k];
    if (fr.x <= 0.0) continue;
    vec4 L = uStarLay[k];
    float pv = min(L.y * wcell * exp2(L.z * mix(lgA, lgB, fr.w)) * uStarDensity, L.w);
    if (pv < 0.0003) continue;
    float N = L.x;
    int iN = int(N);
    uint uN = uint(iN);
    vec4 Fx = uStarFx[k];
    uint thr = uint(min(Fx.w * pv, 1.0) * 4096.0);      // a loose gate: the exact one is the density where the star is
    uint sk = uStarSeed + uint(k) * 0x9e3779b9u;
    for (int fi = 0; fi < npass; fi++) {
      int f = f0;
      vec2 uv = uv0;
      if (fi == 1) {
        if (mg.x * N * 0.5 > fr.z) continue;
        f = fN1; uv = uvN1;
      } else if (fi == 2) {
        if (mg.y * N * 0.5 > fr.z) continue;
        f = fN2; uv = uvN2;
      }
      vec2 g = (uv * 0.5 + 0.5) * N;
      vec2 gb = floor(g - 0.5);
      ivec2 ib = ivec2(gb);
      // the four cells of the block, hashed together
      uvec4 ix = uint(f) * (uN * uN) + sk + uint(ib.y * iN + ib.x) + uvec4(0u, 1u, uN, uN + 1u);
      uvec4 sv = ix * 747796405u + 2891336453u;
      uvec4 wv = ((sv >> ((sv >> 28u) + 4u)) ^ sv) * 277803737u;
      uvec4 hh = (wv >> 22u) ^ wv;
      bvec4 hit = lessThan(hh >> 20u, uvec4(thr));
      if (!any(hit)) continue;
      float Rang = fr.y * uPixelAngle * (stBent ? stSmax : ms);
      float Rang2 = Rang * Rang;
      float Rgl = fr.z * aniso;
      float Rg2 = Rgl * Rgl;
      for (int n = 0; n < 4; n++) {
        if (!hit[n]) continue;
        ivec2 c = ib + ivec2(n & 1, n >> 1);
        if (c.x < 0 || c.y < 0 || c.x >= iN || c.y >= iN) continue;
        uint h = hh[n];
        vec2 pg = vec2(c) + vec2(float((h >> 10u) & 1023u), float(h & 1023u)) * (1.0 / 1024.0);
        vec2 dg = pg - g;
        if (dot(dg, dg) > Rg2) continue;               // far in the grid: no need to place it on the sky
        vec2 pos = pg * (2.0 / N) - 1.0;
        vec2 cc = stEqInv(pos);
        vec3 sd = stFaceDir(f, cc);
        vec3 dv = sd - d;
        if (dot(dv, dv) > Rang2) continue;
        // the density where the star is decides whether it is there (all the pixels round it must agree)
        vec2 dcs = 1.0 / (1.348 - 0.696 * abs(cc));
        float r2s = 1.0 + dot(cc, cc);
        float pvs = min(L.y * dcs.x * dcs.y * (1.9099 / (r2s * sqrt(r2s))) * exp2(L.z * log2(max(textureLod(uSkyCube, stSeenAt(rd, d, sd), mix(uStarFrame.y, uStarFrame.z, fr.w)).a, 0.002))) * uStarDensity, L.w);
        if (float(h >> 20u) * (1.0 / 4096.0) >= pvs) continue;
        uint h2 = stPcg(h ^ 0x68bc21ebu);
        float F = Fx.x * pow(1.0 - float(h2 >> 20u) * (1.0 / 4096.0) * Fx.y, Fx.z);
        uint h3 = stPcg(h2 + 0x9e3779b9u);
        vec4 ut = vec4(float(h3 & 63u), float((h3 >> 6u) & 63u), float((h3 >> 12u) & 63u), float((h3 >> 18u) & 63u)) * (1.0 / 63.0);
        if (!havePop) { pop = textureLod(uSkyPop, seen, 3.0); havePop = true; }
        vec3 col = stPal(stTemp(ut, pop.a, F, float(h3 >> 24u) * (1.0 / 255.0))) * pop.rgb;
        acc += stStar(stOffset(rd, d, sd, sm), F * min(mag, 4.0), fr.y, col, stSpikeWeight(sd)) * fr.x;
      }
    }
  }
  return acc;
}


// ---- clusters ---------------------------------------------------------------------------------------------------
// A cluster is its own little population: three layers of a planar lattice in the tangent plane of its centre, each layer with its own cell size and
// range of flux, the chance of a star in a cell following the profile of the cluster (open: a Gaussian; globular: a Plummer sphere).  The glow of the
// unresolved stars is baked (skyStarsBake); here only the resolved stars are drawn, with the same flux-conserving PSF as the field.
float stClProf(float R, float a, float type) {
  float q = R / a;
  return type < 0.5 ? exp(-0.5 * q * q) : 1.0 / ((1.0 + q * q) * (1.0 + q * q));
}
vec3 stClusters(vec3 rd, vec3 d, float mag) {
  vec3 acc = vec3(0.0);
  float sm = sqrt(max(mag, 0.0));
  float ms = inversesqrt(max(mag, 0.2));
  vec4 pop = vec4(1.0);
  bool havePop = false;
  for (int i = 0; i < uStarNC; i++) {
    vec4 A = uStarCl[i * 8];
    if (dot(d, A.xyz) < A.w) continue;
    vec4 B = uStarCl[i * 8 + 1], C = uStarCl[i * 8 + 2], D = uStarCl[i * 8 + 3];
    vec4 E = uStarCl[i * 8 + 4], F4 = uStarCl[i * 8 + 5], G = uStarCl[i * 8 + 6];
    vec2 xy = vec2(dot(d, B.xyz), dot(d, C.xyz));
    float Rp = length(xy);
    uint sk = uStarSeed * 3u + 0x6a09e667u * uint(i + 1);
    for (int j = 0; j < 3; j++) {
      float e = E[j];
      float cellPx = e / uPixelAngle;
      float fade = smoothstep(2.2, 3.6, cellPx);
      if (fade <= 0.0) continue;
      float pmax = G[j];
      float gate = min(pmax * stClProf(max(Rp - 1.5 * e, 0.0), B.w, C.w), 1.0);
      if (gate < 0.0005) continue;
      float R = min(stRadius(F4[j + 1]), 0.36 * cellPx);
      float Rang = R * uPixelAngle * (stBent ? stSmax : ms);
      vec2 gb = floor(xy / e - 0.5);
      ivec2 ib = ivec2(gb);
      uvec2 u2 = uvec2(ib);
      uint sj = sk + uint(j) * 0x7f4a7c15u;
      uvec4 ix = (u2.x + uvec4(0u, 1u, 0u, 1u)) * 0x9e3779b1u + (u2.y + uvec4(0u, 0u, 1u, 1u)) * 0x85ebca6bu + sj;
      uvec4 sv = ix * 747796405u + 2891336453u;
      uvec4 wv = ((sv >> ((sv >> 28u) + 4u)) ^ sv) * 277803737u;
      uvec4 hh = (wv >> 22u) ^ wv;
      bvec4 hit = lessThan(hh >> 20u, uvec4(uint(gate * 4096.0)));
      if (!any(hit)) continue;
      for (int n = 0; n < 4; n++) {
        if (!hit[n]) continue;
        uint h = hh[n];
        vec2 pos = (vec2(ib + ivec2(n & 1, n >> 1)) + vec2(float((h >> 10u) & 1023u), float(h & 1023u)) * (1.0 / 1024.0)) * e;
        float Rs = length(pos);
        if (Rs > D.z) continue;
        if (float(h >> 20u) * (1.0 / 4096.0) >= pmax * stClProf(Rs, B.w, C.w)) continue;
        vec3 sd = normalize(A.xyz + pos.x * B.xyz + pos.y * C.xyz);
        vec3 dv = sd - d;
        if (dot(dv, dv) > Rang * Rang) continue;
        uint h2 = stPcg(h ^ 0x68bc21ebu);
        float Flo = F4[j], Fhi = F4[j + 1];
        float F = Flo * pow(1.0 - float(h2 >> 20u) * (1.0 / 4096.0) * (1.0 - pow(Flo / Fhi, 1.1)), -1.0 / 1.1);
        uint h3 = stPcg(h2 + 0x9e3779b9u);
        vec4 ut = vec4(float(h3 & 63u), float((h3 >> 6u) & 63u), float((h3 >> 12u) & 63u), float((h3 >> 18u) & 63u)) * (1.0 / 63.0);
        float t = mix(0.25, 0.60, D.x) + mix(0.10, 0.17, D.x) * (ut.x + ut.y + ut.z + ut.w - 2.0) * 1.7320508;
        // the odd stars: red supergiants among the young blue ones, blue stragglers among the old ones
        if (j > 0 && float(h3 >> 24u) * (1.0 / 255.0) < D.y) t = C.w < 0.5 ? 0.10 + 0.14 * ut.x : 0.62 + 0.18 * ut.x;
        if (!havePop) { pop = textureLod(uSkyPop, d, 3.0); havePop = true; }
        vec3 col = stPal(clamp(t, 0.0, 1.0)) * pop.rgb;
        acc += stStar(stOffset(rd, d, sd, sm), F * D.w * min(mag, 4.0), R, col, 0.0) * fade;
      }
    }
  }
  return acc;
}

vec3 stHeroes(vec3 rd) {
  vec3 acc = vec3(0.0);
  for (int i = 0; i < uStarNH; i++) {
    vec4 A = uStarHA[i];
    if (dot(rd, A.xyz) < uStarFrame.x) continue;
    vec4 B = uStarHB[i];
    vec4 pop = textureLod(uSkyPop, A.xyz, 4.0);
    float F = A.w;
    float R = max(stRadius(F), B.a > 0.0 ? stSpikeLen(F) : 0.0);
    vec2 dp = toPixel(A.xyz) - gl_FragCoord.xy;
    acc += stStar(dp, F, R, B.rgb * pop.rgb, B.a);
  }
  return acc;
}

// The grain: the unresolved stars of the band are not a smooth fog.  A positive-skew noise, tied to the sky and about two pixels wide,
// multiplies the glow (the factor averages 1).  Simplex noise of the view direction: no seams, no axes.
float stGrad(uvec3 c, vec3 x, uint sk) {
  uint h = stPcg(c.x * 73856093u + c.y * 19349663u + c.z * 83492791u + sk);
  vec3 gr = vec3(float(h & 1023u), float((h >> 10u) & 1023u), float((h >> 20u) & 1023u)) * (1.0 / 511.5) - 1.0;
  return dot(gr, x);
}
float stSimplex(vec3 v, uint sk) {
  vec3 i = floor(v + (v.x + v.y + v.z) * (1.0 / 3.0));
  vec3 x0 = v - i + (i.x + i.y + i.z) * (1.0 / 6.0);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g, l.zxy);
  vec3 i2 = max(g, l.zxy);
  vec3 x1 = x0 - i1 + (1.0 / 6.0);
  vec3 x2 = x0 - i2 + (1.0 / 3.0);
  vec3 x3 = x0 - 0.5;
  uvec3 ui = uvec3(ivec3(i));
  vec4 w = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  w *= w;
  w *= w;
  return 32.0 * (w.x * stGrad(ui, x0, sk) + w.y * stGrad(ui + uvec3(i1), x1, sk) + w.z * stGrad(ui + uvec3(i2), x2, sk) + w.w * stGrad(ui + 1u, x3, sk));
}
vec3 stGrain(vec3 rd, vec4 g) {
  // a flat picture stretches what is tied to the sky towards its corners (by 1/cos^2 along the radius): the grain fades out there, before it turns into streaks
  float w = uStarPar.w * smoothstep(1.5, 10.0, g.a) * smoothstep(0.5, 0.85, dot(rd, uCamForward));
  if (w <= 0.0) return vec3(0.0);
  vec3 p = rd * uStarFrame2.x;
  float s1 = exp(3.2 * stSimplex(p, uStarSeed + 0x51ed27u)) * (1.0 / 1.5782);
  float s2 = exp(2.5 * stSimplex(p * 0.37 + 11.0, uStarSeed + 0x2f6e91u)) * (1.0 / 1.3238);
  float s = mix(1.0, s1, 0.8) * mix(1.0, s2, 0.5);
  return g.rgb * (s - 1.0) * w;
}

vec3 skyStarsPixel(vec3 rd) {
  if (uStarDensity <= 0.0) return vec3(0.0);
  float mag;
  vec3 d = skyLensDir(rd, mag);
  if (mag <= 0.0) return vec3(0.0);
  stBend(rd, d);
  vec3 s = vec3(0.0);
  s += stLayers(rd, d, mag);
  s += stHeroes(rd);
  s += stClusters(rd, d, mag);
  s += stGrain(rd, textureLod(uSkyCube, rd, uSkyLod));
  return s * uStarGain;
}
`;

  // The bake: the glow of the stars of a cluster that are not resolved (a Plummer sphere for a globular cluster, a Gaussian haze for an open one), the density of
  // stars there (the field stars crowd round a cluster, and the grain of the glow switches on) and the population (old for a globular cluster, young for an open one).
  // The resolved stars of the clusters are drawn per pixel.
  WS.glsl.skystarsbake = `
#include "skycosmos"
uniform int uStarNC;
uniform vec4 uStarCl[40];     // see skystars: 8 vec4 per cluster
void skyStarsBake(SkyRay r, inout SkyAcc a) {
  for (int i = 0; i < uStarNC; i++) {
    vec4 A = uStarCl[i * 8];
    float c = dot(r.d, A.xyz);
    if (c < A.w) continue;
    vec4 B = uStarCl[i * 8 + 1], C = uStarCl[i * 8 + 2], D = uStarCl[i * 8 + 3], H = uStarCl[i * 8 + 7];
    float R = atan(length(cross(r.d, A.xyz)), c);
    float q = R / B.w;
    float prof = C.w < 0.5 ? exp(-0.5 * q * q) : 1.0 / ((1.0 + q * q) * (1.0 + q * q));
    float w = prof * (1.0 - smoothstep(0.75 * D.z, D.z, R));
    a.L += H.rgb * w;
    a.dens += H.w * w;
    a.pop.a = mix(a.pop.a, D.x, clamp(2.0 * w, 0.0, 1.0));
  }
}
`;

  // ---------------------------------------------------------------------------------------------------------------
  // CPU side
  const NL = 8;                 // magnitude layers of the field (a ninth holds the brightest stars)
  const NHERO = 8;              // capacity of the list of designed heroes (the composed one and the named stars of the other modules)
  const PAL_N = 16;
  const DEG = Math.PI / 180;
  const MAXC = 5;               // clusters
  const CAP = 0.34;             // most stars a cell holds on average (it holds one at most)
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const num = (v, d, lo, hi) => (typeof v === 'number' && isFinite(v) ? clamp(v, lo, hi) : d);

  /** the colour of a star by temperature: 16 entries of a log ramp from 2400 K to 25000 K, unit luminance, pulled towards white by (1 - sat) */
  function palette(sat) {
    const C = WS.core.color;
    const out = [];
    for (let i = 0; i < PAL_N; i++) {
      const T = 2400 * Math.pow(25000 / 2400, i / (PAL_N - 1));
      let c = C.blackbody(T);
      const l = C.luma(c);
      c = c.map((v) => v / l);
      out.push(...c.map((v) => Math.max(0, 1 + (v - 1) * sat)));
    }
    return out;
  }
  function palAt(pal, t) {
    const x = clamp(t, 0, 1) * (PAL_N - 1), i = Math.min(Math.floor(x), PAL_N - 2), f = x - i;
    return [0, 1, 2].map((k) => pal[i * 3 + k] * (1 - f) + pal[(i + 1) * 3 + k] * f);
  }
  /** the radius (px) where the wings of a star of peak F are lost in the sky: the same as stRadius() in the shader */
  function wingRadius(F, sigma, res) {
    const a = 1.4 * res;
    return Math.max(3.3 * sigma, a * Math.sqrt(Math.max(Math.pow(0.04 * F / 0.0005, 2 / 3) - 1, 0)));
  }
  /** the length (px) of the diffraction spikes of a star of peak F: the same as stSpikeLen() in the shader */
  function spikeLength(F, res) { return (5 + 3.6 * Math.sqrt(F)) * res; }

  /**
   * The layers of the field.  Layer k holds the stars of the flux bin [lo, hi] (peak, in the radiance of the sky; the bins are a geometric ladder) on a
   * grid of N x N cells per cube face, one star at most per cell.  The probability of a star in a cell is c * density^gamma (density = the star density of
   * the baked sky), never more than CAP: c from the luminosity function N(>F) ~ F^-slope at the density 1, gamma such that the dense band fills the cells.
   */
  function layerTable(P) {
    const e0 = 0.14 * DEG, ratio = 1.62;
    const F0 = 0.012 / P.depth, F1 = 12, F2 = 70;
    const q = Math.pow(F1 / F0, 1 / NL);
    const nRefSr = P.count / (4 * Math.PI);                  // stars brighter than 1 per steradian
    // the luminosity function N(>F): a power law of slope P.slope for the stars brighter than 1, a steeper one (P.faint) for the fainter ones:
    // many faint stars per bright one, as a photograph shows, with the number of the bright ones unchanged
    const Ncum = (F) => nRefSr * Math.pow(F, F >= 1 ? -P.slope : -P.faint);
    const lay = [], fx = [], meta = [];
    for (let k = 0; k <= NL; k++) {
      const top = k === NL;
      const lo = top ? F1 : F0 * Math.pow(q, k);
      const hi = top ? F2 : lo * q;
      const sc = top ? P.bright : 1;                         // `bright` is the flux scale of the heroes (the counts are those of the unscaled bin)
      const e = top ? 0.24 : e0 * Math.pow(ratio, k);
      // the faintest stars are mostly where the sky is dense (the floor keeps a fine dust of them in the field)
      const supp = top ? 1 : Math.min(1, P.floor + (1 - P.floor) * Math.pow(lo / 0.16, 1.5));
      const N = Math.max(2, Math.round(1.447 / e));
      const eE = 1.447 / N;                                  // the angle of a cell (the square root of its mean solid angle)
      const nBin = Ncum(lo) - Ncum(hi);
      const slope = Math.log(Ncum(lo) / Ncum(hi)) / Math.log(hi / lo);       // the slope of the bin: the flux of a star is drawn from it
      const c = nBin * eE * eE * supp * P.density * (top ? 0.2 * P.heroes : 1);        // the stars with spikes are the few
      const gamma = top ? 0.4 : clamp(Math.log(0.3 / Math.max(c, 1e-5)) / Math.log(15), 0.25, 2.2);
      // the faintest layers may not crowd as far as the others: a band packed with them reads as static, not as stars
      lay.push(N, c, gamma * P.band, CAP * Math.min(1, 0.5 + 0.13 * k));
      fx.push(lo * sc, 1 - Math.pow(lo / hi, slope), -1 / slope, 1);
      meta.push({ e: eE, N, lo: lo * sc, hi: hi * sc });
    }
    return { lay, fx, meta };
  }

  /**
   * A cluster as 8 vec4 (the layout is described in the shader).  type 0 open, 1 globular; a = its scale radius (rad), strength = scale of the flux of its stars.
   * Three layers of cells (rad), each with a range of flux and the chance of a star per cell at the heart; the profile lowers it outwards.
   */
  function makeCluster(pal, type, dir, a, strength) {
    const { v3 } = WS.core.math;
    const up = Math.abs(dir[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0];
    const t1 = v3.normalize(v3.cross(up, dir)), t2 = v3.cross(dir, t1);
    const glob = type === 1;
    const foot = (glob ? 5.0 : 3.2) * a;
    const cosFoot = Math.cos(Math.min(foot + 0.02, 1.4));
    const eMid = Math.max(0.12 * DEG, a * (glob ? 0.11 : 0.22));
    const e = [eMid * 0.62, eMid, eMid * 2.6];
    const F = glob ? [0.05, 0.22, 0.9, 3.5] : [0.10, 0.40, 1.5, 6.0];
    const pm = glob ? [0.5, 0.5, 0.4] : [0.28, 0.48, 0.5];
    const gc = palAt(pal, glob ? 0.30 : 0.70);
    const amp = (glob ? 0.10 : 0.006) * strength;
    return [...dir, cosFoot, ...t1, a, ...t2, type, glob ? 0 : 1, glob ? 0.05 : 0.07, foot, strength, ...e, 0, ...F, ...pm, 0,
      gc[0] * amp, gc[1] * amp, gc[2] * amp, glob ? 12 : 3];
  }

  WS.render.skyModules = WS.render.skyModules || {};
  WS.render.skyModules.stars = {
    /** ctx: {spec, rng, intent, view, quality, shared (shared.brightStars: the named stars the other modules placed), description}  ->  {uniforms, key, cost?} */
    layout(ctx) {
      const I = ctx.intent || {};
      const rng = ctx.rng;
      const P = {
        density: num(I.density, 1, 0, 8), depth: num(I.depth, 1, 0.25, 4), band: num(I.band, 1, 0, 3), slope: num(I.slope, 1.3, 0.8, 2),
        count: num(I.count, 800, 50, 20000), colour: num(I.colour, 1, 0, 1.5), bright: num(I.bright, 1, 0.25, 4), grain: num(I.grain, 0.26, 0, 2),
        faint: 0, floor: num(I.dust, 0.15, 0, 1), heroes: num(I.heroes, 1, 0, 4), size: num(I.size, 1, 0.5, 2.5),
      };
      P.faint = num(I.faint, P.slope + 0.4, 0.8, 2.6);
      const table = layerTable(P);
      const pal = palette(0.85 * P.colour);
      // the designed heroes
      const hr = rng.fork('heroes');
      const heroes = [];
      const { v3 } = WS.core.math;
      // a black hole bends what is behind it: a drawn star inside its reach would sit where it is not, so there is none
      const zone = ctx.shared && ctx.shared.lensZone;
      const clear = (dir) => !zone || Math.acos(Math.max(-1, Math.min(1, v3.dot(dir, zone.dir)))) > zone.reach;
      const pushHero = (dir, F, col, spike) => { if (heroes.length < NHERO && clear(dir)) heroes.push({ dir, F, col, spike }); };
      const view = ctx.view;
      // the clusters: a hero beside the planet (or none), and a few across the sky
      const cr = rng.fork('clusters');
      const pickK = cr.next();
      const heroKind = I.hero === 'none' || I.hero === 'open' || I.hero === 'globular' ? I.hero : (pickK < 0.6 ? 'none' : pickK < 0.84 ? 'open' : 'globular');
      const cSide = cr.chance(0.5) ? 1 : -1, cUp = cr.chance(0.5) ? 1 : -1;
      const cx = cSide * cr.range(0.38, 0.48), cy = cUp * cr.range(0.10, 0.22);
      const aGlob = cr.range(1.4, 2.0) * DEG, aOpen = cr.range(0.7, 1.05) * DEG;
      const clusters = [];
      // (no cluster within the reach of a black hole either: one right behind it is drawn out into a perfect circle)
      if (heroKind !== 'none' && clear(view.onScreen(cx, cy))) {
        const glob = heroKind === 'globular';
        clusters.push(makeCluster(pal, glob ? 1 : 0, view.onScreen(cx, cy), glob ? aGlob : aOpen, 1));
      }
      const nExtra = Math.round(num(I.clusters, 3, 0, 4));
      for (let i = 0; i < nExtra && clusters.length < MAXC; i++) {
        const glob = cr.chance(0.4);
        const dir = cr.unitVector();
        const size = (glob ? cr.range(0.12, 0.3) : cr.range(0.25, 0.5)) * DEG, flux = cr.range(0.5, 0.9);
        if (clear(dir)) clusters.push(makeCluster(pal, glob ? 1 : 0, dir, size, flux));
      }
      // one star composed beside the planet, in the upper or the lower corner (on the other side than the cluster)
      {
        const side = hr.chance(0.5) ? 1 : -1, up = hr.chance(0.5) ? 1 : -1;
        const dir = view.onScreen((heroKind !== 'none' ? -cSide : side) * hr.range(0.40, 0.52), up * hr.range(0.12, 0.26));
        const F = hr.range(14, 24) * P.bright, col = palAt(pal, hr.pick([0.74, 0.18, 0.5]));
        if (P.heroes > 0) pushHero(dir, F, col, 1);
      }
      for (const b of ctx.shared.brightStars || []) {
        if (!b || !b.dir || !(v3.len(b.dir) > 0)) continue;
        pushHero(v3.normalize(b.dir), clamp(+b.flux || 1, 0.05, 200), b.color || [1, 1, 1], clamp(b.spikes ?? 1, 0, 1));
      }
      const HA = [], HB = [];
      for (const h of heroes) { HA.push(...h.dir, h.F); HB.push(...h.col, h.spike); }
      const spikeArms = hr.weighted([[4, 6], [6, 1.5]]);
      const spikeAngle = hr.range(0, Math.PI / 2);
      const uniforms = {
        uStarNL: NL + 1, uStarLay: table.lay, uStarFx: table.fx,
        // (never an empty array: a uniform with no values is a GL error)
        uStarNH: heroes.length, uStarHA: HA.length ? HA : [0, 0, 0, 0], uStarHB: HB.length ? HB : [0, 0, 0, 0], uStarPal: pal,
        uStarNC: clusters.length, uStarCl: clusters.length ? [].concat(...clusters) : [0, 0, 0, 0],
        uStarPar: [I.spikes === undefined ? spikeArms : Math.round(num(I.spikes, spikeArms, 0, 8)), I.spikeAngle === undefined ? spikeAngle : num(I.spikeAngle, 0, -360, 360) * DEG, 0.06, P.grain],
        uStarJS: { table, heroes, size: P.size },      // not a shader uniform: read back by frame()
      };
      return { uniforms, key: null };
    },
    /** the uniforms of the per-pixel pass that change with the frame (ctx: {sky, spec, layout, pixelAngle, resScale, height}) */
    frame(ctx, frame) {
      const J = ctx.layout && ctx.layout.uniforms && ctx.layout.uniforms.uStarJS;
      if (!J) return {};
      const pa = ctx.pixelAngle, res = ctx.resScale;
      const sigma = clamp(0.56 * Math.pow(ctx.height / 1100, 0.45), 0.55, 0.95) * J.size;   // = uStarSigma of sky.js, times the size asked for
      const size = (ctx.sky && ctx.sky.cube && ctx.sky.cube.size) || 1024;
      const m = J.table.meta;
      const lodOf = (e) => Math.max(0, Math.log2(Math.max(e * size * 0.5, 1)));
      const lodA = lodOf(m[0].e), lodB = Math.max(lodOf(m[NL - 1].e), lodA + 1);
      const fr = [], fx = J.table.fx.slice();
      let marg = 0;
      for (let k = 0; k <= NL; k++) {
        const mk = m[k];
        const cellPx = mk.e / pa;
        const fade = k < NL ? smooth(2.2, 3.6, cellPx) : 1;
        const R = Math.min(Math.max(wingRadius(mk.hi, sigma, res), mk.hi > 9 ? spikeLength(mk.hi, res) : 0), 0.36 * cellPx);
        const Rg = 1.4 * R / cellPx;                                  // the reach in cells, with room for the cells that are narrower than the mean
        if (fade > 0) marg = Math.max(marg, 2 * Rg / mk.N);
        fx[k * 4 + 3] = 1 + 0.9 * smooth(3, 30, R);        // the density may change over the reach of a star: the gate of the cells is the looser, the larger it is
        fr.push(fade, R, Rg, k < NL ? clamp((lodOf(mk.e) - lodA) / (lodB - lodA), 0, 1) : 1);
      }
      let rmax = 0;
      for (const h of J.heroes) rmax = Math.max(rmax, wingRadius(h.F, sigma, res), h.spike > 0 ? spikeLength(h.F, res) : 0);
      return {
        uStarFr: fr, uStarFx: fx,
        uStarFrame: [Math.cos(Math.min(rmax * pa * 1.1, 1.5)), lodA, lodB, marg],
        uStarFrame2: [1 / (1.8 * pa), 0, 0, 0],
        ...(J.size === 1 ? {} : { uStarSigma: sigma }),          // (it replaces the one sky.js gives)
      };
    },
  };
})();
