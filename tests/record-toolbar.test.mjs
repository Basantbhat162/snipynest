import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import * as regionLayout from "../src/annotation/region-layout.ts";
import * as recordingArea from "../src/recording/area.ts";

const compiled = ts.transpileModule(readFileSync(new URL("../src/components/RegionToolbar.tsx", import.meta.url), "utf8"), {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022}}).outputText;

function toolbar(props) {
  const hooks = {useState: initial => [initial, () => {}], useRef: initial => ({current: initial}), useEffect() {}, useLayoutEffect() {}};
  // Local components render inline, as React would call them.
  const jsx = (type, props) => typeof type === "function" ? type(props) : {type, props};
  const modules = {react: hooks, "react/jsx-runtime": {jsx, jsxs: jsx, Fragment: "fragment"}, "lucide-react": new Proxy({}, {get: (_target, name) => name}), "../annotation/region-layout": regionLayout, "../recording/area": recordingArea};
  const exports = {};
  new Function("require", "exports", compiled)(name => { assert.ok(name in modules, name); return modules[name]; }, exports);
  const tree = exports.RegionToolbar({viewport: {width: 1920, height: 1080}, tools: [], tool: "crop", onTool() {}, color: "#fff", onColor() {}, width: 4, onWidth() {}, text: "", onText() {}, disabled: false, canUndo: false, canRedo: false, onUndo() {}, onRedo() {}, onZoom() {}, onFit() {}, onExport() {}, onClose() {}, ...props});
  const nodes = []; const walk = n => { if (Array.isArray(n)) return n.forEach(walk); if (n && typeof n === "object") { nodes.push(n); walk(n.props?.children); } }; walk(tree);
  const text = n => [].concat(n.props?.children ?? []).flat(Infinity).filter(c => typeof c === "string").join("");
  const flat = n => [].concat(n.props?.children ?? []).flat(Infinity).filter(c => typeof c === "string").join("");
  return {nodes, buttons: nodes.filter(n => n.type === "button"), text, flat, exports, walk};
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
  // More than one display: each prompt also has Display, a menu button.
  const menus = buttons.filter(b => text(b) === "Display");
  assert.equal(menus.length, 2);
  assert.equal(menus[0].props["aria-haspopup"], "menu");
  assert.equal(menus[0].props["aria-expanded"], false);
  const single = toolbar({selection: null, screens: screens.slice(0, 1), record: record()});
  assert.ok(!single.buttons.some(b => single.text(b) === "Display"), "one display needs no menu");
});

test("the Display menu lists every display, marks this one, and offers All displays only when it can be recorded", () => {
  const displays = [{x: 1080, y: 420, width: 1920, height: 1080}, {x: 0, y: 0, width: 1080, height: 1920}, {x: 3000, y: 420, width: 1366, height: 768}];
  const css = displays.map(each => ({x: each.x / 2, y: each.y / 2, width: each.width / 2, height: each.height / 2}));
  const picked = [], closed = [];
  const menu = props => {
    const {exports} = toolbar({selection: null, screens: css, record: record()});
    const out = []; const walk = n => { if (Array.isArray(n)) return n.forEach(walk); if (n && typeof n === "object") { out.push(n); walk(n.props?.children); } };
    walk(exports.DisplayMenu({screens: css, here: 0, shown: 0, onShow() {}, onClose: refocus => closed.push(refocus), ...props}));
    return out;
  };
  const nodes = menu({record: record({displays, main: {x: 1080, y: 420}, onFullScreen: index => picked.push(index)})});
  const rows = nodes.filter(n => n.props?.role === "menuitem");
  const text = n => { const parts = []; const walk = c => { if (Array.isArray(c)) c.forEach(walk); else if (typeof c === "string" || typeof c === "number") parts.push(String(c)); else if (c?.props) walk(c.props.children); }; walk(n.props.children); return parts.join(""); };
  assert.deepEqual(rows.map(text), ["1Left1080 × 1920", "2Main · this display1920 × 1080", "3Right1366 × 768"], "real sizes, left to right, no All displays without support");
  assert.equal(nodes.find(n => n.props?.role === "menu").props["aria-label"], "Record a display");
  rows[2].props.onClick();
  assert.deepEqual([picked, closed], [[2], [false]], "a row selects its display and closes the menu");
  const all = [];
  const withAll = menu({record: record({displays, main: {x: 1080, y: 420}, onAllDisplays: () => all.push(true)})}).filter(n => n.props?.role === "menuitem");
  assert.equal(text(withAll.at(-1)), "AAll displays4366 × 1920");
  withAll.at(-1).props.onClick();
  assert.deepEqual(all, [true]);
});

