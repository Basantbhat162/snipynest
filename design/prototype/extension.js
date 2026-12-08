// Browser extension popup: three big actions, a "More" area, plain-word states with a way forward.
// The page behind it is synthetic and deliberately hard: a sticky header, a moving 3D canvas,
// reveal-on-scroll sections and a floating chat button, the things that break capture today.
{
const X = window.SN_SHARED;
const { $, $$, esc, ic } = X;
const scene = $("#extensionScene");
const P = { built: false, open: false, state: "ready", allowed: false, freeze: true, timer: 0, raf: 0, pick: null, toast: 0 };
const reduce = matchMedia("(prefers-reduced-motion: reduce)");

function frame() {
  scene.innerHTML = `
  <section class="browser" aria-label="Browser window">
    <div class="btabs"><div class="btab"><span class="fav"></span><span>Northwind · Ship faster</span></div></div>
    <div class="btools">
      <button class="bbtn" type="button" aria-label="Back">${ic("up", ' style="transform:rotate(-90deg)"')}</button>
      <button class="bbtn" type="button" aria-label="Reload">${ic("refresh")}</button>
      <div class="url" aria-label="Address">northwind.example/launch</div>
      <button class="bbtn" type="button" id="xBtn" aria-label="SnipyNest" aria-haspopup="dialog" aria-expanded="false" title="SnipyNest (Alt+Shift+S)"><span class="logo">${X.I.snip}</span><span class="dot" id="xDot"></span></button>
      <button class="bbtn" type="button" aria-label="Browser menu">${ic("more")}</button>
    </div>
    <div class="site" id="site" tabindex="-1">
      <div class="navbar"><b>Northwind</b><a href="#extension">Product</a><a href="#extension">Pricing</a><a href="#extension">Docs</a><a href="#extension">Sign in</a></div>
      <div class="hero" data-el>
        <div><h1>Ship every order on time.</h1><p>Live tracking, carrier rates and returns in one place. Built for teams that move fast.</p><span class="cta">Start free</span></div>
        <div class="scene3d" data-el><canvas id="cube" width="480" height="360" aria-label="Rotating 3D model"></canvas></div>
      </div>
      ${["Track every parcel", "Compare carriers", "Returns without email"].map((h, i) => `<div class="band reveal" data-el><h2>${h}</h2><div class="feat">${[0, 1, 2].map((k) => `<div><b>${["Live map", "Rates", "Labels", "Alerts", "Insights", "Teams", "Portal", "Refunds", "Reports"][i * 3 + k]}</b>Updated every minute, with the details your team needs.</div>`).join("")}</div></div>`).join("")}
      <div class="band" data-el><h2>Loved by 4,000 teams</h2><p style="margin:0;color:#4a5563">“We stopped chasing carriers. Everything is in one place.”</p></div>
      <span class="chat" aria-hidden="true"></span>
    </div>
    <div class="xpop" id="xPop" role="dialog" aria-label="SnipyNest" hidden></div>
  </section>
  <div class="taskbar plain"><span class="clock">3:42 PM</span></div>`;
  P.built = true;
  const site = $("#site");
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) e.target.classList.add("in"); }), { root: site, threshold: 0.2 });
  $$(".reveal", site).forEach((el) => io.observe(el));
}

/* ---------- 3D canvas, cheap: 12 edges per frame ---------- */
function spin() {
  const cv = $("#cube"); if (!cv) return;
  const g = cv.getContext("2d"), V = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
  const Ed = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];
  const draw = (t) => {
    const a = t / 1600, b = t / 2300;
    g.fillStyle = "#0c1a33"; g.fillRect(0, 0, 480, 360);
    const pr = V.map(([x, y, z]) => { let X1 = x * Math.cos(a) - z * Math.sin(a), Z1 = x * Math.sin(a) + z * Math.cos(a); let Y1 = y * Math.cos(b) - Z1 * Math.sin(b); Z1 = y * Math.sin(b) + Z1 * Math.cos(b); const s = 110 / (Z1 + 3.2); return [240 + X1 * s * 1.6, 180 + Y1 * s * 1.6]; });
    g.strokeStyle = "#7fb0ff"; g.lineWidth = 2; g.beginPath();
    for (const [i, j] of Ed) { g.moveTo(...pr[i]); g.lineTo(...pr[j]); }
    g.stroke();
  };
  cancelAnimationFrame(P.raf);
  if (reduce.matches) { draw(900); return; }
  const loop = (t) => { draw(t); P.raf = requestAnimationFrame(loop); };
  P.raf = requestAnimationFrame(loop);
}

