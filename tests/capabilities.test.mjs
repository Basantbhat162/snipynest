// Each window may call only the app commands its own interface uses (ADR 0024). These tests
// follow each window's imports from its root component, collect the commands the code calls,
// and compare them with the window's capability file and the command manifest in build.rs.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");

function reachable(entry) {
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/(?:from\s*|import\s*\(?\s*)["'](\.[^"']+)["']/g)) {
      const base = resolve(dirname(file), match[1]);
      const target = ["", ".ts", ".tsx", ".js"].map((ext) => base + ext).find((path) => existsSync(path) && !path.endsWith("/") && /\.(tsx?|js)$/.test(path));
      if (target) visit(target);
    }
  };
  visit(join(root, entry));
  return seen;
}

function invoked(files) {
  const commands = new Set();
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/invoke(?:<[^()]*>)?\(\s*["'`]([a-z_0-9]+)["'`]/g)) commands.add(match[1]);
    // Commands passed by name, such as mutate("toggle_clip_pin", id).
    for (const match of text.matchAll(/mutate\(\s*["']([a-z_0-9]+)["']/g)) commands.add(match[1]);
  }
  return commands;
}

const registered = (() => {
  const source = read("src-tauri/src/lib.rs");
  const block = source.slice(source.indexOf("generate_handler!["), source.indexOf("])", source.indexOf("generate_handler![")));
  return new Set([...block.matchAll(/[a-z_]+::([a-z_0-9]+)\s*,/g)].map((match) => match[1]));
})();
const manifest = new Set([...read("src-tauri/build.rs").matchAll(/^\s+"([a-z_0-9]+)",$/gm)].map((match) => match[1]));
const capabilities = Object.fromEntries(
  readdirSync(join(root, "src-tauri/capabilities")).filter((name) => name.endsWith(".json")).map((name) => {
    const capability = JSON.parse(read(`src-tauri/capabilities/${name}`));
    return [capability.windows.join(","), capability];
  }),
);
const granted = (window) => new Set(capabilities[window].permissions.filter((p) => p.startsWith("allow-")).map((p) => p.slice(6).replaceAll("-", "_")));

// The shell every window loads: theme, accent and timing marks.
const shell = invoked([join(root, "src/lib/appearance.ts"), join(root, "src/lib/perf.ts")]);
const windows = { main: "src/components/MainWorkspace.tsx", clipboard: "src/clipboard/main.tsx", "capture-pad": "src/components/CaptureToast.tsx", "capture-overlay": "src/components/RegionCapture.tsx", "recording-bar": "src/components/RecordingBar.tsx" };

test("the command manifest lists exactly the registered commands", () => {
  assert.deepEqual([...manifest].sort(), [...registered].sort());
});

test("every window has its own capability and nothing else is covered", () => {
  assert.deepEqual(Object.keys(capabilities).sort(), Object.keys(windows).sort());
});

for (const [window, entry] of Object.entries(windows)) {
  test(`${window} is granted every command its interface calls, and only registered ones`, () => {
    const needed = new Set([...invoked(reachable(entry)), ...shell]);
    const allowed = granted(window);
    for (const command of needed) assert.ok(registered.has(command), `${command} is called but not registered`);
    assert.deepEqual([...needed].filter((command) => !allowed.has(command)), [], `${window} is missing permissions`);
    assert.deepEqual([...allowed].filter((command) => !registered.has(command)), [], `${window} grants unknown commands`);
    assert.deepEqual([...allowed].filter((command) => !needed.has(command)), [], `${window} grants commands it never calls`);
  });
}

test("the toast and the snip overlay cannot delete permanently, erase data or change settings", () => {
  const sensitive = ["erase_all_data", "empty_trash", "delete_clip_permanently", "trash_clip_batch", "update_preferences", "paste_quick_clip"];
  for (const window of ["capture-pad", "capture-overlay"]) {
    assert.deepEqual(sensitive.filter((command) => granted(window).has(command)), [], window);
  }
});

test("the recording bar only controls the recording", () => {
  const sensitive = ["get_clips", "erase_all_data", "empty_trash", "delete_clip_permanently", "update_preferences", "capture_screen", "start_recording", "copy_clip_to_clipboard"];
  assert.deepEqual(sensitive.filter((command) => granted("recording-bar").has(command)), []);
});

test("the clipboard popup cannot delete permanently, erase data, change settings or capture", () => {
  const sensitive = ["erase_all_data", "empty_trash", "delete_clip_permanently", "update_preferences", "capture_screen", "save_annotated_image"];
  assert.deepEqual(sensitive.filter((command) => granted("clipboard").has(command)), []);
});

test("the main window no longer runs the paste session", () => {
  assert.deepEqual(["paste_quick_clip", "get_quick_session", "dismiss_quick_clipboard"].filter((command) => granted("main").has(command)), []);
});

test("the release CSP allows no localhost development server", () => {
  const security = JSON.parse(read("src-tauri/tauri.conf.json")).app.security;
  assert.doesNotMatch(security.csp, /localhost:1420/);
  assert.match(security.devCsp, /localhost:1420/);
});

test("recordings play only from the app's own media route", () => {
  const security = JSON.parse(read("src-tauri/tauri.conf.json")).app.security;
  for (const csp of [security.csp, security.devCsp]) assert.match(csp, /media-src http:\/\/snipy\.localhost;/);
});

test("the browser-key connection is gone from every window", () => {
  for (const window of ["main", "capture-pad", "capture-overlay", "clipboard", "recording-bar"]) {
    assert.deepEqual(["install_browser_control", "browser_control_status"].filter((command) => granted(window).has(command)), [], window);
  }
});
