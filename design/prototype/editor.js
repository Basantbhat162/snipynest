// Editor: its own window, replacing "Quick edit" and the sidebar editor.
// Direct manipulation: click to type in place, drag anything (also while the Text tool is on),
// double-click text to edit it, handles to resize, snap guides, exact X/Y/W/H, crop with ratios,
// pixel or solid Hide, step numbers that renumber, undo/redo, eyedropper, zoom.
{
const X = window.SN_SHARED;
const { $, $$, esc, ic } = X;
const scene = $("#editorScene");
const TOOLS = [
  { k: "select", key: "V", icon: "select", label: "Select and move" },
  { k: "crop", key: "C", icon: "crop", label: "Crop" }, "-",
  { k: "arrow", key: "A", icon: "arrow", label: "Arrow" }, { k: "line", key: "L", icon: "line", label: "Line" },
  { k: "box", key: "B", icon: "box", label: "Box" }, { k: "ellipse", key: "E", icon: "ellipse", label: "Ellipse" },
  { k: "pen", key: "P", icon: "pen", label: "Pen" }, "-",
  { k: "highlight", key: "H", icon: "highlight", label: "Highlight" }, { k: "text", key: "T", icon: "font", label: "Text" },
  { k: "step", key: "N", icon: null, label: "Step number" }, { k: "hide", key: "X", icon: "hide", label: "Hide (blocks or pixels)" }, "-",
  { k: "dropper", key: "I", icon: "dropper", label: "Pick a colour from the image" },
];
// Quick edit (round 3): the tools people use on a screenshot, in one bar. The rest live in More.
const QUICK = ["select", "crop", "-", "pen", "highlight", "arrow", "box", "text", "-", "hide", "step"];
const COLORS = [["Red", "#e5352b"], ["Amber", "#f5b400"], ["Green", "#16a34a"], ["Blue", "#1d6fe0"], ["Black", "#111111"], ["White", "#ffffff"]];
const WIDTHS = [["Thin", 2], ["Medium", 4], ["Thick", 8]];
const RATIOS = [["Free", 0], ["16:9", 16 / 9], ["4:3", 4 / 3], ["1:1", 1]];
const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.5, 2, 3, 4];
const RECT = new Set(["box", "ellipse", "hide", "highlight"]), LINE = new Set(["arrow", "line"]);
const E = { built: false, img: null, W: 1280, H: 720, src: "", pix: "", data: null, objs: [], sel: new Set(), tool: "select", color: "#e5352b", width: 4, size: 28, bold: true, bg: true, hideStyle: "pixels", zoom: "fit", z: 1, crop: null, draft: null, ratio: 0, undo: [], redo: [], editing: null, drag: null, guides: [], next: 1, name: "" };
let raf = 0, toastTimer = 0, menu = null, sceneBound = false;

/* ---------- image and document ---------- */
function loadImage(kind = "dash") {
  const c = document.createElement("canvas"), src = X.shot(kind === "line" ? "dash" : kind, 640, 360, 2);
  const img = new Image();
  img.src = src;
  E.src = src; E.W = 1280; E.H = 720; E.name = kind === "photo" ? "Image" : "Screenshot";
  c.width = E.W; c.height = E.H;
  img.decode().then(() => {
    const g = c.getContext("2d"); g.drawImage(img, 0, 0);
    E.data = g;
    const s = document.createElement("canvas"); s.width = Math.ceil(E.W / 16); s.height = Math.ceil(E.H / 16);
    s.getContext("2d").drawImage(img, 0, 0, s.width, s.height);
    E.pix = s.toDataURL(); render();
  });
}
function seed() {
  E.objs = [
    { id: 1, t: "hide", x: 34, y: 72, w: 196, h: 104, style: "pixels" },
    { id: 2, t: "box", x: 620, y: 116, w: 308, h: 168, color: "#e5352b", width: 4 },
    { id: 3, t: "arrow", x1: 1010, y1: 360, x2: 930, y2: 270, color: "#e5352b", width: 4 },
    { id: 4, t: "text", x: 900, y: 362, text: "Up 12% this week", size: 28, bold: true, bg: true, color: "#e5352b" },
    { id: 5, t: "step", x: 620, y: 116, color: "#1d6fe0", width: 4 },
    { id: 6, t: "step", x: 304, y: 304, color: "#1d6fe0", width: 4 },
  ];
  E.next = 7; E.sel.clear(); E.undo = []; E.redo = []; E.crop = null; E.draft = null; E.editing = null; E.tool = "select";
}
const snap = () => JSON.stringify({ objs: E.objs, crop: E.crop });
function checkpoint() { E.undo.push(snap()); if (E.undo.length > 100) E.undo.shift(); E.redo = []; }
function restore(s) { const v = JSON.parse(s); E.objs = v.objs; E.crop = v.crop; E.sel = new Set([...E.sel].filter((id) => E.objs.some((o) => o.id === id))); }
function undo() { if (!E.undo.length) return; E.redo.push(snap()); restore(E.undo.pop()); E.editing = null; renderAll(); }
function redo() { if (!E.redo.length) return; E.undo.push(snap()); restore(E.redo.pop()); renderAll(); }
const vis = () => E.crop || { x: 0, y: 0, w: E.W, h: E.H };
const byId = (id) => E.objs.find((o) => o.id === id);
const selected = () => E.objs.filter((o) => E.sel.has(o.id));
const lum = (hex) => { const n = parseInt(hex.slice(1), 16); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(n >> 16) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255); };
const stepNo = (o) => E.objs.filter((x) => x.t === "step").indexOf(o) + 1;
const stepR = (o) => 14 + (o.width || 4) * 1.5;

function bbox(o) {
  if (RECT.has(o.t)) return { x: o.x, y: o.y, w: o.w, h: o.h };
  if (LINE.has(o.t)) return { x: Math.min(o.x1, o.x2), y: Math.min(o.y1, o.y2), w: Math.abs(o.x2 - o.x1), h: Math.abs(o.y2 - o.y1) };
  if (o.t === "pen") { const xs = o.pts.map((p) => p[0]), ys = o.pts.map((p) => p[1]); const x = Math.min(...xs), y = Math.min(...ys); return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }; }
  if (o.t === "step") { const r = stepR(o); return { x: o.x - r, y: o.y - r, w: r * 2, h: r * 2 }; }
  if (o.t === "text") { const el = $(`[data-tid="${o.id}"]`, scene); return { x: o.x, y: o.y, w: el ? el.offsetWidth : o.size * 4, h: el ? el.offsetHeight : o.size * 1.4 }; }
}
function segDist(p, a, b) { const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy; let t = l ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); }
function hit(p) {
  const tol = Math.max(6 / E.z, 4);
  for (let i = E.objs.length - 1; i >= 0; i--) {
    const o = E.objs[i];
    if (LINE.has(o.t)) { if (segDist(p, [o.x1, o.y1], [o.x2, o.y2]) <= tol + o.width) return o; continue; }
    if (o.t === "pen") { for (let k = 1; k < o.pts.length; k++) if (segDist(p, o.pts[k - 1], o.pts[k]) <= tol + o.width) return o; continue; }
    if (o.t === "step") { if (Math.hypot(p[0] - o.x, p[1] - o.y) <= stepR(o) + 2) return o; continue; }
    const b = bbox(o);
    if (p[0] >= b.x - tol && p[0] <= b.x + b.w + tol && p[1] >= b.y - tol && p[1] <= b.y + b.h + tol) return o;
  }
  return null;
}

