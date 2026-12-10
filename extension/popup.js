// Companion popup: three big actions, "More ways to capture", and one view per state
// (ready, shortcuts, busy, protected page). The capture itself runs in the worker.
const $ = id => document.getElementById(id);
const cancelButton = $('cancelBtn');
const statusText = $('status');
const progress = $('progress');
{ const manifest = chrome.runtime.getManifest?.() || {}; $('extensionVersion').textContent = `Companion · ${manifest.version_name || manifest.version || 'development'}`; }
let loadedResult;
let resultRequest = 0;
let copying = false;
let activeTab;
let copiedResult;
let captureGeneration = 0;
let blocked = false;
const VIEWS = ['readyView', 'keysView', 'busyView', 'blockedView', 'recordView'];
const MARKER = 'web application/x-snipynest-capture';
const PDF_TYPE = 'web application/x-snipynest-capture-pdf';
const pageAddress = url => String(url || '').replace(/#.*$/, '');
const PROTECTED = /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore|microsoftedge\.microsoft\.com\/addons)(\/|$)/i;

function say(text, state = 'idle') { statusText.textContent = text; statusText.dataset.state = state; statusText.hidden = false; }
function show(view) {
  for (const id of VIEWS) $(id).hidden = id !== view;
  $('app').dataset.view = view;
}
function current() { return VIEWS.find(id => !$(id).hidden) || 'readyView'; }

function render(status) {
  if (activeTab && status.tabId && (status.tabId !== activeTab.id || pageAddress(status.sourceUrl) !== pageAddress(activeTab.url))) {
    status = status.busy ? {...status,message:'Capturing another tab. Return there to finish.'} : {phase:'idle',message:'Ready to capture this page.'};
  }
  for (const id of ['quickVisible','quickFull','quickPdf','captureArea','captureElement','captureDelay','capturePanel','captureFeed','recordTab','recordScroll']) $(id).disabled = Boolean(status.busy) || blocked;
  if (status.busy) show('busyView');
  else if (current() === 'recordView') return;
  else if (blocked) show('blockedView');
  else if (current() !== 'keysView') show('readyView');
  $('busy-title').textContent = status.phase === 'waiting' ? 'Get the page ready' : 'Capturing this page';
  cancelButton.hidden = !status.busy;
  // Cancel always answers, also while copying: a stuck step must never block later captures.
  cancelButton.disabled = false;
  progress.hidden = !status.busy || status.phase === 'waiting';
  progress.value = status.progress || 0;
  const notice = status.phase === 'complete' && status.notice ? ` ${status.notice}` : '';
  say((status.warning || status.message || 'Ready to capture.') + notice, status.phase);
  // An idle "ready" line says nothing the buttons do not: show the line only when it has news.
  statusText.hidden = !status.busy && !status.warning && (!status.phase || status.phase === 'idle');
  $('recovery').hidden = status.phase !== 'error' && !status.partial;
  // Live updates are atomic announcements; preserve the complete recovery message.
  statusText.setAttribute('aria-atomic', 'true');
  if (status.phase === 'complete' && status.width) $('resultMeta').textContent = `${status.scope || 'Page'} · ${Number(status.width).toLocaleString()} × ${Number(status.height).toLocaleString()} px`;
  // Only a capture of this page is shown; an error never brings back an older one.
  if (status.phase === 'complete' && status.resultAvailable) void showResult().catch(error => say(String(error), 'error'));
}

