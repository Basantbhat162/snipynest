import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import * as regionLayout from "../src/annotation/region-layout.ts";
import * as recordingArea from "../src/recording/area.ts";

const compiled = ts.transpileModule(readFileSync(new URL("../src/components/RegionToolbar.tsx", import.meta.url), "utf8"), {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022}}).outputText;

function toolbar(props) {
  const hooks = {useState: initial => [initial, () => {}], useRef: initial => ({current: initial}), useEffect() {}};
  // Local components render inline, as React would call them.
  const jsx = (type, props) => typeof type === "function" ? type(props) : {type, props};
  const modules = {react: hooks, "react/jsx-runtime": {jsx, jsxs: jsx, Fragment: "fragment"}, "lucide-react": new Proxy({}, {get: (_target, name) => name}), "../annotation/region-layout": regionLayout, "../recording/area": recordingArea};
  const exports = {};
  new Function("require", "exports", compiled)(name => { assert.ok(name in modules, name); return modules[name]; }, exports);
  const tree = exports.RegionToolbar({viewport: {width: 1920, height: 1080}, tools: [], tool: "crop", onTool() {}, color: "#fff", onColor() {}, width: 4, onWidth() {}, text: "", onText() {}, disabled: false, canUndo: false, canRedo: false, onUndo() {}, onRedo() {}, onZoom() {}, onFit() {}, onExport() {}, onClose() {}, ...props});
  const nodes = []; const walk = n => { if (Array.isArray(n)) return n.forEach(walk); if (n && typeof n === "object") { nodes.push(n); walk(n.props?.children); } }; walk(tree);
  const text = n => [].concat(n.props?.children ?? []).filter(c => typeof c === "string").join("");
  return {nodes, buttons: nodes.filter(n => n.type === "button"), text, exports};
}
const record = (extra = {}) => ({active: true, onMode() {}, recording: false, systemAudio: false, mic: true, input: false, onSound() {}, area: null, starting: false, onStart() {}, onFullScreen() {}, ...extra});
const screens = [{x: 0, y: 0, width: 1920, height: 1080}, {x: 1920, y: 0, width: 1280, height: 1024}];

test("Record mode offers each display whole, and Snip | Record on every prompt", () => {
  const chosen = [];
  const {nodes, buttons, text} = toolbar({selection: null, screens, record: record({onFullScreen: index => chosen.push(index)})});
  const prompts = nodes.filter(n => n.props?.className === "region-prompt");
  assert.equal(prompts.length, 2, "one prompt per display");
  const whole = buttons.filter(b => text(b) === "Full screen");
  assert.equal(whole.length, 2);
  whole[1].props.onClick();
  assert.deepEqual(chosen, [1]);
  const modes = nodes.filter(n => n.props?.role === "group" && n.props["aria-label"] === "Capture mode");
  assert.equal(modes.length, 2);
  assert.ok(buttons.every(b => b.props["aria-label"] || text(b)), "every button has a name");
});

test("Snip mode keeps one prompt, with the switch to Record", () => {
  const modes = [];
  const {nodes, buttons, text} = toolbar({selection: null, screens, record: record({active: false, onMode: value => modes.push(value)})});
  assert.equal(nodes.filter(n => n.props?.className === "region-prompt").length, 1);
  buttons.find(b => text(b) === "Record").props.onClick();
  assert.deepEqual(modes, [true]);
  const recording = toolbar({selection: null, screens, record: record({active: false, recording: true})});
  assert.equal(recording.buttons.find(b => recording.text(b) === "Record").props.disabled, true, "one recording at a time");
});

test("with an area, the Record bar names its size and sound switches and starts only when the area can be recorded", () => {
  const selection = {x: 200, y: 200, width: 640, height: 360};
  const ready = toolbar({selection, screens, record: record({area: {x: 400, y: 400, width: 1280, height: 720}})});
  const bar = ready.nodes.find(n => n.props?.className === "region-record-bar");
  assert.equal(bar.props.role, "group");
  assert.ok(ready.nodes.some(n => n.props?.className === "region-record-size" && ready.text(n) === "1280 × 720"));
  assert.equal(ready.buttons.find(b => b.props["aria-label"] === "System sound").props["aria-pressed"], false);
  assert.equal(ready.buttons.find(b => b.props["aria-label"] === "Microphone").props["aria-pressed"], true);
  const chosen = [];
  const withInput = toolbar({selection, screens, record: record({area: {x: 400, y: 400, width: 1280, height: 720}, onSound: sound => chosen.push(sound)})});
  const clicks = withInput.buttons.find(b => b.props["aria-label"] === "Clicks and keys");
  assert.equal(clicks.props["aria-pressed"], false, "off unless chosen");
  assert.match(clicks.props.title, /never typed text/);
  clicks.props.onClick();
  assert.deepEqual(chosen, [{systemAudio: false, mic: true, input: true}]);
  const start = ready.buttons.find(b => b.props.className === "region-record-start");
  assert.equal(start.props.disabled, false);
  assert.equal(start.props["aria-keyshortcuts"], "Enter");
  assert.ok(bar.props.style.left >= 8 && bar.props.style.left + ready.exports.RECORD_BAR.width <= 1912, "on the area's display");
  assert.equal(ready.nodes.some(n => n.props?.className === "region-tool-strip"), false, "no drawing tools in Record mode");
  const small = toolbar({selection, screens, record: record({area: null})});
  assert.equal(small.buttons.find(b => b.props.className === "region-record-start").props.disabled, true);
});
