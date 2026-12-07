// State and actions of the clipboard popup, kept apart from React so tests can drive them.
// The popup lives in its own window: Rust shows it at the text cursor and hides it again;
// this model only reacts to "opened" and "closed" (ADR 0026).
import type { Clip } from "../types/clip.ts";
import { QuickClipboardController, type QuickKind } from "../lib/quickClipboard.ts";

export type Filter = QuickKind | "pinned";
export type IconName = keyof typeof ICONS;
export type Session = { id: string; can_paste: boolean; message?: string | null; paused: boolean };
export type Undo = { type: "clip"; id: string } | { type: "batch"; token: string };
export type Notice = { text: string; kind?: "ok" | "error"; icon?: IconName; undo?: Undo; keep?: boolean };
export type Confirm = { token: string; count: number };
export type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
export type View = {
  session: Session | null;
  filter: Filter;
  search: string;
  active: number;
  preview: Clip | null;
  confirm: Confirm | null;
  notice: Notice | null;
  busy: boolean;
  paused: boolean;
  /** Counts openings, so the window can focus the search and scroll to the top each time. */
  opens: number;
};

/** Segoe Fluent Icons code points (Segoe MDL2 Assets on Windows 10). */
export const ICONS = {
  search: "", pause: "", play: "", more: "", close: "", pin: "",
  unpin: "", copy: "", paste: "", del: "", edit: "", link: "",
  image: "", doc: "", code: "", note: "", settings: "", shield: "",
  undo: "", check: "", library: "", warn: "", info: "", open: "",
} as const;

export const FILTERS: { id: Filter; label: string; icon?: IconName }[] = [
  { id: "all", label: "All" }, { id: "text", label: "Text" }, { id: "image", label: "Images" },
  { id: "link", label: "Links" }, { id: "file", label: "Files" }, { id: "pinned", label: "Pinned", icon: "pin" },
];

export const ROW_HEIGHT = 48;

