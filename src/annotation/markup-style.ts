/** The markup colour and stroke, remembered between edits. */
export interface MarkupStyle { color: string; width: number }

export const DEFAULT_MARKUP_STYLE: MarkupStyle = { color: "#ef4444", width: 4 };
/** Stroke widths the editor offers: Thin, Medium, Thick and Bold. */
export const STROKE_WIDTHS = [2, 4, 8, 16] as const;
const STYLE_KEY = "snipynest.markup-style";

function browserStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/** Reads the last markup style. Anything malformed falls back to the default. */
export function loadMarkupStyle(storage: Pick<Storage, "getItem"> | undefined = browserStorage()): MarkupStyle {
  try {
    const value = JSON.parse(storage?.getItem(STYLE_KEY) ?? "null") as Partial<MarkupStyle> | null;
    if (
      value &&
      typeof value.color === "string" &&
      /^#[0-9a-f]{6}$/i.test(value.color) &&
      STROKE_WIDTHS.some(width => width === value.width)
    )
      return { color: value.color.toLowerCase(), width: value.width as number };
  } catch {
    // Storage is unavailable or holds something else.
  }
  return DEFAULT_MARKUP_STYLE;
}

export function saveMarkupStyle(style: MarkupStyle, storage: Pick<Storage, "setItem"> | undefined = browserStorage()) {
  try {
    storage?.setItem(STYLE_KEY, JSON.stringify(style));
  } catch {
    // Storage is full or unavailable; the style is simply not remembered.
  }
}
