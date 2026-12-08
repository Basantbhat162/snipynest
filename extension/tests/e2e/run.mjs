// Real-browser check for the Companion. Loads an unpacked copy of the extension into headless
// Microsoft Edge, opens synthetic fixture pages from a local server, runs real captures through
// the extension's own message API and checks the resulting PNG row by row.
//
// Usage: node extension/tests/e2e/run.mjs [--browser <msedge.exe>] [--scale 1,1.5] [--only name,name]
//
// Branded Chrome ignores --load-extension, so Edge is the default. Passing here does not certify
// Brave, Chrome or Edge with a person at the keyboard: focus, the debugging bar and the clipboard
// behave differently in a visible window.
import { createServer } from 'node:http';
import { cpSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './cdp.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const extensionRoot = join(here, '..', '..');
const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) => (value.startsWith('--') ? [...pairs, [value.slice(2), all[index + 1]]] : pairs), []));
const browser = args.browser || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const scales = (args.scale || '1,1.5').split(',').map(Number);
const only = args.only ? new Set(args.only.split(',')) : null;
const ID = readFileSync(join(extensionRoot, '..', 'src-tauri', 'src', 'companion_id.txt'), 'utf8').trim();

// Flat colours used by the fixtures, one letter each.
const PALETTE = { R: [0xcc, 0, 0], B: [0, 0x40, 0xff], O: [0xff, 0xaa, 0], C: [0, 0xcc, 0xcc], W: [255, 255, 255], G: [0x88, 0x88, 0x88], P: [0x66, 0x33, 0x99], M: [0xff, 0, 0xff], N: [0, 0xaa, 0], D: [0x33, 0x33, 0x33], K: [0, 0, 0] };

/** Run-length segments of a colour column, with anti-aliased slivers folded into neighbours. */
function segments(column, dpr) {
  const runs = [];
  for (const letter of column) { const last = runs.at(-1); if (last?.c === letter) last.n++; else runs.push({ c: letter, n: 1 }); }
  const sliver = Math.max(3, Math.ceil(3 * dpr));
  const merged = [];
  for (const run of runs) {
    if (run.n < sliver && merged.length) { merged.at(-1).n += run.n; continue; }
    const last = merged.at(-1);
    if (last?.c === run.c) last.n += run.n; else merged.push({ ...run });
  }
  return merged.map(run => ({ c: run.c, n: Math.round(run.n / dpr) }));
}
const show = runs => runs.map(run => `${run.c}${run.n}`).join(' ');
function expectRuns(actual, expected, tolerance = 4) {
  const problems = [];
  if (actual.length !== expected.length) problems.push(`expected ${show(expected)}, got ${show(actual)}`);
  else expected.forEach((want, index) => {
    const got = actual[index];
    if (got.c !== want.c || (want.n !== undefined && Math.abs(got.n - want.n) > tolerance)) problems.push(`segment ${index + 1}: expected ${want.c}${want.n ?? ''}, got ${got.c}${got.n} (all: ${show(actual)})`);
  });
  return problems;
}

