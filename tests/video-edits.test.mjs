import test from "node:test";
import assert from "node:assert/strict";
import * as v from "../src/recording/edits.ts";

const ten = v.initialEdits(10_000);

test("an untouched video keeps everything and changes nothing", () => {
  assert.deepEqual(v.keptRanges(ten), [[0, 10_000]]);
  assert.equal(v.resultLength(ten), 10_000);
  assert.equal(v.changed(ten), false);
  assert.deepEqual(v.exportEdit(ten, null), {keep: [[0, 10_000]], crop: null, mute: false, size: null});
});

test("split, then delete the middle part: the rest joins up", () => {
  let e = v.split(v.split(ten, 3_000), 6_000);
  assert.deepEqual(v.parts(e).map(p => [p.start, p.end]), [[0, 3_000], [3_000, 6_000], [6_000, 10_000]]);
  e = v.togglePart(e, 4_500);
  assert.deepEqual(v.keptRanges(e), [[0, 3_000], [6_000, 10_000]]);
  assert.equal(v.resultLength(e), 7_000);
  assert.equal(v.changed(e), true);
  // Where a moment plays in the result, and where playback goes next.
  assert.equal(v.resultTime(e, 6_500), 3_500);
  assert.equal(v.nextKept(e, 4_000), 6_000);
  assert.equal(v.nextKept(e, 2_000), 2_000);
  assert.equal(v.nextKept(e, 10_000), null);
  // Restoring brings it back.
  assert.deepEqual(v.keptRanges(v.togglePart(e, 4_500)), [[0, 10_000]]);
});

test("splits too close to an edge or another split are refused", () => {
  assert.equal(v.canSplit(ten, 50), false);
  assert.equal(v.canSplit(ten, 9_950), false);
  const once = v.split(ten, 5_000);
  assert.equal(v.canSplit(once, 5_050), false);
  assert.equal(v.split(once, 5_050), once, "unchanged, same object");
  assert.equal(v.canSplit(once, 5_200), true);
});

test("a split inside a deleted part keeps both halves deleted", () => {
  const e = v.split(v.togglePart(v.split(ten, 5_000), 7_000), 8_000);
  assert.deepEqual(v.parts(e).map(p => p.removed), [false, true, true]);
  assert.deepEqual(v.keptRanges(e), [[0, 5_000]]);
});

test("the last kept part can't be deleted, and trim can't leave nothing", () => {
  const one = v.togglePart(v.split(ten, 5_000), 2_000);
  assert.equal(v.canDelete(one, 7_000), false);
  assert.equal(v.togglePart(one, 7_000), one);
  assert.equal(v.setTrim(one, 5_000, 5_050), one);
  // Trimming to the deleted part only would leave nothing.
  assert.equal(v.setTrim(one, 0, 5_000), one);
  const trimmed = v.setTrim(ten, 1_000.4, 12_000);
  assert.deepEqual([trimmed.trimStart, trimmed.trimEnd], [1_000, 10_000]);
  assert.deepEqual(v.keptRanges(trimmed), [[1_000, 10_000]]);
});

test("slivers shorter than a tenth of a second are left out, as the export does", () => {
  const e = v.setTrim(v.split(ten, 5_000), 4_950, 10_000);
  assert.deepEqual(v.keptRanges(e), [[4_950, 10_000]], "touching parts join, so nothing is lost");
  const gap = v.setTrim(v.togglePart(v.split(v.split(ten, 5_000), 5_200), 5_100), 4_950, 10_000);
  assert.deepEqual(v.keptRanges(gap), [[5_200, 10_000]]);
});

test("crops are even, inside the picture, and the whole picture means no crop", () => {
  assert.deepEqual(v.evenCrop({x: 11, y: 7, width: 301, height: 201}, 1280, 720), {x: 10, y: 6, width: 302, height: 202});
  assert.deepEqual(v.evenCrop({x: 1001, y: 0, width: 500, height: 720}, 1280, 720), {x: 1000, y: 0, width: 280, height: 720});
  assert.equal(v.evenCrop({x: 0, y: 0, width: 1280, height: 720}, 1280, 720), null);
  assert.equal(v.evenCrop(null, 1280, 720), null);
  const cropped = {...ten, crop: {x: 0, y: 0, width: 640, height: 360}};
  assert.equal(v.changed(cropped), true);
  assert.equal(v.changed({...ten, mute: true}), true);
});

test("size choices are only ever smaller than the picture", () => {
  assert.deepEqual(v.sizeChoices(1920, 1080).map(c => c.label), ["Original", "720p"]);
  assert.deepEqual(v.sizeChoices(3840, 2160).map(c => c.value), [null, 1080, 720]);
  assert.deepEqual(v.sizeChoices(1080, 1920).map(c => c.value), [null, 720], "portrait: the short side counts");
  assert.deepEqual(v.sizeChoices(640, 360).map(c => c.value), [null]);
});

test("times read as minutes, seconds and tenths", () => {
  assert.equal(v.clock(0), "0:00.0");
  assert.equal(v.clock(7_459), "0:07.4");
  assert.equal(v.clock(723_000), "12:03.0");
  assert.equal(v.clock(3_723_000), "1:02:03.0");
  assert.equal(v.clock(-5), "0:00.0");
});

test("undo and redo walk whole edit lists, and a new change clears redo", () => {
  let h = v.startHistory(ten);
  h = v.commit(h, v.split(ten, 5_000));
  h = v.commit(h, v.togglePart(h.present, 7_000));
  assert.equal(v.resultLength(h.present), 5_000);
  h = v.undo(h);
  assert.equal(v.resultLength(h.present), 10_000);
  assert.equal(h.present.cuts.length, 1);
  h = v.redo(h);
  assert.equal(v.resultLength(h.present), 5_000);
  h = v.undo(v.undo(h));
  assert.equal(h.present, ten);
  assert.equal(v.undo(h), h, "nothing more to undo");
  h = v.commit(h, {...ten, mute: true});
  assert.equal(h.future.length, 0);
  assert.equal(v.commit(h, h.present), h, "no change, no step");
  let long = v.startHistory(0);
  for (let i = 1; i <= v.HISTORY_LIMIT + 20; i++) long = v.commit(long, i);
  assert.equal(long.past.length, v.HISTORY_LIMIT);
});
