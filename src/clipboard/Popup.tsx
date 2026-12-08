// The clipboard popup (Win+V style). The window is the popup: it never resizes, and Rust
// shows it at the text cursor. Only the rows on screen are drawn.
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import type { Clip } from "../types/clip";
import { ClipThumb } from "../components/ClipThumb";
import { clipThumbUrl } from "../lib/media";
import { perfMark } from "../lib/perf";
import { useNativeDrag } from "../lib/useNativeDrag";
import { FILTERS, ICONS, ROW_HEIGHT, ago, appName, detail, highlight, keyCommand, leadIcon, oneLine, type IconName, type PopupModel } from "./model";

const Icon = ({ name }: { name: IconName }) => <i className="ic" aria-hidden="true">{ICONS[name]}</i>;
const Kbd = ({ children }: { children: ReactNode }) => <kbd>{children}</kbd>;

type Item = { key: string; icon: IconName; label: string; keys?: string; danger?: boolean; run: () => void } | "-";
type Anchor = { left: number; top: number; right: number; bottom: number };
type MenuState = { items: Item[]; anchor: Anchor; point: boolean; label: string };

/** A press outside an open menu closes it and is used up, as in Windows menus: pressing the
 *  button that opened it closes it instead of opening it again, and a row behind it is not
 *  pasted. The guard outlives the menu, so it is a window listener that removes itself. */
function swallowNextClick() {
  const stop = (e: Event) => { e.preventDefault(); e.stopPropagation(); done(); };
  const done = () => { removeEventListener("click", stop, true); removeEventListener("pointerdown", later, true); clearTimeout(timer); };
  // A later press (the click never came: the pointer was dragged away) ends the guard.
  const later = () => done();
  addEventListener("click", stop, true);
  const timer = setTimeout(done, 1500);
  setTimeout(() => addEventListener("pointerdown", later, true), 0);
}

/** A menu placed by a rectangle taken at click time: a virtual list may replace the clicked row.
 *  It is measured while transparent (not hidden), so it can take focus at once. */
function Menu({ menu, onClose }: { menu: MenuState; onClose: (refocus: boolean) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({ opacity: 0 });
  useLayoutEffect(() => {
    const el = ref.current!;
    const r = menu.anchor, floor = innerHeight - 4, roof = 4;
    const below = floor - (r.bottom + 4), above = r.top - 4 - roof;
    const up = el.scrollHeight > below && above > below;
    const maxHeight = Math.max(96, up ? above : below);
    el.style.maxHeight = `${maxHeight}px`;
    const { width, height } = el.getBoundingClientRect();
    const x = Math.max(4, Math.min(menu.point ? r.left : r.right - width, innerWidth - width - 4));
    const y = Math.max(roof, Math.min(up ? r.top - 4 - height : r.bottom + 4, floor - height));
    setStyle({ left: x, top: y, maxHeight });
    el.querySelector<HTMLButtonElement>("button")?.focus();
  }, [menu]);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (ref.current?.contains(e.target as Node)) return;
      swallowNextClick();
      onClose(false);
    };
    const gone = () => onClose(false);
    const wheel = (e: WheelEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(false); };
    addEventListener("pointerdown", away, true);
    addEventListener("wheel", wheel, { capture: true, passive: true });
    addEventListener("blur", gone);
    addEventListener("resize", gone);
    return () => {
      removeEventListener("pointerdown", away, true);
      removeEventListener("wheel", wheel, true);
      removeEventListener("blur", gone);
      removeEventListener("resize", gone);
    };
  }, [onClose]);
  const keys = (e: ReactKeyboardEvent) => {
    const buttons = [...ref.current!.querySelectorAll<HTMLButtonElement>("button")];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const go = (i: number) => { e.preventDefault(); buttons[(i + buttons.length) % buttons.length]?.focus(); };
    e.stopPropagation();
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(buttons.length - 1);
    else if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); onClose(true); }
  };
  return <div ref={ref} className="menu" role="menu" aria-label={menu.label} style={style} onKeyDown={keys}>
    {menu.items.map((item, i) => item === "-" ? <hr key={i} /> :
      <button key={item.key} type="button" role="menuitem" className={item.danger ? "danger" : undefined} onClick={() => { onClose(true); item.run(); }}>
        <Icon name={item.icon} /><span>{item.label}</span><small>{item.keys ?? ""}</small>
      </button>)}
  </div>;
}

function Lead({ clip }: { clip: Clip }) {
  if (clip.clip_type === "image" || clip.clip_type === "file") {
    return <span className="lead thumb"><ClipThumb clip={clip} size="sm" alt="" fallback={<Icon name={leadIcon(clip)} />} /></span>;
  }
  return <span className="lead"><Icon name={leadIcon(clip)} /></span>;
}

