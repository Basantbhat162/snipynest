import test from "node:test";
import assert from "node:assert/strict";
import { parseList, skipMessage } from "../src/lib/privacy.ts";

test("lists typed one per line drop blanks, spaces and repeats", () => {
  assert.deepEqual(parseList(" Signal.exe \r\n\n signal.exe\nCode.exe\n"), ["Signal.exe", "Code.exe"]);
  assert.deepEqual(parseList(""), []);
});

test("skip notices never quote the copy and stay quiet for ignored apps", () => {
  assert.match(skipMessage("secret"), /password or key/);
  assert.match(skipMessage("once"), /wasn’t saved/);
  assert.equal(skipMessage("ignored"), null);
});
