import test from "node:test";
import assert from "node:assert/strict";
import { checkShortcuts, normalizeShortcut, parseShortcut, shortcutFromKey } from "../src/lib/shortcuts.ts";

test("shortcut parsing matches the native rules", () => {
  assert.equal(parseShortcut("Shift+S"), "A letter or number needs Ctrl or Alt");
  assert.equal(parseShortcut("S"), "A letter or number needs Ctrl or Alt");
  assert.equal(parseShortcut("Ctrl+Shift"), "A shortcut needs a key, not only Ctrl, Shift or Alt");
  assert.equal(parseShortcut("Ctrl+Space"), "Use a letter or number with Ctrl or Alt, or a key such as Home, Page Up, F8 or Print Screen");
  assert.equal(parseShortcut("Ctrl+A+B"), "Use one key in a shortcut, plus Ctrl, Shift or Alt");
  assert.equal(parseShortcut("F25"), "Use a letter or number with Ctrl or Alt, or a key such as Home, Page Up, F8 or Print Screen");
  // Keys that don't type may stand alone, as in parse_shortcut.
  assert.equal(normalizeShortcut("home"), "Home");
  assert.equal(normalizeShortcut("pageup"), "Page Up");
  assert.equal(normalizeShortcut("PgUp"), "Page Up");
  assert.equal(normalizeShortcut("ctrl+f5"), "Ctrl+F5");
  assert.equal(normalizeShortcut("prtsc"), "Print Screen");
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

test("a shortcut field records the keys pressed", () => {
  const press = (key, more = {}) => shortcutFromKey({ key, ctrlKey: false, shiftKey: false, altKey: false, ...more });
  assert.equal(press("Home"), "Home");
  assert.equal(press("PageUp"), "Page Up");
  assert.equal(press("F8"), "F8");
  assert.equal(press("PrintScreen"), "Print Screen");
  assert.equal(press("S", { code: "KeyS", ctrlKey: true, shiftKey: true }), "Ctrl+Shift+S");
  // The physical key counts, so Ctrl+Alt on a layout that changes the character still records.
  assert.equal(press("ß", { code: "KeyS", ctrlKey: true, altKey: true }), "Ctrl+Alt+S");
  assert.equal(press("Control", { ctrlKey: true }), null, "a modifier alone waits for the key");
  assert.equal(press("a"), null, "plain typing is left alone");
  assert.equal(press("A", { shiftKey: true, code: "KeyA" }), null);
  assert.equal(press(" ", { ctrlKey: true, code: "Space" }), null);
});

test("keys pressed alone warn about what they do in other apps", () => {
  const [home, pageUp, print, f8] = checkShortcuts([["Library", "Home"], ["Screen snip", "Page Up"], ["Quick", "Print Screen"], ["Clipboard", "F8"]]);
  assert.match(home.warning, /Home moves to the start of a line/);
  assert.match(pageUp.warning, /Page Up scrolls up a page/);
  assert.match(print.warning, /Snipping Tool/);
  assert.deepEqual(f8, {});
});
