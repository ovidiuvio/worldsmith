// Worldsmith HUD: type browser, world identity, inspector (Tune / Data / Export), loading, toasts, shortcuts.
// WS.ui.init(app) builds everything into #ui and then only reacts to app events ('spec', 'settings') and engine
// events (loading, shown, progress, settled, error). Data lives in info.js, files in export.js, atlas in gallery.js.
(function () {
  'use strict';
  const WS = window.WS;
  const UI = WS.ui;
  const C = WS.core.color;
  const { v3 } = WS.core.math;

  /** whether a key press is the browser's or the system's: [ and ] need Option or AltGr (read as Ctrl+Alt) on many keyboards */
  UI.chorded = (e) => {
    const bracket = e.key === '[' || e.key === ']';
    return e.metaKey || (e.ctrlKey && !(bracket && e.altKey)) || (e.altKey && !bracket);
  };

  const STORE = 'worldsmith.hud.v1';
  const NARROW = '(max-width: 899px)';

  // ------------------------------------------------------------------ DOM toolkit
  /** h('div', {class: 'x', onclick: fn, 'aria-label': 'y'}, ...children) */
  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    if (props) {
      for (const k of Object.keys(props)) { // own keys only: nothing inherited may become an attribute or a handler
        const v = props[k];
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (typeof v === 'function') el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const c of children.flat(Infinity)) if (c !== undefined && c !== null && c !== false) el.append(c);
    return el;
  }
  const icon = (name) => UI.icons.el(name);
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const wrap180 = (a) => ((((a + 180) % 360) + 360) % 360) - 180;
  const same = (a, b) => (Array.isArray(a) && Array.isArray(b)
    ? a.length === b.length && a.every((x, i) => same(x, b[i]))
    : typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a)) : a === b);
  function safe(fn, fallback) {
    try { return fn(); } catch (e) { WS.reportError('ui', e); return fallback; }
  }

  function button({ label, icon: name, title, variant, cls, iconOnly, onClick, attrs }) {
    return h('button', {
      type: 'button', title: title || (iconOnly ? label : null), 'aria-label': iconOnly ? label : null,
      class: ['ws-btn', variant && `ws-btn--${variant}`, iconOnly && 'ws-btn--icon', cls].filter(Boolean).join(' '),
      onclick: onClick, ...attrs,
    }, name ? icon(name) : null, iconOnly || !label ? null : h('span', { class: 'ws-btn-label' }, label));
  }

  const decimalsFor = (step) => (!step || step >= 1 ? (step ? 0 : 2) : Math.min(5, Math.ceil(-Math.log10(step) - 1e-6)));

  /** o: {label, min, max, step, value, format, origin, toPos, fromPos, hint, onInput, onChange, onReset} */
  function slider(o) {
    const mapped = !!o.toPos;
    const input = h('input', { type: 'range', class: 'ws-range', min: mapped ? 0 : o.min, max: mapped ? 1000 : o.max, step: mapped ? 1 : o.step || 'any', 'aria-label': o.label });
    const out = h('output', { class: 'ws-field-value' });
    const label = h('span', { class: 'ws-field-label', title: o.hint || o.label }, o.label, h('i', { class: 'ws-mod', 'aria-hidden': 'true' }));
    const el = h('div', { class: 'ws-field' }, h('div', { class: 'ws-field-head' }, label, out), input);
    const digits = decimalsFor(o.step);
    const format = o.format || ((v) => (Number.isFinite(v) ? v.toFixed(digits) : String(v)));
    let value = o.value, dragging = false;
    function paint() {
      const min = +input.min, max = +input.max, span = max - min || 1;
      const p = clamp((input.valueAsNumber - min) / span, 0, 1);
      const from = o.origin === undefined ? 0 : clamp(((mapped ? o.toPos(o.origin) * 1000 : o.origin) - min) / span, 0, 1);
      input.style.setProperty('--a', `${Math.min(p, from) * 100}%`);
      input.style.setProperty('--b', `${Math.max(p, from) * 100}%`);
      out.textContent = format(value);
      input.setAttribute('aria-valuetext', out.textContent);
    }
    function set(v, force) {
      if (dragging && !force) return;
      value = v;
      input.value = mapped ? Math.round(clamp(o.toPos(v), 0, 1) * 1000) : v;
      paint();
    }
    input.addEventListener('input', () => {
      value = mapped ? o.fromPos(input.valueAsNumber / 1000) : +input.valueAsNumber.toFixed(6);
      paint();
      o.onInput?.(value);
    });
    input.addEventListener('change', () => o.onChange?.(value));
    input.addEventListener('pointerdown', () => {
      dragging = true;
      const up = () => { dragging = false; window.removeEventListener('pointerup', up, true); window.removeEventListener('pointercancel', up, true); };
      window.addEventListener('pointerup', up, true);
      window.addEventListener('pointercancel', up, true);
    });
    label.addEventListener('dblclick', () => o.onReset?.());
    if (value !== undefined) set(value, true);
    return {
      el, input, set,
      get value() { return value; },
      /** renderers may narrow or widen a range as the world changes */
      setRange(min, max, step) { if (!mapped && !dragging && (+input.min !== min || +input.max !== max)) { input.min = min; input.max = max; input.step = step; set(value, true); } },
      setModified(m) { el.classList.toggle('is-modified', !!m); label.title = m ? `${o.label} (modified, double-click to reset)` : o.hint || o.label; },
    };
  }

  function toggle({ label, value, hint, onChange, onReset }) {
    const sw = h('button', { type: 'button', class: 'ws-switch', role: 'switch', 'aria-checked': String(!!value), 'aria-label': label });
    const lab = h('span', { class: 'ws-field-label' }, label, h('i', { class: 'ws-mod', 'aria-hidden': 'true' }));
    const el = h('div', { class: 'ws-row', title: hint }, lab, sw);
    sw.addEventListener('click', () => {
      const v = sw.getAttribute('aria-checked') !== 'true';
      sw.setAttribute('aria-checked', String(v));
      onChange?.(v);
    });
    lab.addEventListener('dblclick', () => onReset?.());
    return { el, set: (v) => sw.setAttribute('aria-checked', String(!!v)), setModified: (m) => el.classList.toggle('is-modified', !!m) };
  }

  /** options: [{value, label, title, disabled}] */
  function segmented({ label, options, value, onChange, onReset }) {
    const buttons = options.map((o) => {
      const b = h('button', { type: 'button', role: 'radio', title: o.title, disabled: o.disabled }, o.label);
      b.addEventListener('click', () => { set(o.value); onChange?.(o.value); });
      return b;
    });
    const group = h('div', { class: 'ws-seg', role: 'radiogroup', 'aria-label': label || null }, buttons);
    group.addEventListener('keydown', (e) => {
      const dir = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : 0;
      if (!dir) return;
      e.preventDefault();
      const live = buttons.filter((b) => !b.disabled);
      const next = live[(live.indexOf(document.activeElement) + dir + live.length) % live.length];
      next?.focus();
      next?.click();
    });
    function set(v) {
      value = v;
      let any = false;
      buttons.forEach((b, i) => { const on = same(options[i].value, v); b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; any = any || on; });
      if (!any && buttons[0]) buttons[0].tabIndex = 0;
    }
    set(value);
    let el = group;
    if (label) {
      const lab = h('span', { class: 'ws-field-label' }, label, h('i', { class: 'ws-mod', 'aria-hidden': 'true' }));
      lab.addEventListener('dblclick', () => onReset?.());
      el = h('div', { class: 'ws-field ws-field--seg' }, h('div', { class: 'ws-field-head' }, lab), group);
    }
    return { el, set, buttons, setModified: (m) => el.classList.toggle('is-modified', !!m) };
  }

  function selectField({ label, options, value, onChange, onReset }) {
    const sel = h('select', { 'aria-label': label }, options.map((o, i) => h('option', { value: String(i) }, o.label)));
    const lab = h('span', { class: 'ws-field-label' }, label, h('i', { class: 'ws-mod', 'aria-hidden': 'true' }));
    const el = h('div', { class: 'ws-row' }, lab, h('span', { class: 'ws-select' }, sel));
    sel.addEventListener('change', () => onChange?.(options[+sel.value].value));
    lab.addEventListener('dblclick', () => onReset?.());
    const set = (v) => { sel.selectedIndex = options.findIndex((o) => same(o.value, v)); };
    set(value);
    return { el, set, setModified: (m) => el.classList.toggle('is-modified', !!m) };
  }

  /** value is a linear RGB(A) array; HDR intensity (components above 1) is preserved */
  function colorField({ label, value, onInput, onChange, onReset }) {
    const input = h('input', { type: 'color', 'aria-label': label });
    const text = h('span', { class: 'ws-field-value' });
    const lab = h('span', { class: 'ws-field-label' }, label, h('i', { class: 'ws-mod', 'aria-hidden': 'true' }));
    const el = h('div', { class: 'ws-row' }, lab, h('span', { class: 'ws-color' }, text, input));
    let current = [0, 0, 0], gain = 1;
    const set = (v) => {
      if (!Array.isArray(v) || document.activeElement === input) return;
      current = v;
      gain = Math.max(1, v[0], v[1], v[2]);
      input.value = C.toHex([v[0] / gain, v[1] / gain, v[2] / gain]);
      text.textContent = input.value.toUpperCase() + (gain > 1.001 ? ` ×${gain.toFixed(1)}` : '');
    };
    const read = () => { const rgb = C.hex(input.value).map((x) => x * gain); current = [...rgb, ...current.slice(3)]; text.textContent = input.value.toUpperCase() + (gain > 1.001 ? ` ×${gain.toFixed(1)}` : ''); return current; };
    input.addEventListener('input', () => onInput?.(read()));
    input.addEventListener('change', () => onChange?.(read()));
    lab.addEventListener('dblclick', () => onReset?.());
    set(value);
    return { el, set, setModified: (m) => el.classList.toggle('is-modified', !!m) };
  }

  /** collapsible titled block; collapsed state is remembered per id */
  function section(ui, id, title, { action, collapsed: initial } = {}) {
    const collapsed = ui ? ui.prefs.collapsed[id] ?? !!initial : !!initial;
    const kicker = h('span', { class: 'ws-kicker' }, title);
    const head = h('button', { type: 'button', class: 'ws-section-toggle', 'aria-expanded': String(!collapsed) }, icon('chevronDown'), kicker, h('i'));
    const body = h('div', { class: 'ws-section-body' });
    const el = h('section', { class: 'ws-section', 'data-collapsed': String(collapsed) }, h('div', { class: 'ws-section-head' }, head, action || null), body);
    head.addEventListener('click', () => {
      const c = el.dataset.collapsed !== 'true';
      el.dataset.collapsed = String(c);
      head.setAttribute('aria-expanded', String(!c));
      if (ui) { ui.prefs.collapsed[id] = c; ui.save(); }
    });
    return { el, body, title: kicker };
  }

  /** accent colour for a type swatch: same hue, lightness and chroma normalised (OKLCH) so it reads on dark glass */
  function accentFor(hex) {
    const [r, g, b] = C.hex(hex);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const L = clamp(0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 0.76, 0.86);
    const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    const hue = Math.atan2(B, A);
    let chroma = clamp(Math.hypot(A, B) * 1.12, 0.035, 0.15);
    let out = [0.6, 0.7, 0.9];
    for (let i = 0; i < 12; i++) {
      const a = chroma * Math.cos(hue), bb = chroma * Math.sin(hue);
      const x = (L + 0.3963377774 * a + 0.2158037573 * bb) ** 3, y = (L - 0.1055613458 * a - 0.0638541728 * bb) ** 3, z = (L - 0.0894841775 * a - 1.291485548 * bb) ** 3;
      out = [4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z, -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z, -0.0041960863 * x - 0.7034186147 * y + 1.707612701 * z];
      if (out.every((v) => v >= -0.001 && v <= 1.001)) break;
      chroma *= 0.85;
    }
    return C.toHex(out);
  }

  const CATEGORY_ORDER = ['Telluric / Fertile', 'Telluric / Temperate', 'Telluric / Wet', 'Telluric / Dry', 'Telluric / Cold', 'Telluric / Sterile', 'Telluric / Exotic', 'Telluric / Habitable', 'Special / Habitable', 'Special / Biological', 'Special / Artificial', 'Artificial Megastructure', 'Gas Giant', 'Special / Belt', 'Special / Faction', 'Uninhabitable'];
  /** categories in browsing order (unknown ones keep their registry order at the end) */
  function categories() {
    const all = WS.gen.categories();
    return [...CATEGORY_ORDER.filter((c) => all.includes(c)), ...all.filter((c) => !CATEGORY_ORDER.includes(c))];
  }
  const typesByCategory = () => categories().map((c) => [c, WS.gen.visibleTypes().filter((t) => t.category === c)]).filter(([, list]) => list.length);
  const categoryLabel = (c) => { const [lead, ...rest] = c.split(' / '); return rest.length ? [h('span', null, `${lead} · `), h('b', null, rest.join(' / '))] : [h('b', null, c)]; };
  /** lower case words separated by single spaces: the form both search queries and haystacks are compared in */
  const normalise = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  /** matcher for one type: every term must start a word of its name, id, category or description, or occur in its name */
  function matcher(type) {
    const name = normalise(type.name), words = ` ${normalise(`${type.name} ${type.id} ${type.category} ${type.description}`)}`;
    return (terms) => (terms.every((t) => name.includes(t)) ? 2 : terms.every((t) => name.includes(t) || words.includes(` ${t}`)) ? 1 : 0);
  }

  // ------------------------------------------------------------------ type browser
  function createBrowser(ui) {
    const search = h('input', { type: 'text', placeholder: `Search ${WS.gen.visibleTypes().length} world types`, 'aria-label': 'Search world types', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'go', 'aria-controls': 'ws-types' });
    const clear = h('button', { type: 'button', class: 'ws-search-clear', 'aria-label': 'Clear search' }, icon('close'));
    const list = h('div', { class: 'ws-types ws-scroll', id: 'ws-types', role: 'listbox', 'aria-label': 'World types' });
    const empty = h('div', { class: 'ws-empty ws-hidden' }, 'No world type matches.');
    const items = [], byId = new Map(), groups = [];
    let cursor = null, current = null, keyboard = false;

    for (const [cat, types] of typesByCategory()) {
      const count = h('span', { class: 'ws-count' }, String(types.length));
      const head = h('div', { class: 'ws-cat', 'aria-hidden': 'true' }, h('span', { class: 'ws-kicker' }, categoryLabel(cat)), h('i'), count);
      const group = { el: h('div', { role: 'group', 'aria-label': cat }, head), count, items: [] };
      for (const type of types) {
        const name = h('span', { class: 'ws-type-name' }, type.name);
        const el = h('button', { type: 'button', class: 'ws-type', role: 'option', tabindex: '-1', id: `ws-opt-${type.id}`, 'data-id': type.id, 'aria-selected': 'false' }, UI.icons.world(type.id), name);
        const item = { type, el, name, group, match: matcher(type), visible: true };
        el.addEventListener('click', () => { keyboard = false; hover(null); setCursor(item, { reveal: false }); ui.openType(type.id); });
        el.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') hover(item); });
        el.addEventListener('pointerleave', () => hover(null));
        el.addEventListener('focus', () => { if (cursor !== item) setCursor(item, { reveal: true }); });
        items.push(item);
        byId.set(type.id, item);
        group.items.push(item);
        group.el.append(el);
      }
      groups.push(group);
      list.append(group.el);
    }
    list.append(empty);

    const card = h('div', { class: 'ws-panel ws-hovercard', 'aria-hidden': 'true' });
    let hoverTimer = 0;
    function hover(item) {
      clearTimeout(hoverTimer);
      card.classList.remove('is-visible');
      if (!item || ui.isNarrow()) return;
      hoverTimer = setTimeout(() => {
        if (!ui.open.browser) return;
        card.replaceChildren(
          h('div', { class: 'ws-hovercard-head' }, UI.icons.world(item.type.id), h('div', null, h('strong', null, item.type.name), h('span', { class: 'ws-kicker' }, item.type.category))),
          h('p', null, item.type.description),
        );
        const r = item.el.getBoundingClientRect(), pr = el.getBoundingClientRect();
        card.style.left = `${pr.right + 10}px`;
        card.style.top = `${clamp(r.top - 20, 60, window.innerHeight - card.offsetHeight - 12)}px`;
        card.classList.add('is-visible');
      }, 420);
    }
    list.addEventListener('scroll', () => hover(null), { passive: true });

    const visible = () => items.filter((i) => i.visible);
    function reveal(item, center) {
      const box = list.getBoundingClientRect(), r = item.el.getBoundingClientRect();
      if (!box.height) return;
      if (center) {
        list.scrollTop += r.top - box.top - (box.height - r.height) / 2;
        // settle on a row boundary, so the sticky category heading never cuts a name in half
        const under = items.find((i) => i.visible && i.el.getBoundingClientRect().bottom > box.top + 30.5);
        const cut = under ? under.el.getBoundingClientRect().top - (box.top + 30) : 0;
        if (cut < 0) list.scrollTop += cut;
      } else if (r.top < box.top + 32) list.scrollTop -= box.top + 32 - r.top;
      else if (r.bottom > box.bottom - 6) list.scrollTop += r.bottom - box.bottom + 6;
    }
    function setCursor(item, { focus = false, reveal: show = true } = {}) {
      if (cursor) { cursor.el.classList.remove('is-cursor'); cursor.el.tabIndex = -1; }
      cursor = item;
      if (!item) { search.removeAttribute('aria-activedescendant'); return; }
      item.el.tabIndex = 0;
      item.el.classList.toggle('is-cursor', keyboard);
      search.setAttribute('aria-activedescendant', item.el.id);
      if (show) reveal(item);
      if (focus) item.el.focus({ preventScroll: true });
    }
    function move(delta) {
      const v = visible();
      if (!v.length) return;
      let i = v.indexOf(cursor);
      if (i < 0) i = v.indexOf(current);
      i = i < 0 ? (delta > 0 ? 0 : v.length - 1) : clamp(i + delta, 0, v.length - 1);
      keyboard = true;
      setCursor(v[i], { focus: document.activeElement !== search });
    }
    const NAV = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8, Home: -999, End: 999 };
    list.addEventListener('keydown', (e) => {
      if (NAV[e.key] !== undefined) { e.preventDefault(); move(NAV[e.key]); } else if (e.key.length === 1 && /[a-z0-9]/i.test(e.key) && !e.metaKey && !e.ctrlKey) { search.focus(); e.stopPropagation(); }
    });
    search.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'PageDown' || e.key === 'PageUp') { e.preventDefault(); move(NAV[e.key]); } else if (e.key === 'Enter') {
        e.preventDefault();
        if (cursor?.visible) { ui.openType(cursor.type.id); search.select(); }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (search.value) { search.value = ''; filter(''); } else search.blur();
      }
    });
    function filter(query) {
      const terms = normalise(query).split(' ').filter(Boolean);
      for (const item of items) {
        const rank = terms.length ? item.match(terms) : 2;
        item.visible = rank > 0;
        item.el.classList.toggle('ws-hidden', !item.visible);
        item.el.classList.toggle('is-secondary', rank === 1); // matched by description or category only
        const t = terms[0], at = t ? item.type.name.toLowerCase().indexOf(t) : -1;
        if (at < 0) item.name.textContent = item.type.name;
        else item.name.replaceChildren(item.type.name.slice(0, at), h('mark', null, item.type.name.slice(at, at + t.length)), item.type.name.slice(at + t.length));
      }
      for (const g of groups) {
        const n = g.items.filter((i) => i.visible).length;
        g.el.classList.toggle('ws-hidden', !n);
        g.count.textContent = String(n);
      }
      const v = visible();
      empty.classList.toggle('ws-hidden', v.length > 0);
      list.scrollTop = 0;
      keyboard = terms.length > 0;
      if (!terms.length) { setCursor(current, { reveal: false }); if (current) reveal(current, true); return; }
      const t = terms[0];
      setCursor(v.find((i) => i.type.name.toLowerCase().startsWith(t)) || v.find((i) => i.type.name.toLowerCase().includes(t)) || v[0] || null);
    }
    search.addEventListener('input', () => filter(search.value));
    clear.addEventListener('click', () => { search.value = ''; filter(''); search.focus(); });

    const el = h('nav', { class: 'ws-panel ws-browser', 'aria-label': 'World types' },
      h('div', { class: 'ws-panel-head' }, h('span', { class: 'ws-kicker' }, 'World types'), h('span', { class: 'ws-count' }, String(WS.gen.visibleTypes().length)),
        button({ label: 'Collapse type browser', icon: 'chevronLeft', iconOnly: true, variant: 'quiet', onClick: () => ui.setPanel('browser', false) })),
      h('div', { class: 'ws-search' }, icon('search'), search, h('kbd', { class: 'ws-kbd' }, '/'), clear),
      list);

    return {
      el, card, search,
      setCurrent(id, center) {
        if (current) { current.el.removeAttribute('aria-current'); current.el.setAttribute('aria-selected', 'false'); }
        current = byId.get(id) || null;
        if (!current) return;
        current.el.setAttribute('aria-current', 'true');
        current.el.setAttribute('aria-selected', 'true');
        if (!search.value) setCursor(current, { reveal: false });
        reveal(current, center);
      },
      revealCurrent() { if (current) reveal(current, true); },
      /** type ids in display order, honouring the active search filter */
      order: () => visible().map((i) => i.type.id),
      hideCard: () => hover(null),
    };
  }

  // ------------------------------------------------------------------ identity (name, type, seed)
  function createIdentity(ui) {
    const { app } = ui;
    const category = h('span', { class: 'ws-kicker' });
    const name = h('h1', { class: 'ws-id-name' });
    const type = h('p', { class: 'ws-id-type' });
    const desc = h('p', { class: 'ws-id-desc' });
    const seed = h('input', { type: 'text', inputmode: 'numeric', maxlength: '40', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Seed (a number, or any word)', title: 'Seed: type a number or any word, then press Enter' });
    const mini = (iconName, label, onClick) => h('button', { type: 'button', title: label, 'aria-label': label, onclick: onClick }, icon(iconName));
    const commit = () => {
      const raw = seed.value.trim();
      if (!raw) { seed.value = String(app.seed); return; }
      const n = /^\d+$/.test(raw) ? Number(BigInt(raw) % 4294967296n) : WS.core.rng.hashString(raw) >>> 0;
      seed.value = String(n);
      if (n !== app.seed) ui.setSeed(n);
    };
    seed.addEventListener('change', commit);
    seed.addEventListener('focus', () => setTimeout(() => seed.select(), 0));
    seed.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { commit(); seed.blur(); } else if (e.key === 'Escape') { seed.value = String(app.seed); seed.blur(); e.preventDefault(); } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        ui.stepSeed(e.key === 'ArrowUp' ? 1 : -1);
        seed.value = String(app.seed);
      }
    });
    // named starting points inside the type; choosing one starts afresh from it (the seed stays)
    // let go of focus once chosen, or the next shortcut key (R, S, arrows) would pick another look by type-ahead
    const look = h('select', { 'aria-label': 'Look', title: 'Look: a named starting point for this world type. Choosing one clears your other changes; Reset all returns to it.', onchange: (e) => { e.target.blur(); app.setLook(e.target.value); } });
    const lookBox = h('div', { class: 'ws-group-box ws-look ws-hidden' }, h('label', null, h('span', null, 'LOOK'), look));
    let lookType = null;
    const el = h('div', { class: 'ws-identity' },
      h('div', { class: 'ws-id-kicker' }, h('i', { class: 'ws-dot' }), category),
      name, type, desc,
      h('div', { class: 'ws-seedbar' },
        h('div', { class: 'ws-group-box', role: 'group', 'aria-label': 'World type' }, mini('chevronLeft', 'Previous type (Left arrow)', () => ui.stepType(-1)), mini('chevronRight', 'Next type (Right arrow)', () => ui.stepType(1))),
        h('div', { class: 'ws-group-box ws-seed' }, h('label', null, h('span', null, 'SEED'), seed), mini('minus', 'Previous seed ([)', () => ui.stepSeed(-1)), mini('plus', 'Next seed (])', () => ui.stepSeed(1))),
        button({ label: 'Random seed (R)', icon: 'dice', iconOnly: true, variant: 'primary', cls: 'ws-random', onClick: () => ui.randomSeed() })),
      lookBox);
    return {
      el,
      update(spec) {
        if (name.textContent !== spec.name) for (const node of [category, name, type]) { node.classList.remove('is-new'); void node.offsetWidth; node.classList.add('is-new'); } // arrive softly
        category.textContent = spec.category;
        name.textContent = spec.name;
        name.title = spec.name;
        name.classList.toggle('is-long', spec.name.length > 17);
        const size = spec.game?.sizeClass;
        type.replaceChildren(spec.typeName, size ? h('span', null, `  ·  ${size}`) : '');
        desc.textContent = spec.description;
        desc.title = spec.description;
        if (document.activeElement !== seed) seed.value = String(spec.seed); // never overwrite what is being typed
        if (lookType !== spec.typeId) {
          lookType = spec.typeId;
          const options = WS.gen.lookOptions(spec.typeId);
          const option = ([value, label]) => h('option', { value }, label);
          // a short list reads best as it is; a long one is split into its sections
          look.replaceChildren(...(options.length > 12
            ? WS.gen.lookSections(spec.typeId).flatMap((s) => (s.label ? [h('optgroup', { label: s.label }, s.options.map(option))] : s.options.map(option)))
            : options.map(option)));
          lookBox.classList.toggle('ws-hidden', !options.length);
        }
        const chosen = app.overrides.look;
        look.value = [...look.options].some((o) => o.value === chosen) ? chosen : 'default';
      },
    };
  }

  // ------------------------------------------------------------------ star direction pad
  function createSunPad(ui) {
    const { app } = ui;
    const S = 108, R1 = 37, R2 = 51;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = h('canvas', { class: 'ws-sunpad', width: Math.round(S * dpr), height: Math.round(S * dpr), tabindex: '0', role: 'application', 'aria-label': 'Star direction relative to the view. Drag, or use arrow keys. The outer ring is behind the planet.', title: 'Drag to aim the star. Outer ring: behind the planet.' });
    const g = canvas.getContext('2d');
    const N = Math.round(R1 * 2 * dpr);
    const ball = document.createElement('canvas');
    ball.width = ball.height = N;
    const bg = ball.getContext('2d');
    const img = bg.createImageData(N, N);
    let key = '', lastAngle = 0;
    function direction() {
      const cam = app.engine.camera.basis();
      const L = app.engine.sunDirection(app.spec);
      return [v3.dot(L, cam.right), v3.dot(L, cam.up), -v3.dot(L, cam.forward)];
    }
    function draw(force) {
      if (!app.spec) return;
      const [x, y, z] = direction();
      const accent = ui.accent || '#8cc8ff';
      const k = `${x.toFixed(3)} ${y.toFixed(3)} ${z.toFixed(3)} ${accent} ${app.spec.star.temperature}`;
      if (k === key && !force) return;
      key = k;
      const d = img.data;
      for (let j = 0; j < N; j++) {
        for (let i = 0; i < N; i++) {
          const nx = ((i + 0.5) / N) * 2 - 1, ny = 1 - ((j + 0.5) / N) * 2, r2 = nx * nx + ny * ny, q = (j * N + i) * 4;
          const alpha = clamp((1 - Math.sqrt(r2)) * N * 0.5 + 0.5, 0, 1);
          if (alpha <= 0) { d[q + 3] = 0; continue; }
          const nz = Math.sqrt(Math.max(0, 1 - r2));
          const lit = Math.pow(Math.max(0, nx * x + ny * y + nz * z), 0.8);
          const rim = Math.pow(1 - nz, 3) * Math.max(0, nx * x + ny * y + nz * z + 0.35);
          const v = lit * 0.92 + rim * 0.7;
          d[q] = 11 + 206 * v; d[q + 1] = 17 + 217 * v; d[q + 2] = 30 + 218 * v; d[q + 3] = alpha * 255;
        }
      }
      bg.putImageData(img, 0, 0);
      const c = S / 2;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, S, S);
      g.beginPath(); g.arc(c, c, R2, 0, 6.2832); g.fillStyle = 'rgba(1,3,8,0.5)'; g.fill();
      g.setLineDash([1.5, 3.5]); g.lineWidth = 1; g.strokeStyle = 'rgba(150,186,234,0.4)'; g.stroke(); g.setLineDash([]);
      g.drawImage(ball, c - R1, c - R1, R1 * 2, R1 * 2);
      g.beginPath(); g.arc(c, c, R1 + 0.5, 0, 6.2832); g.strokeStyle = 'rgba(150,186,234,0.22)'; g.stroke();
      const m = Math.hypot(x, y);
      if (m > 1e-3) lastAngle = Math.atan2(-y, x);
      const rad = z >= 0 ? m * R1 : R1 + (1 - Math.min(1, m)) * (R2 - R1);
      const sx = c + Math.cos(lastAngle) * rad, sy = c + Math.sin(lastAngle) * rad;
      const star = C.toHex(app.spec.star.color || [1, 0.95, 0.88]);
      const glow = g.createRadialGradient(sx, sy, 0, sx, sy, 11);
      glow.addColorStop(0, star); glow.addColorStop(0.35, star + 'aa'); glow.addColorStop(1, star + '00');
      g.fillStyle = glow; g.beginPath(); g.arc(sx, sy, 11, 0, 6.2832); g.fill();
      g.beginPath(); g.arc(sx, sy, 4.2, 0, 6.2832); g.fillStyle = z >= 0 ? '#fff' : 'rgba(8,12,20,0.9)'; g.fill();
      g.lineWidth = 1.5; g.strokeStyle = accent; g.stroke();
    }
    function aim(x, y, z) {
      const cam = app.engine.camera.basis();
      const w = v3.add(v3.add(v3.scale(cam.right, x), v3.scale(cam.up, y)), v3.scale(cam.forward, -z));
      const dir = v3.normalize(w);
      app.setSetting('sunAzimuth', Math.round((Math.atan2(dir[0], dir[2]) * 1800) / Math.PI) / 10);
      app.setSetting('sunElevation', Math.round(clamp((Math.asin(clamp(dir[1], -1, 1)) * 180) / Math.PI, -89, 89) * 10) / 10);
      draw();
    }
    function pick(e) {
      const r = canvas.getBoundingClientRect();
      const px = ((e.clientX - r.left) / r.width) * S - S / 2, py = ((e.clientY - r.top) / r.height) * S - S / 2;
      const len = Math.hypot(px, py) || 1e-6;
      if (len <= R1) aim(px / R1, -py / R1, Math.sqrt(Math.max(0, 1 - (len / R1) ** 2)));
      else { const m = 1 - clamp((len - R1) / (R2 - R1), 0, 1); aim((px / len) * m, (-py / len) * m, -Math.sqrt(1 - m * m)); }
    }
    canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); pick(e); });
    canvas.addEventListener('pointermove', (e) => { if (canvas.hasPointerCapture(e.pointerId)) pick(e); });
    canvas.addEventListener('keydown', (e) => {
      const turn = { ArrowLeft: [-5, 0], ArrowRight: [5, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[e.key];
      if (!turn) return;
      e.preventDefault();
      const s = app.engine.settings;
      app.setSetting('sunAzimuth', wrap180((s.sunAzimuth ?? app.spec.star.azimuth) + turn[0]));
      app.setSetting('sunElevation', clamp((s.sunElevation ?? app.spec.star.elevation) + turn[1], -89, 89));
    });
    return { el: canvas, draw };
  }

  // ------------------------------------------------------------------ tune tab
  function createTune(ui, panel) {
    const { app } = ui;
    const engine = app.engine;
    const settings = engine.settings;
    const defaults = { exposure: 1, bloom: 1, tonemap: 'agx', renderScale: 1, timeScale: 1, vignette: 1, grain: 0, flare: 1 };
    const set = (k, v) => app.setSetting(k, v);

    const viewButton = (iconName, label, id, title) => button({ label, icon: iconName, title, onClick: () => ui.view(id) });
    const views = h('div', { class: 'ws-views', role: 'group', 'aria-label': 'Camera presets' },
      viewButton('viewOrbit', 'Orbit', 'orbit', 'Default framing (double-click the view)'),
      viewButton('viewClose', 'Close', 'close', 'Low orbit close-up'),
      viewButton('viewPole', 'Pole', 'pole', 'Look down on the north pole'),
      viewButton('viewCrescent', 'Crescent', 'crescent', 'Back-light the world'));

    // star light
    const sunReset = button({ label: 'World default', variant: 'quiet', title: 'Use the star position of this world', onClick: () => { set('sunAzimuth', null); set('sunElevation', null); } });
    const light = section(ui, 'light', 'Star light', { action: sunReset });
    const pad = createSunPad(ui);
    const degrees = (v) => `${Math.round(v)}°`;
    const azimuth = slider({ label: 'Azimuth', min: -180, max: 180, step: 1, origin: 0, value: 0, format: degrees, onInput: (v) => set('sunAzimuth', v), onReset: () => set('sunAzimuth', null) });
    const elevation = slider({ label: 'Elevation', min: -89, max: 89, step: 1, origin: 0, value: 0, format: degrees, onInput: (v) => set('sunElevation', v), onReset: () => set('sunElevation', null) });
    light.body.append(h('div', { class: 'ws-sun' }, pad.el, h('div', { class: 'ws-sun-fields' }, azimuth.el, elevation.el)));

    // world parameters: the schema-driven panel offers each type its own controls
    const world = safe(() => WS.controls.createPanel(ui, panel, { colorField }), null);

    // rendering
    const image = section(ui, 'render', 'Rendering');
    const exposure = slider({ label: 'Exposure', value: 1, origin: 1, toPos: (v) => (Math.log2(v) + 3) / 6, fromPos: (p) => 2 ** (p * 6 - 3), format: (v) => `${Math.log2(v) >= -0.004 ? '+' : ''}${Math.abs(Math.log2(v)) < 0.005 ? '0.00' : Math.log2(v).toFixed(2)} EV`, onInput: (v) => set('exposure', v), onReset: () => set('exposure', 1) });
    const times = (v) => `${v.toFixed(2)}×`;
    const mk = (key, label, max, step = 0.01) => slider({ label, min: 0, max, step, value: 1, format: times, onInput: (v) => set(key, v), onReset: () => set(key, defaults[key]) });
    const bloom = mk('bloom', 'Bloom', 3);
    const tonemap = segmented({ label: 'Tonemapper', options: [{ value: 'agx', label: 'AgX' }, { value: 'aces', label: 'ACES' }, { value: 'neutral', label: 'Neutral' }], value: settings.tonemap, onChange: (v) => set('tonemap', v) });
    const quality = segmented({
      label: 'Quality',
      options: Object.values(WS.render.QUALITY).map((q) => ({ value: q.id, label: q.id === 'medium' ? 'Med' : q.label, title: `${q.label}: ${q.cubeSize}² cube maps. Rebuilds the world.` })),
      value: engine.quality.id,
      onChange: (v) => { if (v !== engine.quality.id) app.setQuality(v); },
    });
    const scale = slider({ label: 'Render scale', min: 0.5, max: 2, step: 0.05, value: 1, origin: 0.5, format: times, hint: 'Internal resolution multiplier (supersampling above 1)', onChange: (v) => set('renderScale', v), onReset: () => set('renderScale', 1) });
    // memory: the worlds kept for a quick return, and what a film may spend on baking its moons (see Engine.stashLimit, GasRenderer.pinWorlds)
    const kept = slider({ label: 'Worlds kept', min: 0, max: 6, step: 1, value: 1, origin: 0, format: (v) => (settings.keptWorlds === null ? `Auto · ${engine.stashLimit()}` : String(Math.round(v))), hint: 'Worlds kept in memory beside the one on screen, so that going back to a body is instant. Auto keeps one at Ultra, two at High, three below, none at Max; a machine with memory to spare can keep more at any tier (about 0.75 GB a world at Ultra).', onChange: (v) => set('keptWorlds', Math.round(v)), onReset: () => set('keptWorlds', null) });
    const filmMemory = slider({ label: 'Film memory', min: 1, max: 32, step: 0.5, value: 4.5, origin: 4.5, format: (v) => `${v.toFixed(1)} GB`, hint: 'What a film may spend on the moon worlds it bakes before it starts, all at once (about 0.75 GB a world at Ultra; a world other than the subject is held to Ultra\'s size at Max). More memory, more moons real together.', onChange: (v) => set('worldMemoryGB', v), onReset: () => set('worldMemoryGB', 4.5) });
    image.body.append(quality.el, scale.el, kept.el, filmMemory.el, exposure.el, bloom.el, tonemap.el);

    // motion
    const motion = section(ui, 'motion', 'Motion');
    const animate = toggle({ label: 'Animate', value: settings.animate, hint: 'Rotation, clouds and effects (Space)', onChange: (v) => set('animate', v) });
    const speed = slider({ label: 'Time speed', value: 1, origin: 1, toPos: (v) => (Math.log10(v) + 1) / 3, fromPos: (p) => 10 ** (p * 3 - 1), format: (v) => `${v < 9.95 ? v.toFixed(1) : Math.round(v)}×`, onInput: (v) => set('timeScale', Math.abs(v - 1) < 0.04 ? 1 : v), onReset: () => set('timeScale', 1) });
    motion.body.append(animate.el, speed.el);

    const lens = section(ui, 'lens', 'Lens');
    const vignette = mk('vignette', 'Vignette', 2);
    const grain = mk('grain', 'Film grain', 2);
    const flare = mk('flare', 'Lens flare', 2);
    lens.body.append(vignette.el, grain.el, flare.el);

    panel.append(views, light.el, ...(world ? [world.el] : []), image.el, motion.el, lens.el);

    function sync() {
      const spec = app.spec;
      if (!spec) return;
      azimuth.set(wrap180(settings.sunAzimuth ?? spec.star.azimuth));
      elevation.set(settings.sunElevation ?? spec.star.elevation);
      azimuth.setModified(settings.sunAzimuth !== null);
      elevation.setModified(settings.sunElevation !== null);
      sunReset.disabled = settings.sunAzimuth === null && settings.sunElevation === null;
      exposure.set(settings.exposure);
      exposure.setModified(Math.abs(settings.exposure - 1) > 0.004);
      for (const [key, f] of Object.entries({ bloom, vignette, grain, flare })) { f.set(settings[key]); f.setModified(Math.abs(settings[key] - defaults[key]) > 1e-4); }
      scale.set(settings.renderScale);
      scale.setModified(settings.renderScale !== 1);
      kept.set(settings.keptWorlds ?? engine.stashLimit());
      kept.setModified(settings.keptWorlds !== null);
      filmMemory.set(settings.worldMemoryGB);
      filmMemory.setModified(Math.abs(settings.worldMemoryGB - 4.5) > 1e-6);
      tonemap.set(settings.tonemap);
      quality.set(engine.quality.id);
      animate.set(settings.animate);
      speed.set(settings.timeScale);
      speed.setModified(settings.timeScale !== 1);
      pad.draw();
    }
    return {
      sync, world,
      refresh() { world?.refresh(); sync(); },
      onSpec(spec, changedWorld) {
        world?.onSpec(spec, changedWorld);
        sync();
      },
      tick: () => pad.draw(),
    };
  }

  // ------------------------------------------------------------------ inspector shell
  function createInspector(ui) {
    const TABS = [['tune', 'Tune', 'sliders', 'T'], ['data', 'Data', 'data', 'I'], ['export', 'Export', 'export', 'E'], ['cinema', 'Cinema', 'film', 'C']];
    const tabs = {}, panels = {};
    const bar = h('div', { class: 'ws-tabs', role: 'tablist', 'aria-label': 'Inspector' });
    for (const [id, label, iconName, key] of TABS) {
      tabs[id] = h('button', { type: 'button', class: 'ws-tab', role: 'tab', id: `ws-tab-${id}`, 'aria-controls': `ws-panel-${id}`, 'aria-selected': 'false', tabindex: '-1', title: `${label} (${key})`, onclick: () => ui.openTab(id) }, icon(iconName), label);
      panels[id] = h('div', { class: 'ws-tabpanel ws-scroll', role: 'tabpanel', id: `ws-panel-${id}`, 'aria-labelledby': `ws-tab-${id}`, hidden: true });
      bar.append(tabs[id]);
    }
    bar.addEventListener('keydown', (e) => {
      const dir = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
      if (!dir) return;
      e.preventDefault();
      const i = TABS.findIndex(([id]) => id === ui.tab);
      const next = TABS[(i + dir + TABS.length) % TABS.length][0];
      ui.openTab(next);
      tabs[next].focus();
    });
    bar.append(button({ label: 'Collapse inspector', icon: 'chevronRight', iconOnly: true, variant: 'quiet', onClick: () => ui.setPanel('inspector', false) }));
    const left = h('span'), right = h('span');
    const status = h('div', { class: 'ws-status', 'aria-hidden': 'true' }, left, right);
    const el = h('aside', { class: 'ws-panel ws-inspector', 'aria-label': 'Inspector' }, bar, Object.values(panels), status);
    return {
      el, panels,
      select(id) {
        for (const [k] of TABS) {
          const on = k === id;
          tabs[k].setAttribute('aria-selected', String(on));
          tabs[k].tabIndex = on ? 0 : -1;
          panels[k].hidden = !on;
        }
      },
      status(a, b) { left.textContent = a; right.textContent = b; },
    };
  }

  // ------------------------------------------------------------------ loading feedback
  function createLoading(ui) {
    const { app } = ui;
    const bar = h('div', { class: 'ws-progress', role: 'progressbar', 'aria-label': 'World generation', 'aria-valuemin': '0', 'aria-valuemax': '100' });
    const text = h('span'), pct = h('em');
    const chip = h('div', { class: 'ws-panel ws-chip', role: 'status' }, h('i', { class: 'ws-spinner' }), text, pct);
    let active = false, target = null, shown = true, timer = 0, last = null;
    const setBar = (p) => { bar.style.transform = `scaleX(${Math.max(0.015, p)})`; bar.setAttribute('aria-valuenow', String(Math.round(p * 100))); };
    function done() {
      if (!active) return;
      active = false;
      clearTimeout(timer);
      chip.classList.remove('is-visible');
      setBar(1);
      bar.classList.remove('is-active');
    }
    function begin(label, delay) {
      active = true;
      text.textContent = label;
      pct.textContent = '';
      bar.classList.add('is-active');
      setBar(0);
      clearTimeout(timer);
      timer = setTimeout(() => chip.classList.add('is-visible'), delay);
    }
    return {
      bar, chip, done,
      get active() { return active; },
      loading(spec) {
        target = spec;
        shown = false;
        const again = !!last && last.typeId === spec.typeId && last.seed === spec.seed;
        chip.classList.toggle('is-boot', !last); // centred only while there is nothing to look at yet
        begin(`${again ? 'Rebuilding' : 'Forging'} ${spec.typeName}`, last ? 240 : 0);
      },
      shown(spec) {
        last = spec;
        if (spec !== target) return;
        shown = true;
        chip.classList.remove('is-boot');
        if (active) text.textContent = `Refining ${spec.typeName}`;
        if (app.engine.instance?.isComplete()) done();
      },
      progress(p) {
        const inst = app.engine.instance;
        if (!active) {
          if (p >= 0.995 || !inst || !app.spec || inst.isComplete()) return;
          shown = true; // a live change that re-bakes in place
          begin(`Refining ${app.spec.typeName}`, 300);
        }
        if (!shown && p >= 0.999) return; // still the previous world
        setBar(p);
        pct.textContent = `${Math.floor(Math.min(1, p) * 100)}%`;
        if (shown && p >= 1) done();
      },
    };
  }

  // ------------------------------------------------------------------ toasts
  function createToasts() {
    const el = h('div', { class: 'ws-toasts', 'aria-live': 'polite' });
    const open = new Map();
    function show({ title, message = '', kind = 'info', detail, timeout, key }) {
      const id = key || `${kind}|${title}|${message}`;
      const existing = open.get(id);
      if (existing && existing.title === title && existing.message === message) { existing.arm(); return existing; }
      existing?.remove(true);
      const duration = timeout ?? (kind === 'error' ? 14000 : 2800);
      let timer = 0;
      const node = h('div', { class: `ws-panel ws-toast ws-toast--${kind}`, role: kind === 'error' ? 'alert' : 'status' },
        icon(kind === 'error' ? 'alert' : kind === 'ok' ? 'check' : 'info'),
        h('div', { class: 'ws-toast-body' }, h('div', { class: 'ws-toast-title' }, title), message ? h('div', { class: 'ws-toast-msg' }, message) : null,
          detail ? h('details', null, h('summary', null, 'Details'), h('pre', null, detail)) : null),
        button({ label: 'Dismiss', icon: 'close', iconOnly: true, variant: 'quiet', onClick: () => remove() }));
      function remove(now) {
        clearTimeout(timer);
        if (open.get(id)?.node === node) open.delete(id);
        if (now) { node.remove(); return; }
        node.classList.add('is-leaving');
        setTimeout(() => node.remove(), 260);
      }
      const arm = () => { clearTimeout(timer); if (duration > 0) timer = setTimeout(remove, duration); };
      node.addEventListener('pointerenter', () => clearTimeout(timer));
      node.addEventListener('pointerleave', arm);
      node.addEventListener('focusin', () => clearTimeout(timer));
      const handle = { node, remove, arm, title, message };
      open.set(id, handle);
      el.append(node);
      while (el.children.length > 4) el.firstElementChild.remove();
      arm();
      return handle;
    }
    return { el, show };
  }

  // ------------------------------------------------------------------ help
  const SHORTCUTS = [[['R'], 'Random seed'], [['←', '→'], 'Previous / next world type'], [['[', ']'], 'Previous / next seed (with a body selected: previous / next body)'], [['G'], 'World atlas'], [['M'], 'Survey map (Shift+M: view, 1–7: layer)'], [['/'], 'Search world types'], [['H'], 'Hide / show the interface'], [['Space'], 'Pause / resume animation'], [['F'], 'Fullscreen'], [['S'], 'Save screenshot'], [['T', 'I', 'E', 'C'], 'Tune, data, export, cinema panels'], [['?'], 'This help'], [['Esc'], 'Close, let go of a selected body, or stop a running pattern or film']];
  function createHelp(onClose) {
    const el = h('div', { class: 'ws-panel ws-help ws-scroll ws-hidden', role: 'dialog', 'aria-label': 'Keyboard shortcuts' },
      h('div', { class: 'ws-help-head' }, h('span', { class: 'ws-kicker' }, 'Controls'), button({ label: 'Close help', icon: 'close', iconOnly: true, variant: 'quiet', onClick: onClose })),
      h('dl', { class: 'ws-keys' }, SHORTCUTS.map(([keys, what]) => [h('dt', null, keys.map((k) => h('kbd', { class: 'ws-kbd' }, k))), h('dd', null, what)])),
      h('p', { class: 'ws-note' }, 'Drag to orbit, scroll or pinch to zoom, double-click to reset the view. Click a moon or a giant to go to it (the swarm and the moons a rocky world has of its own are only selected; click empty space to let go). Double-click a modified parameter name to restore it. In the atlas, R and [ ] change its seed.'));
    return el;
  }

  // ------------------------------------------------------------------ application HUD
  function init(app) {
    if (UI.instance) return UI.instance;
    UI.injectStyles();
    let root = document.getElementById('ui');
    if (!root) { root = h('div', { id: 'ui' }); document.body.appendChild(root); }
    root.replaceChildren();
    const engine = app.engine;

    const prefs = { collapsed: {} };
    try { Object.assign(prefs, JSON.parse(localStorage.getItem(STORE) || '{}')); } catch { /* private mode */ }
    prefs.collapsed = prefs.collapsed || {};
    const narrow = window.matchMedia(NARROW);

    const ui = {
      app, root, prefs, h, icon, button, slider, toggle, segmented, selectField, section, accentFor, typesByCategory, categoryLabel, normalise, matcher,
      open: { browser: false, inspector: false },
      tab: ['tune', 'data', 'export', 'cinema'].includes(prefs.tab) ? prefs.tab : 'tune',
      hidden: false,
      busy: false,
      accent: '#8cc8ff',
      isNarrow: () => narrow.matches,
      save() { try { localStorage.setItem(STORE, JSON.stringify(prefs)); } catch { /* storage unavailable */ } },
      fileName(suffix) { return `worldsmith_${app.type}_${app.seed}${suffix ? '_' + suffix : ''}`; },
    };
    UI.instance = ui;

    const toasts = createToasts();
    ui.toast = toasts.show;
    const browser = createBrowser(ui);
    const identity = createIdentity(ui);
    const inspector = createInspector(ui);
    const loading = createLoading(ui);
    const tune = createTune(ui, inspector.panels.tune);
    ui.tune = tune;                                  // the world panel's groups can be opened from outside (ui.tune.world.reveal), as a selection does
    // a failure in one module costs only its own panel
    const data = safe(() => UI.info?.create(ui), null);
    if (data) inspector.panels.data.append(data.el);
    const exporter = safe(() => UI.export?.createPanel(ui), null);
    if (exporter) inspector.panels.export.append(exporter.el);
    const cinema = safe(() => UI.cinema?.createPanel(ui), null);
    if (cinema) inspector.panels.cinema.append(cinema.el);
    ui.gallery = safe(() => UI.gallery?.create(ui), null) || null;

    // top bar
    const brand = h('div', { class: 'ws-brand' }, (() => { const s = icon('logo'); s.classList.add('ws-brand-mark'); return s; })(), h('span', { class: 'ws-brand-name' }, 'Worldsmith'));
    const atlasBtn = button({ label: 'Atlas', icon: 'grid', title: 'World atlas: every type for this seed (G)', variant: 'quiet', cls: 'ws-btn--labelled', onClick: () => ui.gallery?.open(), attrs: { 'aria-label': 'World atlas' } });
    const shotBtn = button({ label: 'Save screenshot (S)', icon: 'camera', iconOnly: true, variant: 'quiet', onClick: () => ui.screenshot() });
    const musicBtn = button({ label: 'Music on / off', icon: 'music', iconOnly: true, variant: 'quiet', cls: 'ws-btn--toggle', onClick: () => ui.cinemaApi?.toggleMusic(), attrs: { 'aria-pressed': 'false' } });
    if (WS.audio?.supported) WS.audio.on('change', () => musicBtn.setAttribute('aria-pressed', String(!!WS.audio.state.playing)));
    else musicBtn.classList.add('ws-hidden');
    const fullBtn = button({ label: 'Fullscreen (F)', icon: 'expand', iconOnly: true, variant: 'quiet', cls: 'ws-opt', onClick: () => ui.toggleFullscreen() });
    const hideBtn = button({ label: 'Hide interface (H)', icon: 'eyeOff', iconOnly: true, variant: 'quiet', onClick: () => ui.setHidden(true) });
    const helpBtn = button({ label: 'Keyboard shortcuts (?)', icon: 'help', iconOnly: true, variant: 'quiet', cls: 'ws-btn--toggle', onClick: () => ui.toggleHelp(), attrs: { 'aria-expanded': 'false' } });
    const toolbar = h('div', { class: 'ws-panel ws-toolbar', role: 'toolbar', 'aria-label': 'View' }, atlasBtn, h('span', { class: 'ws-sep' }), shotBtn, musicBtn, fullBtn, hideBtn, helpBtn);
    if (!ui.gallery) atlasBtn.disabled = true;

    const railLeft = h('div', { class: 'ws-panel ws-rail ws-rail-left' },
      button({ label: 'World types', icon: 'list', iconOnly: true, variant: 'quiet', onClick: () => { ui.setPanel('browser', true); browser.revealCurrent(); } }),
      button({ label: 'Search world types (/)', icon: 'search', iconOnly: true, variant: 'quiet', onClick: () => ui.focusSearch() }));
    const railRight = h('div', { class: 'ws-panel ws-rail ws-rail-right' },
      button({ label: 'Tune (T)', icon: 'sliders', iconOnly: true, variant: 'quiet', onClick: () => ui.openTab('tune') }),
      button({ label: 'Data (I)', icon: 'data', iconOnly: true, variant: 'quiet', onClick: () => ui.openTab('data') }),
      button({ label: 'Export (E)', icon: 'export', iconOnly: true, variant: 'quiet', onClick: () => ui.openTab('export') }),
      button({ label: 'Cinema (C)', icon: 'film', iconOnly: true, variant: 'quiet', onClick: () => ui.openTab('cinema') }));

    const help = createHelp(() => ui.toggleHelp(false));
    const leftcol = h('div', { class: 'ws-leftcol' }, browser.el, identity.el);
    const restore = button({ label: 'Show interface', icon: 'eye', cls: 'ws-restore', onClick: () => ui.setHidden(false) });

    root.append(loading.bar, brand, toolbar, leftcol, inspector.el, railLeft, railRight, browser.card, loading.chip, help, toasts.el, restore);
    if (ui.gallery) root.append(ui.gallery.el);

    // ---------------- actions
    ui.setPanel = (which, open, { persist = true } = {}) => {
      if (open && narrow.matches) ui.setPanel(which === 'browser' ? 'inspector' : 'browser', false, { persist: false });
      ui.open[which] = open;
      root.classList.toggle(`${which}-open`, open);
      (which === 'browser' ? browser.el : inspector.el).inert = !open;
      if (!open) browser.hideCard();
      if (persist && !narrow.matches) { prefs[which] = open; ui.save(); }
      if (which === 'inspector' && open) refreshVisibleTab();
    };
    ui.openTab = (id) => {
      ui.tab = id;
      prefs.tab = id;
      ui.save();
      inspector.select(id);
      if (!ui.open.inspector) ui.setPanel('inspector', true);
      else refreshVisibleTab();
      if (ui.hidden) ui.setHidden(false);
    };
    function refreshVisibleTab() {
      if (!app.spec) return;
      if (ui.tab === 'tune') tune.refresh();
      else if (ui.tab === 'data') data?.update(app.spec);
      else if (ui.tab === 'cinema') cinema?.refresh();
      else exporter?.refresh();
    }
    ui.openType = (id) => {
      if (ui.busy) return;
      if (id !== app.type || Object.keys(app.overrides).length) app.setType(id);
      if (narrow.matches) ui.setPanel('browser', false);
    };
    ui.stepType = (step) => {
      if (ui.busy) return;
      let list = browser.order();
      if (!list.length) list = typesByCategory().flatMap(([, t]) => t.map((x) => x.id));
      let i = list.indexOf(app.type);
      i = i < 0 ? (step > 0 ? 0 : list.length - 1) : (i + step + list.length) % list.length;
      app.setType(list[i]);
    };
    ui.setSeed = (n) => { if (!ui.busy) app.setSeed(n); };
    ui.stepSeed = (d) => ui.setSeed((app.seed + d) >>> 0);
    ui.randomSeed = () => { if (!ui.busy) app.randomize(); };
    ui.focusSearch = () => {
      if (ui.hidden) ui.setHidden(false);
      ui.setPanel('browser', true);
      browser.search.focus();
      browser.search.select();
    };
    ui.view = (id) => {
      const cam = engine.camera, c = cam.config;
      const wrapYaw = () => { const turn = Math.PI * 2; cam.state.yaw -= Math.round((cam.state.yaw - c.yaw) / turn) * turn; cam.goal.yaw -= Math.round((cam.goal.yaw - c.yaw) / turn) * turn; };
      const altitude = c.distance - c.surfaceRadius;
      wrapYaw();
      if (id === 'orbit') cam.reset();
      else if (id === 'close') cam.goal.distance = clamp(c.surfaceRadius + altitude * 0.17, c.minDistance, c.maxDistance);
      else if (id === 'pole') { cam.goal.pitch = (76 * Math.PI) / 180; cam.goal.distance = c.distance; } else if (id === 'crescent') {
        cam.reset();
        app.setSetting('sunAzimuth', wrap180((c.yaw * 180) / Math.PI + 148));
        app.setSetting('sunElevation', 8);
      }
      cam.moved = true;
    };
    ui.toggleHelp = (force) => {
      const show = force ?? help.classList.contains('ws-hidden');
      help.classList.toggle('ws-hidden', !show);
      helpBtn.setAttribute('aria-expanded', String(show));
    };
    let restoreTimer = 0;
    const flashRestore = () => {
      if (ui.cinemaApi?.rendering) return;                 // an offline render keeps the interface away until it is done
      restore.classList.add('is-visible');
      clearTimeout(restoreTimer);
      restoreTimer = setTimeout(() => restore.classList.remove('is-visible'), 2600);
    };
    ui.setHidden = (hidden) => {
      if (!hidden && ui.cinemaApi?.rendering) return;
      ui.hidden = hidden;
      root.classList.toggle('ui-hidden', hidden);
      browser.hideCard();
      if (hidden) { if (root.contains(document.activeElement)) document.activeElement.blur(); ui.toggleHelp(false); flashRestore(); } else restore.classList.remove('is-visible');
    };
    window.addEventListener('pointermove', () => { if (ui.hidden) flashRestore(); }, { passive: true });
    window.addEventListener('pointerdown', () => { if (ui.hidden) flashRestore(); }, { passive: true });
    ui.toggleFullscreen = () => {
      const fail = () => ui.toast({ kind: 'error', title: 'Fullscreen is not available here' });
      if (document.fullscreenElement) document.exitFullscreen().catch(fail);
      else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(fail);
      else fail();
    };
    document.addEventListener('fullscreenchange', () => fullBtn.replaceChildren(icon(document.fullscreenElement ? 'shrink' : 'expand')));
    ui.flash = () => { const f = h('div', { class: 'ws-flash' }); root.append(f); setTimeout(() => f.remove(), 500); };
    let shooting = false;
    ui.screenshot = async () => {
      if (ui.busy || shooting || !engine.instance) return;
      shooting = true;
      try {
        const blob = await app.screenshot({ hud: prefs.shotHud ? 'full' : undefined, hudStyle: prefs.hudStyle });
        const name = `${ui.fileName(`${engine.targets.width}x${engine.targets.height}`)}.png`;
        UI.export.save(blob, name);
        ui.flash();
        ui.toast({ kind: 'ok', title: 'Screenshot saved', message: name });
      } catch (e) {
        WS.reportError('screenshot', e);
        ui.toast({ kind: 'error', title: 'Screenshot failed', message: String(e.message || e) });
      } finally { shooting = false; }
    };

    // the survey map adds its own toolbar button, panel and keys (its key handler runs before the one below)
    ui.survey = safe(() => UI.surveymap?.create(ui), null) || null;
    // clicking a body of the world selects it (ui/pick.js, ui/selection.js); its [ and ] keys run before the ones below
    ui.selection = safe(() => UI.selection?.create(ui), null) || null;

    // ---------------- keyboard
    const closeTop = () => {
      if (app.cinema?.active || app.cinema?.preparing) { app.cinema.stop('escape'); return true; } // a running pattern or film ends first
      if (ui.modal) { ui.modal.close(); return true; }
      if (ui.gallery?.isOpen()) { ui.gallery.close(); return true; }
      if (!help.classList.contains('ws-hidden')) { ui.toggleHelp(false); return true; }
      if (ui.hidden) { ui.setHidden(false); return true; }
      if (app.selection) { app.select(null); return true; }              // a selected body is let go before the panels are put away
      if (narrow.matches && (ui.open.browser || ui.open.inspector)) { ui.setPanel('browser', false); ui.setPanel('inspector', false); return true; }
      return false;
    };
    let lastRepeat = 0;
    window.addEventListener('keydown', (e) => {
      if (e.defaultPrevented) return;
      const t = e.target instanceof Element ? e.target : document.body;
      const typing = t.isContentEditable || t.matches('textarea, select, input:not([type="range"]):not([type="checkbox"]):not([type="color"])');
      if (e.key === 'Escape') {
        if (closeTop()) e.preventDefault();
        else if (t !== document.body) t.blur?.();
        return;
      }
      if (UI.chorded(e) || typing || ui.busy || ui.modal) return;
      if (t.matches('input[type="range"]') && /^(Arrow|Home|End|Page)/.test(e.key)) return;
      const key = e.code === 'Space' ? 'space' : e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (ui.gallery?.isOpen()) { // the atlas keeps its own seed
        if (key === 'g') ui.gallery.close();
        else if (key === 'r' && !e.repeat) ui.gallery.reseed();
        else if (key === '[' || key === ']') ui.gallery.reseed(key === '[' ? -1 : 1);
        else return;
        e.preventDefault();
        return;
      }
      if (e.repeat) {
        if (!['ArrowLeft', 'ArrowRight', '[', ']'].includes(key) || performance.now() - lastRepeat < 160) return;
        lastRepeat = performance.now();
      }
      switch (key) {
        case 'r': ui.randomSeed(); break;
        case 'ArrowLeft': ui.stepType(-1); break;
        case 'ArrowRight': ui.stepType(1); break;
        case '[': ui.stepSeed(-1); break;
        case ']': ui.stepSeed(1); break;
        case 'g': ui.gallery?.open(); break;
        case 'h': ui.setHidden(!ui.hidden); break;
        case 'space':
          if (t.matches('button, summary, a[href], input[type="checkbox"], input[type="color"]')) return;
          app.setSetting('animate', !engine.settings.animate);
          ui.toast({ title: engine.settings.animate ? 'Animation running' : 'Animation paused', timeout: 1200, key: 'animate' });
          break;
        case 'f': ui.toggleFullscreen(); break;
        case 's': ui.screenshot(); break;
        case 'e': ui.openTab('export'); break;
        case 't': ui.openTab('tune'); break;
        case 'i': ui.openTab('data'); break;
        case 'c': ui.openTab('cinema'); break;
        case '?': ui.toggleHelp(); break;
        case '/': ui.focusSearch(); break;
        default: return;
      }
      e.preventDefault();
    });
    // mouse clicks on buttons must not steal focus, so single-key shortcuts keep working afterwards
    root.addEventListener('mousedown', (e) => {
      if (!(e.target instanceof Element) || !e.target.closest('button, .ws-btn')) return;
      const a = document.activeElement;
      if (a && a !== document.body && root.contains(a)) a.blur();
      e.preventDefault();
    });
    document.addEventListener('pointerdown', (e) => {
      if (!help.classList.contains('ws-hidden') && !help.contains(e.target) && !helpBtn.contains(e.target)) ui.toggleHelp(false);
    });

    // ---------------- framing
    /** ease a standard globe framing back so the world sits between the open panels instead of underneath them */
    function fitCamera(spec) {
      const cam = engine.camera, c = cam.config;
      // only single globes with a standard orbit framing; megastructures and debris scenes compose their own shots
      const globe = ['terrestrial', 'gas', 'shrouded'].includes(spec.family) && Math.abs(c.surfaceRadius - 1) < 0.1 && c.distance > 2.6 && c.distance < 5 && c.fov > 24 && c.fov < 46;
      if (!globe || ui.hidden) return;
      const H = window.innerHeight, W = window.innerWidth;
      const taken = (open, panel) => (open && !narrow.matches ? panel.offsetWidth + 22 : 0);
      const portrait = W < H; // camera defaults are composed for landscape screens
      const room = portrait ? Math.min(H * 0.8, W * 0.94)
        : Math.min(H * 0.91, Math.max(H * 0.62, W - taken(ui.open.browser, browser.el) - taken(ui.open.inspector, inspector.el)));
      const half = Math.tan((c.fov * Math.PI) / 360);
      if (H * Math.tan(Math.asin(c.surfaceRadius / c.distance)) / half <= room) return;
      const distance = Math.min(c.maxDistance, c.distance * (portrait ? 2.5 : 1.22), c.surfaceRadius / Math.sin(Math.atan((room / H) * half)));
      const untouched = Math.abs(cam.goal.distance - c.distance) < 1e-6;
      c.distance = distance;
      if (untouched) cam.place({ distance });
    }

    // ---------------- application and engine events
    let shownKey = '', keepLight = false;
    function onSpec(spec) {
      const key = `${spec.typeId}|${spec.seed}|${spec.look || ''}`; // a new look is a fresh start too
      const changed = key !== shownKey;
      const first = shownKey === '';
      const typeChanged = shownKey.split('|')[0] !== spec.typeId;
      shownKey = key;
      identity.update(spec);
      if (typeChanged) {
        // each world composes its own lighting: a star position set by hand stays with the type it was made for
        const s = engine.settings;
        if (!first && !keepLight && (s.sunAzimuth !== null || s.sunElevation !== null)) { s.sunAzimuth = null; s.sunElevation = null; engine.invalidate(); }
        browser.setCurrent(spec.typeId, first);
        ui.accent = accentFor(WS.gen.type(spec.typeId)?.swatch || '#8cc8ff');
        root.style.setProperty('--ws-accent', ui.accent);
      }
      tune.onSpec(spec, changed);
      if (ui.tab === 'data' && ui.open.inspector) data?.update(spec);
      exporter?.update(spec);
      document.title = `${spec.name} · Worldsmith`;
    }
    app.on('spec', onSpec);
    app.on('settings', () => tune.sync());
    engine.on('loading', (spec) => { loading.loading(spec); exporter?.refresh(); });
    engine.on('shown', (spec) => { fitCamera(spec); loading.shown(spec); tune.refresh(); exporter?.refresh(); if (ui.tab === 'cinema' && ui.open.inspector) cinema?.refresh(); });
    engine.on('progress', (p) => { loading.progress(p); if (p >= 1) tune.refresh(); }); // controls may appear with the full bake
    engine.on('settled', () => { loading.done(); tune.refresh(); exporter?.refresh(); });
    engine.on('error', (e, phase) => {
      loading.done();
      if (phase === 'context') return;     // the page says this one itself, over everything (main.js)
      const text = String(e?.message || e);
      const name = app.spec?.typeName || 'this world';
      ui.toast({ kind: 'error', title: phase === 'render' ? `Rendering ${name} failed` : phase === 'update' ? `Generating ${name} failed` : `Could not build ${name}`, message: text.split('\n')[0].slice(0, 200), detail: e?.stack || text, key: `engine|${text.slice(0, 120)}`, timeout: engine.instance ? undefined : 0 });
    });
    window.addEventListener('hashchange', () => {
      const p = new URLSearchParams(location.hash.replace(/^#/, ''));
      if (!p.get('type') || ui.busy) return;
      let o = {};
      try { o = JSON.parse(p.get('o') || '{}'); } catch { ui.toast({ kind: 'error', title: 'The link contains unreadable overrides' }); }
      o = WS.controls?.sanitize ? WS.controls.sanitize(o) : {}; // a pasted link is as untrusted as one opened at start
      const num = (k) => (p.get(k) && Number.isFinite(+p.get(k)) ? +p.get(k) : undefined);
      engine.settings.sunAzimuth = num('az') ?? null;
      engine.settings.sunElevation = num('el') ?? null;
      if (num('exposure') !== undefined) engine.settings.exposure = num('exposure');
      const view = {};
      if (num('yaw') !== undefined) view.yaw = (num('yaw') * Math.PI) / 180;
      if (num('pitch') !== undefined) view.pitch = (num('pitch') * Math.PI) / 180;
      if (num('dist') !== undefined) view.distance = num('dist');
      if (num('fov') !== undefined) view.fov = num('fov');
      if (Object.keys(view).length) { const off = engine.on('shown', () => { off(); engine.camera.place(view); }); }
      keepLight = true; // the link states its own lighting
      app.show(p.get('type'), num('seed') ?? app.seed, o);
      keepLight = false;
      app.emit('settings', engine.settings);
    });

    // ---------------- layout
    function applyLayout(initial) {
      root.classList.toggle('is-narrow', narrow.matches);
      root.classList.toggle('is-compact', window.innerWidth < 620);
      if (!initial) return;
      const w = window.innerWidth, margin = (w - window.innerHeight) / 2;
      const roomy = w >= 1100 && margin >= 230;
      ui.setPanel('browser', !narrow.matches && (prefs.browser ?? roomy), { persist: false });
      ui.setPanel('inspector', !narrow.matches && (prefs.inspector ?? (roomy || w >= 1180)), { persist: false });
    }
    narrow.addEventListener('change', () => { applyLayout(true); browser.revealCurrent(); });
    window.addEventListener('resize', () => { applyLayout(false); browser.hideCard(); });
    inspector.select(ui.tab);
    applyLayout(true);

    // ---------------- periodic: status line, sun pad, export readiness
    let lastStatus = 0, wasComplete = false;
    const pulse = (now) => {
      requestAnimationFrame(pulse);
      if (ui.hidden || !ui.open.inspector) return;
      if (ui.tab === 'tune') tune.tick();
      else if (ui.tab === 'cinema') cinema?.tick(now);
      if (now - lastStatus < 400) return;
      lastStatus = now;
      if (ui.tab === 'export' && !ui.busy) exporter?.tick();
      const t = engine.targets;
      if (!t) return;
      const complete = !!engine.instance?.isComplete() && !engine.pending;
      if (complete !== wasComplete) { wasComplete = complete; exporter?.refresh(); }
      const moving = engine.settings.animate && !engine.frozen;
      const aa = engine.quality.aaFrames;
      const state = ui.busy ? 'exporting' : !complete ? 'generating' : moving ? `${Math.round(engine.fps)} fps` : engine.accum >= aa ? `still · ${aa}× AA` : `AA ${engine.accum}/${aa}`;
      inspector.status(`${engine.quality.label} · ${t.width} × ${t.height}`, state);
    };
    requestAnimationFrame(pulse);

    if (app.spec) { onSpec(app.spec); if (engine.instance) tune.refresh(); }
    ui.browser = browser;
    return ui;
  }

  UI.init = init;
  UI.h = h;
})();