type RowActions = { paste: (index: number) => void; pin: (index: number) => void; menu: (index: number, anchor: Anchor, point: boolean) => void; drag: (index: number) => void };

/** Rows redraw only when their own clip, place, selection or search change. */
const Row = memo(function Row({ clip, index, active, search, count, actions }: {
  clip: Clip; index: number; active: boolean; search: string; count: number; actions: RowActions;
}) {
  const [before, match, after] = highlight(oneLine(clip), search);
  const kind = clip.clip_type === "code" ? "txt code" : clip.clip_type === "link" ? "txt link" : "txt";
  // A press that moves becomes a drag into another app; a press that does not is a click.
  const dragged = useRef(false);
  const drag = useNativeDrag(() => { dragged.current = true; actions.drag(index); });
  return <div className="row" role="option" id={`opt-${clip.id}`} aria-selected={active} aria-setsize={count} aria-posinset={index + 1}
    style={{ height: ROW_HEIGHT, transform: `translateY(${index * ROW_HEIGHT + 4}px)` }}
    title="Drag into any app"
    {...drag}
    onPointerDown={e => { dragged.current = false; if (!(e.target as Element).closest(".rb")) drag.onPointerDown(e); }}
    onClick={e => { if (dragged.current) { dragged.current = false; return; } if (!(e.target as Element).closest(".rb")) actions.paste(index); }}
    onContextMenu={e => { e.preventDefault(); actions.menu(index, { left: e.clientX, top: e.clientY, right: e.clientX, bottom: e.clientY }, true); }}>
    <span className="num" aria-hidden="true">{index < 9 ? index + 1 : ""}</span>
    <Lead clip={clip} />
    <span className="body">
      <span className={kind}>{before}{match && <mark>{match}</mark>}{after}</span>
      <span className="meta">{appName(clip)} · {ago(clip.created_at)} · {detail(clip)}</span>
    </span>
    <span className="trail">
      {clip.is_pinned && <span className="pinmark" title="Pinned"><Icon name="pin" /></span>}
      <button className="rb" type="button" tabIndex={-1} aria-label={clip.is_pinned ? "Unpin" : "Pin"} title={clip.is_pinned ? "Unpin (Ctrl+P)" : "Pin (Ctrl+P)"} onClick={() => actions.pin(index)}><Icon name={clip.is_pinned ? "unpin" : "pin"} /></button>
      <button className="rb" type="button" tabIndex={-1} aria-label="More actions" title="More actions (Ctrl+K)" onClick={e => actions.menu(index, e.currentTarget.getBoundingClientRect(), false)}><Icon name="more" /></button>
    </span>
  </div>;
});

function Preview({ clip, canPaste, onClose, model }: { clip: Clip; canPaste: boolean; onClose: () => void; model: PopupModel }) {
  const text = clip.text_content ?? "";
  // A whole clip can be megabytes; the preview shows the start of it.
  const shown = text.length > 20000 ? `${text.slice(0, 20000)}\n…` : text;
  return <aside className="prev" aria-label="Preview">
    <header><Icon name={leadIcon(clip)} /><span>{appName(clip)} · {ago(clip.created_at)} · {detail(clip)}</span>
      <button className="ib" type="button" aria-label="Close preview" title="Close preview (←)" onClick={onClose}><Icon name="close" /></button></header>
    {clip.clip_type === "image" || clip.clip_type === "file"
      ? <div className="pbody media"><img alt={clip.clip_type === "image" ? "Preview of the image" : "First page of the PDF"} src={clipThumbUrl(clip, "md")} /></div>
      : <div className={clip.clip_type === "code" ? "pbody code" : "pbody"} tabIndex={0} aria-label="Clip text">{shown}</div>}
    <footer>
      <button className="btn primary" type="button" onClick={() => void model.paste(clip)}><Icon name={canPaste ? "paste" : "copy"} />{canPaste ? "Paste" : "Copy"}</button>
      {clip.clip_type === "link" && <button className="btn" type="button" onClick={() => void model.openLink(clip)}><Icon name="open" />Open</button>}
      {clip.clip_type === "image" && <button className="btn" type="button" onClick={() => void model.leave("edit", clip)}><Icon name="edit" />Edit</button>}
      <button className="btn" type="button" onClick={() => void model.togglePin(clip)}><Icon name={clip.is_pinned ? "unpin" : "pin"} />{clip.is_pinned ? "Unpin" : "Pin"}</button>
      <button className="btn danger" type="button" onClick={() => void model.remove(clip)}><Icon name="del" />Delete</button>
    </footer>
  </aside>;
}

