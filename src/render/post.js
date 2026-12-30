// Output stage. See docs/ARCHITECTURE.md (section 6).
//
//   HDR (rgba16f) -> bloom (13-tap downsample / tent upsample mip chain, firefly-suppressed first step)
//                 -> composite: exposure, bloom, lens glare + ghosts (occlusion read back on the GPU from the HDR
//                    pixels of the star disc), vignette, tonemap ('agx' | 'aces' | 'neutral'), sRGB
//                 -> FXAA (only while the image is not being supersampled) -> film grain + dither -> screen.
//
// Hooks for renderers (optional, set during instance.render):
//   frame.flareSource = { direction: [x,y,z] (world, from the camera), angularRadius (radians, as drawn on screen),
//                         radiance: [r,g,b] (HDR value of the disc centre as written to the HDR buffer; the occlusion
//                         test compares the pixels with it), color: [r,g,b] (optional tint, default radiance),
//                         intensity: 1 (optional flare strength), size: angularRadius (optional apparent size used to
//                         scale the strength, 0.0047 = sun-like) }          -> lens flare for a renderer's own star
//   frame.flareSource = null                                                -> no flare for this frame
//   (left undefined: the flare follows spec.star, and there is none when spec.star.visible === false)
(function () {
  'use strict';
  const WS = window.WS;
  const { clamp, v3 } = WS.core.math;

  const BLOOM = { strength: 0.06, threshold: 1.1, knee: 0.8, floor: 0.16, scatter: 0.66 };
  const TONEMAPS = { agx: 0, aces: 1, neutral: 2 };

  // 13 bilinear taps (Jimenez 2014). Offsets are in source texels.
  const TAPS13 = `
  vec2 uv = gl_FragCoord.xy * uOutTexel;
  vec2 t = uTexel;
  vec3 a = fetch(uv + t * vec2(-2.0, 2.0)), b = fetch(uv + t * vec2(0.0, 2.0)), c = fetch(uv + t * vec2(2.0, 2.0));
  vec3 d = fetch(uv + t * vec2(-2.0, 0.0)), e = fetch(uv), f = fetch(uv + t * vec2(2.0, 0.0));
  vec3 g = fetch(uv + t * vec2(-2.0, -2.0)), h = fetch(uv + t * vec2(0.0, -2.0)), i = fetch(uv + t * vec2(2.0, -2.0));
  vec3 j = fetch(uv + t * vec2(-1.0, 1.0)), k = fetch(uv + t * vec2(1.0, 1.0));
  vec3 l = fetch(uv + t * vec2(-1.0, -1.0)), m = fetch(uv + t * vec2(1.0, -1.0));
`;

  const PREFILTER_FS = `
uniform sampler2D uTex;
uniform vec2 uTexel, uOutTexel;
uniform float uExposure;
uniform vec3 uThreshold;       // threshold, knee, share of dim light that still scatters
out vec4 o;
vec3 fetch(vec2 uv) {
  vec3 c = textureLod(uTex, uv, 0.0).rgb;
  if (any(isnan(c)) || any(isinf(c))) return vec3(0.0);
  return clamp(c, 0.0, 60000.0);
}
// Karis average: a lone very bright pixel cannot dominate its neighbourhood (no flickering fireflies)
vec4 grp(vec3 p, vec3 q, vec3 r, vec3 s, float w) {
  vec3 g = (p + q + r + s) * 0.25;
  float k = w / (1.0 + max(g.r, max(g.g, g.b)) * uExposure * 0.08);
  return vec4(g * k, k);
}
void main() {
${TAPS13}
  vec4 s = grp(j, k, l, m, 0.5) + grp(a, b, d, e, 0.125) + grp(b, c, e, f, 0.125) + grp(d, e, g, h, 0.125) + grp(e, f, h, i, 0.125);
  vec3 col = s.rgb / max(s.a, 1e-6) * uExposure;
  float br = max(col.r, max(col.g, col.b));
  float soft = clamp(br - uThreshold.x + uThreshold.y, 0.0, 2.0 * uThreshold.y);
  soft = soft * soft / (4.0 * uThreshold.y + 1e-4);
  float contrib = max(soft, br - uThreshold.x) / max(br, 1e-4);
  o = vec4(col * mix(uThreshold.z, 1.0, contrib), 1.0);
}
`;

  const DOWN_FS = `
uniform sampler2D uTex;
uniform vec2 uTexel, uOutTexel;
out vec4 o;
vec3 fetch(vec2 uv) { return textureLod(uTex, uv, 0.0).rgb; }
void main() {
${TAPS13}
  o = vec4(e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125, 1.0);
}
`;

  // 3x3 tent of the next smaller level, blended over the current one (energy conserving: mix(current, wider, scatter))
  const UP_FS = `
uniform sampler2D uTex;
uniform vec2 uTexel, uOutTexel;
uniform float uScatter;
out vec4 o;
vec3 fetch(vec2 uv) { return textureLod(uTex, uv, 0.0).rgb; }
void main() {
  vec2 uv = gl_FragCoord.xy * uOutTexel;
  vec2 t = uTexel;
  vec3 s = fetch(uv) * 4.0;
  s += (fetch(uv + vec2(t.x, 0.0)) + fetch(uv - vec2(t.x, 0.0)) + fetch(uv + vec2(0.0, t.y)) + fetch(uv - vec2(0.0, t.y))) * 2.0;
  s += fetch(uv + t) + fetch(uv - t) + fetch(uv + vec2(t.x, -t.y)) + fetch(uv + vec2(-t.x, t.y));
  o = vec4(s * 0.0625, uScatter);
}
`;

  // 1x1 pass: how much of the star disc is really visible in the HDR image (planet, atmosphere, rings in front)
  const PROBE_FS = `
#include "starlimb"
uniform sampler2D uTex;
uniform vec2 uStarUv, uRadiusUv;
uniform vec3 uExpected;
out vec4 o;
void main() {
  vec3 sum = vec3(0.0);
  float n = 0.0;
  for (int i = 0; i < 64; i++) {
    float r = sqrt((float(i) + 0.5) / 64.0) * 0.78;
    float a = float(i) * 2.39996323;
    vec2 uv = uStarUv + vec2(cos(a), sin(a)) * r * uRadiusUv;
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) continue;
    vec3 c = textureLod(uTex, uv, 0.0).rgb;
    if (any(isnan(c)) || any(isinf(c))) c = vec3(0.0);
    vec3 expected = uExpected * limbDarkening(sqrt(1.0 - r * r));
    sum += clamp(c / max(expected, vec3(1e-4)), 0.0, 1.0);
    n += 1.0;
  }
  vec3 v = n > 0.0 ? min(sum / n * 1.12, vec3(1.0)) : vec3(0.0);
  o = vec4(v, dot(v, vec3(0.2126, 0.7152, 0.0722)));
}
`;

  // grain and dither, applied to display-referred (sRGB encoded) colour right before the screen
  const FILM = `
uniform float uGrain;
uniform uint uSeed;
vec3 filmOutput(vec3 c) {
  uvec2 px = uvec2(gl_FragCoord.xy);
  uvec3 h = pcg3d(uvec3(px, uSeed));
  uvec3 h2 = pcg3d(uvec3(px.yx, uSeed + 7919u));
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // grain: strongest in the lower mid tones, none on pure black space
  float amp = 0.014 * uGrain * smoothstep(0.01, 0.16, l) * (1.0 - 0.7 * smoothstep(0.45, 1.0, l));
  float n = float(h.x >> 8u) * (1.0 / 16777216.0) + float(h.y >> 8u) * (1.0 / 16777216.0) - 1.0;
  c += n * amp;
  float d = float(h2.x >> 8u) * (1.0 / 16777216.0) + float(h2.y >> 8u) * (1.0 / 16777216.0) - 1.0;
  c += d * (1.0 / 255.0) * smoothstep(0.0, 1.5 / 255.0, max(c.r, max(c.g, c.b)));
  return clamp(c, 0.0, 1.0);
}
`;
  WS.glsl.film = FILM;   // the engine applies it itself after rescaling a reduced moving frame

  const COMPOSITE_FS = `
#include "color"
#include "hash"
uniform sampler2D uColor, uBloomTex, uProbe, uProbe2;
uniform vec2 uOutTexel, uBloomTexel;
uniform float uExposure, uBloomStrength, uVignette, uAspect;
uniform int uTonemap;
uniform vec4 uFlare;           // star position (x, y in half-height units), disc radius, strength
uniform vec3 uFlareColor;
uniform vec4 uFlare2;          // the companion sun's flare: the same, with its own probe
uniform vec3 uFlareColor2;
out vec4 o;
#ifndef LDR_OUT
${FILM}
#endif

#include "tonemaps"

// ---- lens ---------------------------------------------------------------------------------------------------------
float hexDist(vec2 p) { p = abs(p); return max(p.x * 0.866025 + p.y * 0.5, p.y); }
// soft aperture-shaped reflection with a slight colour fringe and a brighter rim
vec3 ghost(vec2 q, float radius, float rim) {
  float d = hexDist(q) * 0.55 + length(q) * 0.45;
  vec3 r = radius * vec3(1.045, 1.0, 0.955);
  vec3 body = 1.0 - smoothstep(r * 0.86, r * 1.03, vec3(d));
  return body * mix(vec3(1.0), smoothstep(r * 0.35, r * 0.98, vec3(d)), rim);
}
float angleNoise(float x, float period) {
  float i = floor(x), f = fract(x);
  float a = float(hashU(uint(mod(i, period)) + 77u) >> 8u), b = float(hashU(uint(mod(i + 1.0, period)) + 77u) >> 8u);
  return mix(a, b, f * f * (3.0 - 2.0 * f)) * (1.0 / 16777216.0);
}
vec3 lensFlareOf(vec2 p, vec4 F, vec3 FC, sampler2D PR) {
  vec4 probe = texelFetch(PR, ivec2(0), 0);
  if (probe.a <= 0.002) return vec3(0.0);
  vec2 s = F.xy;
  float R = F.z;
  vec2 d = p - s;
  float r = length(d);
  vec3 sc = FC * probe.rgb;       // the probe carries occlusion and atmospheric reddening
  float small = min(R, 0.05);
  // veiling glare around the source
  float glare = 0.70 * exp(-pow(r / (small * 1.7 + 0.012), 2.0))
              + 0.20 / (1.0 + pow(r / (small * 1.1 + 0.031), 2.2))
              + 0.028 * exp(-r / 0.24) + 0.0065 * exp(-r / 0.80);
  // six-blade diffraction star with faint colour banding along the spikes, plus weaker secondaries
  vec3 spikes = vec3(0.0);
  if (r < 1.1) for (int k = 0; k < 6; k++) {
    float a = 0.30 + float(k) * 0.52359878;
    bool major = k % 2 == 0;
    vec2 ax = vec2(cos(a), sin(a));
    float along = abs(dot(d, ax)), across = abs(dot(d, vec2(-ax.y, ax.x)));
    float w = 0.0014 + along * 0.0062;
    float reach = major ? 0.17 + 0.07 * float(k == 2) : 0.05;
    float line = exp(-across * across / (w * w)) * exp(-along / reach) / (1.0 + along * 15.0) * (0.0014 / w + 0.35);
    vec3 band = 1.0 + 0.32 * smoothstep(0.02, 0.1, along) * cos(along * 105.0 + vec3(0.0, 1.7, 3.5));
    spikes += band * line * (major ? 1.0 : 0.4);
  }
  // fine irregular rays close to the source
  float rays = 0.0;
  if (r < 0.45) {
    float an = atan(d.y, d.x) * (1.0 / 6.2831853) + 0.5;
    float fine = angleNoise(an * 160.0, 160.0) * 0.65 + angleNoise(an * 57.0 + 3.0, 57.0) * 0.35;
    rays = pow(fine, 5.0) * exp(-r / 0.085) / (1.0 + r * 30.0) * smoothstep(small, small * 2.5 + 0.004, r);
  }
  float streak = exp(-abs(d.y) / 0.0028) * exp(-abs(d.x) / 0.42) * 0.020;
  // on a large disc the veil wraps around the limb instead of washing out the surface detail
  float onDisc = mix(1.0, 0.12 + 0.88 * smoothstep(R * 0.55, R * 1.35, r), saturate((R - 0.025) / 0.06));
  vec3 g = sc * onDisc * (vec3(1.0, 0.97, 0.93) * glare + spikes * 0.45 + rays * 0.65) + sc * vec3(0.45, 0.65, 1.0) * streak * onDisc;
  // internal reflections on the axis through the image centre
  float spread = smoothstep(0.1, 0.55, length(s));
  vec3 gh = vec3(0.0);
  gh += vec3(0.30, 0.55, 1.00) * ghost(p + s * 0.36, 0.046, 0.45) * 0.0105;
  gh += vec3(0.55, 1.00, 0.70) * ghost(p + s * 0.66, 0.019, 0.15) * 0.0170;
  gh += vec3(1.00, 0.62, 0.36) * ghost(p + s * 1.04, 0.110, 0.80) * 0.0048;
  gh += vec3(0.42, 0.50, 1.00) * ghost(p + s * 1.52, 0.205, 0.90) * 0.0030;
  gh += vec3(1.00, 0.74, 0.48) * ghost(p - s * 0.46, 0.028, 0.30) * 0.0085;
  gh += vec3(0.70, 0.45, 1.00) * ghost(p + s * 0.14, 0.012, 0.20) * 0.0120;
  // faint spectral halo ring
  float ring = (length(p + s * 0.22) - 0.56) / 0.022;
  vec3 spectrum = exp(-vec3((ring - 0.9) * (ring - 0.9), ring * ring, (ring + 0.9) * (ring + 0.9)));
  float arc = smoothstep(0.2, 1.0, dot(normalize(p + s * 0.22 + 1e-5), -normalize(s + 1e-5)));
  gh += spectrum * 0.0011 * arc;   // barely there: any stronger and it reads as a rainbow glued to planet limbs
  g += sc * gh * (spread * 1.35);
  return g * F.w;
}

void main() {
  vec2 uv = gl_FragCoord.xy * uOutTexel;
  vec3 c = textureLod(uColor, uv, 0.0).rgb;
  if (any(isnan(c)) || any(isinf(c))) c = vec3(0.0);
  c = max(c, vec3(0.0)) * uExposure;
  if (uBloomStrength > 0.0) {
    vec2 t = uBloomTexel * 0.5;
    vec3 b = textureLod(uBloomTex, uv + vec2(-t.x, -t.y), 0.0).rgb + textureLod(uBloomTex, uv + vec2(t.x, -t.y), 0.0).rgb
           + textureLod(uBloomTex, uv + vec2(-t.x, t.y), 0.0).rgb + textureLod(uBloomTex, uv + vec2(t.x, t.y), 0.0).rgb;
    c += b * (0.25 * uBloomStrength);
  }
  vec2 p = (uv * 2.0 - 1.0) * vec2(uAspect, 1.0);
  if (uFlare.w > 0.0) c += lensFlareOf(p, uFlare, uFlareColor, uProbe);
  if (uFlare2.w > 0.0) c += lensFlareOf(p, uFlare2, uFlareColor2, uProbe2);
  // optical vignetting (about 0.7 in the corners)
  float r2 = dot(p, p) / (uAspect * uAspect + 1.0);
  float vig = 1.0 / ((1.0 + 0.2 * r2) * (1.0 + 0.2 * r2));
  c *= max(mix(1.0, vig, uVignette), 0.0);
  if (uTonemap == 1) c = tonemapAces(c);
  else if (uTonemap == 2) c = tonemapNeutral(c);
  else c = tonemapAgx(c);
  c = linearToSrgb(c);
#ifndef LDR_OUT
  c = filmOutput(c);
#endif
  o = vec4(c, 1.0);
}
`;

  // FXAA 3.11-style edge anti-aliasing on the display-referred image, with isolated bright points (stars) protected.
  const FXAA_FS = `
#include "hash"
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uAmount;
out vec4 o;
${FILM}
float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
float lumAt(vec2 uv) { return lum(textureLod(uTex, uv, 0.0).rgb); }
vec3 fxaa(vec2 uv, vec3 cM) {
  float lM = lum(cM);
  float lS = lum(textureLodOffset(uTex, uv, 0.0, ivec2(0, -1)).rgb);
  float lN = lum(textureLodOffset(uTex, uv, 0.0, ivec2(0, 1)).rgb);
  float lW = lum(textureLodOffset(uTex, uv, 0.0, ivec2(-1, 0)).rgb);
  float lE = lum(textureLodOffset(uTex, uv, 0.0, ivec2(1, 0)).rgb);
  float hi = max(lM, max(max(lN, lS), max(lE, lW)));
  float lo = min(lM, min(min(lN, lS), min(lE, lW)));
  float range = hi - lo;
  if (range < max(0.028, hi * 0.115)) return cM;
  float lSW = lum(textureLodOffset(uTex, uv, 0.0, ivec2(-1, -1)).rgb);
  float lNE = lum(textureLodOffset(uTex, uv, 0.0, ivec2(1, 1)).rgb);
  float lNW = lum(textureLodOffset(uTex, uv, 0.0, ivec2(-1, 1)).rgb);
  float lSE = lum(textureLodOffset(uTex, uv, 0.0, ivec2(1, -1)).rgb);
  float edgeH = abs(lNW + lSW - 2.0 * lW) + 2.0 * abs(lN + lS - 2.0 * lM) + abs(lNE + lSE - 2.0 * lE);
  float edgeV = abs(lNW + lNE - 2.0 * lN) + 2.0 * abs(lW + lE - 2.0 * lM) + abs(lSW + lSE - 2.0 * lS);
  bool horizontal = edgeH >= edgeV;
  float l1 = horizontal ? lS : lW, l2 = horizontal ? lN : lE;
  float g1 = l1 - lM, g2 = l2 - lM;
  bool first = abs(g1) >= abs(g2);
  float gradient = 0.25 * max(abs(g1), abs(g2));
  float stepAcross = horizontal ? uTexel.y : uTexel.x;
  float lumaEdge;
  if (first) { stepAcross = -stepAcross; lumaEdge = 0.5 * (l1 + lM); } else lumaEdge = 0.5 * (l2 + lM);
  vec2 mid = uv;
  if (horizontal) mid.y += stepAcross * 0.5; else mid.x += stepAcross * 0.5;
  vec2 along = horizontal ? vec2(uTexel.x, 0.0) : vec2(0.0, uTexel.y);
  const float STEPS[10] = float[10](1.0, 1.0, 1.0, 1.5, 2.0, 2.0, 2.0, 3.0, 4.0, 8.0);
  vec2 p1 = mid - along, p2 = mid + along;
  float e1 = lumAt(p1) - lumaEdge, e2 = lumAt(p2) - lumaEdge;
  bool done1 = abs(e1) >= gradient, done2 = abs(e2) >= gradient;
  for (int i = 1; i < 10; i++) {
    if (done1 && done2) break;
    if (!done1) { p1 -= along * STEPS[i]; e1 = lumAt(p1) - lumaEdge; done1 = abs(e1) >= gradient; }
    if (!done2) { p2 += along * STEPS[i]; e2 = lumAt(p2) - lumaEdge; done2 = abs(e2) >= gradient; }
  }
  float d1 = horizontal ? uv.x - p1.x : uv.y - p1.y;
  float d2 = horizontal ? p2.x - uv.x : p2.y - uv.y;
  float edgeOffset = 0.5 - min(d1, d2) / max(d1 + d2, 1e-6);
  bool correct = ((d1 < d2 ? e1 : e2) < 0.0) != (lM < lumaEdge);
  float offset = correct ? edgeOffset : 0.0;
  // sub-pixel aliasing; an isolated bright point (a star) is left almost untouched
  float avg = (2.0 * (lN + lS + lE + lW) + lNW + lNE + lSW + lSE) / 12.0;
  float sub = saturate(abs(avg - lM) / range);
  sub = sub * sub * (3.0 - 2.0 * sub);
  float isolated = smoothstep(0.25, 0.55, (lM - max(max(lN, lS), max(lE, lW))) / range);
  offset = max(offset, sub * sub * 0.7 * (1.0 - 0.85 * isolated));
  vec2 f = uv;
  if (horizontal) f.y += offset * stepAcross; else f.x += offset * stepAcross;
  return textureLod(uTex, f, 0.0).rgb;
}
void main() {
  vec2 uv = gl_FragCoord.xy * uTexel;
  vec3 c = textureLod(uTex, uv, 0.0).rgb;
  c = mix(c, fxaa(uv, c), uAmount);
  o = vec4(filmOutput(c), 1.0);
}
`;

  class Post {
    constructor(ctx) {
      this.ctx = ctx;
      const glu = ctx.glu;
      this.programs = {
        prefilter: WS.core.Passes.screen(glu, PREFILTER_FS, { name: 'post-bloom-prefilter' }),
        down: WS.core.Passes.screen(glu, DOWN_FS, { name: 'post-bloom-down' }),
        up: WS.core.Passes.screen(glu, UP_FS, { name: 'post-bloom-up' }),
        probe: WS.core.Passes.screen(glu, PROBE_FS, { name: 'post-flare-probe' }),
        composite: WS.core.Passes.screen(glu, COMPOSITE_FS, { name: 'post-composite' }),
        compositeLdr: WS.core.Passes.screen(glu, COMPOSITE_FS, { name: 'post-composite-ldr', defines: { LDR_OUT: true } }),
        fxaa: WS.core.Passes.screen(glu, `#include "common"\n${FXAA_FS}`, { name: 'post-fxaa' }),
      };
      this.targets = null;
    }

    ensure(w, h) {
      let t = this.targets;
      if (t && t.width === w && t.height === h) return t;
      this.release();
      const glu = this.ctx.glu;
      const levels = clamp(Math.floor(Math.log2(Math.max(2, Math.min(w, h)))) - 3, 2, 8);
      const bloom = [];
      let bw = w, bh = h;
      for (let i = 0; i < levels; i++) {
        bw = Math.max(1, bw >> 1); bh = Math.max(1, bh >> 1);
        bloom.push(glu.texture2D({ width: bw, height: bh, format: 'rgba16f' }));
      }
      t = this.targets = { width: w, height: h, bloom, probe: glu.texture2D({ width: 1, height: 1, format: 'rgba16f', filter: 'nearest' }), probe2: glu.texture2D({ width: 1, height: 1, format: 'rgba16f', filter: 'nearest' }), ldr: null };
      return t;
    }

    release() {
      const t = this.targets;
      if (!t) return;
      t.bloom.forEach((b) => b.dispose());
      t.probe.dispose();
      t.probe2.dispose();
      if (t.ldr) t.ldr.dispose();
      this.targets = null;
    }

    renderBloom(source, t, exposure) {
      const glu = this.ctx.glu;
      const P = this.programs;
      const levels = t.bloom;
      const first = levels[0];
      glu.framebuffer([first]);
      P.prefilter.use().set({
        uTex: source, uTexel: [1 / source.width, 1 / source.height], uOutTexel: [1 / first.width, 1 / first.height],
        uExposure: exposure, uThreshold: [BLOOM.threshold, BLOOM.knee, BLOOM.floor],
      });
      glu.drawFullscreen();
      for (let i = 1; i < levels.length; i++) {
        const src = levels[i - 1], dst = levels[i];
        glu.framebuffer([dst]);
        P.down.use().set({ uTex: src, uTexel: [1 / src.width, 1 / src.height], uOutTexel: [1 / dst.width, 1 / dst.height] });
        glu.drawFullscreen();
      }
      glu.blend('alpha');
      for (let i = levels.length - 2; i >= 0; i--) {
        const src = levels[i + 1], dst = levels[i];
        glu.framebuffer([dst]);
        P.up.use().set({ uTex: src, uTexel: [1 / src.width, 1 / src.height], uOutTexel: [1 / dst.width, 1 / dst.height], uScatter: BLOOM.scatter });
        glu.drawFullscreen();
      }
      glu.blend('none');
    }

    /** the star (or a renderer supplied source) projected on screen, or null when it cannot cause a flare */
    flareSource(frame, exposure) {
      let src = frame.flareSource;
      if (src === undefined) {
        const star = frame.spec?.star;
        if (!star || star.visible === false || !WS.render.sunAppearance) return null;
        const a = WS.render.sunAppearance(frame.spec, frame.camera.tanHalfFov, frame.height);
        src = { direction: frame.sunDir, angularRadius: a.drawRadius, radiance: a.radiance, color: a.color, intensity: star.intensity, size: a.radius };
      }
      return this.project(frame, src, exposure);
    }
    /** the companion sun's flare (spec.star2, see render/sky.js), or null: it has one wherever the star would, when a renderer has not supplied a source of its own */
    flareSource2(frame, exposure) {
      const R = WS.render, c = frame.flareSource === undefined && R.companion ? R.companion(frame.spec) : null;
      if (!c) return null;
      const a = R.starAppearance(c, frame.camera.tanHalfFov, frame.height);
      return this.project(frame, { direction: R.companionDirection(frame.spec, frame.settings || {}), angularRadius: a.drawRadius, radiance: a.radiance, color: a.color, intensity: c.intensity, size: a.radius }, exposure);
    }
    /** a source projected into the picture: where, how big, what colour and how strongly it flares; null when it is behind the camera or well outside the frame */
    project(frame, src, exposure) {
      const cam = frame.camera;
      if (!src || !src.direction) return null;
      const d = v3.normalize(src.direction);
      const z = v3.dot(d, cam.forward);
      if (z <= 0.1) return null;
      const x = v3.dot(d, cam.right) / (z * cam.tanHalfFov);     // half-height units
      const y = v3.dot(d, cam.up) / (z * cam.tanHalfFov);
      const m = Math.max(Math.abs(x) / cam.aspect, Math.abs(y));
      const edge = clamp((1.12 - m) / 0.2, 0, 1);
      if (edge <= 0) return null;
      const radius = Math.max(src.angularRadius || 0.0047, (cam.fovY / frame.height) * 1.2);
      const color = src.color || src.radiance;
      const peak = Math.max(color[0], color[1], color[2], 1e-4);
      const size = clamp(Math.pow((src.size || radius) / 0.0047, 0.3), 0.7, 1.7);
      const brightness = clamp(Math.pow(Math.max(src.intensity ?? 1, 0), 0.6), 0, 2.2);
      return {
        uv: [(x / cam.aspect) * 0.5 + 0.5, y * 0.5 + 0.5],
        radiusUv: [(radius / cam.tanHalfFov / cam.aspect) * 0.5, (radius / cam.tanHalfFov) * 0.5],
        pos: [x, y], radius: radius / cam.tanHalfFov,
        radiance: src.radiance,
        color: [color[0] / peak, color[1] / peak, color[2] / peak],
        strength: edge * edge * (3 - 2 * edge) * size * brightness * clamp(Math.sqrt(exposure), 0, 1.6),
      };
    }

    render(texture, frame, opts = {}) {
      const gl = this.ctx.gl;
      const glu = this.ctx.glu;
      const P = this.programs;
      const w = texture.width, h = texture.height;
      const t = this.ensure(w, h);
      const settings = frame.settings || {};
      const exposure = Math.max(0, opts.exposure ?? 1);
      const bloom = Math.max(0, opts.bloom ?? 1);
      const vignette = settings.vignette ?? 1;
      const grain = Math.max(0, settings.grain ?? 0);
      const flare = Math.max(0, settings.flare ?? 1);
      const seed = (Math.floor((frame.time || 0) * 24) >>> 0) % 65521;

      glu.resetState();
      if (bloom > 0) this.renderBloom(texture, t, exposure);
      const star = flare > 0 ? this.flareSource(frame, exposure) : null;
      if (star) {
        glu.framebuffer([t.probe]);
        P.probe.use().set({ uTex: texture, uStarUv: star.uv, uRadiusUv: star.radiusUv, uExpected: star.radiance });
        glu.drawFullscreen();
      }
      const star2 = flare > 0 ? this.flareSource2(frame, exposure) : null;
      if (star2) {
        glu.framebuffer([t.probe2]);
        P.probe.use().set({ uTex: texture, uStarUv: star2.uv, uRadiusUv: star2.radiusUv, uExpected: star2.radiance });
        glu.drawFullscreen();
      }

      // anti-aliasing: still images are supersampled by the engine, moving ones need FXAA
      const samples = Math.max(1, opts.accumulated ?? 1);
      const fxaa = opts.animating ? 1 : clamp(1 - (samples - 1) / 3, 0, 1);
      // the finished picture goes to the screen, or to opts.output (a texture of the source's size) for the caller to rescale
      const output = opts.output || null;
      const outW = output ? output.width : gl.drawingBufferWidth, outH = output ? output.height : gl.drawingBufferHeight;
      const bindOutput = () => (output ? glu.framebuffer([output]) : glu.bindScreen(outW, outH));
      let program = P.composite;
      if (fxaa > 0) {
        if (!t.ldr) t.ldr = glu.texture2D({ width: w, height: h, format: 'rgb10a2' });
        glu.framebuffer([t.ldr]);
        program = P.compositeLdr;
      } else bindOutput();
      const outTexel = fxaa > 0 ? [1 / w, 1 / h] : [1 / outW, 1 / outH];
      program.use().set({
        uColor: texture,
        uOutTexel: outTexel,
        uBloomTexel: [1 / t.bloom[0].width, 1 / t.bloom[0].height],
        uExposure: exposure,
        uBloomStrength: bloom * BLOOM.strength,
        uVignette: vignette,
        uAspect: w / h,
        uTonemap: TONEMAPS[opts.tonemap] ?? 0,
        uFlare: star ? [star.pos[0], star.pos[1], star.radius, star.strength * flare] : [0, 0, 0, 0],
        uFlareColor: star ? star.color : [0, 0, 0],
        uFlare2: star2 ? [star2.pos[0], star2.pos[1], star2.radius, star2.strength * flare] : [0, 0, 0, 0],
        uFlareColor2: star2 ? star2.color : [0, 0, 0],
        uGrain: grain,
        uSeed: seed,
      });
      if (bloom > 0) program.set({ uBloomTex: t.bloom[0] });
      if (star) program.set({ uProbe: t.probe });
      if (star2) program.set({ uProbe2: t.probe2 });
      glu.drawFullscreen();

      if (fxaa > 0) {
        bindOutput();
        P.fxaa.use().set({ uTex: t.ldr, uTexel: [1 / w, 1 / h], uAmount: fxaa, uGrain: grain, uSeed: seed });
        glu.drawFullscreen();
      }
    }

    dispose() { this.release(); }
  }

  WS.render.Post = Post;
})();
