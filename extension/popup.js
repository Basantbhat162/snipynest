// Companion popup: three big actions, "More ways to capture", and one view per state
// (ready, first-time render permission, busy, protected page). The capture itself runs in the worker.
const $ = id => document.getElementById(id);
const cancelButton = $('cancelBtn');
const statusText = $('status');
const progress = $('progress');
$('extensionVersion').textContent = `Companion · ${chrome.runtime.getManifest?.().version || 'development'}`;
let loadedResult;
let resultRequest = 0;
let copying = false;
let activeTab;
let autoCopiedResult;
let pendingCapture = false;
let captureGeneration = 0;
let blocked = false;
let pendingStart = null;
const VIEWS = ['readyView', 'firstView', 'busyView', 'blockedView'];
const PROTECTED = /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore|microsoftedge\.microsoft\.com\/addons)(\/|$)/i;

function say(text, state = 'idle') { statusText.textContent = text; statusText.dataset.state = state; statusText.hidden = false; }
function show(view) {
  for (const id of VIEWS) $(id).hidden = id !== view;
  $('app').dataset.view = view;
}
function current() { return VIEWS.find(id => !$(id).hidden) || 'readyView'; }

function render(status) {
  if (activeTab && status.tabId && (status.tabId !== activeTab.id || status.sourceUrl !== activeTab.url)) {
    status = status.busy ? {...status,message:'Capturing another tab. Return there to finish.'} : {phase:'idle',message:'Ready to capture this page.'};
  }
  // Reopening a popup is not permission to overwrite newer clipboard content.
  const copyForThisCapture = pendingCapture && status.phase === 'complete';
  if (['complete', 'error', 'cancelled'].includes(status.phase)) pendingCapture = false;
  for (const id of ['quickVisible','quickFull','quickPdf','captureArea','captureElement','captureDelay','capturePanel','captureFeed']) $(id).disabled = Boolean(status.busy) || blocked;
  if (status.busy) show('busyView');
  else if (blocked) show('blockedView');
  else if (current() !== 'firstView') show('readyView');
  $('busy-title').textContent = status.phase === 'waiting' ? 'Get the page ready' : 'Capturing this page';
  cancelButton.hidden = !status.busy;
  cancelButton.disabled = status.phase === 'copying';
  progress.hidden = !status.busy || status.phase === 'waiting';
  progress.value = status.progress || 0;
  const notice = status.phase === 'complete' && status.notice ? ` ${status.notice}` : '';
  say((status.warning || status.message || 'Ready to capture.') + notice, status.phase);
  // An idle "ready" line says nothing the buttons do not: show the line only when it has news.
  statusText.hidden = !status.busy && !status.warning && (!status.phase || status.phase === 'idle');
  $('recovery').hidden = status.phase !== 'error' && !status.partial;
  // Live updates are atomic announcements; preserve the complete recovery message.
  statusText.setAttribute('aria-atomic', 'true');
  if (status.phase === 'complete' && status.width) $('resultMeta').textContent = `${status.scope || 'Page'} · ${Number(status.width).toLocaleString()} × ${Number(status.height).toLocaleString()} px${status.engine === 'render' ? ' · rendered in one go' : ''}`;
  if (status.phase === 'error') void showResult().catch(()=>{});
  if (status.resultAvailable) void showResult().then(loaded => {
    if (loaded && copyForThisCapture && !status.partial && status.copied === false && document.hasFocus() && autoCopiedResult !== loaded.resultId) {
      autoCopiedResult = loaded.resultId; return copyResult(loaded);
    }
  }).catch(error => say(String(error), 'error'));
}

async function storageGet(key) { try { return (await chrome.storage?.local?.get(key))?.[key]; } catch { return undefined; } }
async function storageSet(value) { try { await chrome.storage?.local?.set(value); } catch {} }

/** Full page and Element can use the one-go render. The first time, explain it before asking. */
async function needsRenderChoice(mode) {
  if (!['full','element'].includes(mode) || !chrome.permissions?.contains) return false;
  if (await storageGet('captureEngine')) return false;
  try { return !(await chrome.permissions.contains({permissions:['debugger']})); } catch { return false; }
}

