// The clipboard popup's model and key map (src/clipboard/model.ts), driven with a fake
// native side. Synthetic clips only.
import test from "node:test";
import assert from "node:assert/strict";
import { PopupModel, keyCommand, ago, highlight, detail, oneLine } from "../src/clipboard/model.ts";

const tick = () => new Promise((resolve) => setImmediate(resolve));
const clip = (id, extra = {}) => ({ id, hash: "a".repeat(64), clip_type: "text", text_content: `Synthetic ${id}`, char_count: 11, byte_size: 11, created_at: "2026-12-01T10:00:00Z", is_pinned: false, is_deleted: false, ...extra });
const session = { id: "session", can_paste: true, paused: false };

async function harness(native = {}) {
  const calls = [];
  let rows = [clip("a"), clip("b", { clip_type: "link", text_content: "https://example.com" }), clip("c", { clip_type: "image", text_content: null, dimensions: "960x600" })];
  const model = new PopupModel(async (name, args) => {
    calls.push({ name, args });
    if (native[name]) return native[name](args);
    if (name === "get_quick_clips") return rows.filter((c) => !args.search || c.text_content?.includes(args.search));
    if (name === "paste_quick_clip") return { pasted: true };
    if (name === "toggle_clip_pin") return true;
    if (name === "prepare_clip_batch") return { token: "batch", count: 2 };
    if (name === "trash_clip_batch") return 2;
    return undefined;
  });
  model.start();
  model.opened(session);
  await tick();
  return { model, calls, count: (name) => calls.filter((call) => call.name === name).length, setRows: (next) => { rows = next; } };
}
const key = (key, extra = {}) => ({ key, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false, ...extra });
const context = (extra = {}) => ({ inSearch: true, typing: true, caretAtEnd: true, caretAtStart: true, textSelected: false, search: "", preview: false, clip: { clip_type: "text" }, canUndo: false, ...extra });

test("a double click pastes once, and pinning is a separate action", async () => {
  let finish;
  const ui = await harness({ paste_quick_clip: () => new Promise((resolve) => { finish = resolve; }) });
  const first = ui.model.current();
  void ui.model.paste(first);
  void ui.model.paste(first);
  assert.equal(ui.count("paste_quick_clip"), 1);
  assert.equal(ui.model.getSnapshot().busy, true);
  finish({ pasted: true });
  await tick();
  await ui.model.togglePin(first);
  assert.equal(ui.count("paste_quick_clip"), 1);
  assert.equal(ui.count("toggle_clip_pin"), 1);
  assert.deepEqual(ui.calls.find((call) => call.name === "paste_quick_clip").args, { id: "session", clipId: "a", copyOnly: false });
});

test("a new search makes the old results unpasteable at once", async () => {
  const ui = await harness({ get_quick_clips: () => new Promise(() => {}) });
  const old = ui.model.current();
  ui.model.setSearch("other");
  await ui.model.paste(old);
  assert.equal(ui.count("paste_quick_clip"), 0);
});

test("without a destination, choosing a clip only copies it", async () => {
  const ui = await harness();
  ui.model.closed();
  ui.model.opened({ id: "tray", can_paste: false, paused: false, message: "Choose a clip to copy." });
  await tick();
  assert.equal(ui.model.getSnapshot().notice.text, "Choose a clip to copy.");
  await ui.model.paste(ui.model.current());
  assert.equal(ui.calls.at(-1).args.copyOnly, true);
});

test("IME Enter, repeated Enter and Ctrl+C on selected search text do not act on a clip", () => {
  assert.equal(keyCommand(key("Enter", { isComposing: true }), context()), null);
  assert.equal(keyCommand(key("Enter", { repeat: true }), context()), null);
  assert.equal(keyCommand(key("c", { ctrlKey: true }), context({ textSelected: true })), null);
  assert.deepEqual(keyCommand(key("c", { ctrlKey: true }), context()), { type: "copy" });
  assert.deepEqual(keyCommand(key("Enter"), context()), { type: "paste" });
  assert.deepEqual(keyCommand(key("Enter", { ctrlKey: true }), context({ clip: { clip_type: "link" } })), { type: "open-link" });
  // Keys typed in other controls, such as a chip or the preview, stay theirs.
  assert.equal(keyCommand(key("Enter"), context({ inSearch: false })), null);
});

