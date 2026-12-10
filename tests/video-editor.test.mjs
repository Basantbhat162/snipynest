import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { posix } from "node:path";
import ts from "typescript";
import * as edits from "../src/recording/edits.ts";
import * as crop from "../src/annotation/crop.ts";

// Runs the production editor and its production child components with a minimal hook
// runtime. The player, the timeline pictures and native commands are adapters.
const transpile = path => ts.transpileModule(readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8"), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022},
}).outputText;
const tick = () => new Promise(resolve => setImmediate(resolve));
const details = {width: 1280, height: 720, fps: 30, durationMs: 10_000, hasAudio: true};

function editor({found = details, exportResult} = {}) {
  const slots = [], effects = [], cleanups = [], calls = [], listeners = new Map();
  let cursor = 0, tree;
  const saved = [], closed = [];
  let pending = null;
  const hooks = {
    useState(initial) { const n = cursor++; if (!(n in slots)) slots[n] = typeof initial === "function" ? initial() : initial; return [slots[n], value => { slots[n] = typeof value === "function" ? value(slots[n]) : value; }]; },
    useRef(initial) { const n = cursor++; return slots[n] ?? (slots[n] = {current: initial}); },
    useEffect(fn, deps) { const n = cursor++; if (!slots[n] || !deps || deps.some((value, i) => value !== slots[n][i])) effects.push(fn); slots[n] = deps ?? []; },
  };
  const jsx = (type, props) => typeof type === "function" ? type(props) : {type, props};
  const stubs = {
    react: hooks,
    "react/jsx-runtime": {jsx, jsxs: jsx, Fragment: "fragment"},
    "@tauri-apps/api/core": {invoke: async (name, args) => {
      calls.push({name, args});
      if (name === "get_video_details") return found;
      if (name === "export_video") return exportResult === "wait" ? new Promise(resolve => { pending = resolve; }) : exportResult ?? {clip: {id: "new"}, notice: null};
      return null;
    }},
    "@tauri-apps/api/event": {listen: async (name, handler) => { listeners.set(name, handler); return () => listeners.delete(name); }},
    "lucide-react": new Proxy({}, {get: (_target, name) => name === "__esModule" ? false : name}),
  };
  const real = {"recording/edits": edits, "annotation/crop": crop, "lib/media": {clipVideoUrl: clip => `video/${clip.id}`}};
  const cache = new Map();
  const load = path => {
    if (cache.has(path)) return cache.get(path);
    const exports = {};
    cache.set(path, exports);
    const require = spec => {
      if (spec in stubs) return stubs[spec];
      if (spec.endsWith(".css")) return {};
      const target = posix.normalize(posix.join(posix.dirname(path), spec));
      if (target in real) return real[target];
      const file = [".tsx", ".ts"].map(ext => target + ext).find(candidate => existsSync(new URL(`../src/${candidate}`, import.meta.url)));
      assert.ok(file, spec);
      return load(file);
    };
    new Function("require", "exports", transpile(path))(require, exports);
    return exports;
  };
  const {VideoEditorModal} = load("components/VideoEditorModal.tsx");
  const props = {clip: {id: "rec", clip_type: "video", hash: "h"}, docked: false, onClose: () => closed.push(true), onSaved: message => saved.push(message)};
  const render = () => { cursor = 0; tree = VideoEditorModal(props); return tree; };
  const run = () => effects.splice(0).forEach(fn => { const cleanup = fn(); if (typeof cleanup === "function") cleanups.push(cleanup); });
  const nodes = () => { const found = []; const walk = n => { if (Array.isArray(n)) return n.forEach(walk); if (n && typeof n === "object" && n.props) { found.push(n); walk(n.props.children); } }; walk(tree); return found; };
  const text = node => { const parts = []; const walk = n => { if (Array.isArray(n)) return n.forEach(walk); if (typeof n === "string" || typeof n === "number") parts.push(String(n)); else if (n && typeof n === "object" && n.props) walk(n.props.children); }; walk(node); return parts.join(""); };
  const button = name => nodes().find(n => n.type === "button" && (n.props["aria-label"] === name || text(n).trim() === name));
  const flush = async () => { for (let i = 0; i < 4; i++) { await tick(); render(); run(); } };
  const target = {tagName: "DIV", dataset: {}, closest: () => null};
  const key = async (key, extra = {}) => { render(); tree.props.onKeyDown({key, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, target, preventDefault() {}, stopPropagation() {}, ...extra}); await flush(); };
  const click = async name => { const found = button(name); assert.ok(found, `button ${name}`); assert.ok(!found.props.disabled, `${name} is enabled`); found.props.onClick(); await flush(); };
  return {calls, listeners, saved, closed, nodes, text, button, key, click, flush, tree: () => tree, finish: value => pending?.(value), async open() { render(); run(); await flush(); return this; }};
}