/* ---------- popup ---------- */
const head = (sub, off) => `<header><span class="logo" aria-hidden="true">${X.I.snip}</span><div><b>SnipyNest</b><small><i class="${off ? "off" : ""}"></i>${sub}</small></div><button class="ib" type="button" data-x="close" aria-label="Close" title="Close (Esc)">${ic("close")}</button></header>`;
const action = (k, icon, title, sub, key, primary) => `<button class="xact${primary ? " primary" : ""}" type="button" data-x="${k}"><span class="xt" aria-hidden="true">${X.I[icon]}</span><span><b>${title}</b><small>${sub}</small></span>${key ? `<kbd>${key}</kbd>` : ""}</button>`;
function body() {
  const s = P.state;
  if (s === "ready" || s === "offline") return head(s === "offline" ? "Desktop app closed · saves to Downloads" : "Connected to SnipyNest", s === "offline") + `
    <div class="xacts">
      ${action("visible", "monitor", "Visible area", "What you see now", "V", false)}
      ${action("full", "page", "Full page", "Top to bottom, in one image", "F", true)}
      ${action("pdf", "doc", "Full page as PDF", "Selectable text, A4 pages", "P", false)}
    </div>
    <details class="xmore" ${P.more ? "open" : ""}><summary>More ways to capture ${ic("down")}</summary>
      <div class="row2"><button type="button" data-x="area">${ic("crop")}Area</button><button type="button" data-x="element">${ic("select")}Element</button><button type="button" data-x="delay">${ic("clock")}In 3 seconds</button></div>
      <label class="opt"><span>Pause animations<small>Moving parts are captured still and complete.</small></span><span class="tgl"><input type="checkbox" data-x="freeze" ${P.freeze ? "checked" : ""} aria-label="Pause animations"></span></label>
    </details>
    ${s === "offline" ? `<div class="xbody" style="padding-top:8px"><div class="note">${ic("info")}<span>Open SnipyNest to send captures straight to your clipboard history. Until then they’re saved as files.</span></div><div class="btns"><button class="btn" type="button" data-x="launch">${ic("open")}Open SnipyNest</button></div></div>` : ""}
    <div class="xfoot"><span>Captures go to your clipboard and Library.</span><button class="ib" type="button" data-x="settings" aria-label="Extension settings" title="Extension settings">${ic("settings")}</button></div>`;
  if (s === "first") return head("Connected to SnipyNest") + `<div class="xbody">
    <h3>Capture whole pages exactly</h3>
    <p>For the best full-page result, Chrome lets SnipyNest render the page in one go. While it works, Chrome shows a bar saying SnipyNest “started debugging this browser”. It closes by itself when the capture ends.</p>
    <div class="note">${ic("shield")}<span>SnipyNest only reads the page you capture, only while capturing. Nothing leaves your computer.</span></div>
    <div class="btns"><button class="btn primary" type="button" data-x="allow">Allow and capture</button><button class="btn" type="button" data-x="slow">Use the slower way</button></div></div>`;
  if (s === "busy") return head("Capturing this page") + `<div class="xbody">
    <div class="bar" aria-hidden="true"><i id="xBar"></i></div>
    <ul class="steps" id="xSteps" aria-live="polite">${STEPS.map((t) => `<li>${ic("check")}${t}</li>`).join("")}</ul>
    <div class="btns"><button class="btn" type="button" data-x="cancel">Cancel</button></div></div>`;
  if (s === "done") return head("Copied to your clipboard") + `<div class="xbody">
    <div class="xthumb" aria-label="Preview of the captured page">${thumb()}</div>
    <p>Full page · 1,440 × 4,812 px · 1.8 MB. It’s in your Library too.</p>
    <div class="btns"><button class="btn primary" type="button" data-x="edit">${ic("edit")}Edit</button><button class="btn" type="button" data-x="png">${ic("save")}Save PNG</button><button class="btn" type="button" data-x="savepdf">${ic("doc")}PDF</button></div></div>
    <div class="xfoot"><span>Not right? </span><button class="btn" type="button" data-x="back">Capture again</button></div>`;
  if (s === "blocked") return head("Can’t capture this page", true) + `<div class="xbody">
    <h3>Browsers protect this page</h3>
    <p>Settings pages, the extension store and new tabs can’t be captured by any extension.</p>
    <div class="btns"><button class="btn primary" type="button" data-x="snip">${ic("snip")}Use Screen snip instead</button></div>
    <p style="margin:10px 0 0;font-size:12px">Screen snip works on anything on your screen: Ctrl+Shift+S.</p></div>`;
}
const STEPS = ["Loading every image", "Pausing animations", "Rendering 4,812 px", "Copying"];
function thumb() {
  const W = 156, H = 186, s = W / 1440;
  const block = (y, h, bg, inner = "") => `<div style="position:absolute;left:0;top:${y * s}px;width:${W}px;height:${h * s}px;background:${bg}">${inner}</div>`;
  let h = block(0, 56, "#fff", `<div style="position:absolute;left:6px;top:3px;width:30px;height:4px;background:#16181d;border-radius:2px"></div>`) + block(56, 420, "#fff", `<div style="position:absolute;left:6px;top:14px;width:60px;height:8px;background:#0c1a33;border-radius:2px"></div><div style="position:absolute;left:6px;top:26px;width:70px;height:3px;background:#9aa3ae"></div><div style="position:absolute;right:6px;top:6px;width:66px;height:50px;background:#0c1a33;border-radius:4px"></div>`);
  for (let i = 0; i < 9; i++) h += block(476 + i * 480, 470, i % 2 ? "#f5f7fa" : "#fff", `<div style="position:absolute;left:6px;top:6px;width:50px;height:5px;background:#0c1a33;border-radius:2px"></div>${[0, 1, 2].map((k) => `<div style="position:absolute;left:${6 + k * 49}px;top:16px;width:45px;height:22px;background:#e9edf2;border-radius:3px"></div>`).join("")}`);
  return `<div style="width:${W}px;height:${H}px"><div style="width:${W}px">${h}</div></div>`;
}
function draw(focus = true) {
  const pop = $("#xPop"), btn = $("#xBtn");
  pop.hidden = !P.open; btn.setAttribute("aria-expanded", P.open);
  $("#xDot").classList.toggle("off", P.state === "offline" || P.state === "blocked");
  if (!P.open) return;
  pop.innerHTML = body();
  const r = btn.getBoundingClientRect(), host = pop.parentElement.getBoundingClientRect();
  pop.style.top = r.bottom - host.top + 6 + "px";
  pop.style.left = Math.max(8, Math.min(r.right - host.left - pop.offsetWidth + 8, host.width - pop.offsetWidth - 8)) + "px";
  if (focus) (pop.querySelector(".xact.primary") || pop.querySelector(".btn.primary") || pop.querySelector(".xbody .btn") || pop.querySelector("button") || pop).focus({ preventScroll: true });
}
function openPop(state) { if (state) P.state = state; P.open = true; draw(); }
function closePop() { P.open = false; clearInterval(P.timer); draw(); $("#xBtn").focus({ preventScroll: true }); }
function run(kind) {
  if (kind === "full" && !P.allowed && P.state !== "first") { P.state = "first"; draw(); return; }
  P.state = "busy"; draw();
  let step = 0;
  const tick = () => {
    const li = $$("#xSteps li");
    li.forEach((el, i) => { el.className = i < step ? "done" : i === step ? "now" : ""; });
    const bar = $("#xBar"); if (bar) bar.style.width = Math.min(100, (step / STEPS.length) * 100) + "%";
    if (step >= STEPS.length) { clearInterval(P.timer); P.state = "done"; draw(); }
    step++;
  };
  tick(); clearInterval(P.timer); P.timer = setInterval(tick, reduce.matches ? 300 : 450);
}
function say(text) {
  clearTimeout(P.toast); $(".toastmsg", scene)?.remove();
  const t = document.createElement("div"); t.className = "toastmsg"; t.setAttribute("role", "status");
  t.innerHTML = `${ic("check")}<span>${esc(text)}</span>`; scene.appendChild(t);
  P.toast = setTimeout(() => t.remove(), 4000);
}