async function startCapture(mode, format = 'png', extra = {}) {
  if (blocked) return;
  captureGeneration++;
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
    // The marker tells SnipyNest desktop this is a new capture, so it always shows its toast.
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': target.blob, [MARKER]: new Blob([String(target.resultId)], {type:MARKER.slice(4)}), ...(target.pdf ? {[PDF_TYPE]:new Blob([target.pdf],{type:PDF_TYPE.slice(4)})} : {}) })]);
    copiedResult = target.resultId;
    if (loadedResult?.resultId === target.resultId) {
      say('Copied to clipboard.', 'complete');
    }
    void chrome.runtime.sendMessage({action:'copy-complete',resultId:target.resultId}).catch(()=>{});
  } catch (error) {
    void chrome.runtime.sendMessage({action:'copy-failed',resultId:target?.resultId,reason:String(error?.message || error)}).catch(()=>{});
    say('Copy failed. Click Copy image, or Save PNG.', 'error');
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
  if (message.target === 'popup' && message.action === 'recording-status') renderRecording(message.status);
  if (message.target !== 'popup' || message.action !== 'deliver-capture') return;
  // One owner per capture: the popup takes it only while it has focus, and copies it once.
  if (!document.hasFocus() || copiedResult === message.resultId) { respond({accepted:false}); return; }
  respond({accepted:true});
  copiedResult = message.resultId;
  void showResult().then(loaded => {
    if (loaded?.resultId === message.resultId) return copyResult(loaded);
    void chrome.runtime.sendMessage({action:'copy-failed',resultId:message.resultId,reason:'the capture changed'}).catch(()=>{});
  }).catch(error => { void chrome.runtime.sendMessage({action:'copy-failed',resultId:message.resultId,reason:String(error?.message || error)}).catch(()=>{}); });
});
// V, F and P start the three main captures while the main view is showing.
document.addEventListener?.('keydown', event => {
  if (event.ctrlKey || event.altKey || event.metaKey || current() !== 'readyView' || /^(INPUT|SUMMARY|A|SELECT)$/.test(event.target?.tagName || '')) return;
  const id = {v:'quickVisible', f:'quickFull', p:'quickPdf', r:'recordTab'}[String(event.key).toLowerCase()];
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
    // A capture nobody could copy (started by a shortcut while the page lacked focus) is copied now, once.
    if (status?.copyPending && generation === captureGeneration) {
      const claim = await chrome.runtime.sendMessage({action:'claim-copy',resultId:status.copyPending}).catch(() => null);
      if (claim?.success) { const loaded = await showResult(); if (loaded?.resultId === status.copyPending) await copyResult(loaded); }
    }
    // After the pending copy: that one must happen while the popup still counts as just opened.
    const recordSettings = await chrome.runtime.sendMessage({action:'record-settings'}).catch(() => null);
    $('recordSound').checked = recordSettings?.sound !== false;
    if (['slow','normal','fast'].includes(recordSettings?.speed)) $('scrollSpeed').value = recordSettings.speed;
    const recordingNow = await chrome.runtime.sendMessage({action:'record-status'}).catch(() => null);
    if (recordingNow && generation === captureGeneration) renderRecording(recordingNow);
    if (current() === 'recordView') $('recordStop').focus?.();
    else if (!blocked && !status?.busy) $('quickFull').focus?.();
  } catch {if (generation === captureGeneration) render({phase:'error',message:'Reload the extension to start the capture service.'});}
})();
const COMMANDS = [['capture-full-page','quickVisible','Visible area'],['capture-long-page','quickFull','Full page'],['capture-full-page-pdf','quickPdf','Full page as PDF']];
async function listShortcuts() {
  const commands = await chrome.commands.getAll();
  const list = $('keyList'); list.replaceChildren?.();
  for (const [name, id, label] of COMMANDS) {
    const shortcut = commands.find(command => command.name === name)?.shortcut;
    $(id).title = shortcut ? `${label} · in the browser: ${shortcut}` : `${label} · no browser shortcut set`;
    const row = document.createElement('div'), term = document.createElement('dt'), value = document.createElement('dd');
    term.textContent = label; value.textContent = shortcut || 'Not set'; row.append?.(term, value); list.append?.(row);
  }
}
void listShortcuts().catch(() => {});
async function openShortcuts() {
  // Brave and Edge redirect this address to their own shortcuts page.
  try { await chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }); }
  catch { show('keysView'); $('keysAddress').hidden = false; }
}
$('captureShortcuts').addEventListener('click', () => { show('keysView'); void listShortcuts().catch(() => {}); $('editShortcuts').focus?.(); });
$('editShortcuts').addEventListener('click', () => void openShortcuts());
$('keysBack').addEventListener('click', () => { show(blocked ? 'blockedView' : 'readyView'); $('captureShortcuts').focus?.(); });
$('copyKeysAddress').addEventListener('click', () => void navigator.clipboard.writeText('chrome://extensions/shortcuts').then(() => say('Address copied.')).catch(() => {}));
$('shortcutsLink').addEventListener('click', event => { event.preventDefault(); void openShortcuts(); });
$('saveDiagnostics').addEventListener('click',async()=>{
  try {
    const report=await chrome.runtime.sendMessage({action:'diagnostics'});
    const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download='SnipyNest-capture-diagnostics.json';link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  } catch {say('Could not save diagnostics. Reopen the extension and try again.', 'error');}
});

