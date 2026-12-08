import test from "node:test";
import assert from "node:assert/strict";
import { HistoryController, PAGE_SIZE, filterFor } from "../src/lib/history.ts";

const clip = (id) => ({ id });
const rows = (from, count) => Array.from({ length: count }, (_, i) => clip(String(from + i)));

test("a late query cannot overwrite a newer view or search", async () => {
  const pending = [];
  const h = new HistoryController((filter) => new Promise((resolve) => pending.push({ filter, resolve })));
  const old = h.load("recent", "old");
  const next = h.load("image", "new");
  pending[1].resolve([clip("new")]);
  await next;
  pending[0].resolve([clip("old")]);
  await old;
  assert.equal(h.snapshot.clips[0].id, "new");
  assert.deepEqual(h.snapshot.view, { view: "image", search: "new" });
  assert.equal(h.snapshot.loading, false);
});

test("clearing empties actionable rows at once, before the next view loads", async () => {
  const pending = [];
  const h = new HistoryController((filter) => new Promise((resolve) => pending.push({ filter, resolve })));
  const first = h.load("recent", "");
  pending[0].resolve([clip("old")]);
  await first;
  h.clear();
  assert.deepEqual(h.snapshot.clips, []);
  assert.equal(h.snapshot.view, null);
  assert.equal(h.snapshot.loading, true);
});

test("the first page is bounded and a lookahead row tells whether more exist", async () => {
  let request;
  const h = new HistoryController(async (filter) => { request = filter; return rows(0, PAGE_SIZE + 1); });
  await h.load("recent", "");
  assert.equal(request.offset, 0);
  assert.equal(request.limit, PAGE_SIZE + 1);
  assert.equal(h.snapshot.clips.length, PAGE_SIZE);
  assert.equal(h.snapshot.hasMore, true);
});

test("scrolling appends the next page after the loaded rows, never repeating a row", async () => {
  const requests = [];
  const h = new HistoryController(async (filter) => {
    requests.push(filter);
    // A new copy arrived between the pages, so the second page repeats the last row.
    return filter.offset === 0 ? rows(0, PAGE_SIZE + 1) : rows(PAGE_SIZE - 1, 30);
  });
  await h.load("text", "");
  await h.more();
  assert.equal(requests[1].offset, PAGE_SIZE);
  assert.equal(requests[1].clip_type, "words");
  assert.equal(h.snapshot.clips.length, PAGE_SIZE + 29);
  assert.equal(new Set(h.snapshot.clips.map((c) => c.id)).size, h.snapshot.clips.length);
  assert.equal(h.snapshot.hasMore, false);
  await h.more();
  assert.equal(requests.length, 2, "no query once the end is reached");
});

test("refresh reloads every shown row in bounded queries and can reach a row further down", async () => {
  const requests = [];
  const h = new HistoryController(async (filter) => { requests.push(filter); return rows(filter.offset, Math.min(filter.limit, 1000 - filter.offset)); });
  await h.load("recent", "");
  await h.refresh(450);
  assert.ok(requests.slice(1).every((r) => r.limit <= 200), "the database caps one query at 200 rows");
  assert.equal(h.snapshot.clips.length, 450);
  assert.equal(h.snapshot.clips[449].id, "449");
  assert.equal(h.snapshot.hasMore, true);
  assert.deepEqual(h.snapshot.view, { view: "recent", search: "" });
});

test("a refresh keeps the shown rows on screen until the new ones arrive", async () => {
  const pending = [];
  const h = new HistoryController(() => new Promise((resolve) => pending.push(resolve)));
  const loading = h.load("recent", "");
  pending.shift()(rows(0, 3));
  await loading;
  const refreshing = h.refresh();
  assert.equal(h.snapshot.clips.length, 3);
  assert.equal(h.snapshot.loading, true);
  pending.shift()(rows(10, 2));
  await refreshing;
  assert.deepEqual(h.snapshot.clips.map((c) => c.id), ["10", "11"]);
  assert.equal(h.snapshot.hasMore, false);
  assert.equal(h.snapshot.loading, false);
});

test("a failed load clears stale rows and shows an error to retry", async () => {
  const h = new HistoryController(async () => { throw new Error("Database unavailable"); });
  await h.load("trash", "");
  assert.deepEqual(h.snapshot.clips, []);
  assert.equal(h.snapshot.error, "Database unavailable");
  assert.equal(h.snapshot.loading, false);
});

test("each Library view asks for the right clips", () => {
  assert.deepEqual(filterFor("recent", "  "), { search: undefined, clip_type: undefined, pinned_only: false, trash_only: false });
  assert.deepEqual(filterFor("pinned", " hello "), { search: "hello", clip_type: undefined, pinned_only: true, trash_only: false });
  assert.equal(filterFor("text", "").clip_type, "words", "Text includes code");
  assert.equal(filterFor("image", "").clip_type, "image");
  assert.equal(filterFor("link", "").clip_type, "link");
  assert.equal(filterFor("file", "").clip_type, "file");
  assert.equal(filterFor("trash", "").trash_only, true);
});