/* ---------- Area and Element on the page ---------- */
function startPick(mode) {
  P.open = false; draw(false);
  const site = $("#site"), host = site.parentElement;
  const layer = document.createElement("div"); layer.className = "pagepick"; layer.id = "xPick";
  const top = site.offsetTop;
  layer.style.top = top + "px";
  layer.innerHTML = `<div class="hint" role="status">${ic(mode === "area" ? "crop" : "select")}<span>${mode === "area" ? "Drag over the part you want, or press Enter for what you see." : "Point at a part of the page, then click. Enter captures the whole page."}</span><kbd>Esc</kbd></div><div class="box" hidden></div>`;
  host.appendChild(layer);
  P.pick = { mode, layer, start: null };
  const box = $(".box", layer);
  const local = (e) => { const r = layer.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const put = (x, y, w, h) => { box.hidden = false; Object.assign(box.style, { left: x + "px", top: y + "px", width: w + "px", height: h + "px" }); };
  layer.addEventListener("pointermove", (e) => {
    if (mode === "element") {
      layer.style.pointerEvents = "none"; const el = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-el]"); layer.style.pointerEvents = "";
      if (!el) { box.hidden = true; P.pick.el = null; return; }
      const r = el.getBoundingClientRect(), lr = layer.getBoundingClientRect(); P.pick.el = el; put(r.left - lr.left, r.top - lr.top, r.width, r.height);
    } else if (P.pick.start) { const [x, y] = local(e), [sx, sy] = P.pick.start; put(Math.min(x, sx), Math.min(y, sy), Math.abs(x - sx), Math.abs(y - sy)); }
  });
  layer.addEventListener("pointerdown", (e) => { if (mode === "area") { P.pick.start = local(e); layer.setPointerCapture(e.pointerId); } });
  layer.addEventListener("pointerup", () => {
    if (mode === "area" && (box.hidden || box.offsetWidth < 8 || box.offsetHeight < 8)) { P.pick.start = null; box.hidden = true; return; }
    if (mode === "element" && !P.pick.el) return;
    endPick(); P.state = "done"; P.open = true; draw();
  });
  layer.addEventListener("wheel", (e) => { site.scrollTop += e.deltaY; }, { passive: true });
}
function endPick() { P.pick?.layer.remove(); P.pick = null; }

