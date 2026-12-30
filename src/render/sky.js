// Deep-space background and the central star. See docs/ARCHITECTURE.md (section 6).
//
// Two layers of work:
//  1. BAKE (once per sky seed): Milky Way with star clouds and dust lanes, emission / reflection nebulae with dark
//     clouds, distant galaxies and open clusters, into an RGBA16F cube map (world-space directions). A 256^2 preview
//     is rendered immediately, the full resolution follows through ctx.queue (tiles, front of the queue).
//  2. PER PIXEL (every frame): five layers of point stars with a blackbody colour mix (analytically anti-aliased
//     Gaussian PSF, ~1 px, no shimmer), soft glints on the brightest.  The star is blended over that as its own pass
//     (SUN_FS, one draw per disc): limb-darkened disc, granulation / spots when large, chromosphere, prominences and
//     corona, in HDR so the bloom stage picks it up.
//
// Public helpers for other renderers (engine.sky):
//   sky.cube          samplerCube, RGBA16F with full mips, world-space direction. rgb = linear HDR background radiance
//                     (nebulae + galaxy; no point stars, no sun), a = relative star density. Swapped atomically when a
//                     better bake lands: fetch it every frame, never cache it.
//   sky.cubeVersion   increments whenever the texture changes.
//   sky.uniforms()    { uSkyCube, uSkyInfo: [maxLod, faceSize] } for shaders that  #include "skyenv"
//   #include "skyenv" gives  vec3 skyRadiance(vec3 worldDir, float roughness)  (reflections on metal, water, ice).
//   WS.render.sunAppearance(spec, tanHalfFov, heightPx)  -> how the star disc is drawn (radius, HDR radiance).
(function () {
  'use strict';
  const WS = window.WS;
  const { v3, clamp, DEG } = WS.core.math;
  const C = WS.core.color;

  const CUBE_SIZE = { low: 512, medium: 768, high: 1024, ultra: 1536, max: 3072 };
  const PREVIEW_SIZE = 256;
  const SUN_REF_RADIUS = 0.0047;
  const QUALITY_INDEX = { low: 0, medium: 1, high: 2, ultra: 3, max: 4 };   // uQuality of the cosmos bake
  // A great cloud has structure down to a screen pixel, far finer than the sky's cube holds.  So its colour is baked into a second
  // cube as fine as the screen asks for (the sharp copy, up to these sizes by quality tier; 0: none), but only the tiles of it that
  // the camera sees: a whole cube of 4096 a side is 100 million texels of marching, a view of it a few million.  The sky's own cube
  // then only lights the world and fills in while the tiles are made, and can be small.
  const DETAIL_SIZES = [2048, 3072, 4096];
  const DETAIL_CAP = { low: 0, medium: 2048, high: 4096, ultra: 4096, max: 4096 };
  const DETAIL_TILE = 128;
  const BEHIND_SIZE = 512;      // the sky's own cube under a sharp copy

  // ---------------------------------------------------------------------------------------------------------------
  // shared GLSL for consumers of the baked cube
  WS.glsl.skyenv = `
uniform samplerCube uSkyCube;
uniform vec2 uSkyInfo;   // x: max mip level, y: face size
// Background radiance seen along 'dir' by a surface of the given roughness (0 mirror .. 1 fully rough).
// Excludes the star: add its specular highlight with your BRDF.
vec3 skyRadiance(vec3 dir, float roughness) {
  float cone = max(roughness * roughness * 1.3, 1e-4);          // lobe width in radians
  float lod = clamp(log2(cone * uSkyInfo.y * 0.5), 0.0, uSkyInfo.x - 1.0);
  return textureLod(uSkyCube, dir, lod).rgb;
}
`;

  // limb darkening shared with the post stage (occlusion test of the lens flare)
  WS.glsl.starlimb = `
vec3 limbDarkening(float mu) { return 1.0 - vec3(0.50, 0.62, 0.78) * (1.0 - pow(mu, 0.8)); }
`;

  // ---------------------------------------------------------------------------------------------------------------
  // Bake shader: everything that is diffuse (no point stars).
  const BAKE_FS = `
#include "cube"
#include "noise"
#include "color"
uniform int uFace;
uniform float uFaceSize;
uniform uint uSeed;
uniform vec3 uGalX, uGalY, uGalZ;      // galactic frame: X towards the core, Z = disc normal
uniform vec4 uGal;                     // x: strength, y: bulge tightness, z: dust amount, w: rift offset
uniform float uNebula;
uniform int uNebCount;
uniform vec4 uNebPos[6], uNebAxis[6], uNebShape[6];  // pos+radius, stretch axis+stretch, (seed, intensity, filaments, dust)
uniform vec3 uNebColA[6], uNebColB[6], uNebColC[6];
uniform vec4 uGxPos[5], uGxShape[5];   // dir+angular size, (position angle, inclination cos, brightness, spiral)
uniform vec4 uCluster[3];              // dir, angular radius
uniform vec3 uHaze;
layout(location = 0) out vec4 o;

void milkyWay(vec3 d, out vec3 light, out vec3 trans, out float dens) {
  light = vec3(0.0); trans = vec3(1.0); dens = 1.0;
  if (uGal.x <= 0.0) return;
  vec3 g = vec3(dot(d, uGalX), dot(d, uGalY), dot(d, uGalZ));
  float lat = asin(clamp(g.z, -1.0, 1.0));
  float lon = atan(g.y, g.x);
  if (abs(lat) > 0.85) return;
  vec3 q = vec3(g.xy, g.z * 2.0);
  float meander = fbm(q * 1.7 + 2.3, 4, 0.55, uSeed + 1u);
  float widthN = fbm(q * 2.4 + 11.0, 3, 0.5, uSeed + 2u);
  float b = lat + meander * 0.13;
  float width = clamp(1.0 + widthN * 1.5, 0.6, 1.5);
  float coreW = exp(-lon * lon / 0.9);
  float lonAmp = 0.45 + 0.55 * exp(-lon * lon / 2.6);
  float thin = exp(-abs(b) / (0.058 * width));
  float thick = exp(-b * b / (0.058 * width * width));
  float haloW = exp(-abs(b) / 0.27);
  float bulge = exp(-(lon * lon / 0.14 + b * b / 0.024) * uGal.y);
  // clumpy star clouds, elongated along the plane
  vec3 wq = q * 3.6 + fbmVec(q * 2.7 + 5.0, 3, uSeed + 3u) * 2.2;
  float cl = fbm(wq, 6, 0.6, uSeed + 6u);
  float clouds = smoothstep(-0.15, 0.3, cl);
  float fine = fbm(wq * 3.3 + 17.0, 4, 0.62, uSeed + 7u);
  float grain = fbm(d * 118.0, 3, 0.6, uSeed + 8u);
  float disc = lonAmp * ((0.5 * thin + 0.34 * thick) * max(0.5 + 1.2 * clouds * clouds + 0.75 * fine + 0.45 * grain, 0.08) + 0.12 * haloW * (0.8 + clouds * 0.5));
  float bul = bulge * max(0.55 + 0.85 * clouds + 0.7 * fine + 0.35 * grain, 0.05);
  vec3 discCol = mix(vec3(0.54, 0.68, 1.0), vec3(1.0, 0.85, 0.66), saturate(coreW * 0.92 + 0.3 * clouds - 0.16));
  light = discCol * disc * 0.8 + vec3(1.0, 0.72, 0.45) * bul * 0.9;

  // dust: a ragged central rift, broken filaments and small dark globules
  float dust = 0.0;
  if (abs(b) < 0.45) {
    vec3 dq = vec3(g.xy, g.z * 3.2) * 5.2 + fbmVec(q * 5.0 + 9.0, 4, uSeed + 11u) * 2.3;
    float dn = fbm(dq, 6, 0.62, uSeed + 14u);
    float rid = ridged(dq * 0.85 + fbmVec(dq * 1.7, 2, uSeed + 17u) * 0.9, 5, 0.55, uSeed + 19u);
    float rb = b - (uGal.w + 0.028 * sin(lon * 2.7 + 1.3) + meander * 0.06);
    float lane = exp(-rb * rb / (0.0011 * width * width));
    float rift = smoothstep(-0.75, -0.15, lon) * (1.0 - smoothstep(0.9, 1.9, lon));
    float broad = smoothstep(-0.12, 0.2, dn);
    dust = broad * (lane * (0.9 + 1.5 * rift) + thin * 0.5)
         + smoothstep(0.38, 0.78, rid) * thick * 0.85 * smoothstep(-0.16, 0.12, dn)
         + smoothstep(0.12, 0.3, dn) * thick * 0.6
         + smoothstep(0.24, 0.42, fbm(dq * 3.7 + 21.0, 4, 0.55, uSeed + 23u)) * thick * 0.55;
    dust *= uGal.z;
  }
  trans = exp(-dust * vec3(1.55, 1.75, 2.02));
  light *= trans;
  // emission knots (hydrogen regions) strung along the plane
  float knot = smoothstep(0.34, 0.62, gnoise(d * 31.0 + 5.0, uSeed + 29u) + 0.5 * gnoise(d * 87.0, uSeed + 31u));
  knot *= smoothstep(0.0, 0.2, cl) * thin * lonAmp;
  light += vec3(1.0, 0.26, 0.38) * knot * 0.46 * trans;
  float tl = luma(trans);
  dens = mix(1.0, tl, saturate(thick * 1.2) * 0.85) +
         (3.2 * thin + 1.7 * thick + 0.5 * haloW + 2.4 * bulge) * lonAmp * (0.45 + 1.2 * clouds + 0.5 * max(fine, -0.3)) * tl * saturate(uGal.x);
  light *= uGal.x;
}

void nebulaLayer(int i, vec3 d, inout vec3 col, inout float dens) {
  vec3 c = uNebPos[i].xyz;
  float R = uNebPos[i].w;
  if (dot(d, c) < cos(min(R * 2.2 + 0.1, 3.0))) return;
  vec3 delta = d - c;
  vec3 ax = uNebAxis[i].xyz;
  delta -= ax * dot(delta, ax) * (1.0 - 1.0 / uNebAxis[i].w);
  vec3 p = delta / R;
  uint s = uSeed + 1000u + uint(uNebShape[i].x);
  vec3 w1 = fbmVec(p * 1.15 + vec3(3.1, 1.7, 9.2), 4, s);
  vec3 turb = fbmVec(p * 3.6 + w1 * 1.4 + 7.0, 4, s + 21u);
  vec3 q = p + w1 * 0.46 + turb * 0.15;
  float r = length(p * 0.95 + w1 * 1.05 + turb * 0.45);          // ragged, turbulent outline
  float mask = 1.0 - smoothstep(0.08, 1.3, r);
  if (mask <= 0.002) return;
  float body = fbm(q * 1.85, 7, 0.6, s + 3u);
  float cloud = pow(saturate(0.4 + 1.8 * body), 2.2);              // glowing gas with dark gaps
  float ridge = ridged(q * 2.35 + turb * 0.35, 6, 0.57, s + 7u);
  float filament = pow(saturate(ridge * 1.5 - 0.28), 3.0);
  float fine = fbm(q * 8.5 + turb * 0.7, 5, 0.68, s + 11u);
  float texture_ = max(1.0 + 1.7 * fine, 0.18);
  // ionisation zones: the hot core glows in one line, the outskirts in another
  vec3 corePos = (hash3(ivec3(i, 7, 3), uSeed) - 0.5) * 0.55;
  vec3 toCore = p + w1 * 0.5 + turb * 0.25 - corePos;
  float core = exp(-dot(toCore, toCore) * 4.2);
  float zone = length(toCore) + 1.4 * fbm(q * 1.3 + 17.0, 4, 0.55, s + 9u);
  vec3 base = mix(uNebColA[i], uNebColB[i], smoothstep(0.28, 0.9, zone));
  vec3 emit = base * (0.09 * mask + 0.62 * cloud + 0.75 * filament * (0.25 + cloud)) * texture_
            + uNebColC[i] * core * (0.14 + 0.95 * cloud * cloud + 0.5 * filament) * texture_;
  // dark clouds and pillars in front, with ionisation fronts lighting their edges
  float dd = fbm(q * 2.2 + turb * 0.5 + 31.0, 7, 0.63, s + 13u) + 0.13 * fine;
  float lanes = ridged(q * 3.0 + turb * 0.8 + 12.0, 5, 0.55, s + 15u);
  float edge = smoothstep(-0.015, 0.2, dd);
  float dust = (edge + 0.45 * smoothstep(0.6, 0.9, lanes) * smoothstep(-0.15, 0.15, dd)) * uNebShape[i].w;
  dust *= smoothstep(0.0, 0.4, mask);
  // broken into knots so it never reads as a contour line
  float rim = exp(-sqf((dd - 0.006) / 0.024)) * saturate(uNebShape[i].w) * smoothstep(-0.08, 0.14, fbm(q * 5.5 + 23.0, 4, 0.6, s + 17u));
  emit += mix(uNebColA[i], uNebColC[i], 0.65) * rim * (0.05 + 0.75 * core) * (0.2 + cloud) * texture_;
  vec3 T = exp(-dust * vec3(1.65, 2.1, 2.65));
  float amount = saturate(uNebula * 1.6);
  // thick dust is not pitch black: it scatters a little warm light of its surroundings
  vec3 scatter = mix(uNebColA[i], vec3(1.0, 0.62, 0.4), 0.7) * (1.0 - T.g) * cloud * 0.07;
  col = col * mix(vec3(1.0), T, amount) + (emit * T + scatter) * mask * uNebShape[i].y * pow(uNebula, 1.2) * 0.14;
  dens = dens * mix(1.0, T.g, amount) + 3.0 * core * cloud * amount;
}

vec3 farGalaxy(int i, vec3 d) {
  vec3 c = uGxPos[i].xyz;
  float size = uGxPos[i].w;
  if (size <= 0.0 || dot(d, c) < cos(size * 4.5)) return vec3(0.0);
  vec3 t1 = normalize(cross(abs(c.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), c));
  vec3 t2 = cross(c, t1);
  vec2 uv = vec2(dot(d, t1), dot(d, t2)) / size;
  float a = uGxShape[i].x;
  uv = mat2(cos(a), sin(a), -sin(a), cos(a)) * uv;
  float incl = max(uGxShape[i].y, 0.12);
  float vy = uv.y;
  uv.y /= incl;
  float r = length(uv);
  float th = atan(uv.y, uv.x + 1e-5);
  float spiral = step(0.5, uGxShape[i].w);
  float n = gnoise(vec3(uv * 4.0, float(i) * 3.7), uSeed + 41u);
  float arm = sqf(0.5 + 0.5 * cos(2.0 * th - 8.5 * log(r + 0.09) + n * 1.8));
  float clump = saturate(0.6 + 1.6 * gnoise(vec3(uv * 11.0, float(i)), uSeed + 43u));
  float disc = exp(-r * 2.4) * mix(0.55, 0.3 + 1.5 * arm * clump, spiral * smoothstep(0.08, 0.4, r));
  float core = exp(-r * r * 26.0) * 1.8 + exp(-r * 6.5) * 0.7;
  float lane = 1.0 - spiral * 0.65 * (1.0 - smoothstep(0.25, 0.6, incl)) * exp(-pow((vy + 0.055) * 17.0, 2.0)) * (1.0 - smoothstep(0.3, 1.2, abs(uv.x)));
  vec3 col = vec3(1.0, 0.82, 0.6) * core + mix(vec3(1.0, 0.86, 0.7), vec3(0.66, 0.78, 1.0), spiral) * disc * 0.55;
  return col * lane * uGxShape[i].z * (1.0 - smoothstep(2.4, 4.5, r));
}

void main() {
  vec3 d = cubeDir(uFace, gl_FragCoord.xy / uFaceSize);
  // very faint interstellar haze so the void is not a flat zero
  float hz = fbm(d * 1.35 + 4.0, 5, 0.55, uSeed + 51u);
  vec3 col = uHaze * max(hz * 1.6 + 0.35, 0.0) * 0.0011;
  for (int i = 0; i < 5; i++) col += farGalaxy(i, d) * 0.07;
  vec3 light, trans; float dens;
  milkyWay(d, light, trans, dens);
  col = col * trans + light * 0.12;
  for (int i = 0; i < 3; i++) {
    vec3 c = uCluster[i].xyz; float R = uCluster[i].w;
    if (R <= 0.0) continue;
    float ch2 = max(2.0 - 2.0 * dot(d, c), 0.0);
    float k = exp(-ch2 / (R * R));
    if (k > 0.003) {
      float n = fbm(d * 55.0 + float(i) * 9.0, 5, 0.6, uSeed + 61u);
      dens += k * 11.0 * saturate(0.75 + n);
      col += vec3(0.2, 0.36, 1.0) * k * k * saturate(n * 3.2 + 0.35) * 0.016 * trans;
    }
  }
  for (int i = 0; i < uNebCount; i++) nebulaLayer(i, d, col, dens);
  o = vec4(max(col, 0.0), clamp(dens, 0.0, 12.0));
}
`;

  // ---------------------------------------------------------------------------------------------------------------
  // a tile of light into the sharp copy of a great cloud (RGB10_A2: light on a log scale, about 1 % a step; alpha 1: baked)
  const ENCODE_FS = `
uniform sampler2D uSrc;
uniform ivec2 uScratchOrigin;
out vec4 o;
void main() {
  vec3 c = max(texelFetch(uSrc, ivec2(gl_FragCoord.xy) - uScratchOrigin, 0).rgb, 0.0);
  o = vec4(log2(1.0 + c * 1024.0) / 15.0, 1.0);
}
`;
  // the direction through a place (s, t from 0 to 1) on a face of a cube map, as cubeDir() of the "cube" chunk has it
  const cubeDir = (face, s, t) => {
    const u = 2 * s - 1, v = 2 * t - 1;
    return v3.normalize([[1, -v, -u], [-1, -v, u], [u, 1, v], [u, -1, -v], [u, -v, 1], [-u, -v, -1]][face]);
  };

  // ---------------------------------------------------------------------------------------------------------------
  // Per-pixel sky: baked background + point stars (the central star is drawn over it, see SUN_FS).
  const SKY_FS = `
#include "frame"
#include "color"
#include "cube"
#include "noise"
uniform samplerCube uSkyCube;
uniform float uSkyLod, uPixelAngle;
uniform float uStarDensity, uStarGain, uStarSigma, uResScale;
uniform uint uStarSeed;
out vec4 o;
uniform samplerCube uSkyPop;   // cosmos only: the population of the direction: rgb = tint of its stars (reddening), a = bias towards young (1) or old (0) stars
#ifdef SKY_DETAIL
uniform samplerCube uSkyDetail;   // the sharp copy of a great cloud: light on a log scale, alpha 1 where it is baked
uniform float uDetail;            // 1 when there is one and the pixels are fine enough for it
#endif
#include "skystars"            // per-pixel stars: stars(rd), the classic ones, and skyStarsPixel(rd), the cosmos ones (src/render/sky-stars.js)

void main() {
  // unjittered pixel-centre ray: stars and disc are anti-aliased analytically and stay crisp when accumulating
  vec2 ndc = gl_FragCoord.xy / uResolution * 2.0 - 1.0;
  vec3 rd = normalize(uCamForward + ndc.x * uAspect * uTanHalfFov * uCamRight + ndc.y * uTanHalfFov * uCamUp);
  vec3 col = textureLod(uSkyCube, rd, uSkyLod).rgb;
#ifdef SKY_DETAIL
  if (uDetail > 0.5) {
    vec4 fine = textureLod(uSkyDetail, rd, 0.0);
    if (fine.a > 0.99) col = (exp2(fine.rgb * 15.0) - 1.0) / 1024.0;      // (a texel half over one that is not baked yet: not used)
  }
#endif
#ifdef COSMOS
  col += skyStarsPixel(rd);
#else
  col += stars(rd);
#endif
  o = vec4(col, 1.0);
}
`;

  // ---------------------------------------------------------------------------------------------------------------
  // The central star (and a companion), blended over the per-pixel sky as a pass of its own, one draw for each disc.
  // Inside the sky program, inlined once for each sun, it made that program three times larger and slow shader
  // compilers (Direct3D's, which browsers use on Windows) took seconds longer over it.
  const SUN_FS = `
#include "frame"
#include "color"
#include "noise"
uniform float uPixelAngle, uSunTemp;
uniform uint uSunSeed;
uniform float uDiscDraw, uDiscPx;
uniform vec3 uDiscDir, uDiscRad;
out vec4 o;
#include "starlimb"

// photosphere texture in the star's own frame (n = unit surface point)
float granules(vec3 p, float t) {
  vec3 wp = p + noiseVec(p * 0.55 + vec3(t * 2.0), uSunSeed + 5u) * 0.55;
  vec4 w = worley(wp + vec3(0.0, t * 3.0, 0.0), uSunSeed + 9u, 0.92);
  return smoothstep(0.0, 0.42, w.y - w.x) - 0.68 + (w.z - 0.5) * 0.25;
}
vec3 photosphere(vec3 n, float px) {
  float t = uTime * 0.018;
  float cool = 1.0 - smoothstep(4200.0, 7200.0, uSunTemp);
  float level = 1.0;
  // granules (and a finer generation on really large discs), faded out below ~3 px per cell
  float wG = smoothstep(2.2, 5.5, px / 19.0);
  if (wG > 0.0) level *= 1.0 + wG * granules(n * 19.0, t) * 0.42;
  float wF = smoothstep(2.2, 5.0, px / 62.0);
  if (wF > 0.0) level *= 1.0 + wF * granules(n * 62.0 + 7.0, t * 2.0) * 0.26;
  float wM = smoothstep(7.0, 26.0, px);
  float mott = fbm(n * 5.2 + vec3(t), 5, 0.62, uSunSeed + 1u);
  level *= 1.0 + wM * mott * (0.55 + 0.45 * cool);
  // spot groups in mid latitudes, stronger on cool stars
  float s = fbm(n * 2.7 + fbmVec(n * 6.0, 3, uSunSeed + 3u) * 0.35 + 11.0, 5, 0.55, uSunSeed + 2u) - 0.08 * (1.0 - cool);
  float band = 1.0 - smoothstep(0.3, 0.7, abs(n.y));
  float pen = smoothstep(0.19, 0.235, s) * band;
  float umb = smoothstep(0.262, 0.30, s) * band;
  float filaments = 1.0 + 0.6 * fbm(n * 38.0, 3, 0.6, uSunSeed + 6u);
  level *= 1.0 - wM * saturate(pen * 0.45 * filaments + umb * 0.45);
  float plage = smoothstep(0.08, 0.19, s) * (1.0 - pen) * band;
  vec3 tone = mix(vec3(1.0, 0.5, 0.24), vec3(1.0), saturate(level * level * 1.05));
  // faculae brighten towards the limb
  float fac = wM * saturate(fbm(n * 14.0, 4, 0.6, uSunSeed + 4u) * 3.0) * (0.2 + plage) * pow(1.0 - saturate(n.z), 1.5);
  return tone * level + vec3(fac * 0.6);
}

// plasma loops and low hedgerows standing on the limb; dir = unit vector around the disc, z = height in radii
float prominences(vec2 dir, float z, float t) {
  float ang = atan(dir.y, dir.x);
  float sum = 0.0;
  for (int i = 0; i < 6; i++) {
    vec3 r = hash3(ivec3(i, 11, 5), uSunSeed);
    vec3 r2 = hash3(ivec3(i, 23, 9), uSunSeed);
    float w = mix(0.045, 0.2, r.y * r.y);
    float tall = w * mix(0.5, 1.25, r.z);
    float a = mod(ang - r.x * TAU - t * 0.15 * (r2.x - 0.5) + PI, TAU) - PI;
    if (abs(a) > w * 1.8 || z > tall * 1.8 || r2.y < 0.2) continue;
    vec2 q = vec2((a + (r2.z - 0.5) * z) / w, z / tall);
    float n = fbm(vec3(a * 26.0, z * 34.0 - t * 5.0, float(i) * 3.1), 4, 0.6, uSunSeed + 40u);
    float d = length(q) - 1.0 + n * 0.5;
    float strand = exp(-d * d / 0.018) + 0.55 * exp(-(d + 0.34) * (d + 0.34) / 0.01) + 0.12 * exp(-d * d / 0.18);
    float fibre = saturate(0.5 + 2.4 * fbm(vec3(atan(q.y, q.x) * 2.2, (length(q) + n * 0.3) * 13.0 - t * 2.0, float(i)), 4, 0.62, uSunSeed + 41u));
    sum += strand * fibre * (0.45 + 0.75 * r2.y);
  }
  float hedge = smoothstep(0.06, 0.34, fbm(vec3(dir * 13.0, z * 34.0 - t * 4.0), 5, 0.62, uSunSeed + 42u)) * exp(-z * 34.0);
  float site = smoothstep(-0.05, 0.22, gnoise(vec3(dir * 2.6, t * 0.5), uSunSeed + 43u));
  return sum + hedge * site * 0.9;
}

// the disc and its glow as a layer over what is behind: rgb = light added (premultiplied), a = share of the background it hides
vec4 starDisc(vec3 rd, vec3 sDir, float sDraw, float sPx, vec3 sRad) {
  float c = dot(rd, sDir);
  if (c < 0.2) return vec4(0.0);
  vec3 t1 = normalize(cross(abs(sDir.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), sDir));
  vec3 t2 = cross(sDir, t1);
  vec2 q = vec2(dot(rd, t1), dot(rd, t2));
  float sinA = length(q);
  float h = atan(sinA, c) / sDraw;      // 1 at the limb
  if (h > 26.0) return vec4(0.0);
  float aa = uPixelAngle / sDraw;
  float cover = saturate((1.0 - h) / aa + 0.5);
  vec2 dir = q / max(sinA, 1e-7);
  float lum = luma(sRad);
  vec3 tint = sRad / max(lum, 1e-4);
  vec3 col = vec3(0.0);
  if (cover > 0.0) {
    float x = min(h, 1.0);
    float mu = sqrt(max(1.0 - x * x, 0.0));
    vec3 surf = limbDarkening(mu);
    if (sPx > 7.0) {
      vec3 n = vec3(dir * x, mu);
      float a = uTime * 0.011;
      vec3 nr = vec3(cos(a) * n.x + sin(a) * n.z, n.y, -sin(a) * n.x + cos(a) * n.z);
      surf *= photosphere(nr, sPx);
    }
    col = mix(col, sRad * surf, cover);
  }
  float outside = 1.0 - cover;
  if (outside <= 0.0) return vec4(col, cover);
  float glowLum = max(lum, 5.0);
  float hh = max(h, 1.0);
  float t = uTime * 0.012;
  float big = smoothstep(10.0, 40.0, sPx);
  // corona: bright inner glow, long equatorial streamers and fine polar rays
  float lh = log(hh);
  float streak = 0.0, rays = 0.0;
  // structure is only evaluated where the corona is bright enough to be seen (large dim discs have a small one)
  float reach = clamp(pow(glowLum * 5.2, 0.3226), 2.4, 9.0);
  if (hh < reach) {
    float fadeOut = 1.0 - smoothstep(reach * 0.6, reach, hh);
    vec3 sp = vec3(dir * 1.7, lh * 0.9 - t);
    streak = fbm(sp + fbmVec(sp * 1.3, 2, uSunSeed + 21u) * 0.5, 4, 0.55, uSunSeed + 22u) * fadeOut;
    rays = fbm(vec3(dir * 11.0, lh * 1.6 - t * 2.0), 4, 0.6, uSunSeed + 23u) * fadeOut;
  }
  float equ = 0.65 + 0.7 * pow(abs(dir.x), 3.0);
  float inner = 0.030 * exp(-(hh - 1.0) * 8.0);
  float outerK = 0.0052 * pow(hh, -3.1) * equ;
  float k = (inner + outerK) * max(1.0 + 2.1 * streak + 1.1 * rays, 0.12);
  k *= mix(0.75, 1.0, big) * (1.0 - smoothstep(14.0, 26.0, hh));
  vec3 corona = mix(tint, vec3(0.92, 0.95, 1.0), smoothstep(1.0, 2.6, hh) * 0.7) * glowLum * k;
  // aureole: the faint wide skirt of forward-scattering dust
  float ang = hh * sDraw;
  corona += tint * glowLum * pow(sDraw / 0.0047, 2.0) * 0.0000016 / (ang * ang * 40.0 + 0.012) * (1.0 - smoothstep(14.0, 26.0, hh));
  // chromosphere rim and prominences on large discs
  if (big > 0.0 && hh < 1.45) {
    float rim = exp(-sqf((hh - 1.006) / (0.006 + aa)));
    float fibre = saturate(1.0 + 2.5 * fbm(vec3(dir * 70.0, (hh - 1.0) * 25.0), 3, 0.6, uSunSeed + 34u));
    float prom = prominences(dir, hh - 1.0, t);
    corona += vec3(1.0, 0.17, 0.14) * glowLum * big * (rim * 0.14 * fibre + prom * 0.16);
  }
  return vec4(col + corona * outside, cover);
}

void main() {
  // the unjittered pixel-centre ray of the sky pass
  vec2 ndc = gl_FragCoord.xy / uResolution * 2.0 - 1.0;
  vec3 rd = normalize(uCamForward + ndc.x * uAspect * uTanHalfFov * uCamRight + ndc.y * uTanHalfFov * uCamUp);
  o = starDisc(rd, uDiscDir, uDiscDraw, uDiscPx, uDiscRad);
}
`;

  // ---------------------------------------------------------------------------------------------------------------
  /** How the central star appears for a given view. Shared with the post stage (lens flare, occlusion test). */
  function sunAppearance(spec, tanHalfFov, height) { return starAppearance(spec.star || {}, tanHalfFov, height); }
  function starAppearance(star, tanHalfFov, height) {
    const pixelAngle = (2 * tanHalfFov) / Math.max(1, height);
    const radius = clamp(star.angularRadius ?? SUN_REF_RADIUS, 1e-4, 0.7);
    // never thinner than ~3.5 px across; the energy of a smaller disc is conserved
    const drawRadius = Math.max(radius, pixelAngle * 1.7);
    const energy = (radius / drawRadius) ** 2;
    // equal irradiance spread over a larger disc -> lower surface brightness (and visible surface detail)
    const surface = clamp(110 * Math.pow(SUN_REF_RADIUS / radius, 1.75), 1.7, 220);
    const base = star.color || C.mix(C.blackbody(star.temperature || 5800), [1, 1, 1], 0.45);
    // large discs are seen as surfaces rather than glare: deepen their hue
    const peak = Math.max(base[0], base[1], base[2], 1e-4);
    const bigness = clamp((radius - 0.007) / 0.03, 0, 1);
    const color = base.map((c) => peak * Math.pow(Math.max(c, 0) / peak, 1 + 1.9 * bigness));
    const k = surface * energy * (star.intensity ?? 1);
    return {
      visible: star.visible !== false, radius, drawRadius, pixelRadius: drawRadius / pixelAngle,
      radiance: [color[0] * k, color[1] * k, color[2] * k], color, temperature: star.temperature || 5800,
    };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // CPU side: sky layout from the seed
  const PALETTES = [
    { w: 3.0, a: [1.0, 0.13, 0.2], b: [0.06, 0.5, 0.72], c: [1.0, 0.62, 0.45], haze: [0.5, 0.55, 1.0] }, // hydrogen / oxygen
    { w: 3.0, a: [0.12, 0.26, 1.0], b: [0.5, 0.16, 0.9], c: [0.6, 0.86, 1.0], haze: [0.35, 0.5, 1.0] }, // reflection blue / violet
    { w: 2.0, a: [1.0, 0.36, 0.07], b: [0.72, 0.1, 0.22], c: [1.0, 0.82, 0.52], haze: [0.8, 0.6, 0.5] }, // amber / rose
    { w: 2.0, a: [0.8, 0.07, 0.5], b: [0.16, 0.1, 0.74], c: [1.0, 0.62, 0.84], haze: [0.6, 0.45, 1.0] }, // magenta / indigo
    { w: 1.3, a: [0.03, 0.55, 0.46], b: [0.8, 0.5, 0.1], c: [0.68, 1.0, 0.86], haze: [0.4, 0.75, 0.8] }, // teal / gold
    { w: 1.0, a: [0.24, 0.44, 0.78], b: [0.55, 0.42, 0.6], c: [0.86, 0.94, 1.0], haze: [0.55, 0.65, 0.85] }, // steel / ice
  ];
  // equalise perceived brightness between hues and take the edge off the saturation
  const unitLuma = (c, amount = 0.75) => {
    const soft = C.mix(c, [C.luma(c), C.luma(c), C.luma(c)], 0.16);
    return C.scale(soft, 1 / Math.pow(Math.max(C.luma(soft), 0.04), amount));
  };

  function skyLayout(spec) {
    const sky = spec.sky || {};
    const seed = (Number(sky.seed) || 1) >>> 0;
    const rng = WS.core.rng.create(seed).fork('sky');
    const nebula = clamp(sky.nebula ?? 0.5, 0, 1.5);
    const milkyWay = clamp(sky.milkyWay ?? 0.7, 0, 1.5);
    const tint = Array.isArray(sky.tint) ? sky.tint.slice(0, 3) : null;

    // the world's default view composes the sky: the band crosses behind the planet, the hero nebula sits beside it
    const yaw = spec.camera?.yaw ?? 0, pitch = spec.camera?.pitch ?? 0.18;
    const fwd = v3.scale(v3.fromAzEl(yaw, pitch), -1);
    const right = v3.normalize(v3.cross(fwd, [0, 1, 0]));
    const up = v3.cross(right, fwd);
    const onScreen = (x, y) => v3.normalize(v3.add(fwd, v3.add(v3.scale(right, x), v3.scale(up, y))));

    const g = rng.fork('galaxy');
    const tilt = g.range(16, 58) * DEG * (g.chance(0.5) ? 1 : -1);
    const along = v3.add(v3.scale(right, Math.cos(tilt)), v3.scale(up, Math.sin(tilt)));
    const across = v3.add(v3.scale(right, -Math.sin(tilt)), v3.scale(up, Math.cos(tilt)));
    const p0 = v3.normalize(v3.add(fwd, v3.scale(across, g.range(-0.34, 0.34))));
    const tan = v3.normalize(v3.sub(along, v3.scale(p0, v3.dot(along, p0))));
    const galZ = v3.normalize(v3.cross(p0, tan));
    const phi = g.range(0.3, 1.9) * (g.chance(0.5) ? 1 : -1);
    const galX = v3.normalize(v3.rotate(p0, galZ, phi));
    const galY = v3.cross(galZ, galX);

    const n = rng.fork('nebula');
    const main = n.weighted(PALETTES.map((p) => [p, p.w]));
    const nebCount = 3 + (n.chance(0.55) ? 1 : 0);
    const nebPos = [], nebAxis = [], nebShape = [], colA = [], colB = [], colC = [];
    const side = n.chance(0.5) ? 1 : -1;
    for (let i = 0; i < 6; i++) {
      let dir, radius, intensity;
      if (i === 0) { dir = onScreen(side * n.range(0.4, 0.6), n.range(-0.24, 0.24)); radius = n.range(0.28, 0.4); intensity = n.range(0.9, 1.15); }
      else if (i === 1) { dir = onScreen(-side * n.range(0.42, 0.75), n.range(-0.42, 0.42)); radius = n.range(0.16, 0.28); intensity = n.range(0.35, 0.7); }
      else if (i === 2) {
        dir = v3.normalize(v3.add(v3.rotate(galX, galZ, n.range(-2.6, 2.6)), v3.scale(galZ, n.range(-0.12, 0.12))));
        radius = n.range(0.26, 0.45); intensity = n.range(0.5, 0.9);
      } else { dir = n.unitVector(); radius = n.range(0.28, 0.58); intensity = n.range(0.35, 0.85); }
      let pal = i === 0 || n.chance(0.65) ? main : n.pick(PALETTES);
      let a = pal.a, b = pal.b, c = pal.c;
      if (tint) {
        const t = C.scale(tint, 1 / Math.max(Math.max(...tint), 1e-3));
        a = C.mix(t, a, 0.12); b = C.mix([t[2], t[0], t[1]], t, 0.72); c = C.mix(t, [1, 1, 1], 0.5);
      }
      if (n.chance(0.5) && i > 0) [a, b] = [b, a];
      const axis = v3.normalize(v3.cross(dir, n.unitVector()));
      nebPos.push(...dir, radius * (0.72 + 0.36 * Math.min(nebula, 1)));
      nebAxis.push(...axis, n.range(1.0, 2.3));
      nebShape.push(Math.floor(n.range(0, 90000)), intensity, n.range(0.45, 1.1), n.range(0.45, 1.05));
      colA.push(...unitLuma(a)); colB.push(...unitLuma(b)); colC.push(...unitLuma(c, 0.85));
    }

    const x = rng.fork('galaxies');
    const gxPos = [], gxShape = [];
    for (let i = 0; i < 5; i++) {
      let dir = x.unitVector();
      for (let k = 0; k < 6 && Math.abs(v3.dot(dir, galZ)) < 0.42; k++) dir = x.unitVector();
      let size = i === 0 ? x.range(0.035, 0.06) : x.range(0.007, 0.022);
      if (i === 0 && x.chance(0.55)) dir = onScreen(-side * x.range(0.34, 0.5), x.range(-0.25, 0.25));
      if (i === 0 && x.chance(0.2)) size = 0;
      gxPos.push(...dir, size);
      gxShape.push(x.range(0, Math.PI), x.range(0.16, 0.8), x.range(0.55, 1.1), i === 0 || x.chance(0.5) ? 1 : 0);
    }
    const cl = rng.fork('clusters');
    const cluster = [];
    for (let i = 0; i < 3; i++) {
      let dir = cl.unitVector();
      if (i === 0) dir = onScreen((cl.chance(0.5) ? 1 : -1) * cl.range(0.34, 0.55), cl.range(-0.3, 0.3));
      cluster.push(...dir, i < 2 || cl.chance(0.6) ? cl.range(0.012, 0.034) : 0);
    }

    const haze = tint ? C.scale(tint, 1 / Math.max(C.luma(tint), 0.2)) : main.haze;
    const uniforms = {
      uSeed: (rng.fork('noise').int(1, 0x3fffffff)) >>> 0,
      uGalX: galX, uGalY: galY, uGalZ: galZ,
      uGal: [milkyWay, g.range(0.8, 1.35), g.range(0.85, 1.25), g.range(-0.018, 0.018)],
      uNebula: nebula, uNebCount: nebCount,
      uNebPos: nebPos, uNebAxis: nebAxis, uNebShape: nebShape, uNebColA: colA, uNebColB: colB, uNebColC: colC,
      uGxPos: gxPos, uGxShape: gxShape, uCluster: cluster,
      uHaze: C.scale(haze, 0.35 + 0.8 * nebula),
    };
    return { uniforms, key: JSON.stringify([seed, nebula, milkyWay, tint, +yaw.toFixed(4), +pitch.toFixed(4)]), starSeed: rng.fork('stars').int(1, 0x3fffffff) >>> 0 };
  }

  // ---------------------------------------------------------------------------------------------------------------
  class Sky {
    constructor(ctx) {
      this.ctx = ctx;
      this.programs = {};             // 'classic' -> {bake, pixel}
      this.passProgs = new Map();
      this.cosmosPixels = new Map();
      this.scratch = null;
      this.scratchSize = 0;
      this.pendingBuild = null;
      this.mode = 'classic';
      this.cube = null;               // RGBA16F: rgb background radiance, a star density
      this.pop = null;                // cosmos only, RGBA8: rgb tint of the stars of that direction, a young / old bias
      this.pendingCube = null;
      this.pendingPop = null;
      this.boxes = null;              // a great cloud only: the 3D textures its march reads, while it is being baked
      this.pendingLook = null;        // and the first small cube with the cloud in it
      this.cloudShown = false;        // is the sky on screen one with a cloud?
      this.detail = null;             // the sharp copy of its colour, baked tile by tile as the camera sees them
      this.tiles = null;              // the tiles of it that are not baked yet
      this.sharp = true;              // is all that the camera sees of it baked?
      this.refiner = {};              // the owner of the tasks that bake them
      this.eye = { f: [0, 0, -1], r: [1, 0, 0], u: [0, 1, 0], x: 0, y: 0 };      // the camera: its axes and half its view (tangents)
      this.screenPixel = 0;           // the angle of a screen pixel
      this.cubeVersion = 0;
      this.complete = true;
      this.needsRedraw = false;
      this.key = null;
      this.layout = null;
      this.spec = null;
      this.bakeInfo = null;           // {mode, size, ms (wall time of the full bake), preview (ms of the first, small one)}: for tools
    }

    /** the programs of a mode (created on first use; the cosmos sky is built from the modules in src/render/sky-*.js) */
    programsFor(mode) {
      let p = this.programs[mode];
      if (p) return p;
      const glu = this.ctx.glu;
      if (mode === 'cosmos') {
        const C = WS.render.skyCosmos;
        p = { bake: WS.core.Passes.screen(glu, C.bakeSource(), { name: 'sky-bake-cosmos', defines: { SKY_BAKE: 1 } }), pixel: WS.core.Passes.screen(glu, SKY_FS, { name: 'sky-cosmos', defines: { COSMOS: 1, HAS_LENS: 1 } }) };
      } else {
        p = { bake: WS.core.Passes.screenSchedule(glu, BAKE_FS, { name: 'sky-bake', priority: 1, heavy: true }), pixel: WS.core.Passes.screenSchedule(glu, SKY_FS, { name: 'sky', priority: 1 }) };
      }
      return (this.programs[mode] = p);
    }

    passProgram(pass) {
      let p = this.passProgs.get(pass.name);
      if (p) return p;
      const glu = this.ctx.glu;
      const src = WS.render.skyCosmos.passSource(pass);
      const defines = { ...(pass.hasLens ? { SKY_BAKE: 1 } : {}), ...pass.defines };
      p = WS.core.Passes.screenSchedule(glu, src, { name: pass.name, defines, priority: 1, heavy: true });
      this.passProgs.set(pass.name, p);
      return p;
    }

    /** the program of the sun discs, the same for every kind of sky */
    sunProgram() {
      return this.sunProg || (this.sunProg = WS.core.Passes.screenSchedule(this.ctx.glu, SUN_FS, { name: 'sky-sun', priority: 1 }));
    }

    pixelProgram(mode, hasLens, detail) {
      if (mode !== 'cosmos') return this.programsFor('classic').pixel;
      const key = (hasLens ? 'cosmos-lens' : 'cosmos') + (detail ? '-detail' : '');
      let p = this.cosmosPixels.get(key);
      if (p) return p;
      const defines = { COSMOS: 1, ...(hasLens ? { HAS_LENS: 1 } : {}), ...(detail ? { SKY_DETAIL: 1 } : {}) };
      p = WS.core.Passes.screenSchedule(this.ctx.glu, SKY_FS, { name: 'sky-' + key, defines, priority: 1, heavy: true });
      this.cosmosPixels.set(key, p);
      return p;
    }

    encodeProgram() {
      return this.encodeProg || (this.encodeProg = WS.core.Passes.screenSchedule(this.ctx.glu, ENCODE_FS, { name: 'sky-detail-encode', priority: 1 }));
    }

    /** the programs of the current mode, for tools that want to wait for their compilation */
    allPrograms() {
      const list = Object.values(this.programs).flatMap((p) => [p.bake, p.pixel]);
      list.push(...this.passProgs.values(), ...this.cosmosPixels.values(), ...(this.sunProg ? [this.sunProg] : []), ...(this.encodeProg ? [this.encodeProg] : []));
      return list;
    }

    ensureScratch(tileSize = 256) {
      if (this.scratch && this.scratchSize === tileSize) return this.scratch;
      if (this.scratch) for (const pair of this.scratch) for (const t of pair) t.dispose();
      const glu = this.ctx.glu;
      const pair = () => [
        glu.texture2D({ width: tileSize, height: tileSize, format: 'rgba32f', filter: 'nearest' }),
        glu.texture2D({ width: tileSize, height: tileSize, format: 'rgba32f', filter: 'nearest' }),   // full float between passes, as in one pass: clamped only by the last
      ];
      this.scratch = [pair(), pair()];
      this.scratchSize = tileSize;
      return this.scratch;
    }

    runMultiPassTile(passProgs, targets, uniforms, face, size, x, y, w, h) {
      const glu = this.ctx.glu, gl = glu.gl;
      if (passProgs.length === 1) {
        glu.framebuffer(targets, { face });
        glu.resetState();
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(x, y, w, h);
        passProgs[0].use().set(uniforms).set({ uFace: face, uFaceSize: size, uTileOrigin: [0, 0] });
        glu.drawFullscreen();
        gl.disable(gl.SCISSOR_TEST);
        return;
      }
      const scratch = this.ensureScratch(Math.max(256, w, h));
      for (let i = 0; i < passProgs.length; i++) {
        const last = i === passProgs.length - 1;
        const src = i > 0 ? scratch[(i - 1) & 1] : null;
        if (last) {
          glu.framebuffer(targets, { face });
          glu.resetState();
          gl.enable(gl.SCISSOR_TEST);
          gl.scissor(x, y, w, h);
          passProgs[i].use().set(uniforms).set({
            uFace: face, uFaceSize: size, uTileOrigin: [0, 0],
            uScratchOrigin: [x, y], uPrevL: src[0], uPrevP: src[1],
          });
          glu.drawFullscreen();
          gl.disable(gl.SCISSOR_TEST);
        } else {
          const dst = scratch[i & 1];
          glu.framebuffer(dst);
          gl.viewport(0, 0, w, h);
          glu.resetState();
          const p = passProgs[i].use().set(uniforms).set({
            uFace: face, uFaceSize: size, uTileOrigin: [x, y],
          });
          if (src) p.set({ uScratchOrigin: [0, 0], uPrevL: src[0], uPrevP: src[1] });
          glu.drawFullscreen();
        }
      }
    }

    /** pre-warm sky programs for a spec without blocking */
    prepare(spec) {
      if (!spec) return;
      this.sunProgram();
      const mode = this.noCosmos ? 'classic' : (WS.render.skyCosmos && WS.gen.sky?.mode ? WS.gen.sky.mode(spec) : 'classic');
      if (mode === 'cosmos') {
        const layout = WS.render.skyCosmos.layout(spec, this.ctx);
        const plan = WS.core.Passes.cosmosSkyPlan(layout);
        for (const pass of plan.passes) this.passProgram(pass);
        this.pixelProgram('cosmos', plan.hasLens, !!layout.uniforms.uClOn);
        if (layout.uniforms.uClOn) { WS.render.skyCloud.programs(this.ctx.glu); this.encodeProgram(); }
      } else {
        this.programsFor('classic');
      }
    }

    /** called when a planet is shown, or when sky/star parameters change */
    configure(spec) {
      this.spec = spec;
      const fixed = this.ctx.engine?.sizeOverride;
      const size = Math.min(fixed && fixed.height <= 360 ? PREVIEW_SIZE : CUBE_SIZE[this.ctx.quality.id] || 1024, this.ctx.glu.maxCubeSize);
      let mode = this.noCosmos ? 'classic' : (WS.render.skyCosmos && WS.gen.sky?.mode ? WS.gen.sky.mode(spec) : 'classic');
      const layout = mode === 'cosmos' ? WS.render.skyCosmos.layout(spec, this.ctx) : skyLayout(spec);
      const plan = mode === 'cosmos' ? WS.core.Passes.cosmosSkyPlan(layout) : null;
      // mode, layout, plan and pixel program change only in startBake, with the cube they belong to
      const key = mode + ':' + layout.key + ':' + size + ':' + (plan ? plan.key : 'classic');
      if (key === this.key && (this.cube || this.pendingBuild)) return;
      this.key = key;
      this.cancel();
      const bakeProgs = mode === 'cosmos' ? plan.passes.map((p) => this.passProgram(p)) : [this.programsFor('classic').bake];
      const pixelProg = this.pixelProgram(mode, plan?.hasLens, !!layout.uniforms.uClOn);
      const programs = [...bakeProgs, pixelProg, this.sunProgram()];
      if (layout.uniforms.uClOn) programs.push(...Object.values(WS.render.skyCloud.programs(this.ctx.glu)), this.encodeProgram());
      const build = { key, mode, size, layout, plan, bakeProgs, pixelProg, programs, startedAt: performance.now() };
      if (programs.every((p) => p.ready())) {
        try {
          programs.forEach((p) => p.check());
          this.startBake(build);
          return;
        } catch (e) {
          if (e.contextLost) throw e;
          if (mode === 'cosmos') {
            this.noCosmos = true;
            this.key = null;
            WS.reportError('The cosmos sky cannot be built here; using the classic sky', e);
            this.configure(spec);
            return;
          }
          throw e;
        }
      }
      this.complete = false;
      this.pendingBuild = build;
    }

    update() {
      // a bake that failed on the queue (out of video memory, say) must not leave a cosmos sky unfinished for ever
      if (this.bakeError && this.mode === 'cosmos') {
        this.bakeError = null;
        this.noCosmos = true;
        this.cancel();
        this.key = null;
        this.configure(this.spec);
        this.needsRedraw = true;
      }
      const b = this.pendingBuild;
      if (!b) return;
      if (b.programs.every((p) => p.ready())) {
        try {
          b.programs.forEach((p) => p.check());
          this.pendingBuild = null;
          this.startBake(b);
          this.needsRedraw = true;
        } catch (e) {
          if (e.contextLost) throw e;
          if (b.mode === 'cosmos') {
            this.noCosmos = true;
            this.pendingBuild = null;
            this.key = null;
            WS.reportError('The cosmos sky cannot be built here; using the classic sky', e);
            this.configure(this.spec);
            this.needsRedraw = true;
          } else {
            throw e;
          }
        }
      } else if (b.mode === 'cosmos' && performance.now() - b.startedAt > 25000) {
        this.noCosmos = true;
        this.pendingBuild = null;
        this.key = null;
        WS.reportError('Cosmos sky compilation timed out; using the classic sky');
        this.configure(this.spec);
        this.needsRedraw = true;
      }
    }

    startBake(b) {
      const { mode, size, layout, bakeProgs } = b;
      this.bakeError = null;
      this.mode = mode;
      this.layout = layout;
      this.plan = b.plan;
      this.pixelProg = b.pixelProg;
      const glu = this.ctx.glu;
      const cosmos = mode === 'cosmos';
      const t0 = performance.now();
      const targetsOf = (n) => (cosmos ? [glu.textureCube({ size: n, format: 'rgba16f', mipmaps: true }), glu.textureCube({ size: n, format: 'rgba8', mipmaps: true })] : [glu.textureCube({ size: n, format: 'rgba16f', mipmaps: true })]);
      const bakeUniforms = { ...layout.uniforms, uQuality: QUALITY_INDEX[this.ctx.quality.id] ?? 2 };
      // a great cloud needs its boxes first: until they are there the sky shows without it
      const cloud = cosmos && b.plan.passes.some((p) => p.id === 'cloud');
      const quick = cloud ? bakeProgs.filter((_, i) => b.plan.passes[i].id !== 'cloud') : bakeProgs;
      const chain = !cloud || b.plan.passes.every((p) => p.id !== 'cloud' || (!p.first && !p.last));
      // a cloud that changes (a slider in Tune, say) stays on screen until the new one is there: no sky without it in between
      const keepOld = cloud && this.cloudShown && !!this.cube;
      if (keepOld) {
        this.ctx.queue.clear(this.refiner);
        this.tiles = null;
        this.bakeInfo = { mode, size, ms: null, preview: 0 };
        return this.queueCloud(b, bakeUniforms, targetsOf, t0);
      }
      this.dropDetail();
      this.cloudShown = false;
      // 1. immediate low resolution bake so a sky is there from the first frame
      const preview = targetsOf(PREVIEW_SIZE);
      for (let face = 0; face < 6; face++) {
        if (!chain) {       // (only with the development filter on the layers: nothing to show before the cloud)
          glu.framebuffer(preview, { face });
          glu.resetState();
          glu.gl.clearColor(0, 0, 0, 0);
          glu.gl.clear(glu.gl.COLOR_BUFFER_BIT);
        } else if (cosmos) {
          this.runMultiPassTile(quick, preview, bakeUniforms, face, PREVIEW_SIZE, 0, 0, PREVIEW_SIZE, PREVIEW_SIZE);
        } else {
          glu.framebuffer(preview, { face });
          glu.resetState();
          bakeProgs[0].use().set(bakeUniforms).set({ uFace: face, uFaceSize: PREVIEW_SIZE });
          glu.drawFullscreen();
        }
      }
      preview.forEach((t) => t.generateMipmaps());
      this.swap(preview);
      this.bakeInfo = { mode, size, ms: null, preview: performance.now() - t0 };
      if (cloud) return this.queueCloud(b, bakeUniforms, targetsOf, t0);
      if (size <= PREVIEW_SIZE) { this.complete = true; return; }
      // 2. full resolution, tiled, ahead of other queued work
      this.complete = false;
      const full = targetsOf(size);
      this.pendingCube = full[0];
      this.pendingPop = full[1] || null;
      const tasks = [];
      const tile = 256;
      const cost = layout.cost ?? 3;
      if (cosmos) {
        for (let face = 0; face < 6; face++) {
          for (let y = 0; y < size; y += tile) {
            for (let x = 0; x < size; x += tile) {
              const w = Math.min(tile, size - x), h = Math.min(tile, size - y);
              tasks.push({
                run: () => this.runMultiPassTile(bakeProgs, full, bakeUniforms, face, size, x, y, w, h),
                cost: cost * (w * h) / (512 * 512),
                owner: this,
                barrier: false,
              });
            }
          }
        }
        tasks.push({
          run: () => {
            if (this.pendingCube !== full[0]) return;
            full.forEach((t) => t.generateMipmaps());
            this.pendingCube = null;
            this.pendingPop = null;
            this.swap(full);
            this.complete = true;
            this.needsRedraw = true;
            if (this.bakeInfo) this.bakeInfo.ms = performance.now() - t0;
          },
          cost: 0.1,
          owner: this,
          barrier: true,
        });
      } else {
        const queue = { push: (run, o = {}) => tasks.push({ run, cost: o.cost ?? 1, owner: o.owner ?? null, barrier: !!o.barrier }) };
        glu.bakeCube({
          queue, owner: this, program: bakeProgs[0], targets: full, uniforms: bakeUniforms, tile, cost,
          onDone: () => {
            if (this.pendingCube !== full[0]) return;
            this.pendingCube = null;
            this.pendingPop = null;
            this.swap(full);
            this.complete = true;
            this.needsRedraw = true;
            if (this.bakeInfo) this.bakeInfo.ms = performance.now() - t0;
          },
        });
      }
      const q = this.ctx.queue;
      if (Array.isArray(q.tasks)) q.tasks.unshift(...tasks);
      else tasks.forEach((t) => q.push(t.run, t));
    }

    /**
     * The bake of a sky with a great cloud in it, all of it on the queue: the boxes and a small cube that shows the cloud, ahead of
     * other work; then, if the screen is finer than the sky's cube, the sharp copy takes over (tiles as the camera sees them,
     * requestView), and the sky's own cube follows as idle work behind it.  The march is dear (hundreds of steps a texel).
     */
    queueCloud(b, bakeUniforms, targetsOf, t0) {
      const { size, layout, bakeProgs } = b;
      const glu = this.ctx.glu;
      const boxes = (this.boxes = WS.render.skyCloud.boxes(glu, layout.uniforms, this.ctx.quality.id));
      const tile = 128;
      let kept = 1;       // the share of its light the cloud keeps round the world (the meter)
      const cloudUniforms = (detail) => ({ ...bakeUniforms, uClExposure: bakeUniforms.uClExposure * kept, ...boxes.textures(), ...WS.render.skyCloud.detail(detail) });
      const meter = [];
      if (layout.meter) {
        const pass = bakeProgs[b.plan.passes.findIndex((p) => p.id === 'cloud')];
        // read the cloud round the world into scratch, then (once that is done) the pixels
        meter.push({ run: () => {
          const scratch = this.ensureScratch(256);
          glu.framebuffer(scratch[0]);
          glu.gl.viewport(0, 0, 64, 32);
          glu.resetState();
          pass.use().set(cloudUniforms('preview')).set({ uClMeterOn: 1, uFace: 0, uFaceSize: 64, uTileOrigin: [0, 0], uScratchOrigin: [0, 0], uPrevL: scratch[1][0], uPrevP: scratch[1][1] });
          glu.drawFullscreen();
          pass.set({ uClMeterOn: 0 });
        }, cost: 4, owner: this, barrier: true });
        meter.push({ run: () => {
          kept = WS.render.skyCloud.keep(glu.readFloat(this.ensureScratch(256)[0][0], { width: 64, height: 32 }), layout.meter);
          if (this.bakeInfo) this.bakeInfo.kept = kept;
        }, cost: 1, owner: this });
      }
      const tiles = (targets, n, detail, idle) => {
        const list = [];
        for (let face = 0; face < 6; face++) {
          for (let y = 0; y < n; y += tile) {
            for (let x = 0; x < n; x += tile) {
              const uniforms = () => cloudUniforms(detail);
              list.push({ run: () => this.runMultiPassTile(bakeProgs, targets, uniforms(), face, n, x, y, Math.min(tile, n - x), Math.min(tile, n - y)), cost: 4, owner: this, idle });
            }
          }
        }
        return list;
      };
      const land = (targets, last) => {
        targets.forEach((t) => t.generateMipmaps());
        this.swap(targets);
        this.needsRedraw = true;
        if (!last) return;
        this.pendingCube = null;
        this.pendingPop = null;
        this.complete = true;
        if (this.bakeInfo) this.bakeInfo.ms = performance.now() - t0;
        if (!this.detail) { this.boxes = null; boxes.dispose(); }      // nothing left to march (the sharp copy keeps them)
      };
      this.complete = false;
      const only = size <= PREVIEW_SIZE;      // a small fixed picture (a film frame, a thumbnail): the small cube is the whole sky
      const look = targetsOf(PREVIEW_SIZE);
      this.pendingLook = look;
      const first = [...boxes.tasks.map((t) => ({ run: t.run, cost: t.cost, owner: this })), ...meter, ...tiles(look, PREVIEW_SIZE, only ? this.ctx.quality.id : 'preview', false)];
      first.push({ run: () => {
        this.pendingLook = null;
        if (this.bakeInfo) this.bakeInfo.look = performance.now() - t0;
        this.dropDetail();        // (the sharp copy of a cloud that was shown until now)
        this.cloudShown = true;
        if (only) return land(look, true);
        // frames have been drawn by now, so the screen is known: with a sharp copy the sky's own cube only needs to be small
        const sharp = this.detailSize(size);
        if (sharp) this.openDetail(sharp, bakeProgs, cloudUniforms);
        land(look, false);
        const n = this.detail ? Math.min(size, BEHIND_SIZE) : size;
        const full = targetsOf(n);
        this.pendingCube = full[0];
        this.pendingPop = full[1] || null;
        for (const t of tiles(full, n, this.ctx.quality.id, true)) this.ctx.queue.push(t.run, t);
        this.ctx.queue.push(() => land(full, true), { cost: 0.1, owner: this, barrier: true, idle: true });
      }, cost: 0.1, owner: this, barrier: true });
      // the boxes and the first look go ahead of other queued work
      const q = this.ctx.queue;
      if (Array.isArray(q.tasks)) q.tasks.unshift(...first);
      else first.forEach((t) => q.push(t.run, t));
    }

    // ---- the sharp copy of a great cloud ------------------------------------------------------------------------
    /** its size: texels about 1.75 screen pixels wide in the middle of a face; 0 where a cube of `size` is about that fine */
    detailSize(size) {
      const cap = DETAIL_CAP[this.ctx.quality.id] || 0;
      // (before any frame is drawn the camera of the world and the canvas say how fine the screen is)
      const fov = ((this.spec?.camera?.fov ?? 35) * Math.PI) / 180;
      const pixel = this.screenPixel || (2 * Math.tan(fov / 2)) / Math.max(1, this.ctx.glu.gl.drawingBufferHeight);
      const need = 2 / (1.75 * pixel);
      if (!cap || need <= size * 1.25) return 0;
      return Math.min(DETAIL_SIZES.find((n) => n >= need * 0.9) || cap, cap, this.ctx.glu.maxCubeSize);
    }

    /** an empty sharp copy and the list of its tiles; the boxes stay as long as it does */
    openDetail(size, passProgs, cloudUniforms) {
      const glu = this.ctx.glu;
      const detail = glu.textureCube({ size, format: 'rgb10a2' });
      if (glu.gl.getError() === glu.gl.OUT_OF_MEMORY) { detail.dispose(); return; }     // the sky stays as fine as its own cube
      this.detail = detail;
      this.detailBake = { passProgs, size, uniforms: () => cloudUniforms(this.ctx.quality.id) };
      this.tiles = new Set();
      this.due = [];
      // how far a tile reaches round its middle, as a tangent
      const margin = (1.5 * DETAIL_TILE) / size;
      for (let face = 0; face < 6; face++) {
        for (let y = 0; y < size; y += DETAIL_TILE) {
          for (let x = 0; x < size; x += DETAIL_TILE) this.tiles.add({ face, x, y, margin, dir: cubeDir(face, (x + DETAIL_TILE / 2) / size, (y + DETAIL_TILE / 2) / size) });
        }
      }
      this.seenFrom = '';
      this.sharp = false;
      this.detailStart = performance.now();
    }

    /** how far from the middle of the picture a tile is (a squared tangent), or Infinity when the camera does not see it */
    inView(tile) {
      const { f, r, u, x, y } = this.eye, d = tile.dir;
      const z = v3.dot(d, f);
      if (z <= 0.2) return Infinity;
      const a = v3.dot(d, r) / z, b = v3.dot(d, u) / z;
      return Math.abs(a) > x + tile.margin || Math.abs(b) > y + tile.margin ? Infinity : a * a + b * b;
    }

    /** called for every frame: queue the tiles that have come into view (ahead of idle work, so they come quickly) */
    requestView() {
      if (!this.tiles || this.ctx.queue.pending(this.refiner)) return;
      const { f, u, x, y } = this.eye;
      const from = [...f, ...u, x, y].map((v) => v.toFixed(4)).join();
      if (this.sharp && from === this.seenFrom) return;       // nothing has moved
      this.seenFrom = from;
      const seen = [];
      for (const tile of this.tiles) {
        const d = this.inView(tile);
        if (d < Infinity) seen.push([d, tile]);
      }
      if (!seen.length) {
        if (!this.sharp) {
          this.sharp = true;
          this.needsRedraw = true;
          if (this.bakeInfo) this.bakeInfo.sharp = { size: this.detail.size, ms: performance.now() - this.detailStart };
        }
        return;
      }
      if (this.sharp) { this.sharp = false; this.detailStart = performance.now(); }
      this.due = seen.sort((a, b) => b[0] - a[0]).map((v) => v[1]);      // the middle of the picture last: it is taken first
      const run = () => this.refineNext();
      for (let i = 0; i < this.due.length; i++) this.ctx.queue.push(run, { cost: 4, owner: this.refiner });
    }

    /** bake the next tile that is due, if the camera still sees it */
    refineNext() {
      let tile;
      while (this.tiles && (tile = this.due.pop())) {
        if (!this.tiles.has(tile) || this.inView(tile) === Infinity) continue;
        this.tiles.delete(tile);
        this.bakeDetailTile(tile);
        this.needsRedraw = true;
        return;
      }
    }

    /** offline renders do not wait for the queue: what the camera sees now is baked at once */
    refineView() {
      if (!this.tiles) return false;
      const seen = [...this.tiles].filter((t) => this.inView(t) < Infinity);
      this.sharp = true;
      for (const tile of seen) {
        this.tiles.delete(tile);
        this.bakeDetailTile(tile);
      }
      if (seen.length) this.ctx.glu.resetState();
      return seen.length > 0;
    }

    /** one tile of the sharp copy: the passes of the sky into scratch textures, then its light into the cube */
    bakeDetailTile({ face, x, y }) {
      const { passProgs, size, uniforms } = this.detailBake;
      const glu = this.ctx.glu, gl = glu.gl;
      const w = Math.min(DETAIL_TILE, size - x), h = Math.min(DETAIL_TILE, size - y);
      const scratch = this.ensureScratch(256), values = uniforms();
      for (let i = 0; i < passProgs.length; i++) {
        const src = i > 0 ? scratch[(i - 1) & 1] : null;
        glu.framebuffer(scratch[i & 1]);
        gl.viewport(0, 0, w, h);
        glu.resetState();
        const p = passProgs[i].use().set(values).set({ uFace: face, uFaceSize: size, uTileOrigin: [x, y] });
        if (src) p.set({ uScratchOrigin: [0, 0], uPrevL: src[0], uPrevP: src[1] });
        glu.drawFullscreen();
      }
      glu.framebuffer(this.detail, { face });
      glu.resetState();
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(x, y, w, h);
      this.encodeProgram().use().set({ uSrc: scratch[(passProgs.length - 1) & 1][0], uScratchOrigin: [x, y] });
      glu.drawFullscreen();
      gl.disable(gl.SCISSOR_TEST);
    }

    dropDetail() {
      this.ctx.queue.clear(this.refiner);
      if (this.detail) { this.detail.dispose(); this.detail = null; }
      this.tiles = null;
      this.detailBake = null;
      this.sharp = true;
    }

    isComplete() { return this.complete && this.sharp && !this.pendingBuild; }

    /** how much the air of a world lets this sky through beyond physics: over a great cloud its densest layer draws a ring */
    limbSoftness() { return this.mode === 'cosmos' && this.layout?.uniforms?.uClOn ? 1 : 0; }

    /** run the remaining bake tiles right now (offline captures render while the queue is not being pumped) */
    finish() {
      if (this.pendingBuild) {
        const b = this.pendingBuild;
        this.pendingBuild = null;
        try {
          b.programs.forEach((p) => p.check());
          this.startBake(b);
        } catch (e) {
          if (e.contextLost) throw e;
          if (b.mode === 'cosmos') {
            this.noCosmos = true;
            this.key = null;
            WS.reportError('The cosmos sky cannot be built here; using the classic sky', e);
            this.configure(this.spec);
            if (this.pendingBuild) {
              const fb = this.pendingBuild;
              this.pendingBuild = null;
              fb.programs.forEach((p) => p.check());
              this.startBake(fb);
            }
          } else throw e;
        }
      }
      const q = this.ctx.queue;
      // (a task may queue more: a great cloud's own cube is queued once its first look is there)
      for (let mine; (mine = (q.tasks || []).filter((t) => t.owner === this)).length;) {
        q.clear(this);
        this.ctx.glu.resetState();
        for (const t of mine) t.run();
        this.ctx.glu.resetState();
      }
    }

    /** targets is the set of textures one bake produces: [cube] or [cube, population] */
    swap(targets) {
      const [cube, pop = null] = Array.isArray(targets) ? targets : [targets];
      const old = [this.cube, this.pop];
      this.cube = cube;
      this.pop = pop;
      this.cubeVersion++;
      for (const t of old) if (t && t !== cube && t !== pop) t.dispose();
    }

    cancel() {
      this.pendingBuild = null;
      this.ctx.queue.clear(this);
      this.ctx.queue.clear(this.refiner);      // (what is sharp by now stays in use until the next bake starts)
      this.tiles = null;
      this.sharp = true;
      for (const k of ['pendingCube', 'pendingPop']) if (this[k]) { this[k].dispose(); this[k] = null; }
      if (this.pendingLook) { this.pendingLook.forEach((t) => t.dispose()); this.pendingLook = null; }
      if (this.boxes) { this.boxes.dispose(); this.boxes = null; }
    }

    /** uniforms for shaders that #include "skyenv" */
    uniforms() {
      const c = this.cube;
      return c ? { uSkyCube: c, uSkyInfo: [c.levels - 1, c.size] } : {};
    }

    sunAppearance(frame) { return sunAppearance(frame.spec, frame.camera.tanHalfFov, frame.height); }

    render(frame) {
      // where the camera looks: the sharp copy of a great cloud is baked where it does
      const half = frame.camera.tanHalfFov, u = frame.uniforms;
      this.eye = { f: u.uCamForward, r: u.uCamRight, u: u.uCamUp, x: half * u.uAspect, y: half };
      this.screenPixel = (2 * half) / (this.ctx.engine?.sizeOverride ? frame.height : Math.max(frame.height, this.ctx.glu.gl.drawingBufferHeight || 0));
      // both paths bake (binding their own framebuffers), so the frame target is restored afterwards
      if (!this.cube && !this.pendingBuild) { this.configure(frame.spec); frame.bindTarget(); }
      if (this.pendingBuild && this.ctx.engine?.suspended) { this.finish(); frame.bindTarget(); }
      if (!this.cube || !this.pixelProg?.ready()) return;
      if (!this.complete && this.ctx.engine?.suspended) { this.finish(); frame.bindTarget(); }
      if (this.ctx.engine?.suspended) { if (this.refineView()) frame.bindTarget(); } else this.requestView();
      const glu = this.ctx.glu;
      const spec = frame.spec;
      const cam = frame.camera;
      const pixelAngle = (2 * cam.tanHalfFov) / frame.height;
      const sun = sunAppearance(spec, cam.tanHalfFov, frame.height);
      // mip level that matches the pixel footprint (only matters for small canvases / wide fields of view)
      const texelAngle = 1.8 / this.cube.size;
      const lod = Math.max(0, Math.log2(pixelAngle / texelAngle));
      const resScale = clamp(Math.pow(frame.height / 900, 0.7), 0.7, 2.2);
      glu.resetState();
      const cosmos = this.mode === 'cosmos';
      const extra = cosmos ? WS.render.skyCosmos.frameUniforms(this, frame, { pixelAngle, resScale }) : {};
      const starsOn = !cosmos || this.layout.description.layers.includes('stars');   // the development filter (spec.sky.layers) can switch the stars off
      // what the modules laid out for the bake is also set here, wherever the per-pixel program declares the same name (the lens, the stars)
      this.pixelProg.use().set(frame.uniforms).set(cosmos ? this.layout.uniforms : {}).set({
        uSkyCube: this.cube,
        uSkyPop: this.pop,
        uSkyLod: lod,
        uPixelAngle: pixelAngle,
        uStarDensity: starsOn ? Math.max(0, spec.sky?.starDensity ?? 1) : 0,
        // brightness and size grow with resolution so a downscaled 4K still shows the same sky as a 1080p one
        uStarGain: clamp(Math.pow(frame.height / 900, 0.8), 0.85, 2.5),
        uStarSigma: clamp(0.56 * Math.pow(frame.height / 1100, 0.45), 0.55, 0.95),
        uResScale: resScale,
        uStarSeed: this.layout.starSeed,
        ...extra,
        uSkyDetail: this.detail,
        uDetail: this.detail && pixelAngle < 3 * (2 / this.detail.size) ? 1 : 0,
      });
      glu.drawFullscreen();
      this.drawSuns(frame, sun, pixelAngle);
    }

    /**
     * The central star and its companion, blended over the sky just drawn. A disc whose glow (26 radii) cannot reach the
     * view is not drawn at all.
     */
    drawSuns(frame, sun, pixelAngle) {
      const glu = this.ctx.glu, prog = this.sunProg;
      if (!prog?.ready()) return;
      const u = frame.uniforms;
      const two = this.companionUniforms(frame.spec, frame, frame.camera.tanHalfFov);
      const discs = [];
      if (sun.visible) discs.push({ uDiscDir: u.uSunDir, uDiscDraw: sun.drawRadius, uDiscPx: sun.pixelRadius, uDiscRad: sun.radiance });
      if (two.uSun2On) discs.push({ uDiscDir: two.uSun2Dir, uDiscDraw: two.uSun2Draw, uDiscPx: two.uSun2Px, uDiscRad: two.uSun2Rad });
      const corner = Math.atan(u.uTanHalfFov * Math.hypot(u.uAspect, 1)) + 0.05;   // rad from the view axis to its corners
      const near = discs.filter((d) => Math.acos(clamp(v3.dot(u.uCamForward, d.uDiscDir), -1, 1)) < corner + 26 * d.uDiscDraw);
      if (!near.length) return;
      glu.blend('premultiplied');
      prog.use().set(u).set({ uPixelAngle: pixelAngle, uSunSeed: (frame.spec.noiseSeed ^ 0x2f6e2b1) >>> 0, uSunTemp: sun.temperature });
      for (const disc of near) { prog.set(disc); glu.drawFullscreen(); }
      glu.blend('none');
    }

    /**
     * Development: draw the baked sky as an equirectangular picture (longitude left to right, latitude bottom to top, the
     * view direction of yaw 0 in the middle) onto the bound framebuffer, which is the canvas when nothing else is bound.
     * It shows the cube only (the diffuse background): the per-pixel stars need a camera, so look at them in a normal view
     * (the `wide0..wide270` scenes of tools/sky-lab.mjs show everything of the sky except the world).
     */
    drawPanorama(width, height, { exposure = 1, lod = 0 } = {}) {
      const glu = this.ctx.glu;
      if (!this.cube) this.configure(this.ctx.engine.spec);
      if (!this.complete) this.finish();
      if (!this.panoramaProgram) {
        this.panoramaProgram = WS.core.Passes.screen(glu, `
uniform samplerCube uCube; uniform float uExposure, uLod; uniform vec2 uSize; out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  float lon = (uv.x - 0.5) * 6.28318530718, lat = (uv.y - 0.5) * 3.14159265359;
  vec3 d = vec3(sin(lon) * cos(lat), sin(lat), -cos(lon) * cos(lat));
  vec3 c = textureLod(uCube, d, uLod).rgb * uExposure;
  c = pow(clamp(c / (1.0 + c * 0.35), 0.0, 1.0), vec3(1.0 / 2.2));
  o = vec4(c, 1.0);
}`, { name: 'sky-panorama' });
      }
      glu.bindScreen(width, height);
      glu.resetState();
      this.panoramaProgram.use().set({ uCube: this.cube, uExposure: exposure, uLod: lod, uSize: [width, height] });
      glu.drawFullscreen();
      this.drawSuns(frame, sun, pixelAngle);
    }

    /**
     * The central star and its companion, blended over the sky just drawn. A disc whose glow (26 radii) cannot reach the
     * view is not drawn at all.
     */
    drawSuns(frame, sun, pixelAngle) {
      const glu = this.ctx.glu, prog = this.sunProg;
      if (!prog?.ready()) return;
      const u = frame.uniforms;
      const two = this.companionUniforms(frame.spec, frame, frame.camera.tanHalfFov);
      const discs = [];
      if (sun.visible) discs.push({ uDiscDir: u.uSunDir, uDiscDraw: sun.drawRadius, uDiscPx: sun.pixelRadius, uDiscRad: sun.radiance });
      if (two.uSun2On) discs.push({ uDiscDir: two.uSun2Dir, uDiscDraw: two.uSun2Draw, uDiscPx: two.uSun2Px, uDiscRad: two.uSun2Rad });
      const corner = Math.atan(u.uTanHalfFov * Math.hypot(u.uAspect, 1)) + 0.05;   // rad from the view axis to its corners
      const near = discs.filter((d) => Math.acos(clamp(v3.dot(u.uCamForward, d.uDiscDir), -1, 1)) < corner + 26 * d.uDiscDraw);
      if (!near.length) return;
      glu.blend('premultiplied');
      prog.use().set(u).set({ uPixelAngle: pixelAngle, uSunSeed: (frame.spec.noiseSeed ^ 0x2f6e2b1) >>> 0, uSunTemp: sun.temperature });
      for (const disc of near) { prog.set(disc); glu.drawFullscreen(); }
      glu.blend('none');
    }

    /**
     * Development: bake the current sky again from nothing, synchronously, and say how long the GPU took: {mode, size, ms}.  A pixel is read
     * back at the end (the only call that really waits for the GPU in a browser: gl.finish() may return at once).
     */
    measureBake() {
      const glu = this.ctx.glu, gl = this.ctx.gl;
      const spec = this.spec || this.ctx.engine.spec;
      const sync = () => { glu.framebuffer([this.cube], { face: 0 }); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, new Float32Array(4)); };
      if (this.cube) sync();
      this.key = null;
      const t0 = performance.now();
      this.configure(spec);
      this.finish();
      sync();
      return { mode: this.mode, size: this.cube?.size, ms: performance.now() - t0 };
    }

    /** the uniforms of the companion sun (uSun2*), all off when the world has none */
    companionUniforms(spec, frame, tanHalfFov) {
      const c = companion(spec), dir = c && companionDirection(spec, frame.settings || {});
      if (!c || !dir) return { uSun2On: 0, uSun2Draw: 0.0047, uSun2Px: 1, uSun2Rad: [0, 0, 0], uSun2Dir: [0, 1, 0] };
      const a = starAppearance(c, tanHalfFov, frame.height);
      return { uSun2On: 1, uSun2Draw: a.drawRadius, uSun2Px: a.pixelRadius, uSun2Rad: a.radiance, uSun2Dir: dir };
    }

    dispose() {
      this.cancel();
      for (const k of ['cube', 'pop']) if (this[k]) { this[k].dispose(); this[k] = null; }
      this.dropDetail();
      if (this.scratch) { for (const pair of this.scratch) for (const t of pair) t.dispose(); this.scratch = null; }
      this.key = null;
    }
  }

  /**
   * A companion sun (spec.star2 = {visible: true, offsetAz, offsetEl, angularRadius, temperature, intensity}; the offsets are degrees from the star): a second star in the sky, a distant partner of the
   * first, drawn as its own disc and corona.  It gives no light of its own (a companion far enough away to be a disc is a few hundredths of the star's light)
   * and casts no shadows; it keeps its place beside the star, so a star the viewer or a film moves takes it along.  Its direction, or null when there is none.
   */
  const COMPANION = { offsetAz: 70, offsetEl: -6, angularRadius: 0.0036, temperature: 3300, intensity: 0.6 };
  function companion(spec) {
    const s2 = spec.star2;
    if (!s2 || s2.visible !== true) return null;
    return { ...COMPANION, ...s2, visible: true };
  }
  function companionDirection(spec, settings = {}) {
    const c = companion(spec);
    if (!c) return null;
    const s1 = spec.star || {}, az = (settings.sunAzimuth ?? s1.azimuth ?? 48) + c.offsetAz, el = clamp((settings.sunElevation ?? s1.elevation ?? 12) + c.offsetEl, -89, 89);
    return v3.fromAzEl(az * DEG, el * DEG);
  }

  WS.render.sunAppearance = sunAppearance;
  WS.render.starAppearance = starAppearance;
  WS.render.companion = companion;
  WS.render.companionDirection = companionDirection;
  WS.render.SKY_FS = SKY_FS;
  WS.render.SUN_FS = SUN_FS;
  WS.render.CLASSIC_SKY_BAKE_FS = BAKE_FS;
  WS.render.Sky = Sky;
})();
