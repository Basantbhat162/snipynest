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

/** Tools the editor may open with. Crop, Select and Pan need a reason to be chosen. */
const OPENING_TOOLS = ["pen", "highlight", "arrow", "line", "rect", "ellipse", "redact", "pixelate", "text", "step"] as const;
export type OpeningTool = (typeof OPENING_TOOLS)[number];
/** The first time, a box: what people draw most on a screenshot. */
export const DEFAULT_OPENING_TOOL: OpeningTool = "rect";
const TOOL_KEY = "snipynest.markup-tool";

/** The drawing tool used last, so Edit opens ready to mark up instead of in Crop. */
export function loadOpeningTool(storage: Pick<Storage, "getItem"> | undefined = browserStorage()): OpeningTool {
  try {
    const value = storage?.getItem(TOOL_KEY);
    if (OPENING_TOOLS.some(tool => tool === value)) return value as OpeningTool;
  } catch {
    // Storage is unavailable.
  }
  return DEFAULT_OPENING_TOOL;
}

/** Remembers a drawing tool; Crop, Select and Pan are ignored. */
export function saveOpeningTool(tool: string, storage: Pick<Storage, "setItem"> | undefined = browserStorage()) {
  if (!OPENING_TOOLS.some(known => known === tool)) return;
  try {
    storage?.setItem(TOOL_KEY, tool);
  } catch {
    // Not remembered.
  }
}
