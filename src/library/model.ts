// What the Library shows and how its keys map to actions, kept apart from React so tests
// can check them directly (ADR 0027).
import type { Clip, StorageStats } from "../types/clip.ts";
import type { LibraryView } from "../lib/history.ts";
import type { IconName } from "../lib/clipText.ts";

export type Section = LibraryView | "settings";
export type Mode = "list" | "grid";

export const NAV: { id: LibraryView; label: string; icon: IconName }[] = [
  { id: "recent", label: "Recent", icon: "history" },
  { id: "pinned", label: "Pinned", icon: "pin" },
  { id: "image", label: "Images", icon: "image" },
  { id: "video", label: "Videos", icon: "video" },
  { id: "text", label: "Text", icon: "font" },
  { id: "link", label: "Links", icon: "link" },
  { id: "file", label: "Files", icon: "doc" },
];

export const TITLES: Record<Section, string> = {
  recent: "Recent", pinned: "Pinned", image: "Images", video: "Videos", text: "Text", link: "Links", file: "Files", trash: "Trash", settings: "Settings",
};

/** How many clips each section holds, for the navigation. Text counts text and code. */
export function navCounts(stats: StorageStats | null): Record<LibraryView, number | null> {
  if (!stats) return { recent: null, pinned: null, image: null, video: null, text: null, link: null, file: null, trash: null };
  const links = stats.link_clips ?? 0;
  return {
    recent: stats.total_clips,
    pinned: stats.pinned_clips,
    image: stats.image_clips,
    video: stats.video_clips ?? 0,
    text: Math.max(0, stats.text_clips - links),
    link: links,
    file: stats.file_clips,
    trash: stats.trash_clips,
  };
}

const plural = new Intl.PluralRules("en-US");
export function clipsN(n: number) {
  return `${n.toLocaleString("en-US")} ${plural.select(n) === "one" ? "clip" : "clips"}`;
}

