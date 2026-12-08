// Library + Settings: the normal window that replaces the right-side History panel.
// Endless list with date groups (rendered 80 at a time), grid for images, preview pane,
// multi-select with an action bar, Trash, and Settings pages inside the same window.
{
const X = window.SN_SHARED;
const { $, $$, esc, ic, shotOf, ago, detail, oneLine, tableHtml, APP } = X;
const scene = $("#libraryScene");
const NAV = [
  { id: "recent", label: "Recent", icon: "history" }, { id: "pinned", label: "Pinned", icon: "pin" },
  { id: "image", label: "Images", icon: "image" }, { id: "text", label: "Text", icon: "font" },
  { id: "link", label: "Links", icon: "link" }, { id: "file", label: "Files", icon: "doc" },
];
const PAGES = [["general", "General"], ["clipboard", "Clipboard"], ["privacy", "Privacy"], ["capture", "Capture"], ["shortcuts", "Shortcuts"], ["about", "About"]];
const L = { view: "recent", mode: "list", q: "", qShown: "", list: [], shown: 0, active: 0, checked: new Set(), trash: [], page: "general", state: "working", undo: null, built: false, preview: true };
const CHUNK = 40;
let io = null, toastTimer = 0;

function matches(c) {
  const v = L.view;
  if (v === "pinned" && !c.pinned) return false;
  if (v === "text" && !(c.k === "text" || c.k === "code" || c.k === "table")) return false;
  if (v === "image" && c.k !== "image") return false;
  if (v === "link" && c.k !== "link") return false;
  if (v === "file" && c.k !== "file") return false;
  if (!L.qShown) return true;
  const q = L.qShown.toLowerCase();
  return (c.text || "").toLowerCase().includes(q) || c.app.toLowerCase().includes(q) || (c.k === "image" && "screenshot image".includes(q));
}
function group(m) {
  if (m < 15 * 60) return "Today";
  if (m < 39 * 60) return "Yesterday";
  if (m < 7 * 24 * 60) return "This week";
  if (m < 30 * 24 * 60) return "This month";
  return "Older";
}
const icon = (c) => c.k === "link" ? "link" : c.k === "file" ? "doc" : c.k === "code" ? "code" : c.k === "table" ? "table" : APP[c.app] || "note";
const wide = (c) => c.w / c.h > 4 || c.h / c.w > 4;
const counts = () => { const all = X.clips(); return { recent: all.length, pinned: all.filter((c) => c.pinned).length, image: all.filter((c) => c.k === "image").length, text: all.filter((c) => ["text", "code", "table"].includes(c.k)).length, link: all.filter((c) => c.k === "link").length, file: all.filter((c) => c.k === "file").length, trash: L.trash.length }; };

function frame() {
  scene.innerHTML = `
  <section class="appwin" aria-label="SnipyNest Library">
    <div class="wtitle"><i class="appmark" aria-hidden="true">${X.I.library}</i><span>SnipyNest</span><i aria-hidden="true">&#xE921;</i><i aria-hidden="true">&#xE922;</i><i aria-hidden="true">&#xE8BB;</i></div>
    <div class="lib" id="lib">
      <nav class="lnav" aria-label="Library sections" id="lnav"></nav>
      <div class="lmain" id="lmain"></div>
      <aside class="lprev" id="lprev" aria-label="Preview"></aside>
    </div>
  </section>
  <div class="taskbar plain"><span class="clock">3:42 PM</span></div>`;
  L.built = true;
}
function drawNav() {
  const n = counts(), settings = L.view === "settings";
  $("#lnav").innerHTML = NAV.map((v) => `<button class="navi" type="button" data-view="${v.id}" aria-current="${L.view === v.id}">${ic(v.icon)}<span>${v.label}</span><small>${n[v.id].toLocaleString("en-US")}</small></button>`).join("")
    + `<span class="sp"></span><button class="navi" type="button" data-view="trash" aria-current="${L.view === "trash"}">${ic("del")}<span>Trash</span><small>${n.trash || ""}</small></button>`
    + `<button class="navi" type="button" data-view="settings" aria-current="${settings}">${ic("settings")}<span>Settings</span></button>`;
}

/* ---------- clips view ---------- */
function refilter() {
  if (L.state === "empty") { L.list = []; }
  else if (L.view === "trash") L.list = L.trash.filter((c) => !L.qShown || (c.text || "").toLowerCase().includes(L.qShown.toLowerCase()));
  else L.list = X.clips().filter(matches);
  L.shown = 0; L.active = Math.min(L.active, Math.max(0, L.list.length - 1));
}
function drawMain(keepScroll) {
  const m = $("#lmain"), title = L.view === "trash" ? "Trash" : NAV.find((v) => v.id === L.view).label;
  const gridAllowed = L.view !== "trash";
  const prevScroll = keepScroll ? $("#lscroll")?.scrollTop || 0 : 0;
  m.innerHTML = `
    <div class="lhead">
      <h1>${title}</h1><span class="count" id="lcount"></span>
      <label class="search">${ic("search")}<input id="lq" type="text" placeholder="${L.view === "trash" ? "Search Trash" : "Search all clips"}" autocomplete="off" spellcheck="false" maxlength="200" value="${esc(L.q)}" aria-label="${L.view === "trash" ? "Search Trash" : "Search all clips"}"><button class="clear" type="button" data-lclear aria-label="Clear search" ${L.q ? "" : "hidden"}>${ic("close")}</button></label>
      ${gridAllowed ? `<div class="segi" role="group" aria-label="View"><button type="button" data-mode="list" aria-pressed="${L.mode === "list"}" aria-label="List" title="List">${ic("hamburger")}</button><button type="button" data-mode="grid" aria-pressed="${L.mode === "grid"}" aria-label="Grid" title="Grid">${ic("grid")}</button></div>` : `<button class="btn danger" type="button" data-emptytrash ${L.trash.length ? "" : "disabled"}>${ic("del")}Empty Trash</button>`}
    </div>
    ${L.state === "welcome" ? welcomeHtml() : ""}
    ${L.view === "trash" ? `<p class="count" style="margin:-4px 16px 8px">Clips in Trash are deleted for good after 30 days.</p>` : ""}
    <div class="lscroll" id="lscroll" tabindex="-1"><div id="lbody"></div><div class="more-sentinel" id="lmore"></div></div>
    <div id="lselbar"></div>`;
  refilter();
  $("#lcount").textContent = clipsN(L.list.length);
  if (!L.list.length) { $("#lbody").innerHTML = emptyHtml(); }
  else appendChunk();
  io?.disconnect();
  io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) appendChunk(); }, { root: $("#lscroll"), rootMargin: "600px" });
  io.observe($("#lmore"));
  if (prevScroll) { while (L.shown < L.list.length && $("#lscroll").scrollHeight < prevScroll + 800) appendChunk(); $("#lscroll").scrollTop = prevScroll; }
  drawSelbar(); drawPreview();
}
function welcomeHtml() {
  return `<section class="welcome" aria-label="Welcome">
    <h2>Welcome to SnipyNest</h2><p>Three choices, then you’re done. You can change them later in Settings.</p>
    <div class="opts">
      <div class="scard">${ic("keyboard")}<div class="st"><b>Open SnipyNest with Win+V</b><small>Replaces the Windows clipboard history. Ctrl+Alt+V always works too.</small></div><div class="ctl"><label class="tgl"><input type="checkbox" checked aria-label="Open SnipyNest with Win+V"></label></div></div>
      <div class="scard">${ic("play")}<div class="st"><b>Start with Windows</b><small>So copies are saved from the moment you sign in.</small></div><div class="ctl"><label class="tgl"><input type="checkbox" checked aria-label="Start with Windows"></label></div></div>
      <div class="scard">${ic("palette")}<div class="st"><b>Theme</b><small>Follows Windows unless you pick one.</small></div><div class="ctl"><select aria-label="Theme"><option>Same as Windows</option><option>Light</option><option>Dark</option></select></div></div>
    </div>
    <div class="acts"><button class="btn primary" type="button" data-welcome>Done</button></div>
  </section>`;
}
function emptyHtml() {
  if (L.state === "empty") return `<div class="lempty"><h3>Nothing copied yet</h3><p>Copy text, a link or an image with Ctrl+C and it appears here. Press Win+V to paste it anywhere.</p></div>`;
  if (L.qShown) return `<div class="lempty"><h3>No clips match “${esc(L.qShown)}”</h3><p>Search looks at the text and the app name.</p><button class="btn" type="button" data-lclear>Clear search</button></div>`;
  if (L.view === "trash") return `<div class="lempty"><h3>Trash is empty</h3><p>Deleted clips wait here for 30 days, then they’re gone for good.</p></div>`;
  if (L.view === "pinned") return `<div class="lempty"><h3>No pinned clips</h3><p>Pin a clip with Ctrl+P. Pinned clips are never cleared.</p></div>`;
  return `<div class="lempty"><h3>Nothing here yet</h3><p>Clips of this kind appear as soon as you copy one.</p></div>`;
}
function rowHtml(c, i) {
  const chk = L.checked.has(c.id), sel = i === L.active, tab = sel ? 0 : -1;
  if (L.mode === "grid" && L.view !== "trash") {
    const img = c.k === "image" ? `<img alt="" decoding="async" src="${shotOf(c.img)}"${wide(c) ? ' class="fit"' : ""}>` : `<div style="height:100%;display:grid;place-items:center;color:var(--ink2)">${ic(icon(c), ' style="font-size:24px"')}</div>`;
    return `<div class="gtile tile" role="option" id="lo-${c.id}" data-i="${i}" tabindex="${tab}" aria-selected="${sel}" aria-checked="${chk}"><span class="cb" aria-hidden="true">${X.I.check}</span><div class="tim">${img}</div><div class="meta"><span class="txt">${esc(oneLine(c))}</span><br>${esc(c.app)} · ${ago(c.m)}</div></div>`;
  }
  const lead = c.k === "image" ? `<span class="lead"><img alt="" decoding="async" src="${shotOf(c.img)}"${wide(c) ? ' class="fit"' : ""}></span>` : `<span class="lead">${ic(icon(c))}</span>`;
  const cls = c.k === "code" ? "txt code" : c.k === "link" ? "txt link" : "txt";
  const text = L.qShown ? hl(oneLine(c), L.qShown) : esc(oneLine(c));
  return `<div class="lrow" role="option" id="lo-${c.id}" data-i="${i}" tabindex="${tab}" aria-selected="${sel}" aria-checked="${chk}"><span class="cb" aria-hidden="true">${X.I.check}</span>${lead}<span class="body"><span class="${cls}">${text}</span><span class="meta">${esc(c.app)} · ${detail(c)}</span></span>${c.pinned ? `<span class="pinmark" title="Pinned">${ic("pin")}</span>` : `<span class="pinmark"></span>`}<span class="when">${ago(c.m)}</span></div>`;
}
function hl(s, q) { const i = s.toLowerCase().indexOf(q.toLowerCase()); if (i < 0) return esc(s); const st = Math.max(0, i - 24); return (st ? "…" : "") + esc(s.slice(st, i)) + "<mark>" + esc(s.slice(i, i + q.length)) + "</mark>" + esc(s.slice(i + q.length)); }
function appendChunk() {
  const body = $("#lbody"); if (!body || L.shown >= L.list.length) return;
  const from = L.shown, to = Math.min(L.list.length, from + CHUNK);
  let html = "", cur = body.lastElementChild?.dataset?.g, open = null;
  const parts = [];
  for (let i = from; i < to; i++) {
    const c = L.list[i], g = L.view === "trash" ? "Deleted" : group(c.m);
    if (g !== cur) { if (open) parts.push(open); open = { g, items: [] }; cur = g; }
    else if (!open) open = { g, items: [], join: true };
    open.items.push(rowHtml(c, i));
  }
  if (open) parts.push(open);
  for (const p of parts) {
    const inner = L.mode === "grid" && L.view !== "trash" ? `<div class="lgrid">${p.items.join("")}</div>` : p.items.join("");
    if (p.join && body.lastElementChild) {
      const host = body.lastElementChild.querySelector(".lgrid") || body.lastElementChild;
      host.insertAdjacentHTML("beforeend", L.mode === "grid" && L.view !== "trash" ? p.items.join("") : inner);
    } else html += `<section class="lgrp" data-g="${p.g}" role="group" aria-label="${p.g}"><h2>${p.g}</h2>${inner}</section>`;
  }
  if (html) body.insertAdjacentHTML("beforeend", html);
  if (from === 0) body.setAttribute("role", "listbox"), body.setAttribute("aria-label", "Clips"), body.setAttribute("aria-multiselectable", "true");
  L.shown = to;
}
function rowEl(i) { return $(`#lbody [data-i="${i}"]`); }
function setActive(i, focus = true) {
  if (!L.list.length) return;
  i = Math.max(0, Math.min(L.list.length - 1, i));
  while (i >= L.shown && L.shown < L.list.length) appendChunk();
  const old = rowEl(L.active); if (old) { old.setAttribute("aria-selected", "false"); old.tabIndex = -1; }
  L.active = i;
  const el = rowEl(i); if (!el) return;
  el.setAttribute("aria-selected", "true"); el.tabIndex = 0;
  if (focus) el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "nearest" });
  drawPreview();
}
function toggleCheck(i, range) {
  const c = L.list[i]; if (!c) return;
  if (range && L.anchor != null) { const [a, b] = [Math.min(L.anchor, i), Math.max(L.anchor, i)]; for (let k = a; k <= b; k++) L.checked.add(L.list[k].id); }
  else { L.checked.has(c.id) ? L.checked.delete(c.id) : L.checked.add(c.id); L.anchor = i; }
  syncChecks(); drawSelbar();
}
function syncChecks() {
  $("#lmain").classList.toggle("lsel", L.checked.size > 0);
  $$("#lbody [data-i]").forEach((el) => el.setAttribute("aria-checked", L.checked.has(L.list[+el.dataset.i]?.id)));
}
function drawSelbar() {
  const n = L.checked.size, bar = $("#lselbar"); if (!bar) return;
  $("#lmain").classList.toggle("lsel", n > 0);
  if (!n) { bar.innerHTML = ""; return; }
  bar.innerHTML = L.view === "trash"
    ? `<div class="selbar" role="toolbar" aria-label="Selected clips"><b>${n} selected</b><button class="btn" type="button" data-bulk="restore">${ic("undo")}Restore</button><button class="btn danger" type="button" data-bulk="purge">${ic("del")}Delete for good</button><button class="ib" type="button" data-bulk="none" aria-label="Clear selection" title="Clear selection (Esc)">${ic("close")}</button></div>`
    : `<div class="selbar" role="toolbar" aria-label="Selected clips"><b>${n} selected</b><button class="btn" type="button" data-bulk="copy">${ic("copy")}Copy text</button><button class="btn" type="button" data-bulk="pin">${ic("pin")}Pin</button><button class="btn" type="button" data-bulk="export">${ic("save")}Export…</button><button class="btn danger" type="button" data-bulk="del">${ic("del")}Delete</button><button class="ib" type="button" data-bulk="none" aria-label="Clear selection" title="Clear selection (Esc)">${ic("close")}</button></div>`;
}

