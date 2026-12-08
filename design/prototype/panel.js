// Side panel: the Library docked to the left or right edge of the screen, the way the old
// History sidebar was, but designed for that shape: one column, compact rows, a preview that
// slides over the list, and the full Library window one click away.
{
const X = window.SN_SHARED;
const { $, $$, esc, ic, shotOf, ago, detail, oneLine, APP } = X;
const scene = $("#panelScene");
const FILTERS = [["all", "All"], ["pinned", "Pinned"], ["image", "Images"], ["text", "Text"], ["link", "Links"], ["file", "Files"]];
const P = { built: false, open: false, side: "right", keep: false, room: false, width: 380, filter: "all", q: "", list: [], shown: 0, active: 0, anchor: 0, checked: new Set(), state: "working", paused: false, preview: null, trash: [], undo: null };
const CHUNK = 30, MIN_W = 320, DEFAULT_W = 380;
let menu = null, copiedTimer = 0, searchTimer = 0;

const icon = (c) => c.k === "link" ? "link" : c.k === "file" ? "doc" : c.k === "code" ? "code" : c.k === "table" ? "table" : APP[c.app] || "note";
function group(m) {
  if (m < 15 * 60) return "Today";
  if (m < 39 * 60) return "Yesterday";
  if (m < 7 * 24 * 60) return "This week";
  if (m < 30 * 24 * 60) return "This month";
  return "Older";
}
function matches(c) {
  const f = P.filter;
  if (f === "pinned" && !c.pinned) return false;
  if (f === "text" && !["text", "code", "table"].includes(c.k)) return false;
  if (f === "image" && c.k !== "image") return false;
  if (f === "link" && c.k !== "link") return false;
  if (f === "file" && c.k !== "file") return false;
  if (!P.q) return true;
  const q = P.q.toLowerCase();
  return (c.text || "").toLowerCase().includes(q) || c.app.toLowerCase().includes(q) || (c.k === "image" && "screenshot image".includes(q));
}
function hl(s, q) { const i = s.toLowerCase().indexOf(q.toLowerCase()); if (i < 0) return esc(s); const st = Math.max(0, i - 30); return (st ? "…" : "") + esc(s.slice(st, i)) + "<mark>" + esc(s.slice(i, i + q.length)) + "</mark>" + esc(s.slice(i + q.length)); }

/* ---------- desktop ---------- */
function frame() {
  scene.innerHTML = `
  <section class="dwin" aria-label="Word: Design review notes">
    <div class="wtitle"><span>Design review notes · Word</span><i aria-hidden="true">&#xE921;</i><i aria-hidden="true">&#xE922;</i><i aria-hidden="true">&#xE8BB;</i></div>
    <div class="doc" tabindex="0" aria-label="Document">
      <h1>Design review notes</h1>
      <p class="by">Ana Kulkarni · 8 December</p>
      <p>The clipboard popup opens at the text cursor. The Library can also sit along the edge of the screen while you work, so you can drag screenshots and text into this document without switching windows.</p>
      <div class="ph">Drop a screenshot here</div>
      <p>Open questions: should the panel stay open while typing here, or hide when you click back into the document? Both are settings. Try them with the bar at the top.</p>
      <p>Next steps: check the panel on the portrait monitor, and at 125% and 150% scale.</p>
    </div>
  </section>
  <div class="taskbar"><button class="tbtn" id="panelBtn" type="button" aria-pressed="false">${ic("library")}SnipyNest <kbd>Ctrl+Shift+V</kbd></button><span class="clock">3:42 PM</span></div>`;
  P.built = true;
  $("#panelBtn").addEventListener("click", () => (P.open ? closePanel() : openPanel()));
  // A press anywhere outside the panel (the document, the desktop, the taskbar) hides it,
  // unless it is kept open. The taskbar button has its own toggle.
  scene.addEventListener("pointerdown", (e) => {
    if (!P.open || P.keep || e.button !== 0) return;
    if (e.target.closest("#spanel,#panelBtn,.menu")) return;
    closePanel(true);
  });
  bindDrop($(".doc", scene));
}
/* The sample document accepts clips dragged out of the panel, the way Word or Outlook would. */
function bindDrop(doc) {
  const ours = (e) => [...(e.dataTransfer?.types || [])].some((t) => t === "application/x-snipynest-clip" || t === "text/plain");
  let depth = 0;
  doc.addEventListener("dragenter", (e) => { if (!ours(e)) return; e.preventDefault(); depth++; doc.classList.add("dropping"); });
  doc.addEventListener("dragover", (e) => { if (!ours(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; });
  doc.addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; doc.classList.remove("dropping"); } });
  doc.addEventListener("drop", (e) => {
    e.preventDefault(); depth = 0; doc.classList.remove("dropping");
    const id = e.dataTransfer.getData("application/x-snipynest-clip");
    const c = X.clips().find((x) => x.id === id);
    const at = e.target.closest(".doc > *") || doc.lastElementChild;
    let node;
    if (c?.k === "image") {
      node = document.createElement("figure"); node.className = "dropped";
      node.innerHTML = `<img alt="${esc(oneLine(c))}" src="${shotOf(c.img)}"><figcaption>${esc(oneLine(c))}</figcaption>`;
    } else {
      node = document.createElement("p"); node.className = "dropped";
      node.textContent = c ? (c.k === "table" ? c.text.replace(/	/g, "  ") : c.text) : e.dataTransfer.getData("text/plain");
    }
    if (at?.classList.contains("ph")) at.replaceWith(node); else at.after(node);
    node.scrollIntoView({ block: "nearest" });
    if (P.open) note(c?.k === "image" ? "Image dropped into Word" : "Text dropped into Word");
  });
}
function layoutRoom() {
  const win = $(".dwin", scene); if (!win) return;
  const pushed = P.open && P.keep && P.room ? Math.min(P.width, scene.clientWidth - 16) + 16 : 24;
  win.style.left = P.side === "left" ? pushed + "px" : "24px";
  win.style.right = P.side === "right" ? pushed + "px" : "24px";
}

