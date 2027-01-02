// Worldsmith HUD stylesheet. Injected once by WS.ui.init. Everything is scoped to #ui and prefixed "ws-".
// Visual language: smoked glass, hairlines, one accent taken from the current planet type, no filled blocks.
(function () {
  'use strict';
  const WS = window.WS;

  const BASE = `
@property --ws-accent { syntax: "<color>"; inherits: true; initial-value: #8cc8ff; }

#ui {
  --ws-accent: #8cc8ff;
  --ws-font: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  --ws-mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, monospace;
  --ws-ink: #e9f0fa;
  --ws-ink-2: #b4c3d9;
  --ws-ink-3: #7d8ea8;
  --ws-glass: rgba(8, 12, 20, 0.64);
  --ws-glass-solid: rgba(9, 13, 22, 0.96);
  --ws-well: rgba(1, 3, 8, 0.38);
  --ws-line: rgba(150, 186, 234, 0.13);
  --ws-line-2: rgba(150, 186, 234, 0.27);
  --ws-wash: rgba(140, 182, 238, 0.055);
  --ws-wash-2: rgba(140, 182, 238, 0.115);
  --ws-accent-wash: color-mix(in srgb, var(--ws-accent) 14%, transparent);
  --ws-accent-line: color-mix(in srgb, var(--ws-accent) 50%, transparent);
  --ws-good: #0ca30c;
  --ws-warn: #fab219;
  --ws-serious: #ec835a;
  --ws-crit: #d03b3b;
  --ws-left: 264px;
  --ws-right: 296px;
  --ws-edge: 12px;
  --ws-top: 60px;
  position: fixed; inset: 0; z-index: 2; overflow: hidden; overflow: clip; pointer-events: none;
  font: 400 12.5px/1.45 var(--ws-font); color: var(--ws-ink); letter-spacing: 0.002em;
  -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; text-rendering: optimizeLegibility;
  user-select: none; -webkit-user-select: none;
  transition: --ws-accent 0.7s ease;
}
:where(#ui) *, :where(#ui) *::before, :where(#ui) *::after { box-sizing: border-box; }
:where(#ui) button, :where(#ui) input, :where(#ui) select, :where(#ui) textarea { font: inherit; color: inherit; margin: 0; }
:where(#ui) button { background: none; border: 0; padding: 0; cursor: pointer; -webkit-tap-highlight-color: transparent; }
:where(#ui) button:disabled { cursor: default; }
:where(#ui) :focus-visible { outline: 1.5px solid var(--ws-accent); outline-offset: 2px; }
:where(#ui) :is(h1, h2, h3, h4, p, figure) { margin: 0; font-size: inherit; font-weight: inherit; }
:where(#ui) input, :where(#ui) textarea { user-select: text; -webkit-user-select: text; }
#ui .ws-hidden { display: none !important; }
.ws-sr { position: absolute !important; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

.ws-ico { width: 16px; height: 16px; flex: none; display: block; }

.ws-panel {
  position: relative; pointer-events: auto;
  background: linear-gradient(180deg, rgba(13, 19, 31, 0.66), rgba(6, 9, 16, 0.62));
  -webkit-backdrop-filter: blur(18px) saturate(1.25); backdrop-filter: blur(18px) saturate(1.25);
  border: 1px solid var(--ws-line); border-radius: 6px;
  box-shadow: 0 14px 44px rgba(0, 0, 0, 0.34);
}
.ws-panel::before, .ws-panel::after { content: ""; position: absolute; pointer-events: none; }
.ws-panel::before { left: -1px; top: -1px; width: 18px; height: 18px; border-top: 1px solid var(--ws-accent); border-left: 1px solid var(--ws-accent); border-top-left-radius: 6px; opacity: 0.8; }
.ws-panel::after { right: -1px; bottom: -1px; width: 10px; height: 10px; border-bottom: 1px solid var(--ws-line-2); border-right: 1px solid var(--ws-line-2); border-bottom-right-radius: 6px; }

.ws-kicker { font-size: 10px; font-weight: 650; letter-spacing: 0.19em; text-transform: uppercase; color: var(--ws-ink-3); }
.ws-count { font: 500 10.5px/1 var(--ws-mono); color: var(--ws-ink-3); font-variant-numeric: tabular-nums; }
.ws-note { color: var(--ws-ink-3); font-size: 11.5px; line-height: 1.55; }

.ws-scroll { overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: rgba(150, 186, 234, 0.22) transparent; touch-action: pan-y; }

kbd.ws-kbd { display: inline-grid; place-items: center; min-width: 20px; height: 19px; padding: 0 5px; border: 1px solid var(--ws-line-2); border-bottom-width: 2px; border-radius: 4px; background: var(--ws-well); font: 600 10px/1 var(--ws-mono); color: var(--ws-ink-2); }

/* ---------- buttons ---------- */
.ws-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 7px; height: 30px; padding: 0 11px;
  border: 1px solid var(--ws-line); border-radius: 4px; background: var(--ws-wash);
  font-size: 10.5px; font-weight: 650; letter-spacing: 0.11em; text-transform: uppercase; white-space: nowrap;
  transition: background-color 0.14s, border-color 0.14s, color 0.14s, opacity 0.14s;
}
#ui .ws-btn:hover:not(:disabled) { background: var(--ws-wash-2); border-color: var(--ws-line-2); }
.ws-btn:active:not(:disabled) { transform: translateY(1px); }
.ws-btn:disabled { opacity: 0.38; }
.ws-btn--icon { width: 30px; padding: 0; }
.ws-btn--quiet { background: transparent; border-color: transparent; color: var(--ws-ink-2); }
#ui .ws-btn--quiet:hover:not(:disabled) { color: var(--ws-ink); }
#ui .ws-btn--primary { background: var(--ws-accent-wash); border-color: var(--ws-accent-line); color: #fff; }
#ui .ws-btn--primary:hover:not(:disabled) { background: color-mix(in srgb, var(--ws-accent) 27%, transparent); border-color: var(--ws-accent); }
.ws-btn--block { width: 100%; }
#ui .ws-btn[aria-pressed="true"], #ui .ws-btn[aria-expanded="true"].ws-btn--toggle { color: #fff; background: var(--ws-accent-wash); border-color: var(--ws-accent-line); }
.ws-btn-row { display: flex; gap: 6px; }
.ws-btn-row > .ws-btn { flex: 1 1 0; min-width: 0; padding: 0 8px; }

/* ---------- top bar ---------- */
.ws-brand { position: absolute; left: calc(var(--ws-edge) + 2px); top: var(--ws-edge); height: 36px; display: flex; align-items: center; gap: 10px; pointer-events: auto; }
.ws-brand-mark { width: 26px; height: 26px; color: var(--ws-accent); filter: drop-shadow(0 0 6px color-mix(in srgb, var(--ws-accent) 55%, transparent)); }
.ws-brand-name { font-size: 11.5px; font-weight: 650; letter-spacing: 0.4em; text-transform: uppercase; text-shadow: 0 0 14px #000, 0 0 3px #000; }
.ws-toolbar { position: absolute; right: var(--ws-edge); top: var(--ws-edge); display: flex; align-items: center; gap: 2px; padding: 3px; }
.ws-toolbar::before, .ws-toolbar::after { display: none; }
.ws-toolbar .ws-sep { width: 1px; height: 18px; background: var(--ws-line); margin: 0 3px; }
.ws-toolbar .ws-btn { height: 30px; }

/* ---------- columns and panels ---------- */
.ws-leftcol { position: absolute; left: var(--ws-edge); top: var(--ws-top); bottom: var(--ws-edge); width: var(--ws-left); display: flex; flex-direction: column; justify-content: flex-end; gap: 12px; }
.ws-browser { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; transition: opacity 0.25s, transform 0.3s cubic-bezier(.2,.7,.2,1), visibility 0s; }
.ws-panel.ws-browser { background: linear-gradient(180deg, rgba(9, 13, 22, 0.86), rgba(7, 11, 18, 0.84)); } /* matches its sticky headings */
#ui:not(.browser-open) .ws-browser { opacity: 0; visibility: hidden; transform: translateX(-18px); position: absolute; left: 0; right: 0; top: 0; bottom: 170px; transition: opacity 0.2s, transform 0.25s, visibility 0s 0.25s; pointer-events: none; }
.ws-inspector { position: absolute; right: var(--ws-edge); top: var(--ws-top); bottom: var(--ws-edge); width: var(--ws-right); display: flex; flex-direction: column; transition: opacity 0.25s, transform 0.3s cubic-bezier(.2,.7,.2,1), visibility 0s; }
#ui:not(.inspector-open) .ws-inspector { opacity: 0; visibility: hidden; transform: translateX(18px); transition: opacity 0.2s, transform 0.25s, visibility 0s 0.25s; pointer-events: none; }

.ws-rail { position: absolute; top: var(--ws-top); display: flex; flex-direction: column; gap: 2px; padding: 3px; transition: opacity 0.2s, visibility 0s; }
.ws-rail::before, .ws-rail::after { display: none; }
.ws-rail-left { left: var(--ws-edge); }
.ws-rail-right { right: var(--ws-edge); }
.ws-rail .ws-btn { width: 34px; height: 34px; }
#ui.browser-open .ws-rail-left, #ui.inspector-open .ws-rail-right { opacity: 0; visibility: hidden; pointer-events: none; }

.ws-panel-head { display: flex; align-items: center; gap: 10px; padding: 9px 7px 4px 14px; }
.ws-panel-head .ws-kicker { flex: 1; color: var(--ws-ink-2); }
.ws-panel-head .ws-btn { width: 26px; height: 26px; }

/* ---------- type browser ---------- */
.ws-search { position: relative; margin: 4px 10px 6px; }
.ws-search input { width: 100%; height: 32px; padding: 0 30px 0 31px; background: var(--ws-well); border: 1px solid var(--ws-line); border-radius: 4px; outline: none; font-size: 12.5px; transition: border-color 0.15s, background-color 0.15s; }
.ws-search input::placeholder { color: var(--ws-ink-3); }
.ws-search input::-webkit-search-cancel-button { -webkit-appearance: none; }
#ui .ws-search input:focus { border-color: var(--ws-accent-line); background: rgba(1, 3, 8, 0.55); }
#ui .ws-search input:focus-visible { outline: none; }
.ws-search > .ws-ico { position: absolute; left: 10px; top: 8px; width: 15px; height: 15px; color: var(--ws-ink-3); pointer-events: none; }
.ws-search kbd { position: absolute; right: 7px; top: 6.5px; pointer-events: none; }
.ws-search input:focus ~ kbd, .ws-search input:not(:placeholder-shown) ~ kbd { display: none; }
.ws-search-clear { position: absolute; right: 4px; top: 4px; width: 24px; height: 24px; display: grid; place-items: center; border-radius: 3px; color: var(--ws-ink-3); }
.ws-search input:placeholder-shown ~ .ws-search-clear { display: none; }
.ws-types { flex: 1; min-height: 0; padding: 0 6px 22px; scroll-padding-top: 30px; }
.ws-types, .ws-tabpanel { -webkit-mask-image: linear-gradient(180deg, #000 calc(100% - 22px), transparent); mask-image: linear-gradient(180deg, #000 calc(100% - 22px), transparent); }
.ws-cat { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; gap: 8px; height: 30px; padding: 5px 8px 0; background: linear-gradient(180deg, rgb(9, 13, 21) 0 calc(100% - 5px), rgba(9, 13, 21, 0)); }
.ws-cat .ws-kicker { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ws-cat .ws-kicker b { color: var(--ws-ink-2); font-weight: 700; }
.ws-cat i { flex: 1; height: 1px; background: var(--ws-line); }
.ws-type { position: relative; display: flex; align-items: center; gap: 10px; width: 100%; height: 31px; padding: 0 8px 0 9px; border-radius: 4px; text-align: left; color: var(--ws-ink-2); scroll-margin-top: 30px; transition: background-color 0.1s, color 0.1s; }
.ws-type img { width: 22px; height: 22px; flex: none; }
.ws-type-name { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#ui .ws-type:hover, #ui .ws-type.is-cursor { background: var(--ws-wash); color: var(--ws-ink); }
#ui .ws-type.is-cursor { background: var(--ws-wash-2); }
#ui .ws-type[aria-current="true"] { background: var(--ws-accent-wash); color: #fff; }
.ws-type[aria-current="true"]::before { content: ""; position: absolute; left: 0; top: 7px; bottom: 7px; width: 2px; border-radius: 2px; background: var(--ws-accent); box-shadow: 0 0 9px var(--ws-accent); }
.ws-type mark { background: none; color: var(--ws-accent); font-weight: 650; }
.ws-type.is-secondary:not(:hover):not(.is-cursor) { opacity: 0.55; }
.ws-empty { padding: 22px 14px; text-align: center; color: var(--ws-ink-3); }
.ws-hovercard { position: absolute; z-index: 5; width: 244px; padding: 12px 13px 13px; pointer-events: none; opacity: 0; transform: translateX(-4px); transition: opacity 0.14s, transform 0.18s; }
.ws-hovercard.is-visible { opacity: 1; transform: none; }
.ws-hovercard-head { display: flex; gap: 11px; align-items: center; margin-bottom: 8px; }
.ws-hovercard-head img { width: 40px; height: 40px; }
.ws-hovercard-head strong { display: block; font-size: 14px; font-weight: 500; }
.ws-hovercard p { color: var(--ws-ink-2); font-size: 12px; line-height: 1.55; }

/* ---------- identity block ---------- */
.ws-identity { position: relative; isolation: isolate; flex: none; pointer-events: auto; padding: 0 2px; text-shadow: 0 1px 2px rgba(0, 0, 0, 0.9), 0 0 22px rgba(0, 0, 0, 0.75); transition: opacity 0.25s, visibility 0s; }
.ws-identity::before { content: ""; position: absolute; z-index: -1; left: -90px; right: -90px; top: -56px; bottom: -60px; pointer-events: none; background: radial-gradient(closest-side, rgba(0, 0, 0, 0.8), rgba(0, 0, 0, 0.64) 60%, rgba(0, 0, 0, 0)); }
.ws-id-kicker { display: flex; align-items: center; gap: 8px; min-width: 0; }
.ws-id-kicker .ws-kicker { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--ws-ink-2); }
.ws-dot { width: 7px; height: 7px; border-radius: 50%; flex: none; background: var(--ws-accent); box-shadow: 0 0 10px var(--ws-accent); }
.ws-identity .is-new { animation: ws-rise 0.55s cubic-bezier(.2,.7,.2,1) backwards; }
.ws-identity .ws-id-type.is-new { animation-delay: 0.07s; }
@keyframes ws-rise { from { opacity: 0; transform: translateY(7px); } }
.ws-id-name { margin: 5px 0 1px !important; font-size: 30px !important; line-height: 1.16; font-weight: 200 !important; letter-spacing: 0.015em; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.ws-id-name.is-long { font-size: 23px !important; line-height: 1.22; margin-bottom: 3px !important; }
.ws-id-type { font-size: 12.5px; color: var(--ws-ink); font-weight: 500; }
.ws-id-type span { color: var(--ws-ink-3); font-weight: 400; }
.ws-id-desc { margin-top: 5px !important; font-size: 11.5px !important; line-height: 1.55; color: var(--ws-ink-2); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
.ws-seedbar { display: flex; gap: 6px; margin-top: 11px; text-shadow: none; }
.ws-group-box { display: flex; align-items: stretch; height: 34px; border: 1px solid var(--ws-line); border-radius: 4px; background: var(--ws-glass); -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); overflow: hidden; }
.ws-group-box > button { width: 29px; display: grid; place-items: center; color: var(--ws-ink-2); transition: background-color 0.12s, color 0.12s; }
#ui .ws-group-box > button:hover { background: var(--ws-wash-2); color: var(--ws-ink); }
.ws-group-box > button + button { border-left: 1px solid var(--ws-line); }
.ws-seed { flex: 1; min-width: 0; }
.ws-seed label { display: flex; flex: 1; min-width: 0; align-items: center; gap: 7px; padding-left: 9px; cursor: text; }
.ws-seed label span { font-size: 9.5px; font-weight: 650; letter-spacing: 0.17em; color: var(--ws-ink-3); }
.ws-seed input { flex: 1; min-width: 40px; width: 100%; background: none; border: 0; outline: none; padding: 0; font: 500 12.5px/1 var(--ws-mono); font-variant-numeric: tabular-nums; }
.ws-seed:focus-within { border-color: var(--ws-accent-line); }
.ws-seed > button { border-left: 1px solid var(--ws-line); width: 25px; }
.ws-seed > button + button { border-left: 1px solid var(--ws-line); }
.ws-look { margin-top: 6px; text-shadow: none; }
.ws-look label { display: flex; flex: 1; min-width: 0; align-items: center; gap: 7px; padding-left: 9px; }
.ws-look label span { font-size: 9.5px; font-weight: 650; letter-spacing: 0.17em; color: var(--ws-ink-3); }
.ws-look select { flex: 1; min-width: 0; height: 100%; padding: 0 8px 0 2px; background: transparent; border: 0; font-size: 12.5px; cursor: pointer; text-overflow: ellipsis; }
.ws-look select option, .ws-look select optgroup { background: #0b111c; color: #e9f0fa; }
.ws-look:focus-within { border-color: var(--ws-accent-line); }
.ws-random { height: 34px; width: 38px; }

/* ---------- inspector ---------- */
.ws-tabs { display: flex; align-items: stretch; padding: 0 5px 0 4px; border-bottom: 1px solid var(--ws-line); }
.ws-tab { position: relative; flex: 1; height: 40px; display: flex; align-items: center; justify-content: center; gap: 7px; font-size: 10.5px; font-weight: 650; letter-spacing: 0.15em; text-transform: uppercase; color: var(--ws-ink-3); transition: color 0.14s; }
#ui .ws-tab:hover { color: var(--ws-ink); }
#ui .ws-tab[aria-selected="true"] { color: #fff; }
.ws-tab::after { content: ""; position: absolute; left: 14px; right: 14px; bottom: -1px; height: 1.5px; background: var(--ws-accent); box-shadow: 0 0 10px var(--ws-accent); transform: scaleX(0); transition: transform 0.25s cubic-bezier(.2,.7,.2,1); }
.ws-tab[aria-selected="true"]::after { transform: scaleX(1); }
.ws-tab .ws-ico { width: 14px; height: 14px; }
.ws-tabs > .ws-btn { align-self: center; width: 26px; height: 26px; margin-left: 2px; }
.ws-tabpanel { flex: 1; min-height: 0; padding: 4px 14px 26px; }
.ws-tabpanel[hidden] { display: none; }
.ws-status { display: flex; justify-content: space-between; gap: 10px; padding: 7px 14px; border-top: 1px solid var(--ws-line); font: 500 10px/1.3 var(--ws-mono); color: var(--ws-ink-3); font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; }

/* ---------- sections and fields ---------- */
.ws-section { margin-top: 4px; }
.ws-section-head { display: flex; align-items: center; gap: 8px; height: 34px; }
.ws-section-toggle { display: flex; align-items: center; gap: 8px; flex: 1; min-width: 0; height: 100%; text-align: left; }
.ws-section-toggle .ws-ico { width: 12px; height: 12px; color: var(--ws-ink-3); transition: transform 0.18s; }
.ws-section[data-collapsed="true"] .ws-section-toggle .ws-ico { transform: rotate(-90deg); }
.ws-section-toggle .ws-kicker { color: var(--ws-ink-2); white-space: nowrap; }
#ui .ws-section-toggle:hover .ws-kicker { color: var(--ws-ink); }
.ws-section-toggle i { flex: 1; height: 1px; background: var(--ws-line); }
.ws-section-head > .ws-btn { height: 22px; padding: 0 7px; font-size: 9.5px; }
.ws-section-body { display: flex; flex-direction: column; gap: 9px; padding: 2px 0 10px; }
.ws-section[data-collapsed="true"] .ws-section-body { display: none; }
.ws-subsection { margin-top: -5px; }
.ws-subsection > .ws-section-head { height: 30px; }
.ws-subsection > .ws-section-head .ws-kicker { font-size: 12px; font-weight: 600; letter-spacing: 0.01em; text-transform: none; color: var(--ws-ink); }
.ws-subsection > .ws-section-head i { display: none; }
.ws-subsection > .ws-section-body { margin-left: 5px; padding: 1px 0 8px 13px; border-left: 1px solid var(--ws-line); }

.ws-field { display: flex; flex-direction: column; gap: 1px; }
.ws-field-head, .ws-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 18px; }
.ws-row { min-height: 24px; }
.ws-field-label { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 12px; color: var(--ws-ink-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ws-field-value { flex: none; font: 500 11px/1 var(--ws-mono); font-variant-numeric: tabular-nums; color: var(--ws-ink); }
.ws-mod { display: none; width: 5px; height: 5px; border-radius: 50%; background: var(--ws-accent); box-shadow: 0 0 6px var(--ws-accent); flex: none; }
.is-modified .ws-mod { display: block; }
.is-modified .ws-field-label { color: var(--ws-ink); cursor: pointer; }

.ws-range { -webkit-appearance: none; appearance: none; width: 100%; height: 18px; background: transparent; cursor: pointer; touch-action: pan-y; --a: 0%; --b: 0%; }
.ws-range:focus-visible { outline: none; }
.ws-range::-webkit-slider-runnable-track { height: 2px; border-radius: 2px; background: linear-gradient(90deg, rgba(150, 186, 234, 0.17) 0 var(--a), var(--ws-accent) var(--a) var(--b), rgba(150, 186, 234, 0.17) var(--b) 100%); }
.ws-range::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: 11px; height: 11px; margin-top: -4.5px; border-radius: 50%; background: #0a101b; border: 1.5px solid var(--ws-accent); box-shadow: 0 0 0 0 color-mix(in srgb, var(--ws-accent) 28%, transparent); transition: box-shadow 0.14s, background-color 0.14s; }
.ws-range:hover::-webkit-slider-thumb { box-shadow: 0 0 0 4px color-mix(in srgb, var(--ws-accent) 20%, transparent); }
.ws-range:active::-webkit-slider-thumb { background: var(--ws-accent); box-shadow: 0 0 0 5px color-mix(in srgb, var(--ws-accent) 24%, transparent); }
.ws-range:focus-visible::-webkit-slider-thumb { box-shadow: 0 0 0 4px color-mix(in srgb, var(--ws-accent) 45%, transparent); }
.ws-range::-moz-range-track { height: 2px; border-radius: 2px; background: rgba(150, 186, 234, 0.17); }
.ws-range::-moz-range-progress { height: 2px; border-radius: 2px; background: var(--ws-accent); }
.ws-range::-moz-range-thumb { width: 9px; height: 9px; border-radius: 50%; background: #0a101b; border: 1.5px solid var(--ws-accent); }

.ws-switch { position: relative; flex: none; width: 32px; height: 18px; border-radius: 10px; border: 1px solid var(--ws-line-2); background: rgba(150, 186, 234, 0.1); transition: background-color 0.18s, border-color 0.18s; }
.ws-switch::after { content: ""; position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%; background: var(--ws-ink-2); transition: transform 0.2s cubic-bezier(.2,.7,.2,1), background-color 0.2s; }
#ui .ws-switch[aria-checked="true"] { background: var(--ws-accent-wash); border-color: var(--ws-accent-line); }
.ws-switch[aria-checked="true"]::after { transform: translateX(14px); background: var(--ws-accent); box-shadow: 0 0 8px var(--ws-accent); }

.ws-seg { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 2px; padding: 2px; border: 1px solid var(--ws-line); border-radius: 5px; background: var(--ws-well); }
.ws-seg button { height: 24px; padding: 0 4px; border-radius: 3px; font-size: 11px; font-weight: 550; color: var(--ws-ink-3); white-space: nowrap; transition: color 0.12s, background-color 0.12s; }
#ui .ws-seg button:hover:not(:disabled) { color: var(--ws-ink); background: var(--ws-wash); }
#ui .ws-seg button[aria-checked="true"] { color: #fff; background: var(--ws-accent-wash); box-shadow: inset 0 0 0 1px var(--ws-accent-line); }
.ws-seg button:disabled { opacity: 0.32; }
.ws-field--seg { gap: 5px; }

.ws-select { position: relative; flex: 0 1 62%; min-width: 0; }
.ws-select select { appearance: none; -webkit-appearance: none; width: 100%; height: 27px; padding: 0 24px 0 9px; border: 1px solid var(--ws-line); border-radius: 4px; background: var(--ws-well); font-size: 12px; cursor: pointer; text-overflow: ellipsis; }
.ws-select select option { background: #0b111c; color: #e9f0fa; }
.ws-select::after { content: ""; position: absolute; right: 9px; top: 10px; width: 5px; height: 5px; border-right: 1.5px solid var(--ws-ink-3); border-bottom: 1.5px solid var(--ws-ink-3); transform: rotate(45deg); pointer-events: none; }

.ws-color { display: flex; align-items: center; gap: 8px; }
.ws-color input { width: 42px; height: 22px; padding: 0; border: 1px solid var(--ws-line-2); border-radius: 4px; background: none; cursor: pointer; }
.ws-color input::-webkit-color-swatch-wrapper { padding: 2px; }
.ws-color input::-webkit-color-swatch { border: 0; border-radius: 2px; }
.ws-color input::-moz-color-swatch { border: 0; border-radius: 2px; }

/* ---------- tune: view presets and star light ---------- */
.ws-views { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-top: 10px; }
.ws-views .ws-btn { flex-direction: column; height: 48px; gap: 4px; padding: 0; font-size: 9px; letter-spacing: 0.12em; color: var(--ws-ink-2); }
.ws-sun { display: flex; align-items: center; gap: 13px; }
.ws-sunpad { flex: none; width: 108px; height: 108px; border-radius: 50%; cursor: crosshair; touch-action: none; outline-offset: 0 !important; }
.ws-sun-fields { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 7px; }

/* ---------- tune: schema-driven world controls ---------- */
.ws-ctl-panel { margin-top: 11px; }
.ws-ctl-toolbar { display: flex; flex-direction: column; gap: 5px; padding-bottom: 9px; border-bottom: 1px solid var(--ws-line); }
.ws-ctl-panel .ws-search { margin: 0; }
.ws-ctl-tools { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.ws-ctl-tools .ws-btn { height: 26px; padding: 0 8px; font-size: 9px; letter-spacing: 0.07em; }
.ws-ctl-tools .ws-btn .ws-ico { width: 13px; height: 13px; }
.ws-ctl-count { margin-left: auto; white-space: nowrap; }
.ws-count.is-on { color: var(--ws-accent); }
.ws-ctl-groups { display: flex; flex-direction: column; }
.ws-ctl-group > .ws-section-head { gap: 6px; }
.ws-ctl-group-tools { display: flex; align-items: center; gap: 2px; flex: none; }
.ws-ctl-group-tools .ws-count { min-width: 2ch; text-align: right; }
.ws-ctl-group-btn { width: 22px; height: 22px; padding: 0; }
.ws-ctl-group-btn .ws-ico { width: 12px; height: 12px; }

/* small, unobtrusive badge: this value re-bakes the world */
.ws-ctl-rebuild { width: 4px; height: 4px; flex: none; border: 1px solid var(--ws-warn); transform: rotate(45deg); opacity: 0.7; }
.ws-ctl-lock { position: relative; display: grid; place-items: center; width: 16px; height: 16px; flex: none; margin-left: -2px; border-radius: 3px; color: var(--ws-ink-3); opacity: 0; transition: opacity 0.12s, color 0.12s, background-color 0.12s; }
.ws-field:hover .ws-ctl-lock, .ws-ctl-lock:focus-visible, .ws-ctl-lock[aria-pressed="true"] { opacity: 1; }
#ui .ws-ctl-lock:hover { color: var(--ws-ink); background: var(--ws-wash-2); }
.ws-ctl-lock[aria-pressed="true"] { color: var(--ws-accent); }
.ws-ctl-lock::before { content: ""; position: absolute; top: 1px; width: 6px; height: 4px; border: 1px solid currentColor; border-bottom: 0; border-radius: 3px 3px 0 0; }
.ws-ctl-lock i { display: block; width: 8px; height: 6px; margin-top: 3px; border-radius: 1px; background: currentColor; }

.ws-ctl-seed-row { display: flex; align-items: center; gap: 5px; }
.ws-ctl-seed-input { flex: 1; min-width: 0; height: 24px; padding: 0 7px; border: 1px solid var(--ws-line); border-radius: 4px; background: var(--ws-well); font: 500 11.5px/1 var(--ws-mono); font-variant-numeric: tabular-nums; outline: none; }
#ui .ws-ctl-seed-input:focus { border-color: var(--ws-accent-line); }
.ws-ctl-seed-btn { width: 26px; height: 24px; padding: 0; font-size: 9px; }
.ws-ctl-seed-btn .ws-ico { width: 13px; height: 13px; }
.ws-ctl-actions { display: flex; flex-wrap: wrap; gap: 6px; padding: 2px 0; }
.ws-ctl-actions .ws-btn { height: 25px; padding: 0 8px; font-size: 9.5px; }
.ws-ctl-empty { padding: 8px 4px; }

/* ---------- loading ---------- */
.ws-progress { position: absolute; left: 0; top: 0; width: 100%; height: 2px; transform-origin: 0 50%; transform: scaleX(0); background: linear-gradient(90deg, color-mix(in srgb, var(--ws-accent) 10%, transparent), var(--ws-accent)); box-shadow: 0 0 14px var(--ws-accent); opacity: 0; transition: transform 0.35s ease-out, opacity 0.45s 0.15s; }
.ws-progress.is-active { opacity: 1; transition: transform 0.35s ease-out, opacity 0.15s; }
.ws-chip { position: absolute; left: 50%; bottom: 20px; display: flex; align-items: center; gap: 11px; padding: 0 15px 0 13px; height: 34px; border-radius: 18px; opacity: 0; visibility: hidden; transform: translate(-50%, 8px); transition: opacity 0.3s, transform 0.3s, visibility 0s 0.3s; font-size: 10.5px; font-weight: 600; letter-spacing: 0.15em; text-transform: uppercase; white-space: nowrap; max-width: calc(100vw - 24px); }
.ws-chip::before, .ws-chip::after { display: none; }
.ws-chip.is-visible { opacity: 1; visibility: visible; transform: translate(-50%, 0); transition: opacity 0.3s, transform 0.3s; }
.ws-chip.is-boot { bottom: calc(50% - 17px); }
.ws-chip em { font: 500 11px/1 var(--ws-mono); font-style: normal; letter-spacing: 0; color: var(--ws-accent); min-width: 4ch; text-align: right; }
.ws-spinner { flex: none; width: 13px; height: 13px; border-radius: 50%; border: 1.5px solid var(--ws-line-2); border-top-color: var(--ws-accent); animation: ws-spin 0.85s linear infinite; }
@keyframes ws-spin { to { transform: rotate(360deg); } }
@keyframes ws-in { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: none; } }

/* ---------- toasts, popovers, modal ---------- */
.ws-toasts { position: absolute; z-index: 9; top: var(--ws-top); left: 50%; transform: translateX(-50%); width: min(440px, calc(100vw - 24px)); display: flex; flex-direction: column; align-items: center; gap: 8px; }
.ws-toast { display: flex; align-items: flex-start; gap: 11px; max-width: 100%; padding: 10px 8px 10px 13px; background: var(--ws-glass-solid); animation: ws-in 0.22s ease-out; }
.ws-toast > .ws-ico { margin-top: 2px; color: var(--ws-accent); }
.ws-toast--ok > .ws-ico { color: #4fd07a; }
.ws-toast--error > .ws-ico { color: #ff8b7d; }
#ui .ws-toast--error::before { border-color: var(--ws-crit); }
.ws-toast-body { min-width: 0; flex: 1; }
.ws-toast-title { font-weight: 600; }
.ws-toast-msg { color: var(--ws-ink-2); font-size: 12px; overflow-wrap: anywhere; }
.ws-toast details { margin-top: 4px; }
.ws-toast summary { cursor: pointer; font-size: 11px; color: var(--ws-ink-3); }
.ws-toast pre { max-height: 180px; overflow: auto; margin: 6px 0 0; padding: 8px; background: var(--ws-well); border-radius: 4px; font: 10.5px/1.45 var(--ws-mono); white-space: pre-wrap; user-select: text; -webkit-user-select: text; }
.ws-toast > .ws-btn { width: 24px; height: 24px; }
.ws-toast.is-leaving { opacity: 0; transform: translateY(-6px); transition: 0.25s; }

.ws-help { position: absolute; z-index: 7; right: var(--ws-edge); top: var(--ws-top); width: 286px; max-height: calc(100% - 72px); padding: 6px 14px 14px; background: var(--ws-glass-solid); animation: ws-in 0.18s ease-out; }
.ws-help-head { display: flex; align-items: center; justify-content: space-between; height: 34px; }
.ws-keys { display: grid; grid-template-columns: auto 1fr; align-items: center; gap: 7px 14px; margin: 0; }
.ws-keys dt { display: flex; gap: 4px; justify-content: flex-start; }
.ws-keys dd { margin: 0; color: var(--ws-ink-2); font-size: 12px; }
.ws-help .ws-note { margin-top: 12px !important; padding-top: 10px; border-top: 1px solid var(--ws-line); }

.ws-modal-back { position: absolute; z-index: 8; inset: 0; display: grid; place-items: center; padding: 16px; background: rgba(2, 4, 9, 0.62); pointer-events: auto; animation: ws-fade 0.18s ease-out; }
@keyframes ws-fade { from { opacity: 0; } }
.ws-modal { width: min(520px, 100%); max-height: 100%; display: flex; flex-direction: column; gap: 12px; padding: 14px 16px 16px; background: var(--ws-glass-solid); }
.ws-modal-head { display: flex; align-items: center; justify-content: space-between; }
.ws-modal-head h2 { font-size: 11px !important; font-weight: 650 !important; letter-spacing: 0.2em; text-transform: uppercase; }
.ws-code { width: 100%; min-height: 150px; flex: 1; resize: vertical; padding: 10px 11px; border: 1px solid var(--ws-line); border-radius: 4px; background: var(--ws-well); font: 11px/1.55 var(--ws-mono); color: var(--ws-ink); outline: none; }
#ui .ws-code:focus { border-color: var(--ws-accent-line); }
.ws-drop { display: flex; align-items: center; justify-content: center; gap: 10px; flex-wrap: wrap; padding: 14px; border: 1px dashed var(--ws-line-2); border-radius: 6px; color: var(--ws-ink-2); transition: border-color 0.15s, background-color 0.15s; }
.ws-drop.is-over { border-color: var(--ws-accent); background: var(--ws-accent-wash); }
.ws-error-text { color: #ff9a8d; font-size: 12px; min-height: 1.45em; }
.ws-modal-actions { display: flex; justify-content: flex-end; gap: 8px; }

/* ---------- data tab ---------- */
.ws-summary { padding: 11px 0 6px; color: var(--ws-ink-2); font-size: 12.5px; line-height: 1.62; user-select: text; -webkit-user-select: text; }
.ws-gauge { display: flex; align-items: center; gap: 14px; padding: 4px 0 2px; }
.ws-gauge-dial { position: relative; flex: none; width: 112px; height: 100px; }
.ws-gauge-dial svg { width: 112px; height: 112px; display: block; }
.ws-gauge-num { position: absolute; left: 0; right: 0; top: 33px; text-align: center; font-size: 38px; line-height: 1; font-weight: 250; letter-spacing: -0.01em; }
.ws-gauge-num small { display: block; margin-top: 3px; font-size: 10px; font-weight: 500; letter-spacing: 0.1em; color: var(--ws-ink-3); }
.ws-gauge-text { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.ws-gauge-rating { display: flex; align-items: center; gap: 8px; font-size: 16px; font-weight: 500; }
.ws-gauge-rating i { width: 8px; height: 8px; border-radius: 50%; flex: none; }
.ws-tag { display: inline-flex; align-self: flex-start; align-items: center; height: 21px; padding: 0 8px; border: 1px solid var(--ws-line-2); border-radius: 3px; font-size: 11px; color: var(--ws-ink-2); white-space: nowrap; }
.ws-stats { display: grid; grid-template-columns: 1fr 1fr; gap: 1px; border: 1px solid var(--ws-line); border-radius: 5px; overflow: hidden; background: var(--ws-line); }
.ws-stat { min-width: 0; padding: 7px 10px 8px; background: rgba(8, 12, 21, 0.86); }
.ws-stat:last-child:nth-child(odd) { grid-column: span 2; }
.ws-stat-label { font-size: 10.5px; color: var(--ws-ink-3); white-space: nowrap; }
.ws-stat-value { margin-top: 1px; font-size: 15.5px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; user-select: text; -webkit-user-select: text; }
.ws-stat-value small { margin-left: 3px; font-size: 11px; font-weight: 400; color: var(--ws-ink-3); }
.ws-temp { padding-top: 16px; }
.ws-temp-track { position: relative; height: 6px; border-radius: 3px; background: var(--ws-wash-2); }
.ws-temp-water { position: absolute; top: -4px; bottom: -4px; border-left: 1px solid rgba(110, 180, 255, 0.55); border-right: 1px solid rgba(110, 180, 255, 0.55); background: rgba(70, 150, 255, 0.12); }
.ws-temp-water span { position: absolute; left: 50%; bottom: calc(100% + 1px); transform: translateX(-50%); font-size: 9.5px; color: #8fbfff; white-space: nowrap; }
.ws-temp-range { position: absolute; top: 0; bottom: 0; border-radius: 3px; background: color-mix(in srgb, var(--ws-accent) 62%, transparent); min-width: 3px; }
.ws-temp-mean { position: absolute; top: -4px; width: 2px; height: 14px; margin-left: -1px; border-radius: 1px; background: #fff; box-shadow: 0 0 0 1px rgba(8, 12, 21, 0.9); }
.ws-temp-legend { display: grid; grid-template-columns: 1fr 1fr 1fr; margin-top: 8px; }
.ws-temp-legend div:nth-child(2) { text-align: center; }
.ws-temp-legend div:nth-child(3) { text-align: right; }
.ws-temp-legend span { display: block; font-size: 10.5px; color: var(--ws-ink-3); }
.ws-temp-legend b { font-weight: 500; font-size: 13px; }
.ws-gas { display: grid; grid-template-columns: 138px 1fr 46px; align-items: center; gap: 8px; min-height: 20px; }
.ws-gas-name { display: flex; align-items: baseline; gap: 6px; min-width: 0; font-size: 12px; white-space: nowrap; }
.ws-gas-name b { flex: none; min-width: 30px; font-weight: 550; color: var(--ws-ink); }
.ws-gas-name span { min-width: 0; overflow: hidden; text-overflow: ellipsis; font-size: 11px; color: var(--ws-ink-3); }
.ws-gas-name span.ws-gas-solo { font-size: 12px; color: var(--ws-ink); }
.ws-gas-pct { text-align: right; font: 500 11px/1 var(--ws-mono); font-variant-numeric: tabular-nums; color: var(--ws-ink-2); }
.ws-bar { height: 5px; border-radius: 0 3px 3px 0; background: var(--ws-wash); }
.ws-bar i { display: block; height: 100%; min-width: 2px; border-radius: 0 3px 3px 0; background: var(--ws-accent); }
.ws-tags { display: flex; flex-wrap: wrap; gap: 6px; }
.ws-hazard { display: inline-flex; align-items: center; gap: 6px; min-height: 25px; padding: 3px 10px 3px 8px; border: 1px solid color-mix(in srgb, var(--ws-serious) 38%, transparent); border-radius: 13px; background: color-mix(in srgb, var(--ws-serious) 9%, transparent); font-size: 11.5px; line-height: 1.3; }
.ws-hazard .ws-ico { width: 12px; height: 12px; color: var(--ws-serious); }
.ws-hazard.is-severe { border-color: color-mix(in srgb, var(--ws-crit) 55%, transparent); background: color-mix(in srgb, var(--ws-crit) 13%, transparent); }
.ws-hazard.is-severe .ws-ico { color: #f06a6a; }
.ws-res { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 20px; }
.ws-res span { font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ws-pips { display: flex; gap: 3px; flex: none; }
.ws-pips i { width: 13px; height: 5px; border-radius: 1px; background: var(--ws-wash-2); }
.ws-pips i.is-on { background: var(--ws-accent); }
.ws-star { display: flex; align-items: center; gap: 11px; }
.ws-star-disc { flex: none; width: 26px; height: 26px; border-radius: 50%; }
.ws-kv { display: grid; grid-template-columns: auto 1fr; gap: 5px 12px; margin: 0; font-size: 11.5px; }
.ws-kv dt { color: var(--ws-ink-3); }
.ws-kv dd { margin: 0; text-align: right; font-family: var(--ws-mono); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; user-select: text; -webkit-user-select: text; }
.ws-pending { display: flex; gap: 10px; padding: 11px 12px; border: 1px dashed var(--ws-line-2); border-radius: 5px; color: var(--ws-ink-2); font-size: 12px; line-height: 1.5; }
.ws-pending .ws-ico { margin-top: 1px; color: var(--ws-ink-3); }

/* ---------- export tab ---------- */
.ws-meta-line { display: flex; justify-content: space-between; gap: 10px; font: 500 10.5px/1.4 var(--ws-mono); color: var(--ws-ink-3); font-variant-numeric: tabular-nums; }
.ws-maps { display: flex; flex-direction: column; border: 1px solid var(--ws-line); border-radius: 5px; overflow: hidden; }
.ws-map { display: flex; align-items: center; gap: 9px; min-height: 34px; padding: 3px 4px 3px 9px; background: rgba(8, 12, 21, 0.5); }
.ws-map + .ws-map { border-top: 1px solid var(--ws-line); }
.ws-map label { display: flex; flex: 1; min-width: 0; align-items: center; gap: 9px; cursor: pointer; }
.ws-map-text { min-width: 0; line-height: 1.25; }
.ws-map-text b { display: block; font-weight: 500; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ws-map-text span { display: block; font: 10px/1.3 var(--ws-mono); color: var(--ws-ink-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ws-map .ws-btn { width: 26px; height: 26px; }
.ws-check { appearance: none; -webkit-appearance: none; flex: none; width: 15px; height: 15px; margin: 0; border: 1px solid var(--ws-line-2); border-radius: 3px; background: var(--ws-well); display: grid; place-items: center; cursor: pointer; }
.ws-check::after { content: ""; width: 8px; height: 4px; border-left: 1.75px solid #06101d; border-bottom: 1.75px solid #06101d; transform: rotate(-45deg) translate(0.5px, -0.5px); opacity: 0; }
.ws-check:checked { background: var(--ws-accent); border-color: var(--ws-accent); }
.ws-check:checked::after { opacity: 1; }
.ws-job-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 12px; }
.ws-job-head > span { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ws-job-head .ws-btn { height: 22px; padding: 0 8px; font-size: 9.5px; }
.ws-meter { height: 4px; border-radius: 2px; background: rgba(150, 186, 234, 0.18); overflow: hidden; }
.ws-meter i { display: block; height: 100%; width: 100%; transform-origin: 0 50%; background: var(--ws-accent); transition: transform 0.15s linear; }
.ws-url { display: flex; gap: 6px; }
.ws-url input { flex: 1; min-width: 0; height: 30px; padding: 0 9px; border: 1px solid var(--ws-line); border-radius: 4px; background: var(--ws-well); font: 10.5px var(--ws-mono); color: var(--ws-ink-2); outline: none; text-overflow: ellipsis; }
.ws-inline-check { display: flex; align-items: center; gap: 9px; font-size: 12px; color: var(--ws-ink-2); cursor: pointer; }

/* ---------- capture overlay ---------- */
.ws-busy { position: absolute; z-index: 7; inset: 0; pointer-events: auto; cursor: progress; }
.ws-busy > .ws-panel { position: absolute; left: 50%; bottom: 20px; transform: translateX(-50%); width: min(340px, calc(100vw - 24px)); background: var(--ws-glass-solid); padding: 11px 13px 13px; display: flex; flex-direction: column; gap: 8px; animation: ws-fade 0.2s; }
.ws-flash { position: absolute; inset: 0; background: #fff; pointer-events: none; animation: ws-flash 0.45s ease-out forwards; }
@keyframes ws-flash { from { opacity: 0.35; } to { opacity: 0; } }

/* ---------- gallery ---------- */
.ws-gallery { position: absolute; z-index: 6; inset: 0; display: flex; flex-direction: column; pointer-events: auto; background: #03050a; opacity: 0; visibility: hidden; transition: opacity 0.22s, visibility 0s 0.22s; }
.ws-gallery.is-open { opacity: 1; visibility: visible; transition: opacity 0.22s; }
.ws-gallery-head { display: flex; align-items: center; flex-wrap: wrap; gap: 10px 16px; padding: 13px 20px 12px; border-bottom: 1px solid var(--ws-line); }
.ws-gallery-title { display: flex; flex-direction: column; margin-right: auto; }
.ws-gallery-title h2 { font-size: 19px !important; font-weight: 200 !important; letter-spacing: 0.3em; text-transform: uppercase; white-space: nowrap; }
.ws-gallery-title span { font: 500 10.5px/1.5 var(--ws-mono); color: var(--ws-ink-3); font-variant-numeric: tabular-nums; }
.ws-gallery-head .ws-search { margin: 0; width: 240px; }
.ws-gallery-head .ws-group-box { height: 32px; }
.ws-gallery-head .ws-seed { flex: none; width: 190px; }
.ws-gallery-meter { height: 1px; background: transparent; margin-top: -1px; }
.ws-gallery-meter i { display: block; height: 100%; width: 100%; transform-origin: 0 50%; transform: scaleX(0); background: var(--ws-accent); box-shadow: 0 0 8px var(--ws-accent); transition: transform 0.3s, opacity 0.5s 0.4s; }
.ws-gallery-scroll { flex: 1; min-height: 0; padding: 2px 20px 40px; scroll-padding-top: 44px; }
.ws-gallery-section h3 { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; gap: 10px; padding: 14px 0 9px; background: linear-gradient(180deg, #03050a 0 calc(100% - 8px), rgba(3, 5, 10, 0)); }
.ws-gallery-section h3 i { flex: 1; height: 1px; background: var(--ws-line); }
.ws-gallery-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(204px, 1fr)); gap: 12px; padding-bottom: 4px; }
.ws-card { position: relative; display: flex; flex-direction: column; min-width: 0; border: 1px solid var(--ws-line); border-radius: 6px; overflow: hidden; background: #010308; text-align: left; scroll-margin: 48px 0 12px; transition: border-color 0.15s, transform 0.2s cubic-bezier(.2,.7,.2,1), box-shadow 0.2s; }
#ui .ws-card:hover { border-color: var(--ws-line-2); transform: translateY(-2px); box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55); }
#ui .ws-card:focus-visible { border-color: var(--ws-accent); outline-offset: 0; }
#ui .ws-card[aria-current="true"] { border-color: var(--ws-accent); box-shadow: 0 0 0 1px var(--ws-accent-line), 0 0 26px color-mix(in srgb, var(--ws-accent) 22%, transparent); }
.ws-card-thumb { position: relative; display: grid; place-items: center; aspect-ratio: 4 / 3; overflow: hidden; }
.ws-card-thumb .ws-card-icon { width: 52px; height: 52px; opacity: 0.4; filter: saturate(0.7); transition: opacity 0.3s; }
.ws-card-thumb .ws-card-shot { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; opacity: 0; transition: opacity 0.5s, transform 0.6s cubic-bezier(.2,.7,.2,1); }
.ws-card.is-ready .ws-card-shot { opacity: 1; }
.ws-card.is-ready .ws-card-icon { opacity: 0; }
#ui .ws-card:hover .ws-card-shot { transform: scale(1.035); }
.ws-card.is-rendering .ws-card-thumb::after { content: ""; position: absolute; inset: 0; background: linear-gradient(105deg, transparent 38%, color-mix(in srgb, var(--ws-accent) 13%, transparent) 50%, transparent 62%); background-size: 260% 100%; animation: ws-sweep 1.2s linear infinite; }
@keyframes ws-sweep { from { background-position: 100% 0; } to { background-position: -60% 0; } }
.ws-card-note { position: absolute; left: 0; right: 0; bottom: 7px; text-align: center; font-size: 10px; letter-spacing: 0.1em; text-transform: uppercase; color: var(--ws-ink-3); }
.ws-card-name { display: flex; align-items: center; gap: 8px; padding: 8px 10px 9px; border-top: 1px solid var(--ws-line); font-size: 12px; background: rgba(11, 16, 27, 0.75); }
.ws-card-name span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ws-card-name i { flex: none; width: 7px; height: 7px; border-radius: 50%; }

/* ---------- hidden interface ---------- */
#ui.ui-hidden > :not(.ws-restore):not(.ws-gallery):not(.ws-busy):not(.ws-flash):not(.ws-filmhud) { opacity: 0 !important; visibility: hidden !important; transition: opacity 0.25s, visibility 0s 0.25s !important; pointer-events: none !important; }
#ui.ui-hidden .ws-leftcol *, #ui.ui-hidden .ws-inspector * { pointer-events: none !important; }
.ws-restore { position: absolute; right: var(--ws-edge); bottom: var(--ws-edge); opacity: 0; visibility: hidden; pointer-events: auto; height: 36px; background: var(--ws-glass); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); transition: opacity 0.4s, visibility 0s 0.4s; }
#ui.ui-hidden .ws-restore.is-visible { opacity: 1; visibility: visible; transition: opacity 0.25s; }

/* ---------- responsive ---------- */
@media (max-width: 1365px) {
  #ui { --ws-left: 248px; --ws-right: 280px; }
}
@media (max-width: 1099px) {
  .ws-toolbar .ws-btn-label { display: none; }
  .ws-toolbar .ws-btn--labelled { width: 30px; padding: 0; }
}
#ui.is-narrow { --ws-left: min(272px, calc(100vw - 72px)); --ws-right: min(292px, calc(100vw - 72px)); }
#ui.is-narrow .ws-panel.ws-inspector, #ui.is-narrow .ws-panel.ws-browser { background: linear-gradient(180deg, rgba(12, 18, 29, 0.9), rgba(6, 9, 16, 0.9)); }
#ui.is-narrow .ws-leftcol { right: auto; }
#ui.is-narrow .ws-id-desc { display: none; }
#ui.is-narrow .ws-id-name { font-size: 22px !important; }
#ui.is-narrow .ws-identity { width: min(248px, 100%); }
#ui.is-narrow .ws-seedbar { margin-top: 8px; }
#ui.is-compact.inspector-open .ws-identity { opacity: 0; visibility: hidden; }
#ui.is-narrow.browser-open .ws-identity { display: none; }
#ui.is-compact .ws-brand-name { display: none; }
@media (max-height: 760px) {
  .ws-id-desc { -webkit-line-clamp: 2; }
}
@media (max-height: 659px) {
  .ws-id-desc { display: none; }
  .ws-id-name { font-size: 22px !important; }
  .ws-seedbar { margin-top: 8px; }
  .ws-type { height: 29px; }
  .ws-views .ws-btn { height: 40px; }
}
@media (max-width: 720px) {
  .ws-gallery-head .ws-search { width: 100%; order: 3; }
  .ws-gallery-grid { grid-template-columns: repeat(auto-fill, minmax(148px, 1fr)); }
  .ws-chip { bottom: 130px; }
}
@media (max-width: 720px) {
  .ws-gallery-head { padding-right: 20px; }
  .ws-gallery-head > .ws-btn { position: absolute; top: 12px; right: 14px; }
}
@media (max-width: 460px) {
  .ws-brand-name { display: none; }
  .ws-toolbar .ws-opt { display: none; }
  .ws-ctl-tools .ws-btn { flex: 1 1 auto; min-width: 0; padding: 0 5px; font-size: 8.5px; }
  .ws-ctl-count { flex: 1 1 100%; margin-left: 0; text-align: right; }
}
@media (pointer: coarse) {
  .ws-btn { height: 40px; }
  .ws-btn--icon { width: 40px; }
  .ws-toolbar .ws-btn { height: 40px; width: 40px; padding: 0; }
  .ws-toolbar .ws-btn-label { display: none; }
  .ws-rail .ws-btn { width: 44px; height: 44px; }
  .ws-panel-head .ws-btn, .ws-tabs > .ws-btn { width: 38px; height: 38px; }
  #ui { --ws-top: 68px; }
  .ws-type { height: 40px; }
  .ws-range { height: 32px; }
  .ws-range::-webkit-slider-thumb { width: 20px; height: 20px; margin-top: -9px; }
  .ws-seg button { height: 36px; }
  .ws-section-head { height: 42px; }
  .ws-section-head > .ws-btn { height: 32px; }
  .ws-switch { width: 44px; height: 26px; border-radius: 14px; }
  .ws-switch::after { width: 18px; height: 18px; top: 3px; left: 3px; }
  .ws-switch[aria-checked="true"]::after { transform: translateX(18px); }
  .ws-group-box, .ws-random { height: 42px; }
  .ws-group-box > button { width: 36px; }
  .ws-random { width: 44px; }
  .ws-select select { height: 38px; }
  .ws-select::after { top: 15px; }
  .ws-color input { width: 56px; height: 34px; }
  .ws-map { min-height: 44px; }
  .ws-map .ws-btn { width: 36px; height: 36px; }
  .ws-check { width: 20px; height: 20px; }
  .ws-check::after { width: 11px; height: 6px; }
  .ws-search input { height: 40px; }
  .ws-search > .ws-ico { top: 12px; }
  .ws-search kbd { display: none; }
  .ws-search-clear { top: 6px; width: 28px; height: 28px; }
  #ui.is-narrow { --ws-left: min(310px, calc(100vw - 24px)); }
  #ui.is-narrow .ws-identity { width: 100%; }
  .ws-seed label { gap: 6px; padding-left: 8px; }
  .ws-seed input { min-width: 52px; font-size: 13px; }
  .ws-gallery-head .ws-seed { width: 250px; }
  .ws-ctl-lock { opacity: 1; }
  .ws-ctl-tools .ws-btn { height: 32px; }
  .ws-ctl-seed-input, .ws-ctl-seed-btn { height: 32px; }
}
@media (prefers-reduced-motion: reduce) {
  #ui, #ui *, #ui *::before, #ui *::after { transition: none !important; animation-duration: 0.001s !important; animation-iteration-count: 1 !important; }
  .ws-spinner { animation: ws-spin 1.6s linear infinite !important; }
}
`;

  let injected = null;
  WS.ui.styles = BASE;
  /** Add the HUD stylesheet to the document (idempotent). */
  WS.ui.injectStyles = () => {
    if (injected && injected.isConnected) return injected;
    injected = document.createElement('style');
    injected.id = 'ws-ui-styles';
    injected.textContent = BASE;
    document.head.appendChild(injected);
    return injected;
  };
})();