/* ---------- preview ---------- */
function drawPreview() {
  const p = $("#lprev"); if (!p) return;
  const lib = $("#lib");
  const narrow = innerWidth <= 1000;
  if (L.view === "settings") { p.hidden = true; lib.classList.add("nopreview"); return; }
  const c = L.list[L.active];
  if (narrow && !L.slide) { p.hidden = true; lib.classList.add("nopreview"); return; }
  p.hidden = false; lib.classList.remove("nopreview");
  if (!c) { p.innerHTML = `<div class="none">Pick a clip to see all of it here.</div>`; return; }
  let body;
  if (c.k === "image") body = `<div class="pv"><img alt="Preview of the image" src="${shotOf(c.img)}" width="${c.w}" height="${c.h}"></div>`;
  else if (c.k === "table") body = `<div class="pv">${tableHtml(c.text)}</div>`;
  else if (c.k === "code") body = `<div class="pv code">${esc(c.text)}</div>`;
  else if (c.k === "file") body = `<div class="pv">${ic("doc", ' style="font-size:32px;color:var(--ink2)"')}\n${esc(c.text)}</div>`;
  else body = `<div class="pv">${esc(c.text)}</div>`;
  const trash = L.view === "trash";
  const acts = trash
    ? `<button class="btn primary" type="button" data-pact="restore">${ic("undo")}Restore</button><button class="btn danger" type="button" data-pact="purge">${ic("del")}Delete for good</button>`
    : `<button class="btn primary" type="button" data-pact="copy">${ic("copy")}Copy</button>${c.k === "image" ? `<button class="btn" type="button" data-pact="edit">${ic("edit")}Edit</button>` : ""}${c.k === "link" ? `<button class="btn" type="button" data-pact="open">${ic("open")}Open</button>` : ""}<button class="btn" type="button" data-pact="pin">${ic(c.pinned ? "unpin" : "pin")}${c.pinned ? "Unpin" : "Pin"}</button><button class="btn danger" type="button" data-pact="del">${ic("del")}Delete</button>`;
  const kind = { text: "Text", code: "Code", table: "Table", link: "Link", image: "Image", file: "PDF file" }[c.k];
  p.innerHTML = `<header><b>${kind}</b>${narrow ? `<button class="ib" type="button" data-pact="closeprev" aria-label="Close preview" title="Close preview">${ic("close")}</button>` : ""}</header>${body}<div class="acts">${acts}</div>
    <dl><dt>From</dt><dd>${esc(c.app)}</dd><dt>Copied</dt><dd>${ago(c.m)}${c.m < 60 ? " ago" : ""}</dd><dt>Size</dt><dd>${detail(c)}</dd>${c.pinned ? "<dt>Pinned</dt><dd>Never cleared</dd>" : ""}</dl>`;
}

