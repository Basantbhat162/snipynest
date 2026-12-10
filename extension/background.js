import { createCaptureController } from './capture-core.mjs';
import { stageChunk, copyStaged } from './clipboard-delivery.mjs';
import { preparePage, scrollPage, checkPage, restorePage, cancelSelection } from './page-capture.mjs';
import { createRecordingControl } from './record-control.mjs';

let creatingOffscreen;
let sessionId;
let requestTab;
let captureMode = "full";
let outputFormat = 'png';
let keepResult = false;
let settleMs = 0;
let freezeAnimations = true;
let countdown = null;
let starting = false;
let lastStatus = {phase:'idle',message:'Ready to capture.'};
let deliveryCopied = false;
let resultIdentity;
// A finished capture nobody could copy yet: the next popup copies it once while it is fresh.
let pendingCopy = null;
const PENDING_COPY_MS = 120_000;

// Diagnostics survive a service-worker restart in session storage (never page content).
const diagnostics = [];
const restoredDiagnostics = (async () => {
  try { diagnostics.unshift(...((await chrome.storage?.session?.get('diagnostics'))?.diagnostics || [])); } catch {}
})();
function trace(event) {
  diagnostics.push({at:Date.now(),...event});
  if (diagnostics.length > 100) diagnostics.splice(0, diagnostics.length - 100);
  try { void chrome.storage?.session?.set({diagnostics})?.catch?.(() => {}); } catch {}
}

// A badge left from a capture before the worker restarted ("PNG", "100") means nothing now.
function resetBadge() {
  try {
    chrome.action?.setBadgeText?.({ text: '' })?.catch?.(() => {});
    chrome.action?.setTitle?.({ title: 'SnipyNest Web Snip' })?.catch?.(() => {});
  } catch {}
}
resetBadge();
chrome.runtime.onInstalled?.addListener?.(() => {
  resetBadge();
  // Settings of features removed in 2.1: the one-go render and the desktop-key connection.
  try { void chrome.storage?.local?.remove?.(['captureEngine', 'renderExplained', 'desktopKeys', 'desktopControl'])?.catch?.(() => {}); } catch {}
});

async function ensureOffscreen() {
  const existing = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [chrome.runtime.getURL('offscreen.html')] });
  if (existing.length) return;
  if (!creatingOffscreen) creatingOffscreen = chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['CLIPBOARD', 'BLOBS', 'USER_MEDIA'], justification: 'Compose a full-page PNG and write it to the system clipboard, and record a tab the person chose to record.' }).finally(() => { creatingOffscreen = null; });
  await creatingOffscreen;
}

// The browser refuses scripts on its own pages, the extension store and its PDF viewer.
// A missing host permission ("must request permission") is a different problem and keeps its own message.
const PROTECTED_PAGE = /cannot be scripted|extensions gallery|cannot access a (chrome|edge|brave|about)|contents of url "?(chrome-extension|edge-extension|extension):/i;
const STORE_PAGE = /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore|microsoftedge\.microsoft\.com\/addons)(\/|$)/i;
const PROTECTED_MESSAGE = 'The browser does not let extensions capture this page (extension stores, PDF viewers and browser pages). Open a normal webpage, or use SnipyNest Screen snip.';

/** Browser error text in plain words. */
function plainError(message) {
  const text = String(message || '');
  if (PROTECTED_PAGE.test(text)) return PROTECTED_MESSAGE;
  if (/Could not establish connection|Receiving end does not exist/i.test(text)) return 'The capture service restarted. Try again.';
  if (/'<all_urls>'|activeTab.*permission|must request permission/i.test(text)) return 'Click the SnipyNest button on this page first, then try again.';
  if (/No tab with id|Tabs cannot be edited right now/i.test(text)) return 'The tab closed or changed. Open the page and try again.';
  if (/image processor|offscreen/i.test(text)) return 'The capture could not be finished. Try again, or close some tabs first.';
  return text;
}

/** How long one script call in the page may take. A page dialog (alert, "Leave site?") would
 *  otherwise hold the capture forever, and every later capture would say one is running. */
