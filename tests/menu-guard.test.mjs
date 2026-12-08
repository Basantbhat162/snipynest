import test from "node:test";
import assert from "node:assert/strict";

// A minimal window: the guard only uses add/removeEventListener and timers. Node's EventTarget
// does not remove capture listeners, so listeners are kept here the way a browser keeps them.
const listeners = [];
const capture = (o) => (typeof o === "boolean" ? o : !!o?.capture);
const target = {
  addEventListener(type, fn, o) { if (!listeners.some((l) => l.type === type && l.fn === fn && l.capture === capture(o))) listeners.push({ type, fn, capture: capture(o) }); },
  removeEventListener(type, fn, o) { const i = listeners.findIndex((l) => l.type === type && l.fn === fn && l.capture === capture(o)); if (i >= 0) listeners.splice(i, 1); },
  dispatchEvent(event) { for (const l of [...listeners].sort((a, b) => b.capture - a.capture)) if (l.type === event.type && listeners.includes(l)) l.fn(event); },
};
globalThis.addEventListener = target.addEventListener;
globalThis.removeEventListener = target.removeEventListener;
const { swallowNextClick } = await import("../src/lib/menuGuard.ts");
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
function click() {
  const event = new Event("click", { cancelable: true });
  let reached = false;
  const behind = () => { reached = !event.defaultPrevented; };
  target.addEventListener("click", behind);
  target.dispatchEvent(event);
  target.removeEventListener("click", behind);
  return reached;
}

test("the click after a press that closed a menu is used up, and only that one", async () => {
  swallowNextClick();
  assert.equal(click(), false, "the press that closed the menu must not also click what was under it");
  assert.equal(click(), true, "the next click works normally");
});

test("a later press ends the guard when the first click never came", async () => {
  swallowNextClick();
  await tick();
  target.dispatchEvent(new Event("pointerdown"));
  assert.equal(click(), true);
});