/* ---------- settings ---------- */
const card = (icon, title, desc, ctl) => `<div class="scard">${ic(icon)}<div class="st"><b>${title}</b>${desc ? `<small>${desc}</small>` : ""}</div><div class="ctl">${ctl}</div></div>`;
const tgl = (label, on) => `<label class="tgl">${on ? "On" : "Off"}<input type="checkbox" ${on ? "checked" : ""} aria-label="${esc(label)}"></label>`;
const sel = (label, opts, pick = 0) => `<select aria-label="${esc(label)}">${opts.map((o, i) => `<option ${i === pick ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>`;
const kcaps = (...k) => `<span class="keys">${k.map((x) => `<kbd>${x}</kbd>`).join("")}</span>`;
const IGNORED = ["Bitwarden", "1Password", "KeePassXC", "Proton Pass", "Windows Security sign-in"];
function settingsHtml(page) {
  if (page === "general") return `
    <div class="sgroup"><h2>Start</h2>${card("play", "Start with Windows", "Copies are saved from the moment you sign in.", tgl("Start with Windows", true))}${card("palette", "Theme", "", sel("Theme", ["Same as Windows", "Light", "Dark"]))}</div>
    <div class="sgroup"><h2>Library</h2>${card("library", "Open the Library", "From the tray, the clipboard menu, or the shortcut.", kcaps("Ctrl", "Shift", "V"))}${card("history", "Keep clips for", "Pinned clips are kept forever.", sel("Keep clips for", ["30 days", "90 days", "1 year", "Forever"], 1))}</div>`;
  if (page === "clipboard") return `
    <div class="sgroup"><h2>Opening</h2>${card("keyboard", "Open SnipyNest with Win+V", "Replaces the Windows clipboard history.", tgl("Open SnipyNest with Win+V", true))}${card("keyboard", "Shortcut", "Works even when Win+V is left to Windows.", kcaps("Ctrl", "Alt", "V") + `<button class="btn" type="button">Change</button>`)}</div>
    <div class="sgroup"><h2>Pasting</h2>${card("paste", "Paste as plain text by default", "Shift+Enter always pastes plain text.", tgl("Paste as plain text by default", false))}${card("code", "Text into terminals", "PowerShell, Windows Terminal, Command Prompt. Automatic picks the key each one accepts.", sel("Text into terminals", ["Automatic", "Ctrl+Shift+V", "Shift+Insert", "Ctrl+V"]))}${card("image", "Images into terminals", "Alt+V attaches the image in Claude Code and shows [Image #1].", sel("Images into terminals", ["Alt+V (Claude Code)", "Paste the file path"]))}${card("warn", "Apps running as administrator", "Windows blocks pasting into them from a normal app. SnipyNest copies the clip and tells you to press Ctrl+V.", `<span class="locked">${ic("info")}Explained when it happens</span>`)}</div>`;
  if (page === "privacy") return `
    <div class="sgroup"><h2>What is never saved</h2>${card("key", "Passwords, keys and tokens", "Copies that look like an API key, a password or a private key are skipped. You see “1 private item wasn’t saved”, never the content.", `<span class="locked">${ic("lock")}Always on</span>`)}${card("shield", "Copies marked private", "Password managers and Windows mark some copies as private. SnipyNest respects that.", `<span class="locked">${ic("lock")}Always on</span>`)}</div>
    <div class="sgroup"><h2>Ignored apps</h2><div class="applist">${IGNORED.map((a) => card("lock", esc(a), "Nothing copied in this app is saved.", `<button class="btn" type="button" data-unignore aria-label="Stop ignoring ${esc(a)}">Remove</button>`)).join("")}${card("people", "Add an app", "Pick a running app or an .exe file.", `<button class="btn" type="button">Add app…</button>`)}</div></div>
    <div class="sgroup"><h2>Details</h2>${card("page", "Save window titles", "Titles can contain email subjects and file names, so they’re off by default.", tgl("Save window titles", false))}</div>
    <div class="sgroup"><h2>Erase</h2>${card("del", "Erase all data", "Deletes every clip, image, draft and backup, and overwrites them so they can’t be recovered.", `<button class="btn danger hold" type="button" data-erase><i class="fill"></i>${ic("del")}Hold to erase</button>`)}</div>`;
  if (page === "capture") return `
    <div class="sgroup"><h2>Screen snip</h2>${card("snip", "Snip shortcut", "", kcaps("Ctrl", "Shift", "S") + `<button class="btn" type="button">Change</button>`)}${card("check", "After a snip", "", sel("After a snip", ["Copy, then show a preview", "Open in the editor", "Save to Library only"]))}${card("open", "Preview corner", "Where the preview appears after a capture.", sel("Preview corner", ["Bottom right", "Bottom left", "Top right", "Top left"]))}${card("select", "Include the mouse pointer", "", tgl("Include the mouse pointer", false))}</div>
    <div class="sgroup"><h2>Advanced</h2>${card("keyboard", "Single-key capture", "Press Print Screen alone to snip.", tgl("Single-key capture", false))}</div>`;
  if (page === "shortcuts") {
    const rows = [["Open the clipboard", ["Win", "V"]], ["Open the clipboard (always)", ["Ctrl", "Alt", "V"]], ["Open the Library", ["Ctrl", "Shift", "V"]], ["Screen snip", ["Ctrl", "Shift", "S"]], ["Capture full screen", ["Ctrl", "Shift", "F"]], ["Pause saving copies", ["Ctrl", "Shift", "P"]]];
    return `<div class="sgroup"><h2>Shortcuts</h2>${rows.map(([t, k]) => card("keyboard", t, "", kcaps(...k) + `<button class="btn" type="button">Change</button>`)).join("")}</div>
      <div class="sgroup"><h2>In the clipboard</h2>${card("paste", "Paste · plain text · preview · more", "Enter · Shift+Enter · → · Ctrl+K. Delete removes a clip, Ctrl+Z brings it back.", "")}</div>`;
  }
  return `<div class="sgroup"><h2>About</h2>${card("info", "SnipyNest 2.0.0", "Clipboard, screen snip and browser capture for Windows.", `<button class="btn" type="button">Check for updates</button>`)}${card("globe", "Browser extension", "Captures full pages in Edge, Chrome and Brave.", `<button class="btn" type="button" data-goext>Open</button>`)}${card("doc", "Licences", "", `<button class="btn" type="button">View</button>`)}</div>`;
}
function drawSettings() {
  const m = $("#lmain");
  m.innerHTML = `<div class="lhead"><h1>Settings</h1></div>
    <div class="pivot" role="tablist" aria-label="Settings pages">${PAGES.map(([id, label]) => `<button type="button" role="tab" id="pt-${id}" data-page="${id}" aria-selected="${L.page === id}" tabindex="${L.page === id ? 0 : -1}" aria-controls="spanel">${label}</button>`).join("")}</div>
    <div class="settings" id="spanel" role="tabpanel" aria-labelledby="pt-${L.page}">${settingsHtml(L.page)}</div>`;
  drawPreview();
}

/* ---------- actions ---------- */
function say(text, undo) {
  clearTimeout(toastTimer);
  $(".toastmsg", scene)?.remove();
  const t = document.createElement("div");
  t.className = "toastmsg"; t.setAttribute("role", "status");
  t.innerHTML = `${ic(undo ? "del" : "check")}<span>${esc(text)}</span>${undo ? `<button type="button" data-undo>Undo</button>` : ""}<button class="ib" type="button" data-tclose aria-label="Dismiss message" title="Dismiss">${ic("close")}</button>`;
  scene.appendChild(t);
  L.undo = undo || null;
  // A message with Undo stays until it is dismissed or replaced; others leave after 5 s, never while pointed at or focused.
  const arm = () => { clearTimeout(toastTimer); if (!undo) toastTimer = setTimeout(() => t.remove(), 5000); };
  t.addEventListener("pointerenter", () => clearTimeout(toastTimer));
  t.addEventListener("pointerleave", arm);
  t.addEventListener("focusin", () => clearTimeout(toastTimer));
  t.addEventListener("focusout", arm);
  arm();
}
const plural = new Intl.PluralRules("en-US");
const clipsN = (n) => `${n.toLocaleString("en-US")} ${plural.select(n) === "one" ? "clip" : "clips"}`;
function confirmPurge(n, run) {
  // A closed dialog stays in the page until its close event runs; never let two exist at once.
  scene.querySelectorAll("dialog.confirm").forEach((x) => { if (x.open) x.close(); x.remove(); });
  const back = document.activeElement !== document.body ? document.activeElement : $("[data-emptytrash]", scene);
  const d = document.createElement("dialog");
  d.className = "confirm"; d.setAttribute("aria-labelledby", "cfTitle"); d.setAttribute("aria-describedby", "cfBody");
  d.innerHTML = `<h2 id="cfTitle">Delete ${clipsN(n)} for good?</h2><p id="cfBody">${plural.select(n) === "one" ? "It" : "They"} can’t be recovered, even with Undo.</p><div class="acts"><button class="btn" type="button" value="cancel">Cancel</button><button class="btn danger-solid" type="button" value="ok">${ic("del")}Delete for good</button></div>`;
  scene.appendChild(d);
  d.addEventListener("click", (e) => { const b = e.target.closest("button[value]"); if (b) d.close(b.value); });
  d.addEventListener("close", () => { const ok = d.returnValue === "ok"; d.remove(); if (ok) run(); if (!ok && back?.isConnected) back.focus(); else if (document.activeElement === document.body || !document.activeElement) (rowEl(L.active) || $("#lq"))?.focus(); });
  d.showModal();
  d.querySelector('[value="cancel"]').focus();
}
function deleteClips(ids) {
  const all = X.clips(), gone = all.filter((c) => ids.has(c.id));
  X.setClips(all.filter((c) => !ids.has(c.id)));
  L.trash = [...gone, ...L.trash];
  L.checked.clear();
  const before = L.active;
  drawNav(); drawMain(true); setActive(Math.min(before, L.list.length - 1), true);
  say(gone.length === 1 ? "Moved 1 clip to Trash." : `Moved ${gone.length} clips to Trash.`, () => {
    X.setClips([...gone, ...X.clips()].sort((a, b) => a.m - b.m));
    L.trash = L.trash.filter((c) => !gone.includes(c));
    drawNav(); drawMain(true); setActive(Math.min(before, L.list.length - 1)); say("Restored.");
  });
}
function act(a) {
  const c = L.list[L.active];
  if (a === "copy" && c) say(c.k === "image" ? "Image copied." : "Copied. Paste it anywhere with Ctrl+V.");
  else if (a === "pin" && c) { c.pinned = !c.pinned; drawNav(); drawMain(true); setActive(L.active); say(c.pinned ? "Pinned. Pinned clips are never cleared." : "Unpinned."); }
  else if (a === "del" && c) deleteClips(new Set([c.id]));
  else if (a === "edit" && c) X.go("editor", { img: c.img });
  else if (a === "open") say("Opens the link in your browser.");
  else if (a === "restore" && c) { L.trash = L.trash.filter((x) => x !== c); X.setClips([...X.clips(), c].sort((x, y) => x.m - y.m)); drawNav(); drawMain(true); say("Restored to your clips."); }
  else if (a === "purge" && c) confirmPurge(1, () => { L.trash = L.trash.filter((x) => x !== c); drawNav(); drawMain(true); setActive(L.active); say("Deleted for good."); });
  else if (a === "closeprev") { L.slide = false; drawPreview(); rowEl(L.active)?.focus(); }
}
function bulk(a) {
  const ids = new Set(L.checked);
  if (a === "none") { L.checked.clear(); syncChecks(); drawSelbar(); return; }
  if (a === "del") return deleteClips(ids);
  if (a === "copy") say(`Copied the text of ${ids.size} clips, one per line.`);
  if (a === "pin") { X.clips().forEach((c) => { if (ids.has(c.id)) c.pinned = true; }); drawNav(); drawMain(true); say(`Pinned ${ids.size} clips.`); }
  if (a === "export") say(`Opens a folder picker to export ${ids.size} clips.`);
  if (a === "restore") { const back = L.trash.filter((c) => ids.has(c.id)); L.trash = L.trash.filter((c) => !ids.has(c.id)); X.setClips([...X.clips(), ...back].sort((x, y) => x.m - y.m)); L.checked.clear(); drawNav(); drawMain(true); say(`Restored ${back.length} clips.`); }
  if (a === "purge") confirmPurge(ids.size, () => { L.trash = L.trash.filter((c) => !ids.has(c.id)); L.checked.clear(); drawNav(); drawMain(true); say(`Deleted ${clipsN(ids.size)} for good.`); });
}
function setView(v) {
  L.view = v; L.checked.clear(); L.active = 0; L.slide = false;
  drawNav();
  if (v === "settings") drawSettings(); else drawMain();
}

/* ---------- events ---------- */
scene.addEventListener("click", (e) => {
  const t = e.target;
  const nav = t.closest("[data-view]"); if (nav) { setView(nav.dataset.view); return; }
  const mode = t.closest("[data-mode]"); if (mode) { L.mode = mode.dataset.mode; drawMain(); return; }
  if (t.closest("[data-lclear]")) { L.q = L.qShown = ""; drawMain(); $("#lq").focus(); return; }
  if (t.closest("[data-undo]")) { const u = L.undo; L.undo = null; $(".toastmsg", scene)?.remove(); u?.(); return; }
  const pa = t.closest("[data-pact]"); if (pa) { act(pa.dataset.pact); return; }
  const bk = t.closest("[data-bulk]"); if (bk) { bulk(bk.dataset.bulk); return; }
  if (t.closest("[data-emptytrash]")) { confirmPurge(L.trash.length, () => { L.trash = []; drawNav(); drawMain(); say("Trash emptied."); }); return; }
  if (t.closest("[data-tclose]")) { clearTimeout(toastTimer); L.undo = null; $(".toastmsg", scene)?.remove(); return; }
  if (t.closest("[data-welcome]")) { L.state = "working"; $("#libState").value = "working"; $(".welcome", scene)?.remove(); say("All set. Press Win+V in any app."); return; }
  const pg = t.closest("[data-page]"); if (pg) { L.page = pg.dataset.page; drawSettings(); $(`#pt-${L.page}`).focus(); return; }
  if (t.closest("[data-goext]")) { X.go("extension"); return; }
  if (t.closest("[data-unignore]")) { t.closest(".scard").remove(); say("That app’s copies will be saved again."); return; }
  const row = t.closest("#lbody [data-i]");
  if (row) {
    const i = +row.dataset.i;
    if (e.target.closest(".cb") || e.ctrlKey || e.metaKey) { toggleCheck(i, false); setActive(i); return; }
    if (e.shiftKey) { toggleCheck(i, true); setActive(i); return; }
    L.anchor = i;
    if (innerWidth <= 1000) L.slide = true;
    setActive(i);
  }
});
scene.addEventListener("dblclick", (e) => { const row = e.target.closest("#lbody [data-i]"); if (row && L.list[+row.dataset.i]?.k === "image") act("edit"); });
scene.addEventListener("input", (e) => {
  if (e.target.id !== "lq") return;
  L.q = e.target.value;
  e.target.parentElement.querySelector(".clear").hidden = !L.q;
  clearTimeout(L.qt);
  L.qt = setTimeout(() => {
    L.qShown = L.q.trim();
    const body = $("#lbody"); refilter(); body.innerHTML = ""; L.shown = 0; L.active = 0;
    $("#lcount").textContent = clipsN(L.list.length);
    if (!L.list.length) body.innerHTML = emptyHtml(); else appendChunk();
    $("#lscroll").scrollTop = 0; drawPreview();
  }, 40);
});
let holdTimer = 0;
scene.addEventListener("pointerdown", (e) => {
  const b = e.target.closest("[data-erase]"); if (!b) return;
  b.classList.add("go");
  holdTimer = setTimeout(() => { b.classList.remove("go"); X.setClips([]); L.trash = []; drawNav(); say("Everything was erased. SnipyNest starts fresh."); }, 1500);
});
const cancelHold = () => { clearTimeout(holdTimer); $$("[data-erase].go", scene).forEach((b) => b.classList.remove("go")); };
scene.addEventListener("pointerup", cancelHold);
scene.addEventListener("keydown", (e) => {
  const b = e.target.closest?.("[data-erase]");
  if (!b || (e.key !== " " && e.key !== "Enter")) return;
  e.preventDefault(); e.stopPropagation();
  if (e.repeat || b.classList.contains("go")) return;
  b.classList.add("go");
  holdTimer = setTimeout(() => { b.classList.remove("go"); X.setClips([]); L.trash = []; drawNav(); say("Everything was erased. SnipyNest starts fresh."); }, 1500);
}, true);
scene.addEventListener("keyup", (e) => { if (e.target.closest?.("[data-erase]")) cancelHold(); });
scene.addEventListener("focusout", (e) => { if (e.target.closest?.("[data-erase]")) cancelHold(); });
scene.addEventListener("pointerleave", cancelHold, true);