const INJECT_LIMIT_MS = 15_000;
async function inject(tab, func, args = [], limit = INJECT_LIMIT_MS) {
  let results, timer;
  try {
    results = await Promise.race([
      chrome.scripting.executeScript({ target: { tabId: tab.id }, func, args }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('The page did not respond. Close any dialog on the page and try again.')), limit); }),
    ]);
  }
  catch (error) { throw new Error(plainError(error?.message || error)); }
  finally { clearTimeout(timer); }
  if (!results?.[0]) throw new Error('Could not access this page. Reload it and try again.');
  const result = results[0].result;
  if (result?.__captureError) throw new Error(result.__captureError);
  return result;
}

async function offscreen(action, data) {
  let timeout;
  let response;
  try {
    response = await Promise.race([
      chrome.runtime.sendMessage({ target: 'offscreen', action, data }),
      // Encoding a long page (and its PDF) can take far longer than one frame.
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Making the image took too long. Zoom out or close some tabs and try again.')), action === 'finish' ? 90_000 : 20_000); }),
    ]);
  } finally { clearTimeout(timeout); }
  if (!response?.success) throw new Error(plainError(response?.error) || 'The capture could not be finished. Try again.');
  return response;
}

const pageAddress = url => String(url || '').replace(/#.*$/, '');

/** Copies a finished capture inside the captured page, when that page has focus. */
async function copyInPage(tab, resultId) {
  // Don't move megabytes into a page that can't write the clipboard anyway.
  if (await inject(tab, () => document.hasFocus()) !== true) return false;
  const parts = { pdf: 0 };
  for (const kind of ['png', 'pdf']) {
    let first;
    try { first = await offscreen('clipboard-chunk', { resultId, kind, index: 0 }); }
    catch { if (kind === 'png') return false; continue; }
    parts[kind] = first.count;
    if (!await inject(tab, stageChunk, [sessionId, kind, 0, first.part])) return false;
    for (let index = 1; index < first.count; index++) {
      const { part } = await offscreen('clipboard-chunk', { resultId, kind, index });
      if (!await inject(tab, stageChunk, [sessionId, kind, index, part])) return false;
    }
  }
  return await inject(tab, copyStaged, [sessionId, resultId, parts.png, parts.pdf]) === true;
}

/** One owner per capture: the popup when it is open and focused (it was clicked), otherwise the
 *  captured page when it has focus (a browser shortcut). Returns where the copy happens. */
async function deliver(result) {
  const popup = await chrome.runtime.sendMessage({ target: 'popup', action: 'deliver-capture', resultId: result.resultId }).catch(() => null);
  if (popup?.accepted) { trace({stage:'copy',path:'popup',outcome:'handed over'}); return 'popup'; }
  try {
    if (await copyInPage(requestTab, result.resultId)) { trace({stage:'copy',path:'page',outcome:'copied'}); return 'page'; }
    trace({stage:'copy',path:'page',outcome:'skipped',reason:'the page did not have focus'});
  } catch (error) { trace({stage:'copy',path:'page',outcome:'failed',reason:String(error?.message || error)}); }
  return null;
}

const controller = createCaptureController({
  now: () => Date.now(),
  sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
  getTab: async () => {
    const tab = requestTab || (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
    if (!tab || !/^(https?:|file:)/i.test(tab.url || '')) throw new Error('Open a normal webpage. Browser settings, the extension store, and PDF viewers cannot be captured.');
    if (STORE_PAGE.test(tab.url)) throw new Error(PROTECTED_MESSAGE);
    keepResult = false;
    sessionId = crypto.randomUUID();
    requestTab = tab;
    trace({stage:'start',session:sessionId,mode:captureMode});
    return tab;
  },
  // Picking an Area or Element waits for the person; a long page is scrolled through once.
  prepare: tab => inject(tab, preparePage, [sessionId, captureMode, settleMs, { freeze: freezeAnimations }], ['area', 'element'].includes(captureMode) ? 10 * 60_000 : 120_000),
  scroll: (tab, y, hidePinned) => inject(tab, scrollPage, [sessionId, y, hidePinned]),
  assertActive: async tab => {
    // A visible-frame capture needs the tab in front.
    const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    const windowState = await chrome.windows.get(tab.windowId);
    if (active?.id !== tab.id) throw new Error('The active tab changed. Return to the original tab and try again.');
    if (windowState.state === 'minimized') throw new Error('Restore the browser window before capturing.');
    if (active?.url && pageAddress(active.url) !== pageAddress(tab.url)) throw new Error('The page changed while capturing (it moved to another address). Try again.');
    const sameDocument = await inject(tab, checkPage, [sessionId]);
    if (!sameDocument) throw new Error('The page navigated or reloaded during capture. Try again on the loaded page.');
  },
  capture: tab => chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' }),
  start: async metrics => { await ensureOffscreen(); await offscreen('start', {...metrics,outputFormat}); },
  append: (_, frame) => { trace({stage:'frame',y:frame.y}); return offscreen('append', frame); },
  finish: async () => {
    const result = await offscreen('finish');
    keepResult = Boolean(result.resultAvailable); resultIdentity = result.resultId;
    trace({stage:'copy',path:'offscreen',outcome:result.copied ? 'copied' : 'failed',reason:result.copied ? undefined : 'no focus'});
    if (result.copied === false && !result.partial) {
      const where = await deliver(result);
      if (where === 'page') { result.copied = true; delete result.warning; }
      else if (where === 'popup') { result.copied = 'popup'; delete result.warning; }
      else pendingCopy = { resultId: result.resultId, until: Date.now() + PENDING_COPY_MS };
    }
    deliveryCopied = result.copied === true;
    return result;
  },
  finishPartial: async () => { const result = await offscreen('finish',{partial:true}); keepResult = Boolean(result.resultAvailable); resultIdentity=result.resultId; return result; },
  cleanup: tab => inject(tab, restorePage, [sessionId]),
  release: async () => {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [chrome.runtime.getURL('offscreen.html')] });
    if (contexts.length) {
      let recordingHeld = false;
      try { const reply = await offscreen('abort'); keepResult = Boolean(reply.resultAvailable) || keepResult; recordingHeld = reply.recording === true; } catch {}
      // A tab recording lives in the same document: it is never closed under one.
      if (!keepResult && !recordingHeld && !recording.isActive()) await chrome.offscreen.closeDocument();
    }
  },
  publish: status => publishStatus({...status,tabId:requestTab?.id,sourceUrl:requestTab?.url,sessionId,copied:deliveryCopied || status.copied}),
});

