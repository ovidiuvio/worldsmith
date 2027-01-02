// Cinema tab: observation patterns (WS.cinema), recording a pattern as a film, and the music (WS.audio).
// Registered as WS.ui.cinema.createPanel(ui) and mounted by ui.js; the Export tab's Video section carries a small music
// chooser built by musicField() below, so a plain recording can have a score too.
(function () {
  'use strict';
  const WS = window.WS;
  const UI = WS.ui;

  const CSS = `
.ws-lists { display: flex; flex-direction: column; border: 1px solid var(--ws-line); border-radius: 5px; overflow: hidden; }
.ws-row-pick { position: relative; display: flex; flex-direction: column; gap: 1px; width: 100%; padding: 7px 10px 7px 13px; text-align: left; background: rgba(8, 12, 21, 0.5); transition: background-color 0.12s; }
.ws-row-pick + .ws-row-pick { border-top: 1px solid var(--ws-line); }
#ui .ws-row-pick:hover { background: var(--ws-wash); }
#ui .ws-row-pick[aria-checked="true"] { background: var(--ws-accent-wash); }
.ws-row-pick[aria-checked="true"]::before { content: ""; position: absolute; left: 0; top: 6px; bottom: 6px; width: 2px; border-radius: 2px; background: var(--ws-accent); box-shadow: 0 0 8px var(--ws-accent); }
.ws-row-pick:disabled { opacity: 0.4; }
.ws-pick-head { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.ws-pick-name { flex: 1; min-width: 0; font-size: 12.5px; font-weight: 550; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ws-pick-meta { flex: none; font: 500 10.5px/1.3 var(--ws-mono); color: var(--ws-ink-3); font-variant-numeric: tabular-nums; }
.ws-pick-mood { font-size: 11px; color: var(--ws-ink-3); line-height: 1.4; }
.ws-pick-group { padding: 8px 13px 5px; font-size: 9.5px; font-weight: 650; letter-spacing: 0.17em; text-transform: uppercase; color: var(--ws-ink-3); background: rgba(8, 12, 21, 0.78); border-top: 1px solid var(--ws-line); }
.ws-lists > .ws-pick-group:first-child { border-top: 0; }
.ws-pick-blurb { display: none; margin-top: 3px; font-size: 11.5px; line-height: 1.5; color: var(--ws-ink-2); }
.ws-row-pick[aria-checked="true"] .ws-pick-blurb { display: block; }
.ws-now { display: flex; flex-direction: column; gap: 6px; }
.ws-now .ws-meta-line span:first-child { color: var(--ws-ink-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.ws-level { position: relative; height: 4px; border-radius: 2px; background: rgba(150, 186, 234, 0.18); overflow: hidden; }
.ws-level i { display: block; height: 100%; width: 100%; transform-origin: 0 50%; transform: scaleX(0); background: var(--ws-accent); }
.ws-credit-field { display: flex; flex-direction: column; gap: 5px; }
.ws-credit-field > span { font-size: 11.5px; color: var(--ws-ink-2); }
.ws-credit-field input, .ws-credit-field textarea { width: 100%; box-sizing: border-box; padding: 7px 9px; border-radius: 5px; border: 1px solid var(--ws-line-2); background: rgba(8, 12, 21, 0.6); color: var(--ws-ink); font: inherit; font-size: 12.5px; line-height: 1.45; }
.ws-credit-field textarea { min-height: 66px; resize: vertical; }
.ws-credit-field input::placeholder, .ws-credit-field textarea::placeholder { color: var(--ws-ink-3); }
.ws-credit-field input:focus-visible, .ws-credit-field textarea:focus-visible { outline: 2px solid var(--ws-accent); outline-offset: 1px; }
.ws-credit-fields.ws-off { opacity: 0.45; }
.ws-filmhud { position: absolute; z-index: 8; left: 50%; bottom: 16px; transform: translateX(-50%); display: flex; align-items: center; gap: 11px; padding: 7px 15px 7px 12px; border: 1px solid var(--ws-line-2); border-radius: 999px; background: rgba(8, 12, 20, 0.78); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); font: 600 11px/1.2 var(--ws-mono); letter-spacing: 0.04em; color: var(--ws-ink); font-variant-numeric: tabular-nums; pointer-events: none; white-space: nowrap; }
.ws-filmhud i { width: 9px; height: 9px; flex: none; border-radius: 50%; background: #ee4b50; box-shadow: 0 0 10px #ee4b50; animation: ws-rec 1.4s ease-in-out infinite; }
.ws-filmhud span:last-child { color: var(--ws-ink-3); }
.ws-filmhud button { pointer-events: auto; padding: 3px 10px; border-radius: 999px; border: 1px solid var(--ws-line-2); background: rgba(150, 186, 234, 0.1); color: var(--ws-ink); font: 600 10.5px/1.2 var(--ws-mono); letter-spacing: 0.06em; }
.ws-filmhud button:hover { background: rgba(150, 186, 234, 0.2); }
.ws-filmhud:not(.ws-render) button { display: none; }
.ws-filmhud.ws-render i { background: var(--ws-accent); box-shadow: 0 0 10px var(--ws-accent); animation: none; }
@keyframes ws-rec { 50% { opacity: 0.25; } }
/* four tabs share the inspector's width: labels only */
#ui .ws-tabs .ws-tab .ws-ico { display: none; }
#ui .ws-tabs .ws-tab { letter-spacing: 0.12em; padding: 0 2px; }
/* a track the user added: its row, with the button that removes it */
.ws-own-row { position: relative; display: grid; }
.ws-own-row + .ws-own-row { border-top: 1px solid var(--ws-line); }
.ws-own-row .ws-pick-head { padding-right: 28px; }
.ws-own-row .ws-own-remove { position: absolute; top: 5px; right: 5px; width: 24px; height: 24px; min-height: 0; padding: 0; }
/* the part of a recorded track that plays */
.ws-cut { display: flex; flex-direction: column; gap: 8px; padding: 10px 11px; border: 1px solid var(--ws-line); border-radius: 5px; background: rgba(8, 12, 21, 0.4); }
.ws-cut .ws-meta-line span:last-child { color: var(--ws-accent); }
`;
  let styled = null;
  const injectStyles = () => {
    if (styled && styled.isConnected) return;
    styled = document.createElement('style');
    styled.id = 'ws-cinema-styles';
    styled.textContent = CSS;
    document.head.appendChild(styled);
  };

  const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const bytes = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

  /** options of every music selection: Off, Auto and the tracks */
  function musicOptions() {
    const audio = WS.audio;
    return [{ id: 'off', name: 'Off', mood: 'No music' }, { id: 'auto', name: 'Auto', mood: 'Fits the world on screen' }, ...(audio?.tracks || [])];
  }
  const trackName = (id) => musicOptions().find((t) => t.id === id)?.name || id;
  function musicLabel() {
    const s = WS.audio?.state;
    if (!s) return 'Off';
    return s.track === 'auto' ? `Auto · ${s.resolved ? trackName(s.resolved) : 'the world'}` : trackName(s.track);
  }

  /** add the user's own audio files (the Add music button, or files dropped on the page) and select the first of them */
  async function addMusic(ui, files) {
    const audio = WS.audio, list = Array.from(files || []);
    if (!audio?.supported || !audio.own || !list.length) return;
    // measuring a track takes the main thread in slices: a video being recorded, or an export, would lose frames to it
    if (ui.app.engine.recording || ui.busy) { ui.toast({ title: 'Add your music when the recording or export is done', key: 'music-add' }); return; }
    const many = (n, one) => (n === 1 ? one : `${n} tracks`);
    ui.toast({ title: 'Adding your music\u2026', timeout: 60000, key: 'music-add' });
    const { added, known, failed, unsaved } = await audio.own.add(list);
    const pick = added[0] || known[0];
    if (pick && !ui.app.engine.recording && !ui.busy) audio.select(pick);   // never change the music of a film that started meanwhile
    const title = added.length ? `Added ${many(added.length, trackName(added[0]))}` : known.length ? 'Already in your music' : 'Nothing was added';
    const notes = [
      !added.length ? null : unsaved.length ? 'This browser would not store it, so it lasts until the page is closed.' : 'Kept in this browser, so it is still here after a reload.',
      ...failed.map((f) => `${f.name}: ${f.reason}.`),
    ].filter(Boolean);
    ui.toast({ kind: failed.length || unsaved.length ? 'error' : 'ok', title, message: notes.join(' ') || undefined, timeout: failed.length || unsaved.length ? 9000 : 4000, key: 'music-add' });
  }

  /** a chooser for the Export tab: the same selection as the Cinema tab's music list */
  function musicField(ui) {
    const audio = WS.audio;
    const optionsNow = () => musicOptions().map((t) => ({ value: t.id, label: t.id === 'auto' ? 'Auto (fits the world)' : t.name }));
    const options = optionsNow();
    const field = ui.selectField({ label: 'Music', options, value: audio?.state?.track || 'off', onChange: (v) => audio?.select(v) });
    const select = field.el.querySelector('select');
    audio?.on?.('change', () => {
      const next = optionsNow();
      if (next.map((o) => o.value).join() !== options.map((o) => o.value).join()) {   // tracks were added or removed
        options.splice(0, options.length, ...next);
        select.replaceChildren(...options.map((o, i) => ui.h('option', { value: String(i) }, o.label)));
      }
      field.set(audio.state.track);
    });
    if (!audio?.supported) field.el.classList.add('ws-hidden');
    return field;
  }

  function createPanel(ui) {
    injectStyles();
    const { app, h } = ui;
    const engine = app.engine;
    const director = app.cinema;
    const audio = WS.audio;
    const prefs = (ui.prefs.cinema = { pattern: 'grand', pace: 1, loop: false, hide: true, fit: true, hud: 'full', sharp: true, credits: true, creator: '', info: '', samples: 8, shutter: 0.5, renderFormat: 'h264', ...(ui.prefs.cinema || {}) });
    let rendering = false; // an offline render is running
    const styles = WS.render?.Hud?.STYLES || [];
    const hudStyle = () => (styles.some((x) => x.id === ui.prefs.hudStyle) ? ui.prefs.hudStyle : styles[0]?.id || 'survey');
    if (director) { director.pattern = prefs.pattern; director.pace = prefs.pace; director.loop = prefs.loop; director.hud = prefs.hud; director.hudStyle = hudStyle(); }
    const save = () => { ui.prefs.cinema = prefs; ui.save(); };
    /** the end card the viewer asked for: WORLDSMITH, then the creator and any extra lines when they are set */
    const creditsOf = () => ({ enabled: prefs.credits, creator: prefs.creator, info: prefs.info });
    if (director) director.credits = creditsOf();
    const el = h('div', { class: 'ws-cinema' });
    if (!director) { el.append(h('p', { class: 'ws-note' }, 'The cinematic director is not available in this build.')); return { el, refresh() {}, update() {}, tick() {} }; }

    // ---------------------------------------------------------------- fitting a film to recorded music
    // A track of your own has a length and an ending of its own. Fitted, the pattern (and its closing fade) lasts as long as the
    // track, so the intro plays under the arrival and the ending under the departure.
    const tail = () => director.tail('film', creditsOf()); // the closing fade, or the end credits as well
    function fitTrack() {
      const s = audio?.state;
      const id = s && (s.track === 'auto' ? s.resolved : s.track);
      const t = id && audio.tracks.find((x) => x.id === id);
      return t && t.file && t.seconds > 0 ? t : null;
    }
    /** the pace a pattern is played and filmed at: the viewer's, or the one that makes it as long as the music */
    function paceFor(id) {
      const t = prefs.fit ? fitTrack() : null;
      if (!t) return prefs.pace;
      const base = director.describe(id, 1)?.seconds;
      return base ? Math.min(1.8, Math.max(0.6, (t.seconds - tail()) / base)) : prefs.pace;
    }

    // ---------------------------------------------------------------- patterns
    const patterns = ui.section(ui, 'cinema:patterns', 'Observation pattern');
    const list = h('div', { class: 'ws-lists', role: 'radiogroup', 'aria-label': 'Observation pattern' });
    const paceSeg = ui.segmented({
      label: 'Pace',
      options: [{ value: 0.75, label: 'Brisk', title: 'Shots 25 % shorter' }, { value: 1, label: 'Steady' }, { value: 1.5, label: 'Slow', title: 'Shots 50 % longer' }],
      value: prefs.pace, onChange: (v) => { prefs.pace = v; director.pace = v; save(); buildList(); },
    });
    const hudSeg = ui.segmented({
      label: 'HUD in the picture',
      options: [{ value: 'off', label: 'Off' }, { value: 'title', label: 'Title', title: 'The name and type of the world as a title card at the start' }, { value: 'full', label: 'Full', title: 'Name, type, data and live telemetry' }],
      value: prefs.hud, onChange: (v) => { prefs.hud = v; director.hud = v; save(); },
    });
    if (!engine.hud) hudSeg.el.classList.add('ws-hidden'); // an older build without the HUD module
    const styleField = ui.selectField({
      label: 'HUD style', options: styles.map((x) => ({ value: x.id, label: x.name })), value: hudStyle(),
      onChange: (v) => { ui.prefs.hudStyle = v; ui.save(); director.hudStyle = v; },
    });
    if (!engine.hud || styles.length < 2) styleField.el.classList.add('ws-hidden');
    const fitToggle = ui.toggle({ label: 'Fit the film to the music', value: prefs.fit, hint: 'Set the pace so the pattern ends when your track does', onChange: (v) => { prefs.fit = v; save(); built = ''; refresh(); } });
    const loopToggle = ui.toggle({ label: 'Loop', value: prefs.loop, hint: 'Repeat the pattern, each time as a new take', onChange: (v) => { prefs.loop = v; director.loop = v; save(); } });
    const sharpToggle = ui.toggle({
      label: 'Full resolution frames', value: prefs.sharp,
      hint: 'Draw every frame at the full size and quality of the view, however fast the camera moves. A slower GPU then shows fewer frames per second instead of a softer picture. Off lets the engine draw softer frames to hold 60 fps.',
      onChange: (v) => { prefs.sharp = v; save(); filmTick(); },
    });
    const hideToggle = ui.toggle({ label: 'Hide the interface while it plays', value: prefs.hide, onChange: (v) => { prefs.hide = v; save(); } });
    const playButton = ui.button({ label: 'Play', icon: 'play', variant: 'primary', cls: 'ws-btn--block', onClick: () => togglePlay() });
    const nowName = h('span'), nowTime = h('span'), nowDraw = h('span'), nowFps = h('span');
    const fill = h('i');
    fill.style.transform = 'scaleX(0)';
    const progress = h('div', { class: 'ws-meter', role: 'progressbar', 'aria-label': 'Pattern progress' }, fill);
    const now = h('div', { class: 'ws-now ws-hidden' }, h('div', { class: 'ws-meta-line' }, nowName, nowTime), progress, h('div', { class: 'ws-meta-line' }, nowDraw, nowFps));
    patterns.body.append(list, paceSeg.el, hudSeg.el, styleField.el, fitToggle.el, loopToggle.el, sharpToggle.el, hideToggle.el, playButton, now);

    // ---------------------------------------------------------------- the moons of an expedition
    // A system expedition shows the giant's living worlds; which of them, and how each is shown (a glimpse, the usual pass, a full flyby), is the viewer's choice. The choice
    // is kept for the world it was made for (director.plan: {moon id: 'off' | 'brief' | 'pass' | 'flyby'}).
    const moonsSec = ui.section(ui, 'cinema:moons', 'Moons in the film');
    const moonRows = h('div', { class: 'ws-moon-plan' });
    moonsSec.body.append(h('p', { class: 'ws-note' }, 'Choose the living worlds the expedition shows, and how each is shown: a brief pass is a glimpse (15 s), a pass is the usual picture (22 s), a full flyby is slow, with the approach and the going away (44 s).'), moonRows);
    moonsSec.el.classList.add('ws-hidden');
    const FLIGHT_OPTIONS = [{ value: 'off', label: 'Leave out' }, { value: 'brief', label: 'Brief pass' }, { value: 'pass', label: 'Pass' }, { value: 'flyby', label: 'Full flyby' }];
    const worldKey = () => (app.spec ? `${app.spec.typeId}|${app.spec.seed}` : '');
    const planPrefs = () => { if (!prefs.plan || prefs.plan.key !== worldKey()) prefs.plan = { key: worldKey(), moons: {} }; return prefs.plan; };
    let moonsKey = '';
    function buildMoons() {
      const moons = prefs.pattern === 'expedition' ? director.planMoons() : [];
      moonsSec.el.classList.toggle('ws-hidden', !moons.length);
      const key = moons.map((m) => `${m.id}:${m.flight}`).join('|');
      if (key === moonsKey) return;
      moonsKey = key;
      moonRows.replaceChildren(...moons.map((m) => ui.selectField({ label: m.type ? `${m.name} · ${m.type}` : m.name, options: FLIGHT_OPTIONS, value: m.flight, onChange: (v) => setFlight(m.id, v) }).el));
    }
    function setFlight(id, flight) {
      const mine = planPrefs(), moons = { ...mine.moons, [id]: flight };
      if (!director.planMoons().some((m) => (m.id === id ? flight : moons[m.id] || 'pass') !== 'off')) moons[id] = 'pass';       // (at least one moon stays in the film)
      mine.moons = moons; director.plan = moons; save();
      moonsKey = ''; built = ''; buildList();
    }

    let built = '';
    function buildList() {
      director.plan = planPrefs().moons;
      // only the patterns this world is offered (a giant with moons or a moon under a giant has more); a choice from another world gives way to the first
      const info = WS.cinema.PATTERNS.map((p) => director.describe(p.id, paceFor(p.id))).filter((p) => p.available !== false);
      if (info.length && !info.some((p) => p.id === prefs.pattern)) { prefs.pattern = info[0].id; director.pattern = prefs.pattern; }
      buildMoons();
      const key = info.map((p) => `${p.id}:${Math.round(p.seconds)}`).join('|') + `|${prefs.pattern}`;
      if (key === built) return;
      built = key;
      list.replaceChildren(...info.map((p) => {
        const on = p.id === prefs.pattern;
        const row = h('button', { type: 'button', class: 'ws-row-pick', role: 'radio', 'aria-checked': String(on), tabindex: on ? '0' : '-1' },
          h('span', { class: 'ws-pick-head' }, h('span', { class: 'ws-pick-name' }, p.name), h('span', { class: 'ws-pick-meta' }, p.seconds ? clock(p.seconds) : '')),
          h('span', { class: 'ws-pick-mood' }, p.mood),
          h('span', { class: 'ws-pick-blurb' }, p.blurb, h('br'), h('span', { class: 'ws-pick-meta' }, p.shots.join(' · '))));
        row.addEventListener('click', () => { prefs.pattern = p.id; director.pattern = p.id; save(); buildList(); });
        return row;
      }));
    }
    list.addEventListener('keydown', (e) => {
      const dir = e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : 0;
      if (!dir) return;
      e.preventDefault();
      const rows = [...list.children], at = rows.findIndex((r) => r.getAttribute('aria-checked') === 'true');
      rows[(at + dir + rows.length) % rows.length].click();
      list.querySelector('[aria-checked="true"]')?.focus();
    });

    // ---------------------------------------------------------------- film
    const film = ui.section(ui, 'cinema:film', 'Film');
    const filmLine = h('div', { class: 'ws-meta-line' }, h('span'), h('span'));
    const filmNote = h('p', { class: 'ws-note' });
    const filmButton = ui.button({ label: 'Record film', icon: 'record', variant: 'primary', cls: 'ws-btn--block ws-record', onClick: () => recordFilm() });
    const settingsButton = ui.button({ label: 'Video settings', variant: 'quiet', onClick: () => ui.openTab('export') });
    const tierSeg = ui.segmented({
      label: 'Film quality',
      options: [{ value: 'current', label: 'As the view' }, { value: 'ultra', label: 'Ultra', title: 'Rebuild the world at Ultra for the film, then go back' }, { value: 'max', label: 'Max', title: 'Rebuild the world at Max for the film (slow, a lot of memory), then go back' }],
      value: prefs.tier || 'current', onChange: (v) => { prefs.tier = v; save(); filmTick(); },
    });
    const qualityNote = h('p', { class: 'ws-note' });
    film.body.append(filmLine, filmButton, settingsButton, tierSeg.el, qualityNote, filmNote);

    const video = () => UI.export?.video || null;
    function fitSync() {
      const t = fitTrack();
      fitToggle.el.classList.toggle('ws-hidden', !t);
      const fitted = !!t && prefs.fit;
      paceSeg.buttons.forEach((b) => { b.disabled = fitted; });
      paceSeg.el.title = fitted ? 'The pace follows the music while "Fit the film to the music" is on' : '';
    }
    function filmTick() {
      fitSync();
      const v = video();
      const format = v && UI.export.videoFormats().find((f) => f.id === v.format);
      const size = v && engine.targets ? UI.export.captureSize(app, v.sizeOptions()) : null;
      filmLine.firstChild.textContent = size ? `${size.width} × ${size.height} · ${v.fps} fps` : '';
      filmLine.lastChild.textContent = format ? format.label : 'no video format';
      const silent = !audio?.supported || audio.state.track === 'off';
      const carried = format && UI.export.withAudio(format);
      filmNote.textContent = !format ? 'This browser cannot record video.'
        : silent ? 'No music is chosen, so the film will be silent. Pick a track below.'
          : !carried ? `${format.label} cannot carry the music here. Choose WebM or MP4 in the Export tab, or the film will be silent.`
            : fitTrack() && prefs.fit ? `Records the pattern from black to black, fitted to “${fitTrack().name}” (${clock(fitTrack().seconds)}) at pace ${paceFor(prefs.pattern).toFixed(2)}×, so the music ends with the film. The interface is never in the file.`
              : `Records the pattern from black to black with “${musicLabel()}”, starting both from their first moment. The interface is never in the file.`;
      filmButton.disabled = !format || !engine.instance || !!ui.busy || rendering;
      renderButton.disabled = !engine.instance || !!ui.busy || recordingFilm || rendering || !WS.cinema.RENDER_FORMATS || typeof VideoEncoder !== 'function';
      const order = Object.keys(WS.render.QUALITY), view = engine.quality.id;
      const raised = prefs.tier && prefs.tier !== 'current' && order.indexOf(prefs.tier) > order.indexOf(view) ? prefs.tier : null;
      const tier = WS.render.QUALITY[raised || view].label;
      qualityNote.textContent = (raised ? `The world is rebuilt at ${tier} for the film and goes back to ${WS.render.QUALITY[view].label} afterwards. ` : `Drawn at your ${tier} quality (Tune, Rendering). `)
        + (prefs.sharp ? 'Every frame is drawn at the full size and quality; a machine that cannot keep up records fewer frames, never softer ones.' : 'While the camera moves the engine may draw softer frames to hold the frame rate, and goes back up when it can.');
    }

    // ---------------------------------------------------------------- offline render
    // Every frame at the instant it belongs to, drawn from several samples at full size and encoded: slower than the film, the same on
    // any machine, and the window may be behind others. The size, the frame rate, the HUD, the credits, the music and the quality tier
    // are the ones chosen above and in Export, Video.
    const offline = ui.section(ui, 'cinema:offline', 'Offline render');
    const offlineNote = h('p', { class: 'ws-note' }, typeof VideoEncoder === 'function'
      ? 'Draws every frame at its own instant from several samples at full size, then encodes it. It takes longer than the film lasts, comes out the same on any machine, and the window may be behind others while it runs.'
      : 'This browser cannot encode video offline (it has no WebCodecs). Use Record film, or a Chromium browser.');
    const formatField = ui.selectField({
      label: 'Format', options: Object.values(WS.cinema.RENDER_FORMATS || {}).map((f) => ({ value: f.id, label: f.label })), value: prefs.renderFormat,
      onChange: (v) => { prefs.renderFormat = v; save(); },
    });
    const samplesSeg = ui.segmented({
      label: 'Samples per frame',
      options: [1, 4, 8, 16, 32].map((n) => ({ value: n, label: String(n), title: n === 1 ? 'As rough as the live view' : n === 8 ? 'Good: clean edges, clouds and shadows' : n >= 16 ? 'Very clean, and slower' : 'Cleaner than the live view' })),
      value: prefs.samples, onChange: (v) => { prefs.samples = v; save(); offlineSync(); },
    });
    const shutterSeg = ui.segmented({
      label: 'Motion blur',
      options: [{ value: 0, label: 'Off', title: 'Every sample at the instant of the frame' }, { value: 0.25, label: 'Light' }, { value: 0.5, label: 'Film', title: 'A 180 degree shutter' }, { value: 0.75, label: 'Heavy' }],
      value: prefs.shutter, onChange: (v) => { prefs.shutter = v; save(); },
    });
    const offlineLine = h('p', { class: 'ws-note' });
    const estimateButton = ui.button({ label: 'Estimate time', variant: 'quiet', onClick: () => estimateRender() });
    estimateButton.disabled = typeof VideoEncoder !== 'function'; // nothing to estimate without WebCodecs
    const renderButton = ui.button({ label: 'Render film offline', icon: 'film', variant: 'primary', cls: 'ws-btn--block', onClick: () => renderOffline() });
    offline.body.append(offlineNote, formatField.el, samplesSeg.el, shutterSeg.el, estimateButton, offlineLine, renderButton);
    /** the picture, frame rate and everything else of a render as the panels say them (WS.cinema.RENDER_PARAMS) */
    function renderParams() {
      const v = video();
      const size = v && engine.targets ? UI.export.captureSize(app, v.sizeOptions()) : null;
      return {
        pace: paceFor(prefs.pattern), fps: v ? v.fps : 30, ...(size ? { width: size.width, height: size.height } : { longEdge: 1920 }),
        format: prefs.renderFormat, samples: prefs.samples, shutter: prefs.shutter, quality: prefs.tier || 'current',
        hud: prefs.hud, hudStyle: hudStyle(), credits: creditsOf(), music: audio?.state?.track ?? 'off', volume: audio?.state?.volume,
      };
    }
    function offlineSync() {
      const p = renderParams(), total = (director.describe(prefs.pattern, typeof p.pace === 'number' ? p.pace : 1)?.seconds || 0) + director.tail('film', creditsOf());
      const frames = Math.round(total * p.fps);
      offlineLine.textContent = engine.instance ? `${frames.toLocaleString('en-US')} frames of ${p.width || 1920} × ${p.height || 1080}, ${prefs.samples} sample${prefs.samples > 1 ? 's' : ''} each, ${clock(total)} of film. ` + (offlineLine.dataset.estimate || '') : '';
    }
    async function estimateRender() {
      if (rendering || recordingFilm || !engine.instance) return;
      estimateButton.disabled = true;
      offlineLine.textContent = 'Timing a few samples at this size…';
      try {
        const e = await director.estimateRender(prefs.pattern, renderParams());
        offlineLine.dataset.estimate = `About ${clock(e.seconds)} on this machine (${e.perSample.toFixed(0)} ms a sample here; close views and the dive cost more than space).`;
      } catch (err) { offlineLine.dataset.estimate = ''; ui.toast({ kind: 'error', title: 'Could not time a render', message: String(err.message || err) }); }
      estimateButton.disabled = false;
      offlineSync();
    }
    async function renderOffline() {
      if (rendering || recordingFilm || !engine.instance || ui.busy) return;
      if (director.active) director.stop('stopped');
      const name = director.describe(prefs.pattern)?.name || prefs.pattern;
      const abort = new AbortController();
      const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); abort.abort(); } };
      rendering = true;
      ui.busy = true; // keys, links, dropped files and the atlas wait: any of them would lose the render
      renderButton.disabled = true; filmButton.disabled = true;
      hideUi();
      hud.classList.add('ws-render');
      hud.firstChild.nextSibling.textContent = 'Preparing the render…';
      cancelButton.onclick = () => abort.abort();
      hud.classList.remove('ws-hidden');
      window.addEventListener('keydown', onKey, true);
      try {
        const result = await director.render(prefs.pattern, {
          ...renderParams(), signal: abort.signal,
          onProgress: (p) => {
            hud.firstChild.nextSibling.textContent = p.stage === 'render' ? `RENDER  ${p.frame + 1} / ${p.frames}  ·  ${clock(p.eta)} left` : (p.message || p.stage);
            hud.children[2].textContent = p.stage === 'render' ? `${Math.round(p.fraction * 100)} %` : '';
          },
        });
        UI.export.save(result.blob, result.filename);
        const sound = result.music ? ` · music: ${trackName(result.music)}` : result.musicRequested ? ' · without music' : '';
        ui.toast({
          kind: result.warnings.length || (result.musicRequested && !result.music) ? 'error' : 'ok', title: 'Film rendered',
          message: `${name} · ${result.filename} · ${result.width} × ${result.height} at ${result.fps} fps · ${bytes(result.blob.size)} · ${result.samples} samples${sound} · took ${clock(result.seconds)}${result.warnings.length ? '. ' + result.warnings.join('. ') : ''}`, timeout: 12000,
        });
      } catch (e) {
        if (e && e.name === 'AbortError') ui.toast({ kind: 'ok', title: 'Render cancelled', message: 'Nothing was saved.' });
        else { WS.reportError('render', e); ui.toast({ kind: 'error', title: 'The film could not be rendered', message: String(e.message || e), timeout: 12000 }); }
      } finally {
        window.removeEventListener('keydown', onKey, true);
        rendering = false;
        ui.busy = false;
        hud.classList.add('ws-hidden'); hud.classList.remove('ws-render');
        hud.children[2].textContent = 'Esc stops and saves';
        revealUi(); filmTick(); playSync(); offlineSync();
      }
    }

    // ---------------------------------------------------------------- end credits
    const credits = ui.section(ui, 'cinema:credits', 'End credits');
    const creditsNote = h('p', { class: 'ws-note' });
    const creatorInput = h('input', { type: 'text', maxlength: '60', placeholder: 'Your name', 'aria-label': 'Creator', autocomplete: 'off', spellcheck: 'false', value: prefs.creator });
    const infoInput = h('textarea', { rows: '3', maxlength: '600', placeholder: 'Optional extra lines, one to a row. For example:\nMusic: Weightless Horizon\nA world of oceans and storms', 'aria-label': 'Additional credits', spellcheck: 'false' });
    infoInput.value = prefs.info;
    const creditFields = h('div', { class: 'ws-credit-fields', style: 'display:flex;flex-direction:column;gap:10px' },
      h('label', { class: 'ws-credit-field' }, h('span', {}, 'Creator'), creatorInput),
      h('label', { class: 'ws-credit-field' }, h('span', {}, 'Additional lines'), infoInput));
    function creditsSync() {
      creditFields.classList.toggle('ws-off', !prefs.credits);
      creatorInput.disabled = infoInput.disabled = !prefs.credits;
      const plan = director.creditsPlan(creditsOf());
      const said = plan ? [plan.content.creator ? `created by ${plan.content.creator}` : null, plan.content.info.length ? `${plan.content.info.length} extra line${plan.content.info.length > 1 ? 's' : ''}` : null].filter(Boolean) : [];
      creditsNote.textContent = !prefs.credits ? 'A film ends on the fade to black.'
        : !plan ? 'The end credits are not available in this build.'
        : `After the HUD fades the picture dims behind a card: WORLDSMITH${said.length ? ', ' + said.join(', ') : ''}. It lasts ${plan.seconds.toFixed(0)} s, so a film ends ${(director.tail('film', creditsOf()) - director.tail('film', false)).toFixed(0)} s later. A line written “Label: value” becomes a row with a label. Escape skips it in a preview.`;
    }
    const creditsToggle = ui.toggle({
      label: 'Show the end credits', value: prefs.credits,
      hint: 'A card in the Survey HUD\'s style over the dimmed last picture: made with WORLDSMITH, then the creator and any extra lines you set. It is part of the picture, so a film carries it.',
      onChange: (v) => { prefs.credits = v; director.credits = creditsOf(); save(); creditsSync(); built = ''; refresh(); },
    });
    creatorInput.addEventListener('input', () => { prefs.creator = creatorInput.value; director.credits = creditsOf(); });
    infoInput.addEventListener('input', () => { prefs.info = infoInput.value; director.credits = creditsOf(); });
    for (const box of [creatorInput, infoInput]) box.addEventListener('change', () => { save(); creditsSync(); built = ''; refresh(); }); // the film's length follows the card's
    credits.body.append(creditsToggle.el, creditFields, creditsNote);
    creditsSync();

    // ---------------------------------------------------------------- music
    const music = ui.section(ui, 'cinema:music', 'Music');
    const trackList = h('div', { class: 'ws-lists', role: 'radiogroup', 'aria-label': 'Music' });
    const volume = ui.slider({ label: 'Volume', min: 0, max: 1, step: 0.01, value: audio?.state?.volume ?? 0.8, format: (v) => `${Math.round(v * 100)} %`, onInput: (v) => audio?.setVolume(v) });
    const speakers = ui.toggle({ label: 'Hear it on the speakers', value: audio?.state?.monitor ?? true, hint: 'Off: the music is still recorded into videos, but you do not hear it', onChange: (v) => audio?.setMonitor(v) });
    const levelFill = h('i');
    const level = h('div', { class: 'ws-level', role: 'meter', 'aria-label': 'Music level' }, levelFill);
    const musicButton = ui.button({ label: 'Play music', icon: 'music', cls: 'ws-btn--block', onClick: () => toggleMusic() });
    const musicNote = h('p', { class: 'ws-note' });
    const picker = h('input', { type: 'file', accept: 'audio/*,.mp3,.m4a,.aac,.ogg,.oga,.opus,.wav,.flac,.webm', class: 'ws-sr', tabindex: '-1' });
    picker.multiple = true;
    picker.addEventListener('change', () => { const files = Array.from(picker.files); picker.value = ''; addMusic(ui, files); });
    const addButton = ui.button({ label: 'Add music', icon: 'file', cls: 'ws-btn--block', title: 'Add your own audio files, or drop them on the page. They stay on this computer.', onClick: () => picker.click() });

    // the part of a recorded track that plays, and its level: kept per track in the preferences, applied before anything plays
    prefs.cuts = prefs.cuts && typeof prefs.cuts === 'object' ? prefs.cuts : {};
    if (audio?.setCut) for (const [id, c] of Object.entries(prefs.cuts)) audio.setCut(id, c);
    const exact = (s) => { const m = Math.floor(s / 60), r = s - m * 60; return `${m}:${r.toFixed(1).padStart(4, '0')}`; };
    const cutTarget = () => { const id = audio?.state?.track; return id && audio.cutOf?.(id) ? id : null; };
    const locked = () => !!(engine.recording || ui.busy || rendering);   // a cut never moves under a film, a video or a render
    function setCut(change) {
      const id = cutTarget();
      if (!id) return;
      if (locked()) { ui.toast({ title: 'Change the track when the recording or export is done' }); cutSync(); return; }
      audio.setCut(id, change);
      const c = audio.cutOf(id);
      if (change === null || (c.start === 0 && c.end === null && c.trimDb === 0)) delete prefs.cuts[id];
      else prefs.cuts[id] = { start: +c.start.toFixed(2), end: c.end === null ? null : +c.end.toFixed(2), trimDb: c.trimDb };
      save();
      cutSync();
    }
    function markHere(which) {
      const id = cutTarget(), at = audio.position();
      if (!at || at.id !== id) { ui.toast({ title: 'Play the track, then mark where it should ' + which, key: 'cut-mark' }); return; }
      setCut({ [which]: +at.seconds.toFixed(2) });
    }
    const cutLine = h('div', { class: 'ws-meta-line' }, h('span'), h('span'));
    const startSlider = ui.slider({ label: 'Start at', min: 0, max: 1, step: 0.1, value: 0, format: exact, hint: 'Where the track begins in music, videos and films. Double-click to go back to the beginning.',
      onInput: () => cutText(), onChange: (v) => setCut({ start: v }), onReset: () => setCut({ start: 0 }) });
    const endSlider = ui.slider({ label: 'End at', min: 0, max: 1, step: 0.1, value: 1, format: exact, hint: 'Where the track ends; music that lasts longer goes back to the start. Double-click to play to the end.',
      onInput: () => cutText(), onChange: (v) => { const c = audio.cutOf(cutTarget()); setCut({ end: c && v >= c.duration - 0.05 ? null : v }); }, onReset: () => setCut({ end: null }) });
    const trimSlider = ui.slider({ label: 'Level', min: -12, max: 12, step: 0.5, value: 0, origin: 0, format: (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`,
      hint: 'Louder or quieter than the level it was matched to. Double-click for 0 dB.', onChange: (v) => setCut({ trimDb: v }), onReset: () => setCut({ trimDb: 0 }) });
    const startHere = ui.button({ label: 'Start here', variant: 'quiet', title: 'Start the track where it is playing now', onClick: () => markHere('start') });
    const endHere = ui.button({ label: 'End here', variant: 'quiet', title: 'End the track where it is playing now', onClick: () => markHere('end') });
    const wholeButton = ui.button({ label: 'Whole track', variant: 'quiet', cls: 'ws-btn--block', title: 'Play the whole track at its matched level', onClick: () => setCut(null) });
    const cutBox = h('div', { class: 'ws-cut ws-hidden', role: 'group', 'aria-label': 'Part of the track' },
      cutLine, startSlider.el, endSlider.el, h('div', { class: 'ws-btn-row' }, startHere, endHere), trimSlider.el, wholeButton);
    /** the part and its length as the sliders show it, and where the music is */
    function cutText() {
      const id = cutTarget(), c = id && audio.cutOf(id);
      if (!c) return;
      const from = startSlider.value, to = Math.max(from, endSlider.value);
      cutLine.firstChild.textContent = `${trackName(id)} \u00b7 plays ${clock(to - from)}`;
      const at = audio.position();
      cutLine.lastChild.textContent = at && at.id === id ? `\u25b6 ${exact(at.seconds)}` : '';
    }
    function cutSync() {
      const id = cutTarget(), c = id && audio.cutOf(id);
      cutBox.classList.toggle('ws-hidden', !c || !(c.duration > 0));
      if (!c || !(c.duration > 0)) return;
      startSlider.setRange(0, c.duration, 0.1); endSlider.setRange(0, c.duration, 0.1);
      startSlider.set(c.start); endSlider.set(c.end ?? c.duration); trimSlider.set(c.trimDb);
      startSlider.setModified(c.start > 0); endSlider.setModified(c.end !== null); trimSlider.setModified(c.trimDb !== 0);
      const off = locked();
      for (const x of [startSlider.input, endSlider.input, trimSlider.input, startHere, endHere, wholeButton]) x.disabled = off;
      wholeButton.disabled = off || (c.start === 0 && c.end === null && c.trimDb === 0);
      cutText();
    }

    music.body.append(trackList, cutBox, addButton, picker, volume.el, speakers.el, level, musicButton, musicNote);

    function removeMusic(t) {
      if (engine.recording || ui.busy) { ui.toast({ title: 'Wait until the film or export is done' }); return; }
      audio.own.remove(t.id).then(
        () => { if (prefs.cuts[t.id]) { delete prefs.cuts[t.id]; save(); } ui.toast({ kind: 'ok', title: `Removed ${t.name}`, message: 'The file it came from is untouched.', timeout: 3200 }); },
        (e) => ui.toast({ kind: 'error', title: `${t.name} could not be removed`, message: String((e && e.message) || e) }));
    }

    /** start the music and say so when it cannot start (a blocked browser, or a track of your own whose chunk is missing) */
    function startMusic() {
      return Promise.resolve(audio.play()).then((ok) => {
        const picked = audio.tracks.find((t) => t.id === (audio.state.track === 'auto' ? audio.state.resolved : audio.state.track));
        if (!ok && audio.state.track !== 'off' && !audio.state.playing) {
          ui.toast({
            kind: 'error', title: 'The music could not start', timeout: 9000, key: 'music-fail',
            message: audio.own?.has(picked?.id) ? 'The file could not be played. Remove it and add it again.'
              : picked?.file ? 'The track could not be loaded. Keep the music folder next to the page (tools/pack-music.mjs rebuilds it).' : 'Browsers start sound only after a click on the page: click once and try again.',
          });
        }
        return ok;
      });
    }
    function buildTracks() {
      const s = audio.state;
      const options = musicOptions();
      const hasFiles = options.some((t) => t.file);
      let heading = null;
      const rows = [];
      for (const t of options) {
        const group = !t.id || t.id === 'off' || t.id === 'auto' ? null : t.file ? (t.group || 'Your music') : hasFiles ? 'Generated for the world' : null;
        if (group && group !== heading) rows.push(h('div', { class: 'ws-pick-group' }, group));
        if (group) heading = group;
        const row = trackRow(t, s);
        rows.push(!audio.own?.has(t.id) ? row : h('div', { class: 'ws-own-row' }, row,
          ui.button({ label: `Remove ${t.name}`, icon: 'close', iconOnly: true, variant: 'quiet', cls: 'ws-own-remove', onClick: () => removeMusic(t) })));
      }
      trackList.replaceChildren(...rows);
    }
    function trackRow(t, s) {
      const on = t.id === s.track;
      const mood = s.loading === t.id ? 'Loading…' : t.id === 'auto' && on && s.resolved ? `Fits the world: ${trackName(s.resolved)}` : t.mood;
      const row = h('button', { type: 'button', class: 'ws-row-pick', role: 'radio', 'aria-checked': String(on), tabindex: on ? '0' : '-1' },
        h('span', { class: 'ws-pick-head' }, h('span', { class: 'ws-pick-name' }, t.name), t.seconds ? h('span', { class: 'ws-pick-meta', title: t.duration && t.seconds < t.duration - 0.05 ? `A part of ${clock(t.duration)}` : null }, t.duration && t.seconds < t.duration - 0.05 ? `\u2702 ${clock(t.seconds)}` : clock(t.seconds)) : null),
        h('span', { class: 'ws-pick-mood' }, mood),
        t.blurb ? h('span', { class: 'ws-pick-blurb' }, t.blurb) : null);
      row.addEventListener('click', () => {
        audio.select(t.id);
        if (t.id !== 'off' && !audio.state.playing) startMusic(); // choosing a track plays it: this click is the gesture the browser wants
      });
      return row;
    }
    trackList.addEventListener('keydown', (e) => {
      const dir = e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : 0;
      if (!dir) return;
      e.preventDefault();
      const rows = [...trackList.querySelectorAll('[role="radio"]')], at = rows.findIndex((r) => r.getAttribute('aria-checked') === 'true');
      rows[(at + dir + rows.length) % rows.length].click();
      trackList.querySelector('[aria-checked="true"]')?.focus();
    });
    function musicSync() {
      if (!audio?.supported) { music.el.classList.add('ws-hidden'); return; }
      const s = audio.state;
      const key = `${s.track}|${s.resolved}|${s.loading || ''}|${audio.tracks.map((t) => (t.file ? `${t.id}:${t.seconds}` : t.id)).join()}`;
      if (trackList.dataset.key !== key) { trackList.dataset.key = key; buildTracks(); }
      cutSync();
      volume.set(s.volume);
      speakers.set(s.monitor);
      musicButton.replaceChildren(ui.icon(s.playing ? 'stop' : 'music'), h('span', { class: 'ws-btn-label' }, s.playing ? 'Stop music' : 'Play music'));
      musicButton.disabled = s.track === 'off' && !s.playing;
      const picked = audio.tracks.find((t) => t.id === (s.track === 'auto' ? s.resolved : s.track));
      musicNote.textContent = s.track === 'off' ? 'Choose a track to hear it and to record it into videos and films.'
        : picked?.file ? 'Your own recording: it plays as it was made, from its beginning, and goes into videos and films with the first frame.'
          : 'Every world gets its own composition from its seed, and it never repeats. The music goes into videos and films, from its beginning, with the first frame.';
    }
    function toggleMusic() {
      if (audio.state.playing) { audio.stop({ fade: 1.2 }); return; }
      if (audio.state.track === 'off') audio.select('auto');
      startMusic();
    }
    if (audio?.supported) audio.on('change', () => { musicSync(); buildList(); filmTick(); offlineSync(); }); // a recorded track changes the pace the patterns are fitted to

    // ---------------------------------------------------------------- playing and filming
    let hidUi = false, startedMusic = false, recordingFilm = false;
    const cancelButton = h('button', { type: 'button' }, 'Cancel');
    const hud = h('div', { class: 'ws-filmhud ws-hidden', role: 'status' }, h('i'), h('span'), h('span', null, 'Esc stops and saves'));
    hud.append(cancelButton);
    ui.root.append(hud);
    const hudText = hud.children[1];

    function revealUi() { if (hidUi) { hidUi = false; ui.setHidden(false); } }
    function hideUi() { if (!ui.hidden) { hidUi = true; ui.setHidden(true); } }

    function togglePlay() {
      if (director.active) { director.stop('stopped'); return; }
      if (!engine.instance || ui.busy || recordingFilm) return;
      try {
        if (audio?.supported && audio.state.track !== 'off' && !audio.state.playing) { startedMusic = true; startMusic(); } else startedMusic = false;
        const run = director.play(prefs.pattern, { pace: paceFor(prefs.pattern), loop: prefs.loop, hud: prefs.hud, hudStyle: hudStyle(), fullQuality: prefs.sharp, credits: creditsOf() });
        if (prefs.hide) hideUi();
        run.finished.then(() => {
          revealUi();
          if (startedMusic && audio.state.playing) { startedMusic = false; audio.stop({ fade: 1.5 }); }
          playSync();
        });
      } catch (e) {
        WS.reportError('cinema', e);
        ui.toast({ kind: 'error', title: 'Could not start the pattern', message: String(e.message || e) });
      }
      playSync();
    }
    function playSync() {
      const on = director.active && director.mode === 'live';
      playButton.replaceChildren(ui.icon(on ? 'stop' : 'play'), h('span', { class: 'ws-btn-label' }, on ? 'Stop' : 'Play'));
      playButton.disabled = !engine.instance || (director.active && director.mode === 'film');
      now.classList.toggle('ws-hidden', !director.active);
    }
    director.on('start', playSync);
    director.on('end', () => { playSync(); fill.style.transform = 'scaleX(0)'; });
    director.on('tick', (i) => {
      nowName.textContent = `${i.name} · ${i.shot}`;
      nowTime.textContent = `${clock(i.t)} / ${clock(i.duration)}`;
      fill.style.transform = `scaleX(${i.duration ? Math.min(1, i.t / i.duration) : 0})`;
      if (recordingFilm) { hudText.textContent = `REC  ${clock(i.t)} / ${clock(i.duration)}  ·  ${i.shot}`; hud.children[2].textContent = 'Esc stops and saves'; }
    });

    async function recordFilm() {
      const v = video();
      if (recordingFilm || ui.busy || !v) return;
      if (!UI.export.videoFormats().length) { ui.toast({ kind: 'error', title: 'This browser cannot record video' }); return; }
      if (director.active) director.stop('stopped');
      recordingFilm = true;
      filmButton.disabled = true;
      hideUi();
      hudText.textContent = 'Preparing the film…';
      hud.children[2].textContent = 'Esc cancels';
      hud.classList.remove('ws-hidden');
      const name = director.describe(prefs.pattern)?.name || prefs.pattern;
      try {
        const result = await director.film(prefs.pattern, { pace: paceFor(prefs.pattern), fps: v.fps, format: v.format, hud: prefs.hud, hudStyle: hudStyle(), fullQuality: prefs.sharp, credits: creditsOf(), quality: prefs.tier, ...v.sizeOptions() });
        UI.export.save(result.blob, result.filename);
        const sound = result.music ? ` · music: ${trackName(result.music)}` : result.musicRequested ? ' · without music (the browser would not start the audio; click the page once and try again)' : '';
        ui.toast({
          kind: result.musicRequested && !result.music || result.reason === 'hidden' ? 'error' : 'ok',
          title: result.reason === 'hidden' ? 'Film stopped: the page was hidden' : result.interrupted ? 'Film stopped early and saved' : 'Film saved',
          message: `${name} · ${result.filename} · ${bytes(result.blob.size)} · ${result.duration.toFixed(0)} s${sound}${result.reason === 'hidden' ? '. A page that is not on screen is not drawn: keep this window in front while recording. What was recorded is saved.' : ''}`, timeout: 9000,
        });
      } catch (e) {
        if (e && e.name === 'AbortError') ui.toast({ kind: 'ok', title: 'Film cancelled', message: e.message });
        else { WS.reportError('film', e); ui.toast({ kind: 'error', title: 'The film could not be recorded', message: String(e.message || e) }); }
      } finally {
        recordingFilm = false;
        hud.classList.add('ws-hidden');
        hud.children[2].textContent = 'Esc stops and saves';
        revealUi();
        filmTick();
        playSync();
      }
    }

    // the toolbar's music button and the keyboard reach the panel through this
    ui.cinemaApi = { play: togglePlay, film: recordFilm, render: renderOffline, get rendering() { return rendering; }, toggleMusic: () => { if (audio?.supported) toggleMusic(); }, get filming() { return recordingFilm; } };

    el.append(patterns.el, moonsSec.el, film.el, offline.el, credits.el, music.el);
    let slowAt = 0;
    function refresh() {
      if (!app.spec) return;
      styleField.set(hudStyle());
      buildList();
      filmTick();
      offlineSync();
      musicSync();
      playSync();
    }
    /** every frame while the tab is open: the music meter; the film line a few times a second */
    function tick(now) {
      if (audio?.supported) {
        const l = audio.state.playing ? audio.level() : { peak: 0 };
        levelFill.style.transform = `scaleX(${Math.min(1, Math.max(0, l.peak))})`;
        if (!cutBox.classList.contains('ws-hidden')) cutText();
      }
      if (now - slowAt > 400) {
        slowAt = now; filmTick();
        if (!cutBox.classList.contains('ws-hidden') && startHere.disabled !== locked()) cutSync();   // a recording began or ended
        if (director.active) { // what the run is really drawn at: the answer to "is it sharp?"
          const m = engine.motion, t = engine.targets;
          nowDraw.textContent = t ? `${t.width} × ${t.height}${m.active && m.scale < 0.999 ? ` · drawn at ${Math.round(m.scale * 100)} %` : ' · full size'}` : '';
          nowFps.textContent = `${Math.round(engine.fps)} fps`;
        }
      }
    }
    return { el, refresh, update: refresh, tick };
  }

  UI.cinema = { createPanel, addMusic, musicField, musicLabel, musicOptions };
})();
