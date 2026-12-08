import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
const source = await readFile(new URL('../popup.js', import.meta.url), 'utf8');

async function popup({ url = 'https://example.test/', granted = false, engine, grant = true, commands = [], openFails = false } = {}) {
  const nodes = new Map();
  const node = id => { if (!nodes.has(id)) nodes.set(id, { hidden: true, dataset: {}, value: '', checked: false, rows: [], addEventListener(type, fn) { this[type] = fn; }, setAttribute() {}, focus() {}, replaceChildren() { this.rows = []; }, append(row) { this.rows.push(row.children.map(child => child.textContent)); } }); return nodes.get(id); };
  const opened = [];
  const createElement = () => ({ children: [], textContent: '', append(...items) { this.children.push(...items); } });
  const sent = [], stored = {}, requests = [];
  const chrome = {
    runtime: { onMessage: { addListener() {} }, sendMessage: async message => { sent.push(message); return message.action === 'start-capture' ? { success: true } : message.action === 'capture-status' ? { phase: 'idle' } : { success: false }; } },
    commands: { getAll: async () => commands },
    tabs: { query: async () => [{ id: 7, url }], create: async ({ url: address }) => { opened.push(address); if (openFails) throw new Error('refused'); } },
    storage: { local: { get: async key => ({ [key]: key === 'captureEngine' ? engine : undefined }), set: async value => Object.assign(stored, value) } },
    permissions: { contains: async () => granted, request: async request => { requests.push(request); return grant; } },
  };
  vm.runInNewContext(source, { Blob, URL, console, setTimeout, clearTimeout, document: { getElementById: node, hasFocus: () => true, createElement }, chrome, fetch: async () => ({ ok: false }) });
  const flush = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve)); };
  await flush();
  return { node, sent, stored, requests, flush, opened, starts: () => sent.filter(message => message.action === 'start-capture') };
}

test('Full page and PDF start straight away and never ask for a permission', async () => {
  const view = await popup();
  await view.node('quickFull').click(); await view.flush();
  await view.node('quickPdf').click(); await view.flush();
  assert.deepEqual(view.starts().map(message => [message.mode, message.format]), [['full', 'png'], ['full', 'pdf']]);
  assert.equal(view.requests.length, 0);
});

test('the Shortcuts tile lists the browser keys and opens the browser shortcuts page', async () => {
  const view = await popup({ commands: [{ name: 'capture-long-page', shortcut: 'Alt+Shift+F' }], openFails: true });
  await view.node('captureShortcuts').click(); await view.flush();
  assert.equal(view.node('app').dataset.view, 'keysView');
  assert.deepEqual(view.node('keyList').rows, [['Visible area', 'Not set'], ['Full page', 'Alt+Shift+F'], ['Full page as PDF', 'Not set']]);
  await view.node('editShortcuts').click(); await view.flush();
  assert.deepEqual(view.opened, ['chrome://extensions/shortcuts']);
  assert.equal(view.node('keysAddress').hidden, false, 'When the browser refuses, the address is shown to copy');
  await view.node('keysBack').click(); await view.flush();
  assert.equal(view.node('app').dataset.view, 'readyView');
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
