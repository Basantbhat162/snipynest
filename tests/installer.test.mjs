import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const nsi = readFileSync(new URL("../src-tauri/installer/installer.nsi", import.meta.url), "utf8");

test("replacing another version runs the old uninstaller as an update, so it never offers to delete data", () => {
  const start = nsi.indexOf("reinst_uninstall:");
  const block = nsi.slice(start, nsi.indexOf("BringToFront", start));
  assert.match(block, /\$\{If\} \$UpdateMode <> 1\s+\$\{AndIf\} \$R0 <> 0\s+StrCpy \$R1 "\$R1 \/UPDATE"/);
});

test("the uninstaller deletes history only when asked and never during an update", () => {
  assert.match(nsi, /\$\{If\} \$DeleteAppDataCheckboxState = 1\s+\$\{AndIf\} \$UpdateMode <> 1/);
});
