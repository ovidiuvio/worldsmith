// Galaxies: one 3D model, seen from inside (the Milky Way) and from outside (the other galaxies).  See docs/SKY.md (module "galaxy").
//
//   chunk "skygalaxy":  void skyGalaxyLayer(SkyRay r, inout SkyAcc a)   adds the galaxy along the ray: radiance, dust, star density and population
//                       gxMilkyWay(r, a)  the view from inside, gxOuterGalaxy(r, a)  one neighbour seen from far away,  gxDistant(r, a)  faint smudges;
//                       uGalMask selects them: 1 inside, 2 outside, 4 distant (add them up)
//   WS.render.skyModules.galaxy = { layout(ctx) }
//
// The model (variant A, "one physical 3D model, raymarched"): a galaxy is a density field in kiloparsecs: a triaxial bulge and a bar, a thin and a thick disc,
// young stars and H II knots on logarithmic spiral arms (a few arms, each with its own weight, meandering), a thin dust layer with its lanes on the inner
// edge of the arms (and along the bar), a warp, and a faint halo.  Light and dust are integrated along every ray with analytic emission / absorption per
// step (extinction reddens: red 0.85, green 1, blue 1.28), so what lies behind dust is dimmer AND redder, and the star density and the star population
// (tint, age) that the stars module reads follow from the same integral.  Inside: the observer sits at (-R0, 0, z0) in the frame of the galaxy; geometric
// steps from 2 pc outwards.  The dust that a ray meets has two parts: the smooth 3D density (layer, arms, local sheet, clouds, a Local Bubble) and a fine
// texture of the DIRECTION, one per range of distance ("screens", gxScreen), which gives filaments and clouds down to the texel without the grain that
// noise sampled along a ray gives.  On top of it, inside, the dark rift (gxRift): one complex of clouds a few hundred parsec away and off the mid plane
// that starts, forks and ends, placed where the default picture sees the band; the far lane is kept weak (seen edge on it is a ruled black line).
// Outside: the same functions, the observer D = 12 kpc / tan(size / 2) away, samples crowded round the disc plane, the arms broken into pieces with
// spurs (floc) and the bar lanes ragged.
// Distant: up to 12 smudges (elliptical, spiral, edge-on), convolved with the texel so that they do not sparkle.
// Everything is a function of the sky seed (ctx.rng): arm count, pitch, bar, where we sit, dust thickness and clumpiness, the neighbour's shape.
//
// INTENT (the "galaxy" entry of the sky intent; every key is optional, {} is the default sky: the Milky Way as a band beside the planet)
//   view        "inside" (default) | "outside" | "none"        the Milky Way from inside / a neighbour galaxy from far away / no galaxy (smudges only)
//   distant     0..12      how many distant galaxies (faint smudges); default 3 inside, 6 outside, 4 none; with 2 or more the first hangs in the default picture
//                          (about a degree across, off to a side, clear of the band and of the neighbour), the others are anywhere
//   brightness  0.3..3     (1)  scales the light of the stars of the galaxy
//   dust        0..3       (1)  the optical depth of the dust: 0 none, 1 default, 2 a rift that swallows the bulge
//   clumpy      0..2       (seed: 0.75..1.35) how lumpy the dust is (clouds and gaps against a smooth veil)
//   hii         0..5       (1)  the pink glow of the star-forming regions
//   arms        2..4       the number of spiral arms (seed)             pitch   8..35 degrees, the winding of the arms (seed: 10..22 inside, 18..32 outside)
//   bar         0..1       the strength of the bar (seed: half the galaxies have one)          bulgeSize  0.4..2  (1) the size of the bulge
//   inside only:   radius 5..11 kpc (seed 7..9.2) where we are,  height  -0.1..0.1 kpc,  inArm  -0.7..0.7 where we sit across an arm (0 in it, +-0.5 in the gap)
//                  tilt  degrees the band is turned in the default picture (seed: +-14..42),   offset  the distance of the band from the middle of the picture
//                  (tan; seed: +-0.17..0.4; 0 = through the middle),   centre  where the heart of the galaxy lies along the band (number, tan; seed +-0.62..1.15)
//                  or [x, y] a position in the picture (onScreen), the band is then drawn through it
//   outside only:  size  4..20 degrees the disc spans (seed 9.5..12.5),  incl  0..90 inclination (0 face on, 90 edge on; seed 25..70),  pa  degrees, the
//                  direction of the tilt in the picture,  at  [x, y] where it hangs in the picture (onScreen; seed: off to a side, clear of the planet)
//   development:   frame "galactic" draws the band as a flat panorama in galactic coordinates,  debug 1 no dust, 2 the transmittance, 10..13 the four
//                  dust screens,  debugDist  stop the rays at this distance (kpc)
// COSTS: ~90 vec4 of uniforms;  the bake takes a ray march of 32 .. 140 steps per texel (low .. max; up to 48 more for the rays that pass the heart of the galaxy, where the
//        step is cut to 0.3 of the distance to it), the H II knots are sampled 1 .. 3..10 times per step (one per 50 pc) but only where an arm lies near the plane;
//        the neighbour only runs where it is (0.1 % of the texels);  nothing is done per pixel.  Ultra bake of this layer: ~0.55 s, medium ~0.1 s (Apple GPU through ANGLE/Metal).
(function () {
  'use strict';
  const WS = window.WS;

  WS.glsl.skygalaxy = `
// the texel's position on the cube face: a staged bake renders into a scratch tile and defines it as gl_FragCoord + the tile origin
#ifndef SKY_PX
#define SKY_PX gl_FragCoord.xy
#endif
#include "skycosmos"

uniform int   uGalMask;      // 1 inside (the Milky Way), 2 outside (a neighbour galaxy), 4 distant smudges
uniform int   uGalDbg;
uniform float uGalDbgD;
// --- our galaxy, seen from inside
uniform uint  uGalSeed;
uniform mat3  uGalM;         // rg = d * uGalM : world direction -> direction in the frame of our galaxy (columns: to the centre, p x c, pole)
uniform vec3  uGalObs;       // the observer, kpc, in that frame (the centre is the origin)
uniform vec4  uGalDisc;      // thin disc scale length, scale height; thick disc scale length, scale height (kpc)
uniform vec4  uGalGain;      // radiance per kpc at the observer: bulge, thin disc, thick disc, young arms
uniform vec4  uGalBulge;     // scale (kpc), elongation along the bar, flattening, halo gain
uniform vec3  uGalBar;       // cos, sin of the bar angle, strength of the bar
uniform vec4  uGalArm;       // number of arms, k = dtheta / dlnR, theta0, Rin
uniform vec4  uGalArmW;      // the weight of each arm
uniform vec4  uGalArm2;      // arm width sigma (kpc at R = 8), young scale height, meander (kpc), H II amount
uniform vec4  uGalDust;      // optical depth (green) per kpc at the observer, scale height, radial scale, clumpiness
uniform vec4  uGalDust2;     // warp amplitude (kpc), arm modulation, local sheet strength, dust lane offset (kpc)
uniform vec4  uGalSheet;     // normal of the local sheet (galaxy frame), offset (kpc)
uniform vec4  uGalSheet2;    // sheet half thickness, radius, 0, 0
uniform vec4  uGalRift;      // the near dust complex (the dark rift): optical depth per kpc, longitude of its middle, half its extent in longitude, latitude of its spine
uniform vec4  uGalRift2;     // distance (kpc), depth of the complex (kpc), half width in latitude (rad), how much it forks
uniform vec4  uGalScr[4];    // the four dust screens (near .. very far): K0 cycles per rad of the coarsest octave, stretch along the pole, octave gain, contrast
uniform vec3  uGalKappa;     // relative extinction in red, green, blue
uniform vec3  uGalColOld, uGalColDisc, uGalColYoung;
// --- the neighbour galaxy, seen from outside (the same model, its own numbers)
uniform uint  uGalOSeed;
uniform mat3  uGalOM;        // rg = d * uGalOM
uniform vec3  uGalOObs;      // the observer in the frame of the neighbour (kpc)
uniform vec4  uGalOCen;      // direction of its centre (xyz), cosine of the angular radius of its bounding cylinder as seen from here
uniform vec4  uGalOLim;      // cylinder radius, half height (kpc), 0, 0
uniform vec4  uGalODisc, uGalOGain, uGalOBulge, uGalOArm, uGalOArmW, uGalOArm2, uGalODust, uGalODust2, uGalOScr;
uniform vec3  uGalOBar;
uniform vec3  uGalOColOld, uGalOColDisc, uGalOColYoung;
// --- distant galaxies: 4 vec4 each
uniform int   uGalDN;
uniform vec4  uGalD[48];     // (direction, semi-major axis rad), (major axis direction, axis ratio), (minor axis direction, type), (colour, peak radiance)

// ---- compact gradient noise: one 32-bit hash per lattice corner, 12 edge gradients ---------------------------------
uint gxHash(ivec3 c, uint s) {
  uvec3 u = uvec3(c);
  uint h = (u.x * 0x8da6b343u) ^ (u.y * 0xd8163841u) ^ (u.z * 0xcb1ab31fu) ^ s;
  h ^= h >> 16u; h *= 0x7feb352du; h ^= h >> 15u; h *= 0x846ca68bu; h ^= h >> 16u;
  return h;
}
float gxGrad(uint h, vec3 d) {
  uint k = h & 15u;
  float u = k < 8u ? d.x : d.y;
  float v = k < 4u ? d.y : ((k == 12u || k == 14u) ? d.x : d.z);
  return (((k & 1u) != 0u) ? -u : u) + (((k & 2u) != 0u) ? -v : v);
}
// ~[-1, 1]
float gxN(vec3 p, uint s) {
  vec3 i = floor(p), f = p - i;
  ivec3 c = ivec3(i);
  vec3 w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
#ifdef NOISE_LOOP
  float v[8];   // the corners in a loop (inlined at dozens of sites); the same operations and blend as written out
  for (int k = uZero; k < 8; k++) {
    ivec3 o = ivec3(k & 1, (k >> 1) & 1, k >> 2);
    v[k] = gxGrad(gxHash(c + o, s), f - vec3(o));
  }
  return mix(mix(mix(v[0], v[1], w.x), mix(v[2], v[3], w.x), w.y), mix(mix(v[4], v[5], w.x), mix(v[6], v[7], w.x), w.y), w.z);
#else
  float n000 = gxGrad(gxHash(c, s), f);
  float n100 = gxGrad(gxHash(c + ivec3(1, 0, 0), s), f - vec3(1.0, 0.0, 0.0));
  float n010 = gxGrad(gxHash(c + ivec3(0, 1, 0), s), f - vec3(0.0, 1.0, 0.0));
  float n110 = gxGrad(gxHash(c + ivec3(1, 1, 0), s), f - vec3(1.0, 1.0, 0.0));
  float n001 = gxGrad(gxHash(c + ivec3(0, 0, 1), s), f - vec3(0.0, 0.0, 1.0));
  float n101 = gxGrad(gxHash(c + ivec3(1, 0, 1), s), f - vec3(1.0, 0.0, 1.0));
  float n011 = gxGrad(gxHash(c + ivec3(0, 1, 1), s), f - vec3(0.0, 1.0, 1.0));
  float n111 = gxGrad(gxHash(c + ivec3(1, 1, 1), s), f - vec3(1.0, 1.0, 1.0));
  return mix(mix(mix(n000, n100, w.x), mix(n010, n110, w.x), w.y), mix(mix(n001, n101, w.x), mix(n011, n111, w.x), w.y), w.z);
#endif
}
const mat3 GX_ROT = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);

// ---- the model of a galaxy: the numbers of the one being drawn live in gxG ------------------------------------------------
struct GxP {
  vec4 disc, gain, bulge, arm, armW, arm2, dust, dust2;
  vec3 bar;
  vec3 colOld, colDisc, colYoung;
  float hiiH, hiiK, ridge;     // the scale height of the H II knots (kpc), their spatial frequency relative to 1, how ridged the dust is
  float floc;                  // 0 .. 1: how broken and uneven the arms are (patches, gaps and spurs)
  uint seed;
};
GxP gxG;
void gxSetInside() {
  gxG.disc = uGalDisc; gxG.gain = uGalGain; gxG.bulge = uGalBulge; gxG.arm = uGalArm; gxG.armW = uGalArmW; gxG.arm2 = uGalArm2;
  gxG.dust = uGalDust; gxG.dust2 = uGalDust2; gxG.bar = uGalBar;
  gxG.colOld = uGalColOld; gxG.colDisc = uGalColDisc; gxG.colYoung = uGalColYoung; gxG.seed = uGalSeed;
  gxG.hiiH = 0.09; gxG.hiiK = 1.6; gxG.ridge = 0.9; gxG.floc = 0.0;
}
void gxSetOutside() {
  gxG.disc = uGalODisc; gxG.gain = uGalOGain; gxG.bulge = uGalOBulge; gxG.arm = uGalOArm; gxG.armW = uGalOArmW; gxG.arm2 = uGalOArm2;
  gxG.dust = uGalODust; gxG.dust2 = uGalODust2; gxG.bar = uGalOBar;
  gxG.colOld = uGalOColOld; gxG.colDisc = uGalOColDisc; gxG.colYoung = uGalOColYoung; gxG.seed = uGalOSeed;
  gxG.hiiH = 0.05; gxG.hiiK = 1.0; gxG.ridge = 0.35; gxG.floc = 1.0;
}
const float GX_RMAX = 24.0;
const float GX_ZMAX = 4.0;
const float GX_R0 = 8.0;

// spiral arms: 0 between the arms .. 1 on the ridge; lane: the same pattern displaced to the inner edge (where the dust lies)
float gxArm(float R, float phi, vec2 xy, out float lane) {
  float sig = gxG.arm2.x * sqrt(R * 0.125 + 0.04);
  float th0 = gxG.arm.z + gxG.arm.y * log(max(R, 0.3) / gxG.arm.w);
  float cp = 1.0 / sqrt(1.0 + gxG.arm.y * gxG.arm.y);          // sin(pitch): the distance across the arm of a step along the circle
  float wob = gxG.arm2.z * gxN(vec3(xy * 0.26, 4.1), gxG.seed + 301u) + 0.5 * gxG.arm2.z * gxN(vec3(xy * 0.61, 9.7), gxG.seed + 307u);
  float off = -gxG.dust2.w * sign(gxG.arm.y);
  float sum = 0.0, sl = 0.0;
  for (int j = 0; j < 4; j++) {
    if (float(j) >= gxG.arm.x) break;
    float d = phi - (th0 + 6.2831853 * float(j) / gxG.arm.x);
    d -= 6.2831853 * floor(d / 6.2831853 + 0.5);
    float dk = R * d * cp + wob;
    float dl = dk + off;
    sum += gxG.armW[j] * exp(-0.5 * dk * dk / (sig * sig));
    sl += gxG.armW[j] * exp(-0.5 * dl * dl / (0.64 * sig * sig));
  }
  if (gxG.floc > 0.0) {
    // no real spiral is a pair of smooth ribbons: the arms come in pieces, swell and break, and spurs leave them at a shallower angle
    float n = gxN(vec3(xy * 0.55, 2.2), gxG.seed + 311u) + 0.6 * gxN(vec3(xy * 1.5, 7.3), gxG.seed + 313u);
    float patch1 = 0.2 + 1.35 * smoothstep(-0.55, 0.55, n);
    float sp = 0.0;
    float th2 = gxG.arm.z + 1.9 + gxG.arm.y * 0.5 * log(max(R, 0.3) / gxG.arm.w) + 0.9 * gxN(vec3(xy * 0.3, 5.1), gxG.seed + 317u);
    float m2 = gxG.arm.x + 1.0;
    for (int j = 0; j < 5; j++) {
      if (float(j) >= m2) break;
      float d = phi - (th2 + 6.2831853 * float(j) / m2);
      d -= 6.2831853 * floor(d / 6.2831853 + 0.5);
      float dk = R * d * cp + wob * 0.7;
      sp += exp(-0.5 * dk * dk / (0.45 * sig * sig));
    }
    sp *= smoothstep(-0.1, 0.5, gxN(vec3(xy * 0.45, 9.9), gxG.seed + 319u));
    sum = mix(sum, sum * patch1 + 0.4 * sp, gxG.floc);
    sl = mix(sl, sl * patch1 + 0.3 * sp, gxG.floc);
  }
  float fade = smoothstep(0.8 * gxG.arm.w, 1.5 * gxG.arm.w, R);
  lane = sl * fade;
  return sum * fade;
}

// ---- the fine structure of the dust: a texture of the direction (or of the position), one for every range of distance ("screen") ----
// prm: x = cycles per radian (per kpc) of the coarsest octave, y = stretch along the pole (features run along the plane), z = gain per octave, w = contrast
// fp: the angle (length) of one texel; octaves finer than ~2.5 texels fade out.  The result is ~[0, 3]: mostly small, with dense, ragged-edged clouds.
float gxScreen(vec3 d, vec4 prm, uint seed, float fp) {
  vec3 q = vec3(d.x, d.y, d.z * prm.y) * prm.x;
  float wl = 1.0 / prm.x / max(prm.y, 1.0);
  q += 0.7 * vec3(gxN(q * 0.6, seed), gxN(q * 0.6 + vec3(7.1, 3.3, 1.9), seed + 1u), gxN(q * 0.6 + vec3(2.7, 9.3, 5.1), seed + 2u));
  float fb = 0.0, rg = 0.0, amp = 0.5, prev = 1.0, norm = 0.0;
  vec3 p = q;
  for (int i = 0; i < 10; i++) {
    float w = smoothstep(1.4 * fp, 3.2 * fp, wl);
    if (w <= 0.0) break;
    float n = gxN(p, seed + 10u + uint(i)) * 1.5;
    fb += amp * w * n;
    float r1 = 1.0 - abs(n);
    r1 *= r1;
    rg += amp * w * r1 * prev;
    prev = clamp(r1 * 1.6, 0.0, 1.0);
    norm += amp;
    p = GX_ROT * p * 2.03 + 1.3; amp *= prm.z; wl *= 0.49;
  }
  fb /= norm * 0.5; rg /= norm * 0.5;
  return min(exp(prm.w * (fb - 0.2 + gxG.ridge * (rg - 0.5))), 3.0);
}

// The dark rift: one complex of dust clouds a few hundred parsec away, off the mid plane, that covers a long stretch of the band,
// wanders in latitude, swells and pinches, and forks.  Its shape lives in the directions it covers, so it is ragged at every scale.
float gxRift(vec3 x, float A, float ts) {
  if (uGalRift.x <= 0.0) return 0.0;
  float zs = (ts - uGalRift2.x) / uGalRift2.y;
  if (abs(zs) > 2.5) return 0.0;
  vec3 d = (x - uGalObs) / max(ts, 1e-4);
  float lon = atan(d.y, d.x), lat = asin(clamp(d.z, -1.0, 1.0));
  float dl = mod(lon - uGalRift.y + 3.14159265, 6.2831853) - 3.14159265;
  vec3 q = vec3(d.xy * 3.0, d.z * 7.0);
  float along = smoothstep(1.15, 0.45, abs(dl) / uGalRift.z + 0.3 * gxN(q * 0.8, gxG.seed + 601u));
  if (along <= 0.0) return 0.0;
  float spine = uGalRift.w + 0.05 * gxN(q * 0.55 + 3.0, gxG.seed + 603u) + 0.02 * gxN(q * 1.7, gxG.seed + 605u);
  float w = uGalRift2.z * clamp(1.0 + 1.4 * gxN(q * 1.1 + 7.0, gxG.seed + 607u), 0.25, 2.2);
  float warp = 0.55 * w * gxN(q * 3.1, gxG.seed + 609u) + 0.3 * w * gxN(q * 7.3, gxG.seed + 611u);
  float y = lat - spine + warp;
  // two branches where it forks
  float fork = uGalRift2.w * smoothstep(-0.2, 0.6, gxN(q * 0.45 + 11.0, gxG.seed + 613u) + 0.25 * clamp(dl * 3.0, -1.0, 1.0));
  float prof = exp(-pow(abs(y) / w, 1.5)) + 0.7 * fork * exp(-pow(abs(y - 2.4 * w) / (0.7 * w), 1.6));
  // ragged inside as well as at its edges: gaps and knots at every scale
  float knots = 0.55 + 0.9 * smoothstep(-0.35, 0.45, gxN(q * 5.2 + 1.0, gxG.seed + 615u) + 0.5 * gxN(q * 13.0, gxG.seed + 617u));
  return uGalRift.x * exp(-zs * zs) * along * prof * knots * (0.08 + 0.95 * pow(A, 1.25));
}

// optical depth per kpc (green) at x inside our galaxy; A: the dust texture of the direction at this distance
float gxDust(vec3 x, float R, float armLane, float A, float ts) {
  float zc = gxG.dust2.x * gxN(vec3(x.xy * 0.55, 3.3), gxG.seed + 3u);
  float thick = 0.5 + 1.1 * smoothstep(-0.5, 0.6, gxN(vec3(x.xy * 2.3, x.z * 0.9 + 8.0), gxG.seed + 11u));
  float hd = gxG.dust.y * (1.0 + 0.5 * max(R - GX_R0, 0.0) / 6.0) * thick;
  float dz = abs(x.z - zc) / hd;
  float layer = dz < 5.0 ? exp(-pow(dz, 1.6)) : 0.0;
  float broad = 0.03 * exp(-abs(x.z - zc) / (3.5 * gxG.dust.y));
  float rad = exp(-(R - GX_R0) / gxG.dust.z) * smoothstep(1.2, 3.8, R);
  float arm = mix(1.0, 0.25 + 1.5 * armLane, gxG.dust2.y);
  float bubble = smoothstep(0.03, 0.16, ts);
  float sheet = 0.0;
  if (gxG.dust2.z > 0.0 && ts < 2.0 * uGalSheet2.y) {
    float sz = (dot(x - uGalObs, uGalSheet.xyz) - uGalSheet.w) / uGalSheet2.x;
    if (abs(sz) < 5.0) sheet = gxG.dust2.z * exp(-pow(abs(sz), 1.6)) * exp(-0.5 * ts * ts / (uGalSheet2.y * uGalSheet2.y));
  }
  float mask = 0.12 + 0.88 * smoothstep(-0.35, 0.3, gxN(x * 1.5, gxG.seed + 21u) + 0.5 * gxN(x * 3.7, gxG.seed + 23u));
  // whole stretches of the band are thick with dust and others nearly clear (a rift that starts, forks and ends)
  float reach = smoothstep(-0.3, 0.4, gxN(vec3(x.xy * 0.42, 1.7), gxG.seed + 31u) + 0.5 * gxN(vec3(x.xy * 0.9, x.z * 2.0), gxG.seed + 33u));
  mask *= 0.25 + 1.25 * reach;
  // the far lane is weak and the near clouds are what one sees: a thin layer seen edge on from far away is only a ruled black line
  float far = mix(1.0, 0.45, smoothstep(0.8, 3.0, ts));
  float dense = (layer * rad * arm * far + sheet) * mask;
  return gxG.dust.x * bubble * (broad * rad * (0.6 + 0.4 * A) + dense * (0.03 + 3.0 * gxG.dust.w * pow(A, 1.5))) + gxRift(x, A, ts);
}

// the dust of a galaxy seen from outside: a thin layer with lanes on the inner edge of the arms, lumpy along the lane (the texture A)
float gxDustOut(vec3 x, float R, float armLane, float A) {
  float zc = gxG.dust2.x * gxN(vec3(x.xy * 0.4, 3.3), gxG.seed + 3u);
  float hd = gxG.dust.y * (1.0 + 0.35 * max(R - 4.0, 0.0) / 6.0);
  float dz = abs(x.z - zc) / hd;
  float layer = dz < 5.0 ? exp(-pow(dz, 1.6)) : 0.0;
  float rad = exp(-R / gxG.dust.z) * smoothstep(0.6, 2.8, R);
  float lane = 0.04 + armLane;
  return gxG.dust.x * layer * rad * lane * mix(1.0, A, 0.6 * gxG.dust.w);
}

// H II regions and young clusters: knots (without the arms), a threshold of two noises (so no cell can cut a knot), in complexes, in a thin layer;
// what is finer than the spacing ds of the samples fades out.  gxEmit averages several of these over each step of the march (a thresholded noise
// that is sampled once per step, at a jitter that is the same pattern for every texel, shows that pattern as a hatching)
float gxHiiS(vec3 x, float ds, float ts) {
  float zf = exp(-abs(x.z) / gxG.hiiH);
  if (zf < 0.002) return 0.0;
  float clus = gxN(x * (0.8 * gxG.hiiK), gxG.seed + 411u);
  float kA = gxN(x * (1.7 * gxG.hiiK), gxG.seed + 401u) * (1.0 - smoothstep(0.25, 0.7, ds));
  float kB = gxN(x * (4.5 * gxG.hiiK), gxG.seed + 409u) * (1.0 - smoothstep(0.08, 0.25, ds));
  float hA = pow(smoothstep(0.55, 1.9, 1.7 * kA + 0.8 * clus + 0.2), 2.5);
  float hB = pow(smoothstep(0.55, 1.9, 1.7 * kB + 0.8 * clus + 0.2), 2.5);
  return (3.0 * hA + 1.5 * hB) * zf * smoothstep(0.5, 1.6, ts);
}

// clumps of young stars: complexes (1.5 kpc), clouds (0.5 kpc), clusters (0.2 kpc); what is finer than a step averages out
float gxClump(vec3 x, float ds) {
  float n = 0.6 * gxN(x * 0.7, gxG.seed + 501u) + 0.4 * gxN(x * 2.1, gxG.seed + 503u) * (1.0 - smoothstep(0.25, 0.7, ds))
          + 0.25 * gxN(x * 5.5, gxG.seed + 505u) * (1.0 - smoothstep(0.08, 0.25, ds));
  return 0.3 + exp(2.4 * n - 0.3);
}

// the light a galaxy sends out at x (per kpc): colour;  nS: the number of stars (relative), yS: how many of them are young, lane: where the dust lanes are
// ds: the footprint (kpc) for the level of detail;  lat: the size of a texel across the ray (kpc);  tsFade: the distance of the sample (1e3: no fade near the
// observer);  the step of the march runs from ts0 along rd (from ro) for dsStep (kpc), jh is a jitter in [0, 1) that differs from step to step, nsMax the most
// samples the H II knots get in the step
vec3 gxEmit(vec3 x, float R, float phi, float ds, float lat, float tsFade, vec3 ro, vec3 rd, float ts0, float dsStep, float jh, int nsMax,
            out float nS, out float yS, out float lane) {
  float az = sqrt(x.z * x.z + 0.0009);
  vec2 bq = vec2(gxG.bar.x * x.x + gxG.bar.y * x.y, -gxG.bar.y * x.x + gxG.bar.x * x.y);
  vec3 bv = vec3(bq.x / (gxG.bulge.x * gxG.bulge.y), bq.y / gxG.bulge.x, x.z / (gxG.bulge.x * gxG.bulge.z));
  float m = sqrt(dot(bv, bv) + 0.0016);
  float jb = gxG.gain.x / (m * (1.0 + m) * (1.0 + m) * (1.0 + m));
  if (gxG.bulge.w > 0.0) { float mh = length(x) * 0.4; jb += gxG.bulge.w / ((1.0 + mh * mh) * sqrt(1.0 + mh * mh) * (1.0 + mh * mh)); }
  float jbar = 0.0;
  if (gxG.bar.z > 0.0) {         // the bar: a flat, elongated ridge of old stars, as long as 5 bulge radii
    float lb = 5.0 * gxG.bulge.x;
    jbar = gxG.gain.x * 1.8 * gxG.bar.z * exp(-pow(abs(bq.x) / lb, 3.0) - 0.5 * bq.y * bq.y / (0.05 * lb * lb) - az / 0.3);
  }
  float inner = smoothstep(0.4, 2.2, R);
  float jd = gxG.gain.y * exp(-(R - GX_R0) / gxG.disc.x - az / gxG.disc.y) * inner;
  float jt = gxG.gain.z * exp(-(R - GX_R0) / gxG.disc.z - az / gxG.disc.w) * inner;
  float arm = gxArm(R, phi, x.xy, lane);
  if (gxG.bar.z > 0.0) {         // the dust lanes of a bar lie on its leading edges and curve out into the arms
    float lb2 = 5.0 * gxG.bulge.x;
    float t = abs(bq.x) / lb2;
    // (ragged, one side much fainter than the other, never two matching bars)
    float yl = -sign(gxG.arm.y) * sign(bq.x) * lb2 * (0.07 + 0.24 * t * t) + 0.3 * gxN(vec3(bq.x * 1.3, sign(bq.x) * 3.0, 0.7), gxG.seed + 321u);
    float ragged = max(gxN(x * 2.4, gxG.seed + 323u) + 0.6 * gxN(x * 5.5, gxG.seed + 325u) + 0.45, 0.0);
    float side = (bq.x > 0.0) == ((gxG.seed & 1u) == 0u) ? 0.6 : 0.25;
    lane += gxG.bar.z * side * ragged * exp(-0.5 * (bq.y - yl) * (bq.y - yl) / 0.035) * smoothstep(0.05, 0.4, t) * (1.0 - smoothstep(0.7, 1.5, t));
  }
  float ja = gxG.gain.w * arm * gxClump(x, ds) * exp(-(R - GX_R0) / 4.5 - az / gxG.arm2.y);
  // the H II knots: a stratified average over the step, one sample at a random place in each part of it, one every ~50 pc
  float hs = 0.0;
  if (arm * arm * exp(-max(abs(x.z) - dsStep * abs(rd.z), 0.0) / gxG.hiiH) > 0.003 && gxG.arm2.w > 0.0) {
    int ns = clamp(int(ceil(dsStep / 0.05)), 1, nsMax);
    float dss = dsStep / float(ns);
    for (int k = 0; k < 12; k++) {
      if (k >= ns) break;
      float tk = ts0 + dsStep * ((float(k) + jh) / float(ns));
      hs += gxHiiS(ro + rd * tk, max(dss, lat), tsFade >= 1e3 ? 1e3 : tk);
    }
    hs /= float(ns);
  }
  float hii = hs * gxG.arm2.w * 10.0 * arm * arm * gxG.gain.w * 9.0 * exp(-(R - GX_R0) / 5.0);
  nS = jb * 0.1 + jbar * 0.2 + jd + jt * 0.5 + ja * 1.4;
  yS = ja + hii * 0.5;
  return (jb + jbar) * gxG.colOld + jd * gxG.colDisc + jt * gxG.colOld * vec3(1.0, 0.92, 0.82) + ja * gxG.colYoung + hii * vec3(1.0, 0.36, 0.46);
}

// ---- the Milky Way: a ray from the observer through our galaxy ------------------------------------------------------------
void gxMilkyWay(SkyRay r, inout SkyAcc a) {
  gxSetInside();
  vec3 rd = r.d * uGalM;
  vec3 ro = uGalObs;
  // the textures of the dust, one for each range of distance
  vec4 scr;
  for (int k = 0; k < 4; k++) scr[k] = gxScreen(rd, uGalScr[k], uGalSeed + 1000u * uint(k + 1), r.fp);
  if (uGalDbg >= 10) { a.L = vec3(0.3 * scr[uGalDbg - 10]); return; }
  // the end of the galaxy along the ray: a cylinder
  float tz = 1e9;
  if (rd.z > 1e-5) tz = (GX_ZMAX - ro.z) / rd.z; else if (rd.z < -1e-5) tz = (-GX_ZMAX - ro.z) / rd.z;
  float qa = dot(rd.xy, rd.xy), tr = 1e9;
  if (qa > 1e-9) { float qb = dot(ro.xy, rd.xy), qc = dot(ro.xy, ro.xy) - GX_RMAX * GX_RMAX; tr = (-qb + sqrt(max(qb * qb - qa * qc, 0.0))) / qa; }
  float tEnd = min(tz, tr);
  if (uGalDbgD > 0.0) tEnd = min(tEnd, uGalDbgD);
  // geometric steps: the first one is t0, each is c longer than the one before; N is the most we take
  int N = uQuality == 0 ? 32 : (uQuality == 1 ? 48 : (uQuality == 2 ? 72 : (uQuality == 3 ? 100 : 140)));
  float t0 = uQuality == 0 ? 0.006 : (uQuality == 1 ? 0.004 : (uQuality == 2 ? 0.003 : (uQuality == 3 ? 0.0025 : 0.002)));
  float c = uQuality == 0 ? 0.20 : (uQuality == 1 ? 0.14 : (uQuality == 2 ? 0.10 : (uQuality == 3 ? 0.075 : 0.055)));
  float jit = fract(dot(SKY_PX + float(uFace) * 37.0, vec2(0.7548776662, 0.5698402910)));
  vec3 E = vec3(0.0), T = vec3(1.0);
  float dens = 0.0, ageW = 0.0, wSum = 0.0;
  vec3 tintW = vec3(0.0);
  int nsMax = uQuality == 0 ? 3 : (uQuality == 1 ? 4 : (uQuality == 2 ? 6 : (uQuality == 3 ? 8 : 10)));      // samples of the H II knots in a step
  float tA = 0.0;
  for (int i = 0; i < N + 48; i++) {         // 48 more steps for the rays that pass the heart of the galaxy
    if (tA >= tEnd) break;
    // the step grows with the distance (t0 + c tA is the geometric progression), but near the heart the light changes on the scale of the distance to it
    float ds = min(min(t0 + c * tA, 0.3 * max(length(ro + rd * tA), 0.03)), tEnd - tA);
    float ts = tA + ds * jit;
    float ts0 = tA;
    tA += ds;
    vec3 x = ro + rd * ts;
    float R = length(x.xy);
    float phi = atan(x.y, x.x);
    float nS, yS, lane;
    float jh = float(gxHash(ivec3(int(SKY_PX.x), int(SKY_PX.y), uFace * 512 + i), uGalSeed + 91u) >> 8u) * (1.0 / 16777216.0);
    vec3 em = gxEmit(x, R, phi, ds, ts * r.fp, ts, ro, rd, ts0, ds, jh, nsMax, nS, yS, lane);
    // --- dust: the physical density times the texture of this range of distance
    float rho = 0.0;
    if (uGalDbg != 1) {
      float u = clamp(log(ts / 0.12) / 1.08, 0.0, 2.999);
      int i0 = int(u);
      float A = mix(scr[i0], scr[i0 + 1], u - float(i0));
      rho = gxDust(x, R, lane, A, ts);
    }
    vec3 tau = uGalKappa * (rho * ds);
    vec3 Ts = exp(-tau);
    vec3 f = mix(1.0 - 0.5 * tau, (1.0 - Ts) / max(tau, vec3(1e-6)), step(vec3(1e-3), tau));
    E += T * em * (ds * f);
    // resolved stars: near ones count most
    float wst = exp(-ts / 1.4) * ds;
    float Tm = dot(T, vec3(0.3333333));
    dens += Tm * nS * wst;
    ageW += Tm * wst * nS * clamp(0.1 + 0.9 * yS / max(nS, 1e-6), 0.0, 1.0);
    wSum += Tm * nS * wst;
    tintW += T * nS * wst;
    T *= Ts;
    if (T.r < 0.002) break;
  }
  vec3 tint = tintW / max(dot(tintW, vec3(0.3333333)), 1e-9);
  a.L = a.L * T + E;
  a.dens = a.dens * dot(T, vec3(0.3333333)) + dens * 400.0;
  // (with the galaxy's light at 0 it has no stars to take a colour from: the stars keep their plain one, or they would all be black)
  if (wSum > 0.0) a.pop = vec4(clamp(tint / max(tint.r, max(tint.g, tint.b)), 0.0, 1.0), clamp(ageW / max(wSum, 1e-9), 0.0, 1.0));
  if (uGalDbg == 2) { a.L = vec3(0.2) * (T.r + T.g + T.b) / 3.0; }
}

// ---- a neighbour galaxy: the same model, seen from far away ---------------------------------------------------------------
void gxOuterGalaxy(SkyRay r, inout SkyAcc a) {
  if (dot(r.d, uGalOCen.xyz) < uGalOCen.w) return;
  gxSetOutside();
  vec3 rd = r.d * uGalOM;
  vec3 ro = uGalOObs;
  float Rm = uGalOLim.x, Zm = uGalOLim.y;
  // the part of the ray inside the bounding cylinder
  float t0 = -1e9, t1 = 1e9;
  if (abs(rd.z) > 1e-6) { float ta = (-Zm - ro.z) / rd.z, tb = (Zm - ro.z) / rd.z; t0 = min(ta, tb); t1 = max(ta, tb); }
  else if (abs(ro.z) > Zm) return;
  float qa = dot(rd.xy, rd.xy);
  if (qa > 1e-9) {
    float qb = dot(ro.xy, rd.xy), qc = dot(ro.xy, ro.xy) - Rm * Rm, dsc = qb * qb - qa * qc;
    if (dsc < 0.0) return;
    float sq = sqrt(dsc);
    t0 = max(t0, (-qb - sq) / qa); t1 = min(t1, (-qb + sq) / qa);
  } else if (dot(ro.xy, ro.xy) > Rm * Rm) return;
  if (t1 <= t0) return;
  // the samples crowd round the plane of the disc, where everything is: t = tc + tau tan(angle), the angle uniform
  float tc = abs(rd.z) > 1e-4 ? -ro.z / rd.z : 0.5 * (t0 + t1);
  float tau = max(0.5 * (0.05 + gxG.dust.y * 3.0) / max(abs(rd.z), 0.02), 0.05);
  float a0 = atan((t0 - tc) / tau), a1 = atan((t1 - tc) / tau);
  int N = uQuality == 0 ? 96 : (uQuality == 1 ? 160 : (uQuality == 2 ? 224 : (uQuality == 3 ? 320 : 480)));
  float jit = fract(dot(SKY_PX + float(uFace) * 37.0, vec2(0.7548776662, 0.5698402910)));
  float foot = length(ro) * r.fp * 0.8;       // the size of a texel at the galaxy, kpc
  vec3 E = vec3(0.0), T = vec3(1.0);
  float tPrev = t0;
  for (int i = 0; i < N; i++) {
    float tn = tc + tau * tan(mix(a0, a1, (float(i) + 1.0) / float(N)));
    float ds = tn - tPrev;
    float ts = tPrev + ds * jit;
    float ts0 = tPrev;
    tPrev = tn;
    vec3 x = ro + rd * ts;
    float R = length(x.xy);
    if (R > Rm) continue;
    float phi = atan(x.y, x.x);
    float nS, yS, lane;
    float jh = float(gxHash(ivec3(int(SKY_PX.x), int(SKY_PX.y), uFace * 512 + i), uGalOSeed + 91u) >> 8u) * (1.0 / 16777216.0);
    vec3 em = gxEmit(x, R, phi, max(ds, foot), foot, 1e3, ro, rd, ts0, ds, jh, 4, nS, yS, lane);
    float rho = 0.0;
    if (uGalDbg != 1) {
      float A = gxScreen(x, uGalOScr, gxG.seed + 77u, max(foot, 0.5 * ds));
      rho = gxDustOut(x, R, lane, A);
    }
    vec3 tau3 = uGalKappa * (rho * ds);
    vec3 Ts = exp(-tau3);
    vec3 f = mix(1.0 - 0.5 * tau3, (1.0 - Ts) / max(tau3, vec3(1e-6)), step(vec3(1e-3), tau3));
    E += T * em * (ds * f);
    T *= Ts;
    if (max(T.r, max(T.g, T.b)) < 0.003) break;
  }
  a.L = a.L * T + E;
  if (uGalDbg == 2) a.L = vec3(0.2) * (T.r + T.g + T.b) / 3.0;
}

// ---- distant galaxies: faint smudges, convolved with the texel so that they do not sparkle ---------------------------------
void gxDistant(SkyRay r, inout SkyAcc a) {
  vec3 E = vec3(0.0);
  float b = 0.6 * r.fp;
  for (int i = 0; i < 12; i++) {
    if (i >= uGalDN) break;
    vec4 g0 = uGalD[i * 4], g1 = uGalD[i * 4 + 1], g2 = uGalD[i * 4 + 2], g3 = uGalD[i * 4 + 3];
    float cd = dot(r.d, g0.xyz);
    if (cd < 0.9) continue;
    float ru = sqrt(g0.w * g0.w + b * b), rv = sqrt(g0.w * g0.w * g1.w * g1.w + b * b);
    vec3 q = r.d - g0.xyz * cd;
    float u = dot(q, g1.xyz) / ru, v = dot(q, g2.xyz) / rv;
    float s2 = u * u + v * v;
    if (s2 > 64.0) continue;
    float s = sqrt(s2);
    float prof;
    if (g2.w < 0.5) prof = pow(1.0 + 3.0 * s2, -1.35);                                                // elliptical: a soft, wide envelope
    else if (g2.w < 1.5) {                                                                              // spiral: a disc with two arms and a small bulge
      float th = atan(v, u);
      float armz = 1.0 + 0.7 * cos(2.0 * th - 4.5 * log(s + 0.08) + 6.0 * g2.w) * smoothstep(0.2, 0.7, s) * smoothstep(2.5, 5.0, g0.w / b);
      prof = 0.65 * exp(-2.2 * s) * armz + 0.5 * pow(1.0 + 40.0 * s2, -1.2);
    }
    else prof = (0.75 * exp(-2.0 * abs(u)) + 0.5 * pow(1.0 + 30.0 * u * u, -1.2)) * exp(-0.5 * v * v * 6.0)   // edge-on: a thin disc ...
         * (1.0 - 0.6 * exp(-0.5 * v * v / 0.004) * smoothstep(0.5, 4.0, g0.w / b) * smoothstep(0.0, 0.6, abs(u)));  // ... with a dust lane
    float amp = (g0.w * g0.w * g1.w) / (ru * rv);
    E += prof * amp * g3.w * g3.xyz;
  }
  a.L += E;
}

void skyGalaxyLayer(SkyRay r, inout SkyAcc a) {
  if ((uGalMask & 4) != 0) gxDistant(r, a);
  if ((uGalMask & 2) != 0) gxOuterGalaxy(r, a);
  if ((uGalMask & 1) != 0) gxMilkyWay(r, a);
}
`;

  const DEG = Math.PI / 180;
  const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  /** where the band lies in the default picture: returns the world direction of the galactic centre and the pole of the band */
  function compose(view, I, rng) {
    const { v3 } = WS.core.math;
    const r = rng.fork('compose');
    const sg1 = r.chance(0.5) ? 1 : -1, sg2 = r.chance(0.5) ? 1 : -1, sg3 = r.chance(0.5) ? 1 : -1, flip = r.chance(0.5);
    const dTilt = r.range(14, 42) * DEG, dOff = r.range(0.17, 0.4), dCen = r.range(0.62, 1.15);
    const tilt = I.tilt !== undefined ? num(I.tilt, 0) * DEG : sg1 * dTilt;
    const u = v3.normalize(v3.add(v3.scale(view.right, Math.cos(tilt)), v3.scale(view.up, Math.sin(tilt))));
    let centre, pole;
    if (Array.isArray(I.centre) && I.centre.length >= 2) {
      centre = view.onScreen(I.centre[0], I.centre[1]);
      const t = v3.normalize(v3.sub(u, v3.scale(centre, v3.dot(u, centre))));
      pole = v3.normalize(v3.cross(centre, t));
    } else {
      const delta = I.offset !== undefined ? num(I.offset, 0) : sg2 * dOff;
      const sc = typeof I.centre === 'number' ? I.centre : sg3 * dCen;
      // nIn: the unit vector of the picture plane perpendicular to the band; m: the point of the band nearest to the middle of the picture
      const nIn = v3.add(v3.scale(view.right, -Math.sin(tilt)), v3.scale(view.up, Math.cos(tilt)));
      const m = v3.normalize(v3.add(view.fwd, v3.scale(nIn, delta)));
      pole = v3.normalize(v3.cross(u, m));
      const psi = Math.atan2(sc, Math.sqrt(1 + delta * delta));
      centre = v3.normalize(v3.add(v3.scale(m, Math.cos(psi)), v3.scale(u, Math.sin(psi))));
    }
    if (flip) pole = v3.scale(pole, -1);
    if (I.frame === 'galactic') { pole = [0, 1, 0]; centre = [0, 0, -1]; }     // development: the panorama shows the galaxy in its own coordinates
    return { centre, pole };
  }

  /** the distant galaxies: smudges (direction, size, shape, colour) */
  function distant(ctx, I, view, pole, avoidSx) {
    const { v3 } = WS.core.math;
    const n = clamp(Math.round(num(I.distant, view === 'inside' ? 3 : view === 'outside' ? 6 : 4)), 0, 12);
    const rng = ctx.rng.fork('distant');
    const out = [];
    for (let i = 0; i < n; i++) {
      let dir;
      if (i === 0 && n >= 2) {          // one of them in the picture of the default view: off to a side, clear of the planet, of the neighbour and of the band
        let sx = rng.chance(0.5) ? 1 : -1, sy = rng.chance(0.5) ? 1 : -1;
        const ax = rng.range(0.36, 0.52), ay = rng.range(0.05, 0.2);
        if (avoidSx) sx = -avoidSx;
        if (view === 'inside') {
          const offBand = (s) => Math.abs(v3.dot(ctx.view.onScreen(sx * ax, s * ay), pole));      // 1 at the pole of the band, 0 in its plane
          sy = offBand(1) >= offBand(-1) ? 1 : -1;
        }
        dir = ctx.view.onScreen(sx * ax, sy * ay);
      } else {
        dir = rng.unitVector();
        for (let k = 0; k < 40 && view === 'inside' && Math.abs(v3.dot(dir, pole)) < 0.3; k++) dir = rng.unitVector();     // not in the band
      }
      const t1 = v3.perp(dir);
      const pa = rng.range(0, Math.PI);
      const e1 = v3.add(v3.scale(t1, Math.cos(pa)), v3.scale(v3.cross(dir, t1), Math.sin(pa)));
      const e2 = v3.cross(dir, e1);
      const kind = rng.weighted([[0, 3], [1, 4], [2, 2]]);
      const big = i === 0 ? 2.4 : 1;
      const size = rng.range(0.16, 0.5) * big * DEG;                  // the semi-major axis of the visible disc
      const q = kind === 0 ? rng.range(0.45, 1) : kind === 1 ? rng.range(0.35, 0.95) : rng.range(0.1, 0.22);
      const col = kind === 0 ? [1.0, 0.86, 0.68] : kind === 1 ? [0.9, 0.92, 1.0] : [1.0, 0.9, 0.78];
      const peak = rng.range(0.014, 0.045) * (i === 0 ? 2.2 : 1);          // the one in the picture is the one to see: ~1 degree, a few times brighter
      out.push(dir[0], dir[1], dir[2], size, e1[0], e1[1], e1[2], q, e2[0], e2[1], e2[2], kind, col[0], col[1], col[2], peak);
    }
    while (out.length < 192) out.push(0);                // the whole array, always (a uniform with no array is a GL error)
    return { n, data: out };
  }

  /** the numbers of a model galaxy (shared by the Milky Way and the neighbour) */
  function model(pr, I, outside) {
    const nArms = clamp(Math.round(num(I.arms, pr.weighted(outside ? [[2, 4], [3, 2], [4, 3]] : [[2, 3], [3, 2], [4, 4]]))), 1, 4);
    const pitch = clamp(num(I.pitch, outside ? pr.range(18, 32) : pr.range(10, 22)), 4, 60) * DEG;
    const spin = pr.chance(0.5) ? 1 : -1;
    const Rin = outside ? 3.8 : 2.8;
    const k = spin / Math.tan(pitch);
    const armW = [0, 0, 0, 0].map((_, j) => (j < nArms ? pr.range(outside ? 0.35 : 0.6, 1.0) : 0));
    const bar = num(I.bar, pr.chance(0.7) ? pr.range(0.5, 1) : pr.range(0, 0.25));
    const barAng = pr.range(18, 48) * DEG * (pr.chance(0.5) ? 1 : -1);
    const rb = num(I.bulgeSize, 1) * pr.range(0.5, 0.85);
    return { nArms, k, Rin, armW, bar, barAng, rb };
  }

  WS.render.skyModules = WS.render.skyModules || {};
  WS.render.skyModules.galaxy = {
    /** ctx: {spec, rng, intent, view, quality, shared, description}  ->  {uniforms, key, cost?} */
    layout(ctx) {
      const { v3 } = WS.core.math;
      const I = ctx.intent || {};
      const rng = ctx.rng;
      const view = I.view === 'outside' ? 'outside' : I.view === 'none' ? 'none' : 'inside';
      const { centre, pole } = compose(ctx.view, I, rng);
      if (view === 'inside' && ctx.shared) ctx.shared.band = { pole };      // where the Milky Way runs, for the modules that keep clear of it
      const side = v3.cross(pole, centre);
      const M = [centre[0], centre[1], centre[2], side[0], side[1], side[2], pole[0], pole[1], pole[2]];
      const pr = rng.fork('params');
      const R0 = num(I.radius, pr.range(7.0, 9.2));
      const z0 = num(I.height, pr.range(-0.01, 0.04));
      const m = model(pr, I, false);
      const inArm = num(I.inArm, pr.range(-0.7, 0.7));
      const theta0 = Math.PI - inArm * Math.PI / m.nArms - m.k * Math.log(R0 / m.Rin);
      const dust = Math.max(0, num(I.dust, 1));
      const gain = Math.max(0, num(I.brightness, 1));
      const sheetAz = pr.range(0, Math.PI * 2), sheetTilt = pr.range(8, 22) * DEG;
      const sheetN = [Math.sin(sheetTilt) * Math.cos(sheetAz), Math.sin(sheetTilt) * Math.sin(sheetAz), Math.cos(sheetTilt)];
      // the neighbour (outside only): its numbers and its side of the picture are drawn first, so that the distant galaxy of the picture keeps clear of it
      let nb = null;
      if (view === 'outside') {
        const nr = rng.fork('neighbour');
        const mo = model(nr, I, true);
        nb = { nr, mo, sx: nr.chance(0.5) ? 1 : -1, sy: nr.chance(0.5) ? 1 : -1 };
      }
      const dist = distant(ctx, I, view, pole, nb ? (Array.isArray(I.at) ? Math.sign(num(I.at[0], 0)) : nb.sx) : 0);
      // the dark rift: a stretch of the band that shows in the default picture, its spine a little off the mid plane
      const rr = rng.fork('rift');
      const lonView = Math.atan2(v3.dot(ctx.view.fwd, side), v3.dot(ctx.view.fwd, centre));
      const rift = [3.2 * dust * rr.range(0.7, 1.3), lonView + rr.range(-0.7, 0.7), rr.range(0.7, 1.5), rr.range(-0.035, 0.035)];
      const rift2 = [rr.range(0.45, 0.8), rr.range(0.07, 0.12), rr.range(0.032, 0.065), rr.range(0.4, 1.0)];
      const u = {
        uGalMask: (view === 'inside' ? 1 : view === 'outside' ? 2 : 0) | (dist.n ? 4 : 0),
        uGalSeed: ctx.rng.fork('noise').int(1, 0x3fffffff) >>> 0,
        uGalDbg: num(I.debug, 0),
        uGalDbgD: num(I.debugDist, 0),
        uGalM: M,
        uGalObs: [-R0, 0, z0],
        uGalDisc: [pr.range(2.3, 3.2), pr.range(0.28, 0.42), pr.range(2.0, 2.6), pr.range(0.8, 1.0)],
        uGalGain: [0.62 * gain, 0.006 * gain, 0.0005 * gain, 0.022 * gain],
        uGalBulge: [m.rb, 1 + 1.1 * m.bar, 0.7 - 0.15 * m.bar, 0],
        uGalBar: [Math.cos(m.barAng), Math.sin(m.barAng), 0],
        uGalArm: [m.nArms, m.k, theta0, m.Rin],
        uGalArmW: m.armW,
        uGalArm2: [pr.range(0.45, 0.7), pr.range(0.09, 0.14), pr.range(0.25, 0.5), num(I.hii, 1) * 0.9],
        uGalDust: [0.22 * dust * pr.range(0.8, 1.25), pr.range(0.065, 0.1), pr.range(3.5, 5.0), num(I.clumpy, pr.range(0.75, 1.35))],
        uGalDust2: [pr.range(0.015, 0.05), 0.6, 0.9 * dust, pr.range(0.15, 0.35)],
        uGalSheet: [sheetN[0], sheetN[1], sheetN[2], pr.range(-0.03, 0.03)],
        uGalSheet2: [pr.range(0.05, 0.09), pr.range(0.5, 1.0), 0, 0],
        uGalRift: rift, uGalRift2: rift2,
        uGalScr: [1.6, 1.2, 0.62, 2.4, 5.0, 1.65, 0.6, 2.1, 16.0, 1.9, 0.66, 1.45, 48.0, 1.8, 0.62, 1.05],     // stretched a little along the plane (dust lies in lanes; more would look combed)
        uGalKappa: [0.9, 1.0, 1.18],      // dust reddens a little less: the warm haze behind the world read as beige smoke
        uGalColOld: [1.0, 0.82, 0.62],      // old stars: less orange, for the same reason
        uGalColDisc: [0.84, 0.89, 1.0],
        uGalColYoung: [0.45, 0.65, 1.0],
        uGalDN: dist.n,
        uGalD: dist.data,
      };
      // ---- the neighbour, seen from outside
      if (view === 'outside') {
        const { nr, mo, sx, sy } = nb;
        const pos = Array.isArray(I.at) ? I.at : [sx * nr.range(0.41, 0.45), sy * nr.range(0.0, 0.12)];
        const e = ctx.view.onScreen(pos[0], pos[1]);
        const sizeDeg = clamp(num(I.size, nr.range(9.5, 12.5)), 1.5, 60);                   // the angular diameter of its disc
        const incl = clamp(num(I.incl, nr.range(25, 70)), 0, 90) * DEG;
        const pa = num(I.pa, nr.range(0, 360)) * DEG;
        const D = 12 / Math.tan(0.5 * sizeDeg * DEG);                   // kpc: its disc has a radius of ~12 kpc
        const p1 = v3.normalize(v3.cross(e, ctx.view.up)), p2 = v3.cross(e, p1);
        const uper = v3.add(v3.scale(p1, Math.cos(pa)), v3.scale(p2, Math.sin(pa)));
        const look = v3.scale(e, -1);                                    // from the galaxy to us
        const ez = v3.normalize(v3.add(v3.scale(look, Math.cos(incl)), v3.scale(uper, Math.sin(incl))));
        let ex = v3.cross(look, ez);
        if (v3.len(ex) < 1e-4) ex = v3.cross(uper, ez);
        ex = v3.normalize(ex);
        const ey = v3.cross(ez, ex);
        const oObs = [D * v3.dot(look, ex), D * v3.dot(look, ey), D * v3.dot(look, ez)];
        const cylR = 18, cylZ = 2.5;
        const angR = Math.atan(Math.hypot(cylR, cylZ) / D) * 1.15;
        const brightness = Math.max(0, num(I.brightness, 1));
        Object.assign(u, {
          uGalOSeed: nr.fork('noise').int(1, 0x3fffffff) >>> 0,
          uGalOM: [ex[0], ex[1], ex[2], ey[0], ey[1], ey[2], ez[0], ez[1], ez[2]],
          uGalOObs: oObs,
          uGalOCen: [e[0], e[1], e[2], Math.cos(angR)],
          uGalOLim: [cylR, cylZ, 0, 0],
          uGalODisc: [nr.range(3.4, 4.6), nr.range(0.28, 0.38), 2.4, 0.9],
          uGalOGain: [0.085 * brightness, 0.014 * brightness, 0.004 * brightness, 0.2 * brightness],
          uGalOBulge: [mo.rb * 1.2, 1 + 1.1 * mo.bar, 0.75 - 0.2 * mo.bar, 0.0015 * brightness],
          uGalOBar: [Math.cos(mo.barAng), Math.sin(mo.barAng), mo.bar],
          uGalOArm: [mo.nArms, mo.k, mo.barAng + nr.range(-0.3, 0.3), mo.Rin],
          uGalOArmW: mo.armW,
          uGalOArm2: [nr.range(0.55, 0.95), nr.range(0.08, 0.12), nr.range(0.8, 1.5), num(I.hii, 1) * 0.08],
          uGalODust: [45.0 * dust, 0.09, 6.0, num(I.clumpy, 1)],
          uGalODust2: [0.02, 0.85, 0, 0.75],
          uGalOScr: [1 / 1.4, 1.4, 0.58, 1.8],
          uGalOColOld: [1.0, 0.76, 0.5],
          uGalOColDisc: [1.0, 0.9, 0.74],
          uGalOColYoung: [0.5, 0.68, 1.0],
        });
      }
      return { uniforms: u, key: [view, ...Object.values(u).map((v) => (typeof v === 'number' ? +v.toFixed(5) : Array.isArray(v) ? v.map((x) => +x.toFixed(5)) : v))], cost: 5 };
    },
  };
})();
