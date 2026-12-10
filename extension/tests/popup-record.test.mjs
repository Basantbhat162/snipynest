import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
const source = await readFile(new URL('../popup.js', import.meta.url), 'utf8');

/** The real popup script against fake page nodes and a fake worker. */
async function popup({ grant = true, recording = { phase: 'idle', last: null }, start = { success: true, phase: 'recording', mode: 'tab', elapsedMs: 0 }, url = 'https://example.test/' } = {}) {
  const nodes = new Map();
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, { id, hidden: id !== 'readyView', dataset: {}, value: id === 'scrollSpeed' ? 'normal' : '', checked: id === 'recordSound', disabled: false, textContent: '', href: '', download: '', listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; this[type] = fn; }, setAttribute() {}, focus() { focused = id; }, replaceChildren() {}, append() {} });
    return nodes.get(id);
  };
  let focused = null, keydown;
  const sent = [], requests = [], timers = [];
  let status = recording;
  const chrome = {
    runtime: {
      getManifest: () => ({ version: '2.1.0', version_name: '2.2.0 preview' }), onMessage: { addListener() {} }, openOptionsPage() {},
      sendMessage: async message => {
        sent.push(message);
        if (message.action === 'capture-status') return { phase: 'idle' };
        if (message.action === 'record-status') return status;
        if (message.action === 'record-settings') return { sound: false, speed: 'fast' };
        if (message.action === 'record-start') { status = start; return start; }
        if (message.action === 'record-stop') { status = { phase: 'idle', last: { name: 'SnipyNest tab 2026-12-10 09-05-07.mp4', durationMs: 42_000, bytes: 3 * 1024 * 1024, width: 1920, height: 1080, url: 'blob:companion/v', saved: false } }; return status; }
        if (message.action === 'record-discard') { status = { phase: 'idle', last: null }; return status; }
        return {};
      },
    },
    commands: { getAll: async () => [] },
    tabs: { query: async () => [{ id: 7, url }], create: async () => {} },
    storage: { local: { set: async () => {} } },
    permissions: { request: async request => { requests.push(JSON.parse(JSON.stringify(request))); if (grant === 'throw') throw new Error('Prompt closed'); return grant; } },
  };
  let closed = false;
  vm.runInNewContext(source, {
    Blob, URL, console, Date,
    setTimeout: (fn, ms) => { timers.push(fn); return timers.length; }, clearTimeout() {},
    setInterval: () => 1, clearInterval() {},
    close: () => { closed = true; },
    document: { getElementById: node, hasFocus: () => true, createElement: () => ({ append() {} }), addEventListener: (type, fn) => { if (type === 'keydown') keydown = fn; }, activeElement: null },
    chrome, fetch: async () => ({ ok: false }), navigator: { clipboard: {} },
  });
  const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)); };
  await flush();
  return { node, sent, requests, flush, timers, get focused() { return focused; }, get closed() { return closed; }, key: key => keydown({ key, target: { tagName: 'BODY' }, preventDefault() {} }), view: () => node('app').dataset.view, actions: () => sent.map(message => message.action).filter(action => action.startsWith('record-')) };
}

test('Record tab asks only to save, starts with the chosen settings, and shows the running recording', async () => {
  const view = await popup();
  assert.equal(view.node('recordSound').checked, false, 'the last choices are restored');
  assert.equal(view.node('scrollSpeed').value, 'fast');
  await view.node('recordTab').click(); await view.flush();
  // Tab capture comes with the extension; only saving to Downloads is asked for.
  assert.deepEqual(view.requests, [{ permissions: ['downloads'] }]);
  assert.doesNotMatch(view.node('status').textContent, /Save video/, 'no warning when saving is allowed');
  assert.equal(view.node('extensionVersion').textContent, 'Companion · 2.2.0 preview', 'the build is named');
  const start = view.sent.find(message => message.action === 'record-start');
  assert.deepEqual([start.tab.id, start.mode, start.sound, start.speed], [7, 'tab', false, 'fast']);
  assert.equal(view.view(), 'recordView');
  assert.equal(view.node('record-title').textContent, 'Recording this tab');
  assert.equal(view.node('recordClock').textContent, '0:00');
  assert.equal(view.focused, 'recordStop');
  assert.equal(view.closed, false, 'Record tab keeps the popup open');
  // Stop saves; the result names what was made and offers Save video until the download finishes.
  await view.node('recordStop').click(); await view.flush();
  assert.equal(view.view(), 'readyView');
  assert.equal(view.node('recordResult').hidden, false);
  assert.equal(view.node('recordMeta').textContent, '0:42 · 3.0 MB · 1920 × 1080');
  assert.equal(view.node('recordSave').hidden, false);
  assert.equal(view.node('recordSave').href, 'blob:companion/v');
  assert.equal(view.node('recordSave').download, 'SnipyNest tab 2026-12-10 09-05-07.mp4');
  assert.equal(view.node('recordShow').hidden, true);
});

