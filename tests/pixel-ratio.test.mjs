import test from "node:test";
import assert from "node:assert/strict";
import { MAX_PREVIEW_PIXELS, previewPixelRatio, subscribePixelRatio } from "../src/lib/pixelRatio.ts";

test("previews use the full display scale up to a bounded backing store", () => {
  assert.equal(previewPixelRatio(1.5, 1200, 800), 1.5);
  assert.equal(previewPixelRatio(3, 1200, 800), 3, "300% displays are no longer capped at 2x");
  const ratio = previewPixelRatio(3, 3840, 2160);
  assert.ok(3840 * 2160 * ratio * ratio <= MAX_PREVIEW_PIXELS + 1, "a 4K preview stays within the pixel budget");
  assert.equal(previewPixelRatio(Number.NaN, 100, 100), 1);
  assert.equal(previewPixelRatio(0, 100, 100), 1);
});

test("display scale changes re-subscribe to the new scale", () => {
  const queries = [];
  const previous = globalThis.window;
  globalThis.window = {
    devicePixelRatio: 1,
    matchMedia(query) {
      const listeners = new Set();
      const entry = { query, listeners, addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn) };
      queries.push(entry);
      return entry;
    },
  };
  try {
    const seen = [];
    const stop = subscribePixelRatio(ratio => seen.push(ratio));
    assert.equal(queries[0].query, "(resolution: 1dppx)");
    globalThis.window.devicePixelRatio = 1.5;
    [...queries[0].listeners][0]();
    assert.deepEqual(seen, [1.5]);
    assert.equal(queries[0].listeners.size, 0, "the old query is released");
    assert.equal(queries[1].query, "(resolution: 1.5dppx)");
    stop();
    assert.equal(queries[1].listeners.size, 0);
  } finally { globalThis.window = previous; }
});