function Empty({ model, error, search, filter }: { model: PopupModel; error: string | null; search: string; filter: string }) {
  if (error) return <div className="state" role="alert"><h3>Couldn’t load your clips</h3><p>Your clips are safe. {error}</p><button className="btn" type="button" onClick={() => model.clips.refresh()}>Try again</button></div>;
  if (search) return <div className="state"><h3>No clips match “{search}”</h3><p>Search looks at the text and the app name.</p><button className="btn" type="button" onClick={() => model.setSearch("")}>Clear search <Kbd>Esc</Kbd></button></div>;
  if (filter === "pinned") return <div className="state"><h3>No pinned clips</h3><p>Pin a clip with Ctrl+P to keep it at hand. Pinned clips are never cleared.</p></div>;
  if (filter !== "all") return <div className="state"><h3>No {FILTERS.find(f => f.id === filter)!.label.toLowerCase()} yet</h3><p>They appear here as soon as you copy one.</p></div>;
  return <div className="state"><h3>Nothing copied yet</h3><p>Copy text, a link or an image with Ctrl+C. It shows up here.</p></div>;
}

export function ClipboardPopup({ model }: { model: PopupModel }) {
  const view = useSyncExternalStore(model.subscribe, model.getSnapshot);
  const list = useSyncExternalStore(model.clips.subscribe, model.clips.getSnapshot);
  const input = useRef<HTMLInputElement>(null);
  const lb = useRef<HTMLDivElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [first, setFirst] = useState(0);
  const [height, setHeight] = useState(300);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const clip = list.clips[view.active];
  const canPaste = view.session?.can_paste ?? true;

  useEffect(() => {
    const el = lb.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setHeight(el.clientHeight || 300));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // Each opening starts at the top with the search focused; first_paint closes the timing log.
  useEffect(() => {
    if (!view.opens) return;
    setMenu(null);
    input.current?.focus({ preventScroll: true });
    if (lb.current) lb.current.scrollTop = 0;
    const frame = requestAnimationFrame(() => perfMark("quick", "first_paint"));
    return () => cancelAnimationFrame(frame);
  }, [view.opens]);
  useEffect(() => { if (!view.session) setMenu(null); }, [view.session]);
  useEffect(() => { model.clamp(); }, [list.clips, model]);
  useEffect(() => {
    const el = lb.current;
    if (!el) return;
    const y = view.active * ROW_HEIGHT + 4;
    if (y < el.scrollTop) el.scrollTop = y - 4;
    else if (y + ROW_HEIGHT > el.scrollTop + el.clientHeight) el.scrollTop = y + ROW_HEIGHT - el.clientHeight + 4;
  }, [view.active]);
  useEffect(() => {
    const notice = view.notice;
    if (!notice || notice.keep) return;
    const timer = setTimeout(() => { if (model.getSnapshot().notice === notice) model.say(null); }, notice.kind === "error" ? 9000 : 6000);
    return () => clearTimeout(timer);
  }, [view.notice, model]);

  const refocus = () => input.current?.focus({ preventScroll: true });
  const rowItems = (c: Clip): Item[] => [
    { key: "paste", icon: canPaste ? "paste" : "copy", label: canPaste ? "Paste" : "Copy", keys: "Enter", run: () => void model.paste(c) },
    ...(canPaste ? [{ key: "copy", icon: "copy", label: "Copy", keys: "Ctrl+C", run: () => void model.paste(c, true) } as Item] : []),
    { key: "pin", icon: c.is_pinned ? "unpin" : "pin", label: c.is_pinned ? "Unpin" : "Pin", keys: "Ctrl+P", run: () => void model.togglePin(c) },
    ...(c.clip_type === "image" ? [{ key: "edit", icon: "edit", label: "Edit image", keys: "Ctrl+E", run: () => void model.leave("edit", c) } as Item] : []),
    ...(c.clip_type === "link" ? [{ key: "open", icon: "open", label: "Open link", keys: "Ctrl+Enter", run: () => void model.openLink(c) } as Item] : []),
    { key: "show", icon: "library", label: "Show in Library", run: () => void model.leave("reveal", c) },
    "-",
    { key: "del", icon: "del", label: "Delete", keys: "Delete", danger: true, run: () => void model.remove(c) },
  ];
  const openRowMenu = (index: number, anchor: Anchor, point = false) => {
    const c = list.clips[index];
    if (!c) return;
    model.select(index);
    setMenu({ items: rowItems(c), anchor, point, label: "Clip actions" });
  };
  const openHeadMenu = (anchor: Anchor) => setMenu({
    anchor, point: false, label: "More options", items: [
      { key: "history", icon: "library", label: "Open Library", run: () => void model.leave("reveal") },
      { key: "skip", icon: "shield", label: "Don’t save the next copy", run: () => void model.ignoreNext() },
      { key: "clear", icon: "del", label: "Clear unpinned clips…", run: () => void model.askClear() },
      "-",
      { key: "settings", icon: "settings", label: "Settings", run: () => void model.leave("settings") },
    ],
  });

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Tab") {
      const focusable = [...pop.current!.querySelectorAll<HTMLElement>("input,button:not([disabled]),[tabindex='0']")].filter(n => n.tabIndex >= 0 && n.offsetParent);
      const at = focusable.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && at <= 0) { e.preventDefault(); focusable[focusable.length - 1]?.focus(); }
      else if (!e.shiftKey && at === focusable.length - 1) { e.preventDefault(); focusable[0]?.focus(); }
      return;
    }
    const target = e.target as HTMLElement;
    const field = input.current!;
    const command = keyCommand(e.nativeEvent, {
      inSearch: target === field || target === lb.current, typing: target === field,
      caretAtEnd: target !== field || (field.selectionStart === field.value.length && field.selectionEnd === field.value.length),
      caretAtStart: target !== field || (field.selectionStart === 0 && field.selectionEnd === 0),
      textSelected: target === field && field.selectionStart !== field.selectionEnd,
      search: view.search, preview: !!view.preview, clip, canUndo: model.canUndo(),
    });
    if (!command) return;
    e.preventDefault();
    const page = Math.max(1, Math.floor(height / ROW_HEIGHT) - 1);
    switch (command.type) {
      case "escape": model.escape(); if (document.activeElement !== field) refocus(); break;
      case "search": refocus(); field.select(); break;
      case "move": model.select(view.active + command.by); break;
      case "page": model.select(view.active + command.by * page); break;
      case "paste": void model.paste(command.index === undefined ? clip : list.clips[command.index]); break;
      case "open-link": void model.openLink(clip); break;
      case "preview": void model.showPreview(command.on); break;
      case "delete": void model.remove(clip); break;
      case "pin": void model.togglePin(clip); break;
      case "undo": void model.undo(); break;
      case "edit": void model.leave("edit", clip); break;
      case "copy": void model.paste(clip, true); break;
      case "menu": {
        if (!clip) break;
        const row = document.getElementById(`opt-${clip.id}`)?.getBoundingClientRect();
        const more = row ? { left: row.right - 36, top: row.top, right: row.right - 8, bottom: row.bottom - 8 } : field.getBoundingClientRect();
        openRowMenu(view.active, more);
        break;
      }
    }
  };

  // Rows call the latest handlers through a stable object, so memoised rows stay untouched.
  const latest = useRef<RowActions>(null!);
  latest.current = {
    paste: index => { model.select(index); void model.paste(list.clips[index]); },
    pin: index => { model.select(index); void model.togglePin(list.clips[index]); refocus(); },
    menu: (index, anchor, point) => openRowMenu(index, anchor, point),
    drag: index => { model.select(index); setMenu(null); void model.drag(list.clips[index]); },
  };
  const actions = useMemo<RowActions>(() => ({
    paste: index => latest.current.paste(index),
    pin: index => latest.current.pin(index),
    menu: (index, anchor, point) => latest.current.menu(index, anchor, point),
    drag: index => latest.current.drag(index),
  }), []);

  const count = list.clips.length;
  const from = Math.max(0, first - 4);
  const to = Math.min(count, first + Math.ceil(height / ROW_HEIGHT) + 5);
  const loading = list.loading && !count;
  const notice = view.notice;
  const second = clip?.clip_type === "image" ? <span><Kbd>Ctrl E</Kbd> Edit</span> : clip?.clip_type === "link" ? <span><Kbd>Ctrl ↵</Kbd> Open</span> : <span><Kbd>→</Kbd> Preview</span>;

  return <div ref={pop} className="pop" role="dialog" aria-label="Clipboard" onKeyDown={onKeyDown}>
    <div className="phead">
      <label className="search"><Icon name="search" />
        <input ref={input} type="text" role="combobox" aria-expanded="true" aria-controls="lb" aria-autocomplete="list"
          aria-activedescendant={clip ? `opt-${clip.id}` : undefined} aria-label="Search clipboard" placeholder="Search clipboard"
          autoComplete="off" spellCheck={false} maxLength={200} value={view.search} onChange={e => model.setSearch(e.target.value)} />
        {view.search && <button className="clear" type="button" aria-label="Clear search" onClick={() => { model.setSearch(""); refocus(); }}><Icon name="close" /></button>}
      </label>
      <button className="ib" type="button" aria-pressed={view.paused} disabled={view.busy}
        aria-label={view.paused ? "Resume saving copies" : "Pause saving copies"} title={view.paused ? "Resume saving copies" : "Pause saving copies"}
        onClick={() => void model.togglePaused()}><Icon name={view.paused ? "play" : "pause"} /></button>
      <button className="ib" type="button" aria-haspopup="menu" aria-expanded={menu?.label === "More options"} aria-label="More options" title="More options"
        onClick={e => openHeadMenu(e.currentTarget.getBoundingClientRect())}><Icon name="more" /></button>
    </div>
    <div className="chips" role="toolbar" aria-label="Show" onKeyDown={e => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      e.preventDefault(); e.stopPropagation();
      const at = FILTERS.findIndex(f => f.id === view.filter) + (e.key === "ArrowRight" ? 1 : -1);
      const next = FILTERS[(at + FILTERS.length) % FILTERS.length];
      model.setFilter(next.id);
      requestAnimationFrame(() => pop.current?.querySelector<HTMLButtonElement>(`[data-filter="${next.id}"]`)?.focus());
    }}>
      {FILTERS.map(f => <button key={f.id} className="chip" type="button" data-filter={f.id} aria-pressed={view.filter === f.id} tabIndex={view.filter === f.id ? 0 : -1}
        aria-label={f.icon ? f.label : undefined} title={f.icon ? f.label : undefined} onClick={() => { model.setFilter(f.id); refocus(); }}>
        {f.icon ? <Icon name={f.icon} /> : f.label}</button>)}
    </div>
    {view.paused && <div className="banner"><Icon name="pause" /><span>Paused. New copies aren’t saved.</span><button type="button" onClick={() => void model.togglePaused()}>Resume</button></div>}
    {view.confirm && <div className="banner confirm" role="alertdialog" aria-label="Clear unpinned clips">
      <Icon name="del" /><span>Move {view.confirm.count.toLocaleString("en-US")} unpinned clips to Trash? Pinned clips stay.</span>
      <button type="button" autoFocus onClick={() => { model.cancelClear(); refocus(); }}>Cancel</button>
      <button type="button" disabled={view.busy} onClick={() => { void model.confirmClear(); refocus(); }}>Move</button>
    </div>}
    <div className="stage">
      <div ref={lb} className="lb" id="lb" role="listbox" aria-label="Clips" aria-busy={list.loading} tabIndex={-1} onScroll={e => setFirst(Math.floor(e.currentTarget.scrollTop / ROW_HEIGHT))}>
        {loading ? <div className="spacer" aria-hidden="true">{Array.from({ length: 7 }, (_, i) =>
          <div key={i} className="skel" style={{ top: 12 + i * ROW_HEIGHT, height: ROW_HEIGHT - 24 }}><i style={{ width: 32, height: 24 }} /><i style={{ flex: 1, height: 10, maxWidth: 220 - (i % 3) * 40 }} /></div>)}</div>
          : !count ? <Empty model={model} error={list.error} search={view.search.trim()} filter={view.filter} />
          : <div className="spacer" style={{ height: count * ROW_HEIGHT + 8 }}>
            {list.clips.slice(from, to).map((c, i) => <Row key={c.id} clip={c} index={from + i} active={from + i === view.active} search={view.search} count={count} actions={actions} />)}
          </div>}
        {list.hasMore && count > 0 && <button className="more" type="button" disabled={list.loading}
          onClick={() => model.clips.load({ ...list.query, offset: list.query.offset + 40 }, true)}>Show more</button>}
      </div>
      {view.preview && <Preview clip={view.preview} canPaste={canPaste} model={model} onClose={() => { void model.showPreview(false); refocus(); }} />}
    </div>
    <div className="foot" role="status" aria-live="polite">
      {notice ? <>
        <span className={`msg ${notice.kind ?? ""}`}>{notice.icon && <Icon name={notice.icon} />}<span>{notice.text}</span></span>
        {notice.undo && <button className="act" type="button" disabled={view.busy} onClick={() => { void model.undo(); refocus(); }}>Undo</button>}
      </> : count ? <>
        <span><Kbd>↵</Kbd> {canPaste ? "Paste" : "Copy"}</span>{second}<span><Kbd>Ctrl K</Kbd> More</span>
      </> : <span><Kbd>Esc</Kbd> Close</span>}
    </div>
    {menu && <Menu menu={menu} onClose={refocusAfter => { setMenu(null); if (refocusAfter) refocus(); }} />}
  </div>;
}