test("the editor reads the video, then names its size and length", async () => {
  const e = await editor().open();
  assert.deepEqual(e.calls[0], {name: "get_video_details", args: {id: "rec"}});
  assert.equal(e.tree().props.role, "dialog");
  assert.ok(e.text(e.tree()).includes("1,280 × 720 · 0:10.0"));
  // Nothing changed yet: nothing to save.
  assert.equal(e.button("Save as new").props.disabled, true);
  assert.equal(e.button("Replace original").props.disabled, true);
});

test("split at the playhead, delete the part, undo and redo, all from the keyboard", async () => {
  const e = await editor().open();
  await e.key("ArrowRight", {shiftKey: true});
  assert.ok(e.text(e.tree()).includes("0:05.0 / 0:10.0"));
  await e.key("s");
  await e.key("Delete");
  assert.ok(e.text(e.tree()).includes("Result 0:05.0"));
  assert.ok(e.button("Restore this part"), "the deleted part can come back");
  await e.key("z", {ctrlKey: true});
  assert.ok(e.text(e.tree()).includes("Result 0:10.0"));
  await e.key("y", {ctrlKey: true});
  assert.ok(e.text(e.tree()).includes("Result 0:05.0"));
  await e.click("Save as new");
  const exported = e.calls.find(call => call.name === "export_video");
  assert.deepEqual(exported.args, {id: "rec", edit: {keep: [[0, 5_000]], crop: null, mute: false, size: null}, replace: false});
  assert.deepEqual(e.saved, ["Edited video saved to the Library."]);
  assert.ok(e.calls.some(call => call.name === "set_editor_mode" && call.args.mode === "inline"));
  assert.equal(e.closed.length, 1);
});

test("Replace original asks first and then replaces", async () => {
  const e = await editor().open();
  await e.key("m");
  assert.equal(e.button("Remove sound").props["aria-pressed"], true);
  await e.click("Replace original");
  const dialog = e.nodes().find(n => n.props.role === "alertdialog");
  assert.equal(dialog?.props["aria-label"], "Replace the original video?");
  assert.ok(!e.calls.some(call => call.name === "export_video"), "nothing happens before the answer");
  const confirm = e.nodes().filter(n => n.type === "button" && e.text(n) === "Replace original").at(-1);
  confirm.props.onClick();
  await e.flush();
  const exported = e.calls.find(call => call.name === "export_video");
  assert.equal(exported.args.replace, true);
  assert.equal(exported.args.edit.mute, true);
  assert.deepEqual(e.saved, ["Recording replaced. The original is in the Recycle Bin."]);
});