/* ---------- frame ---------- */
function frame() {
  if (E.quick) return quickFrame();
  scene.innerHTML = `
  <section class="appwin" aria-label="SnipyNest editor">
    <div class="wtitle"><i class="appmark" aria-hidden="true">${X.I.edit}</i><span>SnipyNest editor</span><i aria-hidden="true">&#xE921;</i><i aria-hidden="true">&#xE922;</i><i aria-hidden="true">&#xE8BB;</i></div>
    <div class="ed">
      <div class="edbar" role="toolbar" aria-label="Editor commands">
        <span class="title" id="edTitle"></span>
        <button class="ib" type="button" data-cmd="undo" aria-label="Undo" title="Undo (Ctrl+Z)">${ic("undo")}</button>
        <button class="ib" type="button" data-cmd="redo" aria-label="Redo" title="Redo (Ctrl+Y)">${ic("redo")}</button>
        <span class="sep"></span>
        <button class="ib" type="button" data-cmd="zoomout" aria-label="Zoom out" title="Zoom out (Ctrl+-)">${ic("zoomout")}</button>
        <button class="zoomv" type="button" data-cmd="zoommenu" aria-haspopup="menu" aria-label="Zoom" id="zoomv">100%</button>
        <button class="ib" type="button" data-cmd="zoomin" aria-label="Zoom in" title="Zoom in (Ctrl+=)">${ic("zoomin")}</button>
        <span class="sep"></span>
        <button class="btn primary" type="button" data-cmd="copy" title="Copy (Ctrl+C)">${ic("copy")}Copy</button>
        <button class="btn" type="button" data-cmd="savemenu" aria-haspopup="menu" title="Save options">${ic("save")}Save ${ic("down", ' style="font-size:10px"')}</button>
      </div>
      <div class="rail" role="toolbar" aria-label="Tools" aria-orientation="vertical" id="edRail"></div>
      <div class="ctx" id="edCtx" role="toolbar" aria-label="Tool options"></div>
      <p class="sr" role="status" id="edLive"></p><div class="cv" id="edCv" tabindex="0" aria-label="Image. Use the tools to mark it up. Tab moves between marks."><div class="wrap" id="edWrap"><div class="clipper"><div class="stage" id="edStage"></div></div><div class="hl" id="edHl"></div></div></div>
    </div>
  </section>
  <div class="taskbar plain"><span class="clock">3:42 PM</span></div>`;
  E.built = true; E.builtQuick = false;
  bind();
}
function quickFrame() {
  scene.innerHTML = `
  <section class="qwin" aria-label="Quick edit">
    <div class="wtitle"><i class="appmark" aria-hidden="true">${X.I.edit}</i><span id="edTitle"></span><i aria-hidden="true">&#xE921;</i><i aria-hidden="true">&#xE922;</i><button class="ib" type="button" data-cmd="close" aria-label="Close" title="Close (Esc)" style="width:46px;height:32px;border-radius:0">${ic("close", ' style="font-size:10px"')}</button></div>
    <div class="qbar" role="toolbar" aria-label="Quick edit">
      <div class="rail" id="edRail" aria-label="Tools"></div>
      <span class="sep"></span>
      <button class="ib" type="button" data-cmd="undo" aria-label="Undo" title="Undo (Ctrl+Z)">${ic("undo")}</button>
      <button class="ib" type="button" data-cmd="redo" aria-label="Redo" title="Redo (Ctrl+Y)">${ic("redo")}</button>
      <span class="grow"></span>
      <button class="btn primary" type="button" data-cmd="copy" title="Copy (Ctrl+C)">${ic("copy")}Copy</button>
      <button class="btn" type="button" data-cmd="savemenu" aria-haspopup="menu" title="Save options">${ic("save")}Save ${ic("down", ' style="font-size:10px"')}</button>
      <button class="ib" type="button" data-cmd="quickmore" aria-haspopup="menu" aria-label="More tools" title="More tools">${ic("more")}</button>
    </div>
    <div id="qkPop" class="qpop" role="dialog" aria-label="Colour and size" hidden></div>
    <p class="sr" role="status" id="edLive"></p><div class="cv" id="edCv" tabindex="0" aria-label="Image. Use the tools to mark it up. Tab moves between marks."><div class="wrap" id="edWrap"><div class="clipper"><div class="stage" id="edStage"></div></div><div class="hl" id="edHl"></div></div></div>
    <div class="ctx float" id="edCtx" role="toolbar" aria-label="Crop" hidden></div>
    <span class="qhint" id="qkHint"></span>
    <button class="qzoom" type="button" data-cmd="zoommenu" aria-haspopup="menu" aria-label="Zoom" id="zoomv">100%</button>
  </section>
  <div class="taskbar plain"><span class="clock">3:42 PM</span></div>`;
  E.built = true; E.builtQuick = true;
  bind();
}

