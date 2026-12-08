import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

// Production colour logic; Tauri and the theme store are stubbed.
const source = ts.transpileModule(readFileSync(new URL("../src/lib/appearance.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const exports = {};
new Function("require", "exports", source)(name => ({
  "@tauri-apps/api/core": { invoke: async () => null, isTauri: () => false },
  "../../extension/theme.js": { getTheme: () => "light", subscribeTheme: () => () => {} },
})[name], exports);
const { accentTokens, contrast, BRAND_ACCENT, usableAccent } = exports;

test("any Windows accent becomes readable text on panels in both themes", () => {
  for (const hex of ["#0078d4", "#ffb900", "#e3008c", "#00cc6a", "#ffffff", "#000000", BRAND_ACCENT]) {
    assert.ok(contrast(accentTokens(hex, "light").accent, "#ffffff") >= 4.5, `${hex} light`);
    assert.ok(contrast(accentTokens(hex, "dark").accent, "#2b2b2b") >= 4.5, `${hex} dark`);
  }
});

test("a readable accent is kept as is and its foreground is the more legible one", () => {
  const blue = accentTokens("#0078d4", "light");
  assert.equal(blue.accent, "#0078d4");
  assert.equal(blue.onAccent, "#ffffff");
  const yellow = accentTokens("#ffb900", "dark");
  assert.equal(yellow.onAccent, "#111111");
});

test("invalid input falls back to the brand accent", () => {
  assert.equal(accentTokens("not a colour", "light").accent, accentTokens(BRAND_ACCENT, "light").accent);
});

test("a grey Windows accent falls back to the brand teal so buttons and ticks never look disabled", () => {
  for (const grey of ["#69797e", "#4a5459", "#7a7574", "#515c6b"]) assert.equal(usableAccent(grey), BRAND_ACCENT, grey);
  for (const colour of ["#0078d4", "#e3008c", "#00cc6a"]) assert.equal(usableAccent(colour), colour, colour);
  assert.equal(usableAccent(null), BRAND_ACCENT);
});