function keys(e) {
  const ctrl = e.ctrlKey || e.metaKey, t = e.target;
  if ($("dialog[open]", scene) || t.closest?.("[data-erase]")) return;
  if (ctrl && (e.key === "f" || e.key === "F")) { e.preventDefault(); $("#lq")?.focus(); return; }
  if (t.closest?.("[role=tab]")) {
    const tabs = $$("[role=tab]", scene), i = tabs.indexOf(t.closest("[role=tab]"));
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); const n = tabs[(i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length]; L.page = n.dataset.page; drawSettings(); $(`#pt-${L.page}`).focus(); }
    return;
  }
  if (t.id === "lq") {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive(0); }
    else if (e.key === "Escape" && L.q) { e.preventDefault(); L.q = L.qShown = ""; drawMain(); $("#lq").focus(); }
    return;
  }
  const row = t.closest?.("#lbody [data-i]");
  if (!row) { if (e.key === "Escape" && L.checked.size) { L.checked.clear(); syncChecks(); drawSelbar(); } return; }
  const i = L.active, grid = L.mode === "grid" && L.view !== "trash";
  const cols = grid ? Math.max(1, Math.round(row.parentElement.clientWidth / row.offsetWidth)) : 1;
  const page = Math.max(1, Math.floor(($("#lscroll").clientHeight || 400) / 52) - 1);
  if (e.key === "ArrowDown") { e.preventDefault(); setActive(i + cols); }
  else if (e.key === "ArrowUp") { e.preventDefault(); if (i - cols < 0) $("#lq").focus(); else setActive(i - cols); }
  else if (grid && e.key === "ArrowRight") { e.preventDefault(); setActive(i + 1); }
  else if (grid && e.key === "ArrowLeft") { e.preventDefault(); setActive(i - 1); }
  else if (e.key === "PageDown") { e.preventDefault(); setActive(i + page); }
  else if (e.key === "PageUp") { e.preventDefault(); setActive(i - page); }
  else if (e.key === "Home") { e.preventDefault(); setActive(0); }
  else if (e.key === "End") { e.preventDefault(); while (L.shown < L.list.length) appendChunk(); setActive(L.list.length - 1); }
  else if (e.key === " ") { e.preventDefault(); toggleCheck(i, e.shiftKey); }
  else if (e.key === "Enter") { e.preventDefault(); if (innerWidth <= 1000) { L.slide = true; drawPreview(); } else act("copy"); }
  else if (e.key === "Delete") { e.preventDefault(); L.checked.size ? deleteClips(new Set(L.checked)) : act(L.view === "trash" ? "purge" : "del"); }
  else if (ctrl && (e.key === "a" || e.key === "A")) { e.preventDefault(); L.list.forEach((c) => L.checked.add(c.id)); syncChecks(); drawSelbar(); }
  else if (ctrl && (e.key === "c" || e.key === "C")) { e.preventDefault(); L.checked.size > 1 ? bulk("copy") : act("copy"); }
  else if (ctrl && (e.key === "p" || e.key === "P")) { e.preventDefault(); act("pin"); }
  else if (ctrl && (e.key === "z" || e.key === "Z") && L.undo) { e.preventDefault(); const u = L.undo; L.undo = null; $(".toastmsg", scene)?.remove(); u(); }
  else if (ctrl && (e.key === "e" || e.key === "E")) { e.preventDefault(); act("edit"); }
  else if (e.key === "Escape") { e.preventDefault(); if (L.checked.size) { L.checked.clear(); syncChecks(); drawSelbar(); } else if (L.slide) act("closeprev"); }
  else if (e.key.length === 1 && !ctrl && !e.altKey && /\S/.test(e.key)) { const q = $("#lq"); q.focus(); }
}

$("#libState").addEventListener("change", (e) => { L.state = e.target.value; if (L.view === "settings") setView("recent"); else drawMain(); });

window.SN_SCREENS.library = {
  enter(arg = {}) {
    if (!L.built) frame();
    if (arg.settings) { L.page = arg.settings; L.view = "settings"; }
    else if (arg.clip) { L.view = "recent"; L.q = L.qShown = ""; }
    else if (L.view === "settings" && !arg.keep) L.view = "settings";
    drawNav();
    if (L.view === "settings") { drawSettings(); $(`#pt-${L.page}`)?.focus(); return; }
    drawMain();
    if (arg.clip) { const i = L.list.findIndex((c) => c.id === arg.clip); setActive(Math.max(0, i)); }
    else (L.state === "welcome" ? $("[data-welcome]") : $("#lq"))?.focus();
  },
  leave() { $(".toastmsg", scene)?.remove(); },
  keys,
  resize() { if (L.built && L.view !== "settings") drawPreview(); },
  state: L,
};
}
