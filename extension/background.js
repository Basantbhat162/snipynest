import { createCaptureController } from './capture-core.mjs';
import { copyInCapturedPage } from './clipboard-delivery.mjs';
import { createDesktopControl } from './desktop-control.mjs';
import { preparePage, scrollPage, checkPage, restorePage, cancelSelection } from './page-capture.mjs';

let creatingOffscreen;
let sessionId;
let requestTab;
let captureMode = "full";
let outputFormat = 'png';
let keepResult = false;
let settleMs = 250;
let freezeAnimations = true;
// Engine A renders the page through the browser's debugging protocol (optional permission);
// Engine B scrolls and stitches visible frames. A failed render falls back to B once.
let engine = 'scroll';
let forceScroll = false;
let renderMetrics = null;
let attachedTab = null;
let renderLost = false;
let heldError = null;
let countdown = null;
// The browser keeps its debugging bar open for a few seconds after a render and then the page grows.
let barClosing = null;
let starting = false;
let lastStatus = {phase:'idle',message:'Ready to capture.'};
let deliveryCopied = false;
let resultIdentity;
let pendingDelivery;
let captureRevision = 0;
const diagnostics = [];
function trace(event) {
  diagnostics.push({at:Date.now(),...event});
  if (diagnostics.length > 100) diagnostics.shift();
}
async function ensureOffscreen() {
  const existing = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [chrome.runtime.getURL('offscreen.html')] });
  if (existing.length) return;
  if (!creatingOffscreen) creatingOffscreen = chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['CLIPBOARD', 'BLOBS'], justification: 'Compose a full-page PNG and write it to the system clipboard.' }).finally(() => { creatingOffscreen = null; });
  await creatingOffscreen;
}

// The browser refuses scripts on its own pages, the extension store and its PDF viewer.
// A missing host permission ("must request permission") is a different problem and keeps its own message.
const PROTECTED_PAGE = /cannot be scripted|extensions gallery|cannot access a (chrome|edge|brave|about)|contents of url "?(chrome-extension|edge-extension|extension):/i;
const STORE_PAGE = /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore|microsoftedge\.microsoft\.com\/addons)(\/|$)/i;
const PROTECTED_MESSAGE = 'The browser does not let extensions capture this page (extension stores, PDF viewers and browser pages). Open a normal webpage, or use SnipyNest Screen snip.';

async function inject(tab, func, args = []) {
  let results;
  try { results = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func, args }); }
  catch (error) { throw PROTECTED_PAGE.test(error?.message || '') ? new Error(PROTECTED_MESSAGE) : error; }
  if (!results[0]) throw new Error('Could not access this page. Reload it and try again.');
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
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Image processing timed out. Zoom out or close some tabs and try again.')), action === 'finish' ? 90_000 : 20_000); }),
    ]);
  } finally { clearTimeout(timeout); }
  if (!response?.success) throw new Error(response?.error || 'The image processor did not respond. Reload the extension and try again.');
  return response;
}


