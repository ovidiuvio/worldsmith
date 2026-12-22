// Close range material detail (second round, merged into the current project).  Registers the GLSL chunk
// 'terra-closeup', used by the surface pass.  Two weights drive it: k (close range, as before) and km (the middle
// distance layer, which still works at the default orbit distance).  WS.closeR2 switches the second round parts on
// and off one by one (all on by default).
//
// Everything here is analytic, lives below the baked texel (about 2 mrad at High) and fades in with the pixel
// footprint: it is exactly absent at the default orbit distance.  Each frequency band carries its own anti-alias
// weight (cycles per pixel), so nothing shimmers and grazing views stay calm.
//
// Building blocks
//   cPhasor   oriented, phase normalised stripe noise (crests fork and end like real gullies and dunes)
//   cErosion  up to five octaves of it, each running down the slope left by the coarser ones (dendritic ridges, washes)
//   cFbm      value fbm with analytic gradient (mesa outlines, unit boundaries)
// The octave cap and the number of crater classes follow the quality tier: the layer is off on Low, coarser and
// cheaper on Medium and High, and complete on Ultra and Max.  The barren airless path is unchanged.
(function () {
  'use strict';
  const WS = window.WS;

  WS.glsl['terra-closeup'] = `
uniform float uClose;            // strength (0: off)
uniform int uCloseOct;           // octave cap of the tier (0: off, 4: medium, 6: high and above)
uniform int uCloseRayCraters;    // ray-crater classes kept by the tier (0..3)
uniform int uCloseCraters;       // crater-bowl classes kept by the tier (0..3)
uniform vec3 uCloseRock, uCloseSand, uCloseSnow;
uniform vec3 uCloseStain;         // factor on the ice inside fractures and troughs (rust by default)
uniform vec4 uCloseR2;           // x middle distance layer, y wind dunes, z rock and drainage colour, w extras
uniform int uCloseKind;          // 0 weathered land, 1 airless regolith, 2 ice shell, 3 volcanic, 4 snowfields
uniform vec3 uCloseBeds[5];      // colours of the rock formations
uniform vec4 uCloseGeo;          // x height units to slope, y bedding strength, z formations per height unit, w sandiness of the world
uniform float uCloseSalt;        // evaporite flats around standing water (water and brine worlds)
uniform vec4 uCloseDunes;        // from the world's dune settings: x amount, y size, z lean toward linear dunes, w toward star dunes

// -------------------------------------------------------------------------------------------- R2 softening knobs
// Each keeps its detail layer and only tunes how it reads; every strength carries a one-line comment for tuning.
const float R2_MORAINE = 0.2;           // glacier moraine banding (was 0.65 of bare rock: read as hairs on snow)
// crevasses: faint blue-grey, broken and short, confined to steep glacier ground
const float R2_CREV_TINT_R = 0.76;     // crevasse tint red channel (was 0.58): blue-grey rather than dark
const float R2_CREV_TINT_G = 0.86;     // crevasse tint green channel (was 0.74)
const float R2_CREV_TINT_B = 0.97;     // crevasse tint blue channel (was 0.90)
const float R2_CREV_STRENGTH = 0.22;   // crevasse colour contrast (was 0.35)
const float R2_CREV_START = 0.90;      // crevasse phase threshold (was 0.80): shorter strokes
const float R2_CREV_BREAK_LO = -0.02;  // low edge of the patch gate that breaks crevasses into segments (new)
const float R2_CREV_BREAK_HI = 0.26;   // high edge of the patch gate that breaks crevasses into segments (new)
const float R2_CREV_AA = 2.6;          // crevasse cycles/pixel fade (was 1.7): fades sooner with footprint
const float R2_CREV_SLOPE_LO = 0.10;   // glacier steepness where crevasses begin (was: none)
const float R2_CREV_SLOPE_HI = 0.38;   // glacier steepness where crevasses reach full strength (new)
const float R2_CREV_FLAT = 0.14;       // crevasse floor on flat snow, so the layer is never removed (new)
// dunes: clear but soft colour, relief shading, irregular spacing
const float R2_DUNE_RIDGE_COLOUR = 0.55;  // great-ridge colour mix (was 0.82)
const float R2_DUNE_BODY_COLOUR = 0.55;   // dune-field colour mix (was 0.8..0.9)
const float R2_DUNE_BARCHAN_COLOUR = 0.50;// crescent colour mix (was 0.9)
const float R2_DUNE_RIPPLE_COLOUR = 0.08;// ripple colour contrast (was 0.13)
const float R2_DUNE_RIDGE_LEE = 0.16;     // great-ridge lee darkening (was 0.20)
const float R2_DUNE_BODY_LEE = 0.28;      // dune-field lee darkening (was 0.34)
const float R2_DUNE_EDGE_LO = -0.05;      // soft low edge of height to colour ramps (was 0.05/0.03/0.02)
const float R2_DUNE_EDGE_HI = 0.95;       // soft high edge of height to colour ramps (was 0.85/0.80/0.45)
const float R2_DUNE_WARP = 0.22;          // dune spacing warp (was 0.14)
const float R2_DUNE_WARP_FINE = 0.11;     // fine dune spacing warp (was 0.07)
const float R2_DUNE_CYC_LO = 0.65;        // dune spacing lower clamp (was 0.85)
const float R2_DUNE_CYC_HI = 3.20;        // dune spacing upper clamp (was 2.50)
const float R2_DUNE_SIZE_VAR = 1.35;      // spatial variation of dune size (was 0.90)
const float R2_DUNE_SHARP = 2.60;         // dune crest sharpness (was 3.20): softer slip faces
// crackle and grain: lower amplitude at middle distances, fade with pixel footprint
const float R2_NOISE_FP_LO = 0.00055;     // footprint where crackle and grain start to fade (new)
const float R2_NOISE_FP_HI = 0.00200;     // footprint where crackle and grain reach their far amplitude (new)
const float R2_NOISE_FAR = 0.45;          // crackle and grain amplitude retained at large footprint (new)
const float R2_MESA_CRACK = 0.10;         // polygonal caprock crack contrast (was 0.22)
const float R2_MESA_CELL = 0.055;         // caprock cell-id contrast (was 0.12)
const float R2_PAN_POLY = 0.06;           // pan polygon crack contrast (was 0.14)
const float R2_GRAIN_SCALE = 0.65;        // fine-grain amplitude scale (was 1.0): less uniform speckle
// geology-coloured rock: lower the added micro contrast, keep the baked colour and relief
const float R2_GEO_CRINKLE = 0.34;        // colour-boundary crinkle on geology rock (was 0.65)
const float R2_GEO_BOOST_LO = 0.86;       // crinkle boost lower clamp on geology rock (was 0.75)
const float R2_GEO_BOOST_HI = 1.14;       // crinkle boost upper clamp on geology rock (was 1.30)
const float R2_GEO_TONE = 0.32;           // baked-map tone contrast on geology rock (was 0.60)
const float R2_GEO_RELIEF = 0.50;         // baked-map relief contrast on geology rock (was 0.65)
const float R2_GEO_GRAIN = 0.62;          // fine-grain multiplier on geology rock (new)
const float R2_GEO_BED = 0.08;            // mesa face banding on geology rock (was 0.16)

float cAA(float c) { return 1.0 - smoothstep(0.2, 0.46, c); }                 // c: cycles per pixel
float cStep(float t, float x, float w) { return smoothstep(t - w, t + w, x); }
vec3 cTan(vec3 v, vec3 n) { return v - n * dot(v, n); }
float cLum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
// one per-world lattice shift for a new noise field, so patterns differ between planets
vec3 cSeed(uint salt) {
  return hash3(ivec3(int(uDetailSeed & 1023u), int((uDetailSeed >> 10u) & 1023u), int((uDetailSeed >> 20u) & 1023u)), salt) * 64.0;
}

// x cos(phase), y sin(phase) of waves (one per cell) advancing along dir; amplitude normalised
#if !defined(CLOSE_KIND) || CLOSE_KIND != 1
vec2 cPhasor(vec3 p, vec3 dir, uint seed) {
  vec3 q = p - 0.5, i = floor(q), f = q - i, u = f * f * (3.0 - 2.0 * f);
  vec2 acc = vec2(0.0);
  for (int c = uZero; c < 8; c++) {
    vec3 o = vec3(c & 1, (c >> 1) & 1, c >> 2), k = mix(1.0 - u, u, o);
    vec3 jit = hash3(ivec3(i + o), seed);
    float ph = dot(f - o - (jit - 0.5) * 0.9, dir) * 6.2831853;
    acc += k.x * k.y * k.z * vec2(cos(ph), sin(ph));
  }
  return acc / sqrt(dot(acc, acc) + 0.012);
}
#endif

// fbm of the 3D noise texture: x value (about +-0.6), yzw gradient per unit of p.  c: lattice units per pixel
vec4 cFbm(vec3 p, float c, int oct) {
  vec4 s = vec4(0.0); float a = 0.55, m = 1.0; mat3 R = mat3(1.0);
  for (int i = uZero; i < oct; i++) {
    if (i >= uCloseOct) break;
    float w = 1.0 - smoothstep(0.28, 0.65, c * m);
    if (w <= 0.0) break;
    vec4 v = noise3d(R * p * m + float(i) * vec3(5.3, 1.7, 9.1), c * m);
    s += a * w * vec4(v.x, (v.yzw * R) * m);
    R = OCT_ROT * R; m *= 2.07; a *= 0.52;
  }
  return s;
}

#if !defined(CLOSE_KIND) || CLOSE_KIND == 0 || CLOSE_KIND == 3
struct Ero { vec3 slope; float h; float valley; float ridge; float main; float hc; float crest; };
// fall: downhill direction (tangent).  Sharp V valleys, rounded crests; finer gullies drain into coarser ones.
Ero cErosion(vec3 n, float fp, vec3 fall, float base, float branch, uint seed, int oct) {
  Ero e = Ero(vec3(0.0), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
  vec3 bend = noise3d(n * base * 0.45 + 3.7, fp * base * 0.45).yzw * 0.16;
  float f = base, a = 1.0;
  vec3 d = normalize(cTan(fall, n) + 1e-6);
  for (int k = uZero; k < 5; k++) {
    if (k >= uCloseOct || k >= oct) break;
    float c = fp * f, w = cAA(c);
    if (w <= 0.0) break;
    vec3 across = normalize(cross(n, d));
    vec2 s = cPhasor(n * f + bend * (1.0 + 0.5 * float(k)), across, seed + uint(k) * 19u);
    float r = 0.07 + c * 0.9;
    float h = sqrt(max(0.5 * (1.0 - s.x), 0.0) + r * r);           // |sin(phase / 2)|
    float dh = 0.25 * s.y / h;                                       // d h / d phase
    vec3 g = across * dh * 2.6;
    e.h += a * w * (h - 0.66);
    e.slope -= g * w * (k == 0 ? 1.0 : (k == 1 ? 0.72 : (k == 2 ? 0.5 : (k == 3 ? 0.32 : 0.2))));
    float v = smoothstep(0.995 - max(0.215, 2.6 * c), 0.995, s.x);
    e.valley += v * w * (k == 0 ? 0.55 : (k == 1 ? 0.5 : (k < 4 ? 0.38 : 0.26))) * (1.0 - 0.25 * e.valley);
    e.ridge += smoothstep(0.7 - c, 0.99, -s.x) * w * a * 0.6;
    if (k < 2) {
      e.main = max(e.main, smoothstep(0.9 - c * 0.6, 0.995, s.x) * w);
      e.hc += a * w * (h - 0.66);
      e.crest = max(e.crest, smoothstep(0.82 - c, 0.995, -s.x) * w * (k == 0 ? 1.0 : 0.75));
    }
    d = normalize(d - g * branch * w);
    f *= 2.15; a *= 0.6;
  }
  e.valley = saturate(e.valley); e.ridge = saturate(e.ridge);
  return e;
}
#endif

// ------------------------------------------------------------------------------------------------ airless regolith
#if !defined(CLOSE_KIND) || CLOSE_KIND == 1
// young craters with bright blankets and thin rays, small bright fresh pits, wrinkle ridges, rilles, hummocks
void cRayCraters(vec3 n, float freq, float keep, float fp, uint seed, float youth, inout float bright, inout float dark, inout vec3 slope) {
  float c = fp * freq, w = 1.0 - smoothstep(0.1, 0.3, c);
  if (w <= 0.0) return;
  vec3 x = n * freq; ivec3 base = ivec3(floor(x - 0.5));
  for (int k = uZero; k < 8; k++) {
    ivec3 cell = base + ivec3(k & 1, (k >> 1) & 1, k >> 2);
    vec3 h = hash3(cell, seed);
    if (h.x > keep) continue;
    vec3 centre = vec3(cell) + 0.5 + (hash3(cell, seed + 7u) - 0.5) * 0.5;
    float len = length(centre);
    if (abs(len - freq) > 0.8) continue;
    vec3 cd = centre / len, dv = cTan(n - cd, cd);
    float R = 0.035 + 0.1 * h.y * h.y;                             // crater radius in cells
    float dist = length(n - cd) * freq, d = dist / R;
    if (dist > 0.82) continue;
    vec3 dir = dv / max(length(dv), 1e-7);
    float aa = c / R;                                              // pixels in crater radii
    h.z = mix(h.z, 1.0, youth);
    float age = 0.45 + 0.55 * h.z;
    // rays: angular noise stretched radially, broken into strands
    float ac = c / max(dist, 0.1);
    float r1 = noise3(dir * 5.5 + h * 31.0 + cd * 3.0, 5.5 * ac), r2 = noise3(dir * 15.0 + h.zxy * 17.0 + dist * 2.0, 15.0 * ac);
    float young = smoothstep(0.7, 0.86, h.z);                                    // one in five is fresh
    float breakup = saturate(0.55 + 1.3 * noise3(n * freq * 7.0 + h * 13.0, 7.0 * c));
    float reach = 0.35 + 0.45 * saturate(0.5 + r1 + h.y * 0.3);                 // every ray has its own length
    float rays = smoothstep(0.08, 0.75, r1 * 0.7 + r2 * 0.65) * (1.0 - smoothstep(reach * 0.35, reach, dist)) * smoothstep(0.8, 1.9, d) * breakup * young;
    float blanket = exp(-max(d - 1.0, 0.0) * mix(1.9, 0.75, young)) * smoothstep(0.55, 1.05 + aa, d);
    blanket *= (0.45 + 1.0 * breakup) * mix(0.55, 1.25, young) * (1.0 - smoothstep(0.55, 0.82, dist));
    float inner = 1.0 - smoothstep(0.7 - aa, 1.0 + aa, d);
    bright += (rays * 1.5 + blanket * (0.7 + 0.5 * young) + inner * (0.15 + 0.6 * young)) * mix(age * 0.8, 1.15, young) * w;
    dark += inner * smoothstep(0.35, 0.65, d + (h.z - 0.5)) * 0.15 * w;
    // bowl and raised rim (soft within about a pixel)
    if (d < 2.0) {
      float wall = 1.25 * d, apron = -0.55 / max(d * d * d, 0.5) * (1.0 - smoothstep(1.3, 2.0, d));
      float s = mix(wall, apron, smoothstep(0.9 - aa, 1.06 + aa, d));
      slope -= dir * s * 0.55 * w / (1.0 + aa * 2.0);
    }
  }
}

void closeAirless(vec3 n, vec3 qd, float fp, float k, vec3 regionC, inout vec3 albedo, inout vec3 slope) {
  float highland = smoothstep(0.85, 1.35, cLum(regionC) / 0.2);
  // one per-world lattice shift, so the regolith pattern belongs to this barren world instead of repeating everywhere
  vec3 seedOff = hash3(ivec3(int(uDetailSeed & 1023u), int((uDetailSeed >> 10u) & 1023u), int((uDetailSeed >> 20u) & 1023u)), 0x5e1d3u) * 64.0;
  vec3 bend = noise3d(n * 70.0 + 11.0 + seedOff, fp * 70.0).yzw;
  // hummocky regolith: rough in the highlands, smooth on the dark plains
  vec4 hm = cFbm(n * 190.0 + seedOff + bend * 0.5, fp * 190.0, 4);
  slope -= cTan(hm.yzw, n) * mix(0.035, 0.11, highland) * k;
  albedo *= 1.0 + hm.x * mix(0.08, 0.17, highland) * k;
  // overlapping ejecta patches and ancient subdued basins
  vec4 pa = cFbm(n * 75.0 + seedOff + bend * 0.9 + 4.0, fp * 75.0, 4);
  float patchy = cStep(0.07, pa.x, 0.05 + fp * 120.0);
  albedo *= 1.0 + (patchy - 0.35) * 0.13 * k;
  float bright = 0.0, dark = 0.0; vec3 sl = vec3(0.0);
  // crisp middle sized craters bridge the gap between the baked basins (soft when magnified) and the pits
  float vis0 = craterVis;                 // the crater calls write the global shadow mask at full strength
  {
    vec3 g = vec3(0.0); float br = 0.0, dp = 0.0;
    // the largest class gets a gently warped outline so it never reads as a stamped disc
    vec3 wq = normalize(n + cTan(noise3d(n * 230.0 + 7.0 + seedOff, fp * 230.0).yzw, n) * 0.00022);
    vec3 big = vec3(0.0);
    for (int ci = uZero; ci < 3; ci++) {
      if (ci >= uCloseCraters) break;
      float freq = ci == 0 ? 47.0 : (ci == 1 ? 118.0 : 205.0);
      float keep = ci == 0 ? 0.09 : (ci == 1 ? 0.11 : 0.15);
      uint seed = uDetailSeed + (ci == 0 ? 151u : (ci == 1 ? 157u : 163u));
      craters(ci == 0 ? wq : n, freq, keep * uCraterDetail, seed, fp, g, br, dp);
      if (ci == 0) { big = g; g = vec3(0.0); }
    }
    float depthVar = saturate(0.5 + 1.2 * noise3(n * 90.0 + 31.0 + seedOff, fp * 90.0));
    sl -= cTan(g, n) * mix(0.55, 1.25, depthVar) + cTan(big, n) * mix(0.3, 0.7, depthVar);
    albedo *= 1.0 + clamp(br, 0.0, 1.0) * 0.3 * k + clamp(dp, -0.5, 0.15) * 0.14 * k;
  }
  craterVis = mix(vis0, craterVis, k);     // soften the cast shadows while the layer is barely on
  for (int ri = uZero; ri < 3; ri++) {
    if (ri >= uCloseRayCraters) break;
    float freq = ri == 0 ? 38.0 : (ri == 1 ? 105.0 : 290.0);
    float keep = ri == 0 ? 0.2 : (ri == 1 ? 0.28 : 0.32);
    uint seed = uDetailSeed + (ri == 0 ? 101u : (ri == 1 ? 113u : 127u));
    cRayCraters(n, freq, keep, fp, seed, 0.0, bright, dark, sl);
  }
  bright = min(bright, 1.6);
  albedo = mix(albedo, albedo * 1.5 + 0.035, saturate(bright * 0.7) * k);
  albedo *= 1.0 - dark * k;
  slope += sl * k;
  // wrinkle ridges snake across the plains; narrow rilles and scarps cut both units
  {
    float f = 95.0, c = fp * f, w = cAA(c * 1.4) * (1.0 - highland);
    if (w > 0.0) {
      vec4 a = cFbm(n * f * 0.55 + bend * 0.7 + 23.0 + seedOff, c * 0.55, 3);
      float gate = smoothstep(-0.02, 0.18, noise3(n * 41.0 + 5.0 + seedOff, fp * 41.0));
      float s = a.x / 0.045, ridge = exp(-s * s);
      slope -= cTan(a.yzw, n) * (-2.0 * s * ridge) * 0.085 * w * gate * k;
      albedo *= 1.0 + ridge * 0.09 * w * gate * k;
    }
  }
  for (int i = 0; i < 2; i++) {
    float f = i == 0 ? 52.0 : 130.0, c = fp * f;
    float gate = smoothstep(0.1, 0.28, noise3(n * f * 0.45 + float(i) * 13.0 + seedOff, c * 0.45));
    if (gate <= 0.0 || c > 0.12) continue;
    vec4 a = cFbm(n * f + bend * 0.35 + float(i) * 37.0 + seedOff, c, 2);
    float width = 0.012 + c * 1.1, s = a.x / width, trough = exp(-s * s);
    slope -= cTan(a.yzw, n) * (2.0 * s * trough) * 0.012 * (1.0 - smoothstep(0.05, 0.12, c)) * gate * k / max(width * 12.0, 0.6);
    albedo *= 1.0 - trough * 0.2 * gate * k * (0.012 / width);
  }
  // boulder fields and fresh pinpoint impacts at the limit of resolution
  {
    float f = 1500.0, c = fp * f, w = cAA(c);
    if (w > 0.0) {
      vec4 b = cell3(n * f * 0.5 + seedOff, c * 0.5);
      float pit = smoothstep(0.62, 0.9, b.x) * step(0.9, b.z);
      albedo *= 1.0 + (pit * 0.55 + noise3(n * f * 0.8 + 3.0 + seedOff, c * 0.8) * 0.13) * w * k;
    }
  }
}
#endif

// ------------------------------------------------------------------------------------------------- wind and dunes
#if !defined(CLOSE_KIND) || CLOSE_KIND == 0 || CLOSE_KIND == 3
// prevailing wind (direction it blows to): zonal bands, meanders, and a flow that bends around rising ground
vec3 cWind(vec3 n, vec3 down, float fp) {
  vec3 so = cSeed(701u);
  vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), n) + 1e-5), north = cross(n, east);
  float s = -1.0 + 2.0 * smoothstep(0.37, 0.62, abs(n.y));
  vec3 w = normalize(east * s + north * ((1.0 - abs(s)) * sign(n.y) + 0.12));
  float turn = noise3(n * 5.0 + 5.0 + so, fp * 5.0) * 1.3 + noise3(n * 13.0 + 2.0 + so, fp * 13.0) * 0.8
             + noise3(n * 27.0 + 12.0 + so, fp * 27.0) * 0.28 * cAA(fp * 27.0);
  w = w * cos(turn) + cross(n, w) * sin(turn);
  float l = length(down);
  if (l > 1e-4) { vec3 d = down / l; w -= d * dot(w, d) * 0.6 * smoothstep(0.008, 0.1, l); }
  return normalize(w + 1e-5);
}

// one train of dunes: phase noise whose crests run across dir.  skew: steep face downwind; sharp: bare corridors.
// returns x height 0..1, y d height / d phase, z cycles per pixel
vec3 cTrain(vec3 n, float fp, vec3 warp, float f, vec3 dir, float cyc, float skew, float sharp, uint seed) {
  vec2 s = cPhasor(n * f + warp, dir * cyc, seed);
  float ph = atan(s.y, s.x + 1e-4);
  float sk = ph + skew * (1.0 - cos(ph));
  float hh = max(0.5 + 0.5 * cos(sk), 0.015);
  float dh = -0.5 * sin(sk) * (1.0 + skew * sin(ph));
  float H = pow(hh, sharp);
  return vec3(H, sharp * H / hh * dh, fp * f * cyc);
}
#endif

#if !defined(CLOSE_KIND) || CLOSE_KIND == 0
// isolated crescent dunes on thin sand: a windward dome with the slip face bitten out of its lee, horns downwind
void cBarchans(vec3 n, float fp, vec3 wind, float freq, float keep, uint seed, inout float H, inout float face, inout vec3 slope) {
  vec3 x = n * freq; ivec3 base = ivec3(floor(x - 0.5));
  for (int k = uZero; k < 8; k++) {
    ivec3 cell = base + ivec3(k & 1, (k >> 1) & 1, k >> 2);
    vec3 h = hash3(cell, seed);
    if (h.x > keep) continue;
    vec3 centre = vec3(cell) + 0.5 + (hash3(cell, seed + 7u) - 0.5) * 0.6;
    float len = length(centre);
    if (abs(len - freq) > 0.8) continue;
    vec3 cd = centre / len;
    float R = (0.13 + 0.3 * h.y * h.y) / freq;
    vec3 U = normalize(cTan(wind, cd) + 1e-5), W = cross(cd, U);
    vec2 q = vec2(dot(n - cd, U), dot(n - cd, W)) / R;
    if (dot(q, q) > 1.7) continue;
    float aa = fp / R, vis = 1.0 - smoothstep(0.16, 0.4, aa);
    if (vis <= 0.0) continue;
    q.y += (h.z - 0.5) * q.x * q.x * 0.5;                                      // one horn runs a little longer
    vec2 e1 = vec2(q.x * 1.12, q.y * 0.94), e2 = vec2(q.x - 0.82, q.y * 1.18);
    float d1 = length(e1), d2 = length(e2);
    float t1 = clamp((d1 - 0.35 + aa) / (0.68 + 2.0 * aa), 0.0, 1.0), t2 = clamp((d2 - 0.7 + aa) / (0.16 + 2.0 * aa), 0.0, 1.0);
    float a = 1.0 - t1 * t1 * (3.0 - 2.0 * t1), b = t2 * t2 * (3.0 - 2.0 * t2);
    float hgt = a * b;
    if (hgt > H) H = mix(H, hgt, vis);
    vec2 g1 = e1 * vec2(1.12, 0.94) / max(d1, 1e-3), g2 = e2 * vec2(1.0, 1.18) / max(d2, 1e-3);
    vec2 g = -6.0 * t1 * (1.0 - t1) / (0.68 + 2.0 * aa) * b * g1 + 6.0 * t2 * (1.0 - t2) / (0.16 + 2.0 * aa) * a * g2;
    slope -= (U * g.x + W * g.y) * 0.07 * vis;
    face = max(face, 6.0 * t2 * (1.0 - t2) * 0.66 * a * vis);
  }
}

// dune fields whose form, spacing, heading and size follow the wind, the sand supply and the ground
void cDunes(vec3 n, float fp, float k, float km, vec3 down, float steep, float erg, float H0, uint seed,
            vec3 swirl, inout vec3 albedo, inout vec3 slope, inout float shade) {
  vec3 so = cSeed(703u);
  float K = max(k, km), present = smoothstep(0.1, 0.4, erg);
  if (K <= 0.001 || present <= 0.0) return;
  vec3 wind = cWind(n, down, fp), side = cross(n, wind);
  // seen from higher up a dune field is a faint corrugation: full contrast here reads as fingerprints
  float calm1 = 1.0 - 0.58 * smoothstep(0.00022, 0.0006, fp), calm0 = 1.0 - 0.4 * smoothstep(0.0006, 0.0016, fp);
  // supply: thick in the heart of a sand sea, thin toward its margins and in patches
  float S = saturate(mix(0.2, 0.55, uCloseDunes.x) + noise3(n * 17.0 + 91.0 + so, fp * 17.0) * 1.5
          + noise3(n * 43.0 + 7.0 + so, fp * 43.0) * 0.8 * cAA(fp * 43.0) - H0 * 0.4)
          * smoothstep(0.05, 0.75, erg);
  float size = noise3(n * 11.0 + 3.0 + so, fp * 11.0) * 1.1 + noise3(n * 31.0 + 47.0 + so, fp * 31.0) * 0.8 * cAA(fp * 31.0);
  // irregular spacing: a wider, noise driven cycle range so trains never read as parallel rules
  float cyc = clamp(1.4 / uCloseDunes.y * exp2(size * R2_DUNE_SIZE_VAR) * (1.0 + steep * 0.8) * mix(1.2, 0.85, S), R2_DUNE_CYC_LO, R2_DUNE_CYC_HI);
  float form = noise3(n * 9.0 + 13.0 + so, fp * 9.0) + 0.35 * noise3(n * 24.0 + 1.0 + so, fp * 24.0) * cAA(fp * 24.0);
  float lin = smoothstep(0.1, 0.24, form + uCloseDunes.z * 0.22), star = smoothstep(0.24, 0.36, uCloseDunes.w * 0.2 - form) * smoothstep(0.5, 0.8, S);
  vec3 warp = noise3d(n * 28.0 + 31.0 + so, fp * 28.0).yzw * R2_DUNE_WARP * cAA(fp * 28.0)
            + noise3d(n * 90.0 + 4.0 + so, fp * 90.0).yzw * R2_DUNE_WARP_FINE * cAA(fp * 90.0);
  vec3 sandC = mix(albedo, uCloseSand * vec3(1.0, 0.86, 0.7), 0.5);
  // bare ground between thin dunes: grey gravel, here and there a pale crust
  float crust = cStep(0.1, noise3(n * 70.0 + 19.0 + so, fp * 70.0)
                    + 0.5 * noise3(n * 210.0 + so, fp * 210.0) * cAA(fp * 210.0), 0.03 + fp * 90.0);
  vec3 floorC = mix(mix(albedo * vec3(0.68, 0.64, 0.68), uCloseRock * 1.2, 0.35), albedo * vec3(1.12, 1.14, 1.12), crust * 0.7);
  albedo = mix(albedo, floorC, present * (1.0 - smoothstep(0.1, 0.5, S)) * 0.65 * K);

  // ---- great ridges (draa): the middle distance layer
  float big = 0.5, bigCover = 0.0;
  {
    float f = 62.0, cy = clamp(cyc * 0.85, R2_DUNE_CYC_LO, 2.0), aw = cAA(fp * f * cy * 1.1);
    float amt = aw * present * smoothstep(0.35, 0.75, S) * smoothstep(-0.25, 0.2, noise3(n * 16.0 + 55.0 + so, fp * 16.0)) * K * calm0;
    if (amt > 0.004) {
      vec3 dir = normalize(mix(wind, side, lin) + cross(n, wind) * 0.18);
      vec3 t = cTrain(n, fp, warp * 0.6, f, dir, cy, mix(0.55, 0.0, lin), mix(1.2, 2.2, lin), seed + 11u);
      big = t.x; bigCover = amt;
      slope -= dir * t.y * 0.24 * amt;                                            // form still reads through relief
      vec3 c = mix(mix(floorC, sandC * 0.84, S * 0.6), sandC * 1.2, smoothstep(R2_DUNE_EDGE_LO, R2_DUNE_EDGE_HI, t.x));
      albedo = mix(albedo, c * (1.0 - saturate(-t.y * 1.4) * R2_DUNE_RIDGE_LEE), amt * R2_DUNE_RIDGE_COLOUR);
    }
  }
  // ---- the dunes proper
  {
    float f = 175.0, aw = cAA(fp * f * cyc);
    float amt = aw * present * K * calm1 * (1.0 - 0.55 * bigCover * (1.0 - smoothstep(0.1, 0.6, big)));
    float field = smoothstep(0.12, 0.42, S);
    if (amt * field > 0.004) {
      float sharp = mix(R2_DUNE_SHARP, 0.85, S);
      vec3 t = vec3(0.0); vec3 dir = wind; float tw = 0.0;
      vec3 sl = vec3(0.0);
      if (lin < 0.99 && star < 0.99) {
        vec3 a = cTrain(n, fp, warp, f, wind, cyc, 0.75, sharp, seed + 301u);
        float w = (1.0 - lin) * (1.0 - star);
        t += a * w; sl += wind * a.y * w; tw += w;
      }
      if (lin > 0.01) {
        // seif and linear dunes lie along the wind, wavering as they go
        vec3 a = cTrain(n, fp, warp * 1.6, f * 0.82, side, cyc * 0.9, 0.0, sharp * 1.35, seed + 307u);
        float w = lin * (1.0 - star);
        t += a * w; sl += side * a.y * w; tw += w;
      }
      if (star > 0.01) {
        // star dunes where the wind has no single heading: three trains pile into pyramids
        float sum = 0.0; vec3 gs = vec3(0.0); float cp = 0.0;
        for (int i = uZero; i < 3; i++) {
          vec3 d = normalize(wind * cos(float(i) * 2.094) + side * sin(float(i) * 2.094));
          vec3 a = cTrain(n, fp, warp * 0.5, f * 0.6, d, cyc * 0.75, 0.0, 1.5, seed + 313u + uint(i) * 5u);
          sum += a.x; gs += d * a.y; cp = a.z;
        }
        float m = saturate(sum / 3.0 * 1.35), H = m * m;
        t += vec3(H, 0.0, cp) * star; sl += gs * m * 0.6 * star; tw += star;
      }
      float a = amt * field;
      slope -= sl * mix(0.3, 0.22, S) * a;
      float H = t.x / max(tw, 1e-3);
      float lee = saturate(-dot(sl, wind) * 1.6);
      vec3 inter = mix(floorC, sandC * 0.8, smoothstep(0.35, 0.95, S));
      vec3 c = mix(inter, sandC * 1.2, smoothstep(R2_DUNE_EDGE_LO, R2_DUNE_EDGE_HI, H));
      albedo = mix(albedo, c, a * R2_DUNE_BODY_COLOUR);                          // relief shading carries the form
      shade *= 1.0 - lee * R2_DUNE_BODY_LEE * a;
    }
    // barchans march across the bare floor where sand is scarce
    float thin = present * (1.0 - smoothstep(0.2, 0.38, S)) * smoothstep(0.0, 0.12, S) * (1.0 - steep) * K;
    if (thin > 0.01 && fp * 120.0 < 0.14) {
      float H = 0.0, face = 0.0; vec3 sl = vec3(0.0);
      cBarchans(n, fp, wind, 125.0, 0.55, seed + 351u, H, face, sl);
      cBarchans(n, fp, wind, 290.0, 0.4, seed + 357u, H, face, sl);
      albedo = mix(albedo, floorC, thin * 0.3);
      albedo = mix(albedo, sandC * 1.2, smoothstep(R2_DUNE_EDGE_LO, R2_DUNE_EDGE_HI, H) * thin * R2_DUNE_BARCHAN_COLOUR);
      slope += sl * thin;                                                        // crescent relief kept
      shade *= 1.0 - face * 0.3 * thin;
    }
  }
  // ---- ripples and small dunes riding on the flanks
  float rc = fp * 640.0, rw = cAA(rc * 1.7);
  if (rw > 0.0 && k > 0.0) {
    vec3 dir = normalize(wind * 0.75 - side * 0.65 * sign(size + 0.001));
    vec3 t = cTrain(n, fp, warp * 3.0, 640.0, dir, 1.6, 0.6, 1.4, seed + 331u);
    float a = rw * k * smoothstep(0.35, 0.75, S) * (0.3 + 0.7 * (1.0 - big)) * smoothstep(0.2, 0.9, erg);
    slope -= dir * t.y * 0.09 * a;
    albedo *= 1.0 + (t.x - 0.45) * R2_DUNE_RIPPLE_COLOUR * a;
  }
}

// ------------------------------------------------------------------------------------------------------ rock units
vec3 cBed(float id) {
  float r = hash1(ivec3(int(id), 23, 5), uDetailSeed + 302u);
  return uCloseBeds[min(int(r * 5.0), 4)];
}
// height of the ground above its neighbourhood: positive on spurs and crests, negative in hollows (about -1..1)
float cRelief(vec3 qd, float texels) {
  float r = uTerrain.w * texels, lod = log2(texels) - 0.7;
  vec3 a = normalize(cross(qd, vec3(0.31, 0.83, 0.47))), b = cross(qd, a);
  float h0 = textureLod(uHeight, qd, 0.7).r;
  float hr = textureLod(uHeight, normalize(qd + a * r), lod).r + textureLod(uHeight, normalize(qd - a * r), lod).r
           + textureLod(uHeight, normalize(qd + b * r), lod).r + textureLod(uHeight, normalize(qd - b * r), lod).r;
  return clamp((h0 - hr * 0.25) * uCloseGeo.x / r / 0.07, -1.0, 1.0);
}
#endif

#if !defined(CLOSE_KIND) || CLOSE_KIND == 0 || CLOSE_KIND == 2 || CLOSE_KIND == 4
// crisp the baked maps at the scale of a few texels: data driven, so it cannot shimmer more than they do
void cCrisp(vec3 n, vec3 qd, float fp, float tone, float relief, inout vec3 albedo, inout vec3 slope) {
  float lod = max(log2(fp / uTerrain.w), 0.0);
  vec3 soft = textureLod(uAlbedo, qd, lod + 1.7).rgb;
  float dl = (cLum(textureLod(uAlbedo, qd, lod).rgb) - cLum(soft)) / max(cLum(soft), 0.02);
  albedo *= 1.0 + clamp(dl, -0.35, 0.35) * tone;
  vec3 fine = textureLod(uNormalMap, qd, lod).xyz, wide = textureLod(uNormalMap, qd, lod + 2.0).xyz;
  slope += cTan((fine - wide) * 2.0, n) * uTerrain.y * relief;
}
#endif

// ------------------------------------------------------------------------------------------------------- ice shells
#if !defined(CLOSE_KIND) || CLOSE_KIND == 2
void closeIce(vec3 n, float fp, float k, float km, inout vec3 albedo, inout vec3 slope, inout float shade) {
  float K = max(k, km);
  if (K <= 0.001) return;
  vec3 so = cSeed(711u);
  uint seed = uDetailSeed + 511u;
  vec3 warp = noise3d(n * 34.0 + 3.0 + so, fp * 34.0).yzw * cAA(fp * 34.0);
  vec3 stain = uCloseStain;
  // chaos: broken rafts of the old plains frozen into a darker, hummocky matrix
  float cf = noise3(n * 11.0 + warp * 0.12 + 81.0 + so, fp * 11.0) + 0.45 * noise3(n * 29.0 + 5.0 + so, fp * 29.0)
           + 0.14 * noise3(n * 100.0 + so, fp * 100.0) * cAA(fp * 100.0);
  float chaos = cStep(0.34, cf, 0.015 + fp * 60.0);
  // ridged plains: crossing families of fine double ridges; each family covers its own patches
  float covered = 0.0;
  for (int j = uZero; j < 4; j++) {
    int i = 3 - j;                                                                // the finer family claims the ground
    float f = i == 0 ? 52.0 : (i == 1 ? 120.0 : (i == 2 ? 270.0 : 640.0));
    float c = fp * f * 1.6, w = cAA(c * 1.5);
    if (w <= 0.0) continue;
    vec3 axis = normalize(hash3(ivec3(i, 7, 3), seed) * 2.0 - 1.0);
    vec3 dir = normalize(cTan(axis + noise3d(n * (4.0 + float(i) * 3.0) + float(i) * 9.0 + so, fp * (4.0 + float(i) * 3.0)).yzw * 0.5, n) + 1e-5);
    float gate = smoothstep(-0.04, 0.24, noise3(n * f * 0.11 + float(i) * 17.0 + so, fp * f * 0.11)) * (1.0 - chaos);
    gate *= 1.0 - smoothstep(0.55, 0.8, abs(dot(n, axis)));
    gate *= 1.0 - 0.9 * covered; covered = max(covered, gate * min(w * 1.5, 1.0));
    float a = w * gate * (i < 2 ? K : k);
    if (i == 0) a *= 0.4;
    if (a <= 0.004) continue;
    vec2 s = cPhasor(n * f + warp * (0.04 + 0.05 * float(i)), dir * 1.4, seed + uint(i) * 13u);
    float ph = atan(s.y, s.x + 1e-4);
    // a trough flanked by two raised crests
    float h = -0.55 * cos(ph) - 0.4 * cos(2.0 * ph), dh = 0.55 * sin(ph) + 0.8 * sin(2.0 * ph);
    slope -= dir * dh * (i == 0 ? 0.03 : (i == 1 ? 0.045 : 0.062)) * a;
    float trough = smoothstep(0.55, 1.0, s.x);
    albedo = mix(albedo, albedo * stain, trough * a * (i == 0 ? 0.0 : (i == 1 ? 0.3 : 0.14)));
    albedo *= 1.0 + h * (i == 2 ? 0.045 : 0.065) * a;
  }
  // long fractures cut straight across everything: arcs about a few axes, only parts of each present
  for (int j = uZero; j < 4; j++) {
    float f = j == 0 ? 90.0 : (j == 1 ? 170.0 : (j == 2 ? 390.0 : 900.0));
    float c = fp * f, w = (1.0 - smoothstep(0.12, 0.34, c)) * (j < 2 ? K : k);
    if (w <= 0.0) continue;
    vec3 axis = normalize(hash3(ivec3(j, 11, 29), seed) * 2.0 - 1.0);
    float u = dot(n + warp * 0.0025, axis) * f * 0.2;
    vec4 s = noise3d(vec3(u, float(j) * 5.31 + 0.37, float(j) * 2.7 + 0.61) + so, c * 0.2);
    float width = 0.022 + c * 0.18, r = abs(s.x) / width;
    if (r > 2.4) continue;
    float m = smoothstep(0.02, 0.26, noise3(n * f * 0.09 + float(j) * 4.7 + so, fp * f * 0.09)) * w * (1.0 - smoothstep(0.55, 0.8, abs(dot(n, axis))));
    if (m <= 0.0) continue;
    float ridge = exp(-(r - 1.15) * (r - 1.15) * 4.5), trough = exp(-r * r * 4.0);
    float dh = -9.0 * (r - 1.15) * ridge + 6.0 * r * trough;
    vec3 g = cTan(axis, n);
    slope -= g * (dh * sign(s.x) * 0.2) * 0.012 / max(width * 30.0, 0.7) * m;
    albedo = mix(albedo, albedo * stain, trough * m * 0.75);
    albedo *= 1.0 + ridge * (1.0 - trough) * 0.11 * m;
  }
  if (chaos > 0.001) {
    for (int i = 0; i < 2; i++) {
      float f = i == 0 ? 70.0 : 230.0, c = fp * f, w = (1.0 - smoothstep(0.18, 0.45, c)) * chaos * (i == 0 ? K : 0.4 * k);
      if (w <= 0.0) continue;
      vec3 x = n * f + noise3d(n * f * 0.4 + so, c * 0.4).yzw * 0.16 + float(i) * 3.7;
      vec4 b = cell3(x, c);
      float matrix = 1.0 - smoothstep(0.16, 0.24 + c * 1.5, b.y);
      float raft = 1.0 - matrix;
      vec3 tilt = cTan(vec3(fract(b.z * 7.13), fract(b.z * 17.71), fract(b.z * 31.17)) - 0.5, n);
      vec4 rubble = noise3d(n * f * 3.1 + so, c * 3.1);
      slope += tilt * 0.2 * raft * w - cTan(rubble.yzw, n) * 0.05 * matrix * w;
      albedo = mix(albedo, albedo * vec3(0.92, 0.79, 0.69) * (0.94 + rubble.x * 0.2), matrix * w * 0.5);
      albedo *= 1.0 + (b.z - 0.25) * 0.2 * raft * w;
      shade *= 1.0 - matrix * w * 0.08;
    }
  }
  // frost patches, small pits and grain
  vec4 fr = cFbm(n * 95.0 + warp * 0.8 + so, fp * 95.0, 5);
  albedo = mix(albedo, albedo * 1.14 + 0.015, cStep(0.12, fr.x, 0.04 + fp * 80.0) * 0.55 * K);
  vec3 g = vec3(0.0); float br = 0.0, dp = 0.0;
  craters(n, 85.0, 0.035, seed + 71u, fp, g, br, dp);
  craters(n, 330.0, 0.07, seed + 77u, fp, g, br, dp);
  slope -= cTan(g, n) * 0.55 * K;
  albedo *= 1.0 + clamp(br, 0.0, 1.0) * 0.28 * K;
  for (int i = 0; i < 2; i++) {
    float f = i == 0 ? 900.0 : 2600.0, c = fp * f, w = cAA(c);
    if (w <= 0.0) break;
    vec4 v = noise3d(n * f * 0.8 + so, c * 0.8);
    albedo *= 1.0 + v.x * 0.1 * w * k;
    slope -= cTan(v.yzw, n) * 0.022 * w * k;
  }
}
#endif

// --------------------------------------------------------------------------------------------------------- volcanic
#if !defined(CLOSE_KIND) || CLOSE_KIND == 3
void closeVolcanic(vec3 n, vec3 qd, float fp, float k, float km, vec3 bakedSlope, inout vec3 albedo, inout vec3 slope,
                   inout float shade, inout vec3 glow) {
  float K = max(k, km);
  if (K <= 0.001) return;
  vec3 so = cSeed(811u);
  uint seed = uDetailSeed + 611u;
  vec3 nmC = textureLod(uNormalMap, qd, 3.0).xyz * 2.0 - 1.0, nmR = textureLod(uNormalMap, qd, 4.5).xyz * 2.0 - 1.0;
  vec3 swirl = noise3d(n * 55.0 + 17.0 + so, fp * 55.0).yzw * cAA(fp * 55.0);
  float steep = smoothstep(0.05, 0.35, length(bakedSlope) * 0.65 + length(cTan(nmC, n)) * 0.55);
  vec3 fall = cTan(nmC, n) * 1.4 + cTan(nmR, n) * 0.8 + cTan(noise3d(n * 24.0 + 3.0 + so, fp * 24.0).yzw, n) * 0.03;
  vec3 down = normalize(fall + 1e-6);
  vec3 nearGlow = textureLod(uEmissive, qd, 2.0).rgb, wideGlow = textureLod(uEmissive, qd, 4.0).rgb;
  float heat = saturate(dot(wideGlow, vec3(0.6)));
  // lava flow units, three generations: lobate fronts, raised margins, each its own tone
  float young = 0.0;
  for (int g = uZero; g < 3; g++) {
    float f = g == 0 ? 34.0 : (g == 1 ? 78.0 : 175.0), c = fp * f;
    float w = (1.0 - smoothstep(0.2, 0.5, c)) * (g < 2 ? K : k);
    if (w <= 0.0) continue;
    // stretched along the fall line, so lobes run downhill
    vec3 x = n * f + swirl * 0.5 + down * noise3(n * f * 0.45 + float(g) * 7.0 + so, c * 0.45) * 1.8;
    vec4 v = cFbm(x + float(g) * 19.0 + so, c, 6);
    float gl = max(length(cTan(v.yzw, n)), 0.5), px = max(gl * c, 0.006);
    float t = 0.1 + 0.03 * float(g);
    float on = cStep(t, v.x, px);
    float lz = (v.x - t - 0.025) / max(0.022, px), lev = exp(-lz * lz);
    float tone = hash1(ivec3(g, 5, 9), seed);
    float pick = noise3(n * f * 0.23 + float(g) * 31.0 + so, c * 0.23);
    vec3 dark = albedo * vec3(0.55, 0.55, 0.58), rusty = albedo * vec3(1.45, 1.18, 0.98) + vec3(0.006, 0.003, 0.001);
    vec3 unit = mix(rusty, dark, smoothstep(-0.12, 0.12, pick + (tone - 0.5) * 0.3));
    albedo = mix(albedo, unit, on * w * (0.75 - 0.12 * float(g)));
    slope -= cTan(v.yzw, n) / gl * (lev * 0.2 * (1.0 - smoothstep(0.15, 0.4, c))) * w * (v.x > t + 0.025 ? -1.0 : 1.0);
    albedo *= 1.0 + lev * on * 0.18 * w;
    young = max(young, on * saturate(0.5 + pick * 2.0) * w);
  }
  // channels and ropy folds: troughs run downhill, pressure ridges cross them
  {
    Ero e = cErosion(n, fp, fall, 70.0, mix(0.15, 0.45, steep), seed + 3u, 4);
    float chan = e.main * smoothstep(-0.05, 0.25, noise3(n * 40.0 + 9.0 + so, fp * 40.0));
    slope += e.slope * mix(0.008, 0.075, steep) * K;
    albedo = mix(albedo, albedo * 0.62, chan * 0.6 * K);
    albedo = mix(albedo, albedo * 1.3 + 0.004, e.crest * steep * 0.45 * K);
    float f = 520.0, c = fp * f, w = cAA(c * 1.5) * k * young;
    if (w > 0.004) {
      vec2 s = cPhasor(n * f + swirl * 1.8, down * 1.5, seed + 41u);
      slope -= down * (-s.y) * 0.025 * w;
      albedo *= 1.0 + s.x * 0.05 * w;
    }
  }
  // cinder cones and small calderas in clusters
  {
    float f = 62.0, c = fp * f;
    float cluster = smoothstep(0.0, 0.3, noise3(n * 14.0 + 61.0 + so, fp * 14.0) + heat * 0.3);
    float w = (1.0 - smoothstep(0.1, 0.26, c)) * K * cluster;
    if (w > 0.004) {
      vec3 x = n * f; ivec3 base = ivec3(floor(x - 0.5));
      for (int i = uZero; i < 8; i++) {
        ivec3 cell = base + ivec3(i & 1, (i >> 1) & 1, i >> 2);
        vec3 h = hash3(cell, seed + 51u);
        if (h.x > 0.3) continue;
        vec3 centre = vec3(cell) + 0.5 + (hash3(cell, seed + 57u) - 0.5) * 0.6;
        float len = length(centre);
        if (abs(len - f) > 0.8) continue;
        vec3 cd = centre / len, dv = cTan(n - cd, n);
        float R = (0.12 + 0.28 * h.y * h.y) / f;
        float d = length(n - cd) / R * (1.0 + 0.22 * noise3(n * f * 4.0 + h * 29.0 + so, fp * f * 4.0) * cAA(fp * f * 4.0));
        if (d > 1.7) continue;
        float aa = fp / R;
        vec3 dir = dv / max(length(dv), 1e-7);
        float pit = 1.0 - smoothstep(0.28 - aa, 0.34 + aa, d);
        float flank = (1.0 - smoothstep(0.7, 1.25 + aa, d)) * (1.0 - pit);
        slope += dir * (flank * 0.28 - pit * d / 0.31 * 0.3) * w;      // flanks fall away, the pit falls inward
        vec3 coneC = mix(albedo * vec3(1.4, 0.95, 0.75), albedo * 0.6, h.z);
        albedo = mix(albedo, coneC, flank * w * 0.75);
        albedo = mix(albedo, albedo * 0.45, pit * w);
        float apron = exp(-max(d - 1.0, 0.0) * 3.0) * smoothstep(0.9, 1.2, d);
        albedo *= 1.0 + apron * (h.z - 0.5) * 0.4 * w;
        glow += nearGlow * pit * step(0.6, fract(h.x * 31.7)) * w * 2.0;
      }
    }
  }
  // cooling cracks: polygonal plates, glowing seams near the active flows
  {
    float f = 520.0, c = fp * f, w = (1.0 - smoothstep(0.2, 0.55, c)) * k;
    if (w > 0.0) {
      vec4 b = cell3(n * f + noise3d(n * 180.0 + 7.0 + so, fp * 180.0).yzw * 0.5, c);
      float seam = 1.0 - smoothstep(0.02, 0.07 + c * 0.8, b.y);
      float zone = smoothstep(-0.05, 0.25, noise3(n * 110.0 + 2.0 + so, fp * 110.0));
      albedo *= 1.0 - seam * zone * 0.35 * w;
      albedo *= 1.0 + (b.z - 0.5) * 0.18 * w;
      glow += nearGlow * seam * zone * w * 0.45;
    }
  }
  // ash and sublimates: pale streaks laid down by the wind, bright crusts around the hottest ground
  {
    float gate = smoothstep(0.05, 0.35, noise3(n * 21.0 + 33.0 + so, fp * 21.0)) * (1.0 - young);
    if (gate > 0.004) {
      vec3 wind = cWind(n, cTan(nmR, n), fp);
      vec3 t = cTrain(n, fp, swirl * 0.8, 85.0, cross(n, wind), 1.2, 0.0, 2.5, seed + 71u);
      float w = cAA(t.z * 1.4) * K * gate;
      albedo = mix(albedo, albedo * 1.25 + vec3(0.012, 0.01, 0.008), t.x * w * 0.5);
    }
    float crust = cStep(0.1, noise3(n * 190.0 + swirl + so, fp * 190.0)
                      + 0.6 * noise3(n * 520.0 + so, fp * 520.0) * cAA(fp * 520.0), 0.05 + fp * 200.0);
    albedo = mix(albedo, uCloseSand * 0.9, crust * smoothstep(0.05, 0.4, heat) * saturate(cLum(uCloseSand) * 3.0 - 0.25) * 0.45 * K);
  }
  for (int i = 0; i < 3; i++) {
    float f = i == 0 ? 900.0 : (i == 1 ? 2200.0 : 5200.0), c = fp * f, w = cAA(c);
    if (w <= 0.0) break;
    vec4 v = noise3d(n * f * 0.8 + swirl + so, c * 0.8);
    albedo *= 1.0 + v.x * 0.16 * w * k;
    slope -= cTan(v.yzw, n) * 0.035 * w * k;
  }
}
#endif

// ----------------------------------------------------------------------------------------------- snow and glacier ice
// Atmosphere worlds whose land is mostly frozen: wind cut drifts, bare blue ice with fractures and crevasse fields, each
// with its own crisp borders so that they read as different materials.
#if !defined(CLOSE_KIND) || CLOSE_KIND == 4
void closeSnow(vec3 n, vec3 qd, float fp, float k, float km, vec3 bakedSlope, vec3 sunL, float ice,
               inout vec3 albedo, inout vec3 slope, inout float shade) {
  float K = max(k, km);
  cCrisp(n, qd, fp, 0.6 * K, 0.6 * K, albedo, slope);                        // the rock that stands out of the ice
  float snow = smoothstep(0.4, 0.9, ice) * K;
  if (snow <= 0.001) return;
  vec3 so = cSeed(733u);
  vec3 warp = noise3d(n * 40.0 + 3.0 + so, fp * 40.0).yzw * cAA(fp * 40.0);
  float grade = length(bakedSlope), steep = smoothstep(0.03, 0.22, grade);
  // bare blue ice where the wind strips the snow off: patches with torn edges, more of it on slopes
  vec4 b = cFbm(n * 55.0 + warp * 0.25 + 9.0 + so, fp * 55.0, 5);
  float field = b.x + steep * 0.1, edge = 0.006 + fp * 80.0;
  float white = smoothstep(0.3, 0.45, cLum(albedo)) * smoothstep(0.98, 1.05, albedo.b / max(albedo.r, 1e-3));   // never on tan or grey-brown ground
  float bare = cStep(0.2, field, edge) * white;
  float lee = cStep(0.14, field, edge) * white * (1.0 - bare);                       // the drift banked against each patch
  // sastrugi: ridged drifts drawn out along the latitude, in two sizes, gathered into fields
  vec3 stretch = vec3(1.0, 4.2, 1.0), grad = vec3(0.0);
  float crest = 0.0;
  for (int i = uZero; i < 2; i++) {
    float f = i == 0 ? 130.0 : 420.0, c = fp * f, w = cAA(c * 2.2) * (i == 0 ? K : k);
    if (w <= 0.0) continue;
    vec4 s = noise3d(n * stretch * f + warp * (0.35 + 0.25 * float(i)) + float(i) * 19.0 + so, c * 2.2);
    float ax = sqrt(s.x * s.x + 0.012 + c * c);
    float patch_ = smoothstep(-0.18, 0.2, noise3(n * f * 0.16 + float(i) * 31.0 + so, c * 0.16));
    float a = w * patch_ * (1.0 - bare);
    grad -= s.x / ax * s.yzw * stretch * a * (i == 0 ? 1.0 : 0.6);
    crest += (0.35 - ax * 1.6) * a * (i == 0 ? 1.0 : 0.6);
  }
  grad = cTan(grad, n);
  slope -= grad * 0.022 * snow;
  vec3 Ls = normalize(cTan(sunL, n) + 1e-4);
  shade *= 1.0 - clamp(dot(grad, Ls) * 0.09, -0.12, 0.16) * snow;
  albedo *= mix(vec3(1.0), mix(vec3(0.86, 0.92, 1.0), vec3(1.09, 1.08, 1.06), smoothstep(-0.3, 0.3, crest)), snow * (1.0 - bare));
  albedo *= 1.0 + lee * snow * 0.08;
  // the bare ice is darker, bluer and smooth, crazed by pale healed fractures
  float pc = fp * 260.0;
  float crack = (1.0 - smoothstep(0.015, 0.05 + pc * 0.8, cell3(n * 260.0 + warp * 0.6, pc).y)) * cAA(pc);
  vec3 blue = albedo * vec3(0.6, 0.79, 0.93) * (1.0 + b.x * 0.3);
  albedo = mix(albedo, mix(blue, albedo * 1.04, crack * 0.6), bare * snow);
  // crevasses open across the fall line where the ice moves over a slope
  float open = steep * smoothstep(0.02, 0.22, noise3(n * 34.0 + 47.0 + so, fp * 34.0)) * snow * white;
  float cc = fp * 520.0;
  if (open > 0.01 && cAA(cc * 1.8) > 0.0) {
    vec3 fall = normalize(cTan(bakedSlope, n) + 1e-5);
    vec2 s = cPhasor(n * 520.0 + warp * 2.0, fall * 1.3, uDetailSeed + 733u);
    float broken = smoothstep(-0.05, 0.2, noise3(n * 230.0 + so, fp * 230.0));
    float gap = smoothstep(0.82 - cc, 0.99, s.x) * broken * cAA(cc * 1.8) * open;
    albedo = mix(albedo, albedo * vec3(0.5, 0.67, 0.86), gap);
    slope += fall * s.y * 0.03 * broken * cAA(cc * 1.8) * open;
  }
}
#endif

void closeUp(vec3 n, vec3 qd, float fp, float k, float km, vec3 bakedSlope, float rawH, vec3 sunL, float sand, float rough,
             float water, inout float veg, inout float ice, inout vec3 albedo, inout vec3 detSlope, out float shade, out vec3 glow) {
  shade = 1.0; glow = vec3(0.0);
  float land = 1.0 - saturate(water * 2.5);
  k *= land; km *= land;
  float K = max(k, km);
  if (K <= 0.001) return;
#if defined(CLOSE_KIND) && CLOSE_KIND == 2
  if (km > 0.0) cCrisp(n, qd, fp, 0.5 * km, 0.5 * km, albedo, detSlope);
  closeIce(n, fp, k, km, albedo, detSlope, shade);
  return;
#elif defined(CLOSE_KIND) && CLOSE_KIND == 3
  closeVolcanic(n, qd, fp, k, km, bakedSlope, albedo, detSlope, shade, glow);
  return;
#elif defined(CLOSE_KIND) && CLOSE_KIND == 4
  closeSnow(n, qd, fp, k, km, bakedSlope, sunL, ice, albedo, detSlope, shade);
  return;
#elif defined(CLOSE_KIND) && CLOSE_KIND == 1
  if (k <= 0.001) return;
  vec3 regionC = textureLod(uAlbedo, qd, 3.5).rgb;
  vec3 sl = vec3(0.0);
  closeAirless(n, qd, fp, k * (1.0 - ice), regionC, albedo, sl);
  detSlope += sl;
  return;
#else
#ifndef CLOSE_KIND
  if (uCloseKind == 2) { if (km > 0.0) cCrisp(n, qd, fp, 0.5 * km, 0.5 * km, albedo, detSlope); closeIce(n, fp, k, km, albedo, detSlope, shade); return; }
  if (uCloseKind == 4) { closeSnow(n, qd, fp, k, km, bakedSlope, sunL, ice, albedo, detSlope, shade); return; }
  if (uCloseKind == 3) { closeVolcanic(n, qd, fp, k, km, bakedSlope, albedo, detSlope, shade, glow); return; }
  if (uCloseKind == 1) {
    // barren regolith keeps the first round path, crater counts, seeding and close range strength exactly
    if (k <= 0.001) return;
    vec3 regionC = textureLod(uAlbedo, qd, 3.5).rgb;
    vec3 sl = vec3(0.0);
    closeAirless(n, qd, fp, k * (1.0 - ice), regionC, albedo, sl);
    detSlope += sl;
    return;
  }
#endif
  // geology-coloured rock has no litho layer (uCloseR2.z = 0): keep its baked red/cream micro contrast gentle
  float geo = 1.0 - uCloseR2.z;
  // honeycomb crackle and uniform grain read as noise at 1.35-1.8 radii: damp them with footprint
  float noiseFar = mix(1.0, R2_NOISE_FAR, smoothstep(R2_NOISE_FP_LO, R2_NOISE_FP_HI, fp));
  vec3 regionC = textureLod(uAlbedo, qd, 3.5).rgb;
  uint seed = uDetailSeed + 211u;
  // ------------------------------------------------------------------------------- landform frame shared by all units
  vec3 nmC = textureLod(uNormalMap, qd, 3.0).xyz * 2.0 - 1.0, nmR = textureLod(uNormalMap, qd, 4.5).xyz * 2.0 - 1.0;
  vec3 swirl = noise3d(n * 62.0 + 17.0, fp * 62.0).yzw;
  // the hill field: highs carry bare rock and mesas, gullies run down it, lows collect sand and evaporites
  vec3 hp = n * 30.0 + swirl * 0.22 + 41.0;
  vec4 H = cFbm(hp, fp * 30.0, 3);
  // fall line: must vary more slowly than the coarsest gully cell, or the stripes curl into loops
  vec3 tilt = cTan(noise3d(hp, fp * 30.0).yzw, n);
  float steep = smoothstep(0.06, 0.42, length(bakedSlope) * 0.65 + length(cTan(nmC, n)) * 0.55);
  vec3 nmL = textureLod(uNormalMap, qd, 2.0).xyz * 2.0 - 1.0;
  vec3 fall = mix(cTan(nmC, n), cTan(nmL, n), steep) * uTerrain.y * 1.4 + cTan(nmR, n) * 0.7 - tilt * 0.06 * (1.0 - 0.6 * steep) + cTan(swirl, n) * 0.012;
  float vegW = saturate(veg * 1.5) * (1.0 - ice);
  float dry = (1.0 - vegW) * (1.0 - ice);

  Ero e = Ero(vec3(0.0), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
  if (k > 0.0) e = cErosion(n, fp, fall, 120.0, mix(0.2, 0.55, steep), seed, 5);

  // tone of the baked material against its surroundings: dark units read as bedrock, bright ones as fill
  float lum = cLum(albedo), lumR = max(cLum(regionC), 1e-3);
  float darker = clamp((lumR - lum) / lumR, -0.5, 0.5);

  float ragged = noise3(n * 170.0 + 3.0, fp * 170.0) * 0.025 + e.h * 0.03;
  float hill = H.x + darker * 0.55 + ragged;
  float rocky = saturate(cStep(0.03 + sand * 0.05, hill, 0.04 + fp * 40.0) + steep);
  // sand seas: broad contiguous fields in the lows
  float ef = noise3(n * 11.0 + swirl * 0.08 + 77.0, fp * 11.0) + 0.3 * noise3(n * 33.0 + 7.0, fp * 33.0);
  float erg = sand * cStep(0.04, ef - darker * 0.6 - H.x * 0.35 + ragged, 0.09) * (1.0 - cStep(0.14, hill, 0.1)) * (1.0 - steep);
  rocky *= 1.0 - erg;

  // ---- crinkle the colour boundaries along the landforms and give them harder edges than the texels can hold
  if (k > 0.0) {
    vec3 shift = cTan(e.slope * 0.35 + H.yzw * 0.03 + swirl * 0.2, n);
    vec3 q2 = normalize(qd + shift * uTerrain.w * 1.1);
    vec4 a2 = textureLod(uAlbedo, q2, 0.0);
    vec3 m2 = textureLod(uMaterial, q2, 0.0).rgb;
    float same = (1.0 - saturate(m2.r * 6.0)) * (1.0 - saturate(abs(m2.g - ice) * 2.0));
    float l2 = cLum(a2.rgb);
    float boost = clamp(1.0 + (l2 - lumR) / lumR * 0.45, mix(0.75, R2_GEO_BOOST_LO, geo), mix(1.3, R2_GEO_BOOST_HI, geo));
    vec3 a0 = textureLod(uAlbedo, qd, 0.0).rgb;
    albedo = max(albedo + (a2.rgb * boost - a0) * mix(0.65, R2_GEO_CRINKLE, geo) * same * k * (1.0 - ice), vec3(0.0));   // keeps geology colour
  }

  vec3 slope = vec3(0.0);
  vec3 so = cSeed(911u);

  // ------------------------------------------------------------------------------------------ middle distance layer
  Ero m = Ero(vec3(0.0), 0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
  bool midWork = km > 0.001 || (uCloseR2.z > 0.5 && k > 0.0);
  if (midWork) m = cErosion(n, fp, fall, 43.0, mix(0.2, 0.5, steep), seed + 97u, 2);
  float network2 = midWork ? smoothstep(-0.12, 0.2, noise3(n * 19.0 + 71.0 + so, fp * 19.0) + rocky * 0.12 + steep * 0.25) : 0.0;
  if (km > 0.001) {
    cCrisp(n, qd, fp, mix(0.6, R2_GEO_TONE, geo) * km * (1.0 - ice * 0.7), mix(0.65, R2_GEO_RELIEF, geo) * km * (1.0 - ice * 0.85), albedo, slope);
    // broad valley systems: pale washes in dry country, dark ribbons in green country, bare spurs between
    float w = km * (1.0 - erg) * (1.0 - min(ice * 1.15, 0.95)) * (1.0 - 0.65 * vegW) * mix(0.55, 1.0, smoothstep(0.02, 0.18, steep));       // deep snow stays soft: no frost ferns on it
    slope += m.slope * (0.007 + 0.12 * steep + 0.016 * rocky) * w;
    float line = smoothstep(0.45, 0.95, m.valley) * network2;
    vec3 washC = mix(albedo * 1.2, uCloseSand, 0.22);
    washC *= min(1.0, cLum(albedo) * 1.35 / max(cLum(washC), 1e-3));
    washC = mix(washC, albedo * vec3(0.62, 0.74, 0.62), saturate(vegW * 1.6));
    albedo = mix(albedo, washC, line * w * (1.0 - steep * 0.7) * mix(0.75, 0.3, sand) * mix(0.35, 1.0, smoothstep(0.02, 0.16, steep)));
    albedo *= 1.0 - m.ridge * rocky * dry * w * 0.14 + m.crest * steep * w * 0.15 - m.valley * steep * w * 0.12;
  }

  // ------------------------------------------------------------------------------------ colour from rock and drainage
  float exposed = 0.0;
#if !defined(CLOSE_KIND) || defined(CLOSE_LITHO)
  if (uCloseR2.z > 0.5) {
    float rel = cRelief(qd, 6.0);
    float firm = (1.0 - erg) * (1.0 - ice) * (1.0 - water);
    float lines = saturate(max(smoothstep(0.5, 0.95, e.valley), smoothstep(0.5, 0.95, m.valley) * network2 * K));
    // bedrock shows on steep ground, crests and spurs; each formation has its own colour and outcrops along the contours
    float jitter = noise3(n * 130.0 + 5.0 + so, fp * 130.0) * 0.35 * cAA(fp * 130.0)
                 + noise3(n * 390.0 + so, fp * 390.0) * 0.15 * cAA(fp * 390.0);
    float crag = smoothstep(0.04, 0.4, length(bakedSlope));
    exposed = smoothstep(0.2, 0.8, steep * 0.45 + crag * 0.45 + max(rel, 0.0) * 0.5 + e.ridge * steep * 0.3 + rocky * 0.08 - max(-rel, 0.0) * 0.6 - lines * 0.4 + jitter * 0.6) * firm * (1.0 - vegW * 0.82);
    exposed *= 0.2 + 0.8 * smoothstep(0.02, 0.28, max(crag, steep));          // no contour loops on flat ground
    float nearly = 1.0 - smoothstep(0.00025, 0.0007, fp);
    float zf = uCloseGeo.z;
    float z = rawH * zf + noise3(n * 8.0 + 3.0 + so, fp * 8.0) * 1.8
            + noise3(n * 71.0 + 19.0 + so, fp * 71.0) * 0.8 * cAA(fp * 71.0)
            + (e.h * 1.1 + m.h * 0.7) * crag + jitter * 0.2;
    float dz = (length(bakedSlope) + 0.03) / max(uCloseGeo.x, 1e-4) * zf * fp + fp * 90.0;
    float j = floor(z), wz = clamp(dz, 0.28, 0.5);
    vec3 bed = mix(cBed(j), cBed(j + 1.0), smoothstep(1.0 - wz, 1.0, z - j));
    bed = mix(bed, (uCloseBeds[0] + uCloseBeds[1] + uCloseBeds[2] + uCloseBeds[3] + uCloseBeds[4]) * 0.2, smoothstep(0.5, 1.2, dz));
    float la = cLum(albedo);
    vec3 tint = bed * mix(1.0, clamp(la / max(cLum(bed), 0.02), 0.5, 1.7), 0.65);
    albedo = mix(albedo, tint, exposed * uCloseGeo.y * 0.72 * K);
    // thin beds ruled across the exposed faces
    float z3 = z * 3.3, c3 = dz * 3.3;
    float thin = hash1(ivec3(int(floor(z3)), 31, 7), uDetailSeed + 305u) - 0.5;
    float torn = smoothstep(-0.18, 0.2, noise3(n * 75.0 + 15.0 + so, fp * 75.0));            // beds show clearly only in places
    albedo *= 1.0 + thin * 0.13 * (0.1 + 0.9 * torn) * (1.0 - smoothstep(0.2, 0.6, c3)) * exposed * crag * uCloseGeo.y * k;
    // old stable gravel darkens (desert varnish, lag, lichen) wherever no water has crossed it lately
    float age = noise3(n * 47.0 + swirl * 0.5 + 9.0 + so, fp * 47.0)
              + 0.55 * noise3(n * 140.0 + swirl + so, fp * 140.0) * cAA(fp * 140.0)
              + 0.3 * noise3(n * 400.0 + so, fp * 400.0) * cAA(fp * 400.0);
    float stable = cStep(0.08, age + rel * 0.55 - m.h * 0.1 - e.h * 0.2, 0.05 + fp * 160.0) * (1.0 - smoothstep(0.1, 0.5, steep)) * firm * (1.0 - sand * 0.7) * (1.0 - vegW);
    stable *= 1.0 - saturate(lines * 1.2);
    albedo = mix(albedo, albedo * mix(vec3(0.72, 0.7, 0.72), vec3(0.68, 0.57, 0.53), uCloseGeo.w), stable * mix(0.5, 0.8, nearly) * K * mix(0.5, 1.0, uCloseGeo.w));
    // the dark units are rock: channels eat back into them in branching pale fingers, spurs between stay darkest
    float unit = smoothstep(0.05, 0.24, darker + (noise3(n * 95.0 + 71.0 + so, fp * 95.0) * cAA(fp * 95.0) - rel * 0.25) * 0.08) * firm * (1.0 - vegW);
    if (unit > 0.01) {
      float cut = saturate(smoothstep(0.25, 0.75, m.valley + noise3(n * 260.0 + so, fp * 260.0) * 0.18 * cAA(fp * 260.0)) * network2 * 1.25 + smoothstep(0.4, 0.85, e.valley) * 0.85);
      vec3 silt = mix(regionC * 1.18, uCloseSand, 0.3 * uCloseGeo.w);
      albedo = mix(albedo, silt, cut * unit * mix(0.3, 0.68, nearly) * K);
      albedo *= 1.0 - unit * (1.0 - cut) * (0.08 + 0.13 * max(m.ridge, e.ridge)) * K;
    }
    // and on the pale ground between them, tongues of dark rock and lag show on every spur
    float spurs = smoothstep(0.35, 0.85, max(m.ridge * 0.9, e.ridge)) * smoothstep(-0.05, 0.25, noise3(n * 33.0 + 3.0 + so, fp * 33.0) + rel * 0.35);
    spurs *= (1.0 - unit) * firm * (1.0 - vegW) * (1.0 - sand * 0.85) * smoothstep(0.03, 0.18, steep);   // slopes only
    albedo = mix(albedo, mix(albedo * 0.7, bed * 0.8, 0.35), spurs * 0.55 * K);
    // fine sediment settles in the hollows and along the channels; wet ground there grows dark instead
    float hollow = smoothstep(0.08, 0.7, -rel + jitter * 0.3) * firm * (1.0 - steep);
    vec3 fines = mix(mix(albedo * 1.16, uCloseSand * 1.06, 0.3 * uCloseGeo.w + 0.06), albedo * vec3(0.68, 0.76, 0.66), saturate(veg * 2.2));
    albedo = mix(albedo, fines, saturate(hollow * 0.6 + lines * (1.0 - steep) * (1.0 - vegW) * 0.28 * smoothstep(0.01, 0.12, steep)) * K);
    // aprons of debris where steep country meets the flat: pale fans striped by shifting channels
    float apron = smoothstep(0.07, 0.24, length(cTan(nmC, n)) * uTerrain.y) * (1.0 - smoothstep(0.08, 0.3, length(bakedSlope))) * firm * (1.0 - vegW * 0.7);
    if (apron > 0.01) {
      vec3 fd = normalize(cTan(fall, n) + 1e-6);
      float fa = fp * 190.0 * 1.7, fw = cAA(fa);
      float stripe = 0.0;
      if (fw > 0.0) stripe = cPhasor(n * 190.0 + swirl * 0.7, normalize(cross(n, fd)) * 1.7, seed + 501u).x * fw;
      albedo = mix(albedo, mix(albedo * 1.15, uCloseSand, 0.18), apron * K * saturate(0.45 + stripe * 0.55));
      slope += normalize(cross(n, fd)) * stripe * 0.008 * apron * K;
    }
  }
#endif

  // ----------------------------------------------------------------------------------------------- mesas and strata
  float capTop = 0.0;
  // (scarps turn into busy squiggles once they are only a few pixels wide: they leave before the rest does)
  float mesaW = rocky * dry * (1.0 - smoothstep(0.25, 0.7, steep)) * (0.18 + 0.82 * sand) * (1.0 - 0.75 * smoothstep(0.0002, 0.00042, fp));
  if (uCloseR2.w > 0.5) mesaW *= mix(0.2, 1.0, smoothstep(0.02, 0.14, length(bakedSlope) + length(cTan(nmR, n)) * 0.6));
  if (mesaW > 0.01 && k > 0.0) {
    float f = 66.0, c = fp * f;
    vec4 m = cFbm(n * f + swirl * 0.45, c, 6);
    float gl = max(length(cTan(m.yzw, n)), 0.45);                               // per lattice unit
    float v = m.x + e.h * 0.1 + noise3(n * 340.0, fp * 340.0) * 0.014;         // gullies notch the escarpments
    vec3 up = cTan(m.yzw, n) / gl;                                              // uphill
    float px = max(gl * c, 0.004);                                              // change of v per pixel
    vec3 Lt = cTan(sunL, n);
    vec3 Ls = normalize(Lt + normalize(cross(n, vec3(0.2, 1.0, 0.1)) + 1e-5) * 0.35 + 1e-4);
    float lit = dot(-up, Ls);                                                   // does the scarp face the sun
    float vs = v + dot(cTan(m.yzw, n), Ls) * 0.0007 * f;
    float top = 0.0, cliff = 0.0, foot = 0.0, cast_ = 0.0, top2 = 0.0;
    for (int i = 0; i < 2; i++) {
      float t = i == 0 ? -0.04 : 0.2;
      float on = cStep(t, v, px * 0.6);
      float face = on * (1.0 - cStep(t + max(0.024, px * 2.6), v, px));         // the cliff band at the edge
      float apron = (1.0 - on) * smoothstep(t - 0.1, t, v);                      // talus below it
      if (i == 0) top = on; else top2 = on;
      cliff = max(cliff, face); foot = max(foot, apron);
      cast_ = max(cast_, (1.0 - on) * cStep(t, vs, px));                         // shadow of the step toward the sun
    }
    float w = mesaW * k;
    slope -= up * cliff * 0.65 * w;                                             // faces look downhill
    slope -= up * foot * 0.12 * w;
    // hard varnished caprock on the benches, pale talus fans below, banded beds on the faces
    float cap = top * (1.0 - cliff);
    capTop = cap * mesaW;
    vec3 capC = mix(albedo, uCloseRock * 0.82, 0.5);
    albedo = mix(albedo, capC, cap * w);
    albedo = mix(albedo, capC * vec3(0.78, 0.72, 0.74), top2 * (1.0 - cliff) * w * 0.8);
    float spur = noise3(n * 420.0 + e.slope * 1.4, fp * 420.0);
    vec3 talus = mix(albedo, uCloseSand, 0.3) * (1.08 + spur * 0.4);
    albedo = mix(albedo, talus, foot * 0.55 * w);
    float bed = sin(v * 105.0 + noise3(n * 380.0, fp * 380.0) * 1.2) * cAA(px * 105.0 / 6.283);
    vec3 face = albedo * vec3(0.88, 0.78, 0.73) * (1.0 + bed * mix(0.16, R2_GEO_BED, geo)) * (1.0 + clamp(lit, -1.0, 1.0) * 0.4 + spur * 0.25);
    albedo = mix(albedo, face, cliff * w);
    float jf = 430.0, jc = fp * jf, jw = cAA(jc);
    if (jw > 0.0) {
      vec4 j = cell3(n * jf * vec3(1.0, 1.7, 0.75) + swirl * 1.4, jc * 1.7);
      float crack = 1.0 - smoothstep(0.015, 0.07 + jc * 0.9, j.y);
      float jg = smoothstep(-0.05, 0.2, noise3(n * 160.0 + 9.0, fp * 160.0));
      albedo *= 1.0 - crack * jg * cap * R2_MESA_CRACK * w * jw * noiseFar;
      albedo *= 1.0 + (j.z - 0.5) * R2_MESA_CELL * cap * w * jw * noiseFar;
    }
    shade *= 1.0 - cast_ * 0.42 * w;
  }

  // ------------------------------------------------------------------------------- dissected rock, washes, drainage
  if (k > 0.0) {
    float w = k * (1.0 - erg) * (1.0 - ice) * (1.0 - 0.75 * capTop);
    float relief = mix(0.006, 0.27, steep) + rocky * 0.045;
    slope += e.slope * relief * w - cTan(H.yzw, n) * rocky * 0.012 * k;
    float dw = w * dry;
    vec3 Ls = normalize(cTan(sunL, n) + normalize(cross(n, vec3(0.2, 1.0, 0.1)) + 1e-5) * 0.45 + 1e-4);
    float shadeSide = clamp(dot(e.slope, Ls), -1.0, 1.0);
    shade *= 1.0 + shadeSide * (shadeSide < 0.0 ? 0.34 : 0.14) * min(steep + 0.05 * vegW * (1.0 - erg), 1.0) * (1.0 - 0.9 * smoothstep(0.35, 0.85, ice)) * k;
    float line = smoothstep(0.55, 0.98, e.valley);
    // pale sediment lines the washes of the plains, shadowed floors darken the gorges; crests are bare dark rock
    vec3 wash = mix(albedo * 1.28, uCloseSand * 1.05, 0.35);
    // on dark ground under a bright sand colour the washes would turn into chalk lines
    if (uCloseR2.z > 0.5) wash *= min(1.0, cLum(albedo) * 1.45 / max(cLum(wash), 1e-3));
    // where the geology bake has a drainage network, the new washes and trunks follow it instead of their own noise
    float network = smoothstep(-0.08, 0.2, noise3(n * 52.0 + 19.0, fp * 52.0) + rocky * 0.16 + steep * 0.3);
#ifdef GEOLOGY
    if (uWashes > 0.0) {
      float drain = textureLod(uDrainMap, qd, 1.5).r;
      network = smoothstep(0.06, 0.36, drain + rocky * 0.03 + steep * 0.05);
    }
#endif
    float plain = mix(0.2, 1.0, smoothstep(0.02, 0.16, steep));      // washes stay faint on level ground
    albedo = mix(albedo, wash, line * network * dw * (1.0 - steep) * mix(0.55, 0.28, sand) * plain);
    albedo *= 1.0 - e.valley * dw * steep * 0.2;
    albedo *= 1.0 + e.crest * dw * steep * 0.3;
    albedo = mix(albedo, albedo * vec3(0.86, 0.82, 0.81), (1.0 - line) * e.ridge * dw * rocky * plain);
    // trunk channels
    float thread = e.main * (1.0 - steep) * network;
    albedo = mix(albedo, wash * 1.08, thread * dw * mix(0.42, 0.24, sand) * plain);
  }

  // --------------------------------------------------------------------------------------------- gravel plains, pans
  {
    float w = k * dry * (1.0 - rocky) * (1.0 - erg);
    if (w > 0.01) {
      vec4 g = cFbm(n * 210.0 + swirl * 1.1, fp * 210.0, 6);
      float lag = cStep(0.06, g.x + ef * 0.15, 0.05 + fp * 300.0);
      albedo *= 1.0 + (0.4 - lag) * 0.2 * w;
      vec4 so2 = cFbm(n * 95.0 + swirl * 1.4 + 63.0, fp * 95.0, 6);
      float soil = cStep(0.08, so2.x, 0.008 + fp * 130.0), pale = cStep(0.13, -so2.x, 0.012 + fp * 130.0);
      float cold = (1.0 - sand) * (1.0 - 0.7 * uCloseR2.z);              // rock and drainage colour replaces these patches
      albedo *= mix(vec3(1.0), vec3(0.8, 0.76, 0.72), soil * cold * w);
      albedo *= mix(vec3(1.0), vec3(1.17, 1.13, 1.04), pale * cold * w);
      slope -= cTan(so2.yzw, n) * 0.014 * cold * w;
      // pale pans only on the floors of the deepest basins, ringed by a damp dark margin, with polygon cracks
      float pf = -H.x - darker * 0.4 + noise3(n * 130.0 + swirl * 0.35 + 131.0, fp * 130.0) * 0.12 + g.x * 0.08;
      float flatW = sand * (1.0 - steep);
      float pan = smoothstep(0.28, 0.4, pf) * flatW;
      float rim = smoothstep(0.22, 0.28, pf) * (1.0 - smoothstep(0.28, 0.34, pf)) * flatW;
      float pc = fp * 640.0;
      float poly = (1.0 - smoothstep(0.02, 0.09 + pc, cell3(n * 640.0, pc).y)) * cAA(pc);
      vec3 salt = mix(albedo * 1.4, vec3(0.62, 0.45, 0.26), 0.45 + g.x * 0.35) * (1.0 - poly * R2_PAN_POLY * noiseFar);
      albedo = mix(albedo, salt, pan * w * 0.6);
      albedo = mix(albedo, albedo * 0.88, rim * w);
    }
  }

  // ------------------------------------------------------------------------------------------------------ sand seas
  if (uCloseR2.y > 0.5) {
    // (the sand mask is widened a little: thin sheets and barchan country surround every sand sea)
    float reach = sand * cStep(-0.1, ef - darker * 0.6 - H.x * 0.35 + ragged, 0.16) * (1.0 - cStep(0.17, hill, 0.12)) * (1.0 - steep) * dry;
    // dunes gather into separate fields; a world with few of them gets few fields, not a thin ripple everywhere
    float fields = noise3(n * 12.0 + swirl * 0.06 + 131.0 + so, fp * 12.0) + 0.35 * noise3(n * 31.0 + 17.0 + so, fp * 31.0);
    reach *= smoothstep(-0.02, 0.14, fields - (0.42 - 0.75 * uCloseDunes.x)) * smoothstep(0.0, 0.2, uCloseDunes.x);
    if (reach > 0.02) cDunes(n, fp, k * dry, km * dry, cTan(nmR, n), steep, reach, H.x, seed, swirl, albedo, slope, shade);
  }
#ifdef CLOSE_R1_DUNES
  else if (erg * dry * k > 0.01 * k && k > 0.0) {
    float w = erg * dry * k;
    vec3 east = normalize(vec3(n.z, 0.0, -n.x) + 1e-5), north = cross(n, east);
    float turn = noise3(n * 3.5 + 5.0, fp * 3.5) * 0.9;
    vec3 wind = normalize(east * cos(turn) + north * sin(turn));
    vec3 cw = swirl * 0.06 + noise3d(n * 130.0, fp * 130.0).yzw * 0.04;
    // great ridges (draa) and the dunes riding on them, set at an angle
    float big = 0.5;
    for (int i = 0; i < 2; i++) {
      float f = i == 0 ? 230.0 : 640.0, c = fp * f, aw = cAA(c * 1.15);
      if (aw <= 0.0) continue;
      vec3 dir = i == 0 ? wind : normalize(wind * 0.6 + cross(n, wind));
      vec2 s = cPhasor(n * f * 0.6 + cw * (i == 0 ? 0.7 : 1.5), dir * 1.55, seed + 301u + uint(i) * 11u);
      float ph = atan(s.y, s.x + 1e-4);
      float sk = ph + 0.75 * sin(ph);                                           // gentle stoss side, steep lee
      float hh = 0.5 + 0.5 * cos(sk);
      float dsk = -sin(sk) * (1.0 + 0.75 * cos(ph));                            // twice d hh / d phase
      // dunes swell and die out; the small ones crowd the flanks of the great ridges and leave the corridors clean
      float swell = smoothstep(-0.3, 0.25, noise3(n * f * 0.28 + 61.0 + float(i), c * 0.28));
      float a = aw * (i == 0 ? 0.65 + 0.35 * swell : swell * (0.25 + 0.75 * smoothstep(0.15, 0.7, big))) * smoothstep(0.15, 0.85, erg);
      if (i == 0) big = hh;
      slope -= dir * dsk * (i == 0 ? 0.22 : 0.1) * a * w;
      vec3 crest = mix(albedo, uCloseSand * vec3(1.0, 0.86, 0.72), 0.5) * 1.1, hollow = mix(albedo, vec3(cLum(albedo)) * vec3(1.38, 1.02, 0.66), 0.42) * (i == 0 ? 0.98 : 0.8);
      float tone = smoothstep(0.25, 0.95, hh) + dsk * 0.22;
      albedo = mix(albedo, mix(hollow, crest * (i == 0 ? 0.9 : 1.0), saturate(tone)), (i == 0 ? 0.68 : 0.34) * a * w);
      shade *= 1.0 - saturate(-dsk * 0.8) * (i == 0 ? 0.28 : 0.1) * a * w;
    }
    float rc = fp * 1750.0, rw = cAA(rc * 1.2);
    if (rw > 0.0) {
      vec3 dir = normalize(wind * 0.8 - cross(n, wind) * 0.6);
      vec2 s = cPhasor(n * 1150.0 + cw * 3.0, dir * 1.5, seed + 331u);
      float a = rw * (0.35 + 0.65 * (1.0 - big)) * smoothstep(0.2, 0.9, erg);
      slope -= dir * (-s.y) * 0.07 * a * w;
      albedo *= 1.0 + s.x * 0.09 * a * w;
    }
  }
#endif

  // ----------------------------------------------------------------------------------------------------- vegetation
  if (vegW > 0.02 && k > 0.0) {
    float w = k * vegW;
    vec4 st = cFbm(n * 150.0 + swirl * 0.9, fp * 150.0, 6);
    float score = st.x + (e.valley - 0.25) * 0.2 - e.ridge * 0.1 + (veg - 0.55) * 0.45 - steep * 0.05;
    float stand = cStep(0.02, score, 0.015 + fp * 330.0);                       // woodland against open ground
    vec3 forest = albedo * vec3(0.7, 0.78, 0.7);
    vec3 open = mix(albedo, vec3(cLum(albedo)) * vec3(1.35, 1.2, 0.82), 0.3) * 1.1;
    albedo = mix(albedo, mix(open, forest, stand), 0.75 * w);
    // a patchwork of heath, scrub and soil at a finer scale
    float f2 = 560.0, c2 = fp * f2;
    albedo *= 1.0 + vec3(0.2, 0.08, -0.06) * (noise3(n * f2 + swirl, c2) + 0.5 * noise3(n * f2 * 2.3 + 4.0, c2 * 2.3)) * w * cAA(c2) * (1.0 - 0.5 * stand);
    float f = 980.0, c = fp * f, aw = cAA(c);
    if (aw > 0.0) {
      vec4 b = cell3(n * f * 0.9 + swirl * 2.0 + st.yzw * 0.4, c * 0.9);
      albedo *= 1.0 + ((b.r - 0.45) * 0.52 + (b.z - 0.5) * 0.14) * w * aw * (0.3 + 0.7 * stand);
      slope -= cTan(noise3d(n * f * 0.7, c * 0.7).yzw, n) * 0.06 * w * aw * stand;
    }
    // hill relief shows through the canopy: shaded gullies, sunlit drier spurs (quiet on flat ground, or it reads as combed)
    float hilly = 0.08 + 0.92 * smoothstep(0.05, 0.45, steep);
    slope += e.slope * 0.055 * hilly * w;
    float lie = smoothstep(-0.05, 0.25, noise3(n * 58.0 + 29.0, fp * 58.0) + steep * 0.4);
    albedo *= 1.0 - e.valley * (0.1 + 0.14 * lie) * hilly * w;
    albedo = mix(albedo, albedo * vec3(1.35, 1.24, 1.02), e.crest * lie * hilly * w * 0.55);
    // galleries along the valley floors, with water showing in the wettest trunks
    float thread = e.main * (1.0 - smoothstep(0.2, 0.7, steep)) * smoothstep(0.04, 0.3, noise3(n * 47.0 + 2.0, fp * 47.0));
    albedo = mix(albedo, albedo * vec3(0.6, 0.74, 0.62), thread * w * 0.3);
    albedo = mix(albedo, vec3(0.035, 0.065, 0.07), smoothstep(0.85, 1.0, thread) * w * 0.28 * smoothstep(0.4, 0.75, veg));
    // ridge crests thin out to rock and heath
    albedo = mix(albedo, mix(uCloseRock, albedo, 0.45), e.ridge * smoothstep(0.04, 0.3, steep) * w * 0.45);
  }

  // ---------------------------------------------------------------------------------------- snow, rock and glaciers
  if (ice > 0.02 && k > 0.0) {
    float mountainous = smoothstep(0.04, 0.3, steep);
    // snow lies in gullies and on benches; crests and steep faces shed it
    vec4 nz = cFbm(n * 430.0, fp * 430.0, 3);
    float score = (ice - 0.46) * 1.35 - e.hc * mountainous * 0.95 - (e.h - e.hc) * mountainous * 0.5 - e.crest * mountainous * 0.5
                + (e.valley - 0.3) * 0.2 + nz.x * 0.09 + mountainous * 0.06;
    float frag = noise3(n * 1100.0 + e.slope * 0.8, fp * 1100.0) * cAA(fp * 1100.0) + 0.6 * noise3(n * 2500.0, fp * 2500.0) * cAA(fp * 2500.0);
    float cover = smoothstep(-0.32 - fp * 90.0, 0.36 + fp * 90.0, score + frag * 0.13);
    float deep = smoothstep(0.55, 0.92, ice);                     // snowfields keep their baked colour and soft shape
    float partial = saturate(max(mountainous, 1.0 - abs(ice * 2.0 - 1.0))) * (1.0 - 0.9 * deep);
    float newIce = mix(ice, cover, partial * k);
    // recover the two materials the texel blended
    vec3 bare = mix(albedo, uCloseRock * (0.7 + 0.5 * saturate(0.5 + nz.x)), saturate(ice * 2.2));
    bare *= 1.0 - mountainous * 0.18;
    vec3 snowy = mix(albedo, uCloseSnow * 0.86, saturate(0.92 - ice * 0.2));
    snowy *= 1.0 + nz.x * 0.09 + frag * 0.03 - e.valley * 0.1;
    albedo = mix(albedo, mix(bare, snowy, cover), partial * k);
    slope += e.slope * mix(0.025, 0.12, mountainous) * newIce * k * (1.0 - 0.9 * deep) - cTan(nz.yzw, n) * 0.012 * newIce * k;
    // glaciers: tongues in the main valleys, striped with moraine along the flow, crevassed across it
    float tongue = e.main * mountainous * smoothstep(0.5, 0.9, ice);
    vec3 d = normalize(cTan(fall, n) + 1e-6);
    float cm = fp * 900.0;
    if (tongue > 0.01 && cAA(cm) > 0.0) {
      vec2 s = cPhasor(n * 380.0, normalize(cross(n, d)) * 2.1, seed + 401u);
      float moraine = smoothstep(0.55, 1.0, s.x) * cAA(fp * 800.0);    // broad soft band, not a sliver
      albedo = mix(albedo, vec3(0.5, 0.62, 0.72) * cLum(uCloseSnow), tongue * k * 0.5);
      albedo = mix(albedo, mix(albedo * 0.84, uCloseRock, 0.3), moraine * tongue * k * R2_MORAINE);
    }
    // crevasse fields on moderate slopes and over the broad ice: faint, broken, blue-grey, steep glacier ground only
    float field = smoothstep(0.08, 0.28, noise3(n * 120.0 + 13.0, fp * 120.0)) * newIce;
    field *= mix(R2_CREV_FLAT, 1.0, smoothstep(R2_CREV_SLOPE_LO, R2_CREV_SLOPE_HI, steep));
    float cf = 640.0, cc = fp * cf;
    if (field > 0.01 && cAA(cc * R2_CREV_AA) > 0.0) {
      vec2 s = cPhasor(n * cf + swirl * 1.6, d * 1.7, seed + 421u);
      // a patch gate breaks each stroke into short segments instead of continuous hairlines
      float broken = smoothstep(R2_CREV_BREAK_LO, R2_CREV_BREAK_HI, noise3(n * 260.0 + 47.0 + so, fp * 260.0));
      float crev = smoothstep(R2_CREV_START - cc, 0.99, s.x) * cAA(cc * R2_CREV_AA) * broken;
      albedo = mix(albedo, albedo * vec3(R2_CREV_TINT_R, R2_CREV_TINT_G, R2_CREV_TINT_B), crev * field * k * R2_CREV_STRENGTH);
      slope += d * s.y * 0.022 * field * k * cAA(cc * R2_CREV_AA) * broken;       // relief kept, strokes shortened
    }
    // wind carved sastrugi and drift banding on the open snow
    float open = newIce * (1.0 - mountainous) * k;
    if (open > 0.01) {
      vec4 dr = cFbm(n * vec3(120.0, 300.0, 120.0) + swirl * 0.9, fp * 300.0, 3);
      albedo *= 1.0 + dr.x * vec3(0.12, 0.1, 0.07) * open;
      slope -= cTan(dr.yzw * vec3(0.5, 1.2, 0.5), n) * 0.025 * open;
    }
    ice = newIce;
  }

  // fine grain everywhere: stones, scrub and outcrops at the limit of resolution, one more octave per approach step
  for (int i = 0; i < 3; i++) {
    float f = i == 0 ? 1450.0 : (i == 1 ? 3300.0 : 7600.0), c = fp * f, aw = cAA(c);
    if (aw <= 0.0 || k <= 0.0) break;
    vec4 g = noise3d(n * f * 0.8 + e.slope * 0.6 + float(i) * 11.0, c * 0.8);
    float amount = (0.06 + 0.1 * rocky * dry) * (1.0 - ice * 0.8) * (1.0 - erg * 0.7) * (1.0 - 0.2 * float(i))
                 * R2_GRAIN_SCALE * noiseFar * mix(1.0, R2_GEO_GRAIN, geo);
    albedo *= 1.0 + g.x * amount * 1.6 * aw * k;
    slope -= cTan(g.yzw, n) * (0.018 + 0.03 * rocky * dry) * aw * k * (1.0 - erg);
  }

  // ------------------------------------------------------------------------------------------------ extras
  if (uCloseR2.w > 0.5) {
    // salt crusts and tide marks ring the shores of dry basins
    float shore = textureLod(uMaterial, qd, 2.2).r;
    if (uCloseSalt > 0.0 && shore > 0.01 && water < 0.25) {
      float v = shore + noise3(n * 240.0 + 3.0 + so, fp * 240.0) * 0.16 * cAA(fp * 240.0)
              + noise3(n * 700.0 + so, fp * 700.0) * 0.08 * cAA(fp * 700.0);
      float where = smoothstep(-0.12, 0.28, noise3(n * 74.0 + 41.0 + so, fp * 74.0));                // flats on some shores only
      float crust = cStep(0.17 - where * 0.12, v, 0.012 + fp * 40.0) * (1.0 - saturate(veg * 3.0)) * (1.0 - ice) * uCloseGeo.w * where * uCloseSalt;
      float bands = 0.5 + 0.5 * sin(v * 130.0) * cAA(fp * 900.0);
      vec3 pale = mix(albedo * 1.35, vec3(0.62, 0.55, 0.43) * saturate(cLum(albedo) * 4.0), 0.5);
      albedo = mix(albedo, pale * (0.84 + 0.28 * bands), crust * 0.68 * K);
    }
  }
  detSlope += slope;
#endif
}
`;
})();
