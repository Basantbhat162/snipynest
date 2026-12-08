#!/usr/bin/env node
// Runs the design prototype in a real Chromium browser (Edge, Chrome or Brave) and checks it:
// layout at fixed widths and display scales, keyboard flows, contrast, forced colours,
// and smoothness with the CPU slowed 4x. Screenshots and a JSON report go to --out.
// Usage: node design/prototype/check.mjs --out <folder> [--browser <path to msedge.exe>] [--only group,group]
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, rmSync, readdirSync, statSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => (v.startsWith("--") ? [...a, [v.slice(2), all[i + 1]]] : a), []));
const browser = args.browser || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const out = resolve(args.out || "prototype-check");
mkdirSync(out, { recursive: true });
// With no --only, each group runs in its own fresh browser: one long headless session
// sometimes stops painting after many pages, which makes later steps time out.
const GROUPS = ["layout", "keyboard", "menu", "states", "motion", "perf", "forced", "snip", "r2layout", "libkeys", "libsafety", "edtext", "edperf", "libperf", "ext", "r2special", "r3layout", "r3keys", "r3perf", "r3gest"];
if (!args.only) {
  const { readFileSync, existsSync } = await import("node:fs");
  const merged = { runs: [], failed: [] };
  for (const g of GROUPS) {
    const code = await new Promise((res) => spawn(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2), "--only", g, "--report", `report-${g}.json`], { stdio: "inherit" }).on("exit", res));
    const f = join(out, `report-${g}.json`);
    if (existsSync(f)) { const r = JSON.parse(readFileSync(f, "utf8")); Object.assign(merged, { page: r.page, browser: r.browser }); merged.runs.push(...r.runs); rmSync(f); }
    if (code) merged.failed.push(g);
  }
  writeFileSync(join(out, "report.json"), JSON.stringify(merged, null, 2));
  if (merged.failed.length) { console.error("Failed groups:", merged.failed.join(", ")); process.exitCode = 1; }
  process.exit();
}
const page = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), "index.html")).href;
const port = 9300 + Math.floor(Math.random() * 400);
const profile = join(tmpdir(), "snipynest-proto-" + port);
// Each run makes a throwaway Edge profile (about 200 MB). Remove profiles left by runs that
// crashed. Only profiles untouched for two hours go, so a check running now keeps its own.
for (const name of readdirSync(tmpdir())) {
  if (!name.startsWith("snipynest-proto-") || name === "snipynest-proto-" + port) continue;
  try {
    const dir = join(tmpdir(), name);
    if (Date.now() - statSync(dir).mtimeMs > 2 * 60 * 60 * 1000) rmSync(dir, { recursive: true, force: true });
  } catch {}
}
const proc = spawn(browser, ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "about:blank"], { stdio: "ignore" });
// Close Edge and delete its profile on every way out, including a crash in a timer.
let closed = false;
async function closeBrowser() {
  if (closed) return;
  closed = true;
  try { proc.kill(); } catch {}
  await new Promise((res) => { if (proc.exitCode !== null) res(); else { proc.once("exit", res); setTimeout(res, 3000); } });
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch {}
}
process.on("exit", () => {
  if (closed) return;
  try { proc.kill(); } catch {}
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
});
process.on("uncaughtException", async (e) => { console.error(e); process.exitCode = 1; await closeBrowser(); process.exit(1); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ws, nextId = 1;
const pending = new Map(), waiters = [], pageErrors = [];
async function connect() {
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const target = list.find((t) => t.type === "page");
      if (target) { ws = new WebSocket(target.webSocketDebuggerUrl); break; }
    } catch {}
    await sleep(200);
  }
  if (!ws) throw new Error("Browser did not start");
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { const { res, rej } = pending.get(msg.id); pending.delete(msg.id); msg.error ? rej(new Error(msg.error.message)) : res(msg.result); }
    else if (msg.method === "Runtime.exceptionThrown") pageErrors.push(msg.params.exceptionDetails?.exception?.description?.split("\n")[0] || msg.params.exceptionDetails?.text);
    else if (msg.method) for (const w of [...waiters]) if (w.method === msg.method) { waiters.splice(waiters.indexOf(w), 1); w.res(msg.params); }
  };
}
// Every protocol call fails after 30 s instead of hanging the whole run.
const cdp = (method, params = {}) => new Promise((res, rej) => { const id = nextId++; const timer = setTimeout(() => { if (pending.delete(id)) rej(new Error("Timed out: " + method)); }, 30000); pending.set(id, { res: (v) => { clearTimeout(timer); res(v); }, rej: (e) => { clearTimeout(timer); rej(e); } }); ws.send(JSON.stringify({ id, method, params })); });
const once = (method, ms = 15000) => new Promise((res, rej) => { const w = { method, res }; waiters.push(w); setTimeout(() => { const i = waiters.indexOf(w); if (i >= 0) { waiters.splice(i, 1); rej(new Error("Timed out waiting for " + method)); } }, ms); });
let nav = 0;
async function js(expr) {
  const r = await cdp("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
const VK = { " ": 32, End: 35, Home: 36, Backspace: 8, Enter: 13, Escape: 27, Tab: 9, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Delete: 46, PageDown: 34, k: 75, z: 90, p: 80, c: 67, a: 65, b: 66 };
async function key(k, mods = 0, text) {
  const vk = VK[k] ?? (k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0);
  const base = { key: k, code: k === " " ? "Space" : k.length === 1 ? (/\d/.test(k) ? "Digit" + k : "Key" + k.toUpperCase()) : k, windowsVirtualKeyCode: vk, modifiers: mods };
  await cdp("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...base, ...(text ? { text } : {}) });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  await sleep(30);
}
const CTRL = 2, SHIFT = 8;
async function mouse(type, x, y, buttons = 0) { await cdp("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1 }); }
// Polls a page expression until it is true or the time runs out; the caller records what it finds.
async function until(expr, ms = 3000) { const end = Date.now() + ms; while (Date.now() < end) { if (await js(`!!(${expr})`).catch(() => false)) return true; await sleep(30); } return false; }
async function shot(name) {
  // Headless Edge sometimes stalls one capture; wake the page and try once more before failing.
  let r; try { r = await cdp("Page.captureScreenshot", { format: "png" }); } catch { await cdp("Page.bringToFront").catch(() => {}); await sleep(200); r = await cdp("Page.captureScreenshot", { format: "png" }); }
  const { data } = r; writeFileSync(join(out, name + ".png"), Buffer.from(data, "base64")); return name + ".png"; }
async function setup({ w, h, dpr = 1, scheme = "light", forced = false, motion = "no-preference", cpu = 1 }) {
  await cdp("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: dpr, mobile: false });
  await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "forced-colors", value: forced ? "active" : "none" }, { name: "prefers-reduced-motion", value: motion }] });
  await cdp("Emulation.setCPUThrottlingRate", { rate: cpu });
}
async function open(query, hash) {
  const loaded = once("Page.loadEventFired");
  const q = (query ? query + "&" : "?") + "run=" + ++nav;
  await cdp("Page.navigate", { url: `${page}${q}${hash}` });
  await loaded;
  await sleep(350);
}

// In-page probes ------------------------------------------------------------
const PROBES = String.raw`
window.__probe = {
  overflow() {
    const d = document.documentElement, bad = [];
    for (const sel of [".pop", ".prev", ".menu", ".tb", ".toast", ".loupe", ".hint", ".appwin", ".browser", ".xpop", ".selbar", ".toastmsg", ".lprev", ".pagepick .hint", ".spanel", ".psheet", ".pcopied", ".qwin", ".qpop", ".qbar"]) for (const el of document.querySelectorAll(sel)) {
      if (el.hidden || getComputedStyle(el).display === "none") continue;
      const r = el.getBoundingClientRect();
      if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) bad.push(sel + " " + [r.left, r.top, r.right, r.bottom].map(Math.round).join(","));
    }
    const clipped = [];
    for (const el of document.querySelectorAll(".pop .chip, .pop .search, .foot, .tb button, .prev footer .btn, .appwin .btn, .appwin .navi, .pivot button, .xpop .btn, .xpop .xact, .ctx .segt button, .lhead h1, .edbar .title, .spanel .chip, .ph .search, .pf .lnk, .psel b, .qbar .btn, .psheet .sa .btn")) {
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "auto") clipped.push((el.className || el.tagName) + ":" + (el.textContent || "").trim().slice(0, 24));
    }
    return { pageScroll: d.scrollWidth > innerWidth + 1, offscreen: bad, clipped };
  },
  rgba(s) { const m = s.match(/[\d.]+/g); if (!m) return [0, 0, 0, 0]; return [+m[0], +m[1], +m[2], m[3] === undefined ? 1 : +m[3]]; },
  over(top, bottom) { const a = top[3]; return [top[0] * a + bottom[0] * (1 - a), top[1] * a + bottom[1] * (1 - a), top[2] * a + bottom[2] * (1 - a), 1]; },
  bgOf(el) {
    const chain = []; for (let n = el; n && n.nodeType === 1; n = n.parentElement) chain.push(n);
    let c = [255, 255, 255, 1];
    const root = getComputedStyle(document.body).backgroundColor; c = this.over(this.rgba(root), [255, 255, 255, 1]);
    for (const n of chain.reverse()) { const b = this.rgba(getComputedStyle(n).backgroundColor); if (b[3] > 0) c = this.over(b, c); }
    return c;
  },
  lum([r, g, b]) { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); },
  contrast(scope) {
    const out = [];
    for (const root of document.querySelectorAll(scope)) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let t; (t = walker.nextNode());) {
        const el = t.parentElement; if (!t.textContent.trim() || el.closest(".ic,[aria-hidden=true],.hx,.proto-picker,.bwin,.lead,mark")) continue;
        const cs = getComputedStyle(el); if (cs.visibility === "hidden" || cs.display === "none" || +cs.opacity === 0) continue;
        const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
        const bg = this.bgOf(el), fg = this.over(this.rgba(cs.color), bg);
        const L1 = this.lum(fg), L2 = this.lum(bg), ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
        const size = parseFloat(cs.fontSize), bold = +cs.fontWeight >= 600, large = size >= 24 || (bold && size >= 18.66);
        const need = el.closest(":disabled") ? 0 : large ? 3 : 4.5;
        out.push({ text: t.textContent.trim().slice(0, 30), ratio: Math.round(ratio * 100) / 100, need, size });
      }
    }
    const fails = out.filter((x) => x.ratio < x.need);
    return { checked: out.length, min: out.reduce((m, x) => Math.min(m, x.ratio), 99), fails: fails.slice(0, 8) };
  },
  focusDesc() { const a = document.activeElement; if (!a || a === document.body) return "body"; return (a.id ? "#" + a.id : a.tagName.toLowerCase() + "." + (a.className || "").toString().split(" ")[0]) + (a.getAttribute("aria-label") ? "[" + a.getAttribute("aria-label") + "]" : a.textContent.trim() ? "[" + a.textContent.trim().slice(0, 18) + "]" : ""); },
  perfStart() {
    this.long = []; this.frames = [];
    try { this.po?.disconnect(); this.po = new PerformanceObserver((l) => { for (const e of l.getEntries()) this.long.push(e.duration); }); this.po.observe({ type: "longtask" }); } catch {}
    let last = performance.now(); this.run = true;
    const tick = (t) => { this.frames.push(t - last); last = t; if (this.run) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  },
  perfStop() {
    this.run = false;
    const f = this.frames.slice(1), slow = f.filter((d) => d > 34);
    return { frames: f.length, over34ms: slow.length, worstFrame: Math.round(Math.max(0, ...f)), longTasks: this.long.length, worstLongTask: Math.round(Math.max(0, ...this.long)) };
  },
};`;


// Round 2: Library, Settings, Editor, Extension ------------------------------
const R2 = {
  library: { hash: "#library", scope: ".appwin" },
  settings: { hash: "#library", scope: ".appwin", prep: `__proto.go("library", { settings: "privacy" })` },
  editor: { hash: "#editor", scope: ".edbar, .ctx, .rail" },
  extension: { hash: "#extension", scope: ".xpop" },
};
async function r2Layout(label, cfg, name) {
  const s = R2[name];
  await setup(cfg);
  await open("", s.hash);
  await js(PROBES);
  if (s.prep) await js(s.prep);
  await sleep(250);
  const layout = await js(`__probe.overflow()`);
  const contrast = await js(`__probe.contrast(${JSON.stringify(s.scope)})`);
  const focus = await js(`__probe.focusDesc()`);
  log({ test: "round 2 layout", screen: name, label, focus, layout, contrast, shot: await shot(`r2-${name}-${label}`) });
}
// Round 3: the side panel and Quick edit -------------------------------------
const R3 = {
  panel: { hash: "#panel", scope: ".spanel" },
  "panel-left": { hash: "#panel", scope: ".spanel", prep: `(() => { const s = document.getElementById("panSide"); s.value = "left"; s.dispatchEvent(new Event("change")); })()` },
  "panel-preview": { hash: "#panel", scope: ".spanel", prep: `(() => { const pl = document.getElementById("pl"); pl.focus(); pl.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); })()` },
  quick: { hash: "#panel", scope: ".qwin", prep: `__proto.go("editor", { img: "dash", quick: true, back: "panel" })` },
  "quick-style": { hash: "#panel", scope: ".qwin, .qpop", prep: `(() => { __proto.go("editor", { img: "dash", quick: true, back: "panel" }); document.querySelector("[data-cmd=stylepop]").click(); })()` },
};
async function r3Layout(label, cfg, name) {
  const s = R3[name];
  await setup(cfg);
  await open("", s.hash);
  await js(PROBES);
  if (s.prep) await js(s.prep);
  await sleep(300);
  // Measure the resting layout: a stalled headless frame can leave an entrance animation mid-way.
  await js(`document.getAnimations().forEach((a) => { try { a.finish(); } catch {} })`);
  const layout = await js(`__probe.overflow()`);
  const contrast = await js(`__probe.contrast(${JSON.stringify(s.scope)})`);
  const panel = await js(`(() => { const p = document.querySelector(".spanel"); if (!p || !p.getBoundingClientRect().width) return null; const r = p.getBoundingClientRect(), chips = [...p.querySelectorAll(".chip")], last = chips.at(-1)?.getBoundingClientRect(); return { width: Math.round(r.width), side: p.dataset.side, chipsFit: !last || last.right <= r.right - 4 }; })()`);
  log({ test: "round 3 layout", screen: name, label, panel, layout, contrast, errors: pageErrors.splice(0), shot: await shot(`r3-${name}-${label}`) });
}
async function panelKeyboard(cfg) {
  await setup(cfg);
  await open("", "#panel");
  await js(PROBES);
  await sleep(300);
  const r = {};
  const active = () => js(`document.getElementById("pl")?.getAttribute("aria-activedescendant")`);
  r.startsInSearch = await js(`document.activeElement?.id === "pq"`);
  await key("ArrowDown");
  r.downEntersList = await js(`document.activeElement?.id === "pl"`);
  const a0 = await active(); await key("ArrowDown"); await key("ArrowDown");
  r.arrowsMove = a0 !== (await active());
  await key("Enter");
  r.enterCopies = await until(`document.querySelector(".pcopied")?.textContent.includes("opied")`, 1500);
  await key("ArrowRight");
  r.rightOpensPreview = await until(`document.querySelector(".psheet")`);
  await key("ArrowLeft");
  r.leftClosesPreview = await until(`!document.querySelector(".psheet") && document.activeElement?.id === "pl"`);
  await key(" ");
  r.spaceSelects = await until(`document.querySelectorAll("#pl .pr[aria-checked=true]").length === 1 && document.querySelector(".psel")`);
  await key("Escape");
  r.escapeClearsSelection = await until(`!document.querySelector("#pl .pr[aria-checked=true]") && document.querySelector(".pf")`);
  await key("o", 0, "o");
  r.typingSearches = await until(`document.getElementById("pq")?.value === "o"`, 1500);
  await sleep(250);
  await key("Escape");
  r.escapeClearsSearch = await until(`document.getElementById("pq")?.value === ""`);
  await key("Escape");
  r.escapeCloses = await until(`!document.querySelector(".spanel")`);
  await key("V", CTRL | SHIFT);
  r.shortcutReopens = await until(`document.querySelector(".spanel") && document.activeElement?.id === "pq"`);
  // Panel menu: radios for the side, Escape returns focus.
  await js(`document.querySelector('[data-act="more"]').click()`);
  r.menuOpens = await until(`document.querySelector(".menu [role=menuitemradio]")`);
  await key("ArrowDown");
  r.menuArrows = await js(`document.activeElement?.closest(".menu") && document.activeElement.textContent.includes("left")`);
  await key("Escape");
  r.menuEscapeReturnsFocus = await until(`!document.querySelector(".menu") && document.activeElement?.dataset.act === "more"`);
  await js(`document.querySelector('[data-act="more"]').click()`);
  await js(`[...document.querySelectorAll(".menu button")].find(b => b.textContent.includes("Dock on the left")).click()`);
  r.docksLeft = await until(`document.querySelector(".spanel")?.dataset.side === "left" && document.querySelector(".spanel").getBoundingClientRect().left < 20`);
  // Hides on an outside click unless kept open; "make room" moves the window aside.
  await js(`document.querySelector(".dwin").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))`);
  r.outsideClickHides = await until(`!document.querySelector(".spanel")`);
  await js(`document.getElementById("panelBtn").click()`);
  await until(`document.querySelector(".spanel")`);
  await js(`document.querySelector('[data-act="keep"]').click()`);
  await js(`document.querySelector(".dwin").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))`);
  await sleep(200);
  r.keepOpenStays = await js(`!!document.querySelector(".spanel")`);
  await js(`(() => { const c = document.getElementById("panRoom"); c.checked = true; c.dispatchEvent(new Event("change")); })()`);
  await sleep(400);
  await js(`document.getAnimations().forEach((a) => { try { a.finish(); } catch {} })`);
  r.makeRoom = await js(`(() => { const p = document.querySelector(".spanel").getBoundingClientRect(), w = document.querySelector(".dwin").getBoundingClientRect(); return w.left >= p.right; })()`);
  // Width from the keyboard on the grip.
  const w0 = await js(`document.querySelector(".spanel").getBoundingClientRect().width`);
  await js(`document.querySelector(".spanel .grip").focus()`);
  await key("ArrowRight");
  r.gripResizes = (await js(`document.querySelector(".spanel").getBoundingClientRect().width`)) - w0;
  log({ test: "side panel keyboard and behaviour", label: cfg.label, ...r, errors: pageErrors.splice(0), shot: await shot(`r3-panel-keys-${cfg.label}`) });
}
// Real pointer presses (not element.click()) on the panel, its menus and Quick edit, so the
// press-then-click order Windows produces is what is tested.
async function centre(sel, edge) { return js(`(() => { const el = ${sel}; if (!el) return null; const r = el.getBoundingClientRect(); return r.width ? { x: ${edge ? "r.left + 24" : "r.left + r.width / 2"}, y: r.top + r.height / 2 } : null; })()`); }
// "edge" presses near the left end of a row, clear of a menu that opens under the panel's own buttons.
async function press(sel, button = "left", edge = false) {
  const at = await centre(sel, edge); if (!at) return false;
  await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y, button: "none" });
  await sleep(40);
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button, buttons: button === "left" ? 1 : 2, clickCount: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: at.x, y: at.y, button, buttons: 0, clickCount: 1 });
  await sleep(120);
  return true;
}
async function panelGestures(cfg) {
  await setup(cfg);
  await open("", "#panel");
  await js(PROBES);
  await sleep(300);
  await js(`document.getAnimations().forEach((a) => { try { a.finish(); } catch {} })`);
  const r = {};
  const menus = () => js(`document.querySelectorAll(".menu").length`);
  const more = `document.querySelector('.spanel [data-act="more"]')`;
  await press(more);
  r.moreOpens = (await menus()) === 1 && (await js(`${more}.getAttribute("aria-expanded")`)) === "true";
  await press(more);
  await sleep(250);
  r.moreAgainCloses = (await menus()) === 0 && (await js(`${more}.getAttribute("aria-expanded")`)) === "false";
  await press(more);
  r.moreThirdOpens = (await menus()) === 1;
  // A press on a row behind an open menu only closes the menu.
  await js(`document.querySelector(".pcopied")?.remove()`);
  r.rowClearOfMenu = await js(`(() => { const mm = document.querySelector(".menu"); if (!mm) return "no menu"; const m = mm.getBoundingClientRect(), row = document.querySelectorAll("#pl .pr")[3].getBoundingClientRect(); const x = row.left + 24, y = row.top + row.height / 2; return !(x >= m.left && x <= m.right && y >= m.top && y <= m.bottom); })()`);
  await press(`document.querySelectorAll("#pl .pr")[3]`, "left", true);
  r.rowPressClosesMenuOnly = (await menus()) === 0 && !(await js(`!!document.querySelector(".pcopied")`));
  // Row ⋯: shown on hover, toggles the same way, stays visible while its menu is open.
  const rowMore = `document.querySelectorAll("#pl .pr")[1].querySelector('[data-ra="more"]')`;
  const rowAt = await centre(`document.querySelectorAll("#pl .pr")[1]`);
  if (rowAt) await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: rowAt.x, y: rowAt.y, button: "none" });
  await sleep(60);
  r.actsOnHover = await js(`getComputedStyle(${rowMore}.closest(".acts")).display`);
  r.rowMorePressed = await press(rowMore);
  r.rowMoreOpens = (await menus()) === 1;
  await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5, button: "none" });
  await sleep(60);
  r.rowMoreStaysVisible = await js(`getComputedStyle(${rowMore}.closest(".acts")).display !== "none"`);
  await press(rowMore);
  await sleep(250);
  r.rowMoreAgainCloses = (await menus()) === 0;
  // Right-click opens a row menu; right-click on another row moves it there.
  await press(`document.querySelectorAll("#pl .pr")[2]`, "right", true);
  r.rightClickOpens = (await menus()) === 1;
  await press(`document.querySelectorAll("#pl .pr")[4]`, "right", true);
  r.rightClickElsewhereMoves = (await menus()) === 1 && (await js(`document.querySelectorAll("#pl .pr")[4].classList.contains("mopen")`));
  // Scrolling the list closes a menu.
  const pl = await centre(`document.getElementById("pl")`);
  if (!pl) { log({ test: "side panel and Quick edit pointer gestures", label: cfg.label, ...r, aborted: "panel closed before the wheel step", errors: pageErrors.splice(0) }); return; }
  await cdp("Input.dispatchMouseEvent", { type: "mouseWheel", x: pl.x, y: pl.y, deltaX: 0, deltaY: 120 });
  await sleep(150);
  r.wheelCloses = (await menus()) === 0;
  // Keep open toggles both ways; Close and the taskbar button toggle the panel.
  const keep = `document.querySelector('.spanel [data-act="keep"]')`;
  await press(keep); const k1 = await js(`${keep}.getAttribute("aria-pressed")`);
  await press(keep); const k2 = await js(`${keep}.getAttribute("aria-pressed")`);
  r.keepToggles = k1 === "true" && k2 === "false";
  // An empty part of the taskbar: clear of the panel at every width.
  const bar = await js(`(() => { const b = document.getElementById("panelBtn").getBoundingClientRect(), t = document.querySelector("#panelScene .taskbar").getBoundingClientRect(); return { x: b.right + 24, y: t.top + t.height / 2 }; })()`);
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: bar.x, y: bar.y, button: "left", buttons: 1, clickCount: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: bar.x, y: bar.y, button: "left", buttons: 0, clickCount: 1 });
  r.desktopPressHides = await until(`!document.querySelector(".spanel")`);
  await press(`document.getElementById("panelBtn")`);
  r.taskbarOpens = await until(`document.querySelector(".spanel")`);
  await js(`document.getAnimations().forEach((a) => { try { a.finish(); } catch {} })`);
  await press(`document.getElementById("panelBtn")`);
  r.taskbarAgainCloses = await until(`!document.querySelector(".spanel")`);
  await press(`document.getElementById("panelBtn")`);
  await until(`document.querySelector(".spanel")`);
  await js(`document.getAnimations().forEach((a) => { try { a.finish(); } catch {} })`);
  // Drag a clip into the document: the panel fades, the document takes it.
  r.dragIntoDocument = await js(`(() => { try {
    const rows = [...document.querySelectorAll("#pl .pr")], row = rows.find(x => !x.classList.contains("img")), doc = document.querySelector("#panelScene .doc");
    const before = doc.querySelectorAll(".dropped").length, dt = new DataTransfer();
    row.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
    doc.dispatchEvent(new DragEvent("dragenter", { bubbles: true, dataTransfer: dt }));
    const over = new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }); doc.dispatchEvent(over);
    doc.querySelector("p").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
    row.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: dt }));
    return { accepts: over.defaultPrevented, dropped: doc.querySelectorAll(".dropped").length - before, panelBack: !document.querySelector(".spanel.dragging") };
  } catch (e) { return String(e); } })()`);
  r.dragImage = await js(`(() => { try {
    const row = document.querySelector("#pl .pr.img"), doc = document.querySelector("#panelScene .doc"), dt = new DataTransfer();
    row.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
    doc.querySelector(".ph, p").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
    row.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: dt }));
    return !!doc.querySelector("figure.dropped img");
  } catch (e) { return String(e); } })()`);
  // Quick edit: the colour card and ⋯ toggle; a press on the picture closes the card and still draws.
  await js(`__proto.go("editor", { img: __proto.CLIPS().find(c => c.k === "image").img, quick: true, back: "panel" })`);
  await until(`document.querySelector(".qwin .qcolor")`);
  await sleep(200);
  const qc = `document.querySelector(".qwin .qcolor")`;
  await press(qc); r.styleOpens = await js(`!document.getElementById("qkPop").hidden`);
  await press(qc); r.styleAgainCloses = await js(`document.getElementById("qkPop").hidden`);
  await press(qc);
  const cv = await centre(`document.getElementById("edCv")`);
  const marks = () => js(`__proto.mods.editor?.state?.objs?.length ?? document.querySelectorAll("#edSvg > *").length`);
  const m0 = await marks();
  await drag(cv.x - 40, cv.y - 20, cv.x + 40, cv.y + 20, 6);
  await sleep(150);
  r.pictureClosesCardAndDraws = (await js(`document.getElementById("qkPop").hidden`)) && (await marks()) !== m0;
  const qm = `document.querySelector('.qwin [data-cmd="quickmore"]')`;
  await press(qm); const q1 = await menus();
  await press(qm); await sleep(250); const q2 = await menus();
  r.quickMoreToggles = q1 === 1 && q2 === 0;
  log({ test: "side panel and Quick edit pointer gestures", label: cfg.label, ...r, errors: pageErrors.splice(0) });
}
async function quickFlow(cfg) {
  await setup(cfg);
  await open("", "#panel");
  await js(PROBES);
  await sleep(300);
  const r = {};
  const img = await js(`__proto.mods.panel.state.list.findIndex(c => c.k === "image")`);
  await key("ArrowDown");
  for (let i = 0; i < img; i++) await key("ArrowDown");
  await key("e", CTRL);
  r.ctrlEOpensQuickEdit = await until(`document.querySelector(".qwin") && document.getElementById("edTitle").textContent.startsWith("Quick edit")`);
  r.oneBar = await js(`({ bars: document.querySelectorAll(".qwin .qbar").length, rail: document.querySelectorAll(".qwin .rail").length, ctxVisible: !document.getElementById("edCtx").hidden, tools: document.querySelectorAll(".qbar .tool").length })`);
  r.startsOnPen = await js(`document.querySelector('.qbar [data-tool="pen"]').getAttribute("aria-pressed") === "true"`);
  const [x, y] = await center("#edWrap");
  await drag(x - 120, y - 40, x + 80, y + 30, 20);
  r.penDraws = await js(`__proto.mods.editor.state.objs.length === 1`);
  await key("a", 0, "a");
  r.letterPicksArrow = await js(`document.querySelector('.qbar [data-tool="arrow"]').getAttribute("aria-pressed") === "true"`);
  await js(`document.querySelector("[data-cmd=stylepop]").click()`);
  r.stylePopOpens = await until(`!document.getElementById("qkPop").hidden && document.activeElement?.closest("#qkPop")`);
  await key("Escape");
  r.escapeClosesPop = await until(`document.getElementById("qkPop").hidden && document.activeElement?.classList.contains("qcolor")`);
  await js(`document.getElementById("edCv").focus()`);
  await key("Escape");
  r.firstEscapeWarns = await until(`document.querySelector(".qwin") && document.querySelector(".toastmsg")?.textContent.includes("Esc again")`);
  await key("Escape");
  r.secondEscapeReturnsToPanel = await until(`location.hash === "#panel" && document.querySelector(".spanel")`);
  await key("ArrowDown");
  for (let i = 0; i < img; i++) await key("ArrowDown");
  await key("e", CTRL);
  await until(`document.querySelector(".qwin")`);
  await js(`document.querySelector("[data-cmd=quickmore]").click()`);
  await js(`[...document.querySelectorAll(".menu button")].find(b => b.textContent.includes("full editor")).click()`);
  r.moreOpensFullEditor = await until(`document.querySelector(".appwin .rail") && !document.querySelector(".qwin")`);
  log({ test: "quick edit flow", label: cfg.label, ...r, errors: pageErrors.splice(0), shot: await shot(`r3-quick-${cfg.label}`) });
}
async function panelPerf(cfg) {
  await setup({ ...cfg, cpu: 4 });
  await open("", "#panel");
  await js(PROBES);
  await sleep(300);
  await js(`__probe.perfStart()`);
  await js(`new Promise((res) => { const sc = document.getElementById("pl"); let n = 0; const step = () => { sc.scrollTop += 120; if (++n < 120) requestAnimationFrame(step); else res(); }; requestAnimationFrame(step); setTimeout(() => res("frames stalled"), 20000); })`);
  const scroll = await js(`__probe.perfStop()`);
  await open("", "#panel"); await js(PROBES); await sleep(300);
  await key("ArrowDown");
  await js(`__probe.perfStart()`);
  for (let i = 0; i < 30; i++) await key("ArrowDown");
  const arrows = await js(`__probe.perfStop()`);
  await open("", "#panel"); await js(PROBES); await sleep(300);
  await js(`document.getElementById("pq").focus()`);
  await js(`__probe.perfStart()`);
  for (const ch of "report") { await cdp("Input.insertText", { text: ch }); await sleep(60); }
  await sleep(200);
  const typing = await js(`__probe.perfStop()`);
  await open("", "#panel"); await js(PROBES); await sleep(300);
  await js(`__probe.perfStart()`);
  await js(`(async () => { for (const f of ["image","text","link","pinned","all"]) { document.querySelector('[data-f="' + f + '"]').click(); await new Promise(r => setTimeout(r, 120)); } })()`);
  const filters = await js(`__probe.perfStop()`);
  log({ test: "side panel smoothness, CPU 4x", label: cfg.label, scroll, arrows, typing, filters, errors: pageErrors.splice(0) });
}
async function libKeyboard(cfg) {
  await setup(cfg);
  await open("", "#library");
  await js(PROBES);
  const st = async (name) => ({ name, ...(await js(`({ focus: __probe.focusDesc(), active: __proto.mods.library.state.active, tabStops: document.querySelectorAll("#lbody [data-i][tabindex='0']").length, rows: document.querySelectorAll("#lbody [data-i]").length, count: document.querySelector("#lcount")?.textContent, checked: __proto.mods.library.state.checked.size, toast: document.querySelector(".toastmsg")?.textContent.trim() || null, preview: document.querySelector("#lprev header b")?.textContent || null })`)) });
  const steps = [await st("open")];
  await key("ArrowDown"); await key("ArrowDown"); await key("ArrowDown"); steps.push(await st("down x3"));
  await key(" ", 0, " "); await key("ArrowDown"); await key(" ", 0, " "); steps.push(await st("space-check two"));
  await key("Delete"); await sleep(60); steps.push(await st("delete checked"));
  await key("z", CTRL); await sleep(60); steps.push(await st("undo"));
  await key("End"); steps.push(await st("end"));
  await key("Home"); steps.push(await st("home"));
  const tabs = [];
  await js(`document.querySelector("#lq").focus()`);
  for (let i = 0; i < 5; i++) { await key("Tab"); tabs.push(await js("__probe.focusDesc()")); }
  await js(`__proto.go("library", { settings: "general" })`);
  await sleep(60);
  await key("ArrowRight"); await key("ArrowRight");
  steps.push({ name: "settings tabs ->->", focus: await js("__probe.focusDesc()"), panel: await js(`document.querySelector("#spanel h2")?.textContent`) });
  await key("Escape");
  log({ test: "library keyboard", steps, tabOrder: tabs, errors: pageErrors.splice(0) });
}
async function center(sel) { return js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`); }
async function drag(x0, y0, x1, y1, steps = 12) {
  await mouse("mouseMoved", x0, y0); await mouse("mousePressed", x0, y0, 1);
  for (let i = 1; i <= steps; i++) { await mouse("mouseMoved", x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps, 1); }
  await mouse("mouseReleased", x1, y1);
}
async function editorText(cfg) {
  await setup(cfg);
  await open("", "#editor");
  await js(PROBES);
  await sleep(300);
  const E = `__proto.mods.editor.state`;
  const texts = () => js(`${E}.objs.filter(o => o.t === "text").map(o => ({ id: o.id, x: Math.round(o.x), y: Math.round(o.y), text: o.text, size: Math.round(o.size) }))`);
  const out = { start: await texts() };
  await key("t", 0, "t");
  out.toolAfterT = await js(`${E}.tool`);
  const wr = await js(`(() => { const r = document.querySelector("#edWrap").getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()`);
  const px = wr[0] + wr[2] * 0.3, py = wr[1] + wr[3] * 0.7;
  await mouse("mouseMoved", px, py); await mouse("mousePressed", px, py, 1); await mouse("mouseReleased", px, py);
  await sleep(60);
  out.editingAfterClick = await js(`${E}.editing != null && document.activeElement?.classList.contains("tobj")`);
  await cdp("Input.insertText", { text: "Hello there" });
  await key("Escape"); await sleep(60);
  const made = (await texts()).find((t) => t.text === "Hello there");
  out.typedInPlace = !!made;
  if (!made) { out.texts = await texts(); out.errors = pageErrors.splice(0); log({ test: "editor text and objects", label: cfg.label, ...out }); return; }
  out.toolStillText = await js(`${E}.tool`);
  // Drag the new label while the Text tool is still on.
  const [cx, cy] = await center(`[data-tid="${made?.id}"]`);
  await drag(cx, cy, cx + 120, cy - 60);
  await sleep(60);
  const moved = (await texts()).find((t) => t.id === made?.id);
  out.dragWithTextTool = { from: [made?.x, made?.y], to: [moved?.x, moved?.y], stillEditing: await js(`${E}.editing`) };
  // Double-click to edit again.
  const [dx, dy] = await center(`[data-tid="${made?.id}"]`);
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: dx, y: dy, button: "left", buttons: 1, clickCount: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: dx, y: dy, button: "left", clickCount: 1 });
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: dx, y: dy, button: "left", buttons: 1, clickCount: 2 });
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: dx, y: dy, button: "left", clickCount: 2 });
  await sleep(60);
  out.reEditOnDoubleClick = await js(`${E}.editing === ${made?.id}`);
  await cdp("Input.insertText", { text: "!" });
  await key("Escape"); await sleep(40);
  out.afterReEdit = (await texts()).find((t) => t.id === made?.id)?.text;
  out.shotEditing = await shot(`r2-editor-text-${cfg.label}`);
  // Resize the label with its corner handle (Select tool).
  await key("v", 0, "v");
  const [hx, hy] = await center(`[data-tid="${made?.id}"]`);
  await mouse("mouseMoved", hx, hy); await mouse("mousePressed", hx, hy, 1); await mouse("mouseReleased", hx, hy);
  await sleep(40);
  const se = await center(`.hd[data-h="se"]`);
  await drag(se[0], se[1], se[0] + 80, se[1] + 20);
  out.resizedSize = (await texts()).find((t) => t.id === made?.id)?.size;
  // Undo walks back resize, re-edit, move.
  await js(`document.querySelector("#edCv").focus()`);
  await key("z", CTRL); await key("z", CTRL); await key("z", CTRL);
  out.afterThreeUndos = (await texts()).find((t) => t.id === made?.id);
  // Draw a box and check snapping guides appear while dragging near the centre.
  await key("b", 0, "b");
  await drag(wr[0] + wr[2] * 0.1, wr[1] + wr[3] * 0.1, wr[0] + wr[2] * 0.25, wr[1] + wr[3] * 0.3);
  out.boxCount = await js(`${E}.objs.filter(o => o.t === "box").length`);
  out.errors = pageErrors.splice(0);
  log({ test: "editor text and objects", label: cfg.label, ...out });
}
async function editorPerf(cfg) {
  await setup({ ...cfg, cpu: 4 });
  await open("", "#editor");
  await js(PROBES);
  await sleep(400);
  await key("v", 0, "v");
  const box = await js(`(() => { const o = __proto.mods.editor.state.objs.find(o => o.t === "box"); const r = document.querySelector("#edWrap").getBoundingClientRect(), z = __proto.mods.editor.state.z; return [r.left + (o.x + 2) * z, r.top + (o.y + o.h / 2) * z]; })()`);
  await js(`__probe.perfStart()`);
  await drag(box[0], box[1], box[0] + 260, box[1] + 140, 60);
  const dragBox = await js(`__probe.perfStop()`);
  await key("p", 0, "p");
  await js(`__probe.perfStart()`);
  await drag(box[0] - 100, box[1] + 80, box[0] + 300, box[1] + 160, 80);
  const pen = await js(`__probe.perfStop()`);
  log({ test: "editor smoothness, CPU 4x", label: cfg.label, dragBox, pen, errors: pageErrors.splice(0) });
}
async function libPerf(cfg) {
  await setup({ ...cfg, cpu: 4 });
  await open("", "#library");
  await js(PROBES);
  await js(`__probe.perfStart()`);
  await js(`new Promise((res) => { const sc = document.querySelector("#lscroll"); let n = 0; const step = () => { sc.scrollTop += 160; if (++n < 160) requestAnimationFrame(step); else res(); }; requestAnimationFrame(step); setTimeout(() => res("frames stalled at step " + n), 20000); })`);
  const scroll = await js(`__probe.perfStop()`);
  const rendered = await js(`document.querySelectorAll("#lbody [data-i]").length`);
  await js(`document.querySelector("#lscroll").scrollTop = 0; document.querySelector("#lq").focus()`);
  await js(`__probe.perfStart()`);
  for (const ch of "parcel") { await cdp("Input.insertText", { text: ch }); await sleep(60); }
  const typing = await js(`__probe.perfStop()`);
  // A fresh page for each part: headless Edge at CPU 4x sometimes stops delivering frames late in a long run.
  await open("", "#library"); await js(PROBES);
  await js(`__probe.perfStart()`);
  await js(`(async () => { for (const id of ["image","text","link","pinned","recent"]) { document.querySelector('[data-view="' + id + '"]').click(); await new Promise(r => setTimeout(r, 120)); } })()`);
  const views = await js(`__probe.perfStop()`);
  await open("", "#library"); await js(PROBES);
  await js(`document.querySelector('[data-mode="grid"]').click()`);
  await js(`__probe.perfStart()`);
  await js(`new Promise((res) => { const sc = document.querySelector("#lscroll"); let n = 0; const step = () => { sc.scrollTop += 160; if (++n < 80) requestAnimationFrame(step); else res(); }; requestAnimationFrame(step); setTimeout(() => res("frames stalled at step " + n), 20000); })`);
  const gridScroll = await js(`__probe.perfStop()`);
  log({ test: "library smoothness, CPU 4x", label: cfg.label, scroll, rowsRenderedAfterScroll: rendered, typing, views, gridScroll, errors: pageErrors.splice(0) });
}
async function extFlow(label, cfg) {
  await setup(cfg);
  await open("", "#extension");
  await js(PROBES);
  await sleep(200);
  const shots = [await shot(`r2-ext-ready-${label}`)];
  const stateOf = () => js(`({ state: __proto.mods.extension.state.state, open: !document.querySelector("#xPop").hidden, focus: __probe.focusDesc(), layout: __probe.overflow() })`);
  const steps = [{ name: "ready", ...(await stateOf()) }];
  await js(`(() => { const s = document.querySelector("#extState"); s.value = "first"; s.dispatchEvent(new Event("change")); })()`);
  await js(`document.querySelector('[data-x="full"]').click()`);
  await sleep(60);
  steps.push({ name: "first full page", ...(await stateOf()) }); shots.push(await shot(`r2-ext-first-${label}`));
  await js(`document.querySelector('[data-x="allow"]').click()`);
  await sleep(700);
  steps.push({ name: "capturing", ...(await stateOf()) }); shots.push(await shot(`r2-ext-busy-${label}`));
  await sleep(2000);
  steps.push({ name: "done", ...(await stateOf()) }); shots.push(await shot(`r2-ext-done-${label}`));
  await key("Escape");
  steps.push({ name: "escape", ...(await stateOf()) });
  for (const st of ["offline", "blocked"]) {
    await js(`(() => { const s = document.querySelector("#extState"); s.value = "${st}"; s.dispatchEvent(new Event("change")); })()`);
    await sleep(80);
    steps.push({ name: st, ...(await stateOf()), contrast: await js(`__probe.contrast(".xpop")`) }); shots.push(await shot(`r2-ext-${st}-${label}`));
  }
  // Area on the page.
  await js(`(() => { const s = document.querySelector("#extState"); s.value = "ready"; s.dispatchEvent(new Event("change")); document.querySelector(".xmore").open = true; })()`);
  await js(`document.querySelector('[data-x="area"]').click()`);
  await sleep(60);
  const site = await js(`(() => { const r = document.querySelector("#site").getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()`);
  shots.push(await shot(`r2-ext-area-${label}`));
  await drag(site[0] + site[2] * 0.2, site[1] + site[3] * 0.3, site[0] + site[2] * 0.6, site[1] + site[3] * 0.7);
  await sleep(60);
  steps.push({ name: "area dragged", ...(await stateOf()) });
  log({ test: "extension flow", label, steps, shots, errors: pageErrors.splice(0) });
}
async function r2Special(cfg) {
  const res = [];
  for (const [name, forcedOn, motion] of [["forced", true, "no-preference"], ["motion", false, "reduce"]]) {
    await setup({ ...cfg, forced: forcedOn, motion });
    for (const s of ["library", "editor", "extension"]) {
      await open("", R2[s].hash); await js(PROBES); await sleep(200);
      if (s === "library") await js(`document.querySelectorAll("#lbody [data-i] .cb")[1]?.click()`);
      res.push({ mode: name, screen: s, focus: await js("__probe.focusDesc()"), anims: await js(`document.getAnimations().filter(a => a.playState === "running").map(a => a.animationName || a.transitionProperty || "anim").slice(0, 6)`), shot: await shot(`r2-${name}-${s}`) });
    }
  }
  log({ test: "round 2 forced colours and reduced motion", res, errors: pageErrors.splice(0) });
}


async function libSafety(cfg) {
  await setup(cfg);
  await open("", "#library");
  await js(PROBES);
  const L = `__proto.mods.library.state`;
  const out = {};
  await key("ArrowDown"); await key("Delete"); await sleep(6500);
  out.undoToastAfter6s = await js(`document.querySelector(".toastmsg [data-undo]") ? "still there" : "gone"`);
  await key("ArrowDown"); await key("Delete"); await sleep(60);
  await js(`document.querySelector('[data-view="trash"]').click()`); await sleep(60);
  out.trashCount = await js(`${L}.trash.length`);
  await js(`document.querySelector("[data-emptytrash]").click()`); await until(`!!document.querySelector("dialog.confirm[open]")`);
  out.dialog = await js(`(() => { const d = document.querySelector("dialog.confirm[open]"); return d ? { title: d.querySelector("h2").textContent, focus: __probe.focusDesc() } : null; })()`);
  out.dialogShot = await shot(`r2-confirm-${cfg.label}`);
  await key("Escape"); await until(`!document.querySelector("dialog.confirm")`);
  out.afterEscape = { open: await js(`!!document.querySelector("dialog.confirm[open]")`), trash: await js(`${L}.trash.length`), focus: await js("__probe.focusDesc()") };
  await js(`document.querySelector("[data-emptytrash]").click()`); await until(`!!document.querySelector("dialog.confirm[open]")`);
  await js(`document.querySelector('dialog.confirm[open] [value="ok"]').click()`); await until(`${L}.trash.length === 0`);
  out.afterConfirm = { trash: await js(`${L}.trash.length`), toast: await js(`document.querySelector(".toastmsg")?.textContent.trim()`) };
  await js(`__proto.go("library", { settings: "privacy" })`); await sleep(60);
  await js(`document.querySelector("[data-erase]").focus()`);
  const before = await js(`__proto.CLIPS().length`);
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " });
  await until(`__proto.CLIPS().length === 0`, 4000);
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
  out.holdToEraseByKeyboard = { before, after: await js(`__proto.CLIPS().length`) };
  await open("", "#editor"); await js(PROBES); await sleep(200);
  await js(`document.querySelector("#edCv").focus()`);
  await key("Tab"); await sleep(40);
  out.editorAnnounces = await js(`document.querySelector("#edLive").textContent`);
  log({ test: "library safety and announcements", label: cfg.label, ...out, errors: pageErrors.splice(0) });
}

// Scenarios -----------------------------------------------------------------
const report = { page, browser, runs: [] };
const log = (r) => { report.runs.push(r); console.log(JSON.stringify(r)); };

async function clipLayout(label, cfg, v) {
  await setup(cfg);
  await open(`?v=${v}`, "#clipboard");
  await js(PROBES);
  const state = await js(`({ open: !!document.querySelector(".pop"), focus: __probe.focusDesc(), firstRow: (() => { const r = document.querySelector(".row"); if (!r) return null; const b = r.getBoundingClientRect(); return { top: Math.round(b.top), visible: b.top >= 0 && b.bottom <= innerHeight, selected: r.getAttribute("aria-selected") }; })(), rowsInDom: document.querySelectorAll(".row").length })`);
  const layout = await js(`__probe.overflow()`);
  const contrast = await js(`__probe.contrast(".pop")`);
  log({ test: "clipboard layout", label, v, ...state, layout, contrast, shot: await shot(`clip-${label}-v${v}`) });
}

async function clipKeyboard(cfg) {
  await setup(cfg);
  await open("?v=1", "#clipboard");
  await js(PROBES);
  const steps = [];
  const st = async (name) => steps.push({ name, ...(await js(`({ active: __proto.S.active, q: __proto.S.q, preview: !!document.querySelector(".prev"), menu: !!document.querySelector(".menu"), open: !!document.querySelector(".pop"), focus: __probe.focusDesc(), foot: document.querySelector(".foot")?.textContent.trim().slice(0, 60) })`)) });
  await key("ArrowDown"); await key("ArrowDown"); await key("ArrowDown"); await st("down x3");
  await key("ArrowRight"); await st("preview");
  await key("ArrowLeft"); await st("preview closed");
  await key("Delete"); await st("delete");
  await key("z", CTRL); await st("undo");
  await key("k", CTRL); await st("menu");
  await key("Escape"); await st("menu closed");
  for (const ch of "parcel") await cdp("Input.insertText", { text: ch });
  await sleep(80); await st("typed parcel");
  await key("Escape"); await st("search cleared");
  const tabs = [];
  for (let i = 0; i < 6; i++) { await key("Tab"); tabs.push(await js("__probe.focusDesc()")); }
  await key("Tab", SHIFT); tabs.push("shift+tab -> " + (await js("__probe.focusDesc()")));
  await js(`document.querySelector("#q").focus()`);
  const before = await js(`document.querySelector("#mail").innerText`);
  await key("2", 0, "2"); await sleep(60);
  const after = await js(`document.querySelector("#mail").innerText`);
  await st("pasted row 2");
  log({ test: "clipboard keyboard", steps, tabOrder: tabs, pasteInsertedText: after.length > before.length, popupClosedAfterPaste: !(await js(`!!document.querySelector(".pop")`)) });
}

async function clipPerf(cfg) {
  await setup({ ...cfg, cpu: 4 });
  await open("?v=1", "#clipboard");
  await js(PROBES);
  await js(`__probe.perfStart()`);
  for (const ch of "design") { await cdp("Input.insertText", { text: ch }); await sleep(60); }
  for (let i = 0; i < 6; i++) await key("Backspace");
  const typing = await js(`__probe.perfStop()`);
  await js(`__probe.perfStart()`);
  await js(`(async () => { for (const id of ["text","image","link","file","pinned","all"]) { document.querySelector('.chip[data-f="' + id + '"]').click(); await new Promise(r => setTimeout(r, 120)); } })()`);
  const filters = await js(`__probe.perfStop()`);
  await js(`__probe.perfStart()`);
  await js(`new Promise((res) => { const lb = document.querySelector("#lb"); let n = 0; const step = () => { lb.scrollTop += 140; if (++n < 140) requestAnimationFrame(step); else res(); }; requestAnimationFrame(step); setTimeout(() => res("frames stalled at step " + n), 20000); })`);
  const scroll = await js(`__probe.perfStop()`);
  await js(`document.querySelector("#lb").scrollTop = 0; document.querySelector("#q").focus()`);
  await js(`__probe.perfStart()`);
  for (let i = 0; i < 8; i++) { await key("ArrowRight"); await key("ArrowDown"); }
  const preview = await js(`__probe.perfStop()`);
  log({ test: "clipboard smoothness, CPU 4x", label: cfg.label, typing, filters, scroll, preview });
}

async function snipFlow(label, cfg, perf = false) {
  await setup({ ...cfg, cpu: perf ? 4 : 1 });
  await open("", "#snip");
  await js(PROBES);
  if (perf) await js(`__probe.perfStart()`);
  const W = cfg.w, H = cfg.h, T0 = Date.now(), mark = (m) => args.trace && console.error("snip", label, m, Date.now() - T0, "ms");
  for (let i = 0; i < 40; i++) await mouse("mouseMoved", 60 + i * (W - 120) / 40, 120 + (i % 10) * 20);
  await mouse("mouseMoved", Math.round(W * 0.45), Math.round(H * 0.42));
  await sleep(60); mark("hovered");
  const pickShot = perf ? null : await shot(`snip-${label}-1-hover`);
  const x0 = Math.round(W * 0.3), y0 = Math.round(H * 0.25), x1 = Math.round(W * 0.72), y1 = Math.round(H * 0.62);
  await mouse("mousePressed", x0, y0, 1);
  for (let i = 1; i <= 20; i++) await mouse("mouseMoved", x0 + (x1 - x0) * i / 20, y0 + (y1 - y0) * i / 20, 1);
  await mouse("mouseReleased", x1, y1);
  await sleep(80); mark("selected");
  await key("a");
  const ax = Math.round(W * 0.4), ay = Math.round(H * 0.32);
  await mouse("mousePressed", ax, ay, 1);
  for (let i = 1; i <= 12; i++) await mouse("mouseMoved", ax + i * 9, ay + i * 6, 1);
  await mouse("mouseReleased", ax + 108, ay + 72);
  await key("n");
  await mouse("mousePressed", Math.round(W * 0.6), Math.round(H * 0.5), 1); await mouse("mouseReleased", Math.round(W * 0.6), Math.round(H * 0.5));
  await sleep(80);
  const selState = await js(`({ toolbar: !!document.querySelector(".tb"), marks: __proto.SN.marks.length, layout: __probe.overflow(), contrast: __probe.contrast(".tb") })`);
  const selShot = perf ? null : await shot(`snip-${label}-2-selected`);
  mark("marked"); await key("Enter");
  await sleep(250); mark("entered");
  const toast = await js(`({ toast: !!document.querySelector(".toast"), overlay: !!document.querySelector(".so"), layout: __probe.overflow(), contrast: __probe.contrast(".toast") })`);
  const toastShot = perf ? null : await shot(`snip-${label}-3-toast`);
  const smooth = perf ? await js(`__probe.perfStop()`) : undefined;
  log({ test: perf ? "snip smoothness, CPU 4x" : "snip flow", label, selState, toast, smooth, shots: [pickShot, selShot, toastShot].filter(Boolean) });
}

async function forced(cfg) {
  await setup({ ...cfg, forced: true });
  await open("?v=1", "#clipboard");
  await js(PROBES);
  const sel = await js(`(() => { const r = document.querySelector('.row[aria-selected="true"]'); const c = document.querySelector('.chip[aria-pressed="true"]'); return { rowOutline: r ? getComputedStyle(r).outlineStyle : null, chipOutline: c ? getComputedStyle(c).outlineStyle : null }; })()`);
  log({ test: "forced colours (high contrast)", ...sel, shot: await shot("clip-forced-colors") });
}

// Regression: the row's ⋯ menu must open next to the button, fully on screen (it opened at the top-left).
async function rowMenuPlacement(cfg) {
  await setup(cfg);
  await open("?v=1", "#clipboard");
  await js(PROBES);
  const results = [];
  for (const rowIndex of [0, 4]) {
    const pos = await js(`(() => { const r = document.querySelectorAll(".row")[${rowIndex}].getBoundingClientRect(); return { x: Math.round(r.right - 30), y: Math.round(r.top + r.height / 2) }; })()`);
    await mouse("mouseMoved", pos.x - 60, pos.y);
    await mouse("mouseMoved", pos.x, pos.y);
    await sleep(60);
    const btn = await js(`(() => { const b = [...document.querySelectorAll('.row[aria-selected] .rb[data-act="menu"], .row .rb[data-act="menu"]')].find((n) => getComputedStyle(n).display !== "none"); if (!b) return null; const r = b.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), bottom: Math.round(r.bottom), top: Math.round(r.top) }; })()`);
    if (!btn) { results.push({ rowIndex, error: "menu button not visible on hover" }); continue; }
    await mouse("mousePressed", btn.x, btn.y, 1); await mouse("mouseReleased", btn.x, btn.y);
    await sleep(80);
    const m = await js(`(() => { const m = document.querySelector(".menu"); if (!m) return null; const r = m.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), scrolls: m.scrollHeight > m.clientHeight + 1 }; })()`);
    const near = m && (Math.abs(m.top - (btn.bottom + 4)) <= 2 || Math.abs(m.bottom - (btn.top - 4)) <= 2);
    const inside = m && m.top >= 0 && m.left >= 0 && m.right <= cfg.w && m.bottom <= cfg.h;
    results.push({ rowIndex, button: btn, menu: m, nextToButton: !!near, onScreen: !!inside, pass: !!(near && inside), shot: await shot(`row-menu-${cfg.label}-row${rowIndex + 1}`) });
    await key("Escape");
  }
  log({ test: "row menu placement (regression)", label: cfg.label, results });
}

async function clipStates(cfg) {
  await setup(cfg);
  await open("?v=1", "#clipboard");
  await js(PROBES);
  const shots = [];
  const snap = async (name) => { await sleep(120); const lay = await js(`__probe.overflow()`); const con = await js(`__probe.contrast(".pop,.prev,.menu")`); shots.push({ name, layout: lay, contrast: { min: con.min, fails: con.fails } , shot: await shot(`state-${cfg.label}-${name}`) }); };
  await key("ArrowDown"); await key("ArrowDown"); await key("ArrowRight"); await snap("preview-image");
  await key("ArrowDown"); await snap("preview-table");
  await key("ArrowLeft"); await key("k", CTRL); await snap("actions-menu");
  await key("Escape");
  await js(`document.querySelector("#moreBtn").click()`); await snap("more-menu");
  await key("Escape");
  for (const [q, name] of [["final_final", "long-file-name"], ["שלום", "rtl-emoji"], ["release notes", "long-text"], ["zzzz", "no-results"]]) {
    await js(`(() => { const i = document.querySelector("#q"); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
    await sleep(60);
    if (name !== "no-results") await key("ArrowRight");
    await snap(name);
    await js(`(() => { const P = __proto; if (!document.querySelector(".pop")) P.openPopup(); const i = document.querySelector("#q"); i.value = ""; i.dispatchEvent(new Event("input", { bubbles: true })); document.querySelector('[data-pact="close"]')?.click(); i.focus(); })()`);
    await sleep(60);
  }
  await js(`(() => { const i = document.querySelector("#q"); i.value = "paint"; i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await sleep(60); await snap("thin-image");
  await key("Escape");
  for (const st of ["loading", "empty", "error"]) { await js(`(() => { const s = document.querySelector("#stateSel"); s.value = "${st}"; s.dispatchEvent(new Event("change")); })()`); await snap("state-" + st); }
  await js(`(() => { const s = document.querySelector("#stateSel"); s.value = "working"; s.dispatchEvent(new Event("change")); })()`);
  await js(`document.querySelector("#pauseBtn").click()`); await snap("paused");
  await js(`document.querySelector("#resume").click()`);
  await js(`document.querySelector("#secretBtn").click()`); await snap("secret-skipped");
  await js(`document.querySelector("#blockChk").click(); document.querySelector("#q").focus()`); await key("Enter"); await snap("paste-blocked");
  await js(`document.querySelector('.chip[data-f="pinned"]').click()`); await snap("pinned");
  log({ test: "clipboard states and odd content", label: cfg.label, shots });
}

async function reducedMotion(cfg) {
  await setup({ ...cfg, motion: "reduce" });
  await open("", "#snip");
  await js(PROBES);
  await js(`(() => { const S = __proto.SN; S.sel = { x: 300, y: 200, w: 400, h: 220 }; })()`);
  await js(`document.querySelector(".so") && document.querySelector('[data-tbact="copy"]') ? 0 : 0`);
  await key("Enter");
  await sleep(60);
  const anim = await js(`(() => { const t = document.querySelector(".toast"); return t ? getComputedStyle(t).animationName : null; })()`);
  const picker = await js(`getComputedStyle(document.querySelector(".proto-picker-highlight")).transitionDuration`);
  log({ test: "reduced motion", toastAnimation: anim, pickerTransition: picker });
}

try {
  await connect();
  await cdp("Page.enable"); await cdp("Runtime.enable");
  const sizes = [
    { label: "390", w: 390, h: 844 },
    { label: "1366", w: 1366, h: 768 },
    { label: "1440", w: 1440, h: 900, scheme: "dark" },
    { label: "1920", w: 1920, h: 1080 },
  ];
  // --only layout,keyboard,menu,states,motion,perf,forced,snip,r2layout,libkeys,edtext,r2perf,ext,r2special runs a subset.
  const only = args.only ? new Set(args.only.split(",")) : null;
  const want = (group) => !only || only.has(group);
  if (want("layout")) {
    for (const s of sizes) for (const v of [1, 2, 3]) await clipLayout(s.label + (s.scheme === "dark" ? "-dark" : ""), s, v);
    for (const dpr of [1.25, 1.5, 2]) await clipLayout(`1366-scale${dpr * 100}`, { w: 1366, h: 768, dpr }, 1);
    await clipLayout("320", { w: 320, h: 640 }, 1);
    await clipLayout("zoom200", { w: 683, h: 384, dpr: 2 }, 1);
    await clipLayout("1366-dark", { w: 1366, h: 768, scheme: "dark" }, 1);
  }
  if (want("keyboard")) await clipKeyboard({ w: 1366, h: 768 });
  if (want("menu")) { await rowMenuPlacement({ label: "1366", w: 1366, h: 768 }); await rowMenuPlacement({ label: "390", w: 390, h: 844 }); }
  if (want("states")) { await clipStates({ label: "1366", w: 1366, h: 768 }); await clipStates({ label: "390", w: 390, h: 844 }); }
  if (want("motion")) await reducedMotion({ w: 1366, h: 768 });
  if (want("perf")) await clipPerf({ label: "1366", w: 1366, h: 768 });
  if (want("forced")) await forced({ w: 1366, h: 768 });
  // 320 px is the WCAG reflow width; 683 x 384 at 2x is a 1366 x 768 screen zoomed to 200%.
  const extra = [{ label: "320", w: 320, h: 640 }, { label: "zoom200", w: 683, h: 384, dpr: 2 }];
  const r2sizes = [...sizes, ...extra, { label: "1366-scale150", w: 1366, h: 768, dpr: 1.5 }, { label: "1366-dark", w: 1366, h: 768, scheme: "dark" }];
  if (want("r2layout")) for (const s of r2sizes) for (const name of Object.keys(R2)) await r2Layout(s.label + (s.scheme === "dark" && !s.label.endsWith("dark") ? "-dark" : ""), s, name);
  if (want("libkeys")) await libKeyboard({ w: 1366, h: 768 });
  if (want("libsafety")) await libSafety({ label: "1366", w: 1366, h: 768 });
  if (want("edtext")) { await editorText({ label: "1366", w: 1366, h: 768 }); await editorText({ label: "390", w: 390, h: 844 }); }
  if (want("r2perf") || want("edperf")) await editorPerf({ label: "1366", w: 1366, h: 768 });
  if (want("r2perf") || want("libperf")) await libPerf({ label: "1366", w: 1366, h: 768 });
  if (want("ext")) { await extFlow("1366", { w: 1366, h: 768 }); await extFlow("390", { w: 390, h: 844 }); }
  if (want("r2special")) await r2Special({ w: 1366, h: 768 });
  if (want("r3layout")) {
    const r3sizes = [...sizes, ...extra, { label: "1366-scale125", w: 1366, h: 768, dpr: 1.25 }, { label: "1366-scale150", w: 1366, h: 768, dpr: 1.5 }, { label: "1366-scale200", w: 1366, h: 768, dpr: 2 }, { label: "portrait", w: 1080, h: 1920 }, { label: "1366-dark", w: 1366, h: 768, scheme: "dark" }, { label: "1366-forced", w: 1366, h: 768, forced: true }];
    for (const s of r3sizes) for (const name of Object.keys(R3)) await r3Layout(s.label + (s.scheme === "dark" && !s.label.endsWith("dark") ? "-dark" : ""), s, name);
  }
  if (want("r3gest")) { await panelGestures({ label: "1366", w: 1366, h: 768 }); await panelGestures({ label: "390", w: 390, h: 844 }); }
  if (want("r3keys")) { await panelKeyboard({ label: "1366", w: 1366, h: 768 }); await panelKeyboard({ label: "390", w: 390, h: 844 }); await quickFlow({ label: "1366", w: 1366, h: 768 }); await quickFlow({ label: "1366-motion", w: 1366, h: 768, motion: "reduce" }); }
  if (want("r3perf")) await panelPerf({ label: "1366", w: 1366, h: 768 });
  if (pageErrors.length) log({ test: "page errors", errors: pageErrors.splice(0) });
  if (want("snip")) { for (const s of sizes) await snipFlow(s.label + (s.scheme === "dark" ? "-dark" : ""), s); }
  if (want("snip") || want("snipperf")) await snipFlow("1366-perf", { w: 1366, h: 768 }, true);
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  try { writeFileSync(join(out, args.report || "report.json"), JSON.stringify(report, null, 2)); } catch {}
  try { ws?.close(); } catch {}
  await closeBrowser();
}
