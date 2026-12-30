// Cinematic shots and observation patterns. Pure camera maths: no DOM, no WebGL (test/cinema.test.mjs runs it in Node).
//
//   const ctx = WS.cinema.context({ config, spec, sun })      // what this world allows (framing distances, sun, tilt ...)
//   const film = WS.cinema.compile('grand', ctx, { pace: 1 }) // -> { duration, at(t) -> pose, shots: [{id, name, t0, t1}] }
//   film.at(12.5)  // -> { yaw, pitch, dist, aim, roll, fov, sun, ts, energy }
//
// A POSE is where the camera is and what the scene does at one instant. yaw/pitch (radians) and dist give the camera's
// position around the world's centre exactly like the orbit camera; `aim` is the point it looks at relative to that
// centre (null = the centre); `roll` banks the picture; `sun` ({az, el} degrees) takes over the star; `ts` multiplies
// the user's time speed; `energy` (0..1) is what the music should feel.
//
// A SHOT is a function of u in [0, 1] built for one world: build(ctx, rng, {seconds, dir, prev, ...}) -> pose(u).
// `prev` is the pose the previous shot ended on, so a shot normally starts where the last one stopped. A shot must also
// answer for u a little beyond 1 (it goes on in the same way: drifts keep drifting, eased moves hold their end), because
// a PATTERN chains shots by overlapping them: while the next shot begins, the picture cross-fades from the one before
// (still moving on) to it, with no slope at either end of the fade. Nothing stops, hesitates or turns back at a join.
// No shot moves to and fro: every move goes one way (a camera that sways reads as a wobble, not as life). The same world
// and pattern always give the same film (the seed picks the directions), and a different world gives a different one.
(function () {
  'use strict';
  const WS = window.WS;
  const { v3, DEG } = WS.core.math;
  const TAU = Math.PI * 2;

  // ------------------------------------------------------------------------------------------------------ helpers
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const mix = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
  const smoother = (t) => { t = clamp(t, 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); };
  const outCubic = (t) => 1 - (1 - clamp(t, 0, 1)) ** 3;
  const inCubic = (t) => clamp(t, 0, 1) ** 3;
  /** starts and ends at rest, with a long gentle tail: a camera that arrives */
  const settle = (t) => outCubic(smooth(t));
  /** slow start, ends at rest: a camera that leaves */
  const gather = (t) => inCubic(smooth(t));
  const logMix = (a, b, t) => a * (b / a) ** t;
  const wrap360 = (a) => ((a % 360) + 360) % 360;
  const wrap180 = (a) => wrap360(a + 180) - 180;
  /** the equivalent angle (radians) of `a` that lies closest to `ref` */
  const near = (a, ref) => a + TAU * Math.round((ref - a) / TAU);
  const nearDeg = (a, ref) => a + 360 * Math.round((ref - a) / 360);

  /** direction -> yaw/pitch of the orbit camera (inverse of v3.fromAzEl) */
  const angles = (d) => ({ yaw: Math.atan2(d[0], d[2]), pitch: Math.asin(clamp(d[1], -1, 1)) });

  /**
   * A yaw that never jumps: sample a path once, unwrap it, and read it back by interpolation. The path is sampled for u in
   * [0, span] (past 1, so a shot can go on while the next one fades in).
   */
  function unwrapped(direction, n = 280, span = 1.4) {
    const yaw = new Float64Array(n + 1), pitch = new Float64Array(n + 1);
    let last = 0;
    for (let i = 0; i <= n; i++) {
      const a = angles(direction((i / n) * span));
      yaw[i] = i ? near(a.yaw, last) : a.yaw;
      last = yaw[i];
      pitch[i] = a.pitch;
    }
    const read = (table, u) => { const x = (clamp(u, 0, span) / span) * n, i = Math.min(n - 1, Math.floor(x)); return mix(table[i], table[i + 1], x - i); };
    return { yaw: (u) => read(yaw, u), pitch: (u) => read(pitch, u) };
  }

  // ------------------------------------------------------------------------------------------------------ the world
  const GLOBES = ['terrestrial', 'gas', 'shrouded']; // single bodies around the origin, lit by one star: every shot works

  const OPEN_LIT = 0.55;       // the least the default view may see of the star's side for a film to open from it: cos(angle between camera and star); the opening is then at least about 0.2 after the arrival's own small turn
  const OPEN_TURN = 30 * DEG;  // how far from the star's own direction the opening turns to when it has to
  /**
   * The yaw a film opens at. A pattern starts from the world's default view, which the world's own star lights; but the star is the one
   * the viewer has now, and the Crescent view or a sun set to one side puts that default view on the night side. A film that opens on
   * a dark disc is no film at all, and the patterns that keep the star's angle to the camera (see sunAt) would stay there to the end.
   * So when the default view would see less than OPEN_LIT of the star's side, the opening turns to face the star (the shorter way
   * round), and the film goes on in the viewer's lighting. In the world's own lighting nothing is turned.
   */
  function openingYaw(yaw, pitch, sun) {
    const star = v3.fromAzEl(sun.az * DEG, sun.el * DEG);
    const seen = (y) => v3.dot(v3.fromAzEl(y, pitch), star);
    if (seen(yaw) >= OPEN_LIT) return yaw;
    const az = sun.az * DEG;
    const turned = [az - OPEN_TURN, az + OPEN_TURN].map((y) => near(y, yaw)).sort((a, b) => Math.abs(a - yaw) - Math.abs(b - yaw))[0];
    return seen(turned) > seen(yaw) ? turned : yaw; // a star straight above or below cannot be faced by turning
  }

  /**
   * What a world allows. env: {config: camera defaults (distance, minDistance, maxDistance, surfaceRadius, fov, yaw, pitch, target),
   * spec, sun: {az, el} in degrees (the lighting the viewer has now), system: the bodies of the system the world belongs to (a model
   * from WS.cinema.systemModel, built from the spec when left out; null for none), time: the world's time (animation seconds) when
   * the film starts, rate: the viewer's time speed (how many seconds of the world's time pass in one second of the film at ts 1)}.
   */
  function context(env) {
    const config = env.config || {}, spec = env.spec || {};
    const s = config.surfaceRadius ?? 1;
    const D = config.distance ?? 3.4;
    const m = Math.max(config.minDistance ?? s * 1.08, s * 1.015);
    const M = Math.max(config.maxDistance ?? D * 10, D * 1.6);
    const family = spec.family || 'terrestrial';
    const globe = GLOBES.includes(family) && Math.abs(s - 1) < 0.15;
    const star = spec.star || {};
    const wide = clamp(D * 1.2, m * 1.3, M * 0.6);
    const far = clamp(s + (wide - s) * 5, wide * 1.8, M * 0.9);
    // A gas giant has no ground to go down to: its films stay well off the cloud tops (about 0.9 of a radius over them at the lowest, where a
    // rocky world's lowest flight is a tenth or so), and leave the close passes to its moons.
    const gasGiant = family === 'gas';
    const low = gasGiant ? s + (wide - s) * 0.22 : Math.min(s + Math.max((m - s) * 1.35, (wide - s) * 0.04), s + (wide - s) * 0.35);
    const close = Math.max(low * 1.15, s + (wide - s) * (gasGiant ? 0.4 : 0.33));
    const display = spec.display || {};
    const lit = globe && star.visible !== false;  // the star's position matters, so shots may move it
    const sun0 = { az: env.sun?.az ?? star.azimuth ?? 0, el: env.sun?.el ?? star.elevation ?? 20 };
    const pitch0 = config.pitch ?? 0.15;
    const system = env.system !== undefined ? env.system : WS.cinema.systemModel ? WS.cinema.systemModel(spec, { sun: sun0, config }) : null;
    return {
      family, globe, typeId: spec.typeId || '', seed: spec.seed >>> 0,
      lit,
      s, D, m, M, wide, far, low, close,
      fov: config.fov ?? 35,
      center: config.target ? [...config.target] : [0, 0, 0],
      yaw0: lit ? openingYaw(config.yaw ?? 0, pitch0, sun0) : config.yaw ?? 0, pitch0,
      sun0,
      heart: env.heart ? v3.normalize([...env.heart]) : null, // the direction of the nebula's heart in this sky; null: none to look at
      aspect: env.aspect > 0 ? env.aspect : 16 / 9,           // width over height of the picture the film is drawn in
      spin: Math.abs(display.rotationSpeed ?? 0.008), locked: !!display.tidallyLocked,
      system, time: env.time ?? 0, rate: env.rate ?? 1,
    };
  }

  /**
   * Where the star stands when the camera is at `yaw`. With the lighting rig on (the usual case) it keeps its place relative
   * to the camera, as the key light follows a film's subject: the camera orbits as if on a sun-synchronous orbit, the world
   * turns under a steady picture of day and shade, and the ground below is never in the dark. The film opens in the viewer's
   * own lighting. With the rig off (a flyby or a time-lapse, which are about the real day and night) it stays where it was.
   */
  const sunAt = (ctx, yaw) => (ctx.rig ? { az: ctx.sun0.az + (yaw - ctx.rigYaw) / DEG, el: ctx.sun0.el } : ctx.sun0);

  // ------------------------------------------------------------------------------------------------------ poses
  /**
   * A pose with every field filled in. `target` (relative to the world's centre; null = the centre) is the point the camera orbits
   * (yaw, pitch and dist are measured from it), `aim` the point it looks at (null = the target): a camera that rides a moon has the moon
   * as its target, and a look-at point that is handed from one body to the next.
   */
  const pose = (ctx, p) => ({ yaw: 0, pitch: 0.2, dist: ctx.wide, target: null, aim: null, roll: 0, fov: ctx.fov, sun: null, ts: 1, energy: 0.5, ...p });

  // ------------------------------------------------------------------------------------------------------ shots
  const SHOTS = {};
  const shot = (id, def) => { SHOTS[id] = { id, ...def }; };

  const start = (ctx, prev, key, fallback) => (prev && prev[key] !== undefined ? prev[key] : fallback);
  // Every shot keeps turning about the world at a slow, steady rate in the film's direction, on top of its own moves. A shot
  // that eased to rest at both ends would stand still for seconds wherever two of them meet; with a common drift the speeds
  // already agree at the joints, and the cross-fade between two shots has next to nothing to do.
  const DRIFT = 3 * DEG; // radians per second
  // Over the ground a small turn looks big, and the skim itself hardly turns about the world (it runs due north). A shot that
  // ends low (the dive) therefore lets its drift ease to rest, and the shot that leaves the ground (the ascent) eases it back
  // up, so that the speeds agree where they meet and the fade between them has nothing to overshoot. Both are in units of
  // DRIFT * seconds, with the shot's own progress u; past u = 1 the dive stays at rest and the ascent goes on at full speed.
  const driftOut = (u) => { const x = Math.min(u, 1); return x - x ** 3 + x ** 4 / 2; };
  const driftIn = (u) => (u <= 1 ? u ** 3 - u ** 4 / 2 : 0.5 + (u - 1));

  // Arrival: the world is a small bright disc among the stars, and the camera settles in to a wide, calm framing.
  shot('arrival', {
    name: 'Arrival', seconds: 12,
    build(ctx, rng, { seconds, dir, prev, to = 1 }) { // `to`: where it settles, as a multiple of the wide framing
      const y0 = start(ctx, prev, 'yaw', ctx.yaw0 - dir * 0.2 + rng.range(-0.2, 0.2));
      const p0 = start(ctx, prev, 'pitch', 6 * DEG);
      const a0 = (prev ? prev.dist : ctx.far) - ctx.s, a1 = Math.min(ctx.wide * to, ctx.far * 0.8) - ctx.s;
      return (u) => pose(ctx, {
        yaw: y0 + dir * (DRIFT * u * seconds + 10 * DEG * smoother(u)),
        pitch: mix(p0, Math.max(ctx.pitch0, 0) + 9 * DEG, smooth(u)),
        dist: ctx.s + logMix(a0, a1, settle(u)),
        energy: mix(0.22, 0.5, smooth(u)),
      });
    },
  });

  // Orbit: a slow circle around the world. The camera also leans slowly one way, up or down (never back and forth), and
  // creeps a little closer, or to `distance` when one is given.
  shot('orbit', {
    name: 'Orbit', seconds: 16,
    build(ctx, rng, { seconds, dir, prev, rate = 3, distance, lean = Math.min(12, 3 + 0.2 * seconds), dolly = 0.04 }) {
      const y0 = start(ctx, prev, 'yaw', ctx.yaw0), p0 = start(ctx, prev, 'pitch', ctx.pitch0 + 6 * DEG);
      const d0 = start(ctx, prev, 'dist', ctx.wide);
      const a0 = d0 - ctx.s, a1 = (distance ?? d0 * (1 - dolly)) - ctx.s;
      const up = p0 > 22 * DEG ? -1 : p0 < 6 * DEG ? 1 : rng.chance(0.5) ? 1 : -1;
      const p1 = clamp(p0 + up * lean * DEG, 3 * DEG, 34 * DEG);
      return (u) => pose(ctx, {
        yaw: y0 + dir * rate * DEG * u * seconds,
        pitch: mix(p0, p1, smooth(u)),
        dist: ctx.s + logMix(a0, a1, smooth(u)),
        energy: 0.42,
      });
    },
  });

  // Dive: fall towards the surface until the ground fills the picture; the camera climbs over the world as it goes.
  shot('dive', {
    name: 'Dive', seconds: 14,
    build(ctx, rng, { seconds, dir, prev }) {
      const y0 = start(ctx, prev, 'yaw', ctx.yaw0), p0 = start(ctx, prev, 'pitch', ctx.pitch0);
      const a0 = start(ctx, prev, 'dist', ctx.wide) - ctx.s, a1 = ctx.low - ctx.s;
      const p1 = -rng.range(26, 38) * DEG; // ends over the southern half, so a skim that heads north has the whole way to the equator
      return (u) => pose(ctx, {
        yaw: y0 + dir * (DRIFT * seconds * driftOut(u) + 14 * DEG * smooth(u)),
        pitch: mix(p0, p1, smooth(u)),
        dist: ctx.s + logMix(a0, a1, smooth(u)),
        energy: mix(0.45, 0.9, smooth(u) ** 1.5),
      });
    },
  });

  // Ascent: the way back out, from the ground to the wide framing.
  shot('ascent', {
    name: 'Ascent', seconds: 12,
    build(ctx, rng, { seconds, dir, prev }) {
      const y0 = start(ctx, prev, 'yaw', ctx.yaw0), p0 = start(ctx, prev, 'pitch', 30 * DEG);
      const a0 = start(ctx, prev, 'dist', ctx.low) - ctx.s, a1 = ctx.wide - ctx.s;
      return (u) => pose(ctx, {
        yaw: y0 + dir * (DRIFT * seconds * driftIn(u) + 16 * DEG * smooth(u)),
        pitch: mix(p0, ctx.pitch0 + 10 * DEG, smooth(u)),
        dist: ctx.s + logMix(a0, a1, smooth(u)),
        roll: prev?.roll ? prev.roll * (1 - smooth(u * 2)) : 0,
        energy: mix(0.85, 0.4, smooth(u)),
      });
    },
  });

  // Skim: just above the surface, travelling along a great circle with the camera looking ahead and down. At first
  // only ground is in the picture; as the camera tilts up the curved horizon, the atmosphere and the stars appear.
  shot('skim', {
    name: 'Horizon skim', needs: 'globe', seconds: 16, aim: true,
    fallback: { shot: 'orbit', opts: { distance: 'close', rate: 5 } },
    build(ctx, rng, { seconds, dir, prev, rate = 2.4 }) {
      const alt0 = ctx.low - ctx.s;
      // Start above where the previous shot ended (a dive ends over the southern half) and head roughly north. The orbit
      // camera's "up" is north, so on a northward path the picture needs next to no roll to keep the horizon level;
      // on an eastward one the image would have to turn a quarter circle while the ground is the only thing in view.
      const lat = clamp(prev ? prev.pitch : -rng.range(14, 30) * DEG, -40 * DEG, -10 * DEG);
      const lon = prev ? prev.yaw : ctx.yaw0 + rng.range(-0.5, 0.5);
      const a = v3.fromAzEl(lon, lat);
      const east = v3.normalize(v3.cross([0, 1, 0], a)), north = v3.cross(a, east);
      const heading = Math.PI / 2 - dir * rng.range(0, 4) * DEG; // measured from east towards north: (almost) due north, along a meridian
      const tangent = v3.add(v3.scale(east, Math.cos(heading)), v3.scale(north, Math.sin(heading)));
      const along = (theta) => v3.add(v3.scale(a, Math.cos(theta)), v3.scale(tangent, Math.sin(theta)));
      const arc = rate * DEG * seconds;
      const where = unwrapped((u) => along(u * arc));
      const half = ctx.fov * 0.5 * DEG;
      return (u) => {
        const theta = u * arc;
        const p = along(theta);
        const f0 = v3.add(v3.scale(tangent, Math.cos(theta)), v3.scale(a, -Math.sin(theta))); // forward along the surface
        const alt = alt0 * (1 + 0.5 * smooth((u - 0.88) / 0.12)); // a steady height, then a lift at the very end
        const dip = Math.acos(ctx.s / (ctx.s + alt));            // the horizon lies this far below the level
        const q = mix(2.3, 0.34, smoother(u * 1.15));             // where the horizon sits: far above the frame -> upper third
        const tau = Math.min(dip + half * q, 78 * DEG);           // look this far below the level (never nearly straight down: the picture would have no heading to keep level; a gas giant's higher flight has a wide dip)
        const f = v3.normalize(v3.add(v3.scale(f0, Math.cos(tau)), v3.scale(p, -Math.sin(tau))));
        const pos = v3.scale(p, ctx.s + alt);
        // keep the horizon level: roll is the angle between "up of the orbit camera" and the local vertical about f
        const rightY = v3.normalize(v3.cross(f, [0, 1, 0]));
        const upY = v3.cross(rightY, f);
        const upD = v3.normalize(v3.sub(p, v3.scale(f, v3.dot(p, f))));
        const roll = Math.atan2(-v3.dot(upD, rightY), v3.dot(upD, upY));
        return pose(ctx, {
          yaw: where.yaw(u), pitch: where.pitch(u), dist: ctx.s + alt,
          aim: v3.add(pos, f), roll,
          energy: mix(0.75, 0.95, smooth(u)),
        });
      };
    },
  });

  // Flyby: a hyperbolic pass. The camera falls towards the world on an open orbit, slow far out and fastest at the
  // closest approach, banks round the limb and leaves on the other side. Kepler's equation sets the pace.
  shot('flyby', {
    name: 'Flyby', seconds: 24,
    build(ctx, rng, { dir, prev, eccentricity = 1.5 }) {
      const rf = start(ctx, prev, 'dist', ctx.wide * 1.5);
      const rp = ctx.s + Math.max((ctx.m - ctx.s) * 1.7, (ctx.wide - ctx.s) * 0.33);
      const e = eccentricity, A = rp / (e - 1);
      const Hmax = Math.acosh(Math.max(1.0001, (rf / A + 1) / e));
      const Mmax = e * Math.sinh(Hmax) - Hmax;
      const k = Math.sqrt((e + 1) / (e - 1));
      const orbit = (u) => { // radius and true anomaly at time fraction u
        const M = (2 * u - 1) * Mmax;
        let H = Math.asinh(M / e);
        for (let i = 0; i < 24; i++) { const d = (e * Math.sinh(H) - H - M) / (e * Math.cosh(H) - 1); H -= d; if (Math.abs(d) < 1e-12) break; }
        return { r: A * (e * Math.cosh(H) - 1), theta: 2 * Math.atan(k * Math.tanh(H / 2)), H };
      };
      const thetaMax = orbit(1).theta;
      const a = v3.fromAzEl(start(ctx, prev, 'yaw', ctx.yaw0 + dir * 0.4), start(ctx, prev, 'pitch', 14 * DEG));
      const east = v3.normalize(v3.cross([0, 1, 0], a)), north = v3.cross(a, east);
      const tilt = rng.range(-0.32, 0.32); // the plane of the pass, slightly off the horizontal
      const b = v3.add(v3.scale(east, dir * Math.cos(tilt)), v3.scale(north, Math.sin(tilt)));
      const along = (u) => { const phi = orbit(u).theta + thetaMax; return v3.add(v3.scale(a, Math.cos(phi)), v3.scale(b, Math.sin(phi))); };
      const where = unwrapped(along, 400);
      return (u) => {
        const o = orbit(u);
        const bank = 1 / Math.cosh(o.H) ** 2;            // 1 at the closest approach, 0 far away
        return pose(ctx, {
          yaw: where.yaw(u), pitch: where.pitch(u), dist: o.r,
          roll: dir * 0.11 * bank,
          energy: 0.3 + 0.7 * Math.exp(-((o.theta / (34 * DEG)) ** 2)),
        });
      };
    },
  });

  // Phases: the camera holds a wide framing while the star circles the world once, full -> gibbous -> crescent -> new ->
  // crescent -> full. It spends less time in full light and moves faster through the dark. Starts and ends in the
  // world's own lighting.
  shot('phases', {
    name: 'Phases', needs: 'lit', seconds: 22,
    fallback: { shot: 'orbit', opts: { rate: 4.2 } },
    build(ctx, rng, { seconds, dir, prev }) {
      const y0 = start(ctx, prev, 'yaw', ctx.yaw0), p0 = start(ctx, prev, 'pitch', ctx.pitch0 + 6 * DEG);
      const d0 = start(ctx, prev, 'dist', ctx.wide);
      const dirSun = rng.chance(0.5) ? 1 : -1;
      // the star's angle from the camera advances fastest through the new phase: build the time warp as a table
      const N = 720, cum = new Float64Array(N + 1);
      const speed = (x) => 1 + 1.4 * Math.exp(-(((x - 0.5) / 0.14) ** 2)); // x = share of the cycle; 0.5 is the new phase
      for (let i = 1; i <= N; i++) cum[i] = cum[i - 1] + 1 / speed((i - 0.5) / N);
      const warp = (u) => { const x = clamp(u, 0, 1) * cum[N]; let lo = 0, hi = N; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= x) lo = mid; else hi = mid; } return (lo + (x - cum[lo]) / (cum[hi] - cum[lo] || 1)) / N; };
      // the star rises over the cycle and settles back: one arch, highest while it is behind the world
      const arch = (rng.chance(0.5) ? 1 : -1) * Math.min(14, 80 - Math.abs(ctx.sun0.el));
      return (u) => {
        const cycle = warp(u), yaw = y0 + dir * 1.6 * DEG * u * seconds, base = sunAt(ctx, yaw);
        return pose(ctx, {
          yaw, pitch: p0, dist: d0 * (1 - 0.04 * smooth(u)),
          sun: { az: base.az + dirSun * 360 * cycle, el: clamp(base.el + arch * Math.sin(Math.PI * cycle), -80, 80) },
          energy: 0.38 + 0.42 * Math.exp(-(((cycle - 0.5) / 0.22) ** 2)),
        });
      };
    },
  });

  // Terminator: lower and closer, the star turned to a quarter phase and low, so the line between day and night and its
  // long shadows cross the picture; the camera follows the line. Starts and ends in the world's own lighting.
  shot('terminator', {
    name: 'Terminator', needs: 'lit', seconds: 26,
    fallback: { shot: 'orbit', opts: { distance: 'close', rate: 4.5 } },
    build(ctx, rng, { seconds, dir, prev }) {
      const y0 = start(ctx, prev, 'yaw', ctx.yaw0), p0 = start(ctx, prev, 'pitch', ctx.pitch0 + 6 * DEG);
      const a0 = start(ctx, prev, 'dist', ctx.wide) - ctx.s, a1 = ctx.close - ctx.s;
      const side = rng.chance(0.5) ? 1 : -1;
      const p1 = (14 + rng.range(0, 10)) * DEG;
      const elev = rng.range(2, 6);
      // the star's azimuth that gives a quarter phase seen from the camera, unwrapped once so it never jumps by a turn
      const yawAt = (u) => y0 + dir * (DRIFT * u * seconds + 14 * DEG * smooth(u));
      const baseAz = (u) => sunAt(ctx, yawAt(u)).az, baseEl = ctx.sun0.el;
      const quarterRaw = (u) => yawAt(u) / DEG + side * mix(100, 88, smooth(u));
      const q0 = nearDeg(quarterRaw(0), baseAz(0)) - quarterRaw(0);  // the quarter phase nearest to the star's own place at the start
      const away = (u) => quarterRaw(u) + q0 - baseAz(u);            // how far the star has to turn from there, unwrapped
      // the camera drifts, so by the time the star turns back it may be more than half a turn from home: count whole turns
      // out of it (the star's direction is the same), and it goes back the short way
      const back = 360 * Math.round(away(0.78) / 360);
      return (u) => {
        const yaw = yawAt(u);
        const k = smooth(u / 0.28) * (1 - smooth((u - 0.78) / 0.22)); // how far the star has been turned
        return pose(ctx, {
          yaw, pitch: mix(p0, p1, smooth(u / 0.7)),
          dist: ctx.s + logMix(a0, a1, smooth(u / 0.85)),
          sun: { az: baseAz(u) + k * (away(u) - (u >= 0.78 ? back : 0)), el: mix(baseEl, elev, k) },
          energy: 0.45 + 0.35 * k,
        });
      };
    },
  });

  // Pole: the camera climbs over a pole while turning, until the cap or the polar vortex fills the picture.
  shot('pole', {
    name: 'Polar pass', seconds: 26,
    build(ctx, rng, { seconds, dir, prev }) {
      const y0 = start(ctx, prev, 'yaw', ctx.yaw0), p0 = start(ctx, prev, 'pitch', ctx.pitch0 + 6 * DEG);
      const a0 = start(ctx, prev, 'dist', ctx.wide) - ctx.s, a1 = (ctx.wide - ctx.s) * 0.55;
      const north = rng.chance(0.65) ? 1 : -1;
      return (u) => pose(ctx, {
        yaw: y0 + dir * (DRIFT * u * seconds + 40 * DEG * smooth(u)),
        pitch: mix(p0, north * 76 * DEG, smooth(clamp(u * 1.1, 0, 1))),
        dist: ctx.s + logMix(a0, a1, smooth(u)),
        energy: mix(0.4, 0.65, smooth(u)),
      });
    },
  });

  // Time-lapse: days pass in seconds. The camera drifts while time speeds up, then slows again.
  shot('timelapse', {
    name: 'Time-lapse', seconds: 26,
    build(ctx, rng, { seconds, dir, prev, peak }) {
      const y0 = start(ctx, prev, 'yaw', ctx.yaw0), p0 = start(ctx, prev, 'pitch', ctx.pitch0 + 6 * DEG);
      const d0 = start(ctx, prev, 'dist', ctx.wide);
      // the world should turn about once every 22 seconds at the top speed, and never faster than a flicker-free 40x
      const top = peak ?? (ctx.locked ? 24 : clamp(0.285 / Math.max(ctx.spin, 0.002), 6, 40));
      const p1 = clamp(p0 + (p0 > 18 * DEG ? -1 : 1) * 5 * DEG, 3 * DEG, 30 * DEG);
      return (u) => {
        const bump = smooth(u / 0.22) * (1 - smooth((u - 0.78) / 0.22));
        return pose(ctx, {
          yaw: y0 + dir * DRIFT * u * seconds, pitch: mix(p0, p1, smooth(u)), dist: d0,
          ts: 1 + (top - 1) * bump, energy: 0.4 + 0.3 * bump,
        });
      };
    },
  });

  // Gaze: the sky is the subject. The camera stays off, so the world is small, and looks past it: its view is turned from the
  // world towards the heart of the nebula by `look` (0..1), but never so far that any of the world leaves the picture, wide or
  // tall. It circles one way, so the planet drifts across the light.
  // `pitch` (degrees), `reach` (times the wide framing's height) and `zoom` (times the lens) are where the shot ends.
  const EDGE = 0.8;          // the world stays inside this share of the picture, from its middle to its edge
  shot('gaze', {
    name: 'Nebula', aim: true, label: (ctx, o) => (o && o.title) || 'Nebula',
    build(ctx, rng, { seconds, dir, prev, rate = 1.4, pitch = 8, reach = 1.9, look = 0.6, zoom = 1.4 }) {
      const heart = ctx.heart || v3.fromAzEl(ctx.yaw0 + Math.PI - 0.42, 0.05); // (no nebula recorded: where a sky's heart usually hangs)
      // the film opens with the heart a little to one side of the world, on the side the circling brings it back from
      const y0 = start(ctx, prev, 'yaw', Math.atan2(heart[0], heart[2]) - Math.PI - dir * 34 * DEG);
      const lift = ctx.globe ? 0 : ctx.pitch0 - 0.16; // a ring or a swarm is seen from the height its own default view takes
      const p0 = start(ctx, prev, 'pitch', 16 * DEG + lift), p1 = pitch * DEG + lift;
      const high = (k) => Math.min((ctx.wide - ctx.s) * k, (ctx.M - ctx.s) * 0.9);
      const a0 = prev ? prev.dist - ctx.s : high(2.8), a1 = high(reach);
      const k0 = start(ctx, prev, 'gaze', 0.45);
      const f0 = prev ? prev.fov : ctx.fov * 1.25, f1 = Math.min(ctx.fov * zoom, 80);
      return (u) => {
        const e = smooth(u), yaw = y0 + dir * rate * DEG * u * seconds, p = mix(p0, p1, e), gaze = mix(k0, look, e);
        const dist = ctx.s + logMix(a0, a1, e), fov = mix(f0, f1, e), out = v3.fromAzEl(yaw, p); // out: from the world to the camera
        const world = v3.scale(out, -1), right = v3.normalize(v3.cross(world, [0, 1, 0])), over = v3.cross(right, world);
        // how far the view may turn that way: an ellipse, as wide and as tall as the picture leaves room for the world
        const tall = (fov / 2) * DEG, wide = Math.atan(Math.tan(tall) * ctx.aspect), size = Math.asin(Math.min(1, ctx.s / dist));
        const way = Math.atan2(v3.dot(heart, over), v3.dot(heart, right));
        const room = 1 / Math.hypot(Math.cos(way) / Math.max(EDGE * wide - size, 0.02), Math.sin(way) / Math.max(EDGE * tall - size, 0.02));
        const apart = Math.acos(clamp(v3.dot(world, heart), -1, 1));
        const turn = room * Math.tanh((gaze * apart) / room), t = apart > 1e-4 ? turn / apart : 0; // eased, never reaching the limit
        const view = apart > 1e-4 ? v3.add(v3.scale(world, Math.sin((1 - t) * apart)), v3.scale(heart, Math.sin(t * apart))) : world;
        return pose(ctx, { yaw, pitch: p, dist, aim: v3.add(v3.scale(out, dist), v3.scale(v3.normalize(view), dist)), fov, gaze, energy: 0.36 });
      };
    },
  });

  // Departure: the camera backs away until the world is a small bright disc again.
  shot('departure', {
    name: 'Departure', seconds: 12,
    build(ctx, rng, { seconds, dir, prev }) {
      const y0 = start(ctx, prev, 'yaw', ctx.yaw0), p0 = start(ctx, prev, 'pitch', ctx.pitch0 + 6 * DEG);
      const a0 = start(ctx, prev, 'dist', ctx.wide) - ctx.s, a1 = Math.max(ctx.far - ctx.s, a0 * 1.8);
      return (u) => pose(ctx, {
        yaw: y0 + dir * (DRIFT * u * seconds + 4 * DEG * smooth(u)),
        pitch: mix(p0, 8 * DEG, smooth(u)),
        dist: ctx.s + logMix(a0, a1, gather(u)),
        energy: mix(0.4, 0.12, smooth(u)),
      });
    },
  });

  // ------------------------------------------------------------------------------------------------------ patterns
  const step = (shotId, seconds, opts) => ({ shot: shotId, seconds, opts });
  const PATTERNS = [
    {
      id: 'grand', name: 'Grand tour', mood: 'Everything in one film',
      blurb: 'Arrival from deep space, a slow orbit, a dive to low altitude, a skim along the horizon, a full cycle of light and a quiet departure.',
      steps: [step('arrival', 12), step('orbit', 14), step('dive', 14), step('skim', 16), step('ascent', 12), step('phases', 22), step('departure', 12)],
    },
    {
      id: 'orbit', name: 'Slow orbit', mood: 'Calm, made to loop',
      blurb: 'A long unhurried circle around the world, leaning slowly and creeping closer. It begins and ends far away, so it loops cleanly.',
      steps: [step('arrival', 10), step('orbit', 46, { rate: 3.2 }), step('departure', 10)],
    },
    {
      id: 'nebula', name: 'Nebula', mood: 'The cloud around the world', rigFromView: true, offer: (ctx) => !!ctx.heart,
      blurb: 'The world stays small while the nebula fills the picture: the planet drifts past its heart, the view lifts into the cloud above and lets go.',
      steps: [
        step('gaze', 16, { title: 'Approach', pitch: 12, reach: 1.9 }),
        step('gaze', 26, { title: 'Past the heart', pitch: 4, reach: 1.6, look: 0.62, zoom: 1.45 }),
        step('gaze', 18, { title: 'Into the cloud', rate: 1, pitch: 26, reach: 1.9, look: 0.76, zoom: 1.5 }),
        step('gaze', 14, { title: 'Drift away', rate: 0.8, pitch: 10, reach: 2.7, look: 0.34, zoom: 1.3 }),
      ],
    },
    {
      id: 'descent', name: 'Descent', mood: 'From space to the ground',
      blurb: 'Fall from orbit until the ground fills the picture, then skim low and watch the horizon rise.',
      steps: [step('arrival', 9), step('dive', 16), step('skim', 18), step('ascent', 10)],
    },
    {
      id: 'flyby', name: 'Flyby', mood: 'Fast and close', rig: false, // the real day and night are the point: the pass ends over the dark side
      blurb: 'A hyperbolic pass: slow and far at first, fastest at the closest approach, banking round the limb and away.',
      steps: [step('arrival', 8, { to: 1.5 }), step('flyby', 24), step('departure', 8)],
    },
    {
      id: 'terminator', name: 'Terminator', mood: 'Light and shadow',
      blurb: 'Ride the line between day and night at low altitude, with long shadows, twilight and the lights of the night side.',
      steps: [step('arrival', 8), step('terminator', 28), step('departure', 9)],
    },
    {
      id: 'phases', name: 'Phases', mood: 'The star circles the world',
      blurb: 'The camera holds still while the star goes round: full, gibbous, crescent, new and back to full.',
      steps: [step('arrival', 8), step('phases', 32), step('departure', 8)],
    },
    {
      id: 'polar', name: 'Polar survey', mood: 'Looking down on the caps',
      blurb: 'Climb over a pole and turn above it, with the cap, the vortex or the aurora filling the picture.',
      steps: [step('arrival', 8), step('pole', 28), step('departure', 10)],
    },
    {
      id: 'timelapse', name: 'Time-lapse', mood: 'Days in seconds', rig: false, // the terminator sweeping the world is the point
      blurb: 'Time speeds up: the world turns, the clouds stream and the night side sweeps by, then time settles again.',
      steps: [step('arrival', 8), step('timelapse', 28), step('departure', 8)],
    },
  ];

  // ------------------------------------------------------------------------------------------------------ sequencing
  /** pose -> number vector (distance as the log of the height above the surface); a missing star is the world's own */
  function toVector(ctx, p) {
    if (ctx.worldSpace) return toWorldVector(ctx, p);
    const aim = p.aim || [0, 0, 0], sun = p.sun || sunAt(ctx, p.yaw);
    return [p.yaw, p.pitch, Math.log(Math.max(1e-3, p.dist - ctx.s)), aim[0], aim[1], aim[2], p.roll, p.fov, sun.az, sun.el, Math.log(Math.max(1e-3, p.ts)), p.energy];
  }
  function fromVector(ctx, v, withAim, withSun) {
    return {
      yaw: v[0], pitch: v[1], dist: clamp(ctx.s + Math.exp(v[2]), ctx.m, ctx.M), target: null, aim: withAim ? [v[3], v[4], v[5]] : null, roll: v[6], fov: v[7],
      sun: withSun ? { az: v[8], el: v[9] } : null, ts: Math.exp(v[10]), energy: clamp(v[11], 0, 1),
    };
  }
  /** `b` with its angles replaced by the equivalents closest to `a`, so a cross-fade never takes the long way round */
  function align(ctx, a, b) {
    const out = b.slice();
    if (!ctx.worldSpace) out[0] = near(b[0], a[0]); // (a world vector starts with the eye, not a yaw)
    out[6] = near(b[6], a[6]); out[8] = nearDeg(b[8], a[8]);
    return out;
  }
  // A film that moves between bodies (ctx.worldSpace, set by a pattern's `prepare`) blends in world space: two shots may orbit different
  // targets, so there is no common yaw to blend. The vector is the eye, the look-at point, roll, fov, the star, ts, energy and the target.
  const eyeOf = (p) => { const T = p.target || [0, 0, 0], d = v3.fromAzEl(p.yaw, p.pitch); return [T[0] + d[0] * p.dist, T[1] + d[1] * p.dist, T[2] + d[2] * p.dist]; };
  function toWorldVector(ctx, p) {
    const T = p.target || [0, 0, 0], E = eyeOf(p), L = p.aim || T, sun = p.sun || ctx.sun0;
    return [E[0], E[1], E[2], L[0], L[1], L[2], p.roll, p.fov, sun.az, sun.el, Math.log(Math.max(1e-3, p.ts)), p.energy, T[0], T[1], T[2]];
  }
  /** pose params (about target T) of a camera at E; the yaw is the closest to `ref` when there is one */
  function aboutTarget(T, E, ref) {
    const O = v3.sub(E, T), dist = Math.max(v3.len(O), 1e-6), a = angles(v3.scale(O, 1 / dist));
    return { yaw: ref === undefined ? a.yaw : near(a.yaw, ref), pitch: a.pitch, dist };
  }
  function fromWorldVector(ctx, v, x) {
    let E = [v[0], v[1], v[2]];
    if (ctx.keepClear) E = ctx.keepClear(E, x);
    const T = [v[12], v[13], v[14]];
    return { ...aboutTarget(T, E), target: T, aim: [v[3], v[4], v[5]], roll: v[6], fov: v[7], sun: null, ts: Math.exp(v[10]), energy: clamp(v[11], 0, 1) };
  }
  /** a pose with its eye and its look-at point moved (what the start of a shot gets to agree with the speed of the one before) */
  function moved(p, dE, dL) {
    const T = p.target || [0, 0, 0];
    return { ...p, ...aboutTarget(T, v3.add(eyeOf(p), dE), p.yaw), aim: v3.add(p.aim || T, dL) };
  }

  /**
   * Chain a pattern's shots into one film. Each shot starts where the one before ended, and the two overlap for `gap`
   * seconds: the earlier shot goes on moving (past its end) while the picture cross-fades to the new one. The fade has no
   * slope at either end, so the camera's speed is the earlier shot's at the start and the new shot's at the end, and in
   * between it only blends two motions that already agree: no stop, no hesitation, no step back.
   * opts: {pace (0.4..2.5): scales the shot lengths; gap: seconds of overlap (1.6; a step's own `fade` option sets it for the cross-fade into that shot: two shots that agree in
   * position and velocity, as a hop that leaves a pass on the camera's own way does, need hardly any); from: a pose to start from (held, then
   * faded to the first shot over `lead` seconds, default `gap`; lead 0 cuts straight in); variation: another take, with other
   * directions; outline: only the shots' names and the length (what the interface lists; nothing is built); time, rate: the world's
   * time at the first frame and the viewer's time speed (for the patterns of src/cinema/system-shots.js, which read where the bodies
   * are); resume: a take that goes on from the world's time as it is, with no search for an event; plan: {moon id: 'brief' | 'pass' | 'flyby' | 'off'},
   * the moons a system expedition shows and how long each is shown for (see WS.cinema.system.FLIGHTS)}.
   * A pattern may carry `stepsFor(ctx)` (other steps for a world with other bodies, or null) and `prepare(ctx, info)`, which stages a film that moves between bodies: it sets ctx.worldSpace, ts (constant: the
   * world's time at film time x is ctx.worldTime(x) = time0 + rate * ts * x), time0, cast, keepClear, and may return {dir}.
   */
  function compile(patternId, world, opts = {}) {
    const pattern = PATTERNS.find((p) => p.id === patternId) || PATTERNS[0];
    // the world plus what this film decides about the light (shots read it through the prototype)
    const ctx = Object.create(world);
    ctx.rig = world.lit && pattern.rig !== false;
    ctx.rigYaw = world.yaw0;
    ctx.worldSpace = false;
    ctx.time0 = opts.time ?? world.time ?? 0;
    ctx.rate = opts.rate ?? world.rate ?? 1;
    ctx.ts = 1;
    ctx.plan = opts.plan || null;   // the viewer's plan for a film of several bodies (src/cinema/system-shots.js): which are shown and how
    const pace = clamp(opts.pace ?? 1, 0.4, 2.5), gap = opts.gap ?? 1.6;
    const rng = WS.core.rng.create(`${ctx.seed}|${ctx.typeId}|${pattern.id}|${opts.variation || 0}`);
    let dir = rng.chance(0.5) ? 1 : -1;
    ctx.worldTime = (x) => ctx.time0 + ctx.rate * ctx.ts * x;
    // (a pattern may take other steps for a world that has other bodies: `stepsFor(ctx)` returns them, or nothing for the pattern's own)
    const steps = (pattern.stepsFor && pattern.stepsFor(ctx)) || pattern.steps;
    if (pattern.prepare) {
      const starts = []; // where each step begins on the film's clock: a pattern stages the world's time against them
      let x = 0;
      for (const s of steps) { starts.push(x); x += Math.max(2, s.seconds * pace); }
      const staged = pattern.prepare(ctx, { rng: rng.fork('prepare'), pace, gap, starts, duration: x, dir, outline: !!opts.outline, resume: !!opts.resume, variation: opts.variation || 0 });
      if (staged && staged.dir) dir = staged.dir;
    }
    const label = (def, sopts) => (def.label ? def.label(ctx, sopts) : def.name);
    const parts = [], shots = [];
    let t = 0, prev = null;
    steps.forEach((s, index) => {
      let def = SHOTS[s.shot], sopts = { ...s.opts };
      if ((def.needs === 'globe' && !ctx.globe) || (def.needs === 'lit' && !ctx.lit) || (def.needs === 'system' && !ctx.worldSpace)) { sopts = { ...def.fallback.opts }; def = SHOTS[def.fallback.shot]; }
      if (sopts.distance === 'close') sopts.distance = ctx.close;
      const seconds = Math.max(2, s.seconds * pace);
      if (opts.outline) { shots.push({ id: def.id, name: label(def, sopts), t0: t, t1: t + seconds }); t += seconds; return; }
      const prior = parts[parts.length - 1];
      const build = (from) => def.build(ctx, rng.fork(`${index}:${def.id}`), { seconds, dir, prev: from, t0: t, before: prior && prior.fn, beforeSeconds: prior && prior.seconds, index, ...sopts });
      let fn = build(prev);
      if (index === 0 && !pattern.rigFromView) ctx.rigYaw = fn(0).yaw; // the film opens in the viewer's own lighting (rigFromView: the star stands to the camera as in the default view, wherever the film opens)
      const before = prior;
      if (before && prev) {
        // The new shot starts where the last one ended, but not at its speed. Fading from one to the other over G seconds, the
        // camera travels about the average of the two speeds times G, while the new shot itself covers its own speed times G:
        // unless the new shot starts that much ahead of (or behind) the end of the last one, the camera would have to step
        // back at the join. So build it from a start moved by half the difference of the speeds times G.
        const G = Math.min(sopts.fade ?? gap, seconds * 0.4, before.seconds * 0.4), eps = 0.05;
        const a0 = before.vec(1), a1 = before.vec(1 + eps / before.seconds);
        const b0 = toVector(ctx, fn(0)), b1 = toVector(ctx, fn(eps / seconds));
        if (ctx.worldSpace) { // the same, for the eye and the look-at point in world space
          const move = (k) => (((a1[k] - a0[k]) - (b1[k] - b0[k])) / eps) * (G / 2);
          prev = moved(prev, [move(0), move(1), move(2)], [move(3), move(4), move(5)]);
        } else {
          const move = (k) => (((a1[k] - a0[k]) - (b1[k] - b0[k])) / eps) * (G / 2);
          const [dy, dp, dh, dr] = [move(0), move(1), move(2), move(6)];
          prev = { ...prev, yaw: prev.yaw + dy, pitch: clamp(prev.pitch + dp, -1.2, 1.2), dist: ctx.s + (prev.dist - ctx.s) * Math.exp(dh), roll: (prev.roll || 0) + dr };
        }
        fn = build(prev);
      }
      parts.push({ index, t0: t, seconds, fn, vec: (u) => toVector(ctx, fn(u)), fadeIn: sopts.fade });
      shots.push({ id: def.id, name: label(def, sopts), t0: t, t1: t + seconds });
      prev = fn(1);
      t += seconds;
    });
    if (opts.outline) return { id: pattern.id, name: pattern.name, duration: t, shots, pace, outline: true, worldSpace: ctx.worldSpace, cast: ctx.cast };
    const duration = t;
    const held = opts.from ? toVector(ctx, opts.from) : null; // the camera as it was, held still
    const lead = opts.from ? Math.max(0, opts.lead ?? gap) : 0;
    // how long each shot takes to fade in: never more than 40 % of either shot
    for (const part of parts) {
      const before = parts[part.index - 1];
      part.fade = Math.min(before ? (part.fadeIn ?? gap) : lead, part.seconds * 0.4, before ? before.seconds * 0.4 : Infinity);
    }

    // only a film that moves the star or looks off-centre takes those over from the viewer
    const withSun = ctx.lit && (ctx.rig || shots.some((x) => x.id === 'phases' || x.id === 'terminator'));
    const withAim = shots.some((x) => SHOTS[x.id]?.aim);
    const find = (x) => {
      let lo = 0, hi = parts.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (parts[mid].t0 <= x) lo = mid; else hi = mid - 1; }
      return parts[lo];
    };
    const worldSpace = ctx.worldSpace;
    return {
      id: pattern.id, name: pattern.name, duration, shots, pace, dir, withSun, withAim, end: prev,
      // the world's clock: a film that moves between bodies keeps ts constant, so the world's time at film time x is time0 + rate * ts * x
      worldSpace, time0: worldSpace ? ctx.time0 : null, rate: ctx.rate, ts: worldSpace ? ctx.ts : null, cast: ctx.cast || null,
      worldTime: (x) => ctx.worldTime(x),
      /** the pose at time x seconds (clamped to the film) */
      at(x) {
        x = clamp(x, 0, duration);
        const part = find(x), tau = x - part.t0, u = tau / part.seconds;
        let v = part.vec(u);
        if (part.fade > 0 && tau < part.fade) {
          const before = parts[part.index - 1];
          const a = before ? before.vec((x - before.t0) / before.seconds) : held; // the earlier shot, carried on past its end
          if (a) { const b = align(ctx, a, v), w = smooth(tau / part.fade); v = a.map((p, k) => p + w * (b[k] - p)); }
        }
        if (worldSpace) { const p = fromWorldVector(ctx, v, x); p.yaw = near(p.yaw, part.fn(u).yaw); return p; } // (the yaw on the branch the shot itself is on)
        return fromVector(ctx, v, withAim, withSun);
      },
      /** the shot that is on at time x */
      shotAt(x) {
        x = clamp(x, 0, duration);
        return shots.find((sh) => x < sh.t1) || shots[shots.length - 1];
      },
      /** the body the in-picture HUD is about at time x: {id, t0} for a moon the camera is at, {id: null, t0} for the world again after one (src/cinema/system-shots.js), or null */
      subjectAt(x) { return WS.cinema.hudSubjectAt ? WS.cinema.hudSubjectAt(ctx, this, clamp(x, 0, duration)) : null; },
      /** the bodies the shot at time x is about (ids; a shot that has none gives an empty list): what should be in the picture */
      focusAt(x) {
        x = clamp(x, 0, duration);
        const part = find(x), u = (x - part.t0) / part.seconds;
        return part.fn.focus ? part.fn.focus(u) : [];
      },
    };
  }

  /** the pose of the camera as it is now (to start a film from the current view) */
  function poseFromCamera(ctx, camera, settings) {
    const s = camera.state;
    const rel = v3.sub(v3.add(s.target, v3.scale(v3.fromAzEl(s.yaw, s.pitch), s.distance)), ctx.center);
    const a = angles(v3.normalize(rel));
    const look = camera.look || s.target;
    const off = v3.sub(look, ctx.center);
    const sun = settings && (settings.sunAzimuth !== null || settings.sunElevation !== null)
      ? { az: settings.sunAzimuth ?? ctx.sun0.az, el: settings.sunElevation ?? ctx.sun0.el } : null;
    return pose(ctx, { yaw: a.yaw, pitch: a.pitch, dist: v3.len(rel), aim: v3.len(off) > 1e-6 ? off : null, roll: camera.roll || 0, fov: camera.fov, sun, energy: 0.4 });
  }

  /**
   * What to give camera.place for a pose: the distance kept inside what the world allows when the camera orbits the world's centre; a
   * camera that orbits a target of its own (a moon) is free to come as close to it as the shot's own clearance has put it.
   */
  function toCamera(ctx, p) {
    return {
      yaw: p.yaw, pitch: clamp(p.pitch, -88 * DEG, 88 * DEG), distance: p.target ? Math.max(p.dist, 1e-4) : clamp(p.dist, ctx.m, ctx.M),
      target: p.target ? v3.add(ctx.center, p.target) : ctx.center, fov: p.fov, roll: p.roll,
      look: p.aim ? v3.add(ctx.center, p.aim) : null,
    };
  }

  /**
   * Keeps the picture from spinning when the view passes close to straight up or straight down. The camera builds its horizon from the world's
   * vertical, which is undefined at the poles of the view: a camera that looks within a few degrees of vertical swings its horizon through
   * half a turn in a fraction of a second (a tour that looks down at the giant's pole did exactly that). A keeper carries the picture's "up"
   * along with the view (the least twist there is) and lets it come back to the level horizon at a limited speed, so a pass over a pole
   * becomes a slow, one-way roll. It follows the level horizon exactly wherever that horizon moves less than SPIN_MAX; a tour that never
   * looks steeply down is unchanged, and the roll a shot gives its own camera (a bank) is added to the keeper's, not held to its limit. It is
   * given the view the camera has (what Director.apply puts on it), carries state, so it is stepped in time order, one per camera (a step back
   * in time, or a jump of more than SEEK seconds, starts it again).
   */
  const SPIN_MAX = 45 * DEG, SPIN_CATCH = 30 * DEG, SPIN_BRAKE = 70 * DEG, SPIN_SLEW = 360 * DEG, SEEK = 1.5;
  function rollKeeper() {
    let st = null;
    const turn = (v, axis, a) => v3.add(v3.add(v3.scale(v, Math.cos(a)), v3.scale(v3.cross(axis, v), Math.sin(a))), v3.scale(axis, v3.dot(axis, v) * (1 - Math.cos(a))));
    const flat = (v, f) => { const w = v3.sub(v, v3.scale(f, v3.dot(v, f))), l = v3.len(w); return l > 1e-9 ? v3.scale(w, 1 / l) : null; };
    const signed = (a, b, f) => Math.atan2(v3.dot(v3.cross(a, b), f), v3.dot(a, b));
    const eyeOf = (p) => { const T = p.target || [0, 0, 0], d = v3.fromAzEl(p.yaw, p.pitch); return [T[0] + d[0] * p.dist, T[1] + d[1] * p.dist, T[2] + d[2] * p.dist]; };
    return {
      reset() { st = null; },
      /** the film clock went back by `d` seconds (the next take of a loop starts where this one ended): go on from where the picture is */
      shift(d) { if (st) st.x -= d; },
      /** the roll for a pose close to the last stepped time (a shutter's sub-frame samples), without moving on: the picture's up carried to this view */
      peek(p) {
        if (!st) return p.roll || 0;
        const E = eyeOf(p), f = v3.normalize(v3.sub(p.aim || p.target || [0, 0, 0], E));
        let rt = v3.cross(f, [0, 1, 0]);
        const rl = v3.len(rt);
        if (rl > 1e-6) rt = v3.scale(rt, 1 / rl); else rt = flat(st.right, f) || st.right;
        const ub = v3.cross(rt, f), U = flat(st.U, f);
        return (U ? -signed(ub, U, f) : 0) + (p.roll || 0);
      },
      /** the roll (radians) to give the camera for this pose at film time x; the pose's own roll when x is not given */
      step(p, x) {
        const E = eyeOf(p), f = v3.normalize(v3.sub(p.aim || p.target || [0, 0, 0], E)), rho = p.roll || 0;
        let rt = v3.cross(f, [0, 1, 0]);
        const rl = v3.len(rt);
        if (rl > 1e-6) rt = v3.scale(rt, 1 / rl); else if (st) rt = flat(st.right, f) || st.right; else rt = [1, 0, 0];
        const ub = v3.cross(rt, f), T = ub; // the level horizon: the keeper acts on that alone, the pose's own roll (a shot that banks the camera) is added to what it gives
        const dt = st && x !== undefined ? x - st.x : 0;
        // (a step back in time, or a jump of seconds, is a seek and starts again; a slow frame is not: the live picture at Ultra or Max can take half a second a frame)
        if (x === undefined || !st || dt < 0 || dt > SEEK) { st = { x: x ?? 0, f, right: rt, U: T, T, v: 0, keep: 0 }; return rho; }
        if (dt === 0) return (st.keep || 0) + rho;
        // carry both the picture's up and the level horizon along with the view, and see how far the level horizon turned
        const U1 = flat(st.U, f) || T, T0 = flat(st.T, f) || T;
        const dB = signed(T0, T, f), e = signed(U1, T, f) - dB;
        const eW = Math.atan2(Math.sin(e), Math.cos(e)), e0 = signed(U1, T, f);
        let v = dB / dt + Math.sign(eW) * Math.min(SPIN_CATCH, Math.sqrt(2 * SPIN_BRAKE * Math.abs(eW)));
        v = Math.max(-SPIN_MAX, Math.min(SPIN_MAX, v));
        v = Math.max(st.v - SPIN_SLEW * dt, Math.min(st.v + SPIN_SLEW * dt, v));
        let s = v * dt;
        if (Math.abs(e0) <= Math.abs(s) && Math.sign(s) === Math.sign(e0)) s = e0; // arrived: no overshoot past the level horizon
        const U = turn(U1, f, s);
        const keep = -signed(ub, U, f);
        st = { x, f, right: rt, U, T, v: s / dt, keep };
        return keep + rho;
      },
    };
  }

  /** whether a pattern is offered to a world (its context): an ordinary pattern to every world, a pattern of src/cinema/system-shots.js to a world that has the bodies it needs */
  const offers = (patternId, ctx) => { const p = PATTERNS.find((x) => x.id === patternId); return !!p && (!p.offer || !!p.offer(ctx)); };

  WS.cinema.SHOTS = SHOTS;
  WS.cinema.PATTERNS = PATTERNS;
  WS.cinema.offers = offers;
  WS.cinema.GLOBES = GLOBES;
  WS.cinema.context = context;
  WS.cinema.compile = compile;
  WS.cinema.toCamera = toCamera;
  WS.cinema.rollKeeper = rollKeeper;
  WS.cinema.poseFromCamera = poseFromCamera;
  WS.cinema.pose = pose;
  WS.cinema.math = { clamp, mix, smooth, smoother, settle, gather, logMix, wrap180, wrap360, nearDeg, near, angles };
})();
