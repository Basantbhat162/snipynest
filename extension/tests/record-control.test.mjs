import test from 'node:test';
import assert from 'node:assert/strict';
import { createRecordingControl } from '../record-control.mjs';
import { recordingPage, autoScroll, stopAutoScroll } from '../page-record.mjs';

/** The worker's view of the browser: permissions, tab capture, downloads and the offscreen recorder. */
function worker({ capture = true, streamError = null, downloads = true, page = { width: 1280, height: 720, scale: 1.5, scrollable: true }, failDownload = false, session = {} } = {}) {
  const calls = [], published = [], badges = [];
  let downloadListener, nextDownload = 41, offscreenOpen = false;
  const recorder = { recording: false, paused: false, elapsedMs: 0 };
  const chrome = {
    permissions: { contains: async ({ permissions }) => downloads || !permissions.includes('downloads') },
    tabCapture: capture ? { getMediaStreamId: async ({ targetTabId }) => { calls.push(['streamId', targetTabId]); if (streamError) throw new Error(streamError); return `stream-for-${targetTabId}`; } } : undefined,
    downloads: downloads ? {
      onChanged: { addListener: fn => { downloadListener = fn; } },
      download: async options => { calls.push(['download', options.filename, options.url, options.conflictAction, options.saveAs]); if (failDownload) throw new Error('Invalid filename'); return nextDownload++; },
      search: async ({ id }) => [{ id, filename: 'D:\\People\\Synthetic\\Downloads\\SnipyNest\\SnipyNest tab.mp4' }],
      show: async id => calls.push(['show', id]),
    } : undefined,
    action: { setBadgeText: async ({ text }) => badges.push(text), setBadgeBackgroundColor: async () => {}, setTitle: async () => {} },
    storage: { session: { values: { ...session }, get: async function (keys) { return Object.fromEntries(keys.map(key => [key, this.values[key]])); }, set: async function (value) { Object.assign(this.values, value); } } },
  };
  const inject = async (tab, func, args) => {
    calls.push(['inject', func.name, tab.id, ...args.map(value => typeof value === 'string' && value.length === 36 ? 'token' : value)]);
    if (func === recordingPage) return page;
    if (func === autoScroll || func === stopAutoScroll) return true;
    throw new Error(`unexpected page function ${func.name}`);
  };
  const offscreen = async (action, data) => {
    calls.push(['offscreen', action, ...(data ? [data] : [])]);
    if (action === 'record-start') { recorder.recording = true; return { extension: 'mp4', sound: data.sound }; }
    if (action === 'record-status') return { ...recorder };
    if (action === 'record-pause') { recorder.paused = true; return {}; }
    if (action === 'record-resume') { recorder.paused = false; return {}; }
    if (action === 'record-stop') { recorder.recording = false; return { url: 'blob:companion/recording', bytes: 2_000_000, extension: 'mp4', durationMs: 42_000, width: 1920, height: 1080 }; }
    if (action === 'record-discard' || action === 'record-release') { recorder.recording = false; return {}; }
    throw new Error(action);
  };
  const control = createRecordingControl({
    chrome, inject, offscreen,
    ensureOffscreen: async () => { offscreenOpen = true; calls.push(['ensureOffscreen']); },
    closeOffscreenIfIdle: async () => { calls.push(['closeIfIdle']); },
    publish: status => published.push(status),
    now: () => new Date(2026, 11, 10, 9, 5, 7).getTime(),
  });
  return { control, calls, published, badges, chrome, recorder, download: delta => downloadListener(delta), get offscreenOpen() { return offscreenOpen; } };
}
const tab = { id: 7, windowId: 1, url: 'https://example.test/article' };

test('Record tab: the tab is captured at its device size, saved to Downloads\\SnipyNest and then let go', async () => {
  const fake = worker();
  const started = await fake.control.start(tab, { mode: 'tab', sound: true });
  assert.equal(started.success, true);
  assert.deepEqual(fake.calls.slice(0, 4), [['inject', 'recordingPage', 7], ['streamId', 7], ['ensureOffscreen'], ['offscreen', 'record-start', { streamId: 'stream-for-7', width: 1920, height: 1080, sound: true }]]);
  assert.ok(!fake.calls.some(call => call[1] === 'autoScroll'), 'Record tab never scrolls the page');
  assert.equal(fake.badges.at(-1), 'REC');
  assert.equal((await fake.control.status()).phase, 'recording');
  assert.equal((await fake.control.start(tab)).success, false, 'one recording at a time');
  const stopped = await fake.control.stop();
  assert.deepEqual(fake.calls.find(call => call[0] === 'download'), ['download', 'SnipyNest/SnipyNest tab 2026-12-10 09-05-07.mp4', 'blob:companion/recording', 'uniquify', false]);
  assert.equal(stopped.phase, 'idle');
  assert.equal(stopped.last.saved, false);
  assert.equal(fake.badges.at(-1), '');
  // The browser finishes writing the file: the recording is let go and the folder can be shown.
  await fake.download({ id: 41, state: { current: 'complete' } });
  const last = fake.published.at(-1).last;
  assert.equal(last.saved, true);
  assert.equal(last.url, undefined);
  assert.match(last.path, /SnipyNest\\SnipyNest tab\.mp4$/);
  assert.ok(fake.calls.some(call => call[1] === 'record-release') && fake.calls.at(-1)[0] === 'closeIfIdle');
  assert.equal(await fake.control.show(), true);
  assert.deepEqual(fake.calls.at(-1), ['show', 41]);
});

