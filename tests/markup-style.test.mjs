import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_MARKUP_STYLE, loadMarkupStyle, saveMarkupStyle } from "../src/annotation/markup-style.ts";

const memory = () => {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) };
};

test("the markup colour and stroke are remembered between edits", () => {
  const storage = memory();
  assert.deepEqual(loadMarkupStyle(storage), DEFAULT_MARKUP_STYLE);
  saveMarkupStyle({ color: "#3B82F6", width: 8 }, storage);
  assert.deepEqual(loadMarkupStyle(storage), { color: "#3b82f6", width: 8 });
});

test("a malformed or unavailable markup style falls back to the default", () => {
  const storage = memory();
  for (const value of ["{", "null", '{"color":"red","width":4}', '{"color":"#123456","width":5}', '{"color":"#12345","width":4}']) {
    storage.setItem("snipynest.markup-style", value);
    assert.deepEqual(loadMarkupStyle(storage), DEFAULT_MARKUP_STYLE, value);
  }
  assert.deepEqual(loadMarkupStyle({ getItem() { throw new Error("blocked"); } }), DEFAULT_MARKUP_STYLE);
  assert.doesNotThrow(() => saveMarkupStyle(DEFAULT_MARKUP_STYLE, { setItem() { throw new Error("full"); } }));
});

test("the editor opens with the last drawing tool, never Crop, Select or Pan", async () => {
  const { DEFAULT_OPENING_TOOL, loadOpeningTool, saveOpeningTool } = await import("../src/annotation/markup-style.ts");
  const storage = memory();
  assert.equal(loadOpeningTool(storage), DEFAULT_OPENING_TOOL);
  assert.equal(DEFAULT_OPENING_TOOL, "rect");
  saveOpeningTool("arrow", storage);
  assert.equal(loadOpeningTool(storage), "arrow");
  for (const tool of ["crop", "select", "pan", "edit", "nonsense"]) saveOpeningTool(tool, storage);
  assert.equal(loadOpeningTool(storage), "arrow");
  storage.setItem("snipynest.markup-tool", "crop");
  assert.equal(loadOpeningTool(storage), DEFAULT_OPENING_TOOL);
  assert.equal(loadOpeningTool({ getItem() { throw new Error("blocked"); } }), DEFAULT_OPENING_TOOL);
});