const RENDER_MODES = new Set(['full', 'element']);
const pageAddress = url => String(url || '').replace(/#.*$/, '');

async function renderAllowed() {
  if (forceScroll || !RENDER_MODES.has(captureMode)) return false;
  try {
    if ((await chrome.storage?.local?.get('captureEngine'))?.captureEngine === 'scroll') return false;
    return Boolean(chrome.debugger && await chrome.permissions?.contains?.({ permissions: ['debugger'] }));
  } catch { return false; }
}
async function detach() {
  const target = attachedTab;
  attachedTab = null;
  if (target !== null) {
    await chrome.debugger.detach({ tabId: target }).catch(() => {});
    if (barClosing?.tabId === target) barClosing.at = Date.now();
  }
}
const viewportHeight = tab => inject(tab, () => window.innerHeight).catch(() => null);
/** A frame-by-frame capture fails if the page resizes under it, so wait for the bar to close. */
async function waitForDebuggingBar(tab) {
  const closing = barClosing;
  if (!closing || closing.tabId !== tab.id || !closing.at) return;
  barClosing = null;
  const until = closing.at + 7000;
  while (Date.now() < until) {
    const height = await viewportHeight(tab);
    if (height === null || Math.abs(height - closing.height) <= 1) return;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
}
chrome.debugger?.onDetach?.addListener?.((source) => {
  // The person pressed Cancel on the browser's debugging bar, or DevTools took over the tab.
  if (source.tabId === attachedTab) { attachedTab = null; renderLost = true; }
});

const controller = createCaptureController({
  now: () => Date.now(),
  sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
  getTab: async () => {
    const tab = requestTab || (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
    if (!tab || !/^(https?:|file:)/i.test(tab.url || '')) throw new Error('Open a normal webpage. Browser settings, the extension store, and PDF viewers cannot be captured.');
    if (STORE_PAGE.test(tab.url)) throw new Error(PROTECTED_MESSAGE);
    keepResult = false; engine = 'scroll';
    sessionId = crypto.randomUUID();
    requestTab = tab;
    trace({stage:'start',session:sessionId,mode:captureMode});
    return tab;
  },
  prepare: async tab => {
    engine = 'scroll'; renderMetrics = null; renderLost = false;
    if (await renderAllowed()) {
      const before = await viewportHeight(tab);
      try {
        if (before !== null && barClosing?.tabId !== tab.id) barClosing = { tabId: tab.id, height: before, at: 0 };
        await chrome.debugger.attach({ tabId: tab.id }, '1.3'); attachedTab = tab.id; engine = 'render';
        // The browser's debugging bar can shrink the page as it appears: measure after it settles.
        await new Promise(resolve => setTimeout(resolve, 150));
      }
      catch (error) { trace({stage:'render-unavailable',message:String(error?.message || error)}); }
    }
    if (engine === 'scroll') await waitForDebuggingBar(tab);
    trace({stage:'engine',engine});
    const metrics = await inject(tab, preparePage, [sessionId, captureMode, settleMs, { freeze: freezeAnimations, engine }]);
    if (metrics?.engine === 'render') renderMetrics = metrics;
    else if (engine === 'render') { engine = 'scroll'; await detach(); }
    return metrics;
  },
  scroll: async (tab, y, hidePinned) => {
    if (renderMetrics) {
      // Tiles come from one laid-out page: nothing scrolls, the last tile overlaps the one before.
      const m = renderMetrics;
      return { y: Math.max(0, Math.min(y, m.totalHeight - m.viewportHeight)), viewportWidth: m.viewportWidth, viewportHeight: m.viewportHeight };
    }
    return inject(tab, scrollPage, [sessionId, y, hidePinned]);
  },
  assertActive: async tab => {
    if (!renderMetrics) {
      // A visible-frame capture needs the tab in front; the render engine works in the background.
      const [active] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
      const windowState = await chrome.windows.get(tab.windowId);
      if (active?.id !== tab.id) throw new Error('The active tab changed. Return to the original tab and try again.');
      if (windowState.state === 'minimized') throw new Error('Restore the browser window before capturing.');
      if (active?.url && pageAddress(active.url) !== pageAddress(tab.url)) throw new Error('The page changed while capturing (it moved to another address). Try again.');
    } else {
      if (renderLost) throw new Error('The browser stopped the one-go render.');
      const current = await chrome.tabs.get?.(tab.id).catch(() => null);
      if (current?.url && pageAddress(current.url) !== pageAddress(tab.url)) throw new Error('The page changed while capturing (it moved to another address). Try again.');
    }
    const sameDocument = await inject(tab, checkPage, [sessionId]);
    if (!sameDocument) throw new Error('The page navigated or reloaded during capture. Try again on the loaded page.');
  },
  capture: async (tab, y) => {
    if (!renderMetrics) return chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    const m = renderMetrics;
    const shot = await chrome.debugger.sendCommand({ tabId: tab.id }, 'Page.captureScreenshot', {
      format: 'png', captureBeyondViewport: true, fromSurface: true,
      clip: { x: m.origin.x, y: m.origin.y + y, width: m.viewportWidth, height: m.viewportHeight, scale: 1 },
    });
    if (!shot?.data) throw new Error('The browser did not return the rendered page.');
    return `data:image/png;base64,${shot.data}`;
  },
  start: async metrics => { await ensureOffscreen(); await offscreen('start', {...metrics,outputFormat}); },
  append: (_, frame) => { trace({stage:'frame',y:frame.y}); return offscreen('append', frame); },
  finish: async () => {
    const result = await offscreen('finish');
    keepResult = Boolean(result.resultAvailable); resultIdentity = result.resultId;
    if (result.copied === false && !result.partial) {
      // Try the still-focused captured document without opening a tab or stealing focus.
      // A document token prevents writing a prior capture after navigation.
      try {
        const payload = await offscreen('clipboard-payload', {resultId: result.resultId});
        const copied = await inject(requestTab, copyInCapturedPage, [sessionId, payload.base64, payload.pdfBase64]);
        if (copied === true) { result.copied = true; delete result.warning; }
      } catch { trace({stage:'clipboard-pending'}); }
    }
    deliveryCopied = result.copied === true;
    return result;
  },
  finishPartial: async () => { const result = await offscreen('finish',{partial:true}); keepResult = Boolean(result.resultAvailable); resultIdentity=result.resultId; return result; },
  cleanup: async tab => {
    try { await inject(tab, restorePage, [sessionId]); }
    finally { renderMetrics = null; await detach(); }
  },
  release: async () => {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [chrome.runtime.getURL('offscreen.html')] });
    if (contexts.length) {
      try { keepResult=Boolean((await offscreen('abort')).resultAvailable) || keepResult; } catch {}
      if (!keepResult) await chrome.offscreen.closeDocument();
    }
  },
  publish: status => {
    status = {...status,tabId:requestTab?.id,sourceUrl:requestTab?.url,sessionId,copied:deliveryCopied || status.copied,engine};
    // A failed render is retried with scroll and stitch; its error is not the final word.
    if (status.phase === 'error' && engine === 'render' && !forceScroll) { heldError = status; return; }
    publishStatus(status);
  },
});

function publishStatus(status) {
  lastStatus = status;
  trace({stage:status.phase,message:status.phase === 'error' ? status.message : undefined});
  chrome.runtime.sendMessage({ target: 'popup', action: 'capture-status', status }).catch(() => {});
  const label = status.phase === 'waiting' ? String(status.seconds) : status.busy ? `${Math.round((status.progress || 0) * 100)}` : status.phase === 'error' ? '!' : status.resultAvailable && status.copied === false ? 'PNG' : '';
  chrome.action.setBadgeText({ text: label }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ color: status.phase === 'error' ? '#b84040' : '#116b66' }).catch(() => {});
  chrome.action.setTitle({ title: status.message }).catch(() => {});
}

