import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as shortcuts from "../src/lib/shortcuts.ts";

const compiled = ts.transpileModule(readFileSync(new URL("../src/components/HousekeepingModal.tsx", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;

function fixture(save) {
  const slots = [], effects = [];
  let cursor = 0, tree;
  const hooks = {
    useRef(initial) { const index=cursor++;if(!(index in slots))slots[index]={current:initial};return slots[index]; },
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], value => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
    },
    useEffect(fn, dependencies) {
      const index = cursor++;
      if (!slots[index] || dependencies.some((value, i) => value !== slots[index][i])) effects.push(fn);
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
    "./Dialog": { Dialog: "dialog" },
    "./ThemeChoice": { ThemeChoice: "theme-choice" },
    "./KeyboardSettings": { KeyboardSettings: "keyboard-settings" },
    "./PrivacySettings": { PrivacySettings: "privacy-settings" },
    "./PasteSettings": { PasteSettings: "paste-settings" },
    "../lib/shortcuts": shortcuts,
  };
  const exports = {};
  new Function("require", "exports", compiled)(name => {
    assert.ok(name in modules, name);
    return modules[name];
  }, exports);
  const preferences = { capturePaused: false, startAtLogin: false, trashRetentionDays: 30, snipShortcut: "Ctrl+Alt+Q", historyShortcut: "Ctrl+Alt+V", quickCaptureShortcut: "Ctrl+Alt+A", quickClipboardShortcut: "Ctrl+Alt+C" };
  const render = () => {
    cursor = 0;
    tree = exports.HousekeepingModal({ preferences, stats: null, onPreferencesChange: save, onClose() {}, onEmptyTrash: async () => {}, onEraseAll: async () => "" });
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
  return { render, nodes, flush, submit() { nodes().find(node => node.type === "form").props.onSubmit({ preventDefault() {} }); } };
}

test("resetting shortcuts after saving clears the saved acknowledgement and persists the defaults on the next save", async () => {
  const saves = [];
  const form = fixture(async value => { saves.push(value); });
  form.submit();
  await form.flush();
  assert.ok(form.nodes().some(node => node.props?.role === "status" && node.props.children === "Settings saved"));
  form.nodes().find(node => node.type === "button" && node.props.children === "Reset shortcuts").props.onClick();
  form.render();
  assert.ok(!form.nodes().some(node => node.props?.role === "status" && node.props.children === "Settings saved"));
  assert.equal(saves.length, 1, "reset edits the draft without prematurely saving");
  form.submit();
  await form.flush();
  assert.equal(saves[1].snipShortcut, "Ctrl+Shift+S");
  assert.equal(saves[1].historyShortcut, "Ctrl+Shift+V");
  assert.equal(saves[1].quickCaptureShortcut, "Ctrl+Alt+S");
});

test("pending settings saves prevent further edits until the saved draft is acknowledged", async () => {
  let finish;
  const form = fixture(() => new Promise(resolve => { finish = resolve; }));
  form.submit();
  form.render();
  const groups = form.nodes().filter(node => node.type === "fieldset");
  assert.ok(groups.length > 0);
  assert.ok(groups.every(group => group.props.disabled === true));
  finish();
  await form.flush();
  assert.ok(form.nodes().filter(node => node.type === "fieldset").every(group => group.props.disabled === false));
});

test("settings pages switch from the selector bar, and an invalid field on a hidden page opens that page", async () => {
  const form = fixture(async () => {});
  const page = () => form.nodes().find(node => node.type === "button" && node.props["aria-current"] === "page");
  const pageOf = name => form.nodes().filter(node => node.props?.["data-page"] === name);
  assert.ok(pageOf("general").every(node => node.props.hidden === false));
  form.nodes().find(node => node.type === "button" && node.props.children?.[1] === "Storage").props.onClick();
  form.render();
  assert.equal(page().props.children[1], "Storage");
  assert.ok(pageOf("general").every(node => node.props.hidden === true));
  assert.equal(form.nodes().find(node => node.props?.className === "preferences-save").props.hidden, true, "Save is hidden on Storage");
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
  assert.equal(page().props.children[1], "General");
  assert.equal(reported.length, 1);
});

test("shortcut problems show while typing and block saving until fixed", async () => {
  const saves = [];
  const form = fixture(async value => { saves.push(value); });
  const input = label => form.nodes().find(node => node.type === "input" && node.props["aria-label"] === label);
  input("History shortcut").props.onChange({ target: { value: "ctrl + alt + q" } });
  form.render();
  assert.equal(input("History shortcut").props["aria-invalid"], true);
  assert.ok(form.nodes().some(node => node.props?.className === "field-error" && node.props.children === "Screen snip already uses Ctrl+Alt+Q."));
  form.submit();
  await form.flush();
  assert.equal(saves.length, 0, "an invalid shortcut is never sent");
  assert.ok(form.nodes().some(node => node.props?.role === "alert" && node.props.children === "Fix the highlighted shortcut before saving."));
  input("History shortcut").props.onChange({ target: { value: "Ctrl+C" } });
  form.render();
  assert.equal(input("History shortcut").props["aria-invalid"], undefined);
  assert.match(form.nodes().find(node => node.props?.className === "field-warning").props.children, /Ctrl\+C is Copy in most apps/);
  form.submit();
  await form.flush();
  assert.equal(saves.length, 1, "a warning does not block saving");
});