/* ---------- panel ---------- */
function openPanel() {
  let pn = $("#spanel");
  if (!pn) { pn = document.createElement("aside"); pn.id = "spanel"; pn.className = "spanel"; pn.setAttribute("aria-label", "SnipyNest Library"); scene.appendChild(pn); bindPanel(pn); }
  pn.classList.remove("out"); pn.classList.remove("in"); void pn.offsetWidth; pn.classList.add("in");
  P.open = true; P.preview = null;
  drawPanel();
  $("#panelBtn")?.setAttribute("aria-pressed", "true");
  layoutRoom();
  $("#pq")?.focus();
}
function closePanel(fromOutside) {
  const pn = $("#spanel"); if (!pn) return;
  closeMenu();
  P.open = false;
  $("#panelBtn")?.setAttribute("aria-pressed", "false");
  pn.classList.remove("in"); pn.classList.add("out");
  setTimeout(() => { if (!P.open) pn.remove(); }, 90);
  layoutRoom();
  if (!fromOutside) $("#panelBtn")?.focus();
}
function drawPanel() {
  const pn = $("#spanel"); if (!pn) return;
  pn.dataset.side = P.side;
  pn.style.setProperty("--pw", P.width + "px");
  P.preview = null;
  pn.innerHTML = `
    <div class="grip" role="separator" aria-orientation="vertical" aria-label="Panel width" aria-valuemin="${MIN_W}" aria-valuemax="600" aria-valuenow="${P.width}" tabindex="0" title="Drag to resize · double-click for the default width"></div>
    <div class="ph">
      <div class="search">${ic("search")}<input id="pq" type="search" placeholder="Search clips" aria-label="Search clips" autocomplete="off" value="${esc(P.q)}" aria-controls="pl"><button class="clear" type="button" data-act="clearq" aria-label="Clear search"${P.q ? "" : " hidden"}>${ic("close")}</button></div>
      <button class="ib snipb" type="button" data-act="snip" aria-label="New snip" title="New snip (Ctrl+Shift+S)">${ic("snip")}</button>
      <button class="ib" type="button" data-act="keep" aria-pressed="${P.keep}" aria-label="Keep open" title="${P.keep ? "Stays open while you work · click to hide when you click elsewhere" : "Hides when you click elsewhere · click to keep it open"}">${ic("pin")}</button>
      <button class="ib" type="button" data-act="more" aria-haspopup="menu" aria-label="More" title="More">${ic("more")}</button>
      <button class="ib" type="button" data-act="close" aria-label="Close" title="Close (Esc)">${ic("close")}</button>
    </div>
    <div class="chips" role="toolbar" aria-label="Show">${FILTERS.map(([k, l]) => `<button class="chip" type="button" data-f="${k}" aria-pressed="${P.filter === k}">${l}</button>`).join("")}</div>
    ${P.paused ? `<div class="pbanner" role="status">${ic("pause")}<span>Saving is paused. New copies aren’t kept.</span><button type="button" data-act="pause">Resume</button></div>` : ""}
    <div class="pl" id="pl" role="listbox" tabindex="0" aria-label="Clips" aria-multiselectable="true"></div>
    <div id="pfoot"></div>`;
  drawList(true);
}
function drawFoot() {
  const f = $("#pfoot"); if (!f) return;
  if (P.checked.size) {
    const n = P.checked.size;
    f.innerHTML = `<div class="psel" role="toolbar" aria-label="Selected clips"><b>${n} selected</b>
      <button class="ib" type="button" data-act="selcopy" aria-label="Copy text" title="Copy text (Ctrl+C)">${ic("copy")}</button>
      <button class="ib" type="button" data-act="selpin" aria-label="Pin" title="Pin (Ctrl+P)">${ic("pin")}</button>
      <button class="ib" type="button" data-act="seldel" aria-label="Delete" title="Delete (Del)">${ic("del")}</button>
      <button class="ib" type="button" data-act="selclear" aria-label="Clear selection" title="Clear selection (Esc)">${ic("close")}</button></div>`;
  } else {
    const n = P.list.length, noun = { all: "clips", pinned: "pinned", image: "images", text: "text clips", link: "links", file: "files" }[P.filter];
    const what = P.q ? `${n.toLocaleString("en-US")} found` : `${n.toLocaleString("en-US")} ${n === 1 && P.filter === "all" ? "clip" : noun}`;
    f.innerHTML = `<div class="pf"><i class="dot${P.paused ? " off" : ""}" aria-hidden="true"></i><span>${what} · ${P.paused ? "saving paused" : "saving copies"}</span><button class="lnk" type="button" data-act="window">Open as window ${ic("open")}</button></div>`;
  }
  $("#pl")?.classList.toggle("selecting", P.checked.size > 0);
}

