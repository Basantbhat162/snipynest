// Takes the README screenshots from the real UI with synthetic data.
//
//   pnpm dev --port 1420            (in another terminal)
//   node scripts/readme-screenshots.mjs <raw-folder>
//   python scripts/readme-images.py <raw-folder>
//
// Each screen renders in headless Edge from tests/ui-harness.html?demo=1 (tests/showcase-data.ts)
// or extension/popup.html with a stubbed browser API, at 2x, on a transparent background.
import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const out = process.argv[2];
if (!out) throw new Error("Usage: node scripts/readme-screenshots.mjs <raw-folder>");
mkdirSync(out, { recursive: true });
const origin = process.env.SNIPYNEST_DEV_ORIGIN ?? "http://localhost:1420";
const edge = process.env.EDGE_PATH ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const port = 9400 + Math.floor(Math.random() * 400);
const profile = join(tmpdir(), `snipynest-proto-shots-${Date.now()}`);
const browser = spawn(edge, ["--headless=new", "--hide-scrollbars", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--force-color-profile=srgb", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let socket;
for (let i = 0; i < 50 && !socket; i++) {
  try {
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = targets.find((target) => target.type === "page");
    if (page) socket = new WebSocket(page.webSocketDebuggerUrl);
  } catch {}
  await sleep(200);
}
if (socket.readyState !== 1) await new Promise((resolve) => (socket.onopen = resolve));
let nextId = 1;
const pending = new Map();
const errors = [];
socket.onmessage = (message) => {
  const data = JSON.parse(message.data);
  if (data.id && pending.has(data.id)) { pending.get(data.id)(data); pending.delete(data.id); }
  else if (data.method === "Runtime.exceptionThrown") errors.push(data.params.exceptionDetails?.exception?.description?.split("\n")[0]);
};
const cdp = (method, params = {}) => new Promise((resolve, reject) => {
  const id = nextId++;
  const timer = setTimeout(() => { pending.delete(id); reject(new Error(`timeout: ${method}`)); }, 20000);
  pending.set(id, (data) => { clearTimeout(timer); data.error ? reject(new Error(`${method}: ${data.error.message}`)) : resolve(data.result); });
  socket.send(JSON.stringify({ id, method, params }));
});
const js = async (expression) => (await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }))?.result?.value;
const until = async (expression, ms = 10000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await js(`!!(${expression})`)) return; await sleep(100); }
  const text = await js("document.body.innerText.replace(/\\s+/g, ' ').slice(0, 400)");
  throw new Error(`Not ready: ${expression}\nPage: ${text}\nErrors: ${errors.join(" / ")}`);
};
const mouse = (type, x, y) => cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
const drag = async (from, to) => {
  await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: from[0], y: from[1] });
  await mouse("mousePressed", ...from);
  for (let step = 1; step <= 8; step++) await mouse("mouseMoved", from[0] + ((to[0] - from[0]) * step) / 8, from[1] + ((to[1] - from[1]) * step) / 8);
  await mouse("mouseReleased", ...to);
  await sleep(150);
};
const click = async (x, y) => { await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }); await mouse("mousePressed", x, y); await mouse("mouseReleased", x, y); await sleep(150); };
const press = async (key, code, text) => {
  await cdp("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key, code: `Key${key.toUpperCase()}`, windowsVirtualKeyCode: code, text });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key, code: `Key${key.toUpperCase()}`, windowsVirtualKeyCode: code });
  await sleep(120);
};

async function open(url, width, height, scheme, ready) {
  await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }] });
  await cdp("Page.navigate", { url });
  await until(ready);
  await js("document.fonts.ready.then(() => true)");
  await sleep(700);
}
async function shot(name) {
  const result = await cdp("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(out, `${name}.png`), Buffer.from(result.data, "base64"));
  console.log("shot", name);
}
const harness = (query) => `${origin}/tests/ui-harness.html?demo=1${query}`;
const rect = (selector) => js(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return null;const r=e.getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height}})()`);

// A stand-in for the browser extension API, so the Companion popup renders as in a real tab.
const chromeStub = `window.chrome = {
  runtime: { getManifest: () => ({ version: "2.0.0" }), onMessage: { addListener() {} }, openOptionsPage() {},
    sendMessage: async (message) => message.action === "capture-status" ? { phase: "ready", busy: false } : message.action === "capture-settings" ? { slow: false, freeze: true } : null },
  storage: { local: { get: async () => ({ renderExplained: true }), set: async () => {} } },
  permissions: { contains: async () => true, request: async () => true },
  tabs: { query: async () => [{ id: 1, url: "https://example.com/weekly-report", title: "Weekly report" }], create: async () => {} },
  commands: { getAll: async () => [{ name: "capture-full-page", shortcut: "Alt+Shift+V" }, { name: "capture-long-page", shortcut: "Alt+Shift+F" }, { name: "capture-full-page-pdf", shortcut: "Alt+Shift+P" }] },
};`;

try {
  await cdp("Runtime.enable");
  await cdp("Page.enable");
  await cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
  await cdp("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });

  for (const scheme of ["dark", "light"]) {
    await open(harness("&layout=panel"), 380, 860, scheme, "document.body.innerText.includes('design review') && document.querySelector('img')");
    await shot(`panel-${scheme}`);
  }
  await open(harness("&surface=quick"), 360, 460, "dark", "document.querySelectorAll('[role=option]').length > 4");
  await shot("clipboard-dark");
  await open(harness("&surface=quick"), 360, 460, "light", "document.querySelectorAll('[role=option]').length > 4");
  await shot("clipboard-light");
  await open(harness("&surface=pad"), 296, 262, "dark", "document.querySelector('img') && document.querySelector('img').complete");
  await shot("toast-dark");

  await open(harness("&surface=crop&full=1"), 1280, 820, "dark", "document.querySelector('.annotator-bar') && document.querySelector('canvas')");
  const canvas = await rect(".annotator-canvas-container canvas") ?? await rect("canvas");
  const at = (fx, fy) => [canvas.x + canvas.w * fx, canvas.y + canvas.h * fy];
  // Positions are fractions of the synthetic dashboard (tests/showcase-data.ts).
  await press("b", 66); await drag(at(0.645, 0.27), at(0.99, 0.965));
  await press("t", 84); await click(...at(0.075, 0.40));
  for (const ch of "Best week so far") await cdp("Input.insertText", { text: ch });
  await press("Escape", 27);
  await press("a", 65); await drag(at(0.185, 0.40), at(0.565, 0.44));
  await press("n", 78); await click(...at(0.465, 0.135)); await click(...at(0.70, 0.135));
  await press("s", 83);
  await click(...at(0.02, 0.02));
  await sleep(300);
  await shot("editor-dark");

  // Screen recording: Record mode on the snip screen with an area chosen, the recording bar,
  // and the video editor (its video is recorded in the page from a synthetic canvas).
  await open(harness("&surface=record"), 960, 600, "dark", "document.querySelector('.region-prompt') && document.querySelector('canvas')");
  await drag([150, 120], [810, 470]);
  await until("document.querySelector('.region-record-bar')");
  // The magnifier follows the pointer; it isn't part of this picture.
  await js("document.querySelector('.snip-loupe')?.setAttribute('hidden', ''), true");
  await sleep(300);
  await shot("record-dark");
  await open(harness("&surface=bar&phase=recording"), 456, 64, "dark", "document.querySelector('[role=timer], .recording-bar, button')");
  await shot("recording-bar-dark");
  await open(`${origin}/tests/ui-harness.html?surface=video`, 1280, 760, "dark", "document.querySelector('.ve-frame')?.style.visibility === 'visible' && document.querySelector('video')?.readyState >= 2");
  await until("document.querySelectorAll('.ve-thumbs canvas').length", 8000);
  await sleep(2500);
  await shot("video-editor-dark");

  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: chromeStub });
  for (const scheme of ["dark", "light"]) {
    await open(`${origin}/extension/popup.html`, 360, 200, scheme, "document.querySelector('#quickFull') && document.querySelector('#readyView') && !document.querySelector('#readyView').hidden");
    const height = await js("Math.ceil(document.documentElement.scrollHeight)");
    await cdp("Emulation.setDeviceMetricsOverride", { width: 360, height, deviceScaleFactor: 2, mobile: false });
    await sleep(300);
    await shot(`companion-${scheme}`);
  }
  if (errors.length) console.log("page errors:", errors);
} finally {
  browser.kill();
  await sleep(1200);
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
}
