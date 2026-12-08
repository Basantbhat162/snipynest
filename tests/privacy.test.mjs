import test from "node:test";
import assert from "node:assert/strict";
import { parseList, skipMessage } from "../src/lib/privacy.ts";

test("lists typed one per line drop blanks, spaces and repeats", () => {
  assert.deepEqual(parseList(" Signal.exe \r\n\n signal.exe\nCode.exe\n"), ["Signal.exe", "Code.exe"]);
  assert.deepEqual(parseList(""), []);
});

test("skip notices never quote the copy and stay quiet for ignored apps", () => {
  assert.match(skipMessage("secret"), /password or key/);
  assert.match(skipMessage("once"), /wasn’t saved/);
  assert.equal(skipMessage("ignored"), null);
});

import { createHold, holdKey } from "../src/lib/hold.ts";
import { eraseMessage } from "../src/lib/privacy.ts";

function fakeTimers() {
  let next = 1; const pending = new Map();
  return { set: (fn, ms) => { const id = next++; pending.set(id, { fn, ms }); return id; }, clear: id => pending.delete(id), fire() { for (const [id, { fn }] of [...pending]) { pending.delete(id); fn(); } }, get count() { return pending.size; } };
}

test("erase needs a full hold: releasing early cancels and key repeat does not restart", () => {
  const timers = fakeTimers(); const changes = []; let done = 0;
  const hold = createHold(1500, () => done++, value => changes.push(value), timers);
  hold.start(); hold.start();
  assert.equal(timers.count, 1, "a repeat keeps the first timer");
  hold.cancel();
  assert.equal(done, 0); assert.equal(timers.count, 0);
  hold.start(); timers.fire();
  assert.equal(done, 1); assert.equal(hold.holding, false);
  assert.deepEqual(changes, [true, false, true, false]);
  assert.ok(holdKey(" ") && holdKey("Enter") && !holdKey("Delete"));
});

test("the erase result counts clips and says when the web cache stayed", () => {
  assert.equal(eraseMessage(1, true), "Erased 1 clip and its files.");
  assert.equal(eraseMessage(1234, true), "Erased 1,234 clips and their files.");
  assert.match(eraseMessage(0, false), /could not be cleared/);
});
