import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

// Production SelectionDim, rendered with a minimal JSX runtime.
const source = ts.transpileModule(readFileSync(new URL("../src/components/annotator/SelectionDim.tsx", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
}).outputText;
const Fragment = Symbol("Fragment");
const exports = {};
new Function("require", "exports", source)(name => {
  assert.equal(name, "react/jsx-runtime");
  return { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }), Fragment };
}, exports);
const panels = node => node.type === Fragment ? node.props.children : [node];
const area = panels => panels.reduce((sum, { props: { style } }) => sum + style.width * style.height, 0);

test("without a selection one panel dims the whole image", () => {
  const result = panels(exports.SelectionDim({ crop: null, scale: 1, width: 200, height: 100 }));
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].props.style, { left: 0, top: 0, width: 200, height: 100 });
});

test("four panels cover exactly the area outside the selection at any scale", () => {
  const result = panels(exports.SelectionDim({ crop: { x: 20, y: 10, width: 40, height: 30 }, scale: 2, width: 200, height: 100 }));
  assert.equal(result.length, 4);
  assert.ok(result.every(panel => panel.props["aria-hidden"] === "true"));
  assert.equal(area(result), 200 * 100 - 80 * 60);
});

test("a selection touching the edges leaves no negative panels", () => {
  const result = panels(exports.SelectionDim({ crop: { x: 0, y: 0, width: 200, height: 100 }, scale: 1, width: 200, height: 100 }));
  assert.ok(result.every(panel => panel.props.style.width >= 0 && panel.props.style.height >= 0));
  assert.equal(area(result), 0);
});
