// Words and icons for one clip, shared by the clipboard popup and the Library.
// Pure functions only: no commands, so either window may import them.
import type { Clip } from "../types/clip.ts";

export type IconName = keyof typeof ICONS;

/** Segoe Fluent Icons code points (Segoe MDL2 Assets on Windows 10). */
export const ICONS = {
  search: "\uE721",
  pause: "\uE769",
  play: "\uE768",
  more: "\uE712",
  close: "\uE711",
  pin: "\uE718",
  unpin: "\uE77A",
  copy: "\uE8C8",
  paste: "\uE77F",
  del: "\uE74D",
  edit: "\uE70F",
  link: "\uE71B",
  image: "\uE91B",
  doc: "\uE8A5",
  code: "\uE943",
  note: "\uE70B",
  settings: "\uE713",
  shield: "\uEA18",
  undo: "\uE7A7",
  check: "\uE73E",
  library: "\uE8F1",
  warn: "\uE7BA",
  info: "\uE946",
  open: "\uE8A7",
  history: "\uE81C",
  font: "\uE8D2",
  list: "\uE8FD",
  grid: "\uF0E2",
  snip: "\uF406",
  save: "\uE74E",
  select: "\uE8B3",
  refresh: "\uE72C",
  back: "\uE72B",
  video: "\uE714",
  folder: "\uE838",
} as const;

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
  if (clip.clip_type === "video") return clip.text_content?.trim() || "Screen recording";
  return (clip.text_content ?? "").replace(/\s+/g, " ").trim();
}

export function detail(clip: Pick<Clip, "clip_type" | "dimensions" | "char_count" | "byte_size"> & { duration_ms?: number }) {
  if (clip.clip_type === "image") return clip.dimensions?.replace(/\s*[x×]\s*/i, " × ") ?? "Image";
  if (clip.clip_type === "video") return `${duration(clip.duration_ms ?? 0)} · ${size(clip.byte_size)}`;
  if (clip.clip_type === "file") return size(clip.byte_size);
  return clip.char_count === 1 ? "1 character" : `${(clip.char_count ?? 0).toLocaleString("en-US")} characters`;
}

/** "1:05", "12:00" or "1:02:03" for a recording's length. */
export function duration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600), minutes = Math.floor(total / 60) % 60, seconds = total % 60;
  const two = (value: number) => String(value).padStart(2, "0");
  return hours ? `${hours}:${two(minutes)}:${two(seconds)}` : `${minutes}:${two(seconds)}`;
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
  return clip.clip_type === "link" ? "link" : clip.clip_type === "code" ? "code" : clip.clip_type === "file" ? "doc" : clip.clip_type === "image" ? "image" : clip.clip_type === "video" ? "video" : "note";
}
