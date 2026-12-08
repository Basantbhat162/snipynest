// The Library window: every saved clip, a preview, selection tools, Trash and Settings.
// It replaces the right-side History sidebar (ADR 0027). The window is a normal window;
// Rust shows, hides and places it (src-tauri/src/window/library.rs).
import { memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useVirtualizer } from "@tanstack/react-virtual";
import { HistoryController, filterFor, type LibraryView } from "../lib/history";
import { ICONS, ago, appName, oneLine, detail, highlight, leadIcon, type IconName } from "../lib/clipText";
import { clipThumbUrl } from "../lib/media";
import { ClipThumb } from "../components/ClipThumb";
import { AnnotatorModal } from "../components/AnnotatorModal";
import { Dialog } from "../components/Dialog";
import { readDraft } from "../annotation/drafts";
import { useNativeDrag } from "../lib/useNativeDrag";
import { useStableHandlers } from "../lib/useStableHandlers";
import { selectionAfterDrop, selectRange } from "../lib/selection";
import { eraseMessage, skipMessage, type SkipReason } from "../lib/privacy";
import { perfMark } from "../lib/perf";
import { Settings, type Page } from "./Settings";
import { NAV, TITLES, navCounts, clipsN, buildItems, gridColumns, tileHeight, HEAD_HEIGHT, ROW_HEIGHT, libraryKey, type Section, type Mode } from "./model";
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
};

function Highlighted({ text, query }: { text: string; query: string }) {
  const [before, match, after] = highlight(text, query);
  return <>{before}{match && <mark>{match}</mark>}{after}</>;
}

/** One clip in the list. Memoised: it re-renders only when its own props change. */
const Row = memo(function Row({ clip, index, active, checked, query, trash, actions }: {
  clip: Clip; index: number; active: boolean; checked: boolean; query: string; trash: boolean; actions: RowActions;
}) {
  const dragged = useRef(false);
  const drag = useNativeDrag(() => { if (!trash) { dragged.current = true; actions.drag(clip.id); } });
  const media = clip.clip_type === "image" || clip.clip_type === "file";
  return (
    <div
      role="option"
      id={`clip-${clip.id}`}
      aria-selected={checked}
      className="lrow"
      data-active={active || undefined}
      {...(trash ? {} : drag)}
      onPointerDown={event => { dragged.current = false; if (!trash) drag.onPointerDown(event); }}
      onClick={event => { if (dragged.current) { dragged.current = false; return; } actions.click(index, event); }}
      onDoubleClick={() => actions.double(index)}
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
    </div>
  );
});

/** One clip in the grid. */
const Tile = memo(function Tile({ clip, index, active, checked, actions }: {
  clip: Clip; index: number; active: boolean; checked: boolean; actions: RowActions;
}) {
  const dragged = useRef(false);
  const drag = useNativeDrag(() => { dragged.current = true; actions.drag(clip.id); });
  const media = clip.clip_type === "image" || clip.clip_type === "file";
  return (
    <div
      role="option"
      id={`clip-${clip.id}`}
      aria-selected={checked}
      aria-label={`${oneLine(clip) || "Empty clip"}, ${appName(clip)}`}
      className="tile"
      data-active={active || undefined}
      {...drag}
      onPointerDown={event => { dragged.current = false; drag.onPointerDown(event); }}
      onClick={event => { if (dragged.current) { dragged.current = false; return; } actions.click(index, event); }}
      onDoubleClick={() => actions.double(index)}
    >
      <span className="cb" aria-hidden="true" onClick={event => { event.stopPropagation(); actions.check(index, event.shiftKey); }}><Ic name="check" /></span>
      <div className="tim">
        {media ? <ClipThumb clip={clip} size="md" alt="" fallback={<Ic name={leadIcon(clip)} />} /> : <span className="tic"><Ic name={leadIcon(clip)} /></span>}
      </div>
      <div className="meta"><span className="txt">{oneLine(clip) || "Empty clip"}</span><span>{appName(clip)} · {ago(clip.created_at)}</span></div>
    </div>
  );
});

/** The drag control in the selection bar: drags every selected clip into another app. */
function DragSelected({ disabled, onDrag }: { disabled: boolean; onDrag: () => void }) {
  const drag = useNativeDrag(() => { if (!disabled) onDrag(); });
  return <button className="btn" type="button" disabled={disabled} title="Drag the selected clips into another app" {...drag}><Ic name="select" />Drag</button>;
}