const DAY = 24 * 60 * 60 * 1000;
function startOfDay(at: number) {
  const d = new Date(at);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** The heading a clip sits under. Pinned clips come first in every view but Pinned and Trash. */
export function groupOf(clip: Pick<Clip, "created_at" | "is_pinned">, view: LibraryView, now = Date.now()) {
  if (view === "trash") return "In Trash";
  if (clip.is_pinned && view !== "pinned") return "Pinned";
  const at = Date.parse(clip.created_at);
  if (Number.isNaN(at)) return "Older";
  const today = startOfDay(now);
  if (at >= today) return "Today";
  if (at >= today - DAY) return "Yesterday";
  if (at >= today - 6 * DAY) return "This week";
  if (at >= today - 30 * DAY) return "This month";
  return "Older";
}

export type Item =
  | { kind: "head"; key: string; label: string }
  | { kind: "row"; key: string; index: number }
  | { kind: "tiles"; key: string; start: number; end: number };

export const HEAD_HEIGHT = 34;
export const ROW_HEIGHT = 52;
export const TILE_MIN = 150;
export const TILE_GAP = 8;

/** Columns of the image grid for a list this wide (CSS pixels, padding excluded). */
export function gridColumns(width: number) {
  return Math.max(1, Math.floor((width + TILE_GAP) / (TILE_MIN + TILE_GAP)));
}

/** Height of one grid line: a 16:10 picture, two lines of text, padding and the gap. */
export function tileHeight(width: number, cols: number) {
  const tile = (width - TILE_GAP * (cols - 1)) / cols;
  return Math.round((tile - 12) * 10 / 16) + 12 + 6 + 36 + TILE_GAP;
}

/**
 * Flattens clips into what the virtual list draws: date headings, then rows (list) or lines
 * of tiles (grid). `itemOf[i]` is the item that holds clip `i`, for scrolling to it.
 */
export function buildItems(clips: Pick<Clip, "id" | "created_at" | "is_pinned">[], view: LibraryView, mode: Mode, cols: number, now = Date.now()) {
  const items: Item[] = [];
  const itemOf: number[] = [];
  const grid = mode === "grid" && view !== "trash";
  let group = "";
  let line: { start: number; end: number } | null = null;
  const closeLine = () => {
    if (line) items.push({ kind: "tiles", key: `t-${clips[line.start].id}`, start: line.start, end: line.end });
    line = null;
  };
  clips.forEach((clip, index) => {
    const label = groupOf(clip, view, now);
    if (label !== group) {
      closeLine();
      group = label;
      items.push({ kind: "head", key: `h-${label}`, label });
    }
    if (!grid) {
      itemOf[index] = items.length;
      items.push({ kind: "row", key: clip.id, index });
      return;
    }
    if (!line || line.end - line.start >= cols) {
      closeLine();
      line = { start: index, end: index };
    }
    itemOf[index] = items.length;
    line.end = index + 1;
  });
  closeLine();
  return { items, itemOf };
}

export type Command =
  | { type: "move"; by: number; extend?: boolean }
  | { type: "first" } | { type: "last" }
  | { type: "page"; by: 1 | -1 }
  | { type: "open" } | { type: "check"; range: boolean } | { type: "check-all" }
  | { type: "copy" } | { type: "copy-nth"; index: number } | { type: "pin" } | { type: "edit" }
  | { type: "delete" } | { type: "undo" } | { type: "escape" } | { type: "search" }
  | { type: "to-list" } | { type: "type" };

export type KeyLike = { key: string; ctrlKey: boolean; metaKey?: boolean; altKey: boolean; shiftKey: boolean; isComposing?: boolean };
export type KeyContext = {
  /** Focus is on the clip list. */
  inList: boolean;
  /** Focus is in the search box. */
  inSearch: boolean;
  grid: boolean;
  cols: number;
  trash: boolean;
  canUndo: boolean;
};

/** Maps a key press in the Library to a command, or null to let the page handle it. */
export function libraryKey(e: KeyLike, c: KeyContext): Command | null {
  if (e.isComposing) return null;
  const ctrl = e.ctrlKey || !!e.metaKey;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (key === "Escape") return { type: "escape" };
  if (ctrl && !e.altKey && (key === "f" || key === "k")) return { type: "search" };
  if (e.altKey && !ctrl && /^[1-9]$/.test(key) && !c.trash && (c.inList || c.inSearch)) return { type: "copy-nth", index: Number(key) - 1 };
  if (c.inSearch) return key === "ArrowDown" ? { type: "to-list" } : null;
  if (!c.inList) return null;
  const step = c.grid ? c.cols : 1;
  if (!ctrl && !e.altKey) {
    switch (key) {
      case "ArrowDown": return { type: "move", by: step, extend: e.shiftKey };
      case "ArrowUp": return { type: "move", by: -step, extend: e.shiftKey };
      case "ArrowRight": return c.grid ? { type: "move", by: 1, extend: e.shiftKey } : null;
      case "ArrowLeft": return c.grid ? { type: "move", by: -1, extend: e.shiftKey } : null;
      case "PageDown": return { type: "page", by: 1 };
      case "PageUp": return { type: "page", by: -1 };
      case "Home": return { type: "first" };
      case "End": return { type: "last" };
      case " ": return { type: "check", range: e.shiftKey };
      case "Enter": return { type: "open" };
      case "Delete": return { type: "delete" };
    }
    if (e.key.length === 1 && /\S/.test(e.key)) return { type: "type" };
    return null;
  }
  if (ctrl && !e.altKey) {
    if (key === "a") return { type: "check-all" };
    if (key === "c") return c.trash ? null : { type: "copy" };
    if (key === "p") return c.trash ? null : { type: "pin" };
    if (key === "e") return c.trash ? null : { type: "edit" };
    if (key === "z") return c.canUndo ? { type: "undo" } : null;
  }
  return null;
}

/** A press on a row starts a drag, except on its buttons and its checkbox: those handle
 *  their own clicks. (The drag holds the pointer, so the click would land on the row and
 *  copy the clip instead of ticking the box.) */
export function pressStartsDrag(target: EventTarget | null): boolean {
  const element = target as { closest?: (selector: string) => unknown } | null;
  return !(typeof element?.closest === "function" && element.closest(".rb, .cb"));
}