async function startCapture(mode, format = 'png', extra = {}) {
  if (blocked) return;
  if (!extra.chosen && await needsRenderChoice(mode)) { pendingStart = [mode, format, extra]; show('firstView'); $('allowRender').focus?.(); return; }
  captureGeneration++;
  pendingCapture = true;
  render({ busy: true, phase: extra.delay ? 'waiting' : 'preparing', message: extra.delay ? 'Capturing in 3…' : 'Preparing the page…' });
  $('result').hidden = true;
  loadedResult = null; resultRequest++;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTab = tab;
    const result = await chrome.runtime.sendMessage({ action: 'start-capture', tab, mode, format, slow: $('slowCapture').checked === true, freeze: $('freezeAnimations').checked !== false, delay: extra.delay });
    if (!result?.success) render({ phase: 'error', message: result?.error || 'Capture did not start.' });
    // Area, Element and the countdown happen on the page: get out of the way.
    else if (['area','element'].includes(mode) || extra.delay) { if (typeof close === 'function') close(); }
  } catch (error) { render({ phase: 'error', message: String(error) }); }
}

for (const [id, mode, format, extra] of [
  ['quickVisible','visible','png'], ['quickFull','full','png'], ['quickPdf','full','pdf'],
  ['captureArea','area','png'], ['captureElement','element','png'], ['captureDelay','visible','png',{delay:3}],
  ['capturePanel','region','png'], ['captureFeed','feed','png'], ['captureVisible','visible','png'], ['choosePanel','region','png'],
]) $(id).addEventListener('click', () => startCapture(mode, format, extra));
$('allowRender').addEventListener('click', async () => {
  const start = pendingStart; pendingStart = null;
  let granted = false;
  // Asked from the click itself: the browser only shows its prompt for a user action.
  try { granted = await chrome.permissions.request({permissions:['debugger']}); } catch {}
  await storageSet({captureEngine: granted ? 'render' : 'scroll'});
  show('readyView');
  if (!granted) say('Using scroll and stitch. You can allow the one-go render any time in settings.');
  if (start) void startCapture(start[0], start[1], {...start[2], chosen:true});
});
$('useScroll').addEventListener('click', async () => {
  const start = pendingStart; pendingStart = null;
  await storageSet({captureEngine:'scroll'});
  show('readyView');
  if (start) void startCapture(start[0], start[1], {...start[2], chosen:true});
});
$('againBtn').addEventListener('click', () => { $('result').hidden = true; show(blocked ? 'blockedView' : 'readyView'); statusText.hidden = true; $('quickFull').focus?.(); });
$('openSettings').addEventListener('click', () => chrome.runtime.openOptionsPage());