/* ---------- rendering ---------- */
function zoomFit() { const cv = $("#edCv"), v = vis(), pad = 2 * parseFloat(getComputedStyle(cv).paddingLeft) + 8; return Math.min(1, (cv.clientWidth - pad) / v.w, (cv.clientHeight - pad) / v.h); }
function renderAll() { renderRail(); renderCtx(); render(); renderTitle(); announce(); }
const NAMES = { text: "Text label", box: "Box", ellipse: "Ellipse", arrow: "Arrow", line: "Line", pen: "Drawing", highlight: "Highlight", hide: "Hidden area", step: "Step" };
let lastSaid = "";
function announce() {
  const live = $("#edLive"); if (!live) return;
  const sel = selected(), tool = TOOLS.find((t) => t !== "-" && t.k === E.tool);
  let msg = E.editing != null ? "Editing text. Esc finishes." : sel.length > 1 ? `${sel.length} marks selected` : sel.length ? `${NAMES[sel[0].t]}${sel[0].t === "step" ? " " + stepNo(sel[0]) : sel[0].t === "text" ? ": " + sel[0].text : ""} selected. Arrows move it.` : `${tool.label} tool`;
  if (msg !== lastSaid) { live.textContent = msg; lastSaid = msg; }
}
function renderTitle() {
  const v = vis();
  if (E.quick) { $("#edTitle").textContent = `Quick edit · ${E.name} · ${Math.round(v.w).toLocaleString("en-US")} × ${Math.round(v.h).toLocaleString("en-US")}`; $('[data-cmd="undo"]', scene).disabled = !E.undo.length; $('[data-cmd="redo"]', scene).disabled = !E.redo.length; return; }
  $("#edTitle").innerHTML = `<b>${E.name}</b> · ${Math.round(v.w).toLocaleString("en-US")} × ${Math.round(v.h).toLocaleString("en-US")}${E.objs.length ? ` · ${E.objs.length} mark${E.objs.length === 1 ? "" : "s"}` : ""}`;
  $('[data-cmd="undo"]', scene).disabled = !E.undo.length; $('[data-cmd="redo"]', scene).disabled = !E.redo.length;
}
function renderRail() {
  const n = E.objs.filter((o) => o.t === "step").length + 1;
  if (E.quick) {
    const list = QUICK.map((k) => k === "-" ? "-" : TOOLS.find((t) => t !== "-" && t.k === k));
    const extra = TOOLS.find((t) => t !== "-" && t.k === E.tool && !QUICK.includes(t.k));
    if (extra) list.push(extra);
    const one = selected().length === 1 ? selected()[0] : null, colour = one?.color || E.color;
    $("#edRail").innerHTML = list.map((t) => t === "-" ? "<hr>" : `<button class="tool" type="button" data-tool="${t.k}" aria-pressed="${E.tool === t.k}" aria-label="${t.label}" title="${t.label} (${t.key})">${t.icon ? ic(t.icon) : `<span class="num1">${n}</span>`}</button>`).join("")
      + `<hr><button class="qcolor" type="button" data-cmd="stylepop" aria-haspopup="dialog" aria-expanded="${!$("#qkPop").hidden}" aria-label="Colour and size" title="Colour and size" style="--c:${colour}"><span class="dot"></span></button>`;
    return;
  }
  $("#edRail").innerHTML = TOOLS.map((t) => t === "-" ? "<hr>" : `<button class="tool" type="button" data-tool="${t.k}" aria-pressed="${E.tool === t.k}" aria-label="${t.label}" title="${t.label} (${t.key})">${t.icon ? ic(t.icon) : `<span class="num1">${n}</span>`}<span class="kb" aria-hidden="true">${t.key}</span></button>`).join("");
}
function render() {
  cancelAnimationFrame(raf); raf = 0;
  if (!E.built) return;
  const v = vis();
  E.z = E.zoom === "fit" ? zoomFit() : E.zoom;
  const z = E.z, wrap = $("#edWrap"), stage = $("#edStage");
  wrap.style.width = v.w * z + "px"; wrap.style.height = v.h * z + "px";
  stage.style.width = E.W + "px"; stage.style.height = E.H + "px";
  stage.style.transform = `translate(${-v.x * z}px,${-v.y * z}px) scale(${z})`;
  $("#zoomv").textContent = Math.round(z * 100) + "%";
  const defs = [], shapes = [];
  for (const o of E.objs) {
    const c = o.color;
    if (o.t === "box") shapes.push(`<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" rx="3" fill="none" stroke="${c}" stroke-width="${o.width}"/>`);
    else if (o.t === "ellipse") shapes.push(`<ellipse cx="${o.x + o.w / 2}" cy="${o.y + o.h / 2}" rx="${o.w / 2}" ry="${o.h / 2}" fill="none" stroke="${c}" stroke-width="${o.width}"/>`);
    else if (o.t === "highlight") shapes.push(`<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" fill="${c === "#ffffff" || c === "#111111" ? "#f5b400" : c}" opacity=".35" style="mix-blend-mode:multiply"/>`);
    else if (o.t === "hide") {
      if (o.style === "pixels" && E.pix) { defs.push(`<clipPath id="hc${o.id}"><rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}"/></clipPath>`); shapes.push(`<image href="${E.pix}" x="0" y="0" width="${E.W}" height="${E.H}" preserveAspectRatio="none" style="image-rendering:pixelated" clip-path="url(#hc${o.id})"/>`); }
      else shapes.push(`<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" fill="#111111"/>`);
    }
    else if (o.t === "line") shapes.push(`<line x1="${o.x1}" y1="${o.y1}" x2="${o.x2}" y2="${o.y2}" stroke="${c}" stroke-width="${o.width}" stroke-linecap="round"/>`);
    else if (o.t === "arrow") { const a = Math.atan2(o.y2 - o.y1, o.x2 - o.x1), L = 8 + o.width * 3; const p1 = [o.x2 - L * Math.cos(a - 0.45), o.y2 - L * Math.sin(a - 0.45)], p2 = [o.x2 - L * Math.cos(a + 0.45), o.y2 - L * Math.sin(a + 0.45)]; shapes.push(`<line x1="${o.x1}" y1="${o.y1}" x2="${o.x2 - Math.cos(a) * L * 0.6}" y2="${o.y2 - Math.sin(a) * L * 0.6}" stroke="${c}" stroke-width="${o.width}" stroke-linecap="round"/><path d="M${o.x2},${o.y2}L${p1}L${p2}Z" fill="${c}"/>`); }
    else if (o.t === "pen") shapes.push(`<polyline points="${o.pts.map((p) => p.join(",")).join(" ")}" fill="none" stroke="${c}" stroke-width="${o.width}" stroke-linecap="round" stroke-linejoin="round"/>`);
    else if (o.t === "step") { const r = stepR(o), ink = lum(c) > 0.6 ? "#111" : "#fff"; shapes.push(`<circle cx="${o.x}" cy="${o.y}" r="${r}" fill="${c}" stroke="#fff" stroke-width="2"/><text x="${o.x}" y="${o.y}" dy=".35em" text-anchor="middle" font-family="Segoe UI Variable Text, Segoe UI, sans-serif" font-weight="700" font-size="${r * 1.1}" fill="${ink}">${stepNo(o)}</text>`); }
  }
  let svg = $("svg.shapes", stage);
  if (!svg) {
    stage.innerHTML = `<img alt="" draggable="false"><svg class="shapes" aria-hidden="true"></svg><div class="texts"></div>`;
    svg = $("svg.shapes", stage);
  }
  const img = $("img", stage); if (img.getAttribute("src") !== E.src) img.src = E.src;
  img.width = E.W; img.height = E.H;
  svg.setAttribute("viewBox", `0 0 ${E.W} ${E.H}`); svg.setAttribute("width", E.W); svg.setAttribute("height", E.H);
  svg.innerHTML = `<defs>${defs.join("")}</defs>${shapes.join("")}`;
  // Text objects are real elements, so they can be typed into in place.
  const host = $(".texts", stage), keep = new Set();
  for (const o of E.objs.filter((x) => x.t === "text")) {
    keep.add(String(o.id));
    let el = $(`[data-tid="${o.id}"]`, host);
    if (!el) { el = document.createElement("div"); el.className = "tobj"; el.dataset.tid = o.id; el.dataset.ph = "Type here"; el.spellcheck = false; host.appendChild(el); }
    if (E.editing !== o.id && el.textContent !== o.text) el.textContent = o.text;
    const ink = o.bg ? (lum(o.color) > 0.6 ? "#111111" : "#ffffff") : o.color;
    Object.assign(el.style, { left: o.x + "px", top: o.y + "px", fontSize: o.size + "px", fontWeight: o.bold ? 700 : 400, color: ink, background: o.bg ? o.color : "transparent", textShadow: o.bg ? "none" : (lum(o.color) > 0.6 ? "0 1px 2px rgb(0 0 0/.6)" : "0 0 2px rgb(255 255 255/.8)") });
    el.classList.toggle("editing", E.editing === o.id);
    el.setAttribute("role", "textbox"); el.setAttribute("aria-label", "Text label");
  }
  $$("[data-tid]", host).forEach((el) => { if (!keep.has(el.dataset.tid)) el.remove(); });
  renderHl();
}
const queue = () => { if (!raf) raf = requestAnimationFrame(render); };
function toS(x, y) { const v = vis(); return [(x - v.x) * E.z, (y - v.y) * E.z]; }
function renderHl() {
  const hl = $("#edHl"); let h = "";
  const sel = selected();
  if (E.draft || E.tool === "crop") {
    const d = E.draft || vis(), v = vis();
    const [x, y] = toS(d.x, d.y), w = d.w * E.z, hh = d.h * E.z, W = v.w * E.z, H = v.h * E.z;
    h += `<div class="cropdim" style="left:0;top:0;width:${W}px;height:${y}px"></div><div class="cropdim" style="left:0;top:${y + hh}px;width:${W}px;height:${Math.max(0, H - y - hh)}px"></div><div class="cropdim" style="left:0;top:${y}px;width:${x}px;height:${hh}px"></div><div class="cropdim" style="left:${x + w}px;top:${y}px;width:${Math.max(0, W - x - w)}px;height:${hh}px"></div>`;
    h += `<div class="cropbox" style="left:${x}px;top:${y}px;width:${w}px;height:${hh}px"></div>`;
    for (const k of ["nw", "n", "ne", "e", "se", "s", "sw", "w"]) h += handle(k, x + (k.includes("w") ? 0 : k.includes("e") ? w : w / 2), y + (k.includes("n") ? 0 : k.includes("s") ? hh : hh / 2), "crop");
    h += `<div class="sizechip" style="left:${x}px;top:${Math.max(0, y - 24)}px">${Math.round(d.w)} × ${Math.round(d.h)}</div>`;
  } else if (sel.length) {
    const bs = sel.map(bbox), x0 = Math.min(...bs.map((b) => b.x)), y0 = Math.min(...bs.map((b) => b.y)), x1 = Math.max(...bs.map((b) => b.x + b.w)), y1 = Math.max(...bs.map((b) => b.y + b.h));
    const [sx, sy] = toS(x0, y0), sw = (x1 - x0) * E.z, sh = (y1 - y0) * E.z;
    if (!(sel.length === 1 && E.editing === sel[0].id)) h += `<div class="selr" style="left:${sx - 3}px;top:${sy - 3}px;width:${sw + 6}px;height:${sh + 6}px"></div>`;
    if (sel.length === 1 && !E.editing) {
      const o = sel[0];
      if (LINE.has(o.t)) { const [a, b] = toS(o.x1, o.y1), [c, d] = toS(o.x2, o.y2); h += handle("p1", a, b, "r") + handle("p2", c, d, "r"); }
      else if (o.t === "text" || o.t === "step") { for (const k of ["nw", "ne", "se", "sw"]) h += handle(k, sx - 3 + (k.includes("e") ? sw + 6 : 0), sy - 3 + (k.includes("s") ? sh + 6 : 0)); }
      else for (const k of ["nw", "n", "ne", "e", "se", "s", "sw", "w"]) h += handle(k, sx + (k.includes("w") ? 0 : k.includes("e") ? sw : sw / 2), sy + (k.includes("n") ? 0 : k.includes("s") ? sh : sh / 2));
    }
    if (E.drag && E.drag.mode !== "mark") h += `<div class="sizechip" style="left:${sx}px;top:${Math.max(0, sy - 28)}px">${Math.round(x0)}, ${Math.round(y0)} · ${Math.round(x1 - x0)} × ${Math.round(y1 - y0)}</div>`;
  }
  if (E.drag?.mode === "marquee") { const m = E.drag.r, [x, y] = toS(m.x, m.y); h += `<div class="marq" style="left:${x}px;top:${y}px;width:${m.w * E.z}px;height:${m.h * E.z}px"></div>`; }
  for (const g of E.guides) { const [x, y] = toS(g.v ?? 0, g.h ?? 0); h += g.v != null ? `<div class="guide" style="left:${x}px;top:0;width:1px;height:100%"></div>` : `<div class="guide" style="left:0;top:${y}px;height:1px;width:100%"></div>`; }
  hl.innerHTML = h;
}
const handle = (k, x, y, kind = "") => `<span class="hd ${kind === "r" ? "r" : ""}" data-h="${k}" data-kind="${kind}" style="left:${x}px;top:${y}px;cursor:${kind === "r" ? "grab" : (k === "n" || k === "s" ? "ns" : k === "e" || k === "w" ? "ew" : k === "nw" || k === "se" ? "nwse" : "nesw") + "-resize"}"></span>`;