const MODES = ['visible','full','feed','region','area','element'];
async function runCapture() {
  heldError = null; forceScroll = false;
  let result = await controller.capture();
  if (!result.success && heldError && !/cancel/i.test(result.error || '')) {
    trace({stage:'render-fallback',message:result.error});
    forceScroll = true;
    try { result = await controller.capture(); } finally { forceScroll = false; }
  } else if (heldError) publishStatus(heldError);
  heldError = null;
  return result;
}

async function beginCapture(tab, mode = 'full', slow = false, format = 'png', saveSettings = true, options = {}) {
  if (starting || controller.getStatus().busy) return Promise.resolve({ success: false, error: 'A capture is already running.' });
  starting = true;
  const revision = ++captureRevision;
  pendingDelivery = null;
  requestTab = tab; captureMode = MODES.includes(mode) ? mode : 'full'; outputFormat = format; settleMs = slow ? 1400 : mode === 'visible' ? 0 : 250; deliveryCopied=false;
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
    result = await runCapture();
  } finally { starting = false; }
  const completedId = resultIdentity, sourceTab = requestTab;
  if (result?.success && result.copied === false && result.resultAvailable && !result.partial && resultIdentity) {
    try {
      // An offscreen document cannot take focus. Complete delivery in an extension
      // window only while the user is still on the captured tab.
      const popup = await chrome.runtime.sendMessage({target:'popup',action:'deliver-capture',resultId:completedId}).catch(()=>null);
      if (!popup?.accepted && revision === captureRevision && !deliveryCopied) {
        const [active] = await chrome.tabs.query({active:true,windowId:sourceTab.windowId});
        const source = await chrome.windows.get(sourceTab.windowId);
        if (revision === captureRevision && !deliveryCopied && source.focused && active?.id === sourceTab.id) {
          pendingDelivery = {resultId:completedId,expires:Date.now()+30_000};
          await chrome.windows.create({type:'popup',focused:true,width:440,height:400,url:chrome.runtime.getURL(`result.html?deliver=${encodeURIComponent(completedId)}`)});
        }
      }
    } catch { trace({stage:'delivery-window-unavailable'}); }
  }
  return result;
}
const captureOptions = request => ({ freeze: request.freeze !== false, delay: request.delay === 3 ? 3 : 0 });
chrome.commands.onCommand.addListener((command, tab) => {
  // Preserve the old command ID so an installed Alt+Shift+S binding becomes a
  // visible snapshot on update; scrolling capture has its own new command.
  if (!['capture-full-page','capture-long-page','capture-full-page-pdf'].includes(command)) return;
  void (async()=>{
    let settings;
    try { settings = (await chrome.storage?.local?.get('captureSettings'))?.captureSettings; } catch {}
    await beginCapture(tab, command === 'capture-full-page' ? 'visible' : 'full', command !== 'capture-full-page' && settings?.slow === true, command === 'capture-full-page-pdf' ? 'pdf' : 'png', false, { freeze: settings?.freeze !== false });
  })();
});
chrome.runtime.onMessage.addListener((request, sender, respond) => {
  if (sender.id !== chrome.runtime.id || request.target === 'offscreen' || request.target === 'popup') return;
  if (request.action==='desktop-control-status'){respond(desktopControl.status());return;}
  if (request.action==='desktop-control-set'){desktopControl.setEnabled(request.enabled).then(respond).catch(error=>respond({connected:false,message:error.message}));return true;}
  if (request.action === 'capture-status') { respond({...lastStatus,busy:starting || controller.getStatus().busy}); return; }
  if (request.action === 'capture-settings') {
    (async()=>{try {return (await chrome.storage?.local?.get('captureSettings'))?.captureSettings || {};} catch {return {};}})().then(respond);return true;
  }
  if (request.action === 'diagnostics') { respond({version:chrome.runtime.getManifest?.().version,events:diagnostics});return; }
  if (request.action === 'copy-complete') {
    if (!request.resultId || request.resultId !== resultIdentity) {respond({success:false});return;}
    deliveryCopied=true;lastStatus={...lastStatus,copied:true,message:'Copied to clipboard.'};delete lastStatus.warning;
    pendingDelivery=null;
    chrome.action.setTitle({title:lastStatus.message}).catch(()=>{});
    chrome.runtime.sendMessage({target:'popup',action:'capture-status',status:lastStatus}).catch(()=>{});
    chrome.action.setBadgeText({text:''}).catch(()=>{});respond({success:true});return;
  }
  if (request.action === 'claim-delivery') {
    const allowed = !starting && !controller.getStatus().busy && pendingDelivery?.resultId === request.resultId && request.resultId === resultIdentity && pendingDelivery.expires > Date.now();
    if (allowed) pendingDelivery=null;
    respond({success:Boolean(allowed)});return;
  }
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
const desktopControl=createDesktopControl(chrome,beginCapture,()=>starting||controller.getStatus().busy);
void desktopControl.restore().catch(()=>{});