async function showResult() {
  const request = ++resultRequest;
  const generation = captureGeneration;
  const result = await chrome.runtime.sendMessage({ action: 'result-preview' });
  if (!result?.success) throw new Error(result?.error || 'Capture an image first.');
  let blob;
  if (loadedResult && loadedResult.resultId === result.resultId && loadedResult.url === result.url) {
    blob = loadedResult.blob;
  } else {
    const response = await fetch(result.url);
    if (!response.ok) throw new Error('The image expired. Capture it again.');
    blob = await response.blob();
  }
  if (request !== resultRequest || generation !== captureGeneration) return null;
  let pdf;
  if (result.pdfUrl) {
    const response = await fetch(result.pdfUrl);
    if (!response.ok) throw new Error('The PDF expired. Capture it again.');
    pdf = await response.blob();
  }
  if (request !== resultRequest || generation !== captureGeneration) return null;
  const loaded = {resultId:result.resultId,url:result.url,blob,pdf};
  loadedResult = loaded;
  $('preview').src = loaded.url;
  $('saveResult').href = loaded.url;
  $('result').hidden = false;
  if (!$('resultMeta').textContent && result.width) $('resultMeta').textContent = `${Number(result.width).toLocaleString()} × ${Number(result.height).toLocaleString()} px`;
  const savePdf = $('savePdf');
  savePdf.hidden = !pdf; savePdf.href = result.pdfUrl || '';
  $('resultFormat').textContent = pdf ? 'PDF + PNG' : 'PNG';
  $('copyResult').textContent = pdf ? 'Copy PNG + PDF' : 'Copy image';
  return loaded;
}
async function copyResult(snapshot) {
  if (copying) return;
  copying = true;
  const button = $('copyResult');
  button.disabled = true;
  let target = snapshot || loadedResult;
  try {
    // Keep write inside click activation; retain the copied result's own identity.
    const capture = target ? Promise.resolve(target) : showResult().then(loaded => {
      if (!loaded) throw new Error('The capture changed. Try Copy image again.');
      target = loaded;
      return loaded;
    });
    // All representations belong to one snapshot, even if a newer capture finishes.
    target = await capture;
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': target.blob, ...(target.pdf ? {'web application/x-snipynest-capture-pdf':new Blob([target.pdf],{type:'application/x-snipynest-capture-pdf'})} : {}) })]);
    if (loadedResult?.resultId === target.resultId) {
      say('Copied to clipboard.', 'complete');
    }
    void chrome.runtime.sendMessage({action:'copy-complete',resultId:target.resultId}).catch(()=>{});
  } catch (error) {
    say(`Copy failed. Keep this window active and try Copy image, or Save PNG. ${error.message || error}`, 'error');
  } finally { copying = false; button.disabled = false; }
}
$('copyResult').addEventListener('click', () => copyResult());
cancelButton.addEventListener('click', async () => {
  cancelButton.disabled = true;
  try { await chrome.runtime.sendMessage({ action: 'cancel-capture' }); say('Cancelling and restoring the page…'); }
  catch { render({ phase: 'error', message: 'The capture service stopped. Reload this webpage and the extension.' }); }
});
chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  if (message.target === 'popup' && message.action === 'capture-status') render(message.status);
  if (message.target !== 'popup' || message.action !== 'deliver-capture') return;
  if (!document.hasFocus()) { respond({accepted:false}); return; }
  respond({accepted:true});
  if (!copying && autoCopiedResult !== message.resultId) {
    autoCopiedResult = message.resultId;
    void showResult().then(loaded => { if (loaded?.resultId === message.resultId) return copyResult(loaded); }).catch(()=>{});
  }
});
// V, F and P start the three main captures while the main view is showing.
document.addEventListener?.('keydown', event => {
  if (event.ctrlKey || event.altKey || event.metaKey || current() !== 'readyView' || /^(INPUT|SUMMARY|A)$/.test(event.target?.tagName || '')) return;
  const id = {v:'quickVisible', f:'quickFull', p:'quickPdf'}[String(event.key).toLowerCase()];
  if (id && !$(id).disabled) { event.preventDefault(); $(id).click(); return; }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    const order = ['quickVisible','quickFull','quickPdf'].map($);
    const index = order.indexOf(document.activeElement);
    if (index >= 0) { event.preventDefault(); order[(index + (event.key === 'ArrowDown' ? 1 : 2)) % 3].focus(); }
  }
});
void (async()=>{
  const generation = captureGeneration;
  try {
    activeTab = (await chrome.tabs?.query({active:true,currentWindow:true}))?.[0];
    blocked = Boolean(activeTab) && (!/^(https?:|file:)/i.test(activeTab.url || '') || PROTECTED.test(activeTab.url || ''));
    if (blocked) show('blockedView');
    const settings = await chrome.runtime.sendMessage({action:'capture-settings'});
    if (generation !== captureGeneration) return;
    $('slowCapture').checked = settings?.slow === true;
    $('freezeAnimations').checked = settings?.freeze !== false;
    const status = await chrome.runtime.sendMessage({action:'capture-status'});
    if (generation === captureGeneration) render(status);
    if (!blocked && !status?.busy) $('quickFull').focus?.();
  } catch {if (generation === captureGeneration) render({phase:'error',message:'Reload the extension to start the capture service.'});}
})();
// The service worker can restart while the offscreen result remains available.
void showResult().catch(() => {});
chrome.commands.getAll().then(commands => {
  for (const [name, id, label] of [['capture-full-page','quickVisible','Visible area'],['capture-long-page','quickFull','Full page'],['capture-full-page-pdf','quickPdf','Full page as PDF']]) {
    const shortcut = commands.find(command => command.name === name)?.shortcut;
    $(id).title = shortcut ? `${label} · in the browser: ${shortcut}` : `${label} · no browser shortcut assigned`;
  }
}).catch(() => {});
$('shortcutsLink').addEventListener('click', event => {
  event.preventDefault();
  chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }).catch(() => {});
});
$('saveDiagnostics').addEventListener('click',async()=>{
  try {
    const report=await chrome.runtime.sendMessage({action:'diagnostics'});
    const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download='SnipyNest-capture-diagnostics.json';link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  } catch {say('Could not save diagnostics. Reopen the extension and try again.', 'error');}
});
