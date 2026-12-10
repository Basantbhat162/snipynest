import type {Rectangle} from "../annotation/geometry";

/**
 * The video editor's edit list (ADR 0038). The original file never changes while editing:
 * the list says which parts to keep, the crop and whether the sound stays, and Export makes
 * a new video from it. Every change returns a new value, so undo keeps whole snapshots.
 */

/** The shortest part the editor makes or keeps, in milliseconds (the export drops shorter ones). */
export const MIN_PART_MS = 100;
/** The smallest crop, in pixels a side (the recorder's own limit). */
export const MIN_CROP = 32;

export interface VideoEdits {
  /** The original's length in milliseconds. */
  duration: number;
  /** Where the video is split, inside (0, duration), sorted. */
  cuts: readonly number[];
  /** The start of each deleted part. */
  removed: readonly number[];
  /** The ends kept by the trim handles. */
  trimStart: number;
  trimEnd: number;
  /** Pixels of the original to keep, or the whole picture. */
  crop: Rectangle | null;
  mute: boolean;
}

export interface Part { start: number; end: number; removed: boolean }

/** What the export command takes: kept parts in whole milliseconds, an even crop. */
export interface ExportEdit {
  keep: [number, number][];
  crop: {x: number; y: number; width: number; height: number} | null;
  mute: boolean;
  size: number | null;
}

export function initialEdits(duration: number): VideoEdits {
  const length = Math.max(0, Math.round(duration));
  return {duration: length, cuts: [], removed: [], trimStart: 0, trimEnd: length, crop: null, mute: false};
}

/** The parts between cuts, start to end of the original. */
export function parts(edits: VideoEdits): Part[] {
  const edges = [0, ...edits.cuts, edits.duration];
  const removed = new Set(edits.removed);
  return edges.slice(0, -1).map((start, index) => ({start, end: edges[index + 1], removed: removed.has(start)}));
}

/** The part holding `at` (the last part holds the very end). */
export function partAt(edits: VideoEdits, at: number): Part {
  const all = parts(edits);
  return all.find(part => at >= part.start && at < part.end) ?? all[all.length - 1];
}

/** The ranges that end up in the result: kept parts inside the trim, joined where they touch. */
export function keptRanges(edits: VideoEdits): [number, number][] {
  const ranges: [number, number][] = [];
  for (const part of parts(edits)) {
    if (part.removed) continue;
    const start = Math.max(part.start, edits.trimStart), end = Math.min(part.end, edits.trimEnd);
    if (end <= start) continue;
    const last = ranges[ranges.length - 1];
    if (last && last[1] >= start) last[1] = Math.max(last[1], end);
    else ranges.push([start, end]);
  }
  return ranges.filter(([start, end]) => end - start >= MIN_PART_MS);
}

export function resultLength(edits: VideoEdits): number {
  return keptRanges(edits).reduce((total, [start, end]) => total + end - start, 0);
}

/** Where `at` falls in the result (the time a kept moment plays at after export). */
export function resultTime(edits: VideoEdits, at: number): number {
  let before = 0;
  for (const [start, end] of keptRanges(edits)) {
    if (at < start) break;
    if (at < end) return before + at - start;
    before += end - start;
  }
  return before;
}

/** `at` if it is kept, else the start of the next kept range, or null after the last one. */
export function nextKept(edits: VideoEdits, at: number): number | null {
  for (const [start, end] of keptRanges(edits)) {
    if (at < start) return start;
    if (at < end) return at;
  }
  return null;
}

export function canSplit(edits: VideoEdits, at: number): boolean {
  return at >= edits.trimStart + MIN_PART_MS && at <= edits.trimEnd - MIN_PART_MS &&
    edits.cuts.every(cut => Math.abs(cut - at) >= MIN_PART_MS);
}

/** Splits the part at `at` in two. A split inside a deleted part leaves both halves deleted. */
export function split(edits: VideoEdits, at: number): VideoEdits {
  const point = Math.round(at);
  if (!canSplit(edits, point)) return edits;
  const removed = partAt(edits, point).removed ? [...edits.removed, point] : edits.removed;
  return {...edits, cuts: [...edits.cuts, point].sort((a, b) => a - b), removed};
}