/* ---------- list ---------- */
function drawList(reset) {
  const pl = $("#pl"); if (!pl) return;
  P.list = P.state === "empty" ? [] : X.clips().filter(matches).sort((a, b) => (P.filter === "all" ? (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) : 0) || a.m - b.m);
  if (reset) { P.active = 0; P.anchor = 0; pl.scrollTop = 0; }
  P.shown = 0; pl.innerHTML = "";
  if (!P.list.length) { pl.innerHTML = emptyHtml(); pl.removeAttribute("aria-activedescendant"); drawFoot(); return; }
  appendChunk();
  setActive(Math.min(P.active, P.list.length - 1), false);
  drawFoot();
}
function emptyHtml() {
  if (P.state === "empty") return `<div class="pempty"><h3>Nothing copied yet</h3><p>Copy text, a link or an image with Ctrl+C and it appears here.</p></div>`;
  if (P.q) return `<div class="pempty"><h3>No clips match “${esc(P.q)}”</h3><p>Search looks at the text and the app name.</p><button class="btn" type="button" data-act="clearq">Clear search</button></div>`;
  if (P.filter === "pinned") return `<div class="pempty"><h3>No pinned clips</h3><p>Pin a clip with Ctrl+P. Pinned clips stay at the top and are never cleared.</p></div>`;
  return `<div class="pempty"><h3>Nothing here yet</h3><p>Clips of this kind appear as soon as you copy one.</p></div>`;
}
function headOf(c) { return P.filter === "all" && c.pinned ? "Pinned" : group(c.m); }
function rowHtml(c, i) {
  const img = c.k === "image";
  const lead = img ? `<span class="lead"><span class="cb" aria-hidden="true">${X.I.check}</span><img alt="" decoding="async" src="${shotOf(c.img)}"${c.w / c.h > 4 || c.h / c.w > 4 ? ' style="object-fit:contain;background:var(--card)"' : ""}></span>` : `<span class="lead"><span class="cb" aria-hidden="true">${X.I.check}</span>${ic(icon(c))}</span>`;
  const cls = c.k === "code" ? "txt code one" : c.k === "link" ? "txt link one" : img || c.k === "file" ? "txt one" : "txt";
  const text = P.q ? hl(oneLine(c), P.q) : esc(oneLine(c));
  const meta = img ? `${detail(c)} · ${esc(c.app)} · ${ago(c.m)}` : `${esc(c.app)} · ${ago(c.m)}${c.k === "file" ? " · " + esc(c.size) : ""}`;
  const acts = `<span class="acts">${img ? `<button class="ib" type="button" tabindex="-1" data-ra="edit" aria-label="Edit" title="Edit (Ctrl+E)">${ic("edit")}</button>` : ""}<button class="ib" type="button" tabindex="-1" data-ra="copy" aria-label="Copy" title="Copy (Enter)">${ic("copy")}</button><button class="ib" type="button" tabindex="-1" data-ra="pin" aria-label="${c.pinned ? "Unpin" : "Pin"}" title="${c.pinned ? "Unpin" : "Pin"} (Ctrl+P)">${ic(c.pinned ? "unpin" : "pin")}</button><button class="ib" type="button" tabindex="-1" data-ra="more" aria-haspopup="menu" aria-label="More actions" title="More (Shift+F10)">${ic("more")}</button></span>`;
  return `<div class="pr${img ? " img" : ""}" role="option" id="po-${c.id}" data-i="${i}" aria-selected="${i === P.active}" aria-checked="${P.checked.has(c.id)}" title="${img ? "Click to copy · double-click to edit · drag into any app" : "Click to copy · drag into any app"}" draggable="true">${lead}<span class="body"><span class="${cls}">${text}</span><span class="meta">${meta}</span></span><span class="pinmark" aria-hidden="true">${c.pinned ? X.I.pin : ""}</span>${acts}</div>`;
}
function appendChunk() {
  const pl = $("#pl"); if (!pl || P.shown >= P.list.length) return;
  const from = P.shown, to = Math.min(P.list.length, from + CHUNK);
  let html = "", last = from ? headOf(P.list[from - 1]) : null;
  for (let i = from; i < to; i++) {
    const c = P.list[i], g = headOf(c);
    if (g !== last) { html += `<div class="pg" role="presentation">${g}</div>`; last = g; }
    html += rowHtml(c, i);
  }
  pl.insertAdjacentHTML("beforeend", html);
  P.shown = to;
}
function rowEl(i) { return $(`#pl [data-i="${i}"]`); }
function setActive(i, scroll = true) {
  if (!P.list.length) return;
  i = Math.max(0, Math.min(P.list.length - 1, i));
  while (i >= P.shown) appendChunk();
  rowEl(P.active)?.setAttribute("aria-selected", "false");
  P.active = i;
  const el = rowEl(i); if (!el) return;
  el.setAttribute("aria-selected", "true");
  $("#pl").setAttribute("aria-activedescendant", el.id);
  if (scroll) {
    const pl = $("#pl"), head = 28;
    const top = el.offsetTop, bottom = top + el.offsetHeight;
    if (top - head < pl.scrollTop) pl.scrollTop = Math.max(0, top - head - 4);
    else if (bottom > pl.scrollTop + pl.clientHeight) pl.scrollTop = bottom - pl.clientHeight + 4;
  }
}
const current = () => P.list[P.active];
function toggleCheck(i, range) {
  const c = P.list[i]; if (!c) return;
  if (range) { const [a, b] = [Math.min(P.anchor, i), Math.max(P.anchor, i)]; const on = !P.checked.has(c.id); for (let k = a; k <= b; k++) { const id = P.list[k].id; on ? P.checked.add(id) : P.checked.delete(id); rowEl(k)?.setAttribute("aria-checked", on); } }
  else { P.checked.has(c.id) ? P.checked.delete(c.id) : P.checked.add(c.id); rowEl(i)?.setAttribute("aria-checked", P.checked.has(c.id)); P.anchor = i; }
  drawFoot();
}
function clearChecks() { P.checked.clear(); $$("#pl .pr[aria-checked=true]").forEach((r) => r.setAttribute("aria-checked", "false")); drawFoot(); }

