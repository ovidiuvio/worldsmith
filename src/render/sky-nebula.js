// Nebulae, variant B: painted by process, in two dimensions.  See docs/SKY.md (module "nebula").
//
//   chunk "skynebula":  void skyNebulaLayer(SkyRay r, inout SkyAcc a)   composites the objects over what the galaxy layer has put together
//   WS.render.skyModules.nebula = { layout(ctx) }   (the layout pushes the exciting stars to ctx.shared.brightStars: the stars module draws them)
//
// The idea.  A real nebula is not a volume that one sees through: it is a few thin, sharp structures (ionisation fronts, shock filaments, the lit
// faces of dust clouds) on a soft glow, in front of dark silhouettes.  So every object is a small library of generators that paint those
// structures directly on the tangent plane at the object's centre (gnomonic projection of the direction of the texel: no cube seams, no ray
// marching), the way an astrophotographer processes a picture:
//   - thin filaments: the threads of a supernova remnant (each its own smooth curve along the shell), strands of swept dust as random tapered strokes
//     on a cell grid (nbSegs, reflection nebulae and arcs), each in its own element (S sulphur, H hydrogen,
//     O oxygen, R reflection), with the footprint of the texel widening the lines (energy conserving anti-aliasing);
//   - signed distance fields lit from the exciting star (pillars: relief shaded cloud walls with a bright ionisation front, translucent edges);
//   - soft optical depth (softplus) of dust over the glow, lit on its rims by the star: lanes, clumps, silhouettes;
//   - ridged and stretched multifractals for fibres, a power-law field of cometary globules whose tails point away from a common light.
// Objects are composited far to near with skyOver (faint arcs, then glow, then dark globules), so dust darkens what is behind it.
//
// Intent keys of ctx.intent (every key is optional; {} gives the best default sky: one hero beside the planet in the default view, one or two
// smaller objects elsewhere, a globule field near the hero, a faint arc and faint wisps):
//   off         true: no nebula at all
//   brightness  multiplier of the radiance of every object (default 1)
//   hero        'auto' | 'pillars' | 'cloud' | 'bubble' | 'remnant' | 'reflection' | 'planetary' | 'none': the object next to the default view
//               ('pillars' as the hero of a vista is drawn as pillars or as a cloud, by the seed: both are stellar nurseries)
//   heroAt      [x, y] where it sits on the default screen (x in half-heights, 0.4 = beside the planet), heroSize its size in rad (0.19..0.24)
//   heroPalette / palette   'natural' | 'sho' | 'hoo' | 'ruby' | 'emerald' | 'violet' | 'gold' | {S,H,O,R: [r,g,b]} for the hero / for all objects
//   extra       0..3 other objects away from the view (default 1..2), globules 0..2 globule fields near the hero (default 1)
//   wisps       0..2 strength of the faint wisps of ionised gas and dust over the whole sky (default 1); arcs 0..2 huge faint arcs (default 1)
//   stars       multiplier of the flux of the exciting stars given to the stars module (0: none; default 1)
//   objects     [{type, at:[x,y] | dir:[x,y,z], size (rad of one object unit; an object is about 2 units wide), rot, palette, bright, ...}]
//               up to 6; replaces the default list.  type: pillars | bubble | remnant | reflection | planetary | globules | arcs.  Per type:
//                 pillars     count 2..5, wall -0.34..-0.06, height 0.75..1.3, lean 0.05..0.4, width 0.075..0.13, ragged 0.8..1.2, curve -0.3..0.55
//                 cloud       along 0.9..1.35, across 0.6..0.95 (object units), lane 0.7..1.5, clumps 0.6..1.2, dust 0.6..1.2
//                 bubble      thickness 0.12..0.2, irregularity 0.18..0.32, strands 0.6..1.2, ellipticity 0.74..0.96, dust 0.4..1, interior 0.6..1.2
//                 remnant     thickness 0.1..0.17, irregularity 0.14..0.28, braid 0.8..1.4, ellipticity 0.74..0.95, coverage 0.8..1.15, arcs 0.85..1.15
//                 reflection  dust 2.2..3.2, dark 0.5..1, light 0.25..0.45, streaks 0.6..1.2, warm 0..0.5, stretch 0.85..1.5 (elongation along the flow)
//                 planetary   thickness 0.28..0.42, ellipticity 0.68..0.92, bipolar 0 | 0.5..1 (faint bulbs), halo 0.6..1.2, radius 0.55..0.65, knots 0.5..1, rings 0..1
//                 globules    cell 0.45..0.6, density 0.35..0.6, tail 1.4..2.4, lanes 0.3..0.7, head 0.11..0.17 (radius of the largest, object units), opacity 0.85..1, haze 0.3..0.6
//                 arcs        width 0.05..0.1, coverage 0.3..0.6, strength 0.8..1.3
// Cost: 67 vec4 uniforms, no textures; every object is evaluated only inside its angular extent, so a texel far from all of them costs one dot product
// per object plus the faint wisps (a few octaves of noise; 'wisps: 0' removes them).  Nothing depends on the quality tier but the size of the cube.
(function () {
  'use strict';
  const WS = window.WS;
  const { v3, clamp } = WS.core.math;

  const TYPE = { pillars: 1, bubble: 2, remnant: 3, reflection: 4, planetary: 5, globules: 6, arcs: 7, cloud: 8 };
  const MAXOBJ = 6;

  WS.glsl.skynebula = `
#include "skycosmos"
uniform int uNebN;            // number of objects
uniform vec4 uNebA[6];        // xyz: centre direction, w: cos of the angular extent beyond which the object is not evaluated
uniform vec4 uNebB[6];        // xyz: tangent 1, w: R, the angular size (rad) of one object unit
uniform vec4 uNebC[6];        // xyz: tangent 2, w: type
uniform vec4 uNebP[6];        // type specific parameters
uniform vec4 uNebQ[6];        // type specific parameters
uniform vec4 uNebW[6];        // x: brightness, y: star density, z: elongation along the flow (reflection nebulae), w: seed offset
uniform vec4 uNebS[6];        // x y: the exciting star in object coordinates, z: ..., w: ...
uniform vec4 uNebCol[24];     // object i: [4i] sulphur, [4i+1] hydrogen, [4i+2] oxygen, [4i+3] reflection (rgb)
uniform vec2 uNebTone;        // x: exposure of all nebular light (the planet stays the brightest thing), y: its saturation (1 = the palette as it is)

// the glow of a nebula, at the exposure and saturation of this sky; what it absorbs is left alone
vec3 nbTone(vec3 e) {
  float Y = dot(e, vec3(0.2126, 0.7152, 0.0722));
  return max(mix(vec3(Y), e, uNebTone.y), 0.0) * uNebTone.x;
}

// the state of the object being drawn at this texel
float nbFp = 0.004;           // the angle of one texel, in object units
uint nbSd = 0u;               // the seed of the object
vec3 nbE = vec3(0.0);         // what the object adds
vec3 nbT = vec3(1.0);         // what the object lets through
float nbDn = 0.0;             // star density it adds
float nbYg = 0.0;             // how much younger the stars of the direction get
float nbGlobSize = 0.1;       // the size of the largest globules (object units)

// ---- 2D gradient noise with derivative (value in about [-1,1]) --------------------------------------------------------------------
vec2 nbG(ivec2 i, uint s) {
  uint h = hashU(uint(i.x) * 0x9e3779b1u ^ hashU(uint(i.y) * 0x85ebca6bu + s));
  return vec2(float(h & 0xffffu), float(h >> 16u)) * (1.0 / 32767.5) - 1.0;
}
vec3 nbNd(vec2 p, uint s) {
  vec2 i = floor(p), f = p - i;
  ivec2 ii = ivec2(i);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
#ifdef NOISE_LOOP
  vec2 G[4]; float V[4];   // the corners in a loop (inlined at some 200 sites); the same operations as written out
  for (int c = uZero; c < 4; c++) {
    ivec2 o = ivec2(c & 1, c >> 1);
    G[c] = nbG(ii + o, s);
    V[c] = dot(G[c], f - vec2(o));
  }
  vec2 ga = G[0], gb = G[1], gc = G[2], gd = G[3];
  float va = V[0], vb = V[1], vc = V[2], vd = V[3];
#else
  vec2 ga = nbG(ii, s), gb = nbG(ii + ivec2(1, 0), s), gc = nbG(ii + ivec2(0, 1), s), gd = nbG(ii + ivec2(1, 1), s);
  float va = dot(ga, f), vb = dot(gb, f - vec2(1.0, 0.0)), vc = dot(gc, f - vec2(0.0, 1.0)), vd = dot(gd, f - vec2(1.0, 1.0));
#endif
  float k = va - vb - vc + vd;
  float v = va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * k;
  vec2 d = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd) + du * (u.yx * k + vec2(vb - va, vc - va));
  return vec3(v, d) * 1.5;
}
const mat2 NBR = mat2(0.8, 0.6, -0.6, 0.8);
const float NBG = 0.64;      // amplitude gain per octave: the interstellar medium is rough (a power spectrum of about k^-2.8)
// fbm of frequency k (octaves above the resolution of the texel fade out); value in about [-1,1]
float nbF(vec2 p, float k, int oct, uint s) {
  p *= k;
  float f = k * nbFp, sum = 0.0, a = 0.5;
  for (int i = 0; i < oct; i++) {
    float w = 1.0 - smoothstep(0.2, 0.5, f);
    if (w <= 0.0) break;
    sum += a * w * nbNd(p, s + uint(i) * 101u).x;
    p = NBR * p * 2.02 + 17.3; a *= NBG; f *= 2.02;
  }
  return sum * 0.9;
}
// the same with its gradient (w.r.t. the object coordinates): xyz = (value, d/dx, d/dy)
vec3 nbFd(vec2 p, float k, int oct, uint s) {
  vec2 q = p * k;
  float f = k * nbFp, a = 0.5, sum = 0.0;
  vec2 g = vec2(0.0);
  mat2 M = mat2(k);
  for (int i = 0; i < oct; i++) {
    float w = 1.0 - smoothstep(0.2, 0.5, f);
    if (w <= 0.0) break;
    vec3 n = nbNd(q, s + uint(i) * 101u);
    sum += a * w * n.x;
    g += a * w * (transpose(M) * n.yz);
    q = NBR * q * 2.02 + 17.3; M = NBR * M * 2.02; a *= NBG; f *= 2.02;
  }
  return vec3(sum, g) * 0.9;
}
vec2 nbRot(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
// a thin line along the zero set of a field with gradient: width w in object units, anti-aliased, energy conserving
float nbLine(float v, vec2 g, float w) {
  float dist = abs(v) / max(length(g), 1e-3);
  float wd = max(w, 1.3 * nbFp);
  return exp(-dist * dist / (wd * wd)) * (w / wd);
}

// the relief of a cloud's surface: crests and folds, stretched along y (the direction of the star); xyz = (height, dh/dx, dh/dy)
vec3 nbRelief(vec2 p, vec2 st, float k, int oct, uint s) {
  vec2 q = p * st * k;
  float f = k * nbFp * max(st.x, st.y), a = 0.5, h = 0.0;
  vec2 g = vec2(0.0);
  mat2 M = mat2(st.x * k, 0.0, 0.0, st.y * k);
  for (int i = 0; i < oct; i++) {
    float w = 1.0 - smoothstep(0.2, 0.5, f);
    if (w <= 0.0) break;
    vec3 n = nbNd(q, s + uint(i) * 101u);
    h += a * w * mix(n.x, 1.0 - abs(n.x), 0.3);
    g += a * w * (transpose(M) * (n.yz * (0.7 - 0.3 * sign(n.x))));
    q = NBR * q * 2.02 + 17.3; M = NBR * M * 2.02; a *= NBG; f *= 2.02;
  }
  return vec3(h, g);
}

// ---- sheets of glowing gas: a thresholded, flow-warped field with a sharp rise at the threshold and a slow decay behind it ---------
// returns (front, body): body 0..1 is the sheet, front is the bright zone just inside its edge
vec2 nbSheetO(vec2 p, float k, float th, float soft, float decay, int oct, uint s) {
  vec2 w = vec2(nbF(p, k * 0.55, 3, s), nbF(p + 5.1, k * 0.55, 3, s + 1u));
  vec2 q = p + 0.2 * w;
  float f = nbF(q, k, oct, s + 2u);
  soft = max(soft, 1.2 * k * nbFp);
  float body = smoothstep(th - soft, th + soft, f);
  return vec2(body * exp(-max(f - th, 0.0) * decay), body);
}
vec2 nbSheet(vec2 p, float k, float th, float soft, float decay, uint s) { return nbSheetO(p, k, th, soft, decay, 6, s); }
// thin threads of gas: lines along the zero set of warped noise, only where a smooth envelope allows them
float nbThreads(vec2 p, float k, float w, uint s) {
  vec2 q = p + 0.25 * vec2(nbF(p, k * 0.4, 3, s), nbF(p + 3.1, k * 0.4, 3, s + 1u));
  float t = 0.0;
  for (int l = 0; l < 3; l++) {
    vec3 n = nbFd(q, k * pow(1.7, float(l)), 3, s + 5u + uint(l) * 17u);
    t += nbLine(n.x, n.yz, w * (1.0 + 0.5 * float(l))) * (1.0 - 0.3 * float(l));
  }
  float env = smoothstep(0.0, 0.6, nbF(q, k * 0.5, 3, s + 9u) + 0.25);
  return t * env;
}

// flow-aligned fine detail: noise smeared along a flow made of a base direction (constant, or pointing away from S) bent by curl noise (about [0,1])
float nbLic(vec2 p, vec2 base, float radial, vec2 S, float kw, float len, int N, float bend, float expo, uint s) {
  float h = len / float(N);
  float acc = 0.0, wsum = 0.0;
  for (int sg = 0; sg < 2; sg++) {
    vec2 x = p;
    float dir = sg == 0 ? 1.0 : -1.0;
    for (int j = 0; j < N; j++) {
      vec3 g = nbFd(x, 1.3, 2, s);
      vec2 v = mix(base, normalize(x - S), radial) + bend * vec2(g.z, -g.y);
      v /= max(length(v), 1e-3);
      x += dir * h * v;
      float w = 1.0 - float(j) / float(N);
      float n = 0.5 + 0.5 * nbNd(x * kw, s + 71u).x;
      acc += w * pow(clamp(n, 0.0, 1.0), expo);
      wsum += w;
    }
  }
  return acc / wsum;
}

// ---- fields round the star: noise on the circle round S (no seam) and along the radius, so that its streaks run towards S -------------------
// ka: cells along an arc of unit length at radius 1.4, kr: cells along the radius; value in about [-1,1]
float nbPf(vec2 p, vec2 S, float ka, float kr, int oct, uint s) {
  vec2 d = p - S;
  float rho = length(d);
  vec2 u = d / max(rho, 1e-4);
  vec3 q = vec3(u * ka * 1.4, rho * kr) + vec3(3.1, 1.7, 5.3);
  float f = max(ka * 1.4 / max(rho, 0.35), kr) * nbFp, sum = 0.0, a = 0.5;
  for (int i = 0; i < oct; i++) {
    float w = 1.0 - smoothstep(0.2, 0.5, f);
    if (w <= 0.0) break;
    sum += a * w * gnoise(q, s + uint(i) * 131u);
    q = NOISE_ROT * q * 2.03; a *= NBG; f *= 2.03;
  }
  return sum * 1.1;
}
// ridged multifractal of the plane: thin creases that branch (about [0,1]); sharp > 1 thins them
float nbRidge(vec2 p, float k, int oct, float sharp, uint s) {
  p *= k;
  float f = k * nbFp, sum = 0.0, tot = 0.0, a = 0.55, w = 1.0;
  float mean = 1.0 / (1.0 + sharp);
  for (int i = 0; i < oct; i++) {
    float fade = 1.0 - smoothstep(0.2, 0.5, f);
    float n = mean;
    if (fade > 0.0) n = mix(mean, pow(max(1.0 - abs(nbNd(p, s + uint(i) * 101u).x), 0.0), sharp), fade);
    sum += a * n * w; tot += a;
    w = clamp(n * 1.6, 0.0, 1.0) * 0.8 + 0.2;
    p = NBR * p * 2.07 + 11.1; a *= 0.58; f *= 2.07;
  }
  return sum / tot;
}
// the same on the circle round the origin (no seam): creases that run along the circle when ka is small and kr large
float nbRidgeP(vec2 u, float rho, float ka, float kr, int oct, float sharp, uint s) {
  vec3 q = vec3(u * ka * 1.4, rho * kr) + vec3(3.1, 1.7, 5.3);
  float f = max(ka * 1.4 / max(rho, 0.35), kr) * nbFp, sum = 0.0, tot = 0.0, a = 0.55, w = 1.0;
  float mean = 1.0 / (1.0 + sharp);
  for (int i = 0; i < oct; i++) {
    float fade = 1.0 - smoothstep(0.2, 0.5, f);
    float n = mean;
    if (fade > 0.0) n = mix(mean, pow(max(1.0 - abs(gnoise(q, s + uint(i) * 131u) * 1.3), 0.0), sharp), fade);
    sum += a * n * w; tot += a;
    w = clamp(n * 1.6, 0.0, 1.0) * 0.8 + 0.2;
    q = NOISE_ROT * q * 2.03; a *= 0.58; f *= 2.03;
  }
  return sum / tot;
}
// the texture of glowing gas: a log-normal body times creases, stretched along the direction ang (about 1, bright knots up to 4)
float nbGas(vec2 p, float ang, float stretch, float k, float warp, float crease, uint s) {
  vec2 w = vec2(nbF(p, k * 0.4, 3, s), nbF(p + 9.7, k * 0.4, 3, s + 1u));
  vec2 q = nbRot(p + w * warp, -ang);
  q.x /= stretch;
  float body = exp(1.5 * nbF(q, k, 5, s + 2u) - 0.3);
  float cr = nbRidge(q, k * 1.5, 4, 2.5, s + 3u);
  return body * (1.0 - crease + crease * cr * 2.6);
}
// soft dust in front of the glow, lanes and clumps with a soft optical depth; the star lights the sides that face it: (tau, rim)
vec2 nbVeil(vec2 p, vec2 S, float k, float thr, float gain, uint s) {
  vec2 w = vec2(nbF(p, k * 0.45, 3, s), nbF(p + 4.7, k * 0.45, 3, s + 1u));
  vec3 f = nbFd(p + w * (0.3 / k), k, 5, s + 2u);
  float x = (f.x - thr) * gain;
  float e = exp(-abs(x));
  float tau = max(x, 0.0) + log(1.0 + e);
  float sg = x >= 0.0 ? 1.0 / (1.0 + e) : e / (1.0 + e);
  vec2 L = normalize(S - p + 1e-4);
  float rim = max(-dot(sg * gain * f.yz, L), 0.0) * exp(-1.4 * tau) * smoothstep(0.25, 0.9, tau);
  return vec2(tau, rim);
}
// two veils of dust over the glow: the transmission, and their lit rims in rimE
vec3 nbVeils(vec2 p, vec2 S, float amount, float k, vec3 rimCol, uint s, out vec3 rimE) {
  vec2 d1 = nbVeil(p + 1.5, S, k, 0.26, 5.0, s);
  vec2 d2 = nbVeil(p + 6.5, S, k * 2.1, 0.3, 5.0, s + 11u);
  rimE = rimCol * (d1.y + 0.7 * d2.y) * 0.002 * amount;
  return exp(-vec3(0.9, 1.1, 1.4) * (d1.x * 0.8 + d2.x * 0.7) * amount);
}
// random tapered strokes on a square grid of cells of size L, M strokes per cell, each as long as 0.35..1 x len*L (len <= 1, so a stroke reaches
// only the cells next to its own).  circ = 1: a stroke runs along the circle round the origin through its start (deviating by up to dev radians,
// bending by up to curv rad per unit length); circ = 0: along ang0 + angAmp * noise.  With bw > 0 only strokes that start within bw of the
// radius rb0 are drawn.  Returns (brightness, mean selector 0..1 of the strokes, for their element).
vec2 nbSegs(vec2 p, float circ, float ang0, float angAmp, float rb0, float bw, float L, float len, float dev, float curv, float w0, float prob, int M, uint s) {
  vec2 c0 = floor(p / L);
  float acc = 0.0, sel = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int k = -1; k <= 1; k++) {
      for (int m = 0; m < M; m++) {
        vec2 id = c0 + vec2(float(j), float(k));
        ivec3 ii = ivec3(int(id.x), int(id.y), 31 + 8 * m);
        vec3 h = hash3(ii, s);
        if (h.z > prob) continue;
        vec2 a = (id + 0.05 + 0.9 * h.xy) * L;
        vec2 rad = a - vec2(0.0);
        float rl = max(length(rad), 0.05);
        float band = 1.0;
        if (bw > 0.0) {
          band = 1.0 - smoothstep(0.5 * bw, bw, abs(rl - rb0));
          if (band <= 0.0) continue;
        }
        vec3 g = hash3(ivec3(ii.xy, 33 + 8 * m), s);
        vec3 g2 = hash3(ivec3(ii.xy, 35 + 8 * m), s);
        float base = circ > 0.5 ? atan(rad.x, -rad.y) : ang0 + angAmp * nbF(a, 0.8, 2, s + 77u);
        float dv = 2.0 * g.x - 1.0;
        float ang = base + dv * dv * dv * dev;
        float ds = L * len * (0.35 + 0.65 * g.y) * 0.3333333;
        float kap = (circ > 0.5 ? 1.0 / rl : 0.0) + curv * (2.0 * g.z - 1.0);
        vec2 q0 = a, d0 = vec2(cos(ang), sin(ang));
        float best = 1e9, bt = 0.0;
        for (int n = 0; n < 3; n++) {
          vec2 dd = nbRot(d0, 0.5 * kap * ds);
          vec2 q1 = q0 + dd * ds;
          vec2 pa = p - q0, ba = q1 - q0;
          float t = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
          float d = length(pa - ba * t);
          if (d < best) { best = d; bt = (float(n) + t) * 0.3333333; }
          q0 = q1; d0 = nbRot(d0, kap * ds);
        }
        float tp = sin(3.14159265 * bt);
        float w0s = w0 * (0.5 + g2.x);
        float w = max(w0s * (0.3 + 0.7 * sqrt(tp)), 0.8 * nbFp);
        float prof = exp(-best * best / (w * w)) * (w0s / w) * sqrt(tp) * (0.12 + 1.6 * g2.y * g2.y * g2.y) * band;
        acc += prof;
        sel += prof * g2.z;
      }
    }
  }
  return vec2(acc, sel / max(acc, 1e-4));
}
// the element of a line from a selector 0..1: sulphur, hydrogen, oxygen
vec3 nbElem(float sel, vec3 cS, vec3 cH, vec3 cO) {
  return mix(mix(cS, cH, smoothstep(0.2, 0.42, sel)), cO, smoothstep(0.58, 0.8, sel));
}
// ============================================================================================================================
// pillars: the wall of a dark cloud round a cavity, with fingers pointing at the exciting star S.
// P = (K, wall, height, lean), Q = (width, ragged, curvature, glow), S = the star (object coordinates)
float nbWallD = 0.0;                         // the signed distance of the wall alone (set by nbPillarD)
vec2 nbPolar(vec2 p, vec2 S) { vec2 d = p - S; return vec2(atan(d.x, -d.y) * 1.4, length(d)); }
float nbPillarD(vec2 p, vec4 P, vec4 Q, vec2 S) {
  vec2 w = vec2(nbF(p, 1.7, 4, nbSd), nbF(p + 7.3, 1.7, 4, nbSd + 3u));
  vec2 q = p + w * (0.13 * Q.y);
  float d = (q.y - P.y - Q.z * q.x * q.x) * 0.9 - 0.2 * nbF(vec2(q.x, 0.0), 1.0, 2, nbSd + 5u) - 0.1 * nbF(q, 2.6, 3, nbSd + 6u) - 0.035 * nbF(q, 8.0, 3, nbSd + 7u);
  nbWallD = d;
  int K = int(P.x);
  for (int k = 0; k < K; k++) {
    vec3 h = hash3(ivec3(k, 11, 3), nbSd);
    vec3 h2 = hash3(ivec3(k, 13, 7), nbSd);
    float x0 = ((float(k) + 0.5 + (h.x - 0.5) * 0.8) / P.x - 0.5) * 2.4;
    float H = P.z * (0.35 + 0.65 * h.y * h.y) + 0.15;
    vec2 a = vec2(x0, P.y + Q.z * x0 * x0 - 0.15);
    vec2 dirS = normalize(S - a + vec2(P.w * (h.z - 0.5) * 2.0, 0.0));
    vec2 side = vec2(-dirS.y, dirS.x);
    float bend = (h2.x - 0.5) * 0.5 * H;
    vec2 m = a + dirS * (0.55 * H) + side * bend;
    vec2 b = a + dirS * H + side * (0.3 * bend + (h2.y - 0.5) * 0.2 * H);
    float ra = Q.x * (0.9 + 0.8 * h.y), rm = ra * 0.62, rb = ra * (0.36 + 0.16 * h2.z);
    // lower segment: the width swells and narrows along the column
    vec2 pa = q - a, ba = m - a;
    float t = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    float bl = 1.0 + 0.22 * nbNd(vec2(t * 2.2 + float(k) * 5.3, 0.3), nbSd + 15u).x;
    float dk = length(pa - ba * t) - mix(ra, rm, t) * bl;
    // upper segment, its end eaten ragged
    pa = q - m; ba = b - m;
    t = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    float bu = 1.0 + 0.25 * nbNd(vec2(t * 2.8 + float(k) * 3.1 + 40.0, 0.7), nbSd + 16u).x;
    dk = smin(dk, length(pa - ba * t) - mix(rm, rb, pow(t, 0.8)) * bu + 0.03 * smoothstep(0.45, 1.0, t) * nbF(q, 11.0, 2, nbSd + 17u), 0.05);
    d = smin(d, dk, 0.1);
    // a side spur
    vec2 e0 = m;
    float ang = (h2.y - 0.5) * 2.2;
    vec2 e1 = e0 + nbRot(dirS, ang) * H * (0.12 + 0.18 * h2.z);
    vec2 pe = q - e0, be = e1 - e0;
    float tb = clamp(dot(pe, be) / dot(be, be), 0.0, 1.0);
    d = smin(d, length(pe - be * tb) - mix(rm * 0.65, rb * 0.5, tb), 0.07);
  }
  // erosion streaks along the direction of the star
  vec2 pc = nbPolar(p, S);
  float fp0 = nbFp;
  nbFp = fp0 * max(4.2 / max(pc.y, 0.3), 1.3);
  d += 0.022 * Q.y * smoothstep(0.1, 0.5, pc.y) * nbF(vec2(pc.x * 3.0, pc.y * 1.3), 1.0, 3, nbSd + 9u);
  nbFp = fp0;
  return d + 0.008 * Q.y * nbF(q, 12.0, 2, nbSd + 10u);
}

void nbPillars(vec2 p, int i) {
  vec4 P = uNebP[i], Q = uNebQ[i];
  vec2 S = uNebS[i].xy;
  vec3 cS = uNebCol[4 * i].rgb, cH = uNebCol[4 * i + 1].rgb, cO = uNebCol[4 * i + 2].rgb;
  // the cloud ends raggedly, well inside the extent the object is evaluated in
  float env = smoothstep(1.85, 0.7, length((p - vec2(0.0, 0.1)) * vec2(0.9, 1.0)) + 0.6 * nbF(p, 1.15, 3, nbSd + 41u) + 0.15 * nbF(p, 3.5, 3, nbSd + 42u));
  if (env <= 0.0) return;
  float e = clamp(1.3 * nbFp, 0.004, 0.02);
  float d0 = nbPillarD(p, P, Q, S);
  float dw = nbWallD;
  vec2 g = vec2(nbPillarD(p + vec2(e, 0.0), P, Q, S) - d0, nbPillarD(p + vec2(0.0, e), P, Q, S) - d0) / e;
  float gl = max(length(g), 1e-3);
  vec2 n = g / gl;
  float rho3 = 0.06;
  vec2 gT = vec2(nbPillarD(p + vec2(rho3, 0.0), P, Q, S) - nbPillarD(p - vec2(rho3, 0.0), P, Q, S), nbPillarD(p + vec2(0.0, rho3), P, Q, S) - nbPillarD(p - vec2(0.0, rho3), P, Q, S)) / (2.0 * rho3);
  vec2 toS = S - p;
  float rs = length(toS);
  vec2 ls = toS / max(rs, 1e-3);
  float face = dot(n, ls);
  float soft = max(0.006, 1.3 * nbFp);
  float inside = smoothstep(soft, -soft, d0);
  // ---- the gas of the cavity: oxygen near the star, hydrogen towards the walls; sheets, threads, streamers
  vec2 sO = nbSheet(p, 1.3, 0.0, 0.12, 3.5, nbSd + 50u);
  vec2 sH = nbSheet(p + 2.0, 2.3, 0.05, 0.05, 5.0, nbSd + 60u);
  vec2 sH2 = nbSheet(p + 4.0, 3.6, 0.1, 0.04, 6.0, nbSd + 62u);
  float thr = nbThreads(p, 4.0, 0.025, nbSd + 70u);
  float inter = exp(2.2 * nbF(p, 5.0, 4, nbSd + 80u) - 0.6);
  float streak = nbGas(p + 1.7, 1.5708, 2.4, 2.4, 0.3, 0.6, nbSd + 55u);
  float fine = nbLic(p, vec2(0.0, 1.0), 1.0, S, 22.0, 0.2, 8, 0.7, 1.5, nbSd + 90u);
  float fineAA = 1.0 - smoothstep(0.1, 0.3, 22.0 * nbFp);
  float detail = 1.0 + fineAA * 0.8 * (fine - 0.3);
  float wO = smoothstep(1.7, 0.2, rs);
  float near = exp(-max(d0, 0.0) / 0.35);
  float near2 = exp(-max(d0, 0.0) / 0.12);
  float core = 1.0 / (1.0 + pow(rs / 0.22, 2.0));
  vec3 gas = cO * wO * (0.09 * sO.y + 1.25 * sO.x) * inter
           + cH * (1.0 - 0.6 * wO) * (0.04 * sH.y + 0.9 * sH.x + 0.7 * sH2.x * inter + 0.8 * thr) * (0.3 + 0.7 * near)
           + mix(cS, cH, 0.5) * streak * near2 * (1.0 - 0.7 * wO) * 0.9;
  vec3 glow = (gas * 0.065 * detail + mix(cO, vec3(0.8, 0.9, 1.0), 0.5) * core * 0.055) * env;
  float silk = 0.7 + 0.6 * inter;
  // ---- the ionisation front on the cloud, facing the star
  float rim = (d0 > 0.0 ? exp(-d0 / 0.02) : exp(-d0 * d0 / (0.012 * 0.012))) * smoothstep(-0.1, 0.5, face);
  float halo = exp(-max(d0, 0.0) / 0.09) * smoothstep(-0.3, 0.8, face) * (1.0 - inside) * (0.5 + 0.8 * silk);
  float clump = 0.35 + 0.9 * smoothstep(-0.2, 0.6, nbF(p, 9.0, 3, nbSd + 31u));
  float zS = smoothstep(0.012, -0.03, d0), zO = smoothstep(0.03, 0.2, d0);
  vec3 rimCol = mix(cS, vec3(1.0, 0.8, 0.5), 0.45) * zS + cH * (1.0 - zS) * (1.0 - zO) + cO * zO;
  vec3 front = rimCol * (rim * clump * 0.3 + halo * 0.07 * detail) * env;
  // ---- the surface of the cloud: a relief lit from the star, its folds running towards the star
  vec2 pc = nbPolar(p, S);
  float fp0 = nbFp;
  nbFp = fp0 * max(1.0, 1.4 / max(pc.y, 0.2));
  vec3 rl = nbRelief(pc, vec2(2.6, 1.4), 1.0, 3, nbSd + 41u);
  nbFp = fp0;
  vec2 tang = vec2(ls.y, -ls.x) / max(pc.y, 0.3) * 1.4;      // d(polar x)/dp = tangential / rho
  vec2 rg = rl.y * tang + rl.z * (-ls);
  float wH = 0.05, hp = 0.1;
  float prof = exp(clamp(d0, -1.0, 0.0) / wH);
  vec2 nn = mix(gT, n, exp(clamp(d0, -1.0, 0.0) / 0.03));
  vec2 gh = (-hp / wH) * prof * nn + 0.065 * rg;
  vec3 N = normalize(vec3(-gh, 1.0));
  vec3 L = normalize(vec3(ls * 0.95, 0.3));
  float lit = pow(max(dot(N, L), 0.0), 1.8);
  float depth = max(exp(clamp(d0, -1.0, 0.0) / 0.1), 0.6 * exp(clamp(dw, -1.0, 0.0) / 0.16));
  float flr = mix(0.025, 0.16, smoothstep(0.0, 0.06, dw - d0));
  vec3 surf = mix(cS, cH, 0.4) * vec3(0.85, 0.78, 0.74) * (0.003 + 0.2 * lit) * (flr + (1.0 - flr) * depth) * (0.8 + 0.4 * rl.x) * env * env;
  vec3 rimE;
  vec3 Tv = nbVeils(p, S, 0.9, 1.5, mix(cH, cS, 0.5), nbSd + 100u, rimE);
  Tv = mix(vec3(1.0), Tv, env * (1.0 - inside));
  float body = 1.5 + 4.5 * smoothstep(0.0, -0.1, d0);
  body *= 0.75 + 0.5 * smoothstep(-0.3, 0.5, nbF(p, 7.0, 3, nbSd + 120u));
  body *= 1.0 - 0.55 * smoothstep(0.3, 1.1, -dw + 0.35 * nbF(p, 2.0, 3, nbSd + 121u));      // deep in the wall the cloud thins again
  vec3 T = exp(-vec3(1.0, 1.15, 1.35) * body * inside * env);
  nbT = T * Tv;
  nbE = (glow * Tv + rimE * env * (1.0 - inside)) * T + front * (1.0 - 0.5 * inside) + surf * inside;
  // a young cluster lights the cavity: more, bluer stars there
  nbDn = 2.5 * env * (1.0 - inside) * smoothstep(1.4, 0.2, rs);
  nbYg = 0.7 * env * (1.0 - inside) * smoothstep(1.5, 0.3, rs);
}

// ============================================================================================================================
// shared pieces of the other generators
float nbCore(float r, float r0) { return 1.0 / (1.0 + r * r / (r0 * r0)); }
// ============================================================================================================================
// bubble: the wind of one hot star has blown a cavity into a cloud.  It is not a circle: the cloud is denser on one side (there the
// shell is bright, sharp and closer to the star) and torn open on the other, where the gas escapes; outside it, on the dense side,
// the cloud it runs into glows faintly, with dust in front.
// P = (thickness, irregularity, strands, ellipticity), Q = (direction of the dense side, dust, angle, interior), S = the star
void nbBubble(vec2 p, int i) {
  vec4 P = uNebP[i], Q = uNebQ[i];
  vec2 S = uNebS[i].xy;
  vec3 cS = uNebCol[4 * i].rgb, cH = uNebCol[4 * i + 1].rgb, cO = uNebCol[4 * i + 2].rgb;
  float env = smoothstep(1.95, 1.05, length(p) + 0.4 * nbF(p, 1.2, 3, nbSd + 30u));
  if (env <= 0.0) return;
  vec2 pe = nbRot(p, Q.z); pe.y /= P.w;
  vec2 dd = vec2(cos(Q.x), sin(Q.x));                           // towards the dense side of the cloud
  float rho = length(pe);
  vec2 u = pe / max(rho, 1e-4);
  // lobes where the shell has broken into thinner gas, flattened against the dense side
  float lobes = 0.9 * nbF(u, 0.9, 3, nbSd) + 0.4 * nbF(u + 4.0, 2.4, 3, nbSd + 1u) + 0.14 * nbF(u + 9.0, 8.0, 2, nbSd + 2u);
  float Rb = max(1.0 + P.y * lobes - 0.16 * max(dot(u, dd), 0.0), 0.3);
  float rr = rho / Rb;
  // how much of the shell there is here (noise of the position, not of the angle: a term of the angle alone cuts the shell along a
  // straight line through its middle)
  float side = dot(u, dd) + 1.1 * nbF(pe + 2.0, 1.3, 3, nbSd + 3u);
  float there = smoothstep(-0.55, 0.8, side);
  float soft = max(0.02, 1.3 * nbFp);
  float x = (rr - 1.0) / (rr < 1.0 ? P.x * 1.2 : P.x * 0.35 + soft);   // a sharp outer face, a soft inner one
  float shell = exp(-x * x);
  // fine creases running along the shell
  vec2 wq = nbRot(p + 0.14 * vec2(nbF(p, 2.0, 3, nbSd + 4u), nbF(p + 5.0, 2.0, 3, nbSd + 5u)), Q.z); wq.y /= P.w;
  float wr = length(wq);
  float fil = smoothstep(0.25, 0.8, nbRidgeP(wq / max(wr, 1e-4), wr / Rb, 3.0, 10.0, 4, 4.0, nbSd + 6u));
  float body = nbGas(p, 0.0, 1.0, 4.0, 0.35, 0.45, nbSd + 7u);
  float patchy = smoothstep(-0.25, 0.55, nbF(p, 2.6, 3, nbSd + 8u));
  // the cloud it has run into, outside the shell on the dense side
  float cloud = smoothstep(0.8, 1.15, rr) * exp(-max(rr - 1.1, 0.0) * 2.4) * smoothstep(-0.2, 0.9, side) * (0.25 + 0.75 * body) * (0.4 + 0.6 * patchy);
  float interior = smoothstep(1.05, 0.0, rr) * (0.2 + 0.8 * smoothstep(0.0, 1.2, body)) * Q.w;
  vec3 shellCol = mix(cO, cH, smoothstep(0.8, 1.02, rr));
  vec3 glow = shellCol * shell * there * (0.3 + 0.7 * body) * (0.45 + 0.9 * fil * P.z) * (0.45 + 0.9 * patchy) * 0.32
            + mix(cH, cS, 0.4) * cloud * 0.11
            + cO * interior * (0.4 + 0.6 * there) * 0.042;
  float rs = length(p - S);
  glow += mix(cO, vec3(0.9, 0.95, 1.0), 0.6) * nbCore(rs, 0.06) * 0.04;
  vec3 rimE;
  vec3 Tv = nbVeils(p, S, Q.y, 1.5, mix(cH, cS, 0.5), nbSd + 9u, rimE);
  Tv = mix(vec3(1.0), Tv, smoothstep(-0.3, 0.6, side));
  nbT = mix(vec3(1.0), Tv, env);
  nbE = (glow * Tv + rimE * there) * env;
  nbDn = 2.0 * env * smoothstep(1.0, 0.0, rr);
  nbYg = 0.5 * env * smoothstep(1.2, 0.5, rr);
}

// ============================================================================================================================
// supernova remnant, as one sees the Veil: most of the shell is invisible; where the blast meets denser gas it shines as a lace of
// long, very thin threads that run along the shell and cross, some in hydrogen, some in oxygen a little further out.  Each thread is
// its own smooth curve (radius as a function of the angle), so none is a closed loop or a squiggle.
// P = (thickness, irregularity, waviness, ellipticity), Q = (width of the lit arcs, brightness, angle, direction away from the world)
float nbN1(float x, uint s) {                       // smooth 1D value noise in [-1,1]
  float i = floor(x), f = x - i;
  f = f * f * (3.0 - 2.0 * f);
  uint h0 = hashU(uint(int(i)) * 0x9e3779b1u ^ s), h1 = hashU(uint(int(i) + 1) * 0x9e3779b1u ^ s);
  return mix(float(h0 >> 8u), float(h1 >> 8u), f) * (2.0 / 16777216.0) - 1.0;
}
void nbRemnant(vec2 p, int i) {
  vec4 P = uNebP[i], Q = uNebQ[i];
  vec3 cS = uNebCol[4 * i].rgb, cH = uNebCol[4 * i + 1].rgb, cO = uNebCol[4 * i + 2].rgb;
  float env = smoothstep(2.0, 1.4, length(p));
  if (env <= 0.0) return;
  vec2 pe = nbRot(p, Q.z); pe.y /= P.w;
  float rho = length(pe);
  vec2 u = pe / max(rho, 1e-4);
  float Rb = 1.0 + P.y * (0.6 * nbF(u, 1.1, 3, nbSd) + 0.25 * nbF(u + 4.0, 3.1, 3, nbSd + 1u));
  float rr = rho / Rb;
  if (rr > 1.35 || rr < 0.6) return;
  float ang = atan(u.y, u.x);
  float fp = nbFp / Rb;
  // three pieces of the shell are lit: one leading, a dimmer second and a faint third
  float cen[3], wid[3], lum[3];
  // Q.w: the direction away from the world.  The arcs stand on its flanks, where they are neither behind the world nor beyond the
  // edge of the picture; which flank leads, how far round each arc sits and how much dimmer the second is differ from shell to shell
  float flank = hash3(ivec3(9, 41, 13), nbSd).x < 0.5 ? -1.0 : 1.0;
  for (int k = 0; k < 3; k++) {
    vec3 h = hash3(ivec3(k, 41, 7), nbSd);
    cen[k] = Q.w + (k == 0 ? flank * mix(0.55, 1.6, h.x) : (k == 1 ? -flank * mix(0.8, 2.4, h.x) : 3.14159265 + (h.x - 0.5) * 2.0));
    wid[k] = mix(k == 0 ? 0.5 : 0.25, k == 0 ? 0.9 : 0.75, h.y) * Q.x;
    lum[k] = k == 0 ? 0.8 + 0.3 * h.z : (k == 1 ? 0.2 + 0.7 * h.z * h.z : 0.15 + 0.3 * h.z);
  }
  vec3 glow = vec3(0.0);
  // (many faint threads and a few bright ones; the braid shares two slow waves, so that neighbours run together and cross)
  float wave = nbN1(ang * 2.3, nbSd + 6u), wave2 = nbN1(ang * 4.1 + 9.0, nbSd + 7u);
  for (int n = 0; n < 130; n++) {
    int k = n < 56 ? 0 : (n < 106 ? 1 : 2);
    vec3 h = hash3(ivec3(n, 57, 3), nbSd);
    float t0 = cen[k] + (h.x - 0.5) * 2.0 * wid[k];
    float span = 0.22 + 0.65 * h.y * wid[k];
    float d = (mod(ang - t0 + 3.14159265, 6.2831853) - 3.14159265) / span;
    if (abs(d) >= 1.0) continue;                    // this thread does not pass here
    vec3 g = hash3(ivec3(n, 59, 7), nbSd);
    float oxy = step(0.55, g.z);
    // the radius of the thread: its own place in the shell, a little tilted, the slow braid and a small ripple of its own
    float rk = 0.97 + (h.z - 0.5) * 2.0 * P.x * (0.3 + 0.7 * g.x) + 0.035 * oxy - 0.015
             + 0.09 * (g.y - 0.5) * d
             + P.z * ((h.z < 0.5 ? 0.028 * wave : 0.028 * wave2) + 0.016 * nbN1(ang * 4.7 + float(n) * 1.7, nbSd + 3u) + 0.004 * nbN1(ang * 17.0 + float(n) * 5.1, nbSd + 4u));
    float w = 0.0012 + 0.0045 * g.x * g.x * g.x;
    float we = max(w, 0.9 * fp);
    float x = (rr - rk) / we;
    if (abs(x) > 3.0) continue;
    float along = max(0.35 + 0.8 * nbN1(ang * 7.0 + float(n) * 2.3, nbSd + 5u) + 0.55 * nbN1(ang * 23.0 + float(n) * 7.9, nbSd + 8u), 0.0);
    float y2 = h.y * h.y;
    float prof = exp(-x * x) * (w / we) * (1.0 - d * d) * along * (0.12 + 1.0 * y2) * lum[k];
    float ox = clamp(oxy + 0.7 * nbN1(ang * 3.3 + float(n), nbSd + 9u), 0.0, 1.0);
    glow += mix(mix(cH, cS, 0.5 * h.z), cO, ox) * prof;
  }
  // the faint sheets the threads are the edges of
  float sheet = 0.0;
  for (int k = 0; k < 3; k++) {
    float d = abs(mod(ang - cen[k] + 3.14159265, 6.2831853) - 3.14159265) / (wid[k] * 1.25);
    sheet = max(sheet, lum[k] * smoothstep(1.0, 0.2, d));
  }
  float veil = exp(-sqf((rr - 0.93) / 0.12)) * max(0.35 + 1.6 * nbF(p, 3.2, 4, nbSd + 15u), 0.0);
  glow += mix(mix(cH, cS, 0.5), cO, smoothstep(0.9, 1.05, rr)) * veil * sheet * 0.22;
  nbE = glow * env * 0.5 * Q.y;
}

// ============================================================================================================================
// reflection nebula: dust lit by the light of one or two blue stars: strands and wisps that fade away from them, dark lanes in front.
// P = (x, y of the second star, dust frequency, darkness), Q = (radius of the light, streaks, streak angle, warm), S = the star
void nbReflect(vec2 p, int i) {
  vec4 P = uNebP[i], Q = uNebQ[i];
  vec2 pa = nbRot(p, -Q.z); pa.x /= uNebW[i].z; p = nbRot(pa, Q.z);      // elongated along the flow
  vec2 S = uNebS[i].xy, S2 = P.xy;
  vec3 cS = uNebCol[4 * i].rgb, cH = uNebCol[4 * i + 1].rgb, cO = uNebCol[4 * i + 2].rgb, cR = uNebCol[4 * i + 3].rgb;
  float env = smoothstep(2.0, 1.3, length(p - S * 0.5));
  if (env <= 0.0) return;
  float r1 = length(p - S), r2 = length(p - S2);
  // the light that reaches the dust: softer than an inverse square
  float I = 1.0 / (1.0 + pow(r1 / Q.x, 1.8)) + 0.5 / (1.0 + pow(r2 / (0.7 * Q.x), 1.8));
  // the dust: a body with soft edges that the star lights from its side, strands along a direction that turns slowly
  vec2 dv = nbVeil(p + 2.0, S, P.z * 0.4, 0.0, 6.0, nbSd + 5u);
  float scat = 1.0 - exp(-1.1 * dv.x);
  float ang = Q.z + 0.3 * nbF(p, 0.8, 2, nbSd + 6u);
  vec2 w = vec2(nbF(p, 1.5, 3, nbSd + 7u), nbF(p + 3.0, 1.5, 3, nbSd + 8u));
  vec2 pq = p + 0.12 * w;
  // the strands of dust swept by the light: their direction turns slowly across the cloud, so that they never run in parallel
  float turn = 2.2 * nbF(p, 0.9, 2, nbSd + 33u);
  float hA = nbSegs(pq, 0.0, Q.z + turn, 0.6, 0.0, 0.0, 0.34, 1.0, 0.3, 0.45, 0.0045, 0.8, 5, nbSd + 30u).x;
  float hB = nbSegs(pq + 3.7, 0.0, Q.z + turn, 0.6, 0.0, 0.0, 0.2, 1.0, 0.4, 0.5, 0.0028, 0.7, 5, nbSd + 31u).x;
  float hC = nbSegs(pq + 8.1, 0.0, Q.z + turn, 0.5, 0.0, 0.0, 0.7, 1.0, 0.2, 0.25, 0.011, 0.7, 2, nbSd + 32u).x;
  float haze = exp(1.0 * nbF(nbRot(p, -ang) * vec2(0.5, 1.0), 2.0, 4, nbSd + 9u) - 0.25);
  // the fibrous body: noise stretched along the flow of the dust, at two scales (the texture of a nebula swept by the wind of a star)
  float fib1 = nbGas(p + 5.0, ang, 4.5, 1.6, 0.16, 0.35, nbSd + 34u);
  float fib2 = nbGas(p + 9.0, ang + 0.2, 6.0, 4.2, 0.1, 0.5, nbSd + 35u);
  vec3 tint = mix(cR, mix(cH, cS, 0.5), Q.w * smoothstep(0.5, 1.6, r1));
  tint = mix(tint, vec3(0.62, 0.76, 1.0), 0.6 * exp(-r1 / 0.45));      // blue near the star, whatever the colour of the dust further out
  tint = mix(tint, vec3(0.85, 0.92, 1.0), 0.5 * exp(-r1 / 0.16));
  float strands = 0.38 * (0.5 * hA + 0.35 * hB + 0.4 * hC * Q.y);
  vec3 glow = tint * I * (scat * (0.03 + 0.05 * haze) + scat * (0.09 * fib1 + 0.065 * fib2) + strands * (0.15 + 1.0 * scat) * 0.7 + dv.y * 0.012);
  glow += mix(cR, vec3(1.0), 0.65) * nbCore(r1, 0.06) * 0.14 + mix(cR, vec3(1.0), 0.6) * nbCore(r2, 0.045) * 0.06;
  vec2 d2 = nbVeil(p + 7.0, S, P.z * 0.8, 0.15, 5.0, nbSd + 18u);
  vec3 ln = nbFd(p + 0.15 * w, 1.7, 3, nbSd + 36u);
  float lane = nbLine(ln.x, ln.yz, 0.04) * smoothstep(0.0, 0.4, nbF(p + 2.0, 1.0, 3, nbSd + 37u));
  vec3 Tv = exp(-vec3(0.9, 1.1, 1.4) * (d2.x * P.w + 0.7 * lane));
  nbT = mix(vec3(1.0), Tv, env);
  nbE = glow * Tv * env;
  nbDn = 2.5 * env * smoothstep(1.6, 0.2, r1);
  nbYg = 0.6 * env * smoothstep(1.6, 0.2, r1);
}

// ============================================================================================================================
// planetary nebula, as the Ring or the Helix look: one soft, thick, mottled ring with a hollow middle, brighter towards two opposite
// sides, teal inside and dusky rose outside, short knots on its inner face, a faint ragged halo.  Its shape is broken at every scale.
// P = (thickness, ellipticity, ears, halo), Q = (ring radius, knots, angle, outer shell)
void nbPlanetary(vec2 p, int i) {
  vec4 P = uNebP[i], Q = uNebQ[i];
  vec3 cS = uNebCol[4 * i].rgb, cH = uNebCol[4 * i + 1].rgb, cO = uNebCol[4 * i + 2].rgb;
  float env = smoothstep(2.0, 1.4, length(p));
  if (env <= 0.0) return;
  vec2 pe = nbRot(p, Q.z); pe.y /= P.y;
  float rho = length(pe);
  vec2 u = pe / max(rho, 1e-4);
  float Rb = Q.x * (1.0 + 0.12 * nbF(u, 1.7, 3, nbSd) + 0.06 * nbF(u + 3.0, 5.0, 2, nbSd + 1u));
  float rr = rho / Rb + 0.12 * nbF(p, 2.6 / Q.x, 3, nbSd + 2u);
  float x = (rr - 0.86) / (rr < 0.86 ? P.x * 0.85 : P.x * 0.6);
  float ring = exp(-x * x);
  float ansae = max(0.45 + 0.85 * u.x * u.x + 0.7 * nbF(pe / Q.x * 1.3, 1.4, 2, nbSd + 3u), 0.0);
  float mott = exp(1.3 * nbF(p, 4.5 / Q.x, 4, nbSd + 4u) - 0.3);
  float fine = nbRidge(p, 7.0 / Q.x, 3, 3.0, nbSd + 5u);
  float kn = pow(smoothstep(0.0, 0.7, nbPf(p, vec2(0.0), 7.0, 1.4, 3, nbSd + 6u) + 0.2), 2.0);
  float kband = smoothstep(0.42, 0.68, rr) * (1.0 - smoothstep(0.72, 0.95, rr));
  float inner = smoothstep(0.95, 0.35, rr) * (0.45 + 0.55 * smoothstep(-0.4, 0.5, nbF(p, 2.6 / Q.x, 4, nbSd + 7u)));
  float halo = exp(-max(rr - 1.0, 0.0) * 3.0) * smoothstep(0.85, 1.2, rr) * smoothstep(-0.35, 0.45, nbF(p, 2.0 / Q.x, 4, nbSd + 8u));
  float shell2 = exp(-sqf((rr - 1.55 - 0.2 * nbF(u, 2.0, 3, nbSd + 9u)) / 0.09)) * smoothstep(-0.1, 0.55, nbF(u + 6.0, 1.3, 2, nbSd + 10u));
  vec3 ringCol = mix(cO, mix(cH, cS, 0.4), smoothstep(0.74, 1.08, rr));
  vec3 glow = ringCol * ring * ansae * mott * (0.65 + 0.7 * fine) * 0.14
            + mix(cO, vec3(0.7, 0.85, 1.0), 0.35) * inner * 0.026
            + mix(cH, cO, 0.5) * kn * kband * Q.y * 0.045
            + mix(cH, cS, 0.5) * halo * P.w * 0.018
            + mix(cH, cO, 0.3) * shell2 * Q.w * 0.012;
  if (P.z > 0.01) {                                            // faint bulbs along the short axis, not rings
    float ey = abs(pe.y) / Q.x, ex = pe.x / Q.x;
    float ears = exp(-sqf((ey - 1.2) / 0.4) - pow(ex / 0.55, 2.0)) * (0.55 + 0.9 * max(nbF(p, 3.0 / Q.x, 3, nbSd + 11u), 0.0));
    glow += mix(cH, cO, 0.35) * ears * P.z * 0.022;
  }
  glow = glow * 1.45 + vec3(0.75, 0.85, 1.0) * nbCore(rho, 0.02) * 0.06;
  nbE = glow * env;
  nbDn = 0.5 * env * smoothstep(1.0, 0.2, rr);
  nbYg = 0.15 * env;
}

// ============================================================================================================================
// cloud: the other kind of nursery, as the Lagoon or the heart of Orion look: an irregular glow round a young cluster off its middle,
// ragged at the edges, pale near the stars and rose further out, cut by dark lanes of dust in front and broken by knots.
// P = (size along, size across, lane strength, clumpiness), Q = (dust, angle of the lanes, -, -), S = the cluster
void nbCloud(vec2 p, int i) {
  vec4 P = uNebP[i], Q = uNebQ[i];
  vec2 S = uNebS[i].xy;
  vec3 cS = uNebCol[4 * i].rgb, cH = uNebCol[4 * i + 1].rgb, cO = uNebCol[4 * i + 2].rgb, cR = uNebCol[4 * i + 3].rgb;
  vec2 w = vec2(nbF(p, 1.1, 3, nbSd), nbF(p + 5.0, 1.1, 3, nbSd + 1u));
  vec2 q = p + 0.45 * w;
  float er = length(q / P.xy) + 0.55 * nbF(p, 2.1, 4, nbSd + 2u);
  float env = smoothstep(1.35, 0.15, er) * smoothstep(1.95, 1.45, length(p));
  if (env <= 0.0) return;
  float rs = length(p - S);
  float core = 1.0 / (1.0 + pow(rs / 0.32, 2.0));
  float body = nbGas(p + 1.3, Q.y, 1.6, 2.6, 0.45, 0.45, nbSd + 3u);
  float fine = nbGas(p * 1.7 + 4.0, Q.y + 1.2, 1.3, 4.5, 0.35, 0.6, nbSd + 4u);
  float knots = 0.35 + 1.3 * smoothstep(-0.25, 0.65, nbF(q, 4.0, 4, nbSd + 5u));
  // oxygen and starlight near the cluster, hydrogen around it, the dusty outskirts brown
  float z = rs + 0.35 * nbF(p, 1.6, 3, nbSd + 6u);
  vec3 col = mix(mix(cO, vec3(0.85, 0.88, 0.95), 0.35), cH, smoothstep(0.12, 0.55, z));
  col = mix(col, cS, smoothstep(0.6, 1.2, z));
  vec3 glow = col * (0.3 * body + 0.14 * fine) * knots * (0.34 + 1.1 * core) * env * 0.66
            + mix(cR, vec3(1.0), 0.5) * nbCore(rs, 0.09) * 0.11;
  // the dark: a broad ragged lane across the glow, and two veils of dust in front
  vec2 lq = nbRot(q - S, -Q.y);
  float lx = lq.y - 0.18 + 0.28 * nbF(p, 1.4, 4, nbSd + 7u) + 0.09 * nbF(p, 5.0, 3, nbSd + 8u);
  float lw = 0.07 + 0.1 * max(nbF(p + 2.0, 1.2, 3, nbSd + 9u) + 0.3, 0.0);
  float lane = exp(-pow(abs(lx) / lw, 1.6)) * smoothstep(1.25, 0.35, length(q)) * P.z * (0.55 + 0.75 * smoothstep(-0.2, 0.5, nbF(p, 6.5, 4, nbSd + 10u)));
  vec3 rimE;
  vec3 Tv = nbVeils(p, S, Q.x, 1.6, mix(cH, cS, 0.5), nbSd + 11u, rimE);
  vec3 T = Tv * exp(-vec3(1.6, 1.9, 2.3) * lane);
  float rim = exp(-sqf((abs(lx) - lw * 1.15) / (lw * 0.35))) * lane * core;
  nbT = mix(vec3(1.0), T, smoothstep(0.0, 0.5, env));
  nbE = (glow * T + rimE * env + mix(cS, vec3(1.0, 0.75, 0.5), 0.4) * rim * 0.11) * smoothstep(0.0, 0.35, env + 0.05);
  nbDn = 2.0 * env * core;
  nbYg = 0.7 * env * core;
}

// ============================================================================================================================
// dark globules and lanes: dense cometary clouds in a power-law of sizes, their tails pointing away from the cluster that sculpts them (so they
// fan out like a field of comets), a thin lit rim on the side that faces it, ragged wisps round them; lanes between.  They darken the glow behind
// (put them over a nebula); a trace of haze of their own.  P = (cell, density, tail, lanes), Q = (size, opacity, light angle, haze)
float nbGlobT(vec2 p, vec4 P, vec2 Lc) {
  vec2 w = vec2(nbF(p, 3.0, 3, nbSd), nbF(p + 4.0, 3.0, 3, nbSd + 1u));
  vec2 q = p + 0.03 * w;
  float tau = 0.0;
  float fp0 = nbFp;
  for (int layer = 0; layer < 3; layer++) {
    float cell = layer == 0 ? P.x * 1.4 : (layer == 1 ? P.x * 0.65 : P.x * 0.33);
    float dens = layer == 0 ? P.y * 0.22 : (layer == 1 ? P.y * 0.26 : P.y * 0.1);
    float size = layer == 0 ? 1.0 : (layer == 1 ? 0.4 : 0.18);
    size *= nbGlobSize;
    vec2 ci = floor(q / cell);
    for (int j = -1; j <= 1; j++) {
      for (int k = -1; k <= 1; k++) {
        vec2 c = ci + vec2(float(j), float(k));
        vec3 h = hash3(ivec3(int(c.x), int(c.y), 5 + layer * 4), nbSd);
        vec2 ctr = (c + 0.2 + 0.6 * h.yz) * cell;
        if (h.x > dens * 2.0 * smoothstep(-0.35, 0.35, nbF(ctr, 0.9, 2, nbSd + 31u))) continue;
        vec3 h2 = hash3(ivec3(int(c.x), int(c.y), 9 + layer * 4), nbSd);
        float r = size * (0.35 + 0.9 * h2.x * h2.x);
        float tl = min(P.z * r * (0.5 + 1.5 * h2.y * h2.y), 0.8 * cell);
        vec2 ax = nbRot(normalize(ctr - Lc), (h2.z - 0.5) * 0.7);
        vec2 d = q - ctr;
        nbFp = fp0 * 1.6 / r;
        d += r * 0.5 * vec2(nbF(d / r * 1.6 + h.yz * 37.0, 1.0, 3, nbSd + 21u), nbF(d / r * 1.6 + h.zx * 41.0 + 9.0, 1.0, 3, nbSd + 22u));
        nbFp = fp0;
        float a = dot(d, ax), b = dot(d, vec2(-ax.y, ax.x));
        float t;
        if (a < 0.0) t = exp(-1.5 * (a * a + b * b) / (r * r));
        else {
          float wt = r * (1.0 - 0.55 * smoothstep(0.0, tl, a));
          t = exp(-1.5 * b * b / (wt * wt) - a / (0.6 * tl));
        }
        tau = max(tau, smoothstep(0.0, 1.0, t) * (0.35 + 0.8 * h2.y) * (layer == 0 ? 0.8 : 1.0));
      }
    }
  }
  return tau;
}
void nbDark(vec2 p, int i) {
  vec4 P = uNebP[i], Q = uNebQ[i];
  nbGlobSize = Q.x;
  vec2 Lc = vec2(cos(Q.z), sin(Q.z)) * 2.4;
  vec2 ls = normalize(Lc - p);
  vec3 cS = uNebCol[4 * i].rgb, cH = uNebCol[4 * i + 1].rgb, cO = uNebCol[4 * i + 2].rgb;
  float env = smoothstep(1.8, 1.2, length(p));
  if (env <= 0.0) return;
  float e = clamp(1.3 * nbFp, 0.003, 0.02);
  float t0 = nbGlobT(p, P, Lc);
  vec2 g = vec2(nbGlobT(p + vec2(e, 0.0), P, Lc) - t0, nbGlobT(p + vec2(0.0, e), P, Lc) - t0) / e;
  float ragged = 0.8 + 0.4 * smoothstep(-0.4, 0.5, nbF(p, 14.0, 4, nbSd + 12u));
  float t = t0 * ragged;
  float core = smoothstep(0.2, 1.0, t);
  float lit = max(-dot(g, ls), 0.0) * exp(-2.0 * t0) * (0.4 + 0.8 * smoothstep(-0.3, 0.5, nbF(p, 6.0, 3, nbSd + 14u)));
  // lanes: long thin dark threads between the clouds
  vec3 ln = nbFd(p + 0.1 * vec2(nbF(p, 0.8, 3, nbSd + 15u), nbF(p + 3.0, 0.8, 3, nbSd + 16u)), 1.5, 3, nbSd + 17u);
  float lane = P.w * nbLine(ln.x, ln.yz, 0.025) * smoothstep(0.0, 0.45, nbF(p, 1.1, 3, nbSd + 18u));
  float hz = Q.w * (0.35 + 0.65 * smoothstep(-0.2, 0.5, nbF(p, 2.0, 4, nbSd + 8u))) * smoothstep(1.7, 0.4, length(p));
  vec3 hazeC = mix(cH, cO, 0.3);
  float tau = Q.y * (1.3 * pow(t, 1.3) + 0.7 * core) + 0.35 * lane;
  vec3 T = exp(-vec3(1.5, 1.7, 2.0) * tau * env);
  nbT = T;
  nbE = ((hazeC * hz * 0.02) * T + mix(cH, cO, 0.5) * min(lit * 0.0016, 0.02) * (1.0 - 0.7 * core)) * env;
}

// ============================================================================================================================
// faint arcs: pieces of a huge ring of hydrogen, a sharp outer edge and a soft inner decay, long tapered strands in it.
// P = (-, width, coverage, -), Q = (radius, -, angle, strength)
void nbArcs(vec2 p, int i) {
  vec4 P = uNebP[i], Q = uNebQ[i];
  vec3 cS = uNebCol[4 * i].rgb, cH = uNebCol[4 * i + 1].rgb, cO = uNebCol[4 * i + 2].rgb;
  float env = smoothstep(2.2, 1.6, length(p));
  if (env <= 0.0) return;
  float rho = length(p);
  vec2 u = p / max(rho, 1e-4);
  float Rb = Q.x * (1.0 + 0.22 * nbF(u, 1.0, 3, nbSd) + 0.07 * nbF(u + 4.0, 3.4, 3, nbSd + 1u));
  float x = (rho - Rb) / (P.y * Q.x);                // < 0 inside the ring
  float prof = x > 0.0 ? exp(-x * x * 6.0) : exp(x * 1.6);
  float cover = smoothstep(P.z - 0.4, P.z, nbF(p + 1.0, 1.1, 3, nbSd + 2u) + 0.4);
  vec2 st = nbSegs(u * rho / Rb, 1.0, 0.0, 0.0, 1.0, 0.22, 0.3, 1.0, 0.25, 0.2, 0.006, 1.0, 4, nbSd + 3u);
  float clump = exp(1.4 * nbF(p, 3.5, 4, nbSd + 4u) - 0.3);
  vec3 col = mix(cH, cO, smoothstep(-0.3, 0.8, x) * 0.7 + 0.3 * st.y);
  nbE = col * (prof * 0.55 + st.x * 0.4) * cover * clump * Q.w * 0.024 * env;
}

// ============================================================================================================================
// large faint wisps over the whole sky: thin sheets of ionised gas and dust, warped by curl noise (every texel, so it is kept cheap)
uniform vec4 uNebWisp;        // x: strength (0 = none), yzw: colour
void nbWisps(SkyRay r, inout SkyAcc a) {
  if (uNebWisp.x <= 0.0) return;
  vec3 d = r.d;
  uint s = uSeed + 6001u;
  float big = fbm(d * 1.1 + 3.0, 4, 0.55, s);                  // where the wisps live
  float mask = smoothstep(0.0, 0.45, big);
  if (mask <= 0.0) return;
  vec3 q = d * 3.4;
  q += 0.55 * noiseVec(q * 0.45 + 7.0, s + 11u);              // the flow they follow
  float rg = ridged(q, 5, 0.55, s + 21u);
  float f = pow(smoothstep(0.5, 0.98, rg), 2.2);
  float rg2 = ridged(q * 2.7 + 5.0, 3, 0.6, s + 31u);
  float fib = f * (0.35 + 1.1 * smoothstep(0.35, 0.95, rg2));  // fibres inside the filaments
  float sheet = 0.12 * smoothstep(0.3, 0.9, rg) * smoothstep(0.1, 0.6, big);
  float sel = fbm(d * 1.7 + 11.0, 3, 0.5, s + 41u);
  vec3 col = mix(uNebWisp.yzw, vec3(0.1, 0.55, 0.62), smoothstep(0.25, 0.5, sel));
  col = mix(col, vec3(0.5, 0.35, 0.8), smoothstep(-0.25, -0.5, sel) * 0.7);
  skyOver(a, nbTone(col * (fib * 1.1 + sheet) * mask * uNebWisp.x * 0.012), vec3(1.0), 0.0);
}

void skyNebulaLayer(SkyRay r, inout SkyAcc a) {
  nbWisps(r, a);
  for (int i = 0; i < uNebN; i++) {
    vec4 A = uNebA[i];
    float cd = dot(r.d, A.xyz);
    if (cd < A.w) continue;
    vec4 B = uNebB[i], C = uNebC[i];
    vec2 p = vec2(dot(r.d, B.xyz), dot(r.d, C.xyz)) / (cd * B.w);
    nbFp = r.fp / B.w;
    nbSd = uSeed + uint(uNebW[i].w);
    nbE = vec3(0.0); nbT = vec3(1.0); nbDn = 0.0; nbYg = 0.0;
    int ty = int(C.w + 0.5);
    if (ty == 1) nbPillars(p, i);
    else if (ty == 2) nbBubble(p, i);
    else if (ty == 3) nbRemnant(p, i);
    else if (ty == 4) nbReflect(p, i);
    else if (ty == 5) nbPlanetary(p, i);
    else if (ty == 6) nbDark(p, i);
    else if (ty == 7) nbArcs(p, i);
    else if (ty == 8) nbCloud(p, i);
    skyOver(a, nbTone(nbE * uNebW[i].x), nbT, nbDn * uNebW[i].y);
    a.pop.a = mix(a.pop.a, 1.0, nbYg);
  }
}
`;

  // ---------------------------------------------------------------------------------------------------------------
  // palettes: the colour of the four kinds of light of a nebula (linear rgb, the strongest channel about 1): sulphur (the cloud surfaces),
  // hydrogen (the bulk), oxygen (near the hot stars), reflection (starlight scattered by dust)
  const PAL = {
    natural: { S: [0.72, 0.42, 0.28], H: [0.86, 0.38, 0.40], O: [0.34, 0.62, 0.66], R: [0.46, 0.62, 0.92] },
    sho: { S: [0.80, 0.52, 0.26], H: [0.78, 0.68, 0.44], O: [0.28, 0.48, 0.72], R: [0.62, 0.70, 0.95] },
    hoo: { S: [0.72, 0.38, 0.34], H: [0.84, 0.34, 0.34], O: [0.26, 0.56, 0.74], R: [0.46, 0.62, 0.94] },
    ruby: { S: [0.64, 0.30, 0.22], H: [0.82, 0.32, 0.30], O: [0.72, 0.44, 0.50], R: [0.78, 0.56, 0.68] },
    emerald: { S: [0.74, 0.52, 0.28], H: [0.50, 0.70, 0.48], O: [0.28, 0.64, 0.56], R: [0.54, 0.76, 0.78] },
    violet: { S: [0.76, 0.42, 0.38], H: [0.70, 0.40, 0.58], O: [0.42, 0.46, 0.80], R: [0.56, 0.55, 0.92] },
    gold: { S: [0.82, 0.54, 0.26], H: [0.84, 0.64, 0.40], O: [0.40, 0.64, 0.68], R: [1.1, 0.86, 0.56] },
  };
  const PAL_WEIGHTS = {
    cloud: [['natural', 3], ['hoo', 2], ['sho', 1.5], ['ruby', 0.8], ['gold', 1]],
    pillars: [['natural', 3], ['sho', 3.5], ['hoo', 2], ['emerald', 0.8], ['gold', 1]],
    bubble: [['natural', 3], ['sho', 2], ['hoo', 3], ['violet', 0.8], ['emerald', 1]],
    reflection: [['natural', 3.5], ['hoo', 2], ['violet', 1.2], ['sho', 1], ['gold', 0.8], ['emerald', 0.2]],
    remnant: [['natural', 3], ['sho', 3], ['hoo', 2], ['ruby', 0.6], ['gold', 1]],
    planetary: [['natural', 3], ['sho', 2], ['hoo', 2], ['emerald', 1.2], ['violet', 0.8]],
    globules: [['natural', 1]],
    arcs: [['natural', 3], ['hoo', 1], ['violet', 1]],
  };
  const TYPE_WEIGHTS = [['pillars', 24], ['cloud', 16], ['bubble', 22], ['reflection', 20], ['remnant', 12], ['planetary', 8]];

  function basis(c, rot) {
    const t1 = v3.normalize(v3.cross(c, Math.abs(c[1]) < 0.97 ? [0, 1, 0] : [1, 0, 0]));
    const t2 = v3.cross(t1, c);
    const cs = Math.cos(rot), sn = Math.sin(rot);
    return [v3.add(v3.scale(t1, cs), v3.scale(t2, sn)), v3.add(v3.scale(t1, -sn), v3.scale(t2, cs))];
  }

  /**
   * The parameters of one object by type: P, Q (the vec4 the generator reads), S (the exciting star), extent (in object units), and the
   * bright stars.  `outward(turn, ellipticity)` is given for the object beside the world: the angle, in the frame of a shell turned by
   * `turn` and squashed by `ellipticity`, that points away from the world.
   */
  function params(type, r, o, outward) {
    const out = { P: [0, 0, 0, 0], Q: [0, 0, 0, 0], S: [0, 0], extent: 2.0, stars: [], dark: 0 };
    const pick = (k, lo, hi) => (o[k] !== undefined ? o[k] : r.range(lo, hi));
    if (type === TYPE.pillars) {
      const sx = r.range(-0.25, 0.25), sy = 1.0;
      out.P = [o.count ?? r.int(2, 5), pick('wall', -0.34, -0.06), pick('height', 0.75, 1.3), pick('lean', 0.05, 0.4)];
      out.Q = [pick('width', 0.075, 0.13), pick('ragged', 0.8, 1.2), pick('curve', -0.3, 0.55), 0];
      out.S = [sx, sy];
      out.stars = [[sx, sy, 12, [0.66, 0.77, 1.0], 0.6], [sx + r.range(0.15, 0.3), sy - r.range(0.05, 0.2), 5, [0.8, 0.88, 1.0], 0.0], [sx - r.range(0.2, 0.4), sy + r.range(0.0, 0.25), 3.5, [1.0, 0.85, 0.65], 0.0]];
      out.extent = 2.6;
    } else if (type === TYPE.bubble) {
      const rDense = r.range(0, 6.283), off = r.range(0.15, 0.4), turn = r.range(0, 3.14), jitter = r.range(-0.8, 0.8);
      out.P = [pick('thickness', 0.12, 0.2), pick('irregularity', 0.18, 0.32), pick('strands', 0.6, 1.2), pick('ellipticity', 0.74, 0.96)];
      const dense = outward ? outward(turn, out.P[3]) + jitter : rDense;      // the lit side faces away from the world
      out.Q = [dense, pick('dust', 0.4, 1.0), turn, pick('interior', 0.6, 1.2)];
      // the star sits towards the dense side (the direction is given in the turned frame of the shell)
      const c = Math.cos(turn), sn = Math.sin(turn), ex = Math.cos(dense) * off, ey = Math.sin(dense) * off * out.P[3];
      out.S = [c * ex + sn * ey, -sn * ex + c * ey];
      out.stars = [[out.S[0], out.S[1], 10, [0.66, 0.76, 1.0], 0.4]];
      out.extent = 2.1;
    } else if (type === TYPE.remnant) {
      out.P = [pick('thickness', 0.1, 0.17), pick('irregularity', 0.14, 0.28), pick('braid', 0.8, 1.4), pick('ellipticity', 0.74, 0.95)];
      out.Q = [pick('coverage', 0.8, 1.15), pick('arcs', 0.85, 1.15), r.range(0, 6.283), r.range(0, 6.283)];
      if (outward) out.Q[3] = outward(out.Q[2], out.P[3]);
      out.extent = 2.1;
    } else if (type === TYPE.reflection) {
      const a = r.range(0, 6.283);
      out.P = [Math.cos(a) * r.range(0.4, 0.7), Math.sin(a) * r.range(0.4, 0.7), pick('dust', 2.2, 3.2), pick('dark', 0.5, 1.0)];
      out.Q = [pick('light', 0.25, 0.45), pick('streaks', 0.6, 1.2), r.range(0, 3.14), pick('warm', 0, 0.5)];
      out.S = [r.range(-0.15, 0.15), r.range(-0.15, 0.15)];
      out.stars = [[out.S[0], out.S[1], 12, [0.66, 0.77, 1.0], 0.6], [out.P[0], out.P[1], 6, [0.78, 0.86, 1.0], 0.0]];
      out.stretch = pick('stretch', 0.85, 1.5);
      // the stars of the nebula sit in its elongated frame: where they are on the sphere
      out.toWorld = (x, y) => { const c = Math.cos(out.Q[2]), sn = Math.sin(out.Q[2]); const u = c * x + sn * y, v = -sn * x + c * y; const uu = u * out.stretch; return [c * uu - sn * v, sn * uu + c * v]; };
      out.extent = 2.0 * Math.max(1, out.stretch) + 0.1;
    } else if (type === TYPE.planetary) {
      out.P = [pick('thickness', 0.28, 0.42), pick('ellipticity', 0.68, 0.92), o.bipolar ?? (r.chance(0.4) ? r.range(0.5, 1.0) : 0), pick('halo', 0.6, 1.2)];
      out.Q = [pick('radius', 0.55, 0.65), pick('knots', 0.5, 1.0), r.range(0, 3.14), pick('rings', 0, 1)];
      out.stars = [[0, 0, 2.5, [0.7, 0.82, 1.0], 0.0]];
      out.extent = 2.0;
    } else if (type === TYPE.cloud) {
      const a = r.range(0, 6.283), off = r.range(0.1, 0.42);
      out.P = [pick('along', 0.9, 1.35), pick('across', 0.6, 0.95), pick('lane', 0.7, 1.5), pick('clumps', 0.6, 1.2)];
      out.Q = [pick('dust', 0.6, 1.2), r.range(0, 3.14), 0, 0];
      out.S = [Math.cos(a) * off, Math.sin(a) * off];
      out.stars = [[out.S[0], out.S[1], 7, [0.7, 0.8, 1.0], 0.0], [out.S[0] + r.range(-0.07, 0.07), out.S[1] + r.range(-0.07, 0.07), 4, [0.78, 0.86, 1.0], 0.0],
        [out.S[0] + r.range(-0.12, 0.12), out.S[1] + r.range(-0.12, 0.12), 2.6, [0.85, 0.9, 1.0], 0.0]];
      out.extent = 2.0;
    } else if (type === TYPE.globules) {
      out.P = [pick('cell', 0.45, 0.6), pick('density', 0.35, 0.6), pick('tail', 1.4, 2.4), pick('lanes', 0.3, 0.7)];
      out.Q = [pick('head', 0.11, 0.17), pick('opacity', 0.85, 1.0), r.range(0, 6.283), pick('haze', 0.3, 0.6)];
      out.extent = 1.8;
    } else if (type === TYPE.arcs) {
      out.P = [0, pick('width', 0.05, 0.1), pick('coverage', 0.3, 0.6), 0];
      out.Q = [1, 0, 0, pick('strength', 0.8, 1.3)];
      out.extent = 2.2;
    }
    return out;
  }

  function pickPalette(r, o, typeName) {
    if (o.palette && PAL[o.palette]) return PAL[o.palette];
    if (o.palette && typeof o.palette === 'object') return { ...PAL.natural, ...o.palette };
    return PAL[r.weighted(PAL_WEIGHTS[typeName] || PAL_WEIGHTS.pillars)];
  }

  function layout(ctx) {
    const { rng, intent, view } = ctx;
    // a great cloud takes the place of every nebula here: it is marched in a pass of its own (src/render/sky-cloud.js)
    const cloud = intent.cloud && !intent.off && WS.render.skyCloud && WS.render.skyCloud.layout(ctx);
    if (cloud) return cloud;
    const bright = intent.brightness ?? 1;
    // exposure and saturation of everything a nebula emits: the sky is a backdrop, and the planet the brightest, most saturated thing in it
    const tone = [clamp(intent.exposure ?? 0.62, 0, 3), clamp(intent.saturation ?? 0.9, 0, 2)];
    if (intent.off || bright <= 0) return { uniforms: { uNebN: 0, uNebWisp: [0, 0, 0, 0], uNebTone: tone }, key: 'off' };
    const plan = rng.fork('plan');
    // ---- which objects, where: explicit, or the default sky
    let list = Array.isArray(intent.objects) && intent.objects.length ? intent.objects.slice() : null;
    if (!list) {
      list = [];
      let heroType = intent.hero === 'none' ? null : (TYPE[intent.hero] ? intent.hero : plan.weighted(TYPE_WEIGHTS));
      const side = plan.chance(0.5) ? 1 : -1;
      const hat = intent.heroAt || [side * plan.range(0.38, 0.46), plan.range(-0.02, 0.1)];
      // a nursery is one of two very different pictures: pillars of a cloud wall, or a glowing cloud cut by dark lanes
      if (heroType === 'pillars' && intent.hero === 'pillars' && rng.fork('nursery').chance(0.5)) heroType = 'cloud';
      if (heroType) {
        const small = heroType === 'planetary';
        list.push({ type: heroType, at: hat, size: intent.heroSize ?? (small ? plan.range(0.06, 0.08) : plan.range(0.19, 0.24)), rot: heroType === 'pillars' ? plan.range(-2.0, 2.0) : undefined, palette: intent.heroPalette || intent.palette, hero: true });
      }
      const nExtra = Math.min(3, intent.extra ?? plan.int(1, 2));
      const c0 = heroType ? view.onScreen(hat[0], hat[1]) : view.fwd;
      const az0 = Math.atan2(c0[0], c0[2]);
      let types = TYPE_WEIGHTS.filter((t) => t[0] !== heroType);
      for (let k = 0; k < nExtra; k++) {
        const t = plan.weighted(types);
        types = types.filter((x) => x[0] !== t);
        const az = az0 + (k + 1) * (2.1 + plan.range(-0.35, 0.35)) * (plan.chance(0.5) ? 1 : 1) + (k % 2 ? 0.0 : 0.0);
        const el = plan.range(-0.6, 0.6);
        list.push({ type: t, dir: v3.fromAzEl(az, el), size: t === 'planetary' ? plan.range(0.06, 0.09) : plan.range(0.28, 0.4), palette: intent.palette });
      }
      const nGlob = Math.min(2, intent.globules ?? 0);
      for (let k = 0; k < nGlob; k++) {
        const base = heroType ? c0 : view.fwd;
        const ang = plan.range(0, 6.283), mag = plan.range(0.16, 0.3);
        let off = v3.add(v3.scale(view.right, Math.cos(ang) * mag), v3.scale(view.up, Math.sin(ang) * mag * 0.8));
        if (heroType === 'pillars' && list[0] && list[0].rot !== undefined) {
          // over the glow of the cavity (towards the exciting star), not over the dark wall
          const hb = basis(c0, list[0].rot), hs = list[0].size ?? 0.2;
          off = v3.add(v3.scale(hb[1], hs * plan.range(0.5, 0.8)), v3.scale(hb[0], hs * plan.range(-0.5, 0.5)));
        }
        list.push({ type: 'globules', dir: v3.normalize(v3.add(base, off)), size: plan.range(0.13, 0.19), palette: list[0] && list[0].palette });
      }
      const nArcs = Math.min(2, Math.round(intent.arcs ?? intent.wisps ?? 1));
      for (let k = 0; k < nArcs; k++) list.push({ type: 'arcs', dir: plan.unitVector(), size: plan.range(0.45, 0.8), palette: 'natural', bright: 0.6 });
    }
    list = list.slice(0, MAXOBJ);
    // far to near: faint arcs first, dark things last
    const order = { arcs: 0, pillars: 1, cloud: 1, bubble: 1, remnant: 1, reflection: 1, planetary: 1, globules: 2 };
    list.sort((a, b) => (order[a.type] ?? 1) - (order[b.type] ?? 1));

    const objs = [];
    list.forEach((o, idx) => {
      const r = rng.fork('obj' + idx);
      const type = TYPE[o.type] || 1;
      const c = o.dir ? v3.normalize(o.dir) : view.onScreen(o.at[0], o.at[1]);
      const R = o.size ?? 0.3;
      const rot = o.rot ?? r.range(0, 6.283);
      const [t1, t2] = basis(c, rot);
      let outward = null;
      if (o.hero) {
        const away = v3.sub(c, v3.scale(view.fwd, v3.dot(c, view.fwd)));        // from the middle of the picture to the object
        const ax = v3.dot(away, t1), ay = v3.dot(away, t2);
        outward = (turn, ell) => Math.atan2((Math.sin(turn) * ax + Math.cos(turn) * ay) / ell, Math.cos(turn) * ax - Math.sin(turn) * ay);
      }
      const pr = params(type, r, o, outward);
      const pal = pickPalette(r, o, o.type);
      if (o.hero && ctx.shared) ctx.shared.hero = { dir: c };      // where the object beside the world is, for the modules that keep clear of it
      objs.push({ type, c, R, t1, t2, pal, bright: (o.bright ?? 1) * bright, seed: r.int(1, 0xffffff), pr, o });
    });
    const A = [], B = [], C = [], P = [], Q = [], W = [], S = [], COL = [];
    for (let i = 0; i < MAXOBJ; i++) {
      const ob = objs[i];
      if (!ob) { A.push(0, 0, 1, 2); B.push(1, 0, 0, 1); C.push(0, 1, 0, 0); P.push(0, 0, 0, 0); Q.push(0, 0, 0, 0); W.push(0, 0, 0, 0); S.push(0, 0, 0, 0); for (let k = 0; k < 4; k++) COL.push(0, 0, 0, 0); continue; }
      A.push(...ob.c, Math.cos(Math.min(ob.pr.extent * ob.R, 1.5)));
      B.push(...ob.t1, ob.R);
      C.push(...ob.t2, ob.type);
      P.push(...ob.pr.P); Q.push(...ob.pr.Q); S.push(ob.pr.S[0], ob.pr.S[1], 0, 0);
      W.push(ob.bright, 1, ob.pr.stretch ?? 1, ob.seed);
      for (const k of ['S', 'H', 'O', 'R']) COL.push(...ob.pal[k], 0);
      // the exciting stars are drawn by the stars module
      const at = (x, y) => v3.normalize(v3.add(ob.c, v3.add(v3.scale(ob.t1, x * ob.R), v3.scale(ob.t2, y * ob.R))));
      if (intent.stars !== 0) for (const st of ob.pr.stars) ctx.shared.brightStars.push({ dir: ob.pr.toWorld ? at(...ob.pr.toWorld(st[0], st[1])) : at(st[0], st[1]), flux: st[2] * (intent.stars ?? 1), color: st[3], spikes: st[4] });
    }
    const wisp = intent.wisps ?? 1;
    const uniforms = { uNebN: objs.length, uNebA: A, uNebB: B, uNebC: C, uNebP: P, uNebQ: Q, uNebW: W, uNebS: S, uNebCol: COL, uNebWisp: [wisp, 0.62, 0.34, 0.36], uNebTone: tone };
    return { uniforms, key: [A, B, C, P, Q, W, S, COL, wisp, tone].map((x) => (Array.isArray(x) ? x.map((v) => +v.toFixed(4)) : x)), cost: 2 };
  }

  WS.render.skyModules = WS.render.skyModules || {};
  WS.render.skyModules.nebula = { layout };
})();