/* ---------- context bar ---------- */
function renderQuickCtx() {
  const ctx = $("#edCtx"), pop = $("#qkPop"), sel = selected(), one = sel.length === 1 ? sel[0] : null;
  const hints = { select: sel.length ? "Drag to move · Delete removes it" : "Click a mark to change it · drag to move it", pen: "Draw on the image", highlight: "Drag over what matters", arrow: "Drag from the tail to the point", box: "Drag a box", text: E.editing ? "Type · Esc or a click outside finishes" : "Click to type · double-click a label to change it", hide: "Drag over anything private", step: "Click to place the next number", crop: "Drag the edges · Enter applies" };
  $("#qkHint").textContent = hints[E.tool] || "";
  $("#qkHint").hidden = !hints[E.tool];
  if (E.tool === "crop") {
    ctx.hidden = false;
    ctx.innerHTML = `<span class="segt" role="group" aria-label="Crop ratio">${RATIOS.map(([n, r]) => `<button type="button" data-ratio="${r}" aria-pressed="${E.ratio === r}">${n}</button>`).join("")}</span><span class="sep"></span><button class="btn primary" type="button" data-cmd="applycrop">${ic("check")}Apply</button><button class="btn" type="button" data-cmd="cancelcrop">Cancel</button>`;
  } else { ctx.hidden = true; ctx.innerHTML = ""; }
  if (pop.hidden) return;
  const kind = one ? one.t : E.tool, color = one?.color || E.color, width = one?.width || E.width;
  let h = "";
  if (kind !== "hide") h += `<div class="row2"><span class="lbl">Colour</span>${COLORS.map(([n, c]) => `<button class="swatch" type="button" data-color="${c}" aria-label="${n}" title="${n}" aria-pressed="${color === c}" style="background:${c}"></button>`).join("")}<input type="color" value="${color}" aria-label="Custom colour" title="Custom colour" data-colorpick></div>`;
  if (["arrow", "box", "pen", "step", "select"].includes(kind) && kind !== "select" || (one && one.width != null)) h += `<div class="row2"><span class="lbl">Size</span><span class="segt" role="group" aria-label="Size">${WIDTHS.map(([n, w]) => `<button type="button" data-width="${w}" aria-label="${n}" title="${n}" aria-pressed="${width === w}"><i class="w" style="height:${w / 2 + 1}px"></i></button>`).join("")}</span></div>`;
  if (kind === "text") { const t = one || E; h += `<div class="row2"><span class="lbl">Text</span><input type="number" min="10" max="200" value="${Math.round(t.size)}" data-tsize aria-label="Text size"><span class="segt" role="group" aria-label="Text style"><button type="button" data-bold aria-pressed="${!!t.bold}" aria-label="Bold" title="Bold (Ctrl+B)"><b>B</b></button><button type="button" data-bg aria-pressed="${!!t.bg}" aria-label="Label background" title="Label background">${ic("box")}</button></span></div>`; }
  if (kind === "hide") { const st = one?.style || E.hideStyle; h += `<div class="row2"><span class="lbl">Hide with</span><span class="segt" role="group" aria-label="Hide style"><button type="button" data-hide="pixels" aria-pressed="${st === "pixels"}">Pixels</button><button type="button" data-hide="solid" aria-pressed="${st === "solid"}">Solid block</button></span></div>`; }
  pop.innerHTML = h || `<div class="row2" style="color:var(--ink2)">Pick a tool or a mark first.</div>`;
  placePop();
}
function placePop() {
  const pop = $("#qkPop"), b = $(".qcolor", scene), win = $(".qwin", scene); if (!pop || pop.hidden || !b) return;
  const r = b.getBoundingClientRect(), w = win.getBoundingClientRect();
  pop.style.top = r.bottom - w.top + 6 + "px";
  pop.style.left = Math.max(8, Math.min(r.left - w.left - 12, w.width - pop.offsetWidth - 8)) + "px";
}
function togglePop(open = $("#qkPop").hidden) {
  const pop = $("#qkPop"); pop.hidden = !open;
  renderRail(); renderQuickCtx();
  $(".qcolor", scene)?.setAttribute("aria-expanded", String(open));
  if (open) pop.querySelector("button,input")?.focus(); else $(".qcolor", scene)?.focus();
}
function renderCtx() {
  if (E.quick) return renderQuickCtx();
  const ctx = $("#edCtx"), sel = selected(), one = sel.length === 1 ? sel[0] : null;
  const kind = one ? one.t : E.tool;
  if (E.tool === "crop") {
    ctx.innerHTML = `<span class="lbl">Ratio</span><span class="segt" role="group" aria-label="Crop ratio">${RATIOS.map(([n, r]) => `<button type="button" data-ratio="${r}" aria-pressed="${E.ratio === r}">${n}</button>`).join("")}</span><span class="sep"></span><button class="btn primary" type="button" data-cmd="applycrop">${ic("check")}Apply</button><button class="btn" type="button" data-cmd="cancelcrop">Cancel</button>${E.crop ? `<button class="btn" type="button" data-cmd="resetcrop">Show whole image</button>` : ""}<span class="hint">Drag the edges. Enter applies, Esc cancels.</span>`;
    return;
  }
  if (E.tool === "dropper") { ctx.innerHTML = `<span class="lbl">Click the image to pick its colour.</span><span class="hint">Esc goes back</span>`; return; }
  const color = one?.color || E.color, width = one?.width || E.width;
  let h = "";
  const colorable = !(kind === "hide") && kind !== "select";
  if (colorable || (sel.length && !sel.every((o) => o.t === "hide"))) {
    h += `<span class="lbl">Colour</span>${COLORS.map(([n, c]) => `<button class="swatch" type="button" data-color="${c}" aria-label="${n}" title="${n}" aria-pressed="${color === c}" style="background:${c}"></button>`).join("")}<input type="color" value="${color}" aria-label="Custom colour" title="Custom colour" data-colorpick>`;
  }
  if (["arrow", "line", "box", "ellipse", "pen", "step"].includes(kind)) h += `<span class="sep"></span><span class="lbl">Width</span><span class="segt" role="group" aria-label="Width">${WIDTHS.map(([n, w]) => `<button type="button" data-width="${w}" aria-label="${n}" title="${n}" aria-pressed="${width === w}"><i class="w" style="height:${w / 2 + 1}px"></i></button>`).join("")}</span>`;
  if (kind === "text") { const t = one || E; h += `<span class="sep"></span><label class="fld">Size <input type="number" min="10" max="200" value="${Math.round(t.size)}" data-tsize aria-label="Text size"></label><span class="segt" role="group" aria-label="Text style"><button type="button" data-bold aria-pressed="${!!t.bold}" aria-label="Bold" title="Bold (Ctrl+B)"><b>B</b></button><button type="button" data-bg aria-pressed="${!!t.bg}" aria-label="Label background" title="Label background">${ic("box")}</button></span>`; }
  if (kind === "hide") { const st = one?.style || E.hideStyle; h += `<span class="lbl">Hide with</span><span class="segt" role="group" aria-label="Hide style"><button type="button" data-hide="pixels" aria-pressed="${st === "pixels"}">Pixels</button><button type="button" data-hide="solid" aria-pressed="${st === "solid"}">Solid block</button></span>`; }
  if (one && !LINE.has(one.t)) { const b = bbox(one); h += `<span class="sep"></span>${["X", "Y", "W", "H"].map((k, i) => `<label class="fld">${k}<input type="number" value="${Math.round([b.x, b.y, b.w, b.h][i])}" data-geo="${k}" aria-label="${{ X: "Left", Y: "Top", W: "Width", H: "Height" }[k]}" ${(k === "W" || k === "H") && (one.t === "text" || one.t === "step") ? "disabled" : ""}></label>`).join("")}`; }
  if (sel.length) h += `<span class="sep"></span><button class="ib" type="button" data-cmd="dup" aria-label="Duplicate" title="Duplicate (Ctrl+D)">${ic("copy")}</button><button class="ib" type="button" data-cmd="fwd" aria-label="Bring forward" title="Bring forward (])">${ic("up")}</button><button class="ib" type="button" data-cmd="back" aria-label="Send backward" title="Send backward ([)">${ic("dn")}</button><button class="ib" type="button" data-cmd="del" aria-label="Delete" title="Delete (Del)">${ic("del")}</button>`;
  const hints = { select: sel.length ? "Drag to move. Arrows nudge, Shift+arrows 10 px." : "Click a mark to select it. Drag across the image to select several.", text: E.editing ? "Type. Esc or a click outside finishes." : "Click to type. Drag a label to move it, double-click to edit.", step: "Click to place the next number.", pen: "Draw freely.", hide: "Drag over anything private." };
  h += `<span class="hint">${hints[E.tool] || "Drag on the image."}</span>`;
  ctx.innerHTML = h;
}