const server = createServer((request, response) => {
  const name = new URL(request.url, 'http://x').pathname.replace(/^\/+/, '') || 'long.html';
  // Client-side routes of the SPA fixture serve the same document.
  const file = name === 'spa-next.html' ? 'spa.html' : name;
  try {
    const body = readFileSync(join(here, 'fixtures', file.replace(/[^a-z0-9.-]/gi, '')));
    response.writeHead(200, { 'content-type': extname(file) === '.html' ? 'text/html; charset=utf-8' : 'application/octet-stream', 'cache-control': 'no-store' });
    response.end(body);
  } catch { response.writeHead(404); response.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

// An unpacked copy with the optional permissions made required: a headless run cannot answer prompts.
const copy = mkdtempSync(join(tmpdir(), 'snipynest-proto-ext-copy-'));
cpSync(extensionRoot, copy, { recursive: true, filter: source => !source.includes(`${join(extensionRoot, 'tests')}`) });
const manifest = JSON.parse(readFileSync(join(copy, 'manifest.json'), 'utf8'));
manifest.permissions = [...manifest.permissions, 'debugger'];
manifest.host_permissions = ['<all_urls>'];
writeFileSync(join(copy, 'manifest.json'), JSON.stringify(manifest, null, 2));

const cases = [
  { name: 'long-render', page: 'long.html', engine: 'render', check: 'long' },
  { name: 'long-scroll', page: 'long.html', engine: 'scroll', check: 'long' },
  { name: 'shell-render', page: 'shell.html', engine: 'render', check: 'shell-render' },
  { name: 'shell-scroll', page: 'shell.html', engine: 'scroll', check: 'shell-scroll' },
  { name: 'webgl-render', page: 'webgl.html', engine: 'render', check: 'webgl' },
  { name: 'webgl-scroll', page: 'webgl.html', engine: 'scroll', check: 'webgl' },
  { name: 'smooth-render', page: 'smooth.html', engine: 'render', check: 'smooth' },
  { name: 'smooth-scroll', page: 'smooth.html', engine: 'scroll', check: 'smooth' },
  { name: 'spa-scroll', page: 'spa.html', engine: 'scroll', check: 'route' },
  { name: 'element-render', page: 'long.html', engine: 'render', mode: 'element', check: 'element' },
  { name: 'element-scroll', page: 'long.html', engine: 'scroll', mode: 'element', check: 'element' },
  { name: 'area', page: 'long.html', engine: 'scroll', mode: 'area', check: 'area' },
  { name: 'delay', page: 'long.html', engine: 'scroll', mode: 'visible', delay: 3, check: 'delay' },
].filter(item => !only || only.has(item.name));

const results = [];
for (const scale of scales) {
  const session = await launch(browser, [`--load-extension=${copy}`, `--disable-extensions-except=${copy}`, `--force-device-scale-factor=${scale}`]);
  try {
    await new Promise(resolve => setTimeout(resolve, 1500));
    const { targetId: driverTarget } = await session.send('Target.createTarget', { url: `chrome-extension://${ID}/options.html`, newWindow: true });
    const { sessionId: driverSession } = await session.send('Target.attachToTarget', { targetId: driverTarget, flatten: true });
    const driver = (method, params) => session.send(method, params, driverSession);
    await driver('Runtime.enable');
    const run = async expression => {
      const reply = await driver('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
      return reply.result.value;
    };
    for (let attempt = 0; attempt < 20 && !(await run('typeof chrome?.runtime?.sendMessage === "function"').catch(() => false)); attempt++) await new Promise(resolve => setTimeout(resolve, 250));
    const { targetId } = await session.send('Target.createTarget', { url: 'about:blank', newWindow: true });
    const { sessionId } = await session.send('Target.attachToTarget', { targetId, flatten: true });
    const page = (method, params) => session.send(method, params, sessionId);
    await page('Page.enable'); await page('Runtime.enable');
    await page('Emulation.setFocusEmulationEnabled', { enabled: true });
    const evaluate = async expression => (await page('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
    const mouse = (type, x, y) => page('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1, buttons: type === 'mousePressed' ? 1 : 0 });

    for (const item of cases) {
      const name = `${item.name}@${scale}x`;
      const problems = [];
      let info = {};
      try {
        const loaded = new Promise(resolve => { const stop = session.on(message => { if (message.sessionId === sessionId && message.method === 'Page.loadEventFired') { stop(); resolve(); } }); });
        await page('Page.navigate', { url: `${origin}/${item.page}` });
        await loaded;
        await page('Page.bringToFront');
        // Wait until the viewport stops changing: the previous render's debugging bar may still be closing.
        for (let last = -1, stable = 0, attempt = 0; attempt < 40 && stable < 3; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 200));
          const height = await evaluate('innerHeight');
          stable = height === last ? stable + 1 : 0; last = height;
        }
        const pageInfo = await evaluate('({w: innerWidth, h: innerHeight, doc: document.scrollingElement.scrollHeight, dpr: devicePixelRatio})');
        await run(`chrome.storage.local.set({captureEngine: ${JSON.stringify(item.engine)}})`);
        const started = Date.now();
        const capture = run(`(async () => {
          const tab = (await chrome.tabs.query({})).find(t => (t.url || '').startsWith(${JSON.stringify(origin)}));
          const reply = await chrome.runtime.sendMessage({action: 'capture-full-page', tab, mode: ${JSON.stringify(item.mode || 'full')}, format: 'png', freeze: true, delay: ${item.delay || 0}});
          if (!reply?.success) return {error: reply?.error || 'no reply'};
          const preview = await chrome.runtime.sendMessage({action: 'result-preview'});
          const bitmap = await createImageBitmap(await (await fetch(preview.url)).blob());
          const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), g = canvas.getContext('2d');
          g.drawImage(bitmap, 0, 0);
          const palette = ${JSON.stringify(PALETTE)};
          const column = x => { const d = g.getImageData(Math.min(bitmap.width - 1, Math.round(x)), 0, 1, bitmap.height).data; let s = '';
            for (let i = 0; i < d.length; i += 4) { let best = '?', distance = 60 * 60 * 3;
              for (const [letter, [r, gg, b]] of Object.entries(palette)) { const e = (d[i] - r) ** 2 + (d[i + 1] - gg) ** 2 + (d[i + 2] - b) ** 2; if (e < distance) { distance = e; best = letter; } }
              s += best; } return s; };
          return {width: bitmap.width, height: bitmap.height, engine: reply.engine || 'scroll', notice: reply.notice, mid: column(bitmap.width / 2), quarter: column(bitmap.width / 4)};
        })()`);
        // Pointer input goes to the page once the extension's selection layer is showing.
        if (item.mode === 'element' || item.mode === 'area') for (let attempt = 0; attempt < 60 && !(await evaluate('Boolean(document.querySelector("[data-snipynest-picker]"))')); attempt++) await new Promise(resolve => setTimeout(resolve, 200));
        if (item.mode === 'element') {
          await mouse('mouseMoved', pageInfo.w / 2, pageInfo.h / 2);
          await new Promise(resolve => setTimeout(resolve, 100));
          await mouse('mousePressed', pageInfo.w / 2, pageInfo.h / 2); await mouse('mouseReleased', pageInfo.w / 2, pageInfo.h / 2);
        } else if (item.mode === 'area') {
          await mouse('mouseMoved', 100, 150); await mouse('mousePressed', 100, 150);
          for (let step = 1; step <= 5; step++) await page('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 100 + step * 60, y: 150 + step * 40, button: 'left', buttons: 1 });
          await mouse('mouseReleased', 400, 350);
        }
        const result = await capture;
        const dpr = pageInfo.dpr;
        const heights = (await evaluate('window.__vh || [innerHeight]')).concat(pageInfo.h);
        const isViewport = value => heights.some(height => Math.abs(height - value) <= 2);
        info = { elapsedMs: Date.now() - started, engine: result.engine, width: result.width, height: result.height, notice: result.notice, error: result.error };
        if (item.check === 'route') { if (!/page changed/i.test(result.error || '')) problems.push(`expected a "page changed" error, got ${result.error || 'a capture'}`); }
        else if (result.error) problems.push(result.error);
        else {
          if (item.engine === 'render' && result.engine !== 'render') problems.push(`expected the one-go render, got ${result.engine}`);
          const mid = segments(result.mid, dpr), quarter = segments(result.quarter, dpr);
          info.mid = show(mid); info.quarter = show(quarter);
          // The 100vh hero is as tall as the viewport was during the capture.
          const hero = item.check === 'long' ? (quarter[0]?.n || 0) + (quarter[1]?.n || 0) : item.check === 'element' ? Math.round(result.height / dpr) : pageInfo.h;
          if (item.check === 'long') {
            if (!isViewport(hero)) problems.push(`the 100vh hero is ${hero} px, not one of the viewport heights ${heights.join(', ')}`);
            if (Math.abs(result.height / dpr - (pageInfo.doc - pageInfo.h + hero)) > 2) problems.push(`height ${result.height / dpr} is not the whole page (${pageInfo.doc - pageInfo.h + hero})`);
            problems.push(...expectRuns(quarter, [{ c: 'R', n: 60 }, { c: 'B', n: hero - 60 }, { c: 'O', n: 500 }, { c: 'C', n: 500 }, { c: 'W', n: 500 }, { c: 'G', n: 500 }, { c: 'O', n: 500 }, { c: 'C', n: 500 }, { c: 'N', n: 200 }]));
            problems.push(...expectRuns(mid, [{ c: 'R', n: 60 }, { c: 'B', n: hero - 60 }, { c: 'O', n: 500 }, { c: 'C', n: 500 }, { c: 'P', n: 200 }, { c: 'W', n: 300 }, { c: 'G', n: 500 }, { c: 'O', n: 500 }, { c: 'C', n: 500 }, { c: 'N', n: 200 }]));
          } else if (item.check === 'shell-render') {
            problems.push(...expectRuns(mid, [{ c: 'R', n: 64 }, { c: 'B', n: 600 }, { c: 'O', n: 600 }, { c: 'C', n: 600 }, { c: 'G', n: 600 }, { c: 'O', n: 600 }, { c: 'N', n: 150 }]));
          } else if (item.check === 'shell-scroll') {
            problems.push(...expectRuns(mid, [{ c: 'B', n: 600 }, { c: 'O', n: 600 }, { c: 'C', n: 600 }, { c: 'G', n: 600 }, { c: 'O', n: 600 }, { c: 'N', n: 150 }]));
          } else if (item.check === 'webgl') {
            problems.push(...expectRuns(mid, [{ c: 'P', n: 400 }, { c: 'O', n: 700 }, { c: 'C', n: 700 }, { c: 'N', n: 200 }]));
          } else if (item.check === 'smooth') {
            problems.push(...expectRuns(mid, [{ c: 'B', n: 800 }, { c: 'O', n: 800 }, { c: 'C', n: 800 }, { c: 'N', n: 200 }]));
          } else if (item.check === 'element') {
            if (!isViewport(hero) || Math.abs(result.width / dpr - pageInfo.w) > 2) problems.push(`expected the ${pageInfo.w}-wide, viewport-tall hero, got ${result.width / dpr} × ${result.height / dpr}`);
          } else if (item.check === 'area') {
            if (Math.abs(result.width / dpr - 300) > 2 || Math.abs(result.height / dpr - 200) > 2) problems.push(`expected a 300 × 200 area, got ${result.width / dpr} × ${result.height / dpr}`);
            problems.push(...expectRuns(mid, [{ c: 'B', n: 200 }]));
          } else if (item.check === 'delay') {
            if (info.elapsedMs < 3000) problems.push(`captured after ${info.elapsedMs} ms, before the 3 second countdown ended`);
            if (Math.abs(result.height / dpr - hero) > 2) problems.push(`expected one viewport, got ${result.height / dpr}`);
          }
        }
      } catch (error) { problems.push(String(error?.message || error)); }
      results.push({ name, pass: problems.length === 0, problems, ...info, mid: undefined, quarter: undefined });
      console.log(`${problems.length ? 'FAIL' : 'ok  '} ${name}  ${info.engine || ''} ${info.width || ''}×${info.height || ''} ${info.elapsedMs ? `${info.elapsedMs} ms` : ''}${problems.length ? `\n     ${problems.join('\n     ')}` : ''}`);
    }
  } finally { await session.close(); }
}
server.close();
rmSync(copy, { recursive: true, force: true });
if (args.out) writeFileSync(args.out, JSON.stringify({ browser, at: new Date().toISOString(), results }, null, 2));
const failed = results.filter(result => !result.pass).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
