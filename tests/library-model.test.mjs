import test from "node:test";
import assert from "node:assert/strict";
import { buildItems, groupOf, gridColumns, libraryKey, navCounts, clipsN, tileHeight, pressStartsDrag } from "../src/library/model.ts";

const NOW = new Date(2026, 11, 8, 15, 0).getTime();
const at = (days, hours = 0) => new Date(NOW - days * 864e5 - hours * 36e5).toISOString();
const clip = (id, created_at, is_pinned = false) => ({ id, created_at, is_pinned });

test("clips are grouped by day the way a person thinks of them", () => {
  assert.equal(groupOf(clip("a", at(0, 2)), "recent", NOW), "Today");
  assert.equal(groupOf(clip("a", at(1)), "recent", NOW), "Yesterday");
  assert.equal(groupOf(clip("a", at(4)), "recent", NOW), "This week");
  assert.equal(groupOf(clip("a", at(20)), "recent", NOW), "This month");
  assert.equal(groupOf(clip("a", at(90)), "recent", NOW), "Older");
  assert.equal(groupOf(clip("a", "not a date"), "recent", NOW), "Older");
});

test("pinned clips head every view except Pinned, which groups them by day, and Trash", () => {
  const pinned = clip("p", at(40), true);
  assert.equal(groupOf(pinned, "recent", NOW), "Pinned");
  assert.equal(groupOf(pinned, "image", NOW), "Pinned");
  assert.equal(groupOf(pinned, "pinned", NOW), "Older");
  assert.equal(groupOf(pinned, "trash", NOW), "In Trash");
});

test("the list gets one heading per group and one row per clip, and knows where each clip is", () => {
  const clips = [clip("p", at(9), true), clip("a", at(0)), clip("b", at(0, 1)), clip("c", at(1))];
  const { items, itemOf } = buildItems(clips, "recent", "list", 1, NOW);
  assert.deepEqual(items.map((i) => i.kind === "head" ? i.label : i.key), ["Pinned", "p", "Today", "a", "b", "Yesterday", "c"]);
  assert.deepEqual(itemOf, [1, 3, 4, 6]);
});

test("the grid fills lines of tiles and starts a new line at each heading", () => {
  const clips = [clip("a", at(0)), clip("b", at(0)), clip("c", at(0)), clip("d", at(1))];
  const { items, itemOf } = buildItems(clips, "image", "grid", 2, NOW);
  assert.deepEqual(items.map((i) => i.kind === "tiles" ? `${i.start}-${i.end}` : i.label), ["Today", "0-2", "2-3", "Yesterday", "3-4"]);
  assert.deepEqual(itemOf, [1, 1, 2, 4]);
});

test("Trash is always a list, even when the grid is chosen", () => {
  const { items } = buildItems([clip("a", at(0)), clip("b", at(2))], "trash", "grid", 4, NOW);
  assert.deepEqual(items.map((i) => i.kind), ["head", "row", "row"]);
});

test("grid columns follow the width, with 150 px tiles and an 8 px gap", () => {
  assert.equal(gridColumns(100), 1);
  assert.equal(gridColumns(150), 1);
  assert.equal(gridColumns(308), 2);
  assert.equal(gridColumns(800), 5);
  assert.ok(tileHeight(308, 2) > 100 && tileHeight(308, 2) < 200);
});

test("navigation counts: Text is text and code, Links are counted apart", () => {
  const counts = navCounts({ total_clips: 10, text_clips: 7, link_clips: 2, image_clips: 2, file_clips: 1, pinned_clips: 3, trash_clips: 4, total_bytes: 0 });
  assert.deepEqual(counts, { recent: 10, pinned: 3, image: 2, video: 0, text: 5, link: 2, file: 1, trash: 4 });
  assert.equal(navCounts({ total_clips: 12, text_clips: 7, link_clips: 2, image_clips: 2, file_clips: 1, video_clips: 2, pinned_clips: 3, trash_clips: 4, total_bytes: 0 }).video, 2, "recordings have their own section");
  assert.equal(navCounts(null).recent, null);
  assert.equal(clipsN(1), "1 clip");
  assert.equal(clipsN(1234), "1,234 clips");
});