/* ---------- events ---------- */
scene.addEventListener("click", (e) => {
  if (e.target.closest("#xBtn")) { P.open ? closePop() : openPop(P.state === "done" || P.state === "busy" ? "ready" : P.state); return; }
  const b = e.target.closest("[data-x]");
  if (!b) { if (P.open && !e.target.closest("#xPop")) closePop(); return; }
  const k = b.dataset.x;
  if (k === "close") closePop();
  else if (k === "visible" || k === "full" || k === "pdf") run(k);
  else if (k === "allow") { P.allowed = true; run("full"); }
  else if (k === "slow") { P.allowed = true; run("full"); say("Using scroll and stitch. Allow the one-go render any time in the extension settings."); }
  else if (k === "cancel") { clearInterval(P.timer); P.state = "ready"; draw(); say("Capture cancelled. The page is back as it was."); }
  else if (k === "area" || k === "element") startPick(k);
  else if (k === "delay") { closePop(); let n = 3; say(`Capturing in ${n}…`); const t = setInterval(() => { n--; if (n > 0) say(`Capturing in ${n}…`); else { clearInterval(t); $(".toastmsg", scene)?.remove(); P.state = "done"; openPop(); } }, 1000); }
  else if (k === "back") { P.state = "ready"; draw(); }
  else if (k === "edit") { closePop(); X.go("editor", { img: "dash" }); }
  else if (k === "png" || k === "savepdf") say(k === "png" ? "Saved northwind-launch.png to Downloads." : "Saved northwind-launch.pdf to Downloads.");
  else if (k === "launch") { P.state = "ready"; draw(); say("SnipyNest is open. Captures go to your clipboard again."); }
  else if (k === "snip") { closePop(); X.go("snip"); }
  else if (k === "settings") say("Opens the extension settings page.");
});
scene.addEventListener("change", (e) => { if (e.target.matches('[data-x="freeze"]')) P.freeze = e.target.checked; });
scene.addEventListener("toggle", (e) => { if (e.target.matches(".xmore")) P.more = e.target.open; }, true);

function keys(e) {
  if (P.pick) {
    if (e.key === "Escape") { e.preventDefault(); endPick(); openPop(); }
    else if (e.key === "Enter") { e.preventDefault(); endPick(); P.state = "done"; P.open = true; draw(); }
    return;
  }
  if (e.altKey && e.shiftKey && (e.key === "S" || e.key === "s")) { e.preventDefault(); P.open ? closePop() : openPop(); return; }
  if (!P.open) return;
  const pop = $("#xPop");
  if (e.key === "Escape") { e.preventDefault(); closePop(); return; }
  if (e.key === "Tab") {
    const f = $$("button, input, summary", pop).filter((x) => x.offsetParent);
    const i = f.indexOf(document.activeElement);
    e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    return;
  }
  if ((P.state === "ready" || P.state === "offline") && !e.ctrlKey && !e.altKey && !/^(INPUT|SUMMARY)$/.test(e.target.tagName)) {
    const k = { v: "visible", f: "full", p: "pdf" }[e.key.toLowerCase()];
    if (k) { e.preventDefault(); run(k); }
  }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    const f = $$(".xact, .xmore summary, .row2 button", pop).filter((x) => x.offsetParent), i = f.indexOf(document.activeElement);
    if (i >= 0) { e.preventDefault(); f[(i + (e.key === "ArrowDown" ? 1 : -1) + f.length) % f.length].focus(); }
  }
}

$("#extState").addEventListener("change", (e) => { const v = e.target.value; P.allowed = v !== "first"; if (v === "busy") { P.open = true; P.state = "ready"; P.allowed = true; run("full"); } else openPop(v === "first" ? "ready" : v); });
window.SN_SCREENS.extension = {
  enter() { if (!P.built) frame(); spin(); const v = $("#extState").value; P.allowed = v !== "first"; openPop(v === "busy" || v === "first" ? "ready" : v); if (v === "busy") run("full"); },
  leave() { cancelAnimationFrame(P.raf); clearInterval(P.timer); endPick(); $(".toastmsg", scene)?.remove(); },
  keys,
  resize() { if (P.open) draw(false); },
  state: P,
};
}
