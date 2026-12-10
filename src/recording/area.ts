import type {Rectangle} from "../annotation/geometry";

/** The smallest area worth recording, in pixels a side (the recorder refuses less). */
export const MIN_RECORD_SIDE = 32;

const distance = (x: number, y: number, screen: Rectangle) =>
  Math.hypot(x - Math.max(screen.x, Math.min(x, screen.x + screen.width)), y - Math.max(screen.y, Math.min(y, screen.y + screen.height)));

/** The display holding the selection's centre (the nearest one if the centre is in a gap). */
export function recordScreen(selection: Rectangle, screens: readonly Rectangle[]): Rectangle | undefined {
  const x = selection.x + selection.width / 2, y = selection.y + selection.height / 2;
  return [...screens].sort((a, b) => distance(x, y, a) - distance(x, y, b))[0];
}

/**
 * What is recorded for a selection (frame pixels): its part on one display, in whole pixels
 * with even sides (the video format needs them). Null when that is under 32 pixels a side.
 */
export function recordArea(selection: Rectangle, screens: readonly Rectangle[]): Rectangle | null {
  const screen = recordScreen(selection, screens);
  let left = Math.round(selection.x), top = Math.round(selection.y);
  let right = Math.round(selection.x + selection.width), bottom = Math.round(selection.y + selection.height);
  if (screen) {
    left = Math.max(left, screen.x); top = Math.max(top, screen.y);
    right = Math.min(right, screen.x + screen.width); bottom = Math.min(bottom, screen.y + screen.height);
  }
  const width = Math.max(0, right - left) & ~1, height = Math.max(0, bottom - top) & ~1;
  if (width < MIN_RECORD_SIDE || height < MIN_RECORD_SIDE) return null;
  return {x: left, y: top, width, height};
}

/**
 * Where the Record bar goes (CSS pixels): centred under the selection, else above it, else
 * inside its bottom edge, always on the selection's display with a margin.
 */
export function recordBarPosition(selection: Rectangle, bar: {width: number; height: number}, screen: Rectangle, margin = 8, gap = 8): {x: number; y: number} {
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(Math.max(min, max), value));
  const x = clamp(selection.x + selection.width / 2 - bar.width / 2, screen.x + margin, screen.x + screen.width - margin - bar.width);
  const below = selection.y + selection.height + gap, above = selection.y - gap - bar.height;
  const y = below + bar.height <= screen.y + screen.height - margin ? below
    : above >= screen.y + margin ? above
    : selection.y + selection.height - gap - bar.height;
  return {x, y: clamp(y, screen.y + margin, screen.y + screen.height - margin - bar.height)};
}

/** One display in the Display menu. */
export interface DisplayChoice {
  /** Index into the snip screen's display list. */
  index: number;
  /**
   * Windows' number for the display (the one Settings › Display shows) when Windows gave every
   * display a different one; else 1, 2, 3… from left to right, then top to bottom. The menu
   * lists displays by this number and its keys 1–9 choose them.
   */
  number: number;
  /** "Main" for the Windows main display, else where it sits from it: "Left", "Right 2", "Above". */
  name: string;
  width: number;
  height: number;
}

/**
 * The displays as the Display menu lists them. `screens` are in frame pixels; `main` is the
 * Windows main display's top-left corner in the same pixels (Windows puts it at 0,0 of the
 * desktop), so it can be told apart when a display sits to its left or above it.
 */
export function displayChoices(screens: readonly Rectangle[], main: {x: number; y: number} = {x: 0, y: 0}, numbers?: readonly number[]): DisplayChoice[] {
  const order = screens.map((screen, index) => ({screen, index})).sort((a, b) => a.screen.x - b.screen.x || a.screen.y - b.screen.y);
  const windows = numbers?.length === screens.length && numbers.every(number => Number.isInteger(number) && number > 0) && new Set(numbers).size === numbers.length ? numbers : null;
  const found = screens.findIndex(screen => screen.x === main.x && screen.y === main.y);
  // Without the main display (an older snip screen), the leftmost one is the reference.
  const mainIndex = found >= 0 ? found : order[0]?.index ?? -1;
  const home = screens[mainIndex];
  const centre = (screen: Rectangle) => ({x: screen.x + screen.width / 2, y: screen.y + screen.height / 2});
  const side = (screen: Rectangle) => {
    if (!home) return "Display";
    const a = centre(home), b = centre(screen), dx = b.x - a.x, dy = b.y - a.y;
    return Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? "Left" : "Right") : (dy < 0 ? "Above" : "Below");
  };
  // Two displays on the same side are numbered by distance: "Right", then "Right 2".
  const seen = new Map<string, number>();
  const named = new Map<number, string>();
  const byDistance = [...order].filter(({index}) => index !== mainIndex)
    .sort((a, b) => home ? Math.hypot(centre(a.screen).x - centre(home).x, centre(a.screen).y - centre(home).y) - Math.hypot(centre(b.screen).x - centre(home).x, centre(b.screen).y - centre(home).y) : 0);
  for (const {screen, index} of byDistance) {
    const base = side(screen), count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    named.set(index, count === 1 ? base : `${base} ${count}`);
  }
  const choices = order.map(({screen, index}, position) => ({index, number: windows ? windows[index] : position + 1, name: index === mainIndex ? "Main" : named.get(index) ?? "Display", width: Math.round(screen.width), height: Math.round(screen.height)}));
  return windows ? choices.sort((a, b) => a.number - b.number) : choices;
}

/** The rectangle around every display: what "All displays" records. */
export function allDisplaysArea(screens: readonly Rectangle[]): Rectangle | null {
  if (!screens.length) return null;
  const left = Math.min(...screens.map(screen => screen.x)), top = Math.min(...screens.map(screen => screen.y));
  const right = Math.max(...screens.map(screen => screen.x + screen.width)), bottom = Math.max(...screens.map(screen => screen.y + screen.height));
  return {x: left, y: top, width: right - left, height: bottom - top};
}