/* ---------- actions ---------- */
function note(text, undo) {
  clearTimeout(copiedTimer); $(".pcopied", scene)?.remove();
  const pn = $("#spanel"); if (!pn) return;
  const t = document.createElement("div"); t.className = "pcopied"; t.setAttribute("role", "status");
  t.innerHTML = `${ic(undo ? "del" : "check")}<span>${esc(text)}</span>${undo ? `<button type="button" data-act="undo">Undo</button>` : ""}`;
  pn.appendChild(t);
  P.undo = undo || null;
  copiedTimer = setTimeout(() => { t.remove(); P.undo = null; }, undo ? 6000 : 1600);
}
function copy(c) { if (!c) return; note(c.k === "image" ? "Image copied" : c.k === "file" ? "File copied" : "Copied"); }
function edit(c) { if (c?.k !== "image") return; X.go("editor", { img: c.img, quick: true, back: "panel" }); }
function togglePin(list) {
  const on = !list.every((c) => c.pinned);
  list.forEach((c) => { c.pinned = on; });
  drawPanel();
  note(on ? (list.length > 1 ? `Pinned ${list.length} clips` : "Pinned") : "Unpinned");
}
function remove(list) {
  if (!list.length) return;
  const all = X.clips(), kept = all.filter((c) => !list.includes(c));
  P.trash.push(...list); X.setClips(kept); P.checked.clear();
  const at = P.active;
  drawPanel(); setActive(Math.min(at, P.list.length - 1));
  note(list.length > 1 ? `Moved ${list.length} clips to Trash` : "Moved to Trash", () => {
    X.setClips(all); P.trash = P.trash.filter((c) => !list.includes(c)); drawPanel(); setActive(at); note("Restored");
  });
}
function openPreview(c) {
  if (!c) return;
  P.preview = c.id;
  $(".psheet", scene)?.remove();
  const pn = $("#spanel"), head = $(".ph", pn);
  const s = document.createElement("section"); s.className = "psheet"; s.setAttribute("aria-label", "Preview");
  s.style.top = head.offsetTop + head.offsetHeight + "px";
  const body = c.k === "image" ? `<div class="sb pic"><img alt="${esc(oneLine(c))}" src="${shotOf(c.img)}"></div>` : `<div class="sb${c.k === "code" ? " code" : ""}" tabindex="0">${esc(c.k === "table" ? c.text.replace(/\t/g, "    ") : c.text)}</div>`;
  s.innerHTML = `<div class="sh"><button class="ib" type="button" data-act="back" aria-label="Back to the list" title="Back (←)">${ic("down", ' style="rotate:90deg"')}</button><b>${esc(oneLine(c))}</b><button class="ib" type="button" data-ra="more" aria-label="More actions">${ic("more")}</button></div>
    ${body}
    <div class="sm"><span>From</span><b>${esc(c.app)}</b><span>Copied</span><b>${ago(c.m)} ago</b><span>Size</span><b>${detail(c)}</b>${c.pinned ? `<span>Pinned</span><b>Never cleared</b>` : ""}</div>
    <div class="sa"><button class="btn primary" type="button" data-ra="copy">${ic("copy")}Copy</button>${c.k === "image" ? `<button class="btn" type="button" data-ra="edit">${ic("edit")}Edit</button>` : ""}${c.k === "link" || c.k === "file" ? `<button class="btn" type="button" data-ra="open">${ic("open")}Open</button>` : ""}<button class="btn" type="button" data-ra="pin">${ic(c.pinned ? "unpin" : "pin")}${c.pinned ? "Unpin" : "Pin"}</button><button class="btn danger" type="button" data-ra="del">${ic("del")}Delete</button></div>`;
  pn.appendChild(s);
  s.querySelector('[data-act="back"]').focus();
}
function closePreview() { P.preview = null; $(".psheet", scene)?.remove(); $("#pl")?.focus(); }