/* ---------- pointer ---------- */
function imgPt(e) { const r = $("#edWrap").getBoundingClientRect(), v = vis(); return [(e.clientX - r.left) / E.z + v.x, (e.clientY - r.top) / E.z + v.y]; }
function commitText() {
  if (E.editing == null) return;
  const o = byId(E.editing), el = $(`[data-tid="${E.editing}"]`, scene);
  if (o && el) { const t = el.innerText.replace(/\n$/, ""); if (t !== o.text) { if (!E.drag) checkpoint(); o.text = t; } if (!o.text.trim()) { E.objs = E.objs.filter((x) => x !== o); E.sel.delete(o.id); } }
  if (el) { el.contentEditable = "false"; el.classList.remove("editing"); }
  E.editing = null; renderAll();
}
function editText(o, caretEnd) {
  E.editing = o.id; E.sel = new Set([o.id]);
  render();
  const el = $(`[data-tid="${o.id}"]`, scene);
  try { el.contentEditable = "plaintext-only"; } catch { el.contentEditable = "true"; }
  if (el.contentEditable !== "plaintext-only") el.contentEditable = "true";
  el.focus({ preventScroll: true });
  const r = document.createRange(); r.selectNodeContents(el); if (caretEnd) r.collapse(false);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  renderCtx(); renderHl();
}
function down(e) {
  if (e.button !== 0) return;
  const cv = $("#edCv"); if (!$("#edWrap").contains(e.target) && e.target !== cv) return;
  if (E.editing != null && e.target.closest?.(`[data-tid="${E.editing}"]`)) return;
  if (E.editing != null) { commitText(); if (E.tool === "text") return; }
  const p = imgPt(e), h = e.target.closest?.(".hd");
  cv.setPointerCapture(e.pointerId);
  const before = snap();
  if (h && h.dataset.kind === "crop") { E.drag = { mode: "crop-resize", h: h.dataset.h, o: { ...(E.draft || vis()) }, p }; return; }
  if (h) { const o = selected()[0]; E.drag = { mode: "resize", h: h.dataset.h, o: JSON.parse(JSON.stringify(o)), id: o.id, p, before, b: bbox(o) }; return; }
  if (E.tool === "crop") {
    const d = E.draft || vis();
    if (p[0] > d.x && p[0] < d.x + d.w && p[1] > d.y && p[1] < d.y + d.h && E.draft) E.drag = { mode: "crop-move", o: { ...d }, p };
    else { E.draft = { x: p[0], y: p[1], w: 0, h: 0 }; E.drag = { mode: "crop-new", p }; }
    return;
  }
  if (E.tool === "dropper") {
    if (E.data) { const [x, y] = p.map(Math.round); const d = E.data.getImageData(Math.max(0, Math.min(E.W - 1, x)), Math.max(0, Math.min(E.H - 1, y)), 1, 1).data; const hex = "#" + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, "0")).join(""); applyColor(hex); say(`Picked ${hex.toUpperCase()}.`); }
    E.tool = E.prevTool || "select"; renderAll(); return;
  }
  const o = hit(p);
  const draws = !["select", "text", "step"].includes(E.tool);
  if (E.tool === "select" || ((E.tool === "text" || E.tool === "step") && o && (o.t === "text" || o.t === "step")) || (draws && o && E.sel.has(o.id))) {
    if (o) {
      if (e.shiftKey) { E.sel.has(o.id) ? E.sel.delete(o.id) : E.sel.add(o.id); }
      else if (!E.sel.has(o.id)) E.sel = new Set([o.id]);
      E.drag = { mode: "move", p, start: selected().map((x) => JSON.parse(JSON.stringify(x))), before, moved: false };
    } else if (E.tool === "select") { if (!e.shiftKey) E.sel.clear(); E.drag = { mode: "marquee", p, r: { x: p[0], y: p[1], w: 0, h: 0 }, add: new Set(E.sel) }; }
    else if (E.tool === "text") return newText(p);
    renderCtx(); renderHl(); return;
  }
  if (E.tool === "text") return newText(p);
  if (E.tool === "step") { checkpoint(); const s = { id: E.next++, t: "step", x: p[0], y: p[1], color: E.color, width: E.width }; E.objs.push(s); E.sel = new Set([s.id]); renderAll(); E.drag = { mode: "move", p, start: [JSON.parse(JSON.stringify(s))], before: null, moved: false }; return; }
  const m = { id: E.next++, t: E.tool, color: E.color, width: E.width };
  if (RECT.has(E.tool)) Object.assign(m, { x: p[0], y: p[1], w: 0, h: 0 }, E.tool === "hide" ? { style: E.hideStyle } : {});
  else if (LINE.has(E.tool)) Object.assign(m, { x1: p[0], y1: p[1], x2: p[0], y2: p[1] });
  else if (E.tool === "pen") m.pts = [p.map(Math.round)];
  E.objs.push(m); E.sel = new Set([m.id]);
  E.drag = { mode: "mark", m, p, before, hitBefore: o };
  renderCtx();
}
function newText(p) {
  checkpoint();
  const o = { id: E.next++, t: "text", x: p[0], y: p[1] - E.size * 0.7, text: "", size: E.size, bold: E.bold, bg: E.bg, color: E.color };
  E.objs.push(o); editText(o);
}
function snapMove(dx, dy, boxes) {
  const v = vis(), tol = 6 / E.z, x0 = Math.min(...boxes.map((b) => b.x)) + dx, y0 = Math.min(...boxes.map((b) => b.y)) + dy;
  const w = Math.max(...boxes.map((b) => b.x + b.w)) - Math.min(...boxes.map((b) => b.x)), h = Math.max(...boxes.map((b) => b.y + b.h)) - Math.min(...boxes.map((b) => b.y));
  const tx = [v.x, v.x + v.w / 2, v.x + v.w], ty = [v.y, v.y + v.h / 2, v.y + v.h];
  E.guides = []; let sx = 0, sy = 0, bx = tol, by = tol;
  for (const [edge, off] of [[x0, 0], [x0 + w / 2, w / 2], [x0 + w, w]]) for (const t of tx) { const d = t - edge; if (Math.abs(d) < bx) { bx = Math.abs(d); sx = d; E.guides = E.guides.filter((g) => g.v == null); E.guides.push({ v: t }); } }
  for (const [edge] of [[y0], [y0 + h / 2], [y0 + h]]) for (const t of ty) { const d = t - edge; if (Math.abs(d) < by) { by = Math.abs(d); sy = d; E.guides = E.guides.filter((g) => g.h == null); E.guides.push({ h: t }); } }
  return [dx + sx, dy + sy];
}
function move(e) {
  const d = E.drag; if (!d) return;
  const p = imgPt(e);
  let dx = p[0] - d.p[0], dy = p[1] - d.p[1];
  if (d.mode === "move") {
    if (!d.moved && Math.hypot(dx, dy) * E.z < 3) return;
    if (!d.moved && d.before) { E.undo.push(d.before); E.redo = []; }
    d.moved = true;
    [dx, dy] = e.altKey ? [dx, dy] : snapMove(dx, dy, d.start.map(bboxOf));
    for (const s of d.start) { const o = byId(s.id); translate(o, s, dx, dy); }
  } else if (d.mode === "marquee") {
    d.r = { x: Math.min(d.p[0], p[0]), y: Math.min(d.p[1], p[1]), w: Math.abs(dx), h: Math.abs(dy) };
    E.sel = new Set(d.add);
    for (const o of E.objs) { const b = bbox(o); if (b.x < d.r.x + d.r.w && b.x + b.w > d.r.x && b.y < d.r.y + d.r.h && b.y + b.h > d.r.y) E.sel.add(o.id); }
  } else if (d.mode === "mark") {
    const m = d.m;
    if (RECT.has(m.t)) { let w = dx, h = dy; if (e.shiftKey) { const s = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * s; h = Math.sign(h || 1) * s; } Object.assign(m, { x: Math.min(d.p[0], d.p[0] + w), y: Math.min(d.p[1], d.p[1] + h), w: Math.abs(w), h: Math.abs(h) }); }
    else if (LINE.has(m.t)) { let [x2, y2] = p; if (e.shiftKey) { const a = Math.round(Math.atan2(y2 - m.y1, x2 - m.x1) / (Math.PI / 4)) * (Math.PI / 4), l = Math.hypot(x2 - m.x1, y2 - m.y1); x2 = m.x1 + l * Math.cos(a); y2 = m.y1 + l * Math.sin(a); } m.x2 = x2; m.y2 = y2; }
    else if (m.t === "pen") { const last = m.pts[m.pts.length - 1], q = p.map(Math.round); if (Math.hypot(q[0] - last[0], q[1] - last[1]) >= 2) m.pts.push(q); }
  } else if (d.mode === "resize") {
    const o = byId(d.id), s = d.o, b = d.b;
    if (!d.moved) { E.undo.push(d.before); E.redo = []; d.moved = true; }
    if (LINE.has(o.t)) { if (d.h === "p1") { o.x1 = s.x1 + dx; o.y1 = s.y1 + dy; } else { o.x2 = s.x2 + dx; o.y2 = s.y2 + dy; } }
    else if (o.t === "text" || o.t === "step") {
      const sx = d.h.includes("e") ? (b.w + dx) / b.w : (b.w - dx) / b.w, k = Math.max(0.2, sx);
      if (o.t === "text") { o.size = Math.max(10, Math.min(200, s.size * k)); if (d.h.includes("w")) o.x = s.x + b.w - b.w * (o.size / s.size); if (d.h.includes("n")) o.y = s.y + b.h - b.h * (o.size / s.size); }
      else o.width = Math.max(1, Math.min(16, (s.width + 9.33) * k - 9.33));
    } else {
      let x1 = b.x, y1 = b.y, x2 = b.x + b.w, y2 = b.y + b.h;
      if (d.h.includes("w")) x1 += dx; if (d.h.includes("e")) x2 += dx; if (d.h.includes("n")) y1 += dy; if (d.h.includes("s")) y2 += dy;
      const nb = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.max(2, Math.abs(x2 - x1)), h: Math.max(2, Math.abs(y2 - y1)) };
      if (o.t === "pen") { o.pts = s.pts.map(([px, py]) => [nb.x + (px - b.x) * nb.w / (b.w || 1), nb.y + (py - b.y) * nb.h / (b.h || 1)]); }
      else Object.assign(o, nb);
    }
  } else if (d.mode.startsWith("crop")) {
    const v = { x: 0, y: 0, w: E.W, h: E.H };
    if (d.mode === "crop-new") { E.draft = { x: Math.min(d.p[0], p[0]), y: Math.min(d.p[1], p[1]), w: Math.abs(dx), h: Math.abs(dy) }; if (E.ratio) E.draft.h = E.draft.w / E.ratio; }
    else if (d.mode === "crop-move") E.draft = { ...d.o, x: Math.max(0, Math.min(E.W - d.o.w, d.o.x + dx)), y: Math.max(0, Math.min(E.H - d.o.h, d.o.y + dy)) };
    else { const o = d.o; let x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h; if (d.h.includes("w")) x1 += dx; if (d.h.includes("e")) x2 += dx; if (d.h.includes("n")) y1 += dy; if (d.h.includes("s")) y2 += dy; E.draft = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) }; if (E.ratio) E.draft.h = E.draft.w / E.ratio; }
    const c = E.draft; c.x = Math.max(v.x, c.x); c.y = Math.max(v.y, c.y); c.w = Math.min(c.w, E.W - c.x); c.h = Math.min(c.h, E.H - c.y);
  }
  queue();
}
const bboxOf = (s) => bbox(s.t === "text" ? { ...s, id: s.id } : s);
function translate(o, s, dx, dy) {
  if (RECT.has(o.t) || o.t === "text" || o.t === "step") { o.x = s.x + dx; o.y = s.y + dy; }
  else if (LINE.has(o.t)) { o.x1 = s.x1 + dx; o.y1 = s.y1 + dy; o.x2 = s.x2 + dx; o.y2 = s.y2 + dy; }
  else if (o.t === "pen") o.pts = s.pts.map(([x, y]) => [x + dx, y + dy]);
}
function up() {
  const d = E.drag; if (!d) return;
  E.drag = null; E.guides = [];
  if (d.mode === "mark") {
    const m = d.m, b = bbox(m), tiny = m.t === "pen" ? m.pts.length < 2 : Math.max(b.w, b.h) * E.z < 4;
    if (tiny) { E.objs = E.objs.filter((x) => x !== m); E.sel = d.hitBefore ? new Set([d.hitBefore.id]) : new Set(); }
    else { E.undo.push(d.before); E.redo = []; }
  }
  if (d.mode === "crop-new" && E.draft && (E.draft.w < 8 || E.draft.h < 8)) E.draft = null;
  renderAll();
}
function dbl(e) {
  const p = imgPt(e), o = hit(p);
  if (o?.t === "text") { editText(o, true); }
  else if (!o && E.tool === "select" && $("#edWrap").contains(e.target)) { E.tool = "text"; newText(p); renderRail(); }
}