test("an export shows its progress and can be cancelled", async () => {
  const e = await editor({exportResult: "wait"}).open();
  await e.key("m");
  await e.click("Save as new");
  e.listeners.get("video-export-progress")({payload: {id: "rec", fraction: 0.42}});
  e.listeners.get("video-export-progress")({payload: {id: "other", fraction: 0.9}});
  await e.flush();
  assert.ok(e.text(e.tree()).includes("Saving… 42%"));
  assert.equal(e.button("Split at the playhead").props.disabled, true, "editing waits for the export");
  assert.equal(e.button("Close video editor").props.disabled, true);
  await e.key("Escape");
  assert.equal(e.closed.length, 0, "Escape doesn't abandon an export");
  await e.click("Cancel");
  assert.ok(e.calls.some(call => call.name === "cancel_video_export"));
  e.finish(null);
  await e.flush();
  assert.ok(e.text(e.tree()).includes("Export cancelled. Nothing was saved."));
  assert.equal(e.closed.length, 0);
  assert.equal(e.button("Save as new").props.disabled, false);
});

test("closing with edits asks; closing without edits doesn't", async () => {
  const clean = await editor().open();
  await clean.key("Escape");
  assert.equal(clean.closed.length, 1);
  const edited = await editor().open();
  await edited.key("m");
  await edited.key("Escape");
  assert.equal(edited.closed.length, 0);
  assert.equal(edited.nodes().find(n => n.props.role === "alertdialog")?.props["aria-label"], "Discard your edits?");
  await edited.key("Escape");
  assert.ok(!edited.nodes().some(n => n.props.role === "alertdialog"), "Escape keeps editing");
  edited.listeners.get("editor-close-request")();
  await edited.flush();
  await edited.click("Discard and close");
  assert.equal(edited.closed.length, 1);
});

test("crop starts from the whole picture and a shape fits inside it", async () => {
  const e = await editor().open();
  await e.key("c");
  assert.equal(e.button("Crop").props["aria-pressed"], true);
  const group = e.nodes().find(n => n.props.role === "group" && n.props["aria-label"]?.startsWith("Crop selection"));
  assert.ok(group, "the crop frame is on the picture");
  assert.equal(e.nodes().filter(n => n.props["data-edge"]).length, 8);
  await e.click("1:1");
  assert.ok(e.text(e.tree()).includes("720 × 720"));
  await e.key("Enter");
  assert.equal(e.button("Crop").props["aria-pressed"], false);
  await e.click("Save as new");
  const exported = e.calls.find(call => call.name === "export_video");
  assert.deepEqual(exported.args.edit.crop, {x: 280, y: 0, width: 720, height: 720});
});

test("a video without sound can't lose its sound, and frames save at the playhead", async () => {
  const e = await editor({found: {...details, hasAudio: false}}).open();
  assert.equal(e.button("Remove sound").props.disabled, true);
  assert.equal(e.button("Remove sound").props.title, "This video has no sound");
  await e.key("ArrowRight");
  await e.click("Save frame as picture");
  assert.deepEqual(e.calls.find(call => call.name === "save_video_frame").args, {id: "rec", atMs: 34});
  assert.ok(e.text(e.tree()).includes("is in the Library as a picture"));
});

test("every control has a name, and sliders say where they are", async () => {
  const e = await editor().open();
  for (const node of e.nodes().filter(n => n.type === "button" || n.type === "select" || n.props.role === "slider")) {
    const name = node.props["aria-label"] ?? e.text(node).trim();
    assert.ok(name, `unnamed ${node.type}`);
  }
  const sliders = e.nodes().filter(n => n.props.role === "slider");
  assert.deepEqual(sliders.map(n => n.props["aria-label"]), ["Playhead", "Trim start", "Trim end"]);
  assert.equal(sliders[2].props["aria-valuetext"], "0:10.0");
  // 1280 × 720 is already 720p, so there is no smaller size to offer.
  assert.ok(!e.nodes().some(n => n.type === "label" && e.text(n).includes("Result size")));
  const big = await editor({found: {...details, width: 1920, height: 1080}}).open();
  const sizes = big.nodes().find(n => n.type === "select");
  assert.deepEqual([].concat(sizes.props.children).map(option => big.text(option)), ["Original", "720p"]);
  assert.ok(big.nodes().some(n => n.type === "label" && big.text(n).includes("Result size")));
});
