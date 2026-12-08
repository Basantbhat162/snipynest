import {
  ArrowRight, Circle, Crop, Grid3x3, Hand, Hash, Highlighter, Minus, MousePointer2, Pen, Shield, Square, Type,
} from "lucide-react";
import type { AnnotationTool } from "../../annotation/document";
import type { CropEdge } from "../../annotation/crop";
import type { Rectangle } from "../../annotation/geometry";

export type EditorMode = "inline" | "window" | "fullscreen";
export type ExportAction = "copy" | "save" | "pdf";
export type CropMode = "adjust" | "draw";

/** Editor tools in toolbar order. `key` is the single-letter shortcut (no modifier). */
export const tools = [
  { id: "crop", label: "Crop", icon: Crop, key: "C" },
  { id: "select", label: "Select", icon: MousePointer2, key: "S" },
  { id: "pen", label: "Pen", icon: Pen, key: "P" },
  { id: "arrow", label: "Arrow", icon: ArrowRight, key: "A" },
  { id: "line", label: "Line", icon: Minus, key: "L" },
  { id: "rect", label: "Box", icon: Square, key: "B" },
  { id: "ellipse", label: "Ellipse", icon: Circle, key: "E" },
  { id: "highlight", label: "Highlight", icon: Highlighter, key: "H" },
  { id: "redact", label: "Redact", icon: Shield, key: "R" },
  { id: "pixelate", label: "Pixelate", icon: Grid3x3, key: "X" },
  { id: "text", label: "Text", icon: Type, key: "T" },
  { id: "step", label: "Step", icon: Hash, key: "N" },
  { id: "pan", label: "Pan", icon: Hand, key: "V" },
] as const;

/** Quick edit shows the tools people use on a screenshot in one bar; the rest are in More. */
export const barTools: readonly AnnotationTool[] = ["select", "crop", "pen", "highlight", "arrow", "rect", "text", "redact", "step"];
/** A separator goes before these in the bar. */
export const barGroups: readonly AnnotationTool[] = ["pen", "redact"];
export const moreTools: readonly AnnotationTool[] = ["line", "ellipse", "pixelate", "pan"];
export const toolInfo = (id: AnnotationTool) => tools.find(tool => tool.id === id)!;

export const ratios = [
  { label: "Free", value: 0 },
  { label: "1:1", value: 1 },
  { label: "4:3", value: 4 / 3 },
  { label: "16:9", value: 16 / 9 },
];

/** The tool for a shortcut key, or null. Letters only; any modifier means it is not a tool key. */
export function toolForKey(event: { key: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean }): AnnotationTool | null {
  if (event.ctrlKey || event.altKey || event.metaKey || event.key.length !== 1) return null;
  const key = event.key.toUpperCase();
  return tools.find(tool => tool.key === key)?.id ?? null;
}

export const palette = [
  { color: "#ef4444", label: "Red" },
  { color: "#f59e0b", label: "Amber" },
  { color: "#22c55e", label: "Green" },
  { color: "#3b82f6", label: "Blue" },
  { color: "#ffffff", label: "White" },
];

export const strokes = [
  { width: 2, label: "Thin" },
  { width: 4, label: "Medium" },
  { width: 8, label: "Thick" },
  { width: 16, label: "Bold" },
];

export const edgeLabels: Record<Exclude<CropEdge, "move">, string> = {
  n: "top edge", e: "right edge", s: "bottom edge", w: "left edge",
  nw: "top left corner", ne: "top right corner", sw: "bottom left corner", se: "bottom right corner",
};

export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** The one-line instruction under the tools for the current tool. */
export function toolHint(tool: AnnotationTool, crop: Rectangle | null, quickCrop: boolean, nextStep: number) {
  switch (tool) {
    case "crop":
      return crop
        ? quickCrop
          ? "Drag edges or draw an area. Ctrl+C copies the selection; Ctrl+S saves it."
          : "Drag any edge or corner to resize. Arrow keys move; focus a handle to resize. Enter applies."
        : "Draw an area on the image, or choose Adjust edges to start from the full image.";
    case "text": return "Click to type. Enter finishes, Shift+Enter adds a line. Drag a label to move it; click it to change the words.";
    case "step": return `Click to place step ${nextStep}.`;
    case "pan": return "Zoom in, then drag to move around the image.";
    case "select": return "Click a mark to select it. Drag or use the arrow keys to move it, change its colour or size, Delete removes it. Double-click a label to edit it.";
    case "redact": return "Drag a solid block over information to remove it.";
    case "pixelate": return "Drag over an area to blur it into blocks. Pixelation can sometimes be reversed; use Redact for passwords and secrets.";
    default: return "Drag on the image to annotate. Ctrl+Z undoes.";
  }
}