/* ---------- menus ---------- */
function openMenu(anchor, items, label) {
  closeMenu();
  menu = document.createElement("div"); menu.className = "menu"; menu.setAttribute("role", "menu"); menu.setAttribute("aria-label", label);
  menu.innerHTML = items.map((it, k) => it === "-" ? "<hr>" : `<button type="button" role="${it.check != null ? "menuitemcheckbox" : it.radio != null ? "menuitemradio" : "menuitem"}" ${it.check != null ? `aria-checked="${it.check}"` : it.radio != null ? `aria-checked="${it.radio}"` : ""} data-mi="${k}"${it.danger ? ' style="color:var(--danger)"' : ""}>${it.check != null || it.radio != null ? ic("check", (it.check || it.radio) ? "" : ' style="visibility:hidden"') : ic(it.icon || "check", it.icon ? "" : ' style="visibility:hidden"')}<span>${esc(it.label)}</span><small>${esc(it.keys || "")}</small></button>`).join("");
  document.body.appendChild(menu);
  const r = anchor.getBoundingClientRect(), mr = menu.getBoundingClientRect();
  const left = P.side === "left" ? Math.min(r.left, innerWidth - mr.width - 8) : Math.max(8, r.right - mr.width);
  const below = r.bottom + 4 + mr.height <= innerHeight - 8;
  Object.assign(menu.style, { left: Math.max(8, left) + "px", top: (below ? r.bottom + 4 : Math.max(8, r.top - mr.height - 4)) + "px", maxHeight: innerHeight - 16 + "px" });
  const buttons = $$("button", menu), own = menu;
  X.menu.opened(own, anchor, () => { if (menu === own) { closeMenu(); anchor.isConnected ? anchor.focus({ preventScroll: true }) : $("#pl")?.focus(); } });
  buttons[0]?.focus();
  menu.addEventListener("click", (e) => { const b = e.target.closest("[data-mi]"); if (!b) return; const it = items[+b.dataset.mi]; closeMenu(); anchor.isConnected ? anchor.focus() : $("#pl")?.focus(); it.run(); });
  menu.addEventListener("keydown", (e) => {
    const i = buttons.indexOf(document.activeElement);
    if (e.key === "ArrowDown") { e.preventDefault(); buttons[(i + 1) % buttons.length].focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); buttons[(i - 1 + buttons.length) % buttons.length].focus(); }
    else if (e.key === "Home") { e.preventDefault(); buttons[0].focus(); }
    else if (e.key === "End") { e.preventDefault(); buttons.at(-1).focus(); }
    else if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); e.stopPropagation(); closeMenu(); anchor.isConnected ? anchor.focus() : $("#pl")?.focus(); }
  });
}
function closeMenu() { if (menu) X.menu.closed(menu); menu?.remove(); menu = null; }
function rowMenu(c, anchor) {
  const items = [{ icon: "copy", label: "Copy", keys: "Enter", run: () => copy(c) }];
  if (!P.preview) items.push({ icon: "page", label: "Preview", keys: "→", run: () => openPreview(c) });
  if (c.k === "image") items.push({ icon: "edit", label: "Edit", keys: "Ctrl+E", run: () => edit(c) });
  if (c.k === "link") items.push({ icon: "open", label: "Open link", run: () => note("Opens in your browser") });
  if (c.k === "file") items.push({ icon: "open", label: "Open", run: () => note("Opens in your PDF app") });
  items.push({ icon: c.pinned ? "unpin" : "pin", label: c.pinned ? "Unpin" : "Pin", keys: "Ctrl+P", run: () => togglePin([c]) });
  items.push({ icon: "library", label: "Show in the Library window", run: () => X.go("library", { clip: c.id }) });
  items.push("-", { icon: "del", label: "Move to Trash", keys: "Del", danger: true, run: () => { closePreview(); remove([c]); } });
  openMenu(anchor, items, "Clip actions");
}
function moreMenu(anchor) {
  openMenu(anchor, [
    { radio: P.side === "right", label: "Dock on the right", run: () => setSide("right") },
    { radio: P.side === "left", label: "Dock on the left", run: () => setSide("left") },
    "-",
    { check: P.keep, label: "Keep open while I work", run: () => setKeep(!P.keep) },
    { check: P.room, label: "Push other windows aside", run: () => setRoom(!P.room) },
    "-",
    { icon: P.paused ? "play" : "pause", label: P.paused ? "Resume saving" : "Pause saving", run: () => { P.paused = !P.paused; drawPanel(); } },
    { icon: "del", label: `Trash (${P.trash.length})`, run: () => X.go("library", { keep: true }) },
    { icon: "open", label: "Open as a window", run: () => X.go("library") },
    { icon: "settings", label: "Settings", run: () => X.go("library", { settings: "general" }) },
  ], "Panel options");
}
function setSide(side) { P.side = side; $("#panSide").value = side; drawPanel(); layoutRoom(); $("#pq")?.focus(); }
function setKeep(on) { P.keep = on; $("#panKeep").checked = on; drawPanel(); layoutRoom(); }
function setRoom(on) { P.room = on; $("#panRoom").checked = on; if (on && !P.keep) setKeep(true); layoutRoom(); }

