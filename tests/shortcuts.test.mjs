import test from "node:test";
import assert from "node:assert/strict";
import { checkShortcuts, normalizeShortcut, parseShortcut } from "../src/lib/shortcuts.ts";

test("shortcut parsing matches the native rules", () => {
  assert.equal(parseShortcut("Shift+S"), "A shortcut must include Ctrl or Alt");
  assert.equal(parseShortcut("Ctrl+Shift"), "A shortcut needs a letter or number");
  assert.equal(parseShortcut("Ctrl+F5"), "Use Ctrl, Shift or Alt plus a letter or number");
  assert.equal(parseShortcut("Ctrl+A+B"), "Use one letter or number in a shortcut");
  assert.equal(normalizeShortcut(" shift + ctrl + s "), "Ctrl+Shift+S");
  assert.equal(normalizeShortcut("alt+ctrl+7"), "Ctrl+Alt+7");
});

test("checks name duplicates and warn about common app shortcuts", () => {
  assert.deepEqual(checkShortcuts([["Screen snip", "Ctrl+Shift+S"], ["History", "shift+ctrl+s"], ["Quick", "Ctrl+V"], ["Other", "Ctrl+Alt+V"]]), [
    {},
    { error: "Screen snip already uses Ctrl+Shift+S." },
    { warning: "Ctrl+V is Paste in most apps. SnipyNest would take it over everywhere." },
    {},
  ]);
});
