// Tab recording in the service worker: starts and stops the offscreen recorder, runs the
// auto-scroll in the page, and saves the file to Downloads\SnipyNest, where SnipyNest desktop
// picks it up. The worker can restart at any time; what is being recorded is kept in session
// storage and the offscreen document holds the recording itself.
import { fileName, captureSize, SPEEDS } from './recording-plan.mjs';
import { recordingPage, autoScroll, stopAutoScroll } from './page-record.mjs';

/**
 * A failed start in plain words. Chromium refuses tab capture until the toolbar button (or a
 * SnipyNest shortcut) was used on the tab, and refuses a tab another app already captures.
 */
export function startError(message) {
  const text = String(message || '');
  if (/not been invoked|activeTab|Chrome pages cannot be captured/i.test(text)) return 'The browser lets SnipyNest record a tab only after a click on the SnipyNest button on it. Click the button on this tab, then choose Record tab.';
  if (/active stream/i.test(text)) return 'This tab is already being recorded or shared, by another extension or a video call. Stop that, then try again.';
  if (/No tab with id|tab was closed/i.test(text)) return 'The tab closed or changed. Open the page and try again.';
  return text;
}
const STORE_PAGE = /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore|microsoftedge\.microsoft\.com\/addons)(\/|$)/i;
const pageAddress = url => String(url || '').replace(/#.*$/, '');

/**
 * chrome: the extension API. inject(tab, func, args): runs a page function. offscreen(action,
 * data): asks the offscreen document. ensureOffscreen(), closeOffscreenIfIdle(). isCapturing():
 * an image capture is running. publish(status): tells the popup.
 */
export function createRecordingControl({ chrome, inject, offscreen, ensureOffscreen, closeOffscreenIfIdle = async () => {}, isCapturing = () => false, publish = () => {}, now = () => Date.now() }) {
  let active = null;   // { tabId, windowId, url, mode, token, startedAt }
  let last = null;     // the latest finished recording: { name, durationMs, bytes, url, downloadId, saved, path, error }
  let phase = 'idle';  // idle | starting | recording | paused | saving
  let downloadsWatched = false;
  const restored = (async () => {
    try { const saved = (await chrome.storage?.session?.get(['recording', 'lastRecording'])) || {}; if (saved.recording && !active) { active = saved.recording; phase = saved.recording.paused ? 'paused' : 'recording'; badge(); } if (saved.lastRecording && !last) last = saved.lastRecording; } catch {}
  })();
  const remember = () => { try { void chrome.storage?.session?.set({ recording: active && { ...active, paused: phase === 'paused' }, lastRecording: last })?.catch?.(() => {}); } catch {} };

  const badge = () => {
    const text = phase === 'recording' ? 'REC' : phase === 'paused' ? 'II' : '';
    try {
      chrome.action.setBadgeText({ text })?.catch?.(() => {});
      if (text) chrome.action.setBadgeBackgroundColor({ color: '#b3261e' })?.catch?.(() => {});
      chrome.action.setTitle({ title: phase === 'recording' ? 'Recording this tab. Click SnipyNest to stop.' : phase === 'paused' ? 'Recording paused. Click SnipyNest to resume or stop.' : 'SnipyNest Web Snip' })?.catch?.(() => {});
    } catch {}
  };
  const report = extra => { const status = { phase, mode: active?.mode, tabId: active?.tabId, last, ...extra }; publish(status); return status; };

  function watchDownloads() {
    if (downloadsWatched || !chrome.downloads?.onChanged) return;
    downloadsWatched = true;
    chrome.downloads.onChanged.addListener(delta => downloadChanged(delta));
  }
  watchDownloads();

  async function downloadChanged(delta) {
    await restored;
    if (!last || delta.id !== last.downloadId) return;
    if (delta.state?.current === 'complete') {
      let path;
      try { path = (await chrome.downloads.search({ id: delta.id }))?.[0]?.filename; } catch {}
      last = { ...last, saved: true, path, url: undefined };
      try { await offscreen('record-release'); } catch {}
      await closeOffscreenIfIdle();
    } else if (delta.state?.current === 'interrupted') {
      last = { ...last, error: `The browser stopped saving the recording (${delta.error?.current || 'interrupted'}). Use Save video instead.` };
    } else return;
    remember();
    report();
  }

  async function start(tab, { mode = 'tab', sound = true, speed = 'normal' } = {}) {
    await restored;
    if (active || phase !== 'idle') return { success: false, error: 'A recording is already running. Stop it first.' };
    if (isCapturing()) return { success: false, error: 'A capture is running. Wait for it to finish.' };
    if (!tab?.id || !/^(https?:|file:)/i.test(tab.url || '') || STORE_PAGE.test(tab.url || '')) return { success: false, error: 'The browser does not let extensions record this page (extension stores, PDF viewers and browser pages). Open a normal webpage, or use SnipyNest screen recording.' };
    // tabCapture comes with the extension (manifest.json); without the API this browser can't record tabs.
    if (!chrome.tabCapture?.getMediaStreamId) return { success: false, error: 'This browser doesn\'t let extensions record tabs. Use SnipyNest screen recording instead.' };
    watchDownloads();
    phase = 'starting'; report();
    const token = crypto.randomUUID();
    try {
      const page = await inject(tab, recordingPage, []);
      if (mode === 'scroll' && !page.scrollable) throw new Error('This page doesn\'t scroll. Use Record tab instead.');
      const size = captureSize(page.width, page.height, page.scale);
      const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
      await ensureOffscreen();
      const started = await offscreen('record-start', { streamId, ...size, sound: sound !== false });
      active = { tabId: tab.id, windowId: tab.windowId, url: tab.url, mode: mode === 'scroll' ? 'scroll' : 'tab', token, startedAt: now(), extension: started.extension, sound: started.sound };
      phase = 'recording';
      remember(); badge();
      if (active.mode === 'scroll') await inject(tab, autoScroll, [token, SPEEDS[speed] || SPEEDS.normal]);
      return { success: true, ...report() };
    } catch (error) {
      const message = String(error?.message || error);
      if (active) { try { await offscreen('record-discard'); } catch {} try { await inject(tab, stopAutoScroll, [token]); } catch {} }
      active = null; phase = 'idle'; remember(); badge();
      await closeOffscreenIfIdle();
      // The browser's own words go to Diagnostics; the person gets the plain version.
      const plain = startError(message);
      report({ error: plain, detail: plain === message ? undefined : message });
      return { success: false, error: plain };
    }
  }

  async function setPaused(paused) {
    await restored;
    if (!active || (phase !== 'recording' && phase !== 'paused')) return status();
    try { await offscreen(paused ? 'record-pause' : 'record-resume'); phase = paused ? 'paused' : 'recording'; remember(); } catch {}
    badge();
    return status();
  }

  /** Stops and saves. `reason`: why it stopped (shown in the popup when it isn't the person). */
  async function stop(reason = 'person') {
    await restored;
    if (!active || phase === 'saving') return report();
    const recording = active;
    phase = 'saving'; report();
    if (recording.mode === 'scroll') { try { await inject({ id: recording.tabId }, stopAutoScroll, [recording.token]); } catch {} }
    let result;
    try { result = await offscreen('record-stop'); }
    catch (error) {
      active = null; phase = 'idle'; remember(); badge();
      await closeOffscreenIfIdle();
      return report({ error: String(error?.message || error) });
    }
    const name = fileName(new Date(now()), result.extension, recording.mode);
    last = { name: name.split('/').pop(), durationMs: result.durationMs, bytes: result.bytes, width: result.width, height: result.height, url: result.url, saved: false, reason };
    active = null; phase = 'idle'; badge();
    let saving = false;
    try { saving = Boolean(chrome.downloads) && await chrome.permissions.contains({ permissions: ['downloads'] }); } catch {}
    if (saving) {
      try { last.downloadId = await chrome.downloads.download({ url: result.url, filename: name, conflictAction: 'uniquify', saveAs: false }); }
      catch (error) { last.error = `The browser didn't save the recording (${error?.message || error}). Use Save video instead.`; }
    } else last.error = 'Downloads aren\'t allowed, so the recording wasn\'t saved. Use Save video.';
    remember();
    return report();
  }

  async function discard() {
    await restored;
    if (!active) return report();
    const recording = active;
    if (recording.mode === 'scroll') { try { await inject({ id: recording.tabId }, stopAutoScroll, [recording.token]); } catch {} }
    try { await offscreen('record-discard'); } catch {}
    active = null; phase = 'idle'; remember(); badge();
    await closeOffscreenIfIdle();
    return report();
  }

  async function status() {
    await restored;
    if (!active) return { phase, last };
    let live = {};
    try { live = await offscreen('record-status'); } catch {}
    // The offscreen document is gone (the browser closed it): the recording is lost.
    if (live.recording === false && phase !== 'starting') {
      active = null; phase = 'idle'; remember(); badge();
      return { phase, last, error: 'The recording stopped unexpectedly and could not be saved.' };
    }
    return { phase, mode: active.mode, tabId: active.tabId, elapsedMs: live.elapsedMs ?? now() - active.startedAt, bytes: live.bytes, last };
  }

  return {
    start, stop, discard, status,
    pause: () => setPaused(true),
    resume: () => setPaused(false),
    isActive: () => Boolean(active) || phase === 'starting',
    restored,
    /** The page finished scrolling (or the person took over): save what was recorded. */
    async scrollDone(tabId, token) { await restored; if (active?.mode === 'scroll' && active.tabId === tabId && active.token === token) await stop('scrolled'); },
    /** The tab closed or the browser stopped sharing it. */
    async ended(reason) { await restored; if (active) await stop(reason); },
    /** An auto-scroll recording ends when its tab goes to another page. */
    async tabUpdated(tabId, change) { await restored; if (active?.mode === 'scroll' && active.tabId === tabId && change.url && pageAddress(change.url) !== pageAddress(active.url)) await stop('navigated'); },
    async tabRemoved(tabId) { await restored; if (active?.tabId === tabId) await stop('closed'); },
    show: async () => { await restored; if (last?.downloadId !== undefined) { try { await chrome.downloads.show(last.downloadId); return true; } catch {} } return false; },
  };
}