/* ---------- events ---------- */
function bindPanel(pn) {
  pn.addEventListener("click", (e) => {
    const t = e.target;
    const f = t.closest("[data-f]"); if (f) { P.filter = f.dataset.f; P.checked.clear(); $$(".spanel [data-f]").forEach((b) => b.setAttribute("aria-pressed", b === f)); drawList(true); return; }
    const a = t.closest("[data-act]");
    if (a) {
      const k = a.dataset.act;
      if (k === "close") closePanel();
      else if (k === "snip") X.go("snip");
      else if (k === "keep") setKeep(!P.keep);
      else if (k === "more") moreMenu(a);
      else if (k === "window") X.go("library");
      else if (k === "pause") { P.paused = false; drawPanel(); }
      else if (k === "clearq") { P.q = ""; $("#pq").value = ""; $(".spanel .search .clear").hidden = true; drawList(true); $("#pq").focus(); }
      else if (k === "back") closePreview();
      else if (k === "undo") { const u = P.undo; $(".pcopied", scene)?.remove(); u?.(); }
      else if (k === "selcopy") { const n = P.list.filter((c) => P.checked.has(c.id) && c.k !== "image").length; note(n ? `Copied the text of ${n} clips` : "Images can’t be copied together; drag them instead"); }
      else if (k === "selpin") togglePin(P.list.filter((c) => P.checked.has(c.id)));
      else if (k === "seldel") remove(P.list.filter((c) => P.checked.has(c.id)));
      else if (k === "selclear") clearChecks();
      return;
    }
    const ra = t.closest("[data-ra]");
    if (ra) {
      const row = ra.closest(".pr"), c = row ? P.list[+row.dataset.i] : X.clips().find((x) => x.id === P.preview) || P.trash.find((x) => x.id === P.preview);
      if (row) setActive(+row.dataset.i, false);
      const k = ra.dataset.ra;
      if (k === "copy") copy(c);
      else if (k === "edit") edit(c);
      else if (k === "pin") { togglePin([c]); if (P.preview) openPreview(c); }
      else if (k === "more") rowMenu(c, ra);
      else if (k === "open") note(c.k === "link" ? "Opens in your browser" : "Opens in your PDF app");
      else if (k === "del") { closePreview(); remove([c]); }
      return;
    }
    const row = t.closest(".pr");
    if (row) {
      const i = +row.dataset.i;
      if (t.closest(".cb")) { toggleCheck(i, e.shiftKey); setActive(i, false); return; }
      if (e.ctrlKey || e.metaKey || e.shiftKey || P.checked.size) { toggleCheck(i, e.shiftKey); setActive(i, false); $("#pl").focus(); return; }
      setActive(i, false); $("#pl").focus({ preventScroll: true }); copy(P.list[i]);
    }
  });
  pn.addEventListener("dblclick", (e) => { const row = e.target.closest(".pr"); if (row && !e.target.closest("[data-ra]")) edit(P.list[+row.dataset.i]); });
  pn.addEventListener("contextmenu", (e) => { const row = e.target.closest(".pr"); if (!row) return; e.preventDefault(); setActive(+row.dataset.i, false); rowMenu(P.list[+row.dataset.i], row.querySelector('[data-ra="more"]') || row); });
  pn.addEventListener("input", (e) => {
    if (e.target.id !== "pq") return;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { P.q = e.target.value.trim(); $(".spanel .search .clear").hidden = !P.q; drawList(true); }, 120);
  });
  pn.addEventListener("scroll", (e) => { const pl = e.target; if (pl.id === "pl" && pl.scrollTop + pl.clientHeight > pl.scrollHeight - 400) appendChunk(); }, true);
  pn.addEventListener("dragstart", (e) => {
    const row = e.target.closest?.(".pr"); if (!row) return;
    const c = P.list[+row.dataset.i];
    closeMenu(); setActive(+row.dataset.i, false);
    e.dataTransfer.effectAllowed = "copy";
    e.dataTransfer.setData("application/x-snipynest-clip", c.id);
    e.dataTransfer.setData("text/plain", c.k === "image" ? oneLine(c) : c.text || oneLine(c));
    const img = row.querySelector(".lead img"); if (img) e.dataTransfer.setDragImage(img, 48, 27);
    // The panel fades so whatever is under it stays visible; it never hides mid-drag.
    requestAnimationFrame(() => pn.classList.add("dragging"));
  });
  pn.addEventListener("dragend", (e) => { pn.classList.remove("dragging"); if (e.dataTransfer.dropEffect === "none") note("Drag cancelled"); });
  // Resizing from the inner edge.
  pn.addEventListener("pointerdown", (e) => {
    const g = e.target.closest(".grip"); if (!g) return;
    e.preventDefault(); g.setPointerCapture(e.pointerId); g.classList.add("on");
    const box = scene.getBoundingClientRect();
    const moveTo = (ev) => { const w = P.side === "right" ? box.right - 8 - ev.clientX : ev.clientX - box.left - 8; setWidth(w); };
    const up = () => { g.classList.remove("on"); g.removeEventListener("pointermove", moveTo); g.removeEventListener("pointerup", up); g.removeEventListener("pointercancel", up); };
    g.addEventListener("pointermove", moveTo); g.addEventListener("pointerup", up); g.addEventListener("pointercancel", up);
  });
  pn.addEventListener("dblclick", (e) => { if (e.target.closest(".grip")) setWidth(DEFAULT_W); });
  pn.addEventListener("keydown", (e) => {
    if (!e.target.closest(".grip")) return;
    const step = e.shiftKey ? 64 : 16, grow = P.side === "right" ? "ArrowLeft" : "ArrowRight", shrink = P.side === "right" ? "ArrowRight" : "ArrowLeft";
    if (e.key === grow) { e.preventDefault(); setWidth(P.width + step); } else if (e.key === shrink) { e.preventDefault(); setWidth(P.width - step); } else if (e.key === "Home") { e.preventDefault(); setWidth(MIN_W); } else if (e.key === "End") { e.preventDefault(); setWidth(600); }
  });
}
function setWidth(w) {
  P.width = Math.round(Math.max(MIN_W, Math.min(600, scene.clientWidth - 16, w)));
  const pn = $("#spanel"); if (!pn) return;
  pn.style.setProperty("--pw", P.width + "px");
  $(".grip", pn)?.setAttribute("aria-valuenow", P.width);
  layoutRoom();
}

