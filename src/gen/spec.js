// A planet "spec" is the complete, JSON-serialisable description of one world.
// createSpec(type, seed, overrides) is deterministic. Order: base -> family defaults -> type preset -> derived recipe ->
// look + overrides -> finalizers.  A derived type is generated with spec.typeId set to its base (so every preset and
// hook of the base applies) and spec.derivedType naming it; the finished spec carries typeId and baseType.  A look is a
// named set of starting overrides (gen/looks.js) chosen by overrides.look; user overrides win over it.
// Finalizers receive fn(spec, rng, given, own): `given` is the look and the user's overrides together (what the world
// asks for), `own` only the user's (what the user changed); both are sanitized, either may be null.
(function () {
  'use strict';
  const WS = window.WS;
  const { create: rngCreate, hashString } = WS.core.rng;
  const C = WS.core.color;

  const familyDefaults = new Map();
  const presets = new Map();
  const extensions = new Map();
  const finalizers = [];
  const lastFinalizers = [];
  const referenceHooks = [];
  const lookHooks = [];
  const derivations = new Map();
  const looks = new Map();
  const sectionNames = []; // the sections of the look lists, in the order they were first named

  /** fn(spec, rng) — fills defaults shared by every type of a renderer family (may be registered more than once) */
  WS.gen.familyDefaults = (family, fn) => {
    if (!familyDefaults.has(family)) familyDefaults.set(family, []);
    familyDefaults.get(family).push(fn);
  };
  /** fn(spec, rng) — type specific look; registered once per type id */
  WS.gen.preset = (typeId, fn) => presets.set(typeId, fn);
  WS.gen.hasPreset = (typeId) => presets.has(typeId);
  /** fn(spec, rng) — adds to a type after its preset (before overrides); may be registered more than once */
  WS.gen.extendPreset = (typeId, fn) => {
    if (!extensions.has(typeId)) extensions.set(typeId, []);
    extensions.get(typeId).push(fn);
  };
  /** fn(spec, rng) — runs after presets and overrides (derived values: names, stats) */
  WS.gen.finalizer = (fn, last = false) => (last ? lastFinalizers : finalizers).push(fn);
  /** fn(spec, rng) — turns the base type's world into the derived type `typeId` */
  WS.gen.derive = (typeId, fn) => derivations.set(typeId, fn);
  /** the recipe of a derived type (tools and tests) */
  WS.gen.derivation = (typeId) => derivations.get(typeId) || null;
  /** register looks: {id, name, make(rng) -> overrides, isDefault?, section?, note?} */
  WS.gen.look = (typeId, look) => {
    if (!looks.has(typeId)) looks.set(typeId, []);
    looks.get(typeId).push(look);
    if (look.section && !sectionNames.includes(look.section)) sectionNames.push(look.section);
  };
  WS.gen.looks = (typeId) => looks.get(typeId) || [];
  /** what a look list offers for a type: [[value, label]], the type's own default first; empty when there is no choice */
  WS.gen.lookOptions = (typeId) => {
    const list = looks.get(typeId) || [];
    if (!list.length) return [];
    const own = list.find((l) => l.isDefault);
    return [['default', own ? `Default · ${own.name}` : 'Default'], ...(own ? [['classic', 'Classic']] : []), ...list.filter((l) => !l.isDefault).map((l) => [l.id, l.name])];
  };
  /** the same options in named sections, for a long list: [{label, options}].  The first has no label and holds
   *  Default, Classic and the looks that belong to no section */
  WS.gen.lookSections = (typeId) => {
    const list = looks.get(typeId) || [];
    const sections = new Map([['', []], ...sectionNames.map((name) => [name, []])]);
    for (const option of WS.gen.lookOptions(typeId)) sections.get(list.find((l) => l.id === option[0])?.section || '').push(option);
    return [...sections].filter(([, options]) => options.length).map(([label, options]) => ({ label, options }));
  };
  /** the look a whole saved spec (a .planet header, an exported world) is in: the one it names, or 'classic' when it was
   *  written before its type gained a default look and so names none; undefined for a type without looks */
  WS.gen.frozenLook = (typeId, spec) => {
    if (spec && typeof spec === 'object' && typeof spec.look === 'string') return spec.look;
    return (looks.get(typeId) || []).some((l) => l.isDefault) ? 'classic' : undefined;
  };
  /** the look a world starts from: the one asked for, else the type's default look, else none ('classic' = none) */
  const lookFor = (typeId, wanted) => {
    if (wanted === 'classic') return null;
    const list = looks.get(typeId) || [];
    return list.find((l) => l.id === wanted) || list.find((l) => l.isDefault) || null;
  };
  /** fn(spec) — captures authored reference values after preset extensions, before overrides; draws no randomness */
  WS.gen.referenceHook = (fn) => referenceHooks.push(fn);
  /** fn(spec, look, own) — after the overrides are restored, for a world that starts from a look: the look's values are
   *  authored too, so references (the cover the cloud systems scale around) can follow them.  Draws no randomness. */
  WS.gen.lookHook = (fn) => lookHooks.push(fn);
  /** the light colour a star of this temperature gets when nothing else names one */
  WS.gen.starColor = (temperature) => C.mix(C.blackbody(temperature), [1, 1, 1], 0.45);

  const isPlain = (o) => o !== null && typeof o === 'object' && !Array.isArray(o) && !ArrayBuffer.isView(o);
  // a key no JSON value may write through: a parsed '__proto__' would reach the shared prototype
  const unsafe = (k) => k === '__proto__' || k === 'constructor' || k === 'prototype';
  const clone = (v) => (Array.isArray(v) ? v.map(clone) : isPlain(v) ? Object.fromEntries(Object.keys(v).filter((k) => !unsafe(k)).map((k) => [k, clone(v[k])])) : v);
  function deepMerge(target, src) {
    for (const k of Object.keys(src || {})) {
      if (unsafe(k)) continue;
      if (isPlain(src[k]) && isPlain(target[k])) deepMerge(target[k], src[k]);
      else target[k] = clone(src[k]);
    }
    return target;
  }
  // what the colourway owns: once the user turns its controls, its result stands over the colours a look set
  const RECOLOURED = ['surface.palette', 'ocean.optics.deep', 'ocean.optics.sediment', 'ocean.optics.plankton'];
  const recolours = (own) => !!own?.colorway && ['variant', 'strength', 'shifts'].some((k) => own.colorway[k] !== undefined);
  function withoutColourway(values) {
    const out = clone(values);
    for (const path of RECOLOURED) {
      const parts = path.split('.'), last = parts.pop();
      const parent = parts.reduce((o, k) => (isPlain(o) ? o[k] : undefined), out);
      if (isPlain(parent)) delete parent[last];
    }
    return out;
  }
  /** write one value by dotted path; a path through '__proto__' and the like is ignored (paths come from links and files too) */
  function setPath(obj, path, value) {
    const parts = path.split('.');
    if (parts.some(unsafe)) return obj;
    let o = obj;
    for (let i = 0; i < parts.length - 1; i++) {
      if (!isPlain(o[parts[i]]) && !Array.isArray(o[parts[i]])) o[parts[i]] = {};
      o = o[parts[i]];
    }
    o[parts[parts.length - 1]] = value;
    return obj;
  }
  const getPath = (obj, path) => path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);

  function baseSpec(type, seed, rng) {
    return {
      version: 1,
      typeId: type.id, typeName: type.name, category: type.category, description: type.description, family: type.family,
      seed,
      noiseSeed: 0,
      name: `${type.name} ${seed}`,
      star: { temperature: Math.round(rng.range(5000, 6300)), intensity: 1.0, azimuth: 48, elevation: 12, angularRadius: 0.0047, color: null, visible: true },
      camera: { distance: 3.35, yaw: 0, pitch: 0.18, fov: 35, minDistance: 1.08, maxDistance: 40, surfaceRadius: 1.0 },
      display: { exposure: 1.0, bloom: 1.0, rotationSpeed: 0.008, axialTilt: rng.range(-0.42, 0.42), spin: rng.range(0, Math.PI * 2), tidallyLocked: false },
      // quiet by default so the planet is the hero (see docs/COLOR-BIBLE.md)
      sky: { seed: rng.int(1, 1000000), nebula: rng.range(0.05, 0.28), starDensity: 1.0, milkyWay: rng.range(0.25, 0.6), tint: null },
      physical: {},
      game: {},
    };
  }

  /** the spec of one world. Overrides that cannot be applied (a hand-edited link or file) are left out rather than breaking the page. */
  function createSpec(typeKey, seed = 1, overrides = null) {
    try { return buildSpec(typeKey, seed, overrides); }
    catch (error) {
      if (!overrides || !Object.keys(overrides).length) throw error;
      WS.reportError?.('these overrides could not be applied', error);
      return buildSpec(typeKey, seed, typeof overrides.look === 'string' ? { look: overrides.look } : null);
    }
  }

  function buildSpec(typeKey, seed, overrides) {
    const type = WS.gen.type(typeKey) || WS.gen.type('terran');
    const base = (type.base && WS.gen.type(type.base)) || type;
    const s = Number.isFinite(+seed) ? (+seed >>> 0) : hashString(String(seed));
    const root = rngCreate((WS.gen.typeHash(type.id) ^ Math.imul(s + 1, 2654435761)) >>> 0);
    const spec = baseSpec(type, s, root.fork('base'));
    if (base !== type) { spec.typeId = base.id; spec.derivedType = type.id; }
    spec.noiseSeed = root.fork('noise').int(1, 0x7ffffffe);
    for (const fn of familyDefaults.get(type.family) || []) fn(spec, root.fork('family'));
    const preset = presets.get(base.id);
    if (preset) preset(spec, root.fork('preset'));
    (extensions.get(base.id) || []).forEach((fn, i) => fn(spec, root.fork(`extend${i}`)));
    if (base !== type) derivations.get(type.id)?.(spec, root.fork('derive'));
    // authored values are captured here, after all preset draws and before any user override; no rng is forked
    for (const fn of referenceHooks) fn(spec);
    // Untrusted overrides (URL, import, saved world) are type-checked against this world's control schema before
    // they are merged, or merged into anything.  Presets have filled the spec by now, so the schema knows every
    // applicable control.
    const safe = (v) => (WS.controls?.sanitize ? WS.controls.sanitize(v, spec) : v);
    const look = lookFor(type.id, overrides?.look);
    // a look may read the world it starts from (preset and recipe applied, nothing of the user's yet)
    const lookValues = look ? look.make(root.fork(`look:${look.id}`), spec) : null;
    const asked = overrides && typeof overrides === 'object' && Object.keys(overrides).length > 0;
    const own = asked ? safe(overrides) : null;
    const withLook = (values) => deepMerge(deepMerge({}, values), Object.assign({}, own, { look: look.id }));
    const given = look ? withLook(lookValues) : own;
    const hasOverrides = !!given && Object.keys(given).length > 0;
    let clean = given;
    if (hasOverrides) { clean = look ? safe(given) : own; deepMerge(spec, clean); }
    if (!spec.star.color) spec.star.color = WS.gen.starColor(spec.star.temperature);
    for (const fn of finalizers) fn(spec, root.fork('final'), hasOverrides ? clean : null, own);
    // finalizers add derived structure (colourway variants), so re-check against the completed schema and restore
    // explicit overrides before the statistics pass reads the final values.  A look's colours are where its colourway
    // starts: once the user turns the colourway controls, the colourway's result stands for them.
    if (hasOverrides) {
      clean = safe(look && recolours(own) ? withLook(withoutColourway(lookValues)) : given);
      if (Object.keys(clean).length) deepMerge(spec, clean);
    }
    if (lookValues) for (const fn of lookHooks) fn(spec, lookValues, own);
    for (const fn of lastFinalizers) fn(spec, root.fork('final'), hasOverrides ? clean : null, own);
    // statistics re-derive and round these three: restore only what was explicitly given (import / URL), not
    // anything a finalizer invented. They are not control-panel fields, so the re-merge above cannot cover them.
    if (hasOverrides) {
      const keep = {};
      for (const k of ['name', 'physical', 'game']) if (k in clean) keep[k] = clean[k];
      if (Object.keys(keep).length) deepMerge(spec, keep);
    }
    if (base !== type) { spec.typeId = type.id; spec.baseType = base.id; delete spec.derivedType; }
    return spec;
  }

  Object.assign(WS.gen, { createSpec, deepMerge, setPath, getPath, clone });
})();