function publishStatus(status) {
  const waitingCopy = status.phase === 'complete' && status.copied === false && !status.partial;
  if (status.phase === 'complete' && status.copied === 'popup') status = {...status, message: 'Copying…'};
  if (waitingCopy) status = {...status, message: 'Capture ready. Click the SnipyNest button to copy it.'};
  lastStatus = status;
  trace({stage:status.phase,message:status.phase === 'error' ? status.message : undefined});
  chrome.runtime.sendMessage({ target: 'popup', action: 'capture-status', status }).catch(() => {});
  const label = status.phase === 'waiting' ? String(status.seconds) : status.busy ? `${Math.round((status.progress || 0) * 100)}` : status.phase === 'error' ? '!' : waitingCopy ? 'PNG' : '';
  chrome.action.setBadgeText({ text: label }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ color: status.phase === 'error' ? '#b84040' : '#116b66' }).catch(() => {});
  chrome.action.setTitle({ title: waitingCopy ? 'Click SnipyNest to copy your capture' : status.message }).catch(() => {});
}

const MODES = ['visible','full','feed','region','area','element'];

async function beginCapture(tab, mode = 'full', slow = false, format = 'png', saveSettings = true, options = {}) {
  if (starting || controller.getStatus().busy) return Promise.resolve({ success: false, error: 'A capture is already running.' });
  if (recording.isActive()) return Promise.resolve({ success: false, error: 'A tab is being recorded. Stop the recording first.' });
  starting = true;
  pendingCopy = null;
  requestTab = tab; captureMode = MODES.includes(mode) ? mode : 'full'; outputFormat = format; settleMs = slow ? 1400 : 0; deliveryCopied=false;
  freezeAnimations = options.freeze !== false;
  if (saveSettings) try { await chrome.storage?.local?.set({captureSettings:{mode:captureMode,slow,format,freeze:freezeAnimations}}); } catch {}
  let result;
  try {
    if (options.delay > 0) {
      // In 3 seconds: time to open a menu or hover a control on the page first.
      const waited = await new Promise(resolve => {
        let seconds = Math.min(10, Math.round(options.delay));
        const tick = () => {
          if (seconds <= 0) { countdown = null; resolve(true); return; }
          publishStatus({ phase: 'waiting', busy: true, seconds, tabId: tab?.id, sourceUrl: tab?.url, message: `Capturing in ${seconds}…` });
          seconds -= 1;
          countdown.timer = setTimeout(tick, 1000);
        };
        countdown = { cancel: () => { clearTimeout(countdown?.timer); countdown = null; resolve(false); } };
        tick();
      });
      if (!waited) { result = { success: false, error: 'Capture cancelled.' }; publishStatus({ phase: 'cancelled', message: 'Capture cancelled.' }); return result; }
    }
    result = await controller.capture();
  } finally { starting = false; }
  return result;
}
// Tab recording (ADR 0039): the offscreen document records, the file goes to Downloads\SnipyNest.
async function closeOffscreenIfIdle() {
  try {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [chrome.runtime.getURL('offscreen.html')] });
    if (!contexts.length || starting || controller.getStatus().busy) return;
    if ((await offscreen('idle')).idle) await chrome.offscreen.closeDocument();
  } catch {}
}
const recording = createRecordingControl({
  chrome, inject, offscreen, ensureOffscreen, closeOffscreenIfIdle,
  isCapturing: () => starting || controller.getStatus().busy,
  publish: status => {
    trace({ stage: `record-${status.phase}`, message: status.error, detail: status.detail });
    chrome.runtime.sendMessage({ target: 'popup', action: 'recording-status', status }).catch(() => {});
  },
});
async function recordSettings() {
  try { return (await chrome.storage?.local?.get('recordSettings'))?.recordSettings || {}; } catch { return {}; }
}
chrome.tabs.onRemoved?.addListener?.(tabId => void recording.tabRemoved(tabId));
chrome.tabs.onUpdated?.addListener?.((tabId, change) => void recording.tabUpdated(tabId, change));

