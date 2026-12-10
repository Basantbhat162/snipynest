// The Library window: every saved clip, a preview, selection tools, Trash and Settings.
// It replaces the right-side History sidebar (ADR 0027). Rust shows, hides and places it
// (src-tauri/src/window/library.rs), as a normal window or as a side panel docked to a
// screen edge (ADR 0029, src-tauri/src/window/panel.rs); the panel draws a compact layout.
import { memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useVirtualizer } from "@tanstack/react-virtual";
import { HistoryController, filterFor, type LibraryView } from "../lib/history";
import { ICONS, ago, appName, oneLine, detail, duration, size, highlight, leadIcon, type IconName } from "../lib/clipText";
import { clipThumbUrl, clipVideoUrl } from "../lib/media";
import { ClipThumb } from "../components/ClipThumb";
import { AnnotatorModal } from "../components/AnnotatorModal";
import { VideoEditorModal } from "../components/VideoEditorModal";
import { Dialog } from "../components/Dialog";
import { readDraft } from "../annotation/drafts";
import { useNativeDrag } from "../lib/useNativeDrag";
import { swallowNextClick } from "../lib/menuGuard";
import { useStableHandlers } from "../lib/useStableHandlers";
import { selectionAfterDrop, selectRange } from "../lib/selection";
import { eraseMessage, skipMessage, type SkipReason } from "../lib/privacy";
import { perfMark } from "../lib/perf";
import { Settings, type Page } from "./Settings";
import { NAV, TITLES, navCounts, clipsN, buildItems, gridColumns, tileHeight, HEAD_HEIGHT, ROW_HEIGHT, libraryKey, pressStartsDrag, type Section, type Mode } from "./model";
import type { Clip, ClipFilter, Preferences, StorageStats } from "../types/clip";
import "../App.css";
import "./library.css";

async function timedQuery(filter: ClipFilter) {
  perfMark("history", "start");
  const clips = await invoke<Clip[]>("get_clips", { filter });
  perfMark("history", "received", `rows=${clips.length}`);
  return clips;
}

type Undo = { kind: "batch"; token: string };
type Notice = { text: string; error?: boolean; undo?: Undo };
type Confirm =
  | { kind: "purge"; ids: string[] }
  | { kind: "empty"; count: number }
  | { kind: "trash-all"; includePinned: boolean };

const MODE_KEY = "snipynest.library.mode";
/** What Rust made the window: a side panel (and how) or a normal window. */
export type Layout = { panel: boolean; side: "left" | "right"; keepOpen: boolean; pushAside: boolean; width: number };
const PANEL_MIN = 320, PANEL_MAX = 600, PANEL_DEFAULT = 380;
const NARROW = "(max-width: 1000px)";

function Ic({ name }: { name: IconName }) {
  return <i className="ic" aria-hidden="true">{ICONS[name]}</i>;
}

function useMedia(query: string) {
  const [match, setMatch] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const change = () => setMatch(list.matches);
    list.addEventListener("change", change);
    return () => list.removeEventListener("change", change);
  }, [query]);
  return match;
}

const isText = (clip: Clip) => clip.clip_type === "text" || clip.clip_type === "code" || clip.clip_type === "link";

type RowActions = {
  click: (index: number, event: ReactMouseEvent) => void;
  check: (index: number, range: boolean) => void;
  double: (index: number) => void;
  drag: (id: string) => void;
  /** Opens the clip's menu at a rectangle taken now: the virtual list may replace the row. */
  menu: (index: number, anchor: Anchor, point: boolean) => void;
  copy: (index: number) => void;
  pin: (index: number) => void;
  edit: (index: number) => void;
};
type Anchor = { left: number; top: number; right: number; bottom: number };
const rect = (el: Element): Anchor => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };

function Highlighted({ text, query }: { text: string; query: string }) {
  const [before, match, after] = highlight(text, query);
  return <>{before}{match && <mark>{match}</mark>}{after}</>;
}

/** One clip in the list. Memoised: it re-renders only when its own props change. */
const Row = memo(function Row({ clip, index, active, checked, query, trash, tools, menuOpen, actions }: {
  clip: Clip; index: number; active: boolean; checked: boolean; query: string; trash: boolean;
  /** The side panel shows Edit, Copy, Pin and More on the row under the pointer. */
  tools: boolean; menuOpen: boolean; actions: RowActions;
}) {
  const dragged = useRef(false);
  const drag = useNativeDrag(() => { if (!trash) { dragged.current = true; actions.drag(clip.id); } });
  const media = clip.clip_type === "image" || clip.clip_type === "file" || clip.clip_type === "video";
  return (
    <div
      role="option"
      id={`clip-${clip.id}`}
      aria-selected={checked}
      className={"lrow" + (menuOpen ? " mopen" : "")}
      data-active={active || undefined}
      {...(trash ? {} : drag)}
      onPointerDown={event => { dragged.current = false; if (!trash && pressStartsDrag(event.target)) drag.onPointerDown(event); }}
      onClick={event => { if (dragged.current) { dragged.current = false; return; } if (!(event.target as Element).closest(".rb")) actions.click(index, event); }}
      onDoubleClick={event => { if (!(event.target as Element).closest(".rb")) actions.double(index); }}
      onContextMenu={event => { event.preventDefault(); actions.menu(index, { left: event.clientX, top: event.clientY, right: event.clientX, bottom: event.clientY }, true); }}
    >
      <span className="cb" aria-hidden="true" onClick={event => { event.stopPropagation(); actions.check(index, event.shiftKey); }}><Ic name="check" /></span>
      <span className="lead">
        {media ? <ClipThumb clip={clip} size="sm" alt="" fallback={<Ic name={leadIcon(clip)} />} /> : <Ic name={leadIcon(clip)} />}
      </span>
      <span className="body">
        <span className={"txt" + (clip.clip_type === "code" ? " code" : clip.clip_type === "link" ? " link" : "")}>
          <Highlighted text={oneLine(clip) || "Empty clip"} query={query} />
        </span>
        <span className="meta">{appName(clip)} · {detail(clip)}</span>
      </span>
      <span className="pinmark" title={clip.is_pinned ? "Pinned" : undefined}>{clip.is_pinned && <Ic name="pin" />}</span>
      <span className="when">{ago(trash && clip.deleted_at ? clip.deleted_at : clip.created_at)}</span>
      {tools && !trash && (
        <span className="racts">
          {(clip.clip_type === "image" || clip.clip_type === "video") && <button className="ib rb" type="button" tabIndex={-1} aria-label="Edit" title="Edit (Ctrl+E)" onClick={() => actions.edit(index)}><Ic name="edit" /></button>}
          <button className="ib rb" type="button" tabIndex={-1} aria-label="Copy" title="Copy (Enter)" onClick={() => actions.copy(index)}><Ic name="copy" /></button>
          <button className="ib rb" type="button" tabIndex={-1} aria-label={clip.is_pinned ? "Unpin" : "Pin"} title={`${clip.is_pinned ? "Unpin" : "Pin"} (Ctrl+P)`} onClick={() => actions.pin(index)}><Ic name={clip.is_pinned ? "unpin" : "pin"} /></button>
          <button className="ib rb" type="button" tabIndex={-1} aria-label="More actions" title="More (Shift+F10)" aria-haspopup="menu" aria-expanded={menuOpen}
            onClick={event => actions.menu(index, rect(event.currentTarget), false)}><Ic name="more" /></button>
        </span>
      )}
    </div>
  );
});