/* ---------- commands ---------- */
function applyColor(c) { E.color = c; const sel = selected(); if (sel.length) { checkpoint(); sel.forEach((o) => { if (o.t !== "hide") o.color = c; }); } renderAll(); }
function setTool(k) {
  if (E.editing != null) commitText();
  if (k === "dropper") E.prevTool = E.tool === "dropper" ? "select" : E.tool;
  if (E.tool === "crop" && k !== "crop") E.draft = null;
  E.tool = k;
  if (k === "crop") { E.sel.clear(); E.draft = { ...(E.crop || { x: 0, y: 0, w: E.W, h: E.H }) }; E.cropWas = E.crop; E.crop = null; E.zoom = "fit"; }
  if (!["select", "text", "step"].includes(k)) E.sel.clear();
  renderAll();
}
function applyCrop() { if (!E.draft) return; checkpoint(); E.undo[E.undo.length - 1] = JSON.stringify({ objs: E.objs, crop: E.cropWas || null }); E.crop = E.draft.w >= E.W - 1 && E.draft.h >= E.H - 1 ? null : { ...E.draft }; E.draft = null; E.tool = "select"; E.zoom = "fit"; renderAll(); say(E.crop ? `Cropped to ${Math.round(E.crop.w)} × ${Math.round(E.crop.h)}. Ctrl+Z undoes it.` : "Showing the whole image."); }
function cancelCrop() { E.crop = E.cropWas || null; E.draft = null; E.tool = "select"; renderAll(); }
function del() { const sel = selected(); if (!sel.length) return; checkpoint(); E.objs = E.objs.filter((o) => !E.sel.has(o.id)); E.sel.clear(); renderAll(); }
function dup() { const sel = selected(); if (!sel.length) return; checkpoint(); const copies = sel.map((o) => { const c = JSON.parse(JSON.stringify(o)); c.id = E.next++; translate(c, o, 16, 16); return c; }); E.objs.push(...copies); E.sel = new Set(copies.map((c) => c.id)); renderAll(); }
function arrange(dir) { const sel = selected(); if (!sel.length) return; checkpoint(); for (const o of dir > 0 ? [...sel].reverse() : sel) { const i = E.objs.indexOf(o), j = Math.max(0, Math.min(E.objs.length - 1, i + dir)); E.objs.splice(i, 1); E.objs.splice(j, 0, o); } renderAll(); }
function nudge(dx, dy) { const sel = selected(); if (!sel.length) return; if (!E.nudging) { checkpoint(); E.nudging = true; } clearTimeout(E.nt); E.nt = setTimeout(() => { E.nudging = false; }, 600); sel.forEach((o) => translate(o, JSON.parse(JSON.stringify(o)), dx, dy)); render(); renderCtx(); }
function setZoom(z) { E.zoom = z === "fit" ? "fit" : Math.max(0.1, Math.min(8, z)); render(); }
function stepZoom(dir) { const z = E.z, list = dir > 0 ? ZOOMS.filter((v) => v > z + 0.001) : ZOOMS.filter((v) => v < z - 0.001).reverse(); setZoom(list[0] ?? z); }
function say(text) {
  clearTimeout(toastTimer); $(".toastmsg", scene)?.remove();
  const t = document.createElement("div"); t.className = "toastmsg"; t.setAttribute("role", "status");
  t.innerHTML = `${ic("check")}<span>${esc(text)}</span>`; scene.appendChild(t);
  toastTimer = setTimeout(() => t.remove(), 4000);
}
function openMenu(btn, items) {
  closeMenu();
  menu = document.createElement("div"); menu.className = "menu"; menu.setAttribute("role", "menu");
  menu.innerHTML = items.map((it) => it === "-" ? "<hr>" : `<button type="button" role="menuitem" data-mi="${it.k}">${ic(it.icon || "check", it.icon ? "" : ' style="visibility:hidden"')}<span>${esc(it.label)}</span><small>${esc(it.keys || "")}</small></button>`).join("");
  document.body.appendChild(menu);
  const r = btn.getBoundingClientRect(), mr = menu.getBoundingClientRect();
  Object.assign(menu.style, { left: Math.max(8, Math.min(r.right - mr.width, innerWidth - mr.width - 8)) + "px", top: Math.min(r.bottom + 4, innerHeight - mr.height - 8) + "px" });
  const own = menu;
  X.menu.opened(own, btn, () => { if (menu === own) { closeMenu(); if (btn.isConnected) btn.focus(); } });
  menu.querySelector("button").focus();
  menu.addEventListener("click", (e) => { const b = e.target.closest("[data-mi]"); if (!b) return; const it = items.find((i) => i.k === b.dataset.mi); closeMenu(); btn.focus(); it.run(); });
  menu.addEventListener("keydown", (e) => { const bs = $$("button", menu), i = bs.indexOf(document.activeElement); if (e.key === "ArrowDown") { e.preventDefault(); bs[(i + 1) % bs.length].focus(); } else if (e.key === "ArrowUp") { e.preventDefault(); bs[(i - 1 + bs.length) % bs.length].focus(); } else if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); e.stopPropagation(); closeMenu(); btn.focus(); } });
}
function closeMenu() { if (menu) X.menu.closed(menu); menu?.remove(); menu = null; }
function cmd(c, btn) {
  if (c === "undo") undo(); else if (c === "redo") redo();
  else if (c === "zoomin") stepZoom(1); else if (c === "zoomout") stepZoom(-1);
  else if (c === "zoommenu") openMenu(btn, [{ k: "fit", label: "Fit to window", keys: "Ctrl+0", run: () => setZoom("fit") }, ...[0.5, 1, 2].map((z) => ({ k: "z" + z, label: z * 100 + "%", keys: z === 1 ? "Ctrl+1" : "", run: () => setZoom(z) }))]);
  else if (c === "copy") { if (E.editing != null) commitText(); const v = vis(); say(`Copied the image, ${Math.round(v.w)} × ${Math.round(v.h)}.`); }
  else if (c === "savemenu") openMenu(btn, [
    { k: "lib", icon: "library", label: "Save to Library", keys: "Ctrl+S", run: () => say("Saved to your Library. The original is kept too.") },
    { k: "file", icon: "save", label: "Save as file…", keys: "Ctrl+Shift+S", run: () => say("Opens the Windows Save dialog: PNG, JPG or PDF.") },
    { k: "pdf", icon: "doc", label: "Save as PDF…", keys: "", run: () => say("Opens the Windows Save dialog for a PDF.") }, "-",
    { k: "ocr", icon: "font", label: "Copy text from image", keys: "", run: () => say("Copied 38 words found in the image.") },
  ]);
  else if (c === "applycrop") applyCrop(); else if (c === "cancelcrop") cancelCrop();
  else if (c === "resetcrop") { E.draft = { x: 0, y: 0, w: E.W, h: E.H }; renderAll(); }
  else if (c === "dup") dup(); else if (c === "fwd") arrange(1); else if (c === "back") arrange(-1); else if (c === "del") del();
  else if (c === "stylepop") togglePop();
  else if (c === "close") closeQuick(true);
  else if (c === "quickmore") openMenu(btn, [
    { k: "line", icon: "line", label: "Line", keys: "L", run: () => setTool("line") },
    { k: "ellipse", icon: "ellipse", label: "Ellipse", keys: "E", run: () => setTool("ellipse") },
    { k: "dropper", icon: "dropper", label: "Pick a colour from the image", keys: "I", run: () => setTool("dropper") }, "-",
    { k: "ocr", icon: "font", label: "Copy text from image", run: () => say("Copied 38 words found in the image.") },
    { k: "fit", icon: "fit", label: "Fit to window", keys: "Ctrl+0", run: () => setZoom("fit") },
    { k: "full", icon: "open", label: "Open in the full editor", run: () => { const back = E.back; E.quick = false; frame(); E.back = back; renderAll(); requestAnimationFrame(render); } },
  ]);
}
let discardArmed = false;
function closeQuick(force) {
  if (!force && E.undo.length && !discardArmed) { discardArmed = true; say("Press Esc again to close without saving your marks."); setTimeout(() => { discardArmed = false; }, 4000); return; }
  discardArmed = false;
  X.go(E.back || "panel");
}
function bind() {
  const cv = $("#edCv");
  cv.addEventListener("pointerdown", down);
  // A new or open text label keeps the keyboard: the canvas must not take focus on the same click.
  cv.addEventListener("mousedown", (e) => { if (E.editing != null && !e.target.closest(".tobj")) e.preventDefault(); });
  cv.addEventListener("pointermove", move);
  cv.addEventListener("pointerup", up);
  cv.addEventListener("pointercancel", up);
  cv.addEventListener("dblclick", dbl);
  if (sceneBound) return;
  sceneBound = true;
  // The colour and size card closes on any press outside it, and that press still draws or
  // picks a tool. Pressing its own button again closes it.
  scene.addEventListener("pointerdown", (e) => {
    const pop = $("#qkPop");
    if (!pop || pop.hidden || pop.contains(e.target) || e.target.closest(".qcolor")) return;
    // Hide it without redrawing the bar, so the button under the press still gets its click.
    pop.hidden = true;
    $(".qcolor", scene)?.setAttribute("aria-expanded", "false");
  }, true);
  scene.addEventListener("click", (e) => {
    if (menu && !menu.contains(e.target) && !e.target.closest("[data-cmd]")) closeMenu();
    const t = e.target.closest("[data-tool]"); if (t) { setTool(t.dataset.tool); return; }
    const c = e.target.closest("[data-cmd]"); if (c) { cmd(c.dataset.cmd, c); return; }
    const sw = e.target.closest("[data-color]"); if (sw) { applyColor(sw.dataset.color); return; }
    const w = e.target.closest("[data-width]"); if (w) { E.width = +w.dataset.width; const sel = selected(); if (sel.length) { checkpoint(); sel.forEach((o) => { if (o.width != null) o.width = E.width; }); } renderAll(); return; }
    const r = e.target.closest("[data-ratio]"); if (r) { E.ratio = +r.dataset.ratio; if (E.draft && E.ratio) { E.draft.h = Math.min(E.H - E.draft.y, E.draft.w / E.ratio); E.draft.w = E.draft.h * E.ratio; } renderAll(); return; }
    const hs = e.target.closest("[data-hide]"); if (hs) { E.hideStyle = hs.dataset.hide; const sel = selected().filter((o) => o.t === "hide"); if (sel.length) { checkpoint(); sel.forEach((o) => { o.style = E.hideStyle; }); } renderAll(); return; }
    if (e.target.closest("[data-bold]")) { const sel = selected().filter((o) => o.t === "text"); if (sel.length) { checkpoint(); const v = !sel[0].bold; sel.forEach((o) => { o.bold = v; }); E.bold = v; } else E.bold = !E.bold; renderAll(); return; }
    if (e.target.closest("[data-bg]")) { const sel = selected().filter((o) => o.t === "text"); if (sel.length) { checkpoint(); const v = !sel[0].bg; sel.forEach((o) => { o.bg = v; }); E.bg = v; } else E.bg = !E.bg; renderAll(); return; }
  });
  scene.addEventListener("input", (e) => {
    if (e.target.matches("[data-colorpick]")) { E.color = e.target.value; const sel = selected(); if (sel.length) { if (!E.picking) { checkpoint(); E.picking = true; } sel.forEach((o) => { if (o.t !== "hide") o.color = E.color; }); } render(); }
    else if (e.target.matches("[data-tsize]")) { const v = Math.max(10, Math.min(200, +e.target.value || 10)); const sel = selected().filter((o) => o.t === "text"); if (sel.length) { checkpoint(); sel.forEach((o) => { o.size = v; }); } E.size = v; render(); }
    else if (e.target.matches("[data-geo]")) { const o = selected()[0]; if (!o) return; checkpoint(); const b = bbox(o), v = +e.target.value, k = e.target.dataset.geo; if (k === "X") translate(o, JSON.parse(JSON.stringify(o)), v - b.x, 0); else if (k === "Y") translate(o, JSON.parse(JSON.stringify(o)), 0, v - b.y); else if (RECT.has(o.t)) o[k === "W" ? "w" : "h"] = Math.max(2, v); render(); }
    else if (e.target.closest?.(".tobj")) renderHl();
  });
  scene.addEventListener("change", (e) => { if (e.target.matches("[data-colorpick]")) { E.picking = false; renderCtx(); } });
}

