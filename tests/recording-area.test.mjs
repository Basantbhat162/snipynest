import test from "node:test";
import assert from "node:assert/strict";
import {recordArea, recordScreen, recordBarPosition, displayChoices, allDisplaysArea} from "../src/recording/area.ts";
import {duration, detail, oneLine, leadIcon} from "../src/lib/clipText.ts";

const screens = [{x: 0, y: 0, width: 1920, height: 1080}, {x: 1920, y: -200, width: 2560, height: 1440}];

test("a recording keeps to the display holding the selection's centre, in even whole pixels", () => {
  assert.deepEqual(recordArea({x: 100.4, y: 50.6, width: 641.3, height: 360.2}, screens), {x: 100, y: 51, width: 642, height: 360});
  // Spanning two displays: the part on the display with the centre.
  assert.deepEqual(recordArea({x: 1800, y: 100, width: 400, height: 300}, screens), {x: 1920, y: 100, width: 280, height: 300});
  assert.deepEqual(recordArea({x: 1500, y: 100, width: 400, height: 300}, screens), {x: 1500, y: 100, width: 400, height: 300});
  assert.deepEqual(recordArea(screens[1], screens), screens[1]);
  assert.equal(recordScreen({x: 1800, y: 1150, width: 10, height: 10}, screens), screens[0], "a gap uses the nearest display");
});

test("too small an area is refused", () => {
  assert.equal(recordArea({x: 0, y: 0, width: 31, height: 400}, screens), null);
  assert.equal(recordArea({x: 1900, y: 0, width: 50, height: 400}, screens), null, "under 32 on the display with the centre");
  assert.deepEqual(recordArea({x: 0, y: 0, width: 33, height: 33}, screens), {x: 0, y: 0, width: 32, height: 32});
});

test("the Record bar sits under the area, else above it, else inside it, and stays on its display", () => {
  const screen = {x: 0, y: 0, width: 1366, height: 768}, bar = {width: 360, height: 44};
  assert.deepEqual(recordBarPosition({x: 400, y: 100, width: 400, height: 300}, bar, screen), {x: 420, y: 408});
  assert.deepEqual(recordBarPosition({x: 400, y: 400, width: 400, height: 340}, bar, screen), {x: 420, y: 348});
  assert.deepEqual(recordBarPosition(screen, bar, screen), {x: 503, y: 716});
  for (const x of [-50, 0, 1300]) {
    const at = recordBarPosition({x, y: 100, width: 60, height: 60}, bar, screen);
    assert.ok(at.x >= 8 && at.x + bar.width <= 1358, JSON.stringify(at));
  }
});

test("lengths read like a player's, and a recording reads as one", () => {
  assert.equal(duration(0), "0:00");
  assert.equal(duration(65_400), "1:05");
  assert.equal(duration(3_723_000), "1:02:03");
  const clip = {clip_type: "video", text_content: "SnipyNest 2026-12-10 10-00-00.mp4", duration_ms: 75_000, byte_size: 3 * 1024 * 1024, char_count: 0};
  assert.equal(detail(clip), "1:15 · 3.0 MB");
  assert.equal(oneLine(clip), "SnipyNest 2026-12-10 10-00-00.mp4");
  assert.equal(oneLine({...clip, text_content: ""}), "Screen recording");
  assert.equal(leadIcon(clip), "video");
});

test("the Display menu numbers displays left to right and names them from the main display", () => {
  // The owner's layout in frame pixels: portrait on the left, main, a small one on the right.
  const screens = [{x: 1080, y: 420, width: 1920, height: 1080}, {x: 0, y: 0, width: 1080, height: 1920}, {x: 3000, y: 420, width: 1366, height: 768}];
  assert.deepEqual(displayChoices(screens, {x: 1080, y: 420}), [
    {index: 1, number: 1, name: "Left", width: 1080, height: 1920},
    {index: 0, number: 2, name: "Main", width: 1920, height: 1080},
    {index: 2, number: 3, name: "Right", width: 1366, height: 768},
  ]);
  // Two on one side: the nearer is "Right", the next "Right 2"; one above is "Above".
  const row = [{x: 0, y: 0, width: 1920, height: 1080}, {x: 3840, y: 0, width: 1920, height: 1080}, {x: 1920, y: 0, width: 1920, height: 1080}, {x: 0, y: -1440, width: 2560, height: 1440}];
  assert.deepEqual(displayChoices(row).map(each => `${each.number} ${each.name}`), ["1 Above", "2 Main", "3 Right", "4 Right 2"]);
  // Without a main display found (old data), the left one is the reference.
  assert.equal(displayChoices([{x: 0, y: 0, width: 800, height: 600}], {x: 9, y: 9})[0].name, "Main");
  assert.deepEqual(displayChoices([]), []);
});

test("the Display menu uses Windows' display numbers when Windows gives every display its own", () => {
  // As on a PC whose main display is \\.\DISPLAY2, with DISPLAY3 to its left and DISPLAY1 to its right.
  const screens = [{x: 1080, y: 418, width: 1920, height: 1080}, {x: 0, y: 0, width: 1080, height: 1920}, {x: 3000, y: 591, width: 1366, height: 768}];
  assert.deepEqual(displayChoices(screens, {x: 1080, y: 418}, [2, 3, 1]).map(each => `${each.number} ${each.name} ${each.index}`), ["1 Right 2", "2 Main 0", "3 Left 1"], "listed by Windows number");
  // Unknown (0), repeated or missing numbers fall back to left to right.
  for (const numbers of [[2, 0, 1], [1, 1, 2], [1, 2], undefined]) {
    assert.deepEqual(displayChoices(screens, {x: 1080, y: 418}, numbers).map(each => `${each.number} ${each.name}`), ["1 Left", "2 Main", "3 Right"], String(numbers));
  }
});

test("All displays is the rectangle around every display", () => {
  assert.deepEqual(allDisplaysArea([{x: 1080, y: 420, width: 1920, height: 1080}, {x: 0, y: 0, width: 1080, height: 1920}, {x: 3000, y: 420, width: 1366, height: 768}]), {x: 0, y: 0, width: 4366, height: 1920});
  assert.equal(allDisplaysArea([]), null);
});