test("Alt+1–9 paste a row; plain digits type into the search and paste only from the list", () => {
  assert.equal(keyCommand(key("3"), context()), null);
  assert.equal(keyCommand(key("3"), context({ search: "invoice" })), null);
  assert.deepEqual(keyCommand(key("3", { altKey: true }), context({ search: "invoice" })), { type: "paste", index: 2 });
  assert.deepEqual(keyCommand(key("3"), context({ typing: false })), { type: "paste", index: 2 });
  assert.equal(keyCommand(key("0", { altKey: true }), context()), null);
});

test("arrows move and open the preview only from the end of the search text", () => {
  assert.deepEqual(keyCommand(key("ArrowDown"), context()), { type: "move", by: 1 });
  assert.deepEqual(keyCommand(key("PageUp"), context()), { type: "page", by: -1 });
  assert.equal(keyCommand(key("ArrowRight"), context({ search: "ab", caretAtEnd: false })), null);
  assert.deepEqual(keyCommand(key("ArrowRight"), context()), { type: "preview", on: true });
  assert.deepEqual(keyCommand(key("ArrowLeft"), context({ preview: true })), { type: "preview", on: false });
  assert.equal(keyCommand(key("ArrowLeft"), context({ preview: true, search: "ab", caretAtStart: false })), null);
  assert.equal(keyCommand(key("e", { ctrlKey: true }), context()), null);
  assert.deepEqual(keyCommand(key("E", { ctrlKey: true }), context({ clip: { clip_type: "image" } })), { type: "edit" });
});

test("Escape closes the confirm, then the preview, then clears the search, then the popup", async () => {
  const ui = await harness();
  await ui.model.askClear();
  await ui.model.showPreview(true);
  ui.model.setSearch("Synthetic");
  await tick();
  ui.model.escape();
  assert.equal(ui.model.getSnapshot().confirm, null);
  assert.ok(ui.model.getSnapshot().preview === null, "the search change closed the preview");
  await ui.model.showPreview(true);
  ui.model.escape();
  assert.equal(ui.model.getSnapshot().preview, null);
  ui.model.escape();
  assert.equal(ui.model.getSnapshot().search, "");
  ui.model.escape();
  await tick();
  assert.equal(ui.count("dismiss_quick_clipboard"), 1);
});

test("Clear counts every unpinned clip whatever the search shows, and Undo brings them back", async () => {
  const ui = await harness();
  ui.model.setSearch("a");
  await tick();
  await ui.model.askClear();
  assert.deepEqual(ui.calls.find((call) => call.name === "prepare_clip_batch").args, { filter: { trash_only: false }, ids: [], includePinned: false });
  assert.equal(ui.model.getSnapshot().confirm.count, 2);
  await ui.model.paste(ui.model.current());
  assert.equal(ui.count("paste_quick_clip"), 0, "no paste while the confirm is open");
  await ui.model.confirmClear();
  assert.equal(ui.model.getSnapshot().notice.text, "Moved 2 clips to Trash.");
  assert.ok(ui.model.canUndo());
  await ui.model.undo();
  assert.deepEqual(ui.calls.find((call) => call.name === "undo_clip_batch").args, { token: "batch" });
  assert.equal(ui.model.canUndo(), false);
});

test("Delete moves one clip to Trash with Undo, and closing forgets Undo and the search", async () => {
  const ui = await harness();
  ui.model.select(1);
  await ui.model.remove(ui.model.current());
  assert.deepEqual(ui.model.clips.getSnapshot().clips.map((c) => c.id), ["a", "c"]);
  assert.equal(ui.model.getSnapshot().notice.undo.id, "b");
  await ui.model.undo();
  assert.deepEqual(ui.calls.find((call) => call.name === "restore_clip").args, { id: "b" });
  await ui.model.remove(ui.model.current());
  ui.model.setFilter("link");
  ui.model.setSearch("x");
  ui.model.closed();
  const view = ui.model.getSnapshot();
  assert.deepEqual([view.search, view.filter, view.active, view.notice, view.session, ui.model.canUndo()], ["", "all", 0, null, null, false]);
});