/** One clip in the grid. */
const Tile = memo(function Tile({ clip, index, active, checked, actions }: {
  clip: Clip; index: number; active: boolean; checked: boolean; actions: RowActions;
}) {
  const dragged = useRef(false);
  const drag = useNativeDrag(() => { dragged.current = true; actions.drag(clip.id); });
  const media = clip.clip_type === "image" || clip.clip_type === "file" || clip.clip_type === "video";
  return (
    <div
      role="option"
      id={`clip-${clip.id}`}
      aria-selected={checked}
      aria-label={`${oneLine(clip) || "Empty clip"}, ${appName(clip)}`}
      className="tile"
      data-active={active || undefined}
      onContextMenu={event => { event.preventDefault(); actions.menu(index, { left: event.clientX, top: event.clientY, right: event.clientX, bottom: event.clientY }, true); }}
      {...drag}
      onPointerDown={event => { dragged.current = false; if (pressStartsDrag(event.target)) drag.onPointerDown(event); }}
      onClick={event => { if (dragged.current) { dragged.current = false; return; } actions.click(index, event); }}
      onDoubleClick={() => actions.double(index)}
    >
      <span className="cb" aria-hidden="true" onClick={event => { event.stopPropagation(); actions.check(index, event.shiftKey); }}><Ic name="check" /></span>
      <div className="tim">
        {media ? <ClipThumb clip={clip} size="md" alt="" fallback={<Ic name={leadIcon(clip)} />} /> : <span className="tic"><Ic name={leadIcon(clip)} /></span>}
        {clip.clip_type === "video" && <span className="dur">{duration(clip.duration_ms ?? 0)}</span>}
      </div>
      <div className="meta"><span className="txt">{oneLine(clip) || "Empty clip"}</span><span>{appName(clip)} · {ago(clip.created_at)}</span></div>
    </div>
  );
});

type RowItem = { label: string; icon: IconName; keys?: string; danger?: boolean; run: () => void } | "-";
type RowMenuState = { id: string; anchor: Anchor; point: boolean; items: RowItem[] };

/** A clip's menu, placed from a rectangle taken when it opened. It flips above when there is no
 *  room below, scrolls when it is taller than the window, and closes like a Windows menu. */
function RowMenu({ menu, onClose }: { menu: RowMenuState; onClose: (refocus: boolean) => void }) {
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
    const away = (e: PointerEvent) => { if (ref.current?.contains(e.target as Node)) return; swallowNextClick(); onClose(false); };
    const wheel = (e: WheelEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(false); };
    const gone = () => onClose(false);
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
  return (
    <div ref={ref} className="lmenu rmenu" role="menu" aria-label="Clip actions" style={style} onKeyDown={keys}>
      {menu.items.map((item, i) => item === "-" ? <hr key={i} /> : (
        <button key={item.label} type="button" role="menuitem" className={item.danger ? "danger" : undefined} onClick={() => { onClose(true); item.run(); }}>
          <Ic name={item.icon} /><span>{item.label}</span><small>{item.keys ?? ""}</small>
        </button>
      ))}
    </div>
  );
}

/** The drag control in the selection bar: drags every selected clip into another app. */
function DragSelected({ disabled, onDrag }: { disabled: boolean; onDrag: () => void }) {
  const drag = useNativeDrag(() => { if (!disabled) onDrag(); });
  return <button className="btn" type="button" disabled={disabled} aria-label="Drag" title="Drag the selected clips into another app" {...drag}><Ic name="select" /><span className="bl">Drag</span></button>;
}