/** Deleting the part at `at` would still leave something to save. */
export function canDelete(edits: VideoEdits, at: number): boolean {
  const part = partAt(edits, at);
  if (part.removed) return false;
  return resultLength({...edits, removed: [...edits.removed, part.start]}) >= MIN_PART_MS;
}

/** Deletes the part at `at`, or brings it back if it is deleted. */
export function togglePart(edits: VideoEdits, at: number): VideoEdits {
  const part = partAt(edits, at);
  if (part.removed) return {...edits, removed: edits.removed.filter(start => start !== part.start)};
  return canDelete(edits, at) ? {...edits, removed: [...edits.removed, part.start]} : edits;
}

/** Moves the trim handles; refused when less than a moment would be left. */
export function setTrim(edits: VideoEdits, start: number, end: number): VideoEdits {
  const trimStart = Math.round(Math.max(0, Math.min(start, edits.duration)));
  const trimEnd = Math.round(Math.max(0, Math.min(end, edits.duration)));
  if (trimEnd - trimStart < MIN_PART_MS) return edits;
  if (trimStart === edits.trimStart && trimEnd === edits.trimEnd) return edits;
  const next = {...edits, trimStart, trimEnd};
  return resultLength(next) >= MIN_PART_MS ? next : edits;
}

/** A crop inside a `width` × `height` picture with even edges, or null for the whole picture. */
export function evenCrop(crop: Rectangle | null, width: number, height: number): Rectangle | null {
  if (!crop) return null;
  const x = Math.max(0, Math.floor(crop.x / 2) * 2), y = Math.max(0, Math.floor(crop.y / 2) * 2);
  const right = Math.min(width, crop.x + crop.width), bottom = Math.min(height, crop.y + crop.height);
  const w = Math.floor((right - x) / 2) * 2, h = Math.floor((bottom - y) / 2) * 2;
  if (w >= (width & ~1) && h >= (height & ~1)) return null;
  return {x, y, width: w, height: h};
}

/** Anything that would make the result differ from the original. */
export function changed(edits: VideoEdits): boolean {
  const kept = keptRanges(edits);
  const whole = kept.length === 1 && kept[0][0] === 0 && kept[0][1] === edits.duration;
  return !whole || !!edits.crop || edits.mute;
}

/** The export command's input. `size`: the largest short side, or null to keep the size. */
export function exportEdit(edits: VideoEdits, size: number | null): ExportEdit {
  return {
    keep: keptRanges(edits).map(([start, end]) => [Math.round(start), Math.round(end)]),
    crop: edits.crop && {x: Math.round(edits.crop.x), y: Math.round(edits.crop.y), width: Math.round(edits.crop.width), height: Math.round(edits.crop.height)},
    mute: edits.mute,
    size,
  };
}

/** "0:07.4", "12:03.0" or "1:02:03.0": minutes, seconds and tenths. */
export function clock(ms: number): string {
  const tenths = Math.max(0, Math.floor(ms / 100));
  const hours = Math.floor(tenths / 36000), minutes = Math.floor(tenths / 600) % 60, seconds = Math.floor(tenths / 10) % 60;
  const tail = `${String(seconds).padStart(2, "0")}.${tenths % 10}`;
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${tail}` : `${minutes}:${tail}`;
}

/** The sizes offered for the result: only ones smaller than the kept picture. */
export function sizeChoices(width: number, height: number): {label: string; value: number | null}[] {
  const short = Math.min(width, height);
  return [{label: "Original", value: null}, ...[1080, 720].filter(value => value < short).map(value => ({label: `${value}p`, value}))];
}

/** Undo history of whole edit lists. */
export interface History<T> { past: readonly T[]; present: T; future: readonly T[] }

export const HISTORY_LIMIT = 100;

export const startHistory = <T>(present: T): History<T> => ({past: [], present, future: []});

export function commit<T>(history: History<T>, next: T): History<T> {
  if (next === history.present) return history;
  return {past: [...history.past, history.present].slice(-HISTORY_LIMIT), present: next, future: []};
}

export function undo<T>(history: History<T>): History<T> {
  if (!history.past.length) return history;
  return {past: history.past.slice(0, -1), present: history.past[history.past.length - 1], future: [history.present, ...history.future]};
}

export function redo<T>(history: History<T>): History<T> {
  if (!history.future.length) return history;
  return {past: [...history.past, history.present], present: history.future[0], future: history.future.slice(1)};
}
