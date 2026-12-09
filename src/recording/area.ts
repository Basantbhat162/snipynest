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