test('Record scrolling page: the page scrolls while recording, and is put back after the file is made', async () => {
  const fake = worker();
  await fake.control.start(tab, { mode: 'scroll', sound: false, speed: 'fast' });
  assert.deepEqual(fake.calls.find(call => call[1] === 'autoScroll'), ['inject', 'autoScroll', 7, 'token', 480]);
  const token = fake.chrome.storage.session.values.recording.token;
  // Another tab's message, or an old token, changes nothing.
  await fake.control.scrollDone(8, token);
  await fake.control.scrollDone(7, 'old');
  assert.equal((await fake.control.status()).phase, 'recording');
  await fake.control.scrollDone(7, token);
  const order = fake.calls.map(call => call[1]);
  assert.ok(order.indexOf('stopAutoScroll') < order.indexOf('record-stop'));
  assert.equal(fake.published.at(-1).last.reason, 'scrolled');
  assert.match(fake.calls.find(call => call[0] === 'download')[1], /^SnipyNest\/SnipyNest page /);
});

test('a page that does not scroll, a browser page and a browser without tab capture are refused before recording', async () => {
  const flat = worker({ page: { width: 800, height: 600, scale: 1, scrollable: false } });
  assert.match((await flat.control.start(tab, { mode: 'scroll' })).error, /doesn't scroll/);
  assert.ok(!flat.calls.some(call => call[1] === 'record-start'));
  assert.equal((await flat.control.status()).phase, 'idle');
  assert.match((await worker().control.start({ id: 3, url: 'chrome://settings' })).error, /does not let extensions record this page/);
  // tabCapture is a manifest permission now: no permission check, only whether the API exists.
  const unsupported = await worker({ capture: false }).control.start(tab);
  assert.match(unsupported.error, /doesn't let extensions record tabs/);
});

test('a refused tab capture says what to do, never the step just done, and keeps the browser\'s words for Diagnostics', async () => {
  const notClicked = worker({ streamError: 'Extension has not been invoked for the current page (see activeTab permission). Chrome pages cannot be captured.' });
  const refused = await notClicked.control.start(tab);
  assert.equal(refused.success, false);
  assert.match(refused.error, /only after a click on the SnipyNest button/);
  assert.match(notClicked.published.at(-1).detail, /has not been invoked/);
  assert.equal((await notClicked.control.status()).phase, 'idle');
  assert.ok(!notClicked.calls.some(call => call[1] === 'record-start'), 'the recorder never started');
  const shared = await worker({ streamError: 'Cannot capture a tab with an active stream.' }).control.start(tab);
  assert.match(shared.error, /already being recorded or shared/);
  const other = worker({ streamError: 'Something new' });
  assert.equal((await other.control.start(tab)).error, 'Something new');
  assert.equal(other.published.at(-1).detail, undefined, 'no duplicate when the words are already plain');
});

test('pause, resume, discard, a closed tab and a failed download all leave a clear state', async () => {
  const fake = worker();
  await fake.control.start(tab);
  assert.equal((await fake.control.pause()).phase, 'paused');
  assert.equal(fake.badges.at(-1), 'II');
  assert.equal((await fake.control.resume()).phase, 'recording');
  await fake.control.discard();
  assert.equal((await fake.control.status()).phase, 'idle');
  assert.ok(!fake.calls.some(call => call[0] === 'download'), 'a discarded recording is never saved');

  const closed = worker({ failDownload: true });
  await closed.control.start(tab);
  await closed.control.tabRemoved(99);
  assert.equal((await closed.control.status()).phase, 'recording');
  await closed.control.tabRemoved(7);
  const last = closed.published.at(-1).last;
  assert.equal(last.reason, 'closed');
  assert.match(last.error, /didn't save the recording/);
  assert.equal(last.url, 'blob:companion/recording', 'Save video still has the file');

  // Downloads were allowed with tab capture, then taken back before the recording ended.
  const noDownloads = worker();
  await noDownloads.control.start(tab);
  noDownloads.chrome.downloads = undefined;
  await noDownloads.control.ended('ended');
  assert.match(noDownloads.published.at(-1).last.error, /Save video/);
});

test('an auto-scroll recording stops when its tab goes to another page; a #section link does not', async () => {
  const fake = worker();
  await fake.control.start(tab, { mode: 'scroll' });
  await fake.control.tabUpdated(7, { url: 'https://example.test/article#part-2' });
  assert.equal((await fake.control.status()).phase, 'recording');
  await fake.control.tabUpdated(7, { url: 'https://example.test/other' });
  assert.equal(fake.published.at(-1).last.reason, 'navigated');
  // Record tab follows the person from page to page.
  const following = worker();
  await following.control.start(tab, { mode: 'tab' });
  await following.control.tabUpdated(7, { url: 'https://example.test/other' });
  assert.equal((await following.control.status()).phase, 'recording');
});

test('a restarted worker still knows the recording and stops it', async () => {
  const fake = worker({ session: { recording: { tabId: 7, mode: 'tab', token: 't', startedAt: 0, url: tab.url } } });
  fake.recorder.recording = true;
  assert.equal((await fake.control.status()).phase, 'recording');
  assert.equal(fake.badges.at(-1), 'REC');
  await fake.control.stop();
  assert.ok(fake.calls.some(call => call[0] === 'download'));
  // The browser closed the offscreen document: the lost recording is reported, not shown as running.
  const lost = worker({ session: { recording: { tabId: 7, mode: 'tab', token: 't', startedAt: 0, url: tab.url } } });
  const status = await lost.control.status();
  assert.equal(status.phase, 'idle');
  assert.match(status.error, /stopped unexpectedly/);
});
