import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";

const compiled = ts.transpileModule(readFileSync(new URL("../src/components/annotator/Dialogs.tsx", import.meta.url), "utf8"), {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022}}).outputText;
const jsx = (type, props) => typeof type === "function" ? type(props) : {type, props};
const exports = {};
new Function("require", "exports", compiled)(name => ({"react/jsx-runtime": {jsx, jsxs: jsx, Fragment: "fragment"}})[name] ?? assert.fail(name), exports);

function menu(items, onDismiss = () => {}) {
  const tree = exports.RegionContextMenu({position: {x: 10, y: 20}, items, onDismiss});
  const nodes = []; const walk = n => { if (Array.isArray(n)) return n.forEach(walk); if (n && typeof n === "object") { nodes.push(n); walk(n.props?.children); } }; walk(tree);
  const text = n => { const out = []; const go = c => { if (Array.isArray(c)) c.forEach(go); else if (typeof c === "string") out.push(c); else if (c?.props) go(c.props.children); }; go(n.props.children); return out.join("|"); };
  return {tree, nodes, rows: nodes.filter(n => n.props?.role === "menuitem"), text};
}
const item = (id, extra = {}) => ({id, label: id, icon: "Icon", onSelect() {}, ...extra});

test("the right-click menu shows an icon, a label and the shortcut on every row, with a line before Cancel", () => {
  const picked = [];
  const {tree, nodes, rows, text} = menu([item("Snip this display", {onSelect: () => picked.push("display")}), item("Switch to Record"), item("Cancel capture", {shortcut: "Esc", separatorBefore: true})]);
  assert.equal(tree.props.role, "menu");
  assert.equal(tree.props["aria-label"], "Area capture");
  assert.ok("data-region-context" in tree.props, "Escape in the menu closes only the menu");
  assert.deepEqual(rows.map(text), ["Snip this display|", "Switch to Record|", "Cancel capture|Esc"]);
  assert.ok(rows.every(row => row.props.children[0].type === "Icon"), "an icon column");
  assert.equal(rows[2].props["aria-keyshortcuts"], "Escape");
  assert.equal(nodes.filter(n => n.props?.role === "separator").length, 1);
  assert.deepEqual(rows.map(row => !!row.props.autoFocus), [true, false, false]);
  rows[0].props.onClick();
  assert.deepEqual(picked, ["display"]);
});

test("focus starts on the first row that can be used", () => {
  const {rows} = menu([item("Switch to Record", {disabled: true}), item("Cancel capture")]);
  assert.deepEqual(rows.map(row => [!!row.props.disabled, !!row.props.autoFocus]), [[true, false], [false, true]]);
});

test("arrows move between rows; Escape and Tab close the menu; Enter stays in it", () => {
  let dismissed = 0;
  const {tree} = menu([item("a"), item("b"), item("c")], () => dismissed++);
  const focused = [];
  const rows = ["a", "b", "c"].map(name => ({name, focus: options => focused.push([name, options?.preventScroll])}));
  globalThis.document = {activeElement: rows[2]};
  const press = key => { const event = {key, prevented: false, stopped: false, currentTarget: {querySelectorAll: () => rows}, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }}; tree.props.onKeyDown(event); return event; };
  press("ArrowDown");
  press("ArrowUp");
  press("Home");
  assert.deepEqual(focused, [["a", true], ["b", true], ["a", true]], "wraps around and never scrolls the frozen screen");
  assert.ok(press("Escape").stopped);
  press("Tab");
  assert.equal(dismissed, 2);
  const enter = press("Enter");
  assert.ok(enter.stopped && !enter.prevented, "Enter presses the row without starting a recording");
  delete globalThis.document;
});