type MenuItem = { label: string; onSelect: () => void; disabled?: boolean; danger?: boolean; checked?: boolean; radio?: boolean; separator?: boolean };
function Menu({ label, items, icon = "more" }: { label: string; items: MenuItem[]; icon?: IconName }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
    // A press anywhere else, the opening button included, only closes the menu (as in Windows).
    const away = (event: PointerEvent) => { if (menu.current?.contains(event.target as Node)) return; swallowNextClick(); setOpen(false); };
    const wheel = (event: WheelEvent) => { if (!menu.current?.contains(event.target as Node)) setOpen(false); };
    const gone = () => setOpen(false);
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("wheel", wheel, { capture: true, passive: true });
    window.addEventListener("blur", gone);
    window.addEventListener("resize", gone);
    return () => { window.removeEventListener("pointerdown", away, true); window.removeEventListener("wheel", wheel, true); window.removeEventListener("blur", gone); window.removeEventListener("resize", gone); };
  }, [open]);
  const close = () => { setOpen(false); button.current?.focus(); };
  return (
    <div className="menuwrap">
      <button ref={button} className="ib" type="button" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(true)}><Ic name={icon} /></button>
      {open && (
        <div
          ref={menu}
          className="lmenu"
          role="menu"
          aria-label={label}
          onKeyDown={event => {
            const entries = [...(menu.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])];
            const at = entries.indexOf(document.activeElement as HTMLButtonElement);
            if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); event.stopPropagation(); close(); }
            else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const next = entries[(at + (event.key === "ArrowDown" ? 1 : -1) + entries.length) % entries.length];
              next?.focus();
            }
            else if (event.key === "Home" || event.key === "End") { event.preventDefault(); entries[event.key === "Home" ? 0 : entries.length - 1]?.focus(); }
          }}
        >
          {items.map(item => item.separator ? <hr key={item.label} /> : (
            <button key={item.label} type="button" role={item.checked === undefined ? "menuitem" : item.radio ? "menuitemradio" : "menuitemcheckbox"}
              aria-checked={item.checked} className={(item.danger ? "danger" : "") + (item.checked !== undefined ? " checkable" : "")} disabled={item.disabled}
              onClick={() => { close(); item.onSelect(); }}>
              {item.checked !== undefined && <span className="mcheck" aria-hidden="true">{item.checked ? <Ic name="check" /> : null}</span>}{item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The panel's inner edge: drag (or arrow keys) to make the panel wider or narrower.
 *  The width follows the pointer live; the end is saved. Double-click resets it. */
function PanelGrip({ layout, onWidth, onDone }: { layout: Layout; onWidth: (width: number) => void; onDone: (width: number) => void }) {
  const drag = useRef<{ id: number; edge: number; width: number; frame: number } | null>(null);
  const clamp = (w: number) => Math.round(Math.max(PANEL_MIN, Math.min(PANEL_MAX, w)));
  const widthAt = (screenX: number) => clamp(layout.side === "right" ? drag.current!.edge - screenX : screenX - drag.current!.edge);
  return (
    <div className="pgrip" role="separator" aria-orientation="vertical" aria-label="Panel width" tabIndex={0}
      aria-valuemin={PANEL_MIN} aria-valuemax={PANEL_MAX} aria-valuenow={layout.width} title="Drag to resize · double-click for the default width"
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        // The far edge stays put while the near edge follows the pointer.
        const edge = layout.side === "right" ? window.screenX + window.outerWidth : window.screenX;
        drag.current = { id: event.pointerId, edge, width: layout.width, frame: 0 };
      }}
      onPointerMove={event => {
        const d = drag.current;
        if (!d || d.id !== event.pointerId) return;
        d.width = widthAt(event.screenX);
        if (!d.frame) d.frame = requestAnimationFrame(() => { if (drag.current) { drag.current.frame = 0; onWidth(drag.current.width); } });
      }}
      onPointerUp={event => { const d = drag.current; if (!d || d.id !== event.pointerId) return; drag.current = null; cancelAnimationFrame(d.frame); onDone(d.width); }}
      onLostPointerCapture={() => { const d = drag.current; if (d) { drag.current = null; cancelAnimationFrame(d.frame); onDone(d.width); } }}
      onDoubleClick={() => onDone(PANEL_DEFAULT)}
      onKeyDown={event => {
        const step = event.shiftKey ? 64 : 16;
        const grow = layout.side === "right" ? "ArrowLeft" : "ArrowRight", shrink = layout.side === "right" ? "ArrowRight" : "ArrowLeft";
        const next = event.key === grow ? layout.width + step : event.key === shrink ? layout.width - step : event.key === "Home" ? PANEL_MIN : event.key === "End" ? PANEL_MAX : null;
        if (next === null) return;
        event.preventDefault(); event.stopPropagation();
        onDone(clamp(next));
      }} />
  );
}

function Empty({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <div className="lempty"><h3>{title}</h3><p>{children}</p>{action}</div>;
}

export function Library() {
  const [history] = useState(() => new HistoryController(timedQuery));
  const { clips, loading, error, hasMore, view: loaded } = useSyncExternalStore(history.subscribe, history.getSnapshot);
  const [section, setSection] = useState<Section>("recent");
  const [lastView, setLastView] = useState<LibraryView>("recent");
  const view: LibraryView = section === "settings" ? lastView : section;
  const settings = section === "settings";
  const trash = view === "trash";
  const [page, setPage] = useState<Page>("general");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [mode, setModeState] = useState<Mode>(() => (localStorage.getItem(MODE_KEY) === "grid" ? "grid" : "list"));
  const setMode = (next: Mode) => { setModeState(next); localStorage.setItem(MODE_KEY, next); };
  const [active, setActive] = useState(0);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [rowMenu, setRowMenu] = useState<RowMenuState | null>(null);
  const [full, setFull] = useState<Clip | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Clip | null>(null);
  const [videoEditing, setVideoEditing] = useState<Clip | null>(null);
  const [quickCrop, setQuickCrop] = useState(false);
  const [draft, setDraft] = useState<Clip | null>(null);
  const dragPending = useRef(false);
  const [layout, setLayout] = useState<Layout | null>(null);
  const panel = !!layout?.panel;
  /** Set while the Library is a window only because the panel opened Settings or Trash. */
  const fromPanel = useRef(false);
  // A panel is always narrow: the preview slides over the list.
  const narrow = useMedia(NARROW) || panel;
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [width, setWidth] = useState(800);
  const now = useMemo(() => Date.now(), [clips]);

  const report = useCallback((e: unknown) => setNotice({ text: e instanceof Error ? e.message : String(e), error: true }), []);
  const say = (text: string, undo?: Undo) => setNotice({ text, undo });

  // ---------- data ----------
  const refreshStats = useCallback(async () => {
    try { setStats(await invoke<StorageStats>("get_storage_stats")); } catch (e) { report(e); }
  }, [report]);
  const current = useRef({ view, search, settings });
  current.current = { view, search, settings };
  const refreshCount = useCallback(async () => {
    const { view, search } = current.current;
    try {
      const n = await invoke<number>("count_clips", { filter: filterFor(view, search) });
      if (current.current.view === view && current.current.search === search) setCount(n);
    } catch { setCount(null); }
  }, []);
  const refreshAll = useCallback(async (atLeast = 0) => {
    if (!current.current.settings) await history.refresh(atLeast);
    void refreshStats();
    void refreshCount();
  }, [history, refreshStats, refreshCount]);

  // Search waits for a pause in typing; clearing applies at once.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query), query.trim() ? 150 : 0);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    if (settings) { history.invalidate(); return; }
    setLastView(section as LibraryView);
    history.clear();
    void history.load(section as LibraryView, search);
    setCount(null);
    void refreshCount();
    setActive(0);
    setChecked(new Set());
    anchor.current = null;
    setPreviewOpen(false);
    setRowMenu(null);
    listRef.current?.scrollTo({ top: 0 });
  }, [section, search, settings, history, refreshCount]);

  useEffect(() => {
    void invoke<Preferences>("get_preferences").then(setPreferences).catch(report);
    void invoke<string | null>("get_shortcut_error").then(message => { if (message) report(message); }).catch(report);
    void refreshStats();
    void readDraft().then(saved => setDraft(saved?.clip ?? null)).catch(() => {});
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(() => void refreshAll(), 120); };
    const subscriptions = [
      listen("new-clip", soon),
      listen("history-erased", soon),
      listen("clips-changed", soon),
      listen<Preferences>("preferences-changed", event => setPreferences(event.payload)),
      listen<{ dropped: boolean; error?: string }>("native-drag-end", event => { if (event.payload.error) report(event.payload.error); }),
      listen<{ message: string }>("capture-error", event => report(event.payload.message)),
      listen<{ reason: SkipReason }>("clip-skipped", event => { const text = skipMessage(event.payload.reason); if (text) say(text); }),
      listen("open-settings", () => setSection("settings")),
    ];
    subscriptions.forEach(subscription => subscription.catch(report));
    return () => {
      clearTimeout(refreshTimer);
      subscriptions.forEach(subscription => void subscription.then(unlisten => unlisten()).catch(() => {}));
    };
  }, [refreshAll, refreshStats, report]);

  // Rust says what the window is each time it shows: a panel opens with the search ready.
  useEffect(() => {
    void invoke<Layout>("get_library_layout").then(setLayout).catch(() => {});
    const subscription = listen<Layout>("library-layout", event => {
      setLayout(event.payload);
      if (event.payload.panel) fromPanel.current = false;
      if (event.payload.panel) requestAnimationFrame(() => { if (!document.querySelector("dialog[open]")) searchRef.current?.focus({ preventScroll: true }); });
    });
    return () => { void subscription.then(unlisten => unlisten()); };
  }, []);
  // The panel shows clips; Trash and Settings open the Library as a window.
  useEffect(() => { if (panel && (section === "settings" || section === "trash")) setSection("recent"); }, [panel]); // eslint-disable-line react-hooks/exhaustive-deps

  // Only the editors block closing the window (they ask before edits are lost).
  useEffect(() => {
    void invoke("set_interaction_active", { active: !!editing || !!videoEditing }).catch(report);
    return () => { void invoke("set_interaction_active", { active: false }).catch(() => {}); };
  }, [editing, videoEditing, report]);
  useEffect(() => {
    const subscription = listen<Clip>("quick-crop-request", event => {
      if (editingRef.current) { report("Close the current editor before opening Quick crop."); return; }
      setQuickCrop(true);
      setEditing(event.payload);
    });
    return () => { void subscription.then(unlisten => unlisten()); };
  }, [report]);
  const editingRef = useRef<Clip | null>(null);
  editingRef.current = editing ?? videoEditing;
  // Edit from the recording toast, or a recording saved with "Open the editor after recording".
  useEffect(() => {
    const subscription = listen<Clip>("video-edit-request", event => {
      if (editingRef.current) { report("Close the current editor before editing a recording."); return; }
      setVideoEditing(event.payload);
    });
    return () => { void subscription.then(unlisten => unlisten()); };
  }, [report]);

  // A clip chosen in the clipboard popup ("Show in Library"): load down to it, then select it.
  const reveal = useRef<{ id: string; position: number; tried: boolean } | null>(null);
  useEffect(() => {
    const subscription = listen<string>("reveal-clip", event => {
      const id = event.payload;
      void invoke<number | null>("locate_clip_in_history", { id, trash: false }).then(position => {
        if (position === null) throw new Error("This clip is no longer in the Library.");
        reveal.current = { id, position, tried: false };
        setQuery(""); setSearch(""); setSection("recent");
        if (current.current.view === "recent" && !current.current.search && !current.current.settings) void history.refresh(position + 1);
      }).catch(report);
    });
    return () => { void subscription.then(unlisten => unlisten()); };
  }, [history, report]);

  // ---------- layout ----------
  const grid = mode === "grid" && !trash && !panel;
  const cols = grid ? gridColumns(width) : 1;
  const { items, itemOf } = useMemo(() => buildItems(clips, view, mode, cols, now), [clips, view, mode, cols, now]);
  const tileH = tileHeight(width, cols);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => listRef.current,
    estimateSize: index => items[index]?.kind === "head" ? HEAD_HEIGHT : items[index]?.kind === "tiles" ? tileH : ROW_HEIGHT,
    getItemKey: index => items[index]?.key ?? index,
    overscan: 8,
  });
  useEffect(() => { virtualizer.measure(); }, [tileH, mode, virtualizer]);
  useLayoutEffect(() => {
    const element = listRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setWidth(Math.max(160, element.clientWidth - 16)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [settings]);
  const virtual = virtualizer.getVirtualItems();
  const lastVisible = virtual.length ? virtual[virtual.length - 1].index : -1;
  useEffect(() => {
    if (lastVisible >= items.length - 6 && hasMore && !loading && loaded) void history.more();
  }, [lastVisible, items.length, hasMore, loading, loaded, history]);

  useEffect(() => {
    const target = reveal.current;
    if (!target || loading || !loaded || loaded.view !== "recent" || loaded.search) return;
    const index = clips.findIndex(clip => clip.id === target.id);
    if (index >= 0) {
      reveal.current = null;
      setActive(index);
      requestAnimationFrame(() => { virtualizer.scrollToIndex(itemOf[index], { align: "center" }); listRef.current?.focus({ preventScroll: true }); });
    } else if (!target.tried && hasMore) {
      target.tried = true;
      void history.refresh(target.position + 1);
    } else {
      reveal.current = null;
      report("The Library changed while finding this clip. Search for it instead.");
    }
  }, [clips, loading, loaded, hasMore, history, itemOf, virtualizer, report]);

  // Keep the current clip and the selection valid as the list changes.
  useEffect(() => {
    setActive(previous => Math.max(0, Math.min(previous, clips.length - 1)));
    setChecked(previous => {
      if (!previous.size) return previous;
      const ids = new Set(clips.map(clip => clip.id));
      const next = new Set([...previous].filter(id => ids.has(id)));
      return next.size === previous.size ? previous : next;
    });
  }, [clips]);

  const activeClip: Clip | undefined = clips[active];
  // The preview shows the whole text: the list holds only the first 4096 characters.
  useEffect(() => {
    setFull(null);
    if (!activeClip || !isText(activeClip) || activeClip.char_count <= 4000) return;
    const id = activeClip.id;
    const timer = setTimeout(() => {
      void invoke<Clip | null>("get_clip_by_id", { id }).then(clip => { if (clip?.id === id) setFull(clip); }).catch(() => {});
    }, 120);
    return () => clearTimeout(timer);
  }, [activeClip?.id, activeClip?.char_count]);

  useEffect(() => {
    if (!notice || notice.error || notice.undo) return;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  // ---------- actions ----------
  async function run(action: () => Promise<void>) {
    if (busy || dragPending.current) return;
    setBusy(true);
    try { await action(); } catch (e) { report(e); } finally { setBusy(false); }
  }
  const scrollTo = (index: number) => {
    // The first clip scrolls to the very top, so its group heading shows too.
    if (index === 0) { listRef.current?.scrollTo({ top: 0 }); return; }
    const item = itemOf[index];
    if (item !== undefined) virtualizer.scrollToIndex(item, { align: "auto" });
  };
  const focusList = () => listRef.current?.focus({ preventScroll: true });
  const moveTo = (index: number, extend = false) => {
    if (!clips.length) return;
    const next = Math.max(0, Math.min(clips.length - 1, index));
    if (extend) {
      const from = anchor.current ?? clips[active]?.id ?? null;
      setChecked(previous => selectRange(previous, clips.map(clip => clip.id), from, clips[next].id, true));
      if (!anchor.current) anchor.current = from;
    } else anchor.current = clips[next].id;
    setActive(next);
    scrollTo(next);
    if (next >= clips.length - 3 && hasMore) void history.more();
  };
  const toggleCheck = (index: number, range: boolean) => {
    const clip = clips[index];
    if (!clip) return;
    const ids = clips.map(item => item.id);
    setChecked(previous => range && anchor.current ? selectRange(previous, ids, anchor.current, clip.id, true) : selectRange(previous, ids, null, clip.id, !previous.has(clip.id)));
    if (!range || !anchor.current) anchor.current = clip.id;
  };
  const copy = (clip: Clip) => run(async () => {
    if (!(await invoke<boolean>("copy_clip_to_clipboard", { id: clip.id }))) throw new Error("The clipboard is busy. Try Copy again.");
    say(clip.clip_type === "image" ? "Image copied." : clip.clip_type === "video" ? "Video file copied. Paste it in a folder, chat or email." : "Copied. Paste it anywhere with Ctrl+V.");
  });
  const checkedInOrder = () => clips.filter(clip => checked.has(clip.id));
  const copyChecked = () => run(async () => {
    const chosen = checkedInOrder();
    if (!chosen.every(isText)) throw new Error("Only text, code and links can be copied together. Copy images one at a time.");
    if (!(await invoke<boolean>("copy_selected_text", { ids: chosen.map(clip => clip.id) }))) throw new Error("The clipboard is busy. Try Copy text again.");
    say(`Copied the text of ${clipsN(chosen.length)}, in this order.`);
  });
  const togglePin = (clip: Clip) => run(async () => {
    await invoke("toggle_clip_pin", { id: clip.id });
    await refreshAll();
    say(clip.is_pinned ? "Unpinned." : "Pinned. Pinned clips are never cleared.");
  });
  const pinChecked = () => run(async () => {
    const chosen = checkedInOrder().filter(clip => !clip.is_pinned);
    for (const clip of chosen) await invoke("toggle_clip_pin", { id: clip.id });
    await refreshAll();
    say(chosen.length ? `Pinned ${clipsN(chosen.length)}.` : "Those clips are already pinned.");
  });
  const moveToTrash = (ids: string[]) => run(async () => {
    const batch = await invoke<{ token: string; count: number }>("prepare_clip_batch", { filter: null, ids, includePinned: true });
    if (!batch.count) return;
    const moved = await invoke<number>("trash_clip_batch", { token: batch.token });
    setChecked(new Set());
    await refreshAll();
    say(moved === 1 ? "Moved 1 clip to Trash." : `Moved ${moved} clips to Trash.`, { kind: "batch", token: batch.token });
  });
  const trashAllMatching = (includePinned: boolean) => run(async () => {
    const filter = filterFor(view, search);
    const batch = await invoke<{ token: string; count: number }>("prepare_clip_batch", { filter: { search: filter.search, clip_type: filter.clip_type ?? null, pinned_only: filter.pinned_only }, ids: [], includePinned });
    setConfirm(null);
    if (!batch.count) { say(includePinned ? "No clips match." : "Only pinned clips match. Include pinned clips to move them."); return; }
    const moved = await invoke<number>("trash_clip_batch", { token: batch.token });
    setChecked(new Set());
    await refreshAll();
    say(`Moved ${clipsN(moved)} to Trash.`, { kind: "batch", token: batch.token });
  });
  const undo = (token: string) => run(async () => {
    setNotice(null);
    const restored = await invoke<number>("undo_clip_batch", { token });
    await refreshAll();
    say(restored === 1 ? "Restored 1 clip." : `Restored ${restored} clips.`);
  });
  const restore = (ids: string[]) => run(async () => {
    try { for (const id of ids) await invoke("restore_clip", { id }); }
    finally { setChecked(new Set()); await refreshAll(); }
    say(ids.length === 1 ? "Restored to your clips." : `Restored ${clipsN(ids.length)}.`);
  });
  const purge = (ids: string[]) => run(async () => {
    try { for (const id of ids) await invoke("delete_clip_permanently", { id }); }
    finally { setConfirm(null); setChecked(new Set()); await refreshAll(); }
    say(ids.length === 1 ? "Deleted for good." : `Deleted ${clipsN(ids.length)} for good.`);
  });
  const emptyTrash = () => run(async () => {
    try { await invoke("empty_trash"); } finally { setConfirm(null); await refreshAll(); }
    say("Trash emptied.");
  });
  const exportChecked = () => run(async () => {
    const exported = await invoke<number | null>("export_clips_with_picker", { clipIds: checkedInOrder().map(clip => clip.id) });
    if (exported !== null) say(`Exported ${clipsN(exported)}.`);
  });
  const edit = (clip: Clip) => {
    if (clip.clip_type !== "image" && clip.clip_type !== "video") return;
    if (editing || videoEditing) { report("Close the current editor first."); return; }
    if (clip.clip_type === "video") { setVideoEditing(clip); return; }
    setQuickCrop(false);
    setEditing(clip);
  };
  const openFile = (clip: Clip) => run(async () => { await invoke("open_clip_file", { id: clip.id }); });
  const showFile = (clip: Clip) => run(async () => { await invoke("show_clip_file", { id: clip.id }); });
  const openLink = (clip: Clip) => run(async () => { await invoke("open_clip_link", { id: clip.id }); });
  const startDrag = (ids: string[]) => {
    if (busy || dragPending.current || !ids.length) return;
    perfMark("drag", "start", `clips=${ids.length}`);
    // The native drag loop is modal: nothing else runs until it ends.
    dragPending.current = true;
    const atStart = checked;
    void invoke<boolean>("start_native_drag", { clipIds: ids })
      .then(dropped => setChecked(now => selectionAfterDrop(now, atStart, ids, dropped)))
      .catch(report)
      .finally(() => { dragPending.current = false; });
  };
  useEffect(() => {
    // After a drag Windows may never report the end to the page; ask Rust when focus returns.
    const recover = () => { if (dragPending.current) void invoke<boolean>("get_interaction_status").then(active => { if (!active) dragPending.current = false; }).catch(report); };
    window.addEventListener("focus", recover);
    return () => window.removeEventListener("focus", recover);
  }, [report]);
  const hide = () => void invoke("hide_library").catch(report);
  const asWindow = (next?: Section) => void invoke("set_library_as_window", { asWindow: true }).then(() => { fromPanel.current = true; if (next) setSection(next); }).catch(report);
  /** Back from Settings: to the panel it came from, or to the last list. */
  const back = () => {
    setSection(lastView);
    if (fromPanel.current) { fromPanel.current = false; void invoke("set_library_as_window", { asWindow: false }).catch(report); }
  };
  const panelOptions = (options: { side?: "left" | "right"; keepOpen?: boolean; pushAside?: boolean; width?: number }) =>
    void invoke<Layout>("set_panel_options", options).then(setLayout).catch(report);
  const chooseSection = (next: Section) => {
    if (next === section) { if (!settings) listRef.current?.scrollTo({ top: 0 }); return; }
    setSection(next);
  };

  const rowActions = useStableHandlers({
    click: (index: number, event: ReactMouseEvent) => {
      focusList();
      const clip = clips[index];
      if (!clip) return;
      if (event.ctrlKey || event.metaKey) { toggleCheck(index, false); setActive(index); return; }
      if (event.shiftKey) { toggleCheck(index, true); setActive(index); return; }
      anchor.current = clip.id;
      setActive(index);
      // In the panel a click copies, ready to paste with Ctrl+V; → shows the whole clip.
      if (panel && !trash) { if (!checked.size) void copy(clip); }
      else if (narrow) setPreviewOpen(true);
    },
    check: (index: number, range: boolean) => { focusList(); toggleCheck(index, range); setActive(index); },
    double: (index: number) => {
      const clip = clips[index];
      if (!clip || trash) return;
      if (clip.clip_type === "image") edit(clip);
      else if (clip.clip_type === "file" || clip.clip_type === "video") void openFile(clip);
      else void copy(clip);
    },
    drag: (id: string) => startDrag(checked.has(id) ? checkedInOrder().map(clip => clip.id) : [id]),
    menu: (index: number, anchor: Anchor, point: boolean) => {
      const clip = clips[index];
      if (!clip) return;
      // The same ⋯ again closes the menu: its press was used up closing it, so this click never arrives.
      setActive(index);
      setRowMenu({ id: clip.id, anchor, point, items: clipMenu(clip) });
    },
    copy: (index: number) => { const clip = clips[index]; if (clip) { setActive(index); void copy(clip); } },
    pin: (index: number) => { const clip = clips[index]; if (clip) { setActive(index); void togglePin(clip); } },
    edit: (index: number) => { const clip = clips[index]; if (clip) { setActive(index); edit(clip); } },
  });
  const closeRowMenu = useCallback((refocus: boolean) => { setRowMenu(null); if (refocus) listRef.current?.focus({ preventScroll: true }); }, []);
  /** What the clip's menu offers: the same actions as the preview, with their keys. */
  function clipMenu(clip: Clip): RowItem[] {
    if (trash) return [
      { icon: "undo", label: "Restore", run: () => void restore([clip.id]) },
      "-",
      { icon: "del", label: "Delete for good…", keys: "Del", danger: true, run: () => setConfirm({ kind: "purge", ids: [clip.id] }) },
    ];
    const items: RowItem[] = [{ icon: "copy", label: "Copy", keys: panel ? "Enter" : "Ctrl+C", run: () => void copy(clip) }];
    if (narrow) items.push({ icon: "doc", label: "Preview", keys: panel ? "→" : undefined, run: () => setPreviewOpen(true) });
    if (clip.clip_type === "image") items.push({ icon: "edit", label: "Edit", keys: "Ctrl+E", run: () => edit(clip) });
    if (clip.clip_type === "link") items.push({ icon: "open", label: "Open link", run: () => void openLink(clip) });
    if (clip.clip_type === "file") items.push({ icon: "open", label: "Open", run: () => void openFile(clip) });
    if (clip.clip_type === "video") items.push({ icon: "edit", label: "Edit", keys: "Ctrl+E", run: () => edit(clip) }, { icon: "play", label: "Play", run: () => void openFile(clip) }, { icon: "folder", label: "Show in folder", run: () => void showFile(clip) });
    items.push({ icon: clip.is_pinned ? "unpin" : "pin", label: clip.is_pinned ? "Unpin" : "Pin", keys: "Ctrl+P", run: () => void togglePin(clip) });
    if (panel) items.push({ icon: "library", label: "Show in the Library window", run: () => asWindow() });
    items.push("-", { icon: "del", label: "Move to Trash", keys: "Del", danger: true, run: () => { setPreviewOpen(false); void moveToTrash([clip.id]); } });
    return items;
  }

  const navActions = useStableHandlers({
    choose: (next: Section) => chooseSection(next),
    snip: () => void run(async () => { await invoke("capture_screen"); }),
  });
  const previewActions = useStableHandlers({
    close: () => { setPreviewOpen(false); focusList(); },
    copy: (clip: Clip) => void copy(clip),
    edit: (clip: Clip) => edit(clip),
    open: (clip: Clip) => void (clip.clip_type === "link" ? openLink(clip) : openFile(clip)),
    show: (clip: Clip) => void showFile(clip),
    pin: (clip: Clip) => void togglePin(clip),
    remove: (clip: Clip) => void moveToTrash([clip.id]),
    restore: (clip: Clip) => void restore([clip.id]),
    purge: (clip: Clip) => setConfirm({ kind: "purge", ids: [clip.id] }),
  });

  // The list's focus ring shows only while it is driven from the keyboard, not after a click.
  useEffect(() => {
    const root = document.documentElement;
    const pointer = () => { root.dataset.input = "pointer"; };
    const keys = (event: KeyboardEvent) => { if (/^(Arrow|Tab$|Home$|End$|Page)/.test(event.key)) root.dataset.input = "keyboard"; };
    addEventListener("pointerdown", pointer, true);
    addEventListener("keydown", keys, true);
    return () => { removeEventListener("pointerdown", pointer, true); removeEventListener("keydown", keys, true); };
  }, []);

  // ---------- keys ----------
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || editing || confirm || document.querySelector("dialog[open]")) return;
      const target = event.target as HTMLElement;
      const inList = !!listRef.current && listRef.current.contains(target);
      const inSearch = target === searchRef.current;
      if (inList && ((event.key === "F10" && event.shiftKey) || event.key === "ContextMenu") && clips[active]) {
        event.preventDefault();
        const row = document.getElementById(`clip-${clips[active].id}`);
        if (row) rowActions.menu(active, rect(row), false);
        return;
      }
      if (panel && inList && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey) {
        if (event.key === "ArrowRight" && clips[active]) { event.preventDefault(); setPreviewOpen(true); return; }
        if (event.key === "ArrowLeft" && previewOpen) { event.preventDefault(); setPreviewOpen(false); focusList(); return; }
      }
      const command = libraryKey(event, { inList, inSearch, grid, cols, trash, canUndo: !!notice?.undo });
      if (!command) return;
      if (command.type === "escape") {
        if (target.matches("input:not([type=checkbox]):not([type=radio]),select,textarea") && !inSearch) return;
        event.preventDefault();
        if (previewOpen && narrow) { setPreviewOpen(false); focusList(); }
        else if (checked.size) setChecked(new Set());
        else if (query) { setQuery(""); searchRef.current?.focus(); }
        else hide();
        return;
      }
      if (settings && command.type !== "search") return;
      // A typed letter moves focus to the search box and lands there.
      if (command.type !== "type") event.preventDefault();
      const clip = clips[active];
      switch (command.type) {
        case "search": if (settings) setSection(lastView); requestAnimationFrame(() => { searchRef.current?.focus(); searchRef.current?.select(); }); break;
        case "to-list": if (clips.length) { focusList(); moveTo(active); } break;
        case "type": searchRef.current?.focus(); break;
        case "move": {
          if (command.by < 0 && active + command.by < 0 && !command.extend) { searchRef.current?.focus(); break; }
          moveTo(active + command.by, command.extend);
          break;
        }
        case "page": moveTo(active + command.by * Math.max(1, Math.floor((listRef.current?.clientHeight ?? 400) / ROW_HEIGHT) - 1) * (grid ? cols : 1)); break;
        case "first": moveTo(0); break;
        case "last": moveTo(clips.length - 1); break;
        case "check": toggleCheck(active, command.range); break;
        case "check-all": setChecked(new Set(clips.map(item => item.id))); break;
        case "open":
          if (!clip) break;
          if (panel && !trash) void copy(clip);
          else if (narrow && !previewOpen) setPreviewOpen(true);
          else if (trash) setPreviewOpen(true);
          else void copy(clip);
          break;
        case "copy": if (checked.size > 1) void copyChecked(); else if (clip) void copy(clip); break;
        case "copy-nth": if (clips[command.index]) { setActive(command.index); void copy(clips[command.index]); } break;
        case "pin": if (checked.size > 1) void pinChecked(); else if (clip) void togglePin(clip); break;
        case "edit": if (clip) edit(clip); break;
        case "delete":
          if (trash) setConfirm({ kind: "purge", ids: checked.size ? [...checked] : clip ? [clip.id] : [] });
          else if (checked.size) void moveToTrash(checkedInOrder().map(item => item.id));
          else if (clip) void moveToTrash([clip.id]);
          break;
        case "undo": if (notice?.undo) void undo(notice.undo.token); break;
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  });

  // ---------- render ----------
  const counts = useMemo(() => navCounts(stats), [stats]);
  const paused = !!preferences?.capturePaused;
  const showPreview = !settings && (!narrow || previewOpen);
  const title = TITLES[section];
  const selecting = checked.size > 0;
  // The list answers each key at once; the preview follows when the browser has a moment,
  // so holding an arrow key never waits for a large text or picture to lay out.
  const previewClip = useDeferredValue(activeClip && full?.id === activeClip.id ? full : activeClip);
  const emptyState = () => {
    if (error) return <Empty title="Clips couldn’t load" action={<button className="btn" type="button" onClick={() => void history.load(view, search)}>Try again</button>}>{error}</Empty>;
    if (loading || !loaded) return <div className="lempty" role="status">Loading…</div>;
    if (search) return <Empty title={`No clips match “${search}”`} action={<button className="btn" type="button" onClick={() => { setQuery(""); searchRef.current?.focus(); }}>Clear search</button>}>Search looks at the text, the app and the window title.</Empty>;
    if (trash) return <Empty title="Trash is empty">Deleted clips wait here for {preferences?.trashRetentionDays ?? 30} days, then they’re deleted for good.</Empty>;
    if (view === "pinned") return <Empty title="No pinned clips">Pin a clip with Ctrl+P. Pinned clips are never cleared.</Empty>;
    if (view === "recent") return <Empty title="Nothing copied yet">Copy text, a link or an image with Ctrl+C and it appears here. Snip the screen with {preferences?.snipShortcut ?? "Ctrl+Shift+S"} or New snip. Press {preferences?.quickClipboardShortcut ?? "Ctrl+Alt+V"} to paste it anywhere.</Empty>;
    return <Empty title="Nothing here yet">Clips of this kind appear as soon as you copy one.</Empty>;
  };

  const searchBox = (
    <label className="search">
      <Ic name="search" />
      <input
        ref={searchRef}
        type="text"
        value={query}
        onChange={event => setQuery(event.target.value)}
        placeholder={trash ? "Search Trash" : panel ? "Search clips" : "Search all clips"}
        aria-label={trash ? "Search Trash" : `Search ${title.toLowerCase()}`}
        aria-controls="clip-list"
        autoComplete="off"
        spellCheck={false}
        maxLength={200}
      />
      {query && <button className="clear" type="button" aria-label="Clear search" title="Clear search (Esc)" onClick={() => { setQuery(""); searchRef.current?.focus(); }}><Ic name="close" /></button>}
    </label>
  );
  const snipShortcut = preferences?.snipShortcut ?? "Ctrl+Shift+S";

  return (
    <div className={"library" + (panel ? " panel" : "") + (showPreview ? "" : " nopreview") + (narrow ? " narrow" : "")} data-side={panel ? layout!.side : undefined}>
      {panel
        ? <PanelGrip layout={layout!} onWidth={width => void invoke("resize_panel", { width }).catch(report)} onDone={width => panelOptions({ width })} />
        : <Nav section={section} counts={counts} busy={busy} snipShortcut={snipShortcut} actions={navActions} />}

      <main className="lmain" aria-label={title}>
        {settings ? (
          <>
            <div className="lhead">
              <button className="ib" type="button" aria-label={fromPanel.current ? "Back to the panel" : "Back"} title={fromPanel.current ? "Back to the panel" : "Back"} onClick={back}><Ic name="back" /></button>
              <h1>Settings</h1>
            </div>
            <Settings
              page={page}
              onPageChange={setPage}
              stats={stats}
              preferences={preferences}
              onPreferencesChange={async value => { setPreferences(await invoke<Preferences>("update_preferences", { preferences: value })); }}
              onEmptyTrash={async () => { await invoke("empty_trash"); await refreshAll(); say("Trash emptied."); }}
              onEraseAll={async () => {
                const result = await invoke<{ clips: number; files: number; browserDataCleared: boolean }>("erase_all_data");
                await refreshAll();
                return eraseMessage(result.clips, result.browserDataCleared);
              }}
            />
          </>
        ) : (
          <>
            {panel ? (
              <>
                <div className="phead">
                  {searchBox}
                  <button className="ib snipb" type="button" disabled={busy} aria-label="New snip" title={`New snip (${snipShortcut})`} onClick={navActions.snip}><Ic name="snip" /></button>
                  <button className="ib" type="button" aria-pressed={layout!.keepOpen} aria-label="Keep open"
                    title={layout!.keepOpen ? "Stays open while you work. Click to hide it when you click elsewhere." : "Hides when you click elsewhere. Click to keep it open."}
                    onClick={() => panelOptions({ keepOpen: !layout!.keepOpen })}><Ic name="pin" /></button>
                  <Menu label="Panel options" items={[
                    { label: "Dock on the right", checked: layout!.side === "right", radio: true, onSelect: () => panelOptions({ side: "right" }) },
                    { label: "Dock on the left", checked: layout!.side === "left", radio: true, onSelect: () => panelOptions({ side: "left" }) },
                    { label: "sep-dock", separator: true, onSelect: () => {} },
                    { label: "Keep open while I work", checked: layout!.keepOpen, onSelect: () => panelOptions({ keepOpen: !layout!.keepOpen }) },
                    { label: "Push other windows aside", checked: layout!.pushAside, onSelect: () => panelOptions({ pushAside: !layout!.pushAside }) },
                    { label: "sep-keep", separator: true, onSelect: () => {} },
                    { label: paused ? "Resume saving copies" : "Pause saving copies", onSelect: () => void run(async () => { await invoke("set_capture_paused", { paused: !paused }); }) },
                    { label: `Trash${counts.trash ? ` (${counts.trash.toLocaleString("en-US")})` : ""}`, onSelect: () => asWindow("trash") },
                    { label: "Open as a window", onSelect: () => asWindow() },
                    { label: "Settings", onSelect: () => asWindow("settings") },
                  ]} />
                  <button className="ib" type="button" aria-label="Close" title="Close (Esc)" onClick={hide}><Ic name="close" /></button>
                </div>
                <div className="pchips" role="toolbar" aria-label="Show">
                  {NAV.map(item => (
                    <button key={item.id} className="pchip" type="button" aria-pressed={section === item.id} onClick={() => chooseSection(item.id)}>{item.id === "recent" ? "All" : item.label}</button>
                  ))}
                </div>
              </>
            ) : (
            <div className="lhead">
              {fromPanel.current && <button className="ib" type="button" aria-label="Back to the panel" title="Back to the panel" onClick={back}><Ic name="back" /></button>}
              <h1>{title}</h1>
              <span className="count" aria-live="polite">{count === null ? "" : clipsN(count)}</span>
              {searchBox}
              {trash ? (
                <button className="btn danger" type="button" disabled={busy || !counts.trash} onClick={() => setConfirm({ kind: "empty", count: counts.trash ?? clips.length })}><Ic name="del" />Empty Trash</button>
              ) : (
                <div className="segi" role="group" aria-label="Layout">
                  <button type="button" aria-pressed={mode === "list"} aria-label="List" title="List" onClick={() => setMode("list")}><Ic name="list" /></button>
                  <button type="button" aria-pressed={mode === "grid"} aria-label="Grid" title="Grid" onClick={() => setMode("grid")}><Ic name="grid" /></button>
                </div>
              )}
              <Menu label="More actions" items={[
                { label: "Select all shown", onSelect: () => { setChecked(new Set(clips.map(clip => clip.id))); focusList(); }, disabled: !clips.length },
                ...(trash ? [] : [{ label: "Move all that match to Trash…", onSelect: () => setConfirm({ kind: "trash-all", includePinned: false }), disabled: !clips.length, danger: true }]),
                { label: "Refresh", onSelect: () => void refreshAll() },
              ]} />
            </div>
            )}
            {paused && <div className="lbanner" role="status"><Ic name="pause" /><span>Saving copies is paused. New copies aren’t kept.</span><button className="btn" type="button" disabled={busy} onClick={() => void run(async () => { await invoke("set_capture_paused", { paused: false }); })}>Resume</button></div>}
            {draft && !editing && <div className="lbanner"><Ic name="edit" /><span>An image edit wasn’t finished.</span><button className="btn" type="button" onClick={() => { setEditing(draft); setDraft(null); }}>Resume editing</button></div>}
            {trash && !!clips.length && <p className="lnote">Clips in Trash are deleted for good after {preferences?.trashRetentionDays ?? 30} days.</p>}
            <div
              ref={listRef}
              id="clip-list"
              className={"lscroll" + (selecting ? " lsel" : "") + (activeClip ? "" : " noactive")}
              role="listbox"
              aria-label={`${title} clips`}
              aria-multiselectable="true"
              aria-busy={loading}
              aria-activedescendant={activeClip ? `clip-${activeClip.id}` : undefined}
              tabIndex={0}
              onFocus={() => { if (!activeClip && clips.length) setActive(0); }}
            >
              {!clips.length ? emptyState() : (
                <div className="lspace" style={{ height: virtualizer.getTotalSize() }}>
                  {virtual.map(row => {
                    const item = items[row.index];
                    if (!item) return null;
                    const style = { transform: `translateY(${row.start}px)`, height: row.size };
                    if (item.kind === "head") return <div key={row.key} className="lgrp" role="presentation" style={style}>{item.label}</div>;
                    if (item.kind === "row") {
                      const clip = clips[item.index];
                      return <div key={row.key} className="vitem" role="presentation" style={style}><Row clip={clip} index={item.index} active={item.index === active} checked={checked.has(clip.id)} query={search} trash={trash} tools={panel} menuOpen={rowMenu?.id === clip.id} actions={rowActions} /></div>;
                    }
                    return (
                      <div key={row.key} className="vitem lgrid" role="presentation" style={{ ...style, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
                        {clips.slice(item.start, item.end).map((clip, offset) => (
                          <Tile key={clip.id} clip={clip} index={item.start + offset} active={item.start + offset === active} checked={checked.has(clip.id)} actions={rowActions} />
                        ))}
                      </div>
                    );
                  })}
                </div>
              )}
              {loading && !!clips.length && <div className="lmore" role="status">Loading more…</div>}
            </div>
            {selecting && (
              <div className="selbar" role="toolbar" aria-label="Selected clips">
                <b>{checked.size.toLocaleString("en-US")} selected</b>
                {trash ? (
                  <>
                    <button className="btn" type="button" disabled={busy} aria-label="Restore" title="Restore" onClick={() => void restore([...checked])}><Ic name="undo" /><span className="bl">Restore</span></button>
                    <button className="btn danger" type="button" disabled={busy} aria-label="Delete for good" title="Delete for good" onClick={() => setConfirm({ kind: "purge", ids: [...checked] })}><Ic name="del" /><span className="bl">Delete for good</span></button>
                  </>
                ) : (
                  <>
                    <button className="btn" type="button" disabled={busy} aria-label="Copy text" onClick={() => void copyChecked()} title="Copy the text of the selected clips, in list order"><Ic name="copy" /><span className="bl">Copy text</span></button>
                    <button className="btn" type="button" disabled={busy} aria-label="Pin" title="Pin" onClick={() => void pinChecked()}><Ic name="pin" /><span className="bl">Pin</span></button>
                    <DragSelected disabled={busy} onDrag={() => startDrag(checkedInOrder().map(clip => clip.id))} />
                    <button className="btn" type="button" disabled={busy} aria-label="Export" title="Export…" onClick={() => void exportChecked()}><Ic name="save" /><span className="bl">Export…</span></button>
                    <button className="btn danger" type="button" disabled={busy} aria-label="Move to Trash" title="Move to Trash (Delete)" onClick={() => void moveToTrash(checkedInOrder().map(clip => clip.id))}><Ic name="del" /><span className="bl">Move to Trash</span></button>
                  </>
                )}
                <button className="ib" type="button" aria-label="Clear selection" title="Clear selection (Esc)" onClick={() => { setChecked(new Set()); focusList(); }}><Ic name="close" /></button>
              </div>
            )}
            {panel && !selecting && (
              <div className="pfoot">
                <i className={"dot" + (paused ? " off" : "")} aria-hidden="true" />
                <span>{count === null ? "" : `${clipsN(count)} · `}{paused ? "saving paused" : "saving copies"}</span>
                <button className="lnk" type="button" onClick={() => asWindow()}>Open as window <Ic name="open" /></button>
              </div>
            )}
          </>
        )}
      </main>

      {showPreview && (
        <aside className="lprev" aria-label="Preview">
          {!previewClip ? <div className="none">Pick a clip to see all of it here.</div> : (
            <Preview clip={previewClip} trash={trash} busy={busy} narrow={narrow} actions={previewActions} />
          )}
        </aside>
      )}

      {rowMenu && <RowMenu menu={rowMenu} onClose={closeRowMenu} />}

      {notice && (
        <div className={"toastmsg" + (notice.error ? " error" : "")} role={notice.error ? "alert" : "status"}>
          <Ic name={notice.error ? "warn" : notice.undo ? "del" : "check"} />
          <span>{notice.text}</span>
          {notice.undo && <button type="button" disabled={busy} onClick={() => void undo(notice.undo!.token)}>Undo</button>}
          <button className="ib" type="button" aria-label="Dismiss message" title="Dismiss" onClick={() => setNotice(null)}><Ic name="close" /></button>
        </div>
      )}

      {confirm?.kind === "purge" && (
        <Dialog title={confirm.ids.length === 1 ? "Delete this clip for good?" : `Delete ${clipsN(confirm.ids.length)} for good?`} onClose={() => setConfirm(null)} busy={busy}>
          <div className="dialog-body"><p>{confirm.ids.length === 1 ? "It" : "They"} can’t be recovered, even with Undo.</p>
            <div className="dialog-actions"><button className="button" disabled={busy} onClick={() => setConfirm(null)} autoFocus>Cancel</button><button className="button destructive" disabled={busy} onClick={() => void purge(confirm.ids)}>Delete for good</button></div></div>
        </Dialog>
      )}
      {confirm?.kind === "empty" && (
        <Dialog title={`Empty Trash?`} onClose={() => setConfirm(null)} busy={busy}>
          <div className="dialog-body"><p>{clipsN(confirm.count)} will be deleted for good. They can’t be recovered.</p>
            <div className="dialog-actions"><button className="button" disabled={busy} onClick={() => setConfirm(null)} autoFocus>Cancel</button><button className="button destructive" disabled={busy} onClick={() => void emptyTrash()}>Empty Trash</button></div></div>
        </Dialog>
      )}
      {confirm?.kind === "trash-all" && (
        <Dialog title={`Move ${count === null ? "all matching clips" : clipsN(count)} to Trash?`} onClose={() => setConfirm(null)} busy={busy}>
          <div className="dialog-body">
            <p>Every clip {search ? `that matches “${search}” ` : ""}in {title} moves to Trash, including ones not loaded yet. Clips copied after this are kept. You can undo it or restore them from Trash.</p>
            <label className="preference-toggle"><span>Include pinned clips</span><input type="checkbox" role="switch" checked={confirm.includePinned} onChange={event => setConfirm({ kind: "trash-all", includePinned: event.target.checked })} /></label>
            <div className="dialog-actions"><button className="button" disabled={busy} onClick={() => setConfirm(null)} autoFocus>Cancel</button><button className="button destructive" disabled={busy} onClick={() => void trashAllMatching(confirm.includePinned)}>Move to Trash</button></div>
          </div>
        </Dialog>
      )}

      {videoEditing && (
        <VideoEditorModal
          clip={videoEditing}
          docked={panel}
          onMoveWindow={() => invoke("move_utility_window")}
          onClose={() => setVideoEditing(null)}
          onSaved={message => { say(message); void refreshAll().catch(report); }}
        />
      )}
      {editing && (
        <AnnotatorModal
          clip={editing}
          quickCrop={quickCrop}
          docked={panel}
          onMoveWindow={() => invoke("move_utility_window")}
          onClose={() => { setEditing(null); setQuickCrop(false); void readDraft().then(saved => setDraft(saved?.clip ?? null)).catch(() => {}); }}
          onSave={async (dataBase64, originalId) => {
            await invoke("save_annotated_image", { dataBase64, originalId });
            say("Edited image saved to the Library.");
            void refreshAll().catch(report);
          }}
          onCopyResult={async dataBase64 => {
            if (!(await invoke<boolean>("copy_image_base64_to_clipboard", { dataBase64 }))) throw new Error("The clipboard is busy. Try copying again.");
          }}
        />
      )}
    </div>
  );
}

type PreviewActions = {
  close: () => void; copy: (clip: Clip) => void; edit: (clip: Clip) => void; open: (clip: Clip) => void; show: (clip: Clip) => void;
  pin: (clip: Clip) => void; remove: (clip: Clip) => void; restore: (clip: Clip) => void; purge: (clip: Clip) => void;
};

/** The sections. Memoised, so moving through clips does not redraw it. */
const Nav = memo(function Nav({ section, counts, busy, snipShortcut, actions }: {
  section: Section; counts: Record<LibraryView, number | null>; busy: boolean; snipShortcut: string;
  actions: { choose: (next: Section) => void; snip: () => void };
}) {
  return (
    <nav className="lnav" aria-label="Library sections">
      <button className="btn primary snipbtn" type="button" disabled={busy} onClick={actions.snip} title={`Screen snip (${snipShortcut})`}><Ic name="snip" /><span>New snip</span></button>
      {NAV.map(item => (
        <button key={item.id} className="navi" type="button" aria-current={section === item.id ? "page" : undefined} onClick={() => actions.choose(item.id)}>
          <Ic name={item.icon} /><span>{item.label}</span><small>{counts[item.id]?.toLocaleString("en-US") ?? ""}</small>
        </button>
      ))}
      <span className="sp" />
      <button className="navi" type="button" aria-current={section === "trash" ? "page" : undefined} onClick={() => actions.choose("trash")}><Ic name="del" /><span>Trash</span><small>{counts.trash ? counts.trash.toLocaleString("en-US") : ""}</small></button>
      <button className="navi" type="button" aria-current={section === "settings" ? "page" : undefined} onClick={() => actions.choose("settings")}><Ic name="settings" /><span>Settings</span></button>
    </nav>
  );
});

/** A recording, played from its own file. Nothing loads until it is played (poster only). */
function VideoPreview({ clip }: { clip: Clip }) {
  const [missing, setMissing] = useState(false);
  if (missing) return <div className="pv media gone" role="status"><Ic name="warn" /><span>The video file was moved or deleted.</span></div>;
  return <div className="pv media video">
    <video controls preload="none" poster={clipThumbUrl(clip, "md")} src={clipVideoUrl(clip)} aria-label="Screen recording" onError={() => setMissing(true)} />
  </div>;
}

/** The current clip in full, with its actions. */
const Preview = memo(function Preview({ clip, trash, busy, narrow, actions }: {
  clip: Clip; trash: boolean; busy: boolean; narrow: boolean; actions: PreviewActions;
}) {
  const onClose = actions.close, onCopy = () => actions.copy(clip), onEdit = () => actions.edit(clip), onOpen = () => actions.open(clip);
  const onPin = () => actions.pin(clip), onDelete = () => actions.remove(clip), onRestore = () => actions.restore(clip), onPurge = () => actions.purge(clip);
  const kind = { text: "Text", code: "Code", link: "Link", image: "Image", file: "PDF file", video: "Screen recording" }[clip.clip_type] ?? "Clip";
  const when = new Date(clip.created_at);
  let body: ReactNode;
  if (clip.clip_type === "video") {
    body = <VideoPreview key={clip.id} clip={clip} />;
  } else if (clip.clip_type === "image" || clip.clip_type === "file") {
    body = <div className="pv media"><img alt={clip.clip_type === "image" ? "Preview of the image" : "First page of the PDF"} src={clipThumbUrl(clip, "md")} decoding="async" draggable={false} /></div>;
  } else if (clip.clip_type === "code") {
    body = <pre className="pv code" tabIndex={0} aria-label="Full text">{clip.text_content}</pre>;
  } else {
    body = <div className="pv" tabIndex={0} aria-label="Full text">{clip.text_content || "Empty clip"}</div>;
  }
  return (
    <>
      <header>
        <b>{kind}</b>
        {narrow && <button className="ib" type="button" aria-label="Close preview" title="Close preview (Esc)" onClick={onClose}><Ic name="close" /></button>}
      </header>
      {body}
      <div className="acts">
        {trash ? (
          <>
            <button className="btn primary" type="button" disabled={busy} onClick={onRestore}><Ic name="undo" />Restore</button>
            <button className="btn danger" type="button" disabled={busy} onClick={onPurge}><Ic name="del" />Delete for good</button>
          </>
        ) : (
          <>
            <button className="btn primary" type="button" disabled={busy} onClick={onCopy}><Ic name="copy" />Copy</button>
            {clip.clip_type === "image" && <button className="btn" type="button" disabled={busy} onClick={onEdit} title="Crop and mark up (Ctrl+E)"><Ic name="edit" />Edit</button>}
            {(clip.clip_type === "link" || clip.clip_type === "file") && <button className="btn" type="button" disabled={busy} onClick={onOpen}><Ic name="open" />Open</button>}
            {clip.clip_type === "video" && <button className="btn" type="button" disabled={busy} onClick={onEdit} title="Trim, cut and crop (Ctrl+E)"><Ic name="edit" />Edit</button>}
            {clip.clip_type === "video" && <button className="btn" type="button" disabled={busy} onClick={() => actions.show(clip)} title="Show the file in File Explorer"><Ic name="folder" />Show in folder</button>}
            <button className="btn" type="button" disabled={busy} onClick={onPin} aria-pressed={clip.is_pinned}><Ic name={clip.is_pinned ? "unpin" : "pin"} />{clip.is_pinned ? "Unpin" : "Pin"}</button>
            <button className="btn danger" type="button" disabled={busy} onClick={onDelete}><Ic name="del" />Delete</button>
          </>
        )}
      </div>
      <dl>
        <dt>From</dt><dd title={clip.source_title || undefined}>{appName(clip)}</dd>
        {clip.source_title && <><dt>Window</dt><dd title={clip.source_title}>{clip.source_title}</dd></>}
        <dt>Copied</dt><dd>{Number.isNaN(when.getTime()) ? "" : when.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</dd>
        {clip.clip_type === "video" ? <><dt>Length</dt><dd>{duration(clip.duration_ms ?? 0)}</dd><dt>Size</dt><dd>{[clip.dimensions?.replace(/\s*[x×]\s*/i, " × "), size(clip.byte_size)].filter(Boolean).join(" · ")}</dd></>
          : <><dt>Size</dt><dd>{detail(clip)}</dd></>}
        {clip.is_pinned && <><dt>Pinned</dt><dd>Never cleared</dd></>}
      </dl>
    </>
  );
});