test("Snip mode has the same prompt on every display, with the switch to Record", () => {
  const modes = [], chosen = [];
  const {nodes, buttons, text} = toolbar({selection: null, screens, record: record({active: false, onMode: value => modes.push(value), onFullScreen: index => chosen.push(index)})});
  const prompts = nodes.filter(n => n.props?.className === "region-prompt");
  assert.equal(prompts.length, 2, "one prompt per display, as in Record mode");
  assert.deepEqual(prompts.map(p => p.props.style.left), [960, 2560], "centred on its display");
  assert.equal(buttons.filter(b => text(b) === "Full screen").length, 2);
  assert.equal(buttons.filter(b => text(b) === "Display").length, 2);
  assert.equal(buttons.find(b => text(b) === "Full screen").props.title, "Snip this whole display");
  buttons.filter(b => text(b) === "Full screen")[1].props.onClick();
  assert.deepEqual(chosen, [1]);
  assert.equal(nodes.filter(n => n.type === "kbd").length, 0, "no key caps squeezed into the bar");
  const plain = toolbar({selection: null, screens});
  assert.equal(plain.nodes.filter(n => n.props?.className === "region-prompt").length, 2, "without recording too");
  assert.ok(plain.buttons.every(b => b.props["aria-label"] || plain.text(b)));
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
  // Each switch keeps its label and shows its state by icon, fill and aria-pressed.
  const toggles = ready.buttons.filter(b => b.props.className === "region-record-toggle");
  assert.deepEqual(toggles.map(b => ready.text(b)), ["Sound", "Mic", "Clicks"]);
  assert.equal(toggles[0].props["aria-pressed"], false);
  assert.equal(toggles[1].props["aria-pressed"], true);
  assert.equal(ready.text(ready.buttons.find(b => b.props.className === "region-record-start")), "Start", "the label is never cut to a dot");
  const chosen = [];
  const withInput = toolbar({selection, screens, record: record({area: {x: 400, y: 400, width: 1280, height: 720}, onSound: sound => chosen.push(sound)})});
  const clicks = withInput.buttons.find(b => withInput.text(b) === "Clicks");
  assert.equal(clicks.props["aria-pressed"], false, "off unless chosen");
  assert.match(clicks.props.title, /never typed text/);
  clicks.props.onClick();
  assert.deepEqual(chosen, [{systemAudio: false, mic: true, input: true}]);
  const start = ready.buttons.find(b => b.props.className === "region-record-start");
  assert.equal(start.props.disabled, false);
  assert.equal(start.props["aria-keyshortcuts"], "Enter");
  assert.ok(bar.props.style.left >= 8 && bar.props.style.left + ready.exports.RECORD_BAR.width <= 1912, "on the area's display");
  assert.equal(bar.props.style.width, undefined, "as wide as its contents, never a fixed width that cuts labels");
  assert.equal(ready.nodes.some(n => n.props?.className === "region-tool-strip"), false, "no drawing tools in Record mode");
  const small = toolbar({selection, screens, record: record({area: null})});
  assert.equal(small.buttons.find(b => b.props.className === "region-record-start").props.disabled, true);
});

test("the snip screen's frozen picture cannot scroll when a handle at the desktop's edge takes focus", () => {
  // A whole display on the bottom or right edge of the desktop puts crop handles 11 px past the
  // window. With overflow: hidden, Tab to such a handle scrolled the stage and moved the frozen
  // picture off the real screen; overflow: clip makes the stage unscrollable.
  const css = readFileSync(new URL("../src/components/Annotator.css", import.meta.url), "utf8");
  const rule = css.match(/\.is-region \.annotator-stage\.is-fixed\s*\{([^}]*)\}/);
  assert.ok(rule, "the fixed snip stage has its own rule");
  assert.match(rule[1], /overflow:\s*clip/);
  assert.doesNotMatch(rule[1], /overflow:\s*(hidden|auto|scroll)/);
});