const list = { inList: true, inSearch: false, grid: false, cols: 1, trash: false, canUndo: false };
const key = (k, extra = {}) => ({ key: k, ctrlKey: false, altKey: false, shiftKey: false, ...extra });

test("list keys: arrows, pages, ends, Space to select, Enter, Delete", () => {
  assert.deepEqual(libraryKey(key("ArrowDown"), list), { type: "move", by: 1, extend: false });
  assert.deepEqual(libraryKey(key("ArrowUp", { shiftKey: true }), list), { type: "move", by: -1, extend: true });
  assert.equal(libraryKey(key("ArrowRight"), list), null, "left and right move only in the grid");
  assert.deepEqual(libraryKey(key("PageDown"), list), { type: "page", by: 1 });
  assert.deepEqual(libraryKey(key("End"), list), { type: "last" });
  assert.deepEqual(libraryKey(key(" ", { shiftKey: true }), list), { type: "check", range: true });
  assert.deepEqual(libraryKey(key("Enter"), list), { type: "open" });
  assert.deepEqual(libraryKey(key("Delete"), list), { type: "delete" });
  assert.deepEqual(libraryKey(key("q"), list), { type: "type" }, "typing a letter starts a search");
});

test("grid keys move by a whole line up and down and by one tile sideways", () => {
  const grid = { ...list, grid: true, cols: 4 };
  assert.deepEqual(libraryKey(key("ArrowDown"), grid), { type: "move", by: 4, extend: false });
  assert.deepEqual(libraryKey(key("ArrowLeft"), grid), { type: "move", by: -1, extend: false });
});

test("Ctrl shortcuts, and the ones that do nothing in Trash", () => {
  assert.deepEqual(libraryKey(key("a", { ctrlKey: true }), list), { type: "check-all" });
  assert.deepEqual(libraryKey(key("C", { ctrlKey: true }), list), { type: "copy" });
  assert.deepEqual(libraryKey(key("p", { ctrlKey: true }), list), { type: "pin" });
  assert.deepEqual(libraryKey(key("e", { ctrlKey: true }), list), { type: "edit" });
  assert.equal(libraryKey(key("z", { ctrlKey: true }), list), null, "Ctrl+Z only when there is something to undo");
  assert.deepEqual(libraryKey(key("z", { ctrlKey: true }), { ...list, canUndo: true }), { type: "undo" });
  const trash = { ...list, trash: true };
  assert.equal(libraryKey(key("c", { ctrlKey: true }), trash), null);
  assert.equal(libraryKey(key("p", { ctrlKey: true }), trash), null);
  assert.equal(libraryKey(key("3", { altKey: true }), trash), null);
});

test("search, Escape and Alt+digits work from the search box; other fields keep their keys", () => {
  const search = { ...list, inList: false, inSearch: true };
  const elsewhere = { ...list, inList: false };
  assert.deepEqual(libraryKey(key("f", { ctrlKey: true }), elsewhere), { type: "search" });
  assert.deepEqual(libraryKey(key("k", { ctrlKey: true }), elsewhere), { type: "search" });
  assert.deepEqual(libraryKey(key("Escape"), elsewhere), { type: "escape" });
  assert.deepEqual(libraryKey(key("ArrowDown"), search), { type: "to-list" });
  assert.equal(libraryKey(key("a"), search), null, "letters type into the search box");
  assert.equal(libraryKey(key("Delete"), search), null);
  assert.deepEqual(libraryKey(key("2", { altKey: true }), search), { type: "copy-nth", index: 1 });
  assert.equal(libraryKey(key("2"), search), null, "plain digits are typed");
  assert.equal(libraryKey(key("ArrowDown"), elsewhere), null);
  assert.equal(libraryKey(key("a", { isComposing: true }), list), null);
});

test("a press on a row's checkbox or buttons never starts a drag, so the click ticks the box", () => {
  // 2.0.0: the drag held the pointer, the click landed on the row, and the clip was copied.
  const inside = (...matches) => ({ closest: selector => matches.some(m => selector.split(", ").includes(m)) ? {} : null });
  assert.equal(pressStartsDrag(inside(".cb")), false);
  assert.equal(pressStartsDrag(inside(".rb")), false);
  assert.equal(pressStartsDrag(inside()), true, "the rest of the row drags");
  assert.equal(pressStartsDrag(null), true);
});
