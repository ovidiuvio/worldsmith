// What a viewer can make of a great cloud: the options of Tune → Nebula, laid over a cloud as written.  Pure maths (no DOM, no
// WebGL; test/sky-cloud.test.mjs runs it in Node).  The numbers of the clouds are in sky-clouds.js, the march in render/sky-cloud.js.
//
//   WS.gen.sky.NEBULA                  the sliders: [{key, label, hint, min, max, step, def, format}]  (spec: sky.cosmos.nebula.<key>)
//   WS.gen.sky.nebulaColours(cloud)    a cloud's colours as the pickers show them: {heartColour, secondColour, shadeColour} (linear RGB)
//   WS.gen.sky.shapeCloud(cloud, o)    a copy of a cloud with the options o laid over it (the composition options are the layout's)
//   WS.gen.sky.randomNebula(rand)      a new nebula, as changes to the spec: [[path, value], ...]
(function () {
  'use strict';
  const WS = window.WS;
  WS.gen = WS.gen || {};
  WS.gen.sky = WS.gen.sky || {};

  const NEBULA = [
    { key: 'distance', label: 'Distance', min: -1, max: 1, step: 0.05, def: 0, hint: 'Left: deep inside it, with cloud all around you. Middle: as it is drawn. Right: further off, a cloud you look at from outside.' },
    { key: 'amount', label: 'Amount of dust', min: -0.35, max: 0.35, step: 0.01, def: 0, hint: 'More dust fills the sky with cloud, less opens wide gaps.' },
    { key: 'size', label: 'Cloud size', min: 0.6, max: 1.8, step: 0.05, def: 1, format: 'x', hint: 'Larger or smaller billows and pillars.' },
    { key: 'turbulence', label: 'Turbulence', min: 0, max: 2.5, step: 0.05, def: 1, format: 'x', hint: 'How much the cloud is twisted and folded into itself.' },
    { key: 'ragged', label: 'Ragged edges', min: 0, max: 2.5, step: 0.05, def: 1, format: 'x', hint: 'Smooth billows at one end, torn edges at the other.' },
    { key: 'softness', label: 'Softness', min: -0.3, max: 0.4, step: 0.01, def: 0, hint: 'Hard walls of dust or thin veils.' },
    { key: 'streaks', label: 'Streaks from the heart', min: 0, max: 3, step: 0.05, def: 0, hint: 'Blows the dust out in streaks from the brightest light.' },
    { key: 'wisps', label: 'Wisps', min: 0, max: 2.5, step: 0.05, def: 1, format: 'x', hint: 'Fine threads of gas and dust before the clouds.' },
    { key: 'silk', label: 'Silk folds', min: 0, max: 1, step: 0.05, def: 0, format: 'pct', hint: 'Lays part of the dust in thin folded sheets.' },
    { key: 'rims', label: 'Glowing edges', min: 0, max: 2, step: 0.05, def: 0, hint: 'Gas that boils off the clouds where the heart shines on them.' },
    { key: 'darkness', label: 'Thick dust', min: 0.5, max: 2, step: 0.05, def: 1, format: 'x', hint: 'How quickly light dies inside the cloud.' },
    { key: 'shadows', label: 'Light in the shadows', min: 0, max: 3, step: 0.05, def: 1, format: 'x', hint: 'Lifts or deepens the dark sides.' },
    { key: 'heartX', label: 'Heart left or right', min: -0.5, max: 0.5, step: 0.01, def: 0, hint: 'Moves the bright heart of the cloud across the view.' },
    { key: 'heartY', label: 'Heart up or down', min: -0.3, max: 0.3, step: 0.01, def: 0, hint: 'Moves the bright heart of the cloud up or down.' },
    { key: 'roll', label: 'Turn the cloud', min: 0, max: 360, step: 1, def: 0, format: 'deg', hint: 'Turns the cloud round its heart, so other parts of it come beside the world.' },
  ];
  const OPTION = Object.fromEntries(NEBULA.map((o) => [o.key, o]));
  const COLOURS = ['heartColour', 'secondColour', 'shadeColour'];

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const isColour = (v) => Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every((x) => Number.isFinite(x) && x >= 0);
  const normal = (v) => { const m = Math.max(v[0], v[1], v[2]); return m > 0 ? [v[0] / m, v[1] / m, v[2] / m] : [0, 0, 0]; };

  // hue, saturation, value of linear RGB, and back
  function hsv([r, g, b]) {
    const v = Math.max(r, g, b), d = v - Math.min(r, g, b);
    const h = d === 0 ? 0 : v === r ? ((g - b) / d + 6) % 6 : v === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h / 6, v > 0 ? d / v : 0, v];
  }
  function rgb(h, s, v) {
    const f = (n) => { const k = (n + h * 6) % 6; return v - v * s * clamp(Math.min(k, 4 - k), 0, 1); };
    return [f(5), f(3), f(1)];
  }
  /**
   * A light in the picked colour: it keeps its strength (dimmed only by a darker pick) and turns its hue and saturation as far
   * as the pick is from the colour it had, so that what glows with it keeps its own shade.
   */
  function recolour(light, from, to) {
    const [h, s, v] = hsv(light), [h0, s0] = hsv(from), [h1, s1, v1] = hsv(to);
    const plain = s0 <= 0.05;
    return rgb(plain ? h1 : (h + h1 - h0 + 1) % 1, clamp(plain ? s1 : s * (s1 / s0), 0, 1), v * v1);
  }

  function nebulaColours(cloud) {
    return { heartColour: normal(cloud.lamps[0].color), secondColour: normal(cloud.lamps[1].color), shadeColour: normal(cloud.gloom) };
  }

  /**
   * How near the viewer stands: -1 deep inside the cloud, 0 as written, 1 far off, seen whole.  The cloud moves (its dust with
   * the noise it is cut from, its two near fires with it), never the viewer: `stand` is where the viewer then is in its noise.
   */
  function place(c, distance) {
    const [bx, by, bz, r] = c.ball;
    let move, radius = r;
    if (distance < 0) {
      const s = -distance;
      move = [0, -by * s, 0];                                    // to the middle of the cloud
      radius = r * (1 + 0.25 * s);
      c.edge[0] *= 1 - 0.6 * s;                                  // dust reaches on past its edge
      for (const opening of c.openings) opening[3] *= 1 - s;     // the windows close
      c.amount[0] += 0.03 * s;
      // (the clear space round the viewer stays: a ray that starts inside a cloud sees nothing but fog)
      const second = c.lamps[1];                                 // the other fire lights the far side, so it is not black
      for (const vec of [second.color, second.near, second.wide]) for (let i = 0; i < 3; i++) vec[i] *= 1 + 1.5 * s;
      c.behind += 3 * s;
    } else {
      const fire = c.lamps[0].at, far = Math.hypot(...fire) || 1, way = fire.map((v) => v / far);
      move = way.map((v) => v * distance * 1.35 * r);            // off along its heart, which stays where it was in the picture
      for (const opening of c.openings) opening[3] *= 1 - distance;
      // from outside a cloud shows its dark side: one window into it, toward its heart, and a little light on its shadows
      const much = c.openings[0][3];
      c.openings[0] = [way[0], way[1], way[2], much + 0.3 * distance, Math.cos(34 * (Math.PI / 180)), Math.cos(6 * (Math.PI / 180))];
      for (let i = 0; i < 3; i++) c.gloom[i] *= 1 + distance;
      c.wisps[1] *= 1 - distance;                                // no fine dust and little thin gas between it and the viewer
      for (let i = 0; i < 3; i++) c.haze[i] *= 1 - 0.8 * distance;
      for (const lamp of c.lamps.slice(0, 2)) for (const vec of [lamp.near, lamp.wide]) for (let i = 0; i < 3; i++) vec[i] *= 1 - 0.5 * distance;
      if (c.lanes[3] > -0.75) c.lanes[3] -= (c.lanes[3] + 0.75) * distance;      // nor the dark lanes of the space between
    }
    const [cos, sin] = c.turn, [mx, my, mz] = move;
    c.stand = [-(cos * mx + sin * mz), -my, -(cos * mz - sin * mx)];
    c.ball = [bx + mx, by + my, bz + mz, radius];
    for (const lamp of c.lamps.slice(0, 2)) lamp.at = lamp.at.map((v, i) => v + move[i]);
    if (distance > 0) {                                          // the march has to reach all of it, and the boxes to hold it
      c.amount[1] = Math.max(c.amount[1], Math.hypot(c.ball[0], c.ball[1], c.ball[2]) + 1.2 * radius);
      const low = [0, 1, 2].map((i) => Math.min(-3.2, c.ball[i] - 1.32 * radius));
      c.boxSize = [0, 1, 2].map((i) => Math.max(3.2, c.ball[i] + 1.32 * radius) - low[i]);
      c.boxLow = low;
    }
  }

  function shapeCloud(cloud, options = {}) {
    const c = JSON.parse(JSON.stringify(cloud)), own = nebulaColours(cloud);
    const value = (key) => { const v = Number(options[key]), d = OPTION[key]; return options[key] === undefined || options[key] === null || !Number.isFinite(v) ? d.def : clamp(v, d.min, d.max); };
    const picked = (key) => (isColour(options[key]) ? options[key].slice(0, 3).map((x) => Math.min(x, 4)) : null);
    const turn = (vec, key, to) => vec.splice(0, 3, ...recolour(vec.slice(0, 3), own[key], to));
    const heart = picked('heartColour'), second = picked('secondColour'), shade = picked('shadeColour');
    const fires = [[c.lamps[0], heart, 'heartColour'], [c.lamps[1], second, 'secondColour']];
    for (const [lamp, to, key] of fires) if (to) for (const vec of [lamp.color, lamp.near, lamp.wide]) turn(vec, key, to);
    if (heart) {
      turn(c.rim, 'heartColour', heart);
      if (c.pulseColors) for (const vec of c.pulseColors) turn(vec, 'heartColour', heart);
      if (c.beacon) turn(c.beacon.color, 'heartColour', heart);
    }
    if (shade) for (const vec of [c.gloom, c.haze]) turn(vec, 'shadeColour', shade);

    const distance = value('distance');
    if (distance) place(c, distance);
    c.amount[0] += value('amount');
    const size = value('size');
    for (let i = 0; i < 3; i++) c.grain[i] /= size;
    c.nature[0] /= size;                                   // (a skin with a grain of its own)
    const turbulence = value('turbulence');
    c.bends[1] *= turbulence; c.bends[3] *= turbulence;
    c.skin[1] *= value('ragged');
    c.slopes[3] += value('softness');
    const streaks = value('streaks');
    if (streaks > 0) {
      c.form[1] = Math.min(4, c.form[1] + streaks);
      if (c.form[1] > 1) c.form[3] = 0.18;                 // round the fire that blows it out the dust changes fast: shorter steps
    }
    const wisps = value('wisps');
    c.wisps[0] = clamp(c.wisps[0] * wisps, 0, 1); c.wisps[1] *= wisps;
    const silk = value('silk');
    if (silk > 0) {
      c.nature[3] = clamp(c.nature[3] + silk, 0, 1);
      if (!c.contrast[2]) c.contrast[2] = 9 * 2 * Math.PI;
    }
    const rims = value('rims');
    if (rims > 0) {
      const glow = normal(c.lamps[0].color);
      c.rim = [c.rim[0] + 2.5 * rims * glow[0], c.rim[1] + 2.5 * rims * glow[1], c.rim[2] + 2.5 * rims * glow[2], Math.max(c.rim[3], 0.09)];
    }
    const darkness = value('darkness');
    c.swallow = c.swallow.map((x) => x * darkness);
    const shadows = value('shadows');
    for (const vec of [c.gloom, c.haze]) for (let i = 0; i < 3; i++) vec[i] *= shadows;
    return c;
  }

  /** a nebula of one's own: a cloud to start from, colours that go together (no violet), shapes and a turn */
  function randomNebula(rand = Math.random) {
    const ids = Object.keys(WS.gen.sky.CLOUDS);
    const between = (a, b) => +(a + (b - a) * rand()).toFixed(2);
    const some = (chance, a, b) => (rand() < chance ? between(a, b) : 0);
    // hues round the wheel without the violets and magentas (0.68 .. 0.88 of linear light: they look violet on screen)
    const hue = () => (0.88 + rand() * 0.8) % 1;
    const heart = hue();
    const second = rand() < 0.5 ? (heart + 0.5) % 1 : (heart + between(-0.1, 0.1) + 1) % 1;
    const tone = (h, s) => rgb(h >= 0.68 && h < 0.88 ? 0.6 : h, s, 1).map((x) => +x.toFixed(3));
    const values = {
      distance: rand() < 0.35 ? between(-1, -0.5) : some(0.2, 0.3, 0.8),
      heartColour: tone(heart, between(0.45, 0.85)), secondColour: tone(second, between(0.4, 0.8)), shadeColour: tone(second, between(0.55, 0.9)),
      amount: between(-0.12, 0.12), size: between(0.8, 1.35), turbulence: between(0.6, 1.7), ragged: between(0.6, 1.6), softness: between(-0.08, 0.15),
      streaks: some(0.3, 0.5, 2), wisps: between(0.7, 1.7), silk: some(0.25, 0.3, 0.8), rims: some(0.4, 0.4, 1.4), darkness: between(0.8, 1.25),
      shadows: between(0.7, 1.5), heartX: between(-0.1, 0.1), heartY: between(-0.08, 0.08), roll: Math.round(between(0, 359)),
    };
    return [['sky.kind', 'cloud-' + ids[Math.floor(rand() * ids.length)]], ['sky.seed', 1 + Math.floor(rand() * 999999)],
      ...Object.entries(values).map(([key, v]) => ['sky.cosmos.nebula.' + key, v])];
  }

  Object.assign(WS.gen.sky, { NEBULA, NEBULA_COLOURS: COLOURS, nebulaColours, shapeCloud, randomNebula, recolour });
})();