test('refusing to save still records and says how to keep the video; R starts a tab recording', async () => {
  const refused = await popup({ grant: false });
  await refused.node('recordTab').click(); await refused.flush();
  assert.ok(refused.actions().includes('record-start'), 'the recording starts anyway');
  assert.equal(refused.view(), 'recordView');
  assert.match(refused.node('status').textContent, /choose Save video/);
  assert.notEqual(refused.node('status').dataset.state, 'error');
  // The browser's question can close the popup or throw: the recording still starts.
  const thrown = await popup({ grant: 'throw' });
  await thrown.node('recordTab').click(); await thrown.flush();
  assert.ok(thrown.actions().includes('record-start'));
  const keyed = await popup();
  keyed.key('r'); await keyed.flush();
  assert.equal(keyed.sent.find(message => message.action === 'record-start')?.mode, 'tab');
});

test('Record scrolling page closes the popup so the page can be seen, and a refusal is shown', async () => {
  const view = await popup({ start: { success: true, phase: 'recording', mode: 'scroll' } });
  await view.node('recordScroll').click(); await view.flush();
  assert.equal(view.sent.find(message => message.action === 'record-start').mode, 'scroll');
  assert.equal(view.closed, true);
  // Without saving allowed it still closes: a click on the page would end the auto-scroll.
  const unsaved = await popup({ grant: false, start: { success: true, phase: 'recording', mode: 'scroll' } });
  await unsaved.node('recordScroll').click(); await unsaved.flush();
  assert.equal(unsaved.closed, true);
  const flat = await popup({ start: { success: false, error: 'This page doesn\'t scroll. Use Record tab instead.' } });
  await flat.node('recordScroll').click(); await flat.flush();
  assert.equal(flat.view(), 'readyView');
  assert.match(flat.node('status').textContent, /doesn't scroll/);
});

test('opening the popup during a recording shows it; Discard asks before deleting', async () => {
  const view = await popup({ recording: { phase: 'paused', mode: 'tab', elapsedMs: 125_000, last: null } });
  assert.equal(view.view(), 'recordView');
  assert.equal(view.node('record-title').textContent, 'Recording paused');
  assert.equal(view.node('recordPause').textContent, 'Resume');
  assert.equal(view.node('recordClock').textContent, '2:05');
  await view.node('recordDiscard').click(); await view.flush();
  assert.ok(!view.actions().includes('record-discard'), 'the first click only asks');
  assert.match(view.node('recordDiscard').textContent, /Click again/);
  await view.node('recordDiscard').click(); await view.flush();
  assert.ok(view.actions().includes('record-discard'));
  assert.equal(view.view(), 'readyView');
});

test('a saved recording offers Show in folder and says where it went; a failed one keeps Save video', async () => {
  const saved = await popup({ recording: { phase: 'idle', last: { name: 'SnipyNest page 2026-12-10 09-05-07.webm', durationMs: 5000, bytes: 800_000, saved: true, reason: 'closed' } } });
  assert.equal(saved.node('recordFormat').textContent, 'WebM');
  assert.equal(saved.node('recordShow').hidden, false);
  assert.equal(saved.node('recordSave').hidden, true);
  assert.equal(saved.node('recordWhere').textContent, 'The tab closed, so the recording was saved. Saved in Downloads\\SnipyNest. SnipyNest adds it to your Library.');
  const failed = await popup({ recording: { phase: 'idle', last: { name: 'x.mp4', durationMs: 1000, bytes: 1, url: 'blob:companion/x', saved: false, error: 'The browser didn\'t save the recording (Invalid filename). Use Save video instead.' } } });
  assert.match(failed.node('recordWhere').textContent, /Use Save video/);
  assert.equal(failed.node('recordSave').hidden, false);
});
