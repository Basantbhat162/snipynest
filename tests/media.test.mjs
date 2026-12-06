import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";

const source = ts.transpileModule(readFileSync(new URL("../src/lib/media.ts", import.meta.url), "utf8"), {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}}).outputText;
// Mirrors Tauri's Windows convertFileSrc: the whole path is one escaped segment.
const convertFileSrc = (path, protocol) => `http://${protocol}.localhost/${encodeURIComponent(path)}`;
const media = {};
new Function("require", "exports", source)(name => {
  assert.equal(name, "@tauri-apps/api/core");
  return {convertFileSrc};
}, media);
const clip = {id: "0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0", hash: "ab".repeat(32)};

test("thumbnail and original URLs name the Clip ID and pin the image hash", () => {
  assert.equal(media.clipThumbUrl(clip, "sm"), `http://snipy.localhost/thumb%2F${clip.id}?s=sm&v=${"ab".repeat(8)}`);
  assert.equal(media.clipThumbUrl(clip), `http://snipy.localhost/thumb%2F${clip.id}?s=md&v=${"ab".repeat(8)}`);
  assert.equal(media.clipImageUrl(clip), `http://snipy.localhost/full%2F${clip.id}?v=${"ab".repeat(8)}`);
});

test("a changed image gets a new URL so a cached preview is never reused", () => {
  assert.notEqual(media.clipThumbUrl(clip), media.clipThumbUrl({...clip, hash: "cd".repeat(32)}));
});