/** How long ago, in the words Windows uses: "now", "5 min", "3 h", "Yesterday", "4 Dec". */
export function ago(created: string, now = Date.now()) {
  const at = Date.parse(created);
  if (Number.isNaN(at)) return "";
  const minutes = Math.floor((now - at) / 60000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h`;
  if (minutes < 48 * 60) return "Yesterday";
  return (day ??= new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" })).format(at);
}
let day: Intl.DateTimeFormat | undefined;

export function appName(clip: Pick<Clip, "source_app">) {
  return clip.source_app?.replace(/\.exe$/i, "") || "Clip";
}

/** The row's single line: whitespace folded, so line breaks never cut the preview short. */
export function oneLine(clip: Pick<Clip, "clip_type" | "text_content" | "source_app">) {
  if (clip.clip_type === "image") return /^snipynest|^omnicopy/i.test(clip.source_app ?? "") ? "Screenshot" : "Image";
  if (clip.clip_type === "file") return clip.text_content?.trim() ? clip.text_content.replace(/\s+/g, " ") : "PDF document";
  return (clip.text_content ?? "").replace(/\s+/g, " ").trim();
}

export function detail(clip: Pick<Clip, "clip_type" | "dimensions" | "char_count" | "byte_size">) {
  if (clip.clip_type === "image") return clip.dimensions?.replace(/\s*[x×]\s*/i, " × ") ?? "Image";
  if (clip.clip_type === "file") return size(clip.byte_size);
  return clip.char_count === 1 ? "1 character" : `${(clip.char_count ?? 0).toLocaleString("en-US")} characters`;
}

export function size(bytes: number) {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Splits the row text around the first match, starting near it so the match stays visible. */
export function highlight(text: string, query: string): [string, string, string] {
  const q = query.trim();
  const at = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (at < 0) return [text, "", ""];
  const start = Math.max(0, at - 24);
  return [(start ? "…" : "") + text.slice(start, at), text.slice(at, at + q.length), text.slice(at + q.length)];
}

export function leadIcon(clip: Pick<Clip, "clip_type">): IconName {
  return clip.clip_type === "link" ? "link" : clip.clip_type === "code" ? "code" : clip.clip_type === "file" ? "doc" : clip.clip_type === "image" ? "image" : "note";
}

export type Command =
  | { type: "move"; by: number } | { type: "page"; by: 1 | -1 } | { type: "paste"; index?: number }
  | { type: "open-link" } | { type: "preview"; on: boolean } | { type: "delete" } | { type: "menu" }
  | { type: "pin" } | { type: "undo" } | { type: "edit" } | { type: "copy" } | { type: "escape" } | { type: "search" };

export type KeyLike = { key: string; ctrlKey: boolean; metaKey?: boolean; altKey: boolean; shiftKey: boolean; repeat: boolean; isComposing: boolean };
export type KeyContext = {
  /** Focus is in the search box (or on the list). Other controls keep their own keys. */
  inSearch: boolean;
  /** Focus is in the search box itself, where plain digits are typed. */
  typing: boolean;
  caretAtEnd: boolean;
  caretAtStart: boolean;
  textSelected: boolean;
  search: string;
  preview: boolean;
  clip?: Pick<Clip, "clip_type">;
  canUndo: boolean;
};

/** Maps a key press to a popup command, or null to let the browser handle it. */
export function keyCommand(e: KeyLike, c: KeyContext): Command | null {
  if (e.isComposing) return null;
  const ctrl = e.ctrlKey || !!e.metaKey;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (key === "Escape") return { type: "escape" };
  if (ctrl && key === "f") return { type: "search" };
  if (!c.inSearch) return null;
  if (key === "Enter" && e.repeat) return null;
  switch (key) {
    case "ArrowDown": return { type: "move", by: 1 };
    case "ArrowUp": return { type: "move", by: -1 };
    case "PageDown": return { type: "page", by: 1 };
    case "PageUp": return { type: "page", by: -1 };
    case "Enter": return ctrl && c.clip?.clip_type === "link" ? { type: "open-link" } : { type: "paste" };
    case "ArrowRight": return c.caretAtEnd && c.clip && !c.preview && !e.shiftKey ? { type: "preview", on: true } : null;
    case "ArrowLeft": return c.preview && (c.caretAtStart || !c.search) && !e.shiftKey ? { type: "preview", on: false } : null;
    case "Delete": return c.caretAtEnd && c.clip && !e.shiftKey ? { type: "delete" } : null;
  }
  if (ctrl && !e.altKey) {
    if (key === "k") return { type: "menu" };
    if (key === "p") return c.clip ? { type: "pin" } : null;
    if (key === "z") return c.canUndo && !c.search ? { type: "undo" } : null;
    if (key === "e") return c.clip?.clip_type === "image" ? { type: "edit" } : null;
    if (key === "c") return c.clip && !c.textSelected ? { type: "copy" } : null;
  }
  // Alt+1–9 paste the matching row; plain digits do too from the list, but type in the search.
  if (/^[1-9]$/.test(key) && !ctrl && !e.shiftKey && (e.altKey || !c.typing)) return { type: "paste", index: Number(key) - 1 };
  return null;
}

const initial = (): Omit<View, "session" | "paused" | "opens"> => ({ filter: "all", search: "", active: 0, preview: null, confirm: null, notice: null, busy: false });

/** One popup session at a time; every native action is single-flight. */
export class PopupModel {
  readonly clips: QuickClipboardController;
  private view: View;
  private listeners = new Set<() => void>();
  private lock = false;
  private undoable: Undo | null = null;
  private invoke: Invoke;
  constructor(invoke: Invoke) {
    this.invoke = invoke;
    this.clips = new QuickClipboardController(q => invoke<Clip[]>("get_quick_clips", { ...q, kind: q.kind === "all" ? null : q.kind }));
    this.view = { ...initial(), session: null, paused: false, opens: 0 };
  }
  getSnapshot = () => this.view;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private set(next: Partial<View>) { this.view = { ...this.view, ...next }; this.listeners.forEach(fn => fn()); }

  /** Loads the first page while the window is still hidden. */
  start() { this.clips.open(); }
  opened(session: Session) {
    if (this.view.session?.id === session.id) return;
    this.set({ session, paused: session.paused, opens: this.view.opens + 1, notice: session.message ? { text: session.message, icon: "info", keep: true } : this.view.notice });
  }
  /** The window was hidden: forget the search, selection and Undo, and preload the first page. */
  closed() {
    this.undoable = null;
    this.set({ ...initial(), session: null, busy: this.lock });
    this.clips.close();
    this.clips.open();
  }
  setPaused(paused: boolean) { this.set({ paused }); }
  say(notice: Notice | null) { this.set({ notice }); }

  current(): Clip | undefined { return this.clips.getSnapshot().clips[this.view.active]; }
  private query(filter: Filter, search: string) {
    this.clips.load({ search, kind: filter === "pinned" ? "all" : filter, pinned: filter === "pinned", offset: 0 });
  }
  setSearch(search: string) { this.set({ search, active: 0, preview: null }); this.query(this.view.filter, search); }
  setFilter(filter: Filter) { this.set({ filter, active: 0, preview: null }); this.query(filter, this.view.search); }
  select(index: number) {
    const count = this.clips.getSnapshot().clips.length;
    if (!count) return;
    const previewing = this.view.preview !== null;
    this.set({ active: Math.max(0, Math.min(count - 1, index)) });
    if (previewing) void this.showPreview(true);
  }
  /** Keeps the selection on screen after the list changes under it. */
  clamp() {
    const count = this.clips.getSnapshot().clips.length;
    if (this.view.active > Math.max(0, count - 1)) this.set({ active: Math.max(0, count - 1) });
  }

  async showPreview(on: boolean) {
    const clip = this.current();
    if (!on || !clip) { this.set({ preview: null }); return; }
    this.set({ preview: clip });
    if (clip.clip_type === "image") return;
    // Rows hold the first 240 characters; the preview reads the whole clip once.
    try {
      const full = await this.invoke<Clip | null>("get_clip_by_id", { id: clip.id });
      if (full && this.view.preview?.id === clip.id) this.set({ preview: { ...clip, text_content: full.text_content } });
    } catch { /* The row text stays. */ }
  }

  private async run(action: () => Promise<void>) {
    if (this.lock) return;
    this.lock = true; this.set({ busy: true });
    try { await action(); }
    catch (error) { this.set({ notice: { text: String(error).replace(/^Error:\s*/, ""), kind: "error", icon: "warn" } }); }
    finally { this.lock = false; this.set({ busy: false }); }
  }

  /** Pastes into the app that had focus, or copies when there is none or `copyOnly`. */
  paste(clip: Clip | undefined, copyOnly = false) {
    const session = this.view.session, live = this.clips.getSnapshot();
    // A search that is still loading never lets an older result be pasted.
    if (!session || !clip || live.loading || !live.clips.some(c => c.id === clip.id) || this.view.confirm) return Promise.resolve();
    return this.run(async () => {
      const result = await this.invoke<{ pasted: boolean; message?: string | null }>("paste_quick_clip", { id: session.id, clipId: clip.id, copyOnly: copyOnly || !session.can_paste });
      if (result.message) this.set({ notice: { text: result.message, icon: result.pasted ? "check" : "info", kind: "ok" } });
    });
  }
  togglePin(clip: Clip | undefined) {
    if (!clip) return Promise.resolve();
    return this.run(async () => {
      const pinned = await this.invoke<boolean>("toggle_clip_pin", { id: clip.id });
      this.clips.updatePin(clip.id, pinned);
      if (this.view.preview?.id === clip.id) this.set({ preview: { ...this.view.preview, is_pinned: pinned } });
      if (this.view.filter === "pinned" && !pinned) { this.clips.remove(clip.id); this.clamp(); }
      this.set({ notice: { text: pinned ? "Pinned. Pinned clips are never cleared." : "Unpinned.", icon: "pin", kind: "ok" } });
    });
  }
  remove(clip: Clip | undefined) {
    if (!clip) return Promise.resolve();
    return this.run(async () => {
      await this.invoke("trash_clip", { id: clip.id });
      this.clips.remove(clip.id); this.clamp();
      this.undoable = { type: "clip", id: clip.id };
      this.set({ preview: null, notice: { text: "Clip deleted.", icon: "del", undo: this.undoable, keep: true } });
    });
  }
  canUndo() { return this.undoable !== null; }
  undo() {
    const undo = this.undoable;
    if (!undo) return Promise.resolve();
    return this.run(async () => {
      if (undo.type === "clip") await this.invoke("restore_clip", { id: undo.id });
      else await this.invoke("undo_clip_batch", { token: undo.token });
      this.undoable = null;
      this.clips.refresh();
      this.set({ notice: { text: undo.type === "clip" ? "Clip restored." : "Clips restored.", icon: "undo", kind: "ok" } });
    });
  }
  /** Counts every unpinned clip, whatever the search shows, before asking. */
  askClear() {
    return this.run(async () => {
      const prepared = await this.invoke<Confirm>("prepare_clip_batch", { filter: { trash_only: false }, ids: [], includePinned: false });
      if (!prepared.count) { this.set({ notice: { text: "Nothing to clear. Pinned clips always stay.", icon: "info" } }); return; }
      this.set({ confirm: prepared, preview: null });
    });
  }
  cancelClear() { this.set({ confirm: null }); }
  confirmClear() {
    const confirm = this.view.confirm;
    if (!confirm) return Promise.resolve();
    return this.run(async () => {
      const count = await this.invoke<number>("trash_clip_batch", { token: confirm.token });
      this.undoable = { type: "batch", token: confirm.token };
      this.set({ confirm: null, active: 0, notice: { text: `Moved ${count.toLocaleString("en-US")} clips to Trash.`, icon: "del", undo: this.undoable, keep: true } });
      this.clips.refresh();
    });
  }
  togglePaused() {
    const paused = !this.view.paused;
    return this.run(async () => {
      await this.invoke("set_capture_paused", { paused });
      this.set({ paused, notice: { text: paused ? "Paused. New copies aren’t saved until you resume." : "Saving copies again.", icon: paused ? "pause" : "play", kind: "ok" } });
    });
  }
  ignoreNext() {
    return this.run(async () => {
      await this.invoke("ignore_next_copy", { on: true });
      this.set({ notice: { text: "The next thing you copy won’t be saved.", icon: "shield", kind: "ok" } });
    });
  }
  openLink(clip: Clip | undefined) {
    if (clip?.clip_type !== "link") return Promise.resolve();
    return this.run(async () => { await this.invoke("open_clip_link", { id: clip.id }); });
  }
  /** Leaves for the main window: show a clip in History, edit an image, or open Settings. */
  leave(action: "reveal" | "edit" | "settings", clip?: Clip) {
    const session = this.view.session;
    if (!session) return Promise.resolve();
    return this.run(async () => { await this.invoke("open_quick_workspace", { id: session.id, clipId: clip?.id ?? null, action }); });
  }
  dismiss() {
    const session = this.view.session;
    if (!session) return Promise.resolve();
    return this.invoke("dismiss_quick_clipboard", { id: session.id }).then(() => {}, error => this.set({ notice: { text: String(error), kind: "error", icon: "warn" } }));
  }
  /** Escape closes the innermost layer first: confirm, preview, search, then the popup. */
  escape() {
    if (this.view.confirm) this.cancelClear();
    else if (this.view.preview) this.set({ preview: null });
    else if (this.view.search) this.setSearch("");
    else void this.dismiss();
  }
}
