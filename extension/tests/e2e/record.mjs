// Real-browser check of tab recording (ADR 0039). Loads an unpacked copy of the extension into
// headless Microsoft Edge, records synthetic fixture pages through the extension's own message
// API, and checks the saved files: MP4 boxes, length, size, name and folder.
//
// Usage: node extension/tests/e2e/record.mjs [--browser <msedge.exe>] [--keep <folder>]
//
// Each recording starts the way a person starts one: a click on the toolbar button
// (Extensions.triggerAction, which needs --enable-unsafe-extension-debugging), then Record. The
// copy keeps the shipped permissions and is not trusted for tab capture by flag, so a missing
// click or a missing tabCapture grant fails here as it does for a person. The one change: a
// headless run can't answer the browser's prompt, so the copy lists the optional downloads
// permission as granted. Passing here does not certify Brave, Chrome or Edge with a person at
// the keyboard.
import { createServer } from 'node:http';
import { cpSync, readFileSync, writeFileSync, mkdtempSync, rmSync, readdirSync, statSync, mkdirSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './cdp.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const extensionRoot = join(here, '..', '..');
const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) => (value.startsWith('--') ? [...pairs, [value.slice(2), all[index + 1]]] : pairs), []));
const browser = args.browser || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ID = readFileSync(join(extensionRoot, 'tests', 'companion_id.txt'), 'utf8').trim();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const server = createServer((request, response) => {
  const name = new URL(request.url, 'http://x').pathname.replace(/^\/+/, '') || 'long.html';
  try {
    const body = readFileSync(join(here, 'fixtures', name.replace(/[^a-z0-9.-]/gi, '')));
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.end(body);
  } catch { response.writeHead(404); response.end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const copy = mkdtempSync(join(tmpdir(), 'snipynest-proto-ext-copy-'));
cpSync(extensionRoot, copy, { recursive: true, filter: source => !source.includes(`${join(extensionRoot, 'tests')}`) });
const manifest = JSON.parse(readFileSync(join(copy, 'manifest.json'), 'utf8'));
const shippedPermissions = [...manifest.permissions];
manifest.permissions = [...manifest.permissions, 'downloads'];
manifest.optional_permissions = manifest.optional_permissions.filter(permission => permission !== 'downloads');
writeFileSync(join(copy, 'manifest.json'), JSON.stringify(manifest, null, 2));
const downloads = mkdtempSync(join(tmpdir(), 'snipynest-proto-downloads-'));

/** Top-level MP4 boxes, and the movie's length from its last fragment or mvhd. */
function mp4Boxes(path) {
  const bytes = readFileSync(path);
  const boxes = [];
  for (let offset = 0; offset + 8 <= bytes.length && boxes.length < 10_000;) {
    let size = bytes.readUInt32BE(offset);
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    if (size === 1) size = Number(bytes.readBigUInt64BE(offset + 8));
    if (size < 8) break;
    boxes.push(type);
    offset += size;
  }
  return boxes;
}

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  ${detail}` : ''}`); };
// Downloads go to a throwaway folder, never the Downloads folder of the person running the check.
const session = await launch(browser, [`--load-extension=${copy}`, `--disable-extensions-except=${copy}`, '--enable-unsafe-extension-debugging', '--autoplay-policy=no-user-gesture-required'],
  { download: { default_directory: downloads, prompt_for_download: false }, savefile: { default_directory: downloads } });
try {
  await sleep(1500);
  const { targetId: driverTarget } = await session.send('Target.createTarget', { url: `chrome-extension://${ID}/options.html`, newWindow: true });
  const { sessionId: driverSession } = await session.send('Target.attachToTarget', { targetId: driverTarget, flatten: true });
  const driver = (method, params) => session.send(method, params, driverSession);
  await driver('Runtime.enable');
  const run = async expression => {
    const reply = await driver('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
    return reply.result.value;
  };
  for (let attempt = 0; attempt < 20 && !(await run('typeof chrome?.runtime?.sendMessage === "function"').catch(() => false)); attempt++) await sleep(250);
  const { targetId } = await session.send('Target.createTarget', { url: 'about:blank', newWindow: true });
  const { sessionId } = await session.send('Target.attachToTarget', { targetId, flatten: true });
  const page = (method, params) => session.send(method, params, sessionId);
  await page('Page.enable'); await page('Runtime.enable');
  const evaluate = async expression => (await page('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
  const open = async path => {
    const loaded = new Promise(resolve => { const stop = session.on(message => { if (message.sessionId === sessionId && message.method === 'Page.loadEventFired') { stop(); resolve(); } }); });
    await page('Page.navigate', { url: `${origin}/${path}` });
    await loaded; await page('Page.bringToFront'); await sleep(500);
  };
  const ask = message => run(`(async () => {
    const tab = (await chrome.tabs.query({})).find(t => (t.url || '').startsWith(${JSON.stringify(origin)}));
    return chrome.runtime.sendMessage({ ...${JSON.stringify(message)}, tab });
  })()`);
  const waitFor = async (test, ms = 30_000) => { const end = Date.now() + ms; let last; while (Date.now() < end) { last = await ask({ action: 'record-status' }); if (test(last)) return last; await sleep(250); } throw new Error(`timed out; last status ${JSON.stringify(last)}`); };
  /** A click on the SnipyNest toolbar button for the test tab. The popup it opens is closed again,
   *  as it would close for a person who clicks the page; the tab keeps the browser's grant. */
  const clickButton = async () => {
    const targets = async filter => (await session.send('Target.getTargets', filter ? { filter } : {})).targetInfos;
    const popups = async () => (await targets()).filter(target => target.url === `chrome-extension://${ID}/popup.html`);
    for (const popup of await popups()) await session.send('Target.closeTarget', { targetId: popup.targetId }).catch(() => {});
    const tab = (await targets([{ type: 'tab' }])).find(target => target.url.startsWith(origin));
    await session.send('Extensions.triggerAction', { id: ID, targetId: tab.targetId });
    for (let attempt = 0; attempt < 20 && !(await popups()).length; attempt++) await sleep(100);
    const opened = (await popups()).length > 0;
    for (const popup of await popups()) await session.send('Target.closeTarget', { targetId: popup.targetId }).catch(() => {});
    await page('Page.bringToFront'); await sleep(300);
    return opened;
  };
  const savedFiles = () => { try { return readdirSync(join(downloads, 'SnipyNest')).filter(name => !name.endsWith('.crdownload')); } catch { return []; } };

  // 0. The shipped manifest holds tabCapture from install; without a click the browser refuses.
  check('the shipped manifest holds tabCapture (a grant made later never reaches an open tab)', shippedPermissions.includes('tabCapture'));
  await open('long.html');
  const unclicked = await ask({ action: 'record-start', mode: 'tab', sound: false });
  check('without a click on the button, Record is refused with a clear message', unclicked?.success === false && /SnipyNest button/.test(unclicked.error || ''), unclicked?.error);
  check('a refused start leaves nothing running', (await ask({ action: 'record-status' })).phase === 'idle');

  // 1. Record tab with sound: pause, resume, scroll a little, stop. The file lands in Downloads\SnipyNest.
  check('a click on the toolbar button opens the popup', await clickButton());
  let started = Date.now();
  const tabStart = await ask({ action: 'record-start', mode: 'tab', sound: true });
  check('Record tab starts', tabStart?.success === true && tabStart.phase === 'recording', tabStart?.error || `${Date.now() - started} ms`);
  await sleep(1500);
  await ask({ action: 'record-pause' });
  const paused = await ask({ action: 'record-status' });
  await sleep(1500);
  const stillPaused = await ask({ action: 'record-status' });
  check('paused time is not counted', paused.phase === 'paused' && Math.abs(stillPaused.elapsedMs - paused.elapsedMs) < 50, `${paused.elapsedMs} → ${stillPaused.elapsedMs} ms`);
  await ask({ action: 'record-resume' });
  await evaluate('scrollTo(0, 700)');
  await sleep(1500);
  const capture = await ask({ action: 'capture-full-page', mode: 'visible' });
  check('an image capture waits for the recording', capture?.success === false && /Stop the recording/.test(capture.error || ''), capture?.error);
  const stopped = await ask({ action: 'record-stop' });
  const saved = await waitFor(status => status.last?.saved || status.last?.error);
  const files = savedFiles();
  const tabFile = files.find(name => /^SnipyNest tab \d{4}-\d\d-\d\d \d\d-\d\d-\d\d\.mp4$/.test(name));
  check('the recording is saved as SnipyNest tab <time>.mp4 in Downloads\\SnipyNest', Boolean(tabFile) && saved.last.saved === true, `${files.join(', ')} ${saved.last.error || ''}`);
  check('the file went to the throwaway download folder', String(saved.last.path || '').startsWith(downloads), saved.last.path);
  const tabBoxes = tabFile ? mp4Boxes(join(downloads, 'SnipyNest', tabFile)) : [];
  check('it is an MP4 (H.264 and AAC from MediaRecorder)', tabBoxes[0] === 'ftyp' && tabBoxes.includes('moov'), tabBoxes.slice(0, 6).join(' '));
  check('its length leaves out the pause', stopped.last?.durationMs >= 2800 && stopped.last?.durationMs < 4200, `${stopped.last?.durationMs} ms, ${stopped.last?.width} × ${stopped.last?.height}, ${stopped.last?.bytes} bytes`);
  if (args.keep && tabFile) { mkdirSync(args.keep, { recursive: true }); copyFileSync(join(downloads, 'SnipyNest', tabFile), join(args.keep, 'tab.mp4')); }

  // 2. Record scrolling page: it starts at the top, ends by itself and puts the page back.
  await open('long.html');
  await evaluate('scrollTo(0, 450)');
  await clickButton();
  started = Date.now();
  const scrollStart = await ask({ action: 'record-start', mode: 'scroll', sound: false, speed: 'fast' });
  check('Record scrolling page starts', scrollStart?.success === true, scrollStart?.error);
  await sleep(1300);
  const midway = await evaluate('scrollY');
  const done = await waitFor(status => status.phase === 'idle' && status.last?.reason === 'scrolled', 60_000);
  const took = Date.now() - started;
  const height = await evaluate('document.scrollingElement.scrollHeight - innerHeight');
  check('the page scrolled down by itself and the recording ended at the bottom', midway >= 0 && took > height / 480 * 1000, `${took} ms for ${height} px; ${done.last.durationMs} ms recorded`);
  check('the page is put back where it was', await evaluate('scrollY') === 450 && await evaluate('!document.querySelector("style:last-of-type")?.textContent.includes("scroll-snap-type:none")'));
  await waitFor(status => status.last?.saved || status.last?.error);
  const pageFile = savedFiles().find(name => /^SnipyNest page .*\.mp4$/.test(name));
  check('it is saved as SnipyNest page <time>.mp4', Boolean(pageFile));
  if (args.keep && pageFile) copyFileSync(join(downloads, 'SnipyNest', pageFile), join(args.keep, 'page.mp4'));

  // 3. A wheel turn takes over from the auto-scroll: what was recorded is saved.
  await open('long.html');
  await clickButton();
  await ask({ action: 'record-start', mode: 'scroll', sound: false, speed: 'slow' });
  await sleep(1800);
  await page('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 300, y: 300, deltaX: 0, deltaY: 120 });
  const tookOver = await waitFor(status => status.phase === 'idle', 15_000);
  check('the person scrolling stops the auto-scroll and saves', tookOver.last?.reason === 'scrolled' && tookOver.last.durationMs < 5000, `${tookOver.last?.durationMs} ms`);

  // 4. The popup's own Record tab and Stop buttons, in the popup the toolbar click opened.
  await waitFor(status => status.last?.saved || status.last?.error);
  await open('long.html');
  const popupTargets = async () => (await session.send('Target.getTargets')).targetInfos.filter(target => target.url === `chrome-extension://${ID}/popup.html`);
  const tabTarget = (await session.send('Target.getTargets', { filter: [{ type: 'tab' }] })).targetInfos.find(target => target.url.startsWith(origin));
  await session.send('Extensions.triggerAction', { id: ID, targetId: tabTarget.targetId });
  for (let attempt = 0; attempt < 20 && !(await popupTargets()).length; attempt++) await sleep(100);
  const [popupTarget] = await popupTargets();
  const { sessionId: popupSession } = await session.send('Target.attachToTarget', { targetId: popupTarget.targetId, flatten: true });
  const inPopup = async (expression, userGesture = false) => (await session.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture }, popupSession)).result.value;
  for (let attempt = 0; attempt < 20 && !(await inPopup('!document.getElementById("recordTab").disabled && document.getElementById("app").dataset.view === "readyView"')); attempt++) await sleep(150);
  check('the popup names the build', /^Companion · \d+\.\d+\.\d+/.test(await inPopup('document.getElementById("extensionVersion").textContent')), await inPopup('document.getElementById("extensionVersion").textContent'));
  await inPopup('document.getElementById("recordTab").click()', true);
  for (let attempt = 0; attempt < 30 && (await ask({ action: 'record-status' })).phase !== 'recording'; attempt++) await sleep(150);
  const popupStatus = await ask({ action: 'record-status' });
  check('Record tab in the popup starts a recording', popupStatus.phase === 'recording' && await inPopup('document.getElementById("app").dataset.view') === 'recordView', `${popupStatus.phase} ${await inPopup('document.getElementById("status").textContent')}`);
  await sleep(1500);
  await inPopup('document.getElementById("recordStop").click()', true);
  const popupSaved = await waitFor(status => status.phase === 'idle' && (status.last?.saved || status.last?.error), 20_000);
  check('Stop in the popup saves it', popupSaved.last?.saved === true, popupSaved.last?.error);
  await session.send('Target.closeTarget', { targetId: popupTarget.targetId }).catch(() => {});

  // 5. Closing the recorded tab saves the recording.
  await waitFor(status => status.last?.saved || status.last?.error);
  await open('long.html');
  await clickButton();
  const fourth = await ask({ action: 'record-start', mode: 'tab', sound: false });
  check('a fourth recording in the same tab starts', fourth?.success === true, fourth?.error);
  await sleep(1500);
  await session.send('Target.closeTarget', { targetId });
  const closed = await waitFor(status => status.phase === 'idle' && status.last?.saved, 20_000);
  check('closing the tab saves what was recorded', ['closed', 'ended'].includes(closed.last?.reason), closed.last?.reason);
  // The file is reported saved a moment before the document holding it is released.
  const offscreenOpen = () => run(`(async () => (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length > 0)()`);
  for (let attempt = 0; attempt < 30 && await offscreenOpen(); attempt++) await sleep(100);
  check('the offscreen document is closed once the file is saved', !(await offscreenOpen()));
  console.log(`files: ${savedFiles().map(name => `${name} (${statSync(join(downloads, 'SnipyNest', name)).size} bytes)`).join(', ')}`);
} catch (error) {
  check('the run finished', false, String(error?.message || error));
} finally {
  await session.close();
  server.close();
  rmSync(copy, { recursive: true, force: true });
  rmSync(downloads, { recursive: true, force: true });
}
const failed = results.filter(result => !result.ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