test("the Pinned chip asks for pinned clips of every kind, and unpinning there removes the row", async () => {
  const ui = await harness({ toggle_clip_pin: () => false });
  ui.model.setFilter("pinned");
  await tick();
  assert.deepEqual(ui.calls.at(-1).args, { search: "", kind: null, pinned: true, offset: 0 });
  await ui.model.togglePin(ui.model.current());
  assert.equal(ui.model.clips.getSnapshot().clips.some((c) => c.id === "a"), false);
});

test("leaving for the main window passes the clip and the action", async () => {
  const ui = await harness();
  ui.model.select(2);
  await ui.model.leave("edit", ui.model.current());
  assert.deepEqual(ui.calls.at(-1), { name: "open_quick_workspace", args: { id: "session", clipId: "c", action: "edit" } });
  await ui.model.togglePaused();
  assert.deepEqual(ui.calls.at(-1), { name: "set_capture_paused", args: { paused: true } });
  assert.equal(ui.model.getSnapshot().paused, true);
});

test("a failed action shows its message and frees the popup", async () => {
  const ui = await harness({ trash_clip: () => { throw new Error("This Clip no longer exists"); } });
  await ui.model.remove(ui.model.current());
  const view = ui.model.getSnapshot();
  assert.equal(view.notice.text, "This Clip no longer exists");
  assert.equal(view.notice.kind, "error");
  assert.equal(view.busy, false);
});

test("row text: folded whitespace, a visible match, and Windows-style times and details", () => {
  assert.equal(oneLine({ clip_type: "text", text_content: "one\n\n  two\tthree" }), "one two three");
  assert.equal(oneLine({ clip_type: "image", text_content: "ignored" }), "Image");
  assert.equal(oneLine({ clip_type: "image", source_app: "SnipyNest" }), "Screenshot");
  const long = `${"x".repeat(60)}needle tail`;
  const [before, match, after] = highlight(long, "NEEDLE");
  assert.equal(match, "needle");
  assert.ok(before.startsWith("…") && before.length === 25);
  assert.equal(after, " tail");
  assert.deepEqual(highlight("abc", ""), ["abc", "", ""]);
  const now = Date.parse("2026-12-08T12:00:00Z");
  assert.equal(ago("2026-12-08T11:59:40Z", now), "now");
  assert.equal(ago("2026-12-08T11:15:00Z", now), "45 min");
  assert.equal(ago("2026-12-08T07:00:00Z", now), "5 h");
  assert.equal(ago("2026-12-07T09:00:00Z", now), "Yesterday");
  assert.equal(ago("2026-12-01T09:00:00Z", now), "1 Dec");
  assert.equal(detail({ clip_type: "image", dimensions: "1920x1080" }), "1920 × 1080");
  assert.equal(detail({ clip_type: "text", char_count: 1 }), "1 character");
  assert.equal(detail({ clip_type: "file", byte_size: 3 * 1024 * 1024 }), "3.0 MB");
});

test("dragging a row hands that clip to the native drag once, and a failed drag says why", async () => {
  let finish;
  const ui = await harness({ start_native_drag: () => new Promise((resolve) => { finish = resolve; }) });
  const image = ui.model.clips.getSnapshot().clips[2];
  void ui.model.drag(image);
  void ui.model.drag(image);
  assert.equal(ui.count("start_native_drag"), 1);
  assert.deepEqual(ui.calls.find((call) => call.name === "start_native_drag").args, { clipIds: ["c"] });
  finish(true);
  await tick();
  const failing = await harness({ start_native_drag: () => Promise.reject(new Error("The clip file is missing")) });
  await failing.model.drag(failing.model.current());
  assert.match(failing.model.getSnapshot().notice.text, /missing/);
  failing.model.closed();
  await failing.model.drag(failing.model.current());
  assert.equal(failing.count("start_native_drag"), 1, "no drag without an open popup");
});
