import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
const source = await readFile(new URL('../popup.js', import.meta.url), 'utf8');

async function popup({ url = 'https://example.test/', granted = false, engine, grant = true } = {}) {
  const nodes = new Map();
  const node = id => { if (!nodes.has(id)) nodes.set(id, { hidden: true, dataset: {}, value: '', checked: false, addEventListener(type, fn) { this[type] = fn; }, setAttribute() {}, focus() {} }); return nodes.get(id); };
  const sent = [], stored = {}, requests = [];
  const chrome = {
    runtime: { onMessage: { addListener() {} }, sendMessage: async message => { sent.push(message); return message.action === 'start-capture' ? { success: true } : message.action === 'capture-status' ? { phase: 'idle' } : { success: false }; } },
    commands: { getAll: async () => [] },
    tabs: { query: async () => [{ id: 7, url }] },
    storage: { local: { get: async key => ({ [key]: key === 'captureEngine' ? engine : undefined }), set: async value => Object.assign(stored, value) } },
    permissions: { contains: async () => granted, request: async request => { requests.push(request); return grant; } },
  };
  vm.runInNewContext(source, { Blob, URL, console, setTimeout, clearTimeout, document: { getElementById: node, hasFocus: () => true }, chrome, fetch: async () => ({ ok: false }) });
  const flush = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve)); };
  await flush();
  return { node, sent, stored, requests, flush, starts: () => sent.filter(message => message.action === 'start-capture') };
}

test('the first Full page explains the one-go render before asking for the permission', async () => {
  const view = await popup();
  await view.node('quickFull').click(); await view.flush();
  assert.equal(view.node('app').dataset.view, 'firstView');
  assert.equal(view.starts().length, 0);
  await view.node('allowRender').click(); await view.flush();
  assert.equal(JSON.stringify(view.requests), JSON.stringify([{ permissions: ['debugger'] }]));
  assert.equal(view.stored.captureEngine, 'render');
  assert.equal(view.starts().length, 1);
  assert.equal(view.starts()[0].mode, 'full');
});

test('Use the slower way remembers scroll and stitch and starts the capture', async () => {
  const view = await popup();
  await view.node('quickPdf').click(); await view.flush();
  await view.node('useScroll').click(); await view.flush();
  assert.equal(view.stored.captureEngine, 'scroll');
  assert.equal(view.requests.length, 0);
  assert.deepEqual([view.starts()[0].mode, view.starts()[0].format], ['full', 'pdf']);
});

test('once chosen, Full page starts straight away; Visible area never asks', async () => {
  const chosen = await popup({ engine: 'scroll' });
  await chosen.node('quickFull').click(); await chosen.flush();
  assert.equal(chosen.starts().length, 1);
  const fresh = await popup();
  await fresh.node('quickVisible').click(); await fresh.flush();
  assert.equal(fresh.starts().length, 1);
  assert.notEqual(fresh.node('app').dataset.view, 'firstView');
});

test('More ways to capture send Area, Element, In 3 seconds, panel and feed', async () => {
  const view = await popup({ granted: true });
  for (const id of ['captureArea', 'captureElement', 'captureDelay', 'capturePanel', 'captureFeed']) { await view.node(id).click(); await view.flush(); }
  assert.deepEqual(view.starts().map(message => [message.mode, message.delay || 0]), [['area', 0], ['element', 0], ['visible', 3], ['region', 0], ['feed', 0]]);
});

test('protected pages show why, and capture buttons are off', async () => {
  const view = await popup({ url: 'chrome://settings/' });
  assert.equal(view.node('app').dataset.view, 'blockedView');
  assert.equal(view.node('quickFull').disabled, true);
  await view.node('quickFull').click(); await view.flush();
  assert.equal(view.starts().length, 0);
});