function keys(e) {
  if (e.target.closest?.("#hx")) return;
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && e.shiftKey && (e.key === "V" || e.key === "v")) { e.preventDefault(); P.open ? closePanel() : openPanel(); return; }
  if (!P.open || menu) return;
  const inSearch = e.target.id === "pq", inList = e.target.id === "pl", c = current();
  if (e.key === "Escape") {
    e.preventDefault();
    if (P.preview) closePreview();
    else if (P.checked.size) clearChecks();
    else if (P.q) { P.q = ""; $("#pq").value = ""; $(".spanel .search .clear").hidden = true; drawList(true); $("#pq").focus(); }
    else closePanel();
    return;
  }
  if (ctrl && (e.key === "f" || e.key === "F" || e.key === "k" || e.key === "K")) { e.preventDefault(); $("#pq").focus(); $("#pq").select(); return; }
  if (P.preview && (e.key === "ArrowLeft" || e.key === "Backspace") && !/INPUT|TEXTAREA/.test(e.target.tagName)) { e.preventDefault(); closePreview(); return; }
  if (inSearch) {
    if (e.key === "ArrowDown") { e.preventDefault(); $("#pl").focus(); setActive(P.active); }
    else if (e.key === "Enter") { e.preventDefault(); copy(c); }
    return;
  }
  if (!inList) return;
  const page = Math.max(1, Math.floor($("#pl").clientHeight / 56) - 1);
  const go = (i) => { e.preventDefault(); const from = P.active; setActive(i); if (e.shiftKey) { P.anchor = e.shiftKey && P.checked.size === 0 ? from : P.anchor; toggleCheck(P.active, true); } };
  if (e.key === "ArrowDown") go(P.active + 1);
  else if (e.key === "ArrowUp") { if (P.active === 0 && !e.shiftKey) { e.preventDefault(); $("#pq").focus(); } else go(P.active - 1); }
  else if (e.key === "PageDown") go(P.active + page);
  else if (e.key === "PageUp") go(P.active - page);
  else if (e.key === "Home") go(0);
  else if (e.key === "End") { e.preventDefault(); while (P.shown < P.list.length) appendChunk(); setActive(P.list.length - 1); }
  else if (e.key === "Enter") { e.preventDefault(); copy(c); }
  else if (e.key === " ") { e.preventDefault(); toggleCheck(P.active, false); }
  else if (e.key === "ArrowRight") { e.preventDefault(); openPreview(c); }
  else if (e.key === "Delete") { e.preventDefault(); remove(P.checked.size ? P.list.filter((x) => P.checked.has(x.id)) : [c]); }
  else if ((e.shiftKey && e.key === "F10") || e.key === "ContextMenu") { e.preventDefault(); rowMenu(c, rowEl(P.active).querySelector('[data-ra="more"]')); }
  else if (ctrl && (e.key === "c" || e.key === "C")) { e.preventDefault(); copy(c); }
  else if (ctrl && (e.key === "p" || e.key === "P")) { e.preventDefault(); togglePin(P.checked.size ? P.list.filter((x) => P.checked.has(x.id)) : [c]); }
  else if (ctrl && (e.key === "e" || e.key === "E")) { e.preventDefault(); edit(c); }
  else if (ctrl && (e.key === "a" || e.key === "A")) { e.preventDefault(); P.list.forEach((x) => P.checked.add(x.id)); $$("#pl .pr").forEach((r) => r.setAttribute("aria-checked", "true")); drawFoot(); }
  else if (!ctrl && !e.altKey && e.key.length === 1 && e.key !== " ") { const q = $("#pq"); q.focus(); }
}

/* ---------- prototype controls ---------- */
$("#panSide").addEventListener("change", (e) => setSide(e.target.value));
$("#panKeep").addEventListener("change", (e) => setKeep(e.target.checked));
$("#panRoom").addEventListener("change", (e) => setRoom(e.target.checked));
$("#panState").addEventListener("change", (e) => { P.state = e.target.value; if (P.open) drawPanel(); });

window.SN_SCREENS.panel = {
  enter() {
    if (!P.built) frame();
    if (!P.open) openPanel(); else { drawPanel(); layoutRoom(); $("#pq")?.focus(); }
  },
  leave() { closeMenu(); $(".pcopied", scene)?.remove(); },
  keys,
  resize() { if (P.open) setWidth(P.width); },
  state: P,
  open: openPanel,
  close: closePanel,
};
}