function Menu({ label, items }: { label: string; items: { label: string; onSelect: () => void; disabled?: boolean; danger?: boolean }[] }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>("[role=menuitem]:not(:disabled)")?.focus();
    const away = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node) && !button.current?.contains(event.target as Node)) setOpen(false); };
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [open]);
  const close = () => { setOpen(false); button.current?.focus(); };
  return (
    <div className="menuwrap">
      <button ref={button} className="ib" type="button" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><Ic name="more" /></button>
      {open && (
        <div
          ref={menu}
          className="lmenu"
          role="menu"
          aria-label={label}
          onKeyDown={event => {
            const entries = [...(menu.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)") ?? [])];
            const at = entries.indexOf(document.activeElement as HTMLButtonElement);
            if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); event.stopPropagation(); close(); }
            else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const next = entries[(at + (event.key === "ArrowDown" ? 1 : -1) + entries.length) % entries.length];
              next?.focus();
            }
          }}
        >
          {items.map(item => (
            <button key={item.label} type="button" role="menuitem" className={item.danger ? "danger" : undefined} disabled={item.disabled} onClick={() => { close(); item.onSelect(); }}>{item.label}</button>
          ))}
        </div>
      )}
    </div>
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
  const [full, setFull] = useState<Clip | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Clip | null>(null);
  const [quickCrop, setQuickCrop] = useState(false);
  const [draft, setDraft] = useState<Clip | null>(null);
  const dragPending = useRef(false);
  const narrow = useMedia(NARROW);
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

  // Only the image editor blocks closing the window (it asks to keep or discard changes).
  useEffect(() => {
    void invoke("set_interaction_active", { active: !!editing }).catch(report);
    return () => { void invoke("set_interaction_active", { active: false }).catch(() => {}); };
  }, [editing, report]);
  useEffect(() => {
    const subscription = listen<Clip>("quick-crop-request", event => {
      if (editingRef.current) { report("Close the current editor before opening Quick crop."); return; }
      setQuickCrop(true);
      setEditing(event.payload);
    });
    return () => { void subscription.then(unlisten => unlisten()); };
  }, [report]);
  const editingRef = useRef<Clip | null>(null);
  editingRef.current = editing;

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
  const grid = mode === "grid" && !trash;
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
    say(clip.clip_type === "image" ? "Image copied." : "Copied. Paste it anywhere with Ctrl+V.");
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
    if (clip.clip_type !== "image") return;
    if (editing) { report("Close the current editor first."); return; }
    setQuickCrop(false);
    setEditing(clip);
  };
  const openFile = (clip: Clip) => run(async () => { await invoke("open_clip_file", { id: clip.id }); });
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
      if (narrow) setPreviewOpen(true);
    },
    check: (index: number, range: boolean) => { focusList(); toggleCheck(index, range); setActive(index); },
    double: (index: number) => {
      const clip = clips[index];
      if (!clip || trash) return;
      if (clip.clip_type === "image") edit(clip);
      else if (clip.clip_type === "file") void openFile(clip);
      else void copy(clip);
    },
    drag: (id: string) => startDrag(checked.has(id) ? checkedInOrder().map(clip => clip.id) : [id]),
  });

  const navActions = useStableHandlers({
    choose: (next: Section) => chooseSection(next),
    snip: () => void run(async () => { await invoke("capture_screen"); }),
  });
  const previewActions = useStableHandlers({
    close: () => { setPreviewOpen(false); focusList(); },
    copy: (clip: Clip) => void copy(clip),
    edit: (clip: Clip) => edit(clip),
    open: (clip: Clip) => void (clip.clip_type === "link" ? openLink(clip) : openFile(clip)),
    pin: (clip: Clip) => void togglePin(clip),
    remove: (clip: Clip) => void moveToTrash([clip.id]),
    restore: (clip: Clip) => void restore([clip.id]),
    purge: (clip: Clip) => setConfirm({ kind: "purge", ids: [clip.id] }),
  });

  // ---------- keys ----------
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || editing || confirm || document.querySelector("dialog[open]")) return;
      const target = event.target as HTMLElement;
      const inList = !!listRef.current && listRef.current.contains(target);
      const inSearch = target === searchRef.current;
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
          if (narrow && !previewOpen) setPreviewOpen(true);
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
    if (view === "recent") return <Empty title="Nothing copied yet">Copy text, a link or an image with Ctrl+C and it appears here. Press {preferences?.quickClipboardShortcut ?? "Ctrl+Alt+V"} to paste it anywhere.</Empty>;
    return <Empty title="Nothing here yet">Clips of this kind appear as soon as you copy one.</Empty>;
  };

  return (
    <div className={"library" + (showPreview ? "" : " nopreview") + (narrow ? " narrow" : "")}>
      <Nav section={section} counts={counts} busy={busy} snipShortcut={preferences?.snipShortcut ?? "Ctrl+Shift+S"} actions={navActions} />

      <main className="lmain" aria-label={title}>
        {settings ? (
          <>
            <div className="lhead"><h1>Settings</h1></div>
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
            <div className="lhead">
              <h1>{title}</h1>
              <span className="count" aria-live="polite">{count === null ? "" : clipsN(count)}</span>
              <label className="search">
                <Ic name="search" />
                <input
                  ref={searchRef}
                  type="text"
                  value={query}
                  onChange={event => setQuery(event.target.value)}
                  placeholder={trash ? "Search Trash" : "Search all clips"}
                  aria-label={trash ? "Search Trash" : `Search ${title.toLowerCase()}`}
                  aria-controls="clip-list"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={200}
                />
                {query && <button className="clear" type="button" aria-label="Clear search" title="Clear search (Esc)" onClick={() => { setQuery(""); searchRef.current?.focus(); }}><Ic name="close" /></button>}
              </label>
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
                      return <div key={row.key} className="vitem" role="presentation" style={style}><Row clip={clip} index={item.index} active={item.index === active} checked={checked.has(clip.id)} query={search} trash={trash} actions={rowActions} /></div>;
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
                    <button className="btn" type="button" disabled={busy} onClick={() => void restore([...checked])}><Ic name="undo" />Restore</button>
                    <button className="btn danger" type="button" disabled={busy} onClick={() => setConfirm({ kind: "purge", ids: [...checked] })}><Ic name="del" />Delete for good</button>
                  </>
                ) : (
                  <>
                    <button className="btn" type="button" disabled={busy} onClick={() => void copyChecked()} title="Copy the text of the selected clips, in list order"><Ic name="copy" />Copy text</button>
                    <button className="btn" type="button" disabled={busy} onClick={() => void pinChecked()}><Ic name="pin" />Pin</button>
                    <DragSelected disabled={busy} onDrag={() => startDrag(checkedInOrder().map(clip => clip.id))} />
                    <button className="btn" type="button" disabled={busy} onClick={() => void exportChecked()}><Ic name="save" />Export…</button>
                    <button className="btn danger" type="button" disabled={busy} onClick={() => void moveToTrash(checkedInOrder().map(clip => clip.id))}><Ic name="del" />Move to Trash</button>
                  </>
                )}
                <button className="ib" type="button" aria-label="Clear selection" title="Clear selection (Esc)" onClick={() => { setChecked(new Set()); focusList(); }}><Ic name="close" /></button>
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

      {editing && (
        <AnnotatorModal
          clip={editing}
          quickCrop={quickCrop}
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
  close: () => void; copy: (clip: Clip) => void; edit: (clip: Clip) => void; open: (clip: Clip) => void;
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

/** The current clip in full, with its actions. */
const Preview = memo(function Preview({ clip, trash, busy, narrow, actions }: {
  clip: Clip; trash: boolean; busy: boolean; narrow: boolean; actions: PreviewActions;
}) {
  const onClose = actions.close, onCopy = () => actions.copy(clip), onEdit = () => actions.edit(clip), onOpen = () => actions.open(clip);
  const onPin = () => actions.pin(clip), onDelete = () => actions.remove(clip), onRestore = () => actions.restore(clip), onPurge = () => actions.purge(clip);
  const kind = { text: "Text", code: "Code", link: "Link", image: "Image", file: "PDF file" }[clip.clip_type] ?? "Clip";
  const when = new Date(clip.created_at);
  let body: ReactNode;
  if (clip.clip_type === "image" || clip.clip_type === "file") {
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
            <button className="btn" type="button" disabled={busy} onClick={onPin} aria-pressed={clip.is_pinned}><Ic name={clip.is_pinned ? "unpin" : "pin"} />{clip.is_pinned ? "Unpin" : "Pin"}</button>
            <button className="btn danger" type="button" disabled={busy} onClick={onDelete}><Ic name="del" />Delete</button>
          </>
        )}
      </div>
      <dl>
        <dt>From</dt><dd title={clip.source_title || undefined}>{appName(clip)}</dd>
        {clip.source_title && <><dt>Window</dt><dd title={clip.source_title}>{clip.source_title}</dd></>}
        <dt>Copied</dt><dd>{Number.isNaN(when.getTime()) ? "" : when.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</dd>
        <dt>Size</dt><dd>{detail(clip)}</dd>
        {clip.is_pinned && <><dt>Pinned</dt><dd>Never cleared</dd></>}
      </dl>
    </>
  );
});
