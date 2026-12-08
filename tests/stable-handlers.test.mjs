import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

// Production hook with a tiny hook shim that keeps refs and memo values across renders.
const source = ts.transpileModule(readFileSync(new URL("../src/lib/useStableHandlers.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const slots = [];
let cursor = 0;
const react = {
  useRef: value => (slots[cursor] ??= { current: value }, slots[cursor++]),
  useMemo: factory => (slots[cursor] ??= { value: factory() }, slots[cursor++].value),
};
const exports = {};
new Function("require", "exports", source)(name => { assert.equal(name, "react"); return react; }, exports);
const render = handlers => { cursor = 0; return exports.useStableHandlers(handlers); };

test("handlers keep one identity and call the latest implementation", () => {
  const calls = [];
  const first = render({ onCopy: id => calls.push(["first", id]) });
  const second = render({ onCopy: id => calls.push(["second", id]) });
  assert.equal(first, second);
  assert.equal(first.onCopy, second.onCopy);
  first.onCopy("a");
  assert.deepEqual(calls, [["second", "a"]]);
});