const captureOptions = request => ({ freeze: request.freeze !== false, delay: request.delay === 3 ? 3 : 0 });
chrome.commands.onCommand.addListener((command, tab) => {
  // Preserve the old command ID so an installed Alt+Shift+S binding becomes a
  // visible snapshot on update; scrolling capture has its own new command.
  if (command === 'record-tab') {
    // The same key starts and stops; a paused recording is stopped too.
    void (async () => {
      if (recording.isActive()) { await recording.stop(); return; }
      const settings = await recordSettings();
      const started = await recording.start(tab, { mode: 'tab', sound: settings.sound !== false });
      if (!started.success) {
        chrome.action.setBadgeText({ text: '!' }).catch(() => {});
        chrome.action.setBadgeBackgroundColor({ color: '#b84040' }).catch(() => {});
        chrome.action.setTitle({ title: started.error }).catch(() => {});
      }
    })();
    return;
  }
  if (!['capture-full-page','capture-long-page','capture-full-page-pdf'].includes(command)) return;
  void (async()=>{
    let settings;
    try { settings = (await chrome.storage?.local?.get('captureSettings'))?.captureSettings; } catch {}
    await beginCapture(tab, command === 'capture-full-page' ? 'visible' : 'full', command !== 'capture-full-page' && settings?.slow === true, command === 'capture-full-page-pdf' ? 'pdf' : 'png', false, { freeze: settings?.freeze !== false });
  })();
});
function markCopied(resultId) {
  deliveryCopied = true; pendingCopy = null;
  lastStatus = {...lastStatus, copied: true, message: 'Copied to clipboard.'}; delete lastStatus.warning;
  chrome.action.setTitle({title: lastStatus.message}).catch(() => {});
  chrome.runtime.sendMessage({target:'popup',action:'capture-status',status:lastStatus}).catch(() => {});
  chrome.action.setBadgeText({text:''}).catch(() => {});
  trace({stage:'copy',path:'popup',outcome:'copied',resultId});
}
chrome.runtime.onMessage.addListener((request, sender, respond) => {
  if (sender.id !== chrome.runtime.id || request.target === 'offscreen' || request.target === 'popup') return;
  if (request.action === 'capture-status') {
    // A capture nobody could copy yet is copied by the next popup, once, while it is fresh.
    const copyNow = pendingCopy && pendingCopy.until > Date.now() && pendingCopy.resultId === resultIdentity && !deliveryCopied ? pendingCopy.resultId : undefined;
    respond({...lastStatus, busy: starting || controller.getStatus().busy, ...(copyNow ? { copyPending: copyNow } : {})}); return;
  }
  if (request.action === 'capture-settings') {
    (async()=>{try {return (await chrome.storage?.local?.get('captureSettings'))?.captureSettings || {};} catch {return {};}})().then(respond);return true;
  }
  if (request.action === 'diagnostics') { restoredDiagnostics.then(() => respond({version:chrome.runtime.getManifest?.().version,events:diagnostics})); return true; }
  if (request.action === 'copy-complete') {
    if (!request.resultId || request.resultId !== resultIdentity) {respond({success:false});return;}
    markCopied(request.resultId); respond({success:true}); return;
  }
  if (request.action === 'copy-failed') {
    trace({stage:'copy',path:'popup',outcome:'failed',reason:String(request.reason || '').slice(0, 200)});
    if (request.resultId && request.resultId === resultIdentity && !deliveryCopied) {
      pendingCopy = { resultId: request.resultId, until: Date.now() + PENDING_COPY_MS };
      publishStatus({...lastStatus, copied: false});
    }
    respond({success:true}); return;
  }
  if (request.action === 'claim-copy') {
    // The popup asks before copying a pending capture, so it is copied once.
    const allowed = pendingCopy?.resultId === request.resultId && pendingCopy.until > Date.now() && !deliveryCopied;
    if (allowed) pendingCopy = null;
    respond({success:Boolean(allowed)}); return;
  }
  if (request.action === 'auto-scroll-done') { void recording.scrollDone(sender.tab?.id, request.token); respond({ success: true }); return; }
  if (request.action === 'recording-ended') { void recording.ended(request.reason); respond({ success: true }); return; }
  if (request.action === 'record-start') {
    const options = { mode: request.mode === 'scroll' ? 'scroll' : 'tab', sound: request.sound !== false, speed: ['slow', 'normal', 'fast'].includes(request.speed) ? request.speed : 'normal' };
    void chrome.storage?.local?.set({ recordSettings: { sound: options.sound, speed: options.speed } })?.catch?.(() => {});
    recording.start(request.tab, options).then(respond); return true;
  }
  if (request.action === 'record-stop') { recording.stop().then(respond); return true; }
  if (request.action === 'record-pause') { recording.pause().then(respond); return true; }
  if (request.action === 'record-resume') { recording.resume().then(respond); return true; }
  if (request.action === 'record-discard') { recording.discard().then(respond); return true; }
  if (request.action === 'record-status') { recording.status().then(respond); return true; }
  if (request.action === 'record-settings') { recordSettings().then(respond); return true; }
  if (request.action === 'record-show') { recording.show().then(shown => respond({ success: shown })); return true; }
  if (request.action === 'cancel-capture') { countdown?.cancel(); controller.cancel(); if(requestTab)void inject(requestTab,cancelSelection).catch(()=>{}); respond({ success: true }); return; }
  if (request.action === 'capture-full-page') { beginCapture(request.tab, MODES.includes(request.mode) ? request.mode : 'full', request.slow === true, request.format === 'pdf' ? 'pdf' : 'png', true, captureOptions(request)).then(respond); return true; }
  if (request.action === 'start-capture') {
    if (starting || controller.getStatus().busy) { respond({ success: false, error: 'A capture is already running.' }); return; }
    void beginCapture(request.tab, MODES.includes(request.mode) ? request.mode : 'full', request.slow === true, request.format === 'pdf' ? 'pdf' : 'png', true, captureOptions(request));
    respond({ success: true }); return;
  }
  if (request.action === 'result-preview' || request.action === 'retry-copy') {
    offscreen(request.action).then(respond).catch(error => respond({ success: false, error: error.message })); return true;
  }
});
