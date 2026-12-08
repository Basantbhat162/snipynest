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

const hooks = readFileSync(new URL("../src-tauri/installer/hooks.nsh", import.meta.url), "utf8");
test("uninstalling gives Win+V back to Windows only when SnipyNest took it, and never during an update", () => {
  const block = hooks.slice(hooks.indexOf("!macro NSIS_HOOK_POSTUNINSTALL"));
  const guard = block.indexOf("${If} $UpdateMode <> 1");
  const mark = block.indexOf('ReadRegStr $0 HKCU "Software\\SnipyNest" "TurnedOffWindowsWinV"');
  assert.ok(guard >= 0 && mark > guard, "only on a real uninstall");
  assert.ok(block.includes('${IfThen} $4 != "V" ${|} StrCpy $2 "$2$4" ${|}'), "other letters are kept");
  assert.ok(block.includes('DeleteRegValue HKCU "Software\\SnipyNest" "TurnedOffWindowsWinV"'));
});
