import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as shortcuts from "../src/lib/shortcuts.ts";
const SAVE_DELAY = 400;

const compiled = ts.transpileModule(readFileSync(new URL("../src/library/Settings.tsx", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;

function fixture(save) {
  const slots = [], effects = [];
  let cursor = 0, tree, page = "general";
  const cleanups = [];
  const hooks = {
    useRef(initial) { const index=cursor++;if(!(index in slots))slots[index]={current:initial};return slots[index]; },
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], value => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
    },
    useEffect(fn, dependencies) {
      const index = cursor++;
      if (!slots[index] || dependencies.some((value, i) => value !== slots[index][i])) effects.push(() => { const cleanup = fn(); if (typeof cleanup === "function") cleanups.push(cleanup); });
      slots[index] = dependencies;
    },
  };
  const jsx = (type, props) => ({ type, props });
  const modules = {
    react: hooks,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "@tauri-apps/api/core": { invoke: async () => {} },
    "lucide-react": new Proxy({}, { get: (_, name) => String(name) }),
    "../lib/format": { formatBytes: String },
    "../components/ThemeChoice": { ThemeChoice: "theme-choice" },
    "../components/KeyboardSettings": { KeyboardSettings: "keyboard-settings" },
    "../components/PrivacySettings": { PrivacySettings: "privacy-settings" },
    "../components/PasteSettings": { PasteSettings: "paste-settings" },
    "../lib/shortcuts": shortcuts,
    "../../package.json": { version: "0.0.0-test" },
  };
  const exports = {};
  new Function("require", "exports", compiled)(name => {
    assert.ok(name in modules, name);
    return modules[name];
  }, exports);
  const preferences = { capturePaused: false, startAtLogin: false, trashRetentionDays: 30, snipShortcut: "Ctrl+Alt+Q", historyShortcut: "Ctrl+Alt+V", quickCaptureShortcut: "Ctrl+Alt+A", quickClipboardShortcut: "Ctrl+Alt+C" };
  const render = () => {
    cursor = 0;
    tree = exports.Settings({ page, onPageChange: next => { page = next; }, preferences, stats: null, onPreferencesChange: save, onEmptyTrash: async () => {}, onEraseAll: async () => "" });
    effects.splice(0).forEach(effect => effect());
  };
  const nodes = () => {
    const results = [];
    const walk = node => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (node && typeof node === "object") { results.push(node); walk(node.props?.children); }
    };
    walk(tree);
    return results;
  };
  const flush = async () => { await new Promise(resolve => setImmediate(resolve)); render(); };
  render();
  return {
    render, nodes, flush,
    submit() { nodes().find(node => node.type === "form").props.onSubmit({ preventDefault() {} }); },
    unmount() { cleanups.splice(0).forEach(cleanup => cleanup()); },
    input: label => nodes().find(node => node.type === "input" && node.props["aria-label"] === label),
    status: () => nodes().find(node => node.props?.className === "saved-note")?.props.children,
  };
}

const wait = () => new Promise(resolve => setTimeout(resolve, SAVE_DELAY + 30));

test("each change saves by itself after a short pause, once, and says so", async () => {
  const saves = [];
  const form = fixture(async value => { saves.push(value); });
  const toggle = form.nodes().find(node => node.type === "input" && node.props.role === "switch");
  toggle.props.onChange({ target: { checked: true } }); form.render();
  form.nodes().find(node => node.type === "input" && node.props.role === "switch").props.onChange({ target: { checked: false } }); form.render();
  assert.equal(saves.length, 0, "nothing is sent while changes are still coming");
  await wait(); await form.flush();
  assert.equal(saves.length, 1, "two quick changes save once");
  assert.equal(form.status(), "✓ Saved");
  assert.ok(!form.nodes().some(node => node.type === "button" && /Save settings/.test(String(node.props.children))), "there is no Save button to miss");
});

test("leaving Settings saves a change that is still waiting", async () => {
  const saves = [];
  const form = fixture(async value => { saves.push(value); });
  form.input("Library shortcut").props.onChange({ target: { value: "Home" } }); form.render();
  form.unmount();
  assert.equal(saves.length, 1);
  assert.equal(saves[0].historyShortcut, "Home");
});

test("fields stay editable while a save is on its way", async () => {
  let finish;
  const form = fixture(() => new Promise(resolve => { finish = resolve; }));
  form.submit(); form.render();
  assert.ok(form.nodes().filter(node => node.type === "fieldset").every(group => !group.props.disabled));
  assert.equal(form.status(), "Saving…");
  finish(); await form.flush();
  assert.equal(form.status(), "✓ Saved");
});

test("a save Windows refuses is reported at the top of the page", async () => {
  const form = fixture(async () => { throw new Error("Ctrl+Alt+Q (Screen snip) is already used by another app."); });
  form.submit(); await form.flush();
  const alert = form.nodes().find(node => node.props?.role === "alert");
  assert.equal(alert.props.children, "Not saved: Ctrl+Alt+Q (Screen snip) is already used by another app.");
});

