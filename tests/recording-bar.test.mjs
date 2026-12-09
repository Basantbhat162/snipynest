import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import * as clipText from "../src/lib/clipText.ts";

const compiled = ts.transpileModule(readFileSync(new URL("../src/components/RecordingBar.tsx", import.meta.url), "utf8"), {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022}}).outputText;
const tick = () => new Promise(resolve => setImmediate(resolve));

function harness(status) {
  const slots = [], effects = [], calls = [], listeners = new Map();
  let cursor = 0, tree;
  const hooks = {
    useState(initial) { const n = cursor++; if (!(n in slots)) slots[n] = typeof initial === "function" ? initial() : initial; return [slots[n], v => { slots[n] = typeof v === "function" ? v(slots[n]) : v; }]; },
    useRef(initial) { const n = cursor++; return slots[n] ?? (slots[n] = {current: initial}); },
    useEffect(fn, deps) { const n = cursor++; if (!slots[n] || deps.some((v, i) => v !== slots[n][i])) effects.push(fn); slots[n] = deps; },
  };
  const jsx = (type, props) => ({type, props});
  const modules = {
    react: hooks, "react/jsx-runtime": {jsx, jsxs: jsx, Fragment: "fragment"},
    "@tauri-apps/api/core": {invoke: async (name, args) => { calls.push({name, args}); return name === "get_recording_status" ? status : null; }},
    "@tauri-apps/api/event": {listen: async (name, handler) => { listeners.set(name, handler); return () => listeners.delete(name); }},
    "lucide-react": new Proxy({}, {get: (_target, name) => name}),
    "../lib/clipText": clipText,
    "./RecordingBar.css": {},
  };
  const exports = {};
  new Function("require", "exports", compiled)(name => { assert.ok(name in modules, name); return modules[name]; }, exports);
  const render = () => { cursor = 0; tree = exports.RecordingBar(); return tree; };
  const nodes = () => { const found = []; const walk = n => { if (Array.isArray(n)) return n.forEach(walk); if (n && typeof n === "object") { found.push(n); walk(n.props?.children); } }; walk(tree); return found; };
  const button = label => nodes().find(n => n.type === "button" && (n.props["aria-label"] === label || [].concat(n.props.children).includes(label)));
  // Every effect's cleanup is kept, so its timers stop when the test ends.
  const cleanups = [];
  const run = () => effects.splice(0).forEach(fn => cleanups.push(fn()));
  return {exports, calls, listeners, render, nodes, button, start() { render(); run(); return cleanups; }, async flush() { await tick(); render(); run(); }};
}

test("the bar's words follow the recording", async () => {
  const {exports} = harness();
  assert.deepEqual(exports.barText({phase: "countdown", countdown: 2}, 0), {label: "Recording in 2", time: "2", live: false});
  assert.deepEqual(exports.barText({phase: "recording", countdown: 0, paused: false}, 65_000), {label: "Recording", time: "1:05", live: true});
  assert.equal(exports.barText({phase: "recording", countdown: 0, paused: true}, 0).label, "Paused");
  assert.equal(exports.barText({phase: "stopping", countdown: 0}, 0).label, "Saving");
});

test("every control has a name and drives its own command; Discard asks first", async () => {
  const bar = harness({phase: "recording", countdown: 0, elapsedMs: 3000, paused: false, systemAudio: true, mic: false});
  const cleanups = bar.start();
  try {
    await bar.flush();
    for (const label of ["Pause recording", "Stop and save recording", "System sound", "Microphone", "Clicks and keys", "Discard recording"]) assert.ok(bar.button(label), label);
    assert.equal(bar.button("System sound").props["aria-pressed"], true);
    assert.equal(bar.button("Microphone").props["aria-pressed"], false);
    bar.button("Microphone").props.onClick(); await bar.flush();
    assert.deepEqual(bar.calls.find(call => call.name === "set_recording_sources").args, {systemAudio: true, mic: true, input: false});
    assert.equal(bar.button("Clicks and keys").props["aria-pressed"], false);
    bar.button("Clicks and keys").props.onClick(); await bar.flush();
    assert.deepEqual(bar.calls.filter(call => call.name === "set_recording_sources").at(-1).args, {systemAudio: true, mic: true, input: true}, "clicks and keys can be turned on while recording");
    bar.button("Pause recording").props.onClick(); await bar.flush();
    assert.deepEqual(bar.calls.find(call => call.name === "pause_recording").args, {paused: true});
    bar.button("Discard recording").props.onClick(); bar.render();
    assert.equal(bar.calls.some(call => call.name === "discard_recording"), false, "nothing is deleted without asking");
    assert.ok(bar.nodes().find(n => n.props?.role === "alertdialog"));
    bar.button("Keep").props.onClick(); bar.render();
    assert.ok(bar.button("Stop and save recording"));
    bar.button("Stop and save recording").props.onClick(); await bar.flush();
    assert.ok(bar.calls.some(call => call.name === "stop_recording"));
  } finally { cleanups.forEach(fn => fn?.()); }
});

test("during the countdown only Cancel is offered", async () => {
  const bar = harness({phase: "countdown", countdown: 3});
  const cleanups = bar.start();
  try {
    await bar.flush();
    assert.equal(bar.button("Stop and save recording"), undefined);
    assert.ok(bar.button("Cancel"));
    bar.listeners.get("recording-changed")({payload: {phase: "recording", countdown: 0, elapsedMs: 0, paused: false}}); bar.render();
    assert.ok(bar.button("Stop and save recording"), "the bar follows the change event");
  } finally { cleanups.forEach(fn => fn?.()); }
});