/* ---------- keys ---------- */
function keys(e) {
  const ctrl = e.ctrlKey || e.metaKey, t = e.target;
  if (menu) return;
  if (E.editing != null) {
    if (e.key === "Escape" || (ctrl && e.key === "Enter")) { e.preventDefault(); const id = E.editing; commitText(); E.sel = byId(id) ? new Set([id]) : new Set(); renderAll(); $("#edCv").focus(); }
    else if (ctrl && (e.key === "b" || e.key === "B")) { e.preventDefault(); const o = byId(E.editing); o.bold = !o.bold; render(); renderCtx(); }
    return;
  }
  if (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) { if (e.key === "Escape") { t.blur(); $("#edCv").focus(); } return; }
  if (ctrl && (e.key === "z" || e.key === "Z")) { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (ctrl && (e.key === "y" || e.key === "Y")) { e.preventDefault(); redo(); return; }
  if (ctrl && (e.key === "d" || e.key === "D")) { e.preventDefault(); dup(); return; }
  if (ctrl && (e.key === "a" || e.key === "A")) { e.preventDefault(); E.tool = "select"; E.sel = new Set(E.objs.map((o) => o.id)); renderAll(); return; }
  if (ctrl && (e.key === "c" || e.key === "C")) { e.preventDefault(); cmd("copy"); return; }
  if (ctrl && (e.key === "s" || e.key === "S")) { e.preventDefault(); say(e.shiftKey ? "Opens the Windows Save dialog: PNG, JPG or PDF." : "Saved to your Library. The original is kept too."); return; }
  if (ctrl && e.key === "0") { e.preventDefault(); setZoom("fit"); return; }
  if (ctrl && e.key === "1") { e.preventDefault(); setZoom(1); return; }
  if (ctrl && (e.key === "=" || e.key === "+")) { e.preventDefault(); stepZoom(1); return; }
  if (ctrl && e.key === "-") { e.preventDefault(); stepZoom(-1); return; }
  if (t.closest?.(".edbar,.rail,.ctx,.qbar,.qpop") && (e.key === "Enter" || e.key === " ")) return;
  if (E.tool === "crop") { if (e.key === "Enter") { e.preventDefault(); applyCrop(); } else if (e.key === "Escape") { e.preventDefault(); cancelCrop(); } return; }
  if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); del(); return; }
  if (e.key === "Escape") {
    e.preventDefault();
    if (E.quick && !$("#qkPop").hidden) { togglePop(false); return; }
    if (E.sel.size) E.sel.clear(); else if (E.quick) { closeQuick(false); return; } else E.tool = "select";
    renderAll(); return;
  }
  if (e.key === "Enter") { const s = selected(); if (s.length === 1 && s[0].t === "text") { e.preventDefault(); editText(s[0], true); } return; }
  if (e.key.startsWith("Arrow") && E.sel.size) { e.preventDefault(); const st = e.shiftKey ? 10 : 1; nudge(e.key === "ArrowLeft" ? -st : e.key === "ArrowRight" ? st : 0, e.key === "ArrowUp" ? -st : e.key === "ArrowDown" ? st : 0); return; }
  if (e.key === "Tab" && E.objs.length && t.closest?.("#edCv")) { e.preventDefault(); const cur = selected()[0], i = cur ? E.objs.indexOf(cur) : -1, n = E.objs[(i + (e.shiftKey ? -1 : 1) + E.objs.length) % E.objs.length]; E.sel = new Set([n.id]); renderCtx(); renderHl(); announce(); return; }
  if (e.key === "]") { arrange(1); return; } if (e.key === "[") { arrange(-1); return; }
  if (!ctrl && !e.altKey && e.key.length === 1) { const tool = TOOLS.find((x) => x !== "-" && x.key === e.key.toUpperCase()); if (tool) { e.preventDefault(); setTool(tool.k); } }
}

$("#edReset").addEventListener("click", () => { seed(); E.zoom = "fit"; renderAll(); });
window.SN_SCREENS.editor = {
  enter(arg = {}) {
    const quick = !!arg.quick;
    E.quick = quick; E.back = arg.back || null;
    if (!E.built || E.builtQuick !== quick) frame();
    if (arg.img || !E.src) { loadImage(arg.img || "dash"); seed(); }
    if (quick) { E.objs = []; E.undo = []; E.redo = []; E.sel.clear(); E.tool = "pen"; E.next = 1; }
    E.zoom = "fit";
    renderAll();
    $("#edCv").focus({ preventScroll: true });
    requestAnimationFrame(render);
  },
  leave() { if (E.editing != null) commitText(); closeMenu(); $(".toastmsg", scene)?.remove(); const pop = $("#qkPop"); if (pop) pop.hidden = true; },
  keys,
  resize() { if (E.built) { render(); if (E.quick) placePop(); } },
  state: E,
};
}
