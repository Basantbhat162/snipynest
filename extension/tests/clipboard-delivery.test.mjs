import test from 'node:test';
import assert from 'node:assert/strict';
import {chunks, stageChunk, copyStaged, clipboardData, MARKER_TYPE, CHUNK} from '../clipboard-delivery.mjs';

function page({focused = true} = {}) {
  const writes = [];
  globalThis.window = {__omnicopyCapture: {token: 'current'}};
  globalThis.document = {hasFocus: () => focused};
  globalThis.ClipboardItem = class { constructor(data) { this.data = data; } };
  Object.defineProperty(globalThis, 'navigator', {configurable: true, value: {clipboard: {write: async items => { writes.push(items[0].data); }}}});
  return writes;
}

test('base64 is split at whole 4-character groups and joins back exactly', () => {
  assert.equal(CHUNK % 4, 0);
  const text = btoa('x'.repeat(1000));
  const parts = chunks(text, 64);
  assert.equal(parts.join(''), text);
  assert.ok(parts.slice(0, -1).every(part => part.length === 64));
  assert.deepEqual(chunks(''), ['']);
});

test('the page copies staged parts once, with the marker, and keeps nothing afterwards', async () => {
  const writes = page();
  assert.equal(stageChunk('current', 'png', 0, btoa('synthe')), true);
  assert.equal(stageChunk('current', 'png', 1, btoa('tic PNG')), true);
  assert.equal(await copyStaged('current', 'result-1', 2, 0), true);
  assert.equal(await writes[0]['image/png'].text(), 'synthetic PNG');
  assert.equal(await writes[0][MARKER_TYPE].text(), 'result-1');
  assert.equal(window.__snipynestTransfer, undefined);
  assert.equal(await copyStaged('current', 'result-1', 2, 0), false, 'Nothing left to copy twice');
});

test('the page refuses stale captures, missing parts, oversized parts and lost focus', async () => {
  const writes = page();
  assert.equal(stageChunk('old', 'png', 0, btoa('png')), false);
  assert.equal(stageChunk('current', 'png', 0, 'a'.repeat(8 * 1024 * 1024 + 1)), false);
  assert.equal(stageChunk('current', 'other', 0, 'AAAA'), false);
  stageChunk('current', 'png', 0, btoa('png'));
  assert.equal(await copyStaged('current', 'r', 2, 0), false, 'A missing part');
  stageChunk('current', 'png', 0, btoa('png'));
  document.hasFocus = () => false;
  assert.equal(await copyStaged('current', 'r', 1, 0), false);
  document.hasFocus = () => true;
  stageChunk('current', 'png', 0, btoa('png'));
  navigator.clipboard.write = async () => { throw new Error('denied'); };
  assert.equal(await copyStaged('current', 'r', 1, 0), false);
  assert.equal(window.__snipynestTransfer, undefined);
  assert.equal(writes.length, 0);
});

test('every clipboard copy carries the PNG, the marker and the PDF when there is one', async () => {
  const png = new Blob(['png'], {type: 'image/png'});
  const plain = clipboardData('id-1', png);
  assert.deepEqual(Object.keys(plain), ['image/png', MARKER_TYPE]);
  assert.equal(plain[MARKER_TYPE].type, 'application/x-snipynest-capture');
  const withPdf = clipboardData('id-2', png, new Blob(['%PDF']));
  assert.equal(await withPdf['web application/x-snipynest-capture-pdf'].text(), '%PDF');
});
