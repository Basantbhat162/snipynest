#!/usr/bin/env node
// Runs the design prototype in a real Chromium browser (Edge, Chrome or Brave) and checks it:
// layout at fixed widths and display scales, keyboard flows, contrast, forced colours,
// and smoothness with the CPU slowed 4x. Screenshots and a JSON report go to --out.
// Usage: node design/prototype/check.mjs --out <folder> [--browser <path to msedge.exe>]
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => (v.startsWith("--") ? [...a, [v.slice(2), all[i + 1]]] : a), []));
const browser = args.browser || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const out = resolve(args.out || "prototype-check");
mkdirSync(out, { recursive: true });
const page = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), "index.html")).href;
const port = 9300 + Math.floor(Math.random() * 400);
const profile = join(tmpdir(), "snipynest-proto-" + port);
const proc = spawn(browser, ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ws, nextId = 1;
const pending = new Map(), waiters = [];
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
const VK = { Backspace: 8, Enter: 13, Escape: 27, Tab: 9, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Delete: 46, PageDown: 34, k: 75, z: 90, p: 80, c: 67, a: 65, b: 66 };
async function key(k, mods = 0, text) {
  const vk = VK[k] ?? (k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0);
  const base = { key: k, code: k.length === 1 ? (/\d/.test(k) ? "Digit" + k : "Key" + k.toUpperCase()) : k, windowsVirtualKeyCode: vk, modifiers: mods };
  await cdp("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...base, ...(text ? { text } : {}) });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  await sleep(30);
}
const CTRL = 2, SHIFT = 8;
async function mouse(type, x, y, buttons = 0) { await cdp("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1 }); }
async function shot(name) { const { data } = await cdp("Page.captureScreenshot", { format: "png" }); writeFileSync(join(out, name + ".png"), Buffer.from(data, "base64")); return name + ".png"; }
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
    for (const sel of [".pop", ".prev", ".menu", ".tb", ".toast", ".loupe", ".hint"]) for (const el of document.querySelectorAll(sel)) {
      if (el.hidden || getComputedStyle(el).display === "none") continue;
      const r = el.getBoundingClientRect();
      if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) bad.push(sel + " " + [r.left, r.top, r.right, r.bottom].map(Math.round).join(","));
    }
    const clipped = [];
    for (const el of document.querySelectorAll(".pop .chip, .pop .search, .foot, .tb button, .prev footer .btn")) {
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
  await js(`new Promise((res) => { const lb = document.querySelector("#lb"); let n = 0; const step = () => { lb.scrollTop += 140; if (++n < 140) requestAnimationFrame(step); else res(); }; requestAnimationFrame(step); })`);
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
  const W = cfg.w, H = cfg.h;
  for (let i = 0; i < 40; i++) await mouse("mouseMoved", 60 + i * (W - 120) / 40, 120 + (i % 10) * 20);
  await mouse("mouseMoved", Math.round(W * 0.45), Math.round(H * 0.42));
  await sleep(60);
  const pickShot = perf ? null : await shot(`snip-${label}-1-hover`);
  const x0 = Math.round(W * 0.3), y0 = Math.round(H * 0.25), x1 = Math.round(W * 0.72), y1 = Math.round(H * 0.62);
  await mouse("mousePressed", x0, y0, 1);
  for (let i = 1; i <= 20; i++) await mouse("mouseMoved", x0 + (x1 - x0) * i / 20, y0 + (y1 - y0) * i / 20, 1);
  await mouse("mouseReleased", x1, y1);
  await sleep(80);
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
  await key("Enter");
  await sleep(250);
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
  // --only layout,keyboard,menu,states,motion,perf,forced,snip runs a subset.
  const only = args.only ? new Set(args.only.split(",")) : null;
  const want = (group) => !only || only.has(group);
  if (want("layout")) {
    for (const s of sizes) for (const v of [1, 2, 3]) await clipLayout(s.label + (s.scheme === "dark" ? "-dark" : ""), s, v);
    for (const dpr of [1.25, 1.5, 2]) await clipLayout(`1366-scale${dpr * 100}`, { w: 1366, h: 768, dpr }, 1);
    await clipLayout("1366-dark", { w: 1366, h: 768, scheme: "dark" }, 1);
  }
  if (want("keyboard")) await clipKeyboard({ w: 1366, h: 768 });
  if (want("menu")) { await rowMenuPlacement({ label: "1366", w: 1366, h: 768 }); await rowMenuPlacement({ label: "390", w: 390, h: 844 }); }
  if (want("states")) { await clipStates({ label: "1366", w: 1366, h: 768 }); await clipStates({ label: "390", w: 390, h: 844 }); }
  if (want("motion")) await reducedMotion({ w: 1366, h: 768 });
  if (want("perf")) await clipPerf({ label: "1366", w: 1366, h: 768 });
  if (want("forced")) await forced({ w: 1366, h: 768 });
  if (want("snip")) { for (const s of sizes) await snipFlow(s.label + (s.scheme === "dark" ? "-dark" : ""), s); await snipFlow("1366-perf", { w: 1366, h: 768 }, true); }
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  try { writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2)); } catch {}
  try { ws?.close(); } catch {}
  proc.kill();
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
