import {
  ArrowRight, Circle, Crop, Hand, Hash, Highlighter, Minus, Pen, Shield, Square, Type,
} from "lucide-react";
import type { AnnotationTool } from "../../annotation/document";
import type { CropEdge } from "../../annotation/crop";
import type { Rectangle } from "../../annotation/geometry";

export type EditorMode = "inline" | "window" | "fullscreen";
export type ExportAction = "copy" | "save" | "pdf";
export type CropMode = "adjust" | "draw";

export const tools = [
  { id: "crop", label: "Crop", icon: Crop },
  { id: "pen", label: "Pen", icon: Pen },
  { id: "arrow", label: "Arrow", icon: ArrowRight },
  { id: "line", label: "Line", icon: Minus },
  { id: "rect", label: "Box", icon: Square },
  { id: "ellipse", label: "Ellipse", icon: Circle },
  { id: "highlight", label: "Highlight", icon: Highlighter },
  { id: "redact", label: "Redact", icon: Shield },
  { id: "text", label: "Text", icon: Type },
  { id: "step", label: "Step", icon: Hash },
  { id: "pan", label: "Pan", icon: Hand },
] as const;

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
    case "text": return "Enter text, then click the image to place it.";
    case "step": return `Click to place step ${nextStep}.`;
    case "pan": return "Zoom in, then drag to move around the image.";
    case "redact": return "Drag a solid block over information to remove it.";
    default: return "Drag on the image to annotate. Ctrl+Z undoes.";
  }
}
