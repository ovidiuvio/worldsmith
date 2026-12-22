#!/usr/bin/env node
// Cross-platform headless WebGL2 shader compile & link checker (Chrome/Edge CDP, zero dependencies).
// Exercises the exact ANGLE backend of the host OS (D3D11/FXC on Windows, Metal on macOS, GL on Linux).
//
//   node tools/shader-check.mjs [--max-ms 15000] [--angle d3d11|metal|gl|swiftshader]
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : dflt; };
const maxMs = +opt('max-ms', 15000);
const angle = opt('angle', process.platform === 'win32' ? 'd3d11' : process.platform === 'darwin' ? 'metal' : '');

const BROWSER = process.env.CHROME_BIN || [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium',
  ...[process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).flatMap((d) => [
    `${d}\\Google\\Chrome\\Application\\chrome.exe`,
    `${d}\\Chromium\\Application\\chrome.exe`,
    `${d}\\Microsoft\\Edge\\Application\\msedge.exe`,
  ]),
].find((p) => existsSync(p));
if (!BROWSER) { console.error('Chrome/Chromium/Edge not found. Set CHROME_BIN.'); process.exit(2); }

const profile = mkdtempSync(path.join(process.env.SHOOT_TMP || tmpdir(), 'ws-shaders-'));
const chrome = spawn(BROWSER, [
  '--headless=new',
  ...(angle ? [`--use-angle=${angle}`] : []),
  '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl',
  `--user-data-dir=${profile}`, '--remote-debugging-port=0',
  '--no-first-run', '--no-default-browser-check', '--use-mock-keychain', '--password-store=basic',
  '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
  '--hide-scrollbars', '--mute-audio', '--allow-file-access-from-files', 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });

let chromeErr = '';
chrome.stderr.on('data', (d) => { chromeErr = (chromeErr + d).slice(-4000); });
const cleanup = () => { try { chrome.kill('SIGKILL'); } catch {} try { rmSync(profile, { recursive: true, force: true }); } catch {} };
process.on('exit', cleanup);
process.on('SIGINT', () => process.exit(130));
process.on('SIGTERM', () => process.exit(143));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function devtoolsUrl() {
  const f = path.join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 200; i++) {
    if (existsSync(f)) {
      const [port, p] = readFileSync(f, 'utf8').trim().split('\n');
      if (p) return `ws://127.0.0.1:${port}${p}`;
    }
    await sleep(100);
  }
  throw new Error('Browser did not start: ' + chromeErr);
}

class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map();
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
      }
    };
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }
}

const main = async () => {
  const ws = new WebSocket(await devtoolsUrl());
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const cdp = new CDP(ws);
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  const S = (m, p) => cdp.send(m, p, sessionId);
  await S('Page.enable'); await S('Runtime.enable');

  const url = pathToFileURL(path.join(ROOT, 'index.html')).href + '?shot=1&ui=0&q=low&skyonly=1&skykind=classic';
  await S('Page.navigate', { url });
  for (let i = 0; i < 300; i++) {
    const r = await S('Runtime.evaluate', { expression: 'Boolean(window.__ws && (window.__ws.ready || window.__ws.fatal))', returnByValue: true });
    if (r.result?.value) break;
    await sleep(100);
  }

  const expr = `(() => {
    const glu = WS.app.engine.glu;
    const gl = glu.gl;
    if (gl.isContextLost()) return { fatal: 'WebGL context lost before shader check' };
    const Passes = WS.core.Passes;
    const R = WS.render.terrestrial;
    const jobs = [];
    const add = (label, fs, defines) => jobs.push({ label, fs, defines });

    // Terrestrial orbit & closeup across representative archetypes
    for (const type of ['terran', 'barren', 'lava', 'europa', 'ecumenopolis', 'desert', 'alpine', 'glacial', 'dune']) {
      const spec = WS.gen.createSpec(type, 7, {});
      const params = R.resolveRender(spec);
      const plan = Passes.terrestrialPlan(spec, params, { id: 'high' }, { hasBed: !!spec.surface?.geology });
      add('terra-orbit:' + type, R.SURFACE_FS, plan.orbitDefines);
      if (plan.needCloseup) add('terra-close:' + type, R.SURFACE_FS, plan.closeupDefines);
    }
    // Giant-lit terrestrial variant
    {
      const spec = WS.gen.createSpec('terran', 7, { system: { giant: { enabled: true } } });
      const params = R.resolveRender(spec);
      const plan = Passes.terrestrialPlan(spec, params, { id: 'high' }, { hasGiant: true, hasBed: !!spec.surface?.geology });
      add('terra-orbit:terran+giant', R.SURFACE_FS, plan.orbitDefines);
      add('terra-composite+giant', R.COMPOSITE_FS, { GIANT: 1 });
    }
    add('terra-composite', R.COMPOSITE_FS);
    add('terra-aurora', R.AURORA_FS);

    // Cosmos sky multi-pass & pixel passes
    for (const hasLens of [false, true]) {
      const plan = Passes.cosmosSkyPlan({ uniforms: { uLayers: 15, uLensKind: hasLens ? 1 : 0 } });
      for (const p of plan.passes) {
        add(p.name, WS.render.skyCosmos.passSource(p), p.hasLens ? { SKY_BAKE: 1 } : undefined);
      }
      add(hasLens ? 'sky-cosmos-lens' : 'sky-cosmos', WS.render.SKY_FS, plan.pixelDefines);
    }
    add('sky-classic-bake', WS.render.CLASSIC_SKY_BAKE_FS);
    add('sky-classic-pixel', WS.render.SKY_FS);
    add('sky-sun', WS.render.SUN_FS);

    const results = [];
    for (const j of jobs) {
      const t0 = performance.now();
      let error = null, samplers = 0;
      try {
        const p = glu.screen(j.fs, { defines: j.defines, name: j.label });
        p.check();
        samplers = p.samplers.reduce((n, u) => n + u.units.length, 0);
      } catch (e) {
        error = String(e.message || e);
      }
      results.push({ label: j.label, ms: Math.round(performance.now() - t0), samplers, error });
    }
    return { renderer: glu.rendererName, software: glu.software, parallel: !!glu.ext.parallel, results };
  })()`;

  const res = await S('Runtime.evaluate', { expression: expr, returnByValue: true });
  const data = res.result?.value;
  if (!data || data.fatal) { console.error(data?.fatal || 'Evaluation failed'); process.exit(1); }

  console.log(`Renderer: ${data.renderer} | software=${data.software} | parallel=${data.parallel}`);
  let failed = 0;
  for (const r of data.results) {
    const bad = r.error || r.ms > maxMs || r.samplers > 16;
    if (bad) failed++;
    console.log(
      `${bad ? 'FAIL' : 'PASS'} ${r.label.padEnd(28)} ${String(r.ms).padStart(5)} ms  samplers=${String(r.samplers).padStart(2)}` +
      (r.error ? `  ERROR: ${r.error.split('\n')[0]}` : r.ms > maxMs ? `  (exceeded ${maxMs} ms)` : '')
    );
  }
  await cdp.send('Browser.close').catch(() => {});
  ws.close();
  process.exit(failed ? 1 : 0);
};

main().catch((e) => { console.error(e); process.exit(1); });