// ---------- Tab recording (ADR 0039) ----------
const RECORDING = ['starting', 'recording', 'paused', 'saving'];
const clockText = ms => { const t = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, sec = String(t % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`; };
const sizeText = size => size >= 1024 * 1024 * 1024 ? `${(size / 1024 ** 3).toFixed(1)} GB` : size >= 1024 * 1024 ? `${(size / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(size / 1024))} KB`;
const ENDED = { ended: 'The tab stopped sharing, so the recording was saved.', closed: 'The tab closed, so the recording was saved.', navigated: 'The page changed, so the recording was saved.', limit: 'Recordings stop after an hour, so it was saved.', error: 'The browser stopped the recording, so what was recorded was saved.', person: '', scrolled: '' };
let recordingClock = null;
let recordingPoll = null;
let discardArmed = null;
function renderRecording(status) {
  if (!status) return;
  const running = RECORDING.includes(status.phase);
  clearInterval(recordingClock); recordingClock = null;
  clearInterval(recordingPoll); recordingPoll = null;
  if (running) {
    show('recordView');
    const paused = status.phase === 'paused';
    $('record-title').textContent = status.phase === 'starting' ? 'Starting the recording…' : status.phase === 'saving' ? 'Saving the recording…' : paused ? 'Recording paused' : status.mode === 'scroll' ? 'Recording the page as it scrolls' : 'Recording this tab';
    $('recordView').dataset.state = status.phase;
    $('recordNote').textContent = status.mode === 'scroll' ? 'Scroll, click or press a key on the page to stop scrolling early. The recording is saved then.' : 'Use the page as usual. Recording continues when this closes.';
    $('recordPause').textContent = paused ? 'Resume' : 'Pause';
    for (const id of ['recordPause', 'recordStop', 'recordDiscard']) $(id).disabled = status.phase === 'starting' || status.phase === 'saving';
    const base = status.elapsedMs || 0, at = Date.now();
    const tick = () => {
      const elapsed = paused || status.phase !== 'recording' ? base : base + Date.now() - at;
      $('recordClock').textContent = clockText(elapsed);
      // Five minutes before the one-hour limit.
      if (elapsed >= 55 * 60_000) say(`Recording stops by itself at 1:00:00.`, 'idle');
    };
    tick();
    if (status.phase === 'recording') recordingClock = setInterval(tick, 250);
    // The worker's answer is the truth: it can stop on its own (tab closed, page finished scrolling).
    recordingPoll = setInterval(() => void chrome.runtime.sendMessage({ action: 'record-status' }).then(renderRecording).catch(() => {}), 1000);
  } else if (current() === 'recordView') {
    show(blocked ? 'blockedView' : 'readyView');
    // The recording's own messages ("Discard deletes…") end with it.
    statusText.hidden = true;
    $('recordTab').focus?.();
  }
  if (status.error) say(status.error, 'error');
  renderLastRecording(status.last);
}
function renderLastRecording(last) {
  $('recordResult').hidden = !last;
  if (!last) return;
  const kind = /\.webm$/i.test(last.name || '') ? 'WebM' : 'MP4';
  $('recordFormat').textContent = kind;
  $('recordMeta').textContent = [clockText(last.durationMs || 0), last.bytes ? sizeText(last.bytes) : '', last.width ? `${last.width} × ${last.height}` : ''].filter(Boolean).join(' · ');
  const why = ENDED[last.reason] || '';
  $('recordWhere').textContent = last.error ? last.error
    : last.saved ? `${why} Saved in Downloads\\SnipyNest. SnipyNest adds it to your Library.`.trim()
    : `${why} Saving to Downloads\\SnipyNest…`.trim();
  $('recordShow').hidden = !last.saved;
  const save = $('recordSave');
  save.hidden = !(last.url && !last.saved);
  if (last.url) { save.href = last.url; save.download = last.name || 'SnipyNest tab.mp4'; }
}
/**
 * Saving to Downloads\SnipyNest needs the optional downloads permission. The browser asks the
 * first time and answers at once afterwards. It must be asked before any await, while the click
 * still counts as the person's. The recording never waits for the answer: the browser's prompt
 * can close the popup, and without the permission Save video keeps the file.
 */
function askToSave() {
  try { return Promise.resolve(chrome.permissions.request({ permissions: ['downloads'] })).catch(() => false); }
  catch { return Promise.resolve(false); }
}
async function startRecording(mode) {
  if (blocked || $('recordTab').disabled) return;
  const saving = askToSave();
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTab = tab;
    renderRecording({ phase: 'starting', mode });
    const result = await chrome.runtime.sendMessage({ action: 'record-start', tab, mode, sound: $('recordSound').checked !== false, speed: $('scrollSpeed').value || 'normal' });
    if (!result?.success) { renderRecording({ phase: 'idle', error: result?.error || 'Recording did not start.' }); return; }
    renderRecording(result);
    $('recordStop').focus?.();
    const allowed = await saving;
    // The page should be in view while it scrolls (after the browser's question, if it asked
    // one). Without the permission, the finished recording offers Save video when the popup opens.
    if (mode === 'scroll' && typeof close === 'function') close();
    else if (!allowed) say('Saving to Downloads isn\'t allowed, so the video won\'t be saved by itself. When you stop, choose Save video.', 'idle');
  } catch (error) { renderRecording({ phase: 'idle', error: String(error?.message || error) }); }
}
$('recordTab').addEventListener('click', () => void startRecording('tab'));
$('recordScroll').addEventListener('click', () => void startRecording('scroll'));
$('recordStop').addEventListener('click', () => { $('recordStop').disabled = true; void chrome.runtime.sendMessage({ action: 'record-stop' }).then(renderRecording).catch(() => {}); });
$('recordPause').addEventListener('click', () => void chrome.runtime.sendMessage({ action: $('recordPause').textContent === 'Resume' ? 'record-resume' : 'record-pause' }).then(renderRecording).catch(() => {}));
$('recordDiscard').addEventListener('click', () => {
  // Asks once: a second click within four seconds deletes the recording.
  if (!discardArmed) {
    $('recordDiscard').textContent = 'Click again to delete the recording';
    say('Discard deletes this recording.', 'idle');
    discardArmed = setTimeout(() => { discardArmed = null; $('recordDiscard').textContent = 'Discard'; }, 4000);
    return;
  }
  clearTimeout(discardArmed); discardArmed = null; $('recordDiscard').textContent = 'Discard';
  void chrome.runtime.sendMessage({ action: 'record-discard' }).then(status => { renderRecording(status); say('Recording discarded.', 'idle'); }).catch(() => {});
});
$('recordShow').addEventListener('click', () => void chrome.runtime.sendMessage({ action: 'record-show' }).then(reply => { if (!reply?.success) say('The video was moved or deleted.', 'error'); }).catch(() => {}));
$('recordSound').addEventListener('change', () => void chrome.storage?.local?.set({ recordSettings: { sound: $('recordSound').checked, speed: $('scrollSpeed').value } })?.catch?.(() => {}));
$('scrollSpeed').addEventListener('change', () => void chrome.storage?.local?.set({ recordSettings: { sound: $('recordSound').checked, speed: $('scrollSpeed').value } })?.catch?.(() => {}));