test("resetting shortcuts saves the defaults", async () => {
  const saves = [];
  const form = fixture(async value => { saves.push(value); });
  form.nodes().find(node => node.type === "button" && node.props.children === "Reset shortcuts").props.onClick();
  form.render();
  await wait(); await form.flush();
  assert.equal(saves.length, 1);
  assert.equal(saves[0].snipShortcut, "Ctrl+Shift+S");
  assert.equal(saves[0].historyShortcut, "Ctrl+Shift+V");
  assert.equal(saves[0].quickCaptureShortcut, "Ctrl+Alt+S");
});

test("shortcut problems show while typing and are never saved", async () => {
  const saves = [];
  const form = fixture(async value => { saves.push(value); });
  form.input("Library shortcut").props.onChange({ target: { value: "ctrl + alt + q" } });
  form.render();
  assert.equal(form.input("Library shortcut").props["aria-invalid"], true);
  assert.ok(form.nodes().some(node => node.props?.className === "field-error" && node.props.children === "Screen snip already uses Ctrl+Alt+Q."));
  await wait(); await form.flush();
  assert.equal(saves.length, 0, "an invalid shortcut is never sent");
  form.input("Library shortcut").props.onChange({ target: { value: "Ctrl+C" } });
  form.render();
  assert.equal(form.input("Library shortcut").props["aria-invalid"], undefined);
  assert.match(form.nodes().find(node => node.props?.className === "field-warning").props.children, /Ctrl\+C is Copy in most apps/);
  await wait(); await form.flush();
  assert.equal(saves.length, 1, "a warning does not block saving");
});

test("the Record screen shortcut is optional, checked against the others, and can be cleared", async () => {
  const saves = [];
  const form = fixture(async value => { saves.push(value); });
  assert.equal(form.input("Record screen shortcut").props.value, "", "not set by default");
  assert.equal(form.input("Record screen shortcut").props.placeholder, "Not set");
  form.input("Record screen shortcut").props.onChange({ target: { value: "Ctrl+Alt+A" } });
  form.render();
  assert.equal(form.input("Record screen shortcut").props["aria-invalid"], true);
  assert.ok(form.nodes().some(node => node.props?.className === "field-error" && node.props.children === "Quick monitor capture already uses Ctrl+Alt+A."));
  await wait(); await form.flush();
  assert.equal(saves.length, 0, "a clashing shortcut is never sent");
  form.input("Record screen shortcut").props.onChange({ target: { value: "Ctrl+Alt+R" } });
  form.render();
  await wait(); await form.flush();
  assert.equal(saves.at(-1).recordShortcut, "Ctrl+Alt+R");
  form.nodes().find(node => node.type === "button" && node.props.children === "Clear the Record screen shortcut").props.onClick();
  form.render();
  await wait(); await form.flush();
  assert.equal(saves.at(-1).recordShortcut, "", "cleared, so nothing is registered");
});

test("a paste-keys row waiting for its app name is not saved yet", async () => {
  const saves = [];
  const form = fixture(async value => { saves.push(value); });
  const paste = () => form.nodes().find(node => node.type === "paste-settings");
  paste().props.onChange({ ...paste().props.draft, pasteOverrides: [{ app: "", text: "ctrl-v", image: "ctrl-v" }] });
  form.render(); await wait(); await form.flush();
  assert.equal(saves.length, 0);
  paste().props.onChange({ ...paste().props.draft, pasteOverrides: [{ app: "Code.exe", text: "ctrl-v", image: "ctrl-v" }] });
  form.render(); await wait(); await form.flush();
  assert.equal(saves.length, 1);
});

test("settings pages switch from the tab row, and an invalid field on a hidden page opens that page", async () => {
  const form = fixture(async () => {});
  const page = () => form.nodes().find(node => node.type === "button" && node.props.role === "tab" && node.props["aria-selected"] === true);
  const pageOf = name => form.nodes().filter(node => node.props?.["data-page"] === name);
  assert.ok(pageOf("general").every(node => node.props.hidden === false));
  form.nodes().find(node => node.type === "button" && node.props.role === "tab" && node.props.children === "Storage").props.onClick();
  form.render();
  assert.equal(page().props.children, "Storage");
  assert.ok(pageOf("general").every(node => node.props.hidden === true));
  const reported = [];
  const original = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = callback => callback();
  try {
    form.nodes().find(node => node.type === "form").props.onInvalidCapture({
      target: { closest: () => ({ dataset: { page: "general" } }) },
      currentTarget: { reportValidity: () => reported.push(true) },
    });
  } finally { globalThis.requestAnimationFrame = original; }
  form.render();
  assert.equal(page().props.children, "General");
  assert.equal(reported.length, 1);
});

test("settings tabs move with the arrow keys, Home and End, and wrap around", () => {
  const form = fixture(async () => {});
  const tab = label => form.nodes().find(node => node.props?.role === "tab" && node.props.children === label);
  const press = (label, key) => tab(label).props.onKeyDown({ key, preventDefault() {} });
  press("General", "ArrowLeft"); form.render();
  assert.equal(tab("About").props["aria-selected"], true);
  assert.equal(tab("About").props.tabIndex, 0);
  assert.equal(tab("General").props.tabIndex, -1);
  press("About", "ArrowRight"); form.render();
  assert.equal(tab("General").props["aria-selected"], true);
  press("General", "End"); form.render();
  assert.equal(tab("About").props["aria-selected"], true);
  press("About", "Home"); form.render();
  assert.equal(tab("General").props["aria-selected"], true);
});

