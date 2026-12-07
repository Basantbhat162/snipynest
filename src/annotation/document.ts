import {
  boundedRectangle,
  nextStepNumber,
  trimUndoHistory,
} from "./geometry.ts";
import type { Point, Rectangle } from "./geometry.ts";

export type AnnotationTool =
  | "crop"
  | "pen"
  | "highlight"
  | "arrow"
  | "line"
  | "rect"
  | "ellipse"
  | "redact"
  | "pixelate"
  | "text"
  | "step"
  | "pan";
export interface AnnotationAction {
  tool: AnnotationTool;
  points: Point[];
  color: string;
  width: number;
  text?: string;
  /** Text only: draw it on a filled label in the markup colour. */
  background?: boolean;
  number?: number;
  crop?: Rectangle;
}
export const MAX_IMAGE_PIXELS = 40_000_000;
const UNDO_BYTES = 4 * 1024 * 1024;
const UNDO_ACTIONS = 256;

/** Black or white, whichever reads better on a `#rrggbb` label colour. */
export function readableTextColor(hex: string) {
  const match = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!match) return "#ffffff";
  const value = Number.parseInt(match[1], 16);
  const linear = [value >> 16, (value >> 8) & 255, value & 255].map(channel => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  // Contrast with white is 1.05 / (L + 0.05); with black it is (L + 0.05) / 0.05.
  return 1.05 / (luminance + 0.05) >= (luminance + 0.05) / 0.05 ? "#ffffff" : "#111111";
}

/** Image pixels a pixelate action may read: the document canvas, or the canvas itself. */
export type PixelSource = CanvasImageSource & { width: number; height: number };

/**
 * The area and block grid for a pixelate action: the rectangle clamped to whole image
 * pixels, and how many blocks cover it. Blocks grow with the stroke width.
 */
export function pixelateGrid(
  rectangle: Rectangle,
  strokeWidth: number,
  imageWidth: number,
  imageHeight: number,
) {
  const left = Math.max(0, Math.floor(rectangle.x));
  const top = Math.max(0, Math.floor(rectangle.y));
  const right = Math.min(imageWidth, Math.ceil(rectangle.x + rectangle.width));
  const bottom = Math.min(imageHeight, Math.ceil(rectangle.y + rectangle.height));
  if (right <= left || bottom <= top) return null;
  const block = Math.max(6, Math.round(strokeWidth * 3));
  const width = right - left, height = bottom - top;
  return {
    x: left, y: top, width, height, block,
    columns: Math.max(1, Math.ceil(width / block)),
    rows: Math.max(1, Math.ceil(height / block)),
  };
}

let scratch: HTMLCanvasElement | null = null;

function pixelate(ctx: CanvasRenderingContext2D, rectangle: Rectangle, strokeWidth: number, source: PixelSource) {
  const grid = pixelateGrid(rectangle, strokeWidth, source.width, source.height);
  if (!grid) return;
  // Shrink the area to one pixel per block, then draw it back without smoothing.
  scratch ??= document.createElement("canvas");
  scratch.width = grid.columns;
  scratch.height = grid.rows;
  const small = scratch.getContext("2d");
  if (!small) return;
  small.imageSmoothingEnabled = true;
  small.imageSmoothingQuality = "high";
  small.drawImage(source, grid.x, grid.y, grid.width, grid.height, 0, 0, grid.columns, grid.rows);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(scratch, 0, 0, grid.columns, grid.rows, grid.x, grid.y, grid.width, grid.height);
  // Release the scratch pixels; the canvas element itself is reused.
  scratch.width = scratch.height = 0;
}

export function drawAnnotation(
  ctx: CanvasRenderingContext2D,
  action: AnnotationAction,
  source: PixelSource = ctx.canvas,
) {
  const start = action.points[0];
  if (!start) return;
  const end = action.points[action.points.length - 1];
  const rectangle = boundedRectangle(start, end, Infinity, Infinity);
  ctx.save();
  ctx.strokeStyle = action.color;
  ctx.fillStyle = action.color;
  ctx.lineWidth = action.width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  switch (action.tool) {
    case "pen":
    case "highlight": {
      if (action.tool === "highlight") {
        ctx.globalAlpha = 0.3;
        ctx.lineWidth = action.width * 5;
      }
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      if (action.points.length === 1) ctx.lineTo(start.x + 0.01, start.y);
      for (const point of action.points.slice(1)) ctx.lineTo(point.x, point.y);
      ctx.stroke();
      break;
    }
    case "rect":
      ctx.strokeRect(
        rectangle.x,
        rectangle.y,
        rectangle.width,
        rectangle.height,
      );
      break;
    case "ellipse":
      ctx.beginPath();
      ctx.ellipse(
        rectangle.x + rectangle.width / 2,
        rectangle.y + rectangle.height / 2,
        rectangle.width / 2,
        rectangle.height / 2,
        0,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
      break;
    case "line":
    case "arrow": {
      const angle = Math.atan2(end.y - start.y, end.x - start.x);
      const head = Math.min(
        Math.max(12, action.width * 4),
        Math.hypot(end.x - start.x, end.y - start.y) / 2,
      );
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
      if (action.tool === "line") break;
      ctx.beginPath();
      ctx.moveTo(end.x, end.y);
      ctx.lineTo(
        end.x - head * Math.cos(angle - Math.PI / 6),
        end.y - head * Math.sin(angle - Math.PI / 6),
      );
      ctx.lineTo(
        end.x - head * Math.cos(angle + Math.PI / 6),
        end.y - head * Math.sin(angle + Math.PI / 6),
      );
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "redact":
      // Solid opaque redaction removes information; pixelation may leave it recoverable.
      ctx.fillStyle = "#111111";
      ctx.fillRect(rectangle.x, rectangle.y, rectangle.width, rectangle.height);
      break;
    case "pixelate":
      // Pixelation hides detail but large blocks of text can sometimes be guessed; the
      // editor hint points to Redact for secrets.
      pixelate(ctx, rectangle, action.width, source);
      break;
    case "text": {
      const fontSize = Math.max(16, action.width * 5);
      const lineHeight = fontSize * 1.25;
      const lines = action.text?.split("\n") ?? [];
      ctx.font = `600 ${fontSize}px "Segoe UI", sans-serif`;
      ctx.textBaseline = "top";
      if (action.background && lines.length) {
        const pad = Math.round(fontSize * 0.3);
        const textWidth = Math.max(...lines.map(line => ctx.measureText(line).width));
        const box = [start.x - pad, start.y - pad, textWidth + pad * 2, lines.length * lineHeight + pad * 2] as const;
        ctx.beginPath();
        if (typeof ctx.roundRect === "function") ctx.roundRect(...box, pad);
        else ctx.rect(...box);
        ctx.fill();
        ctx.fillStyle = readableTextColor(action.color);
      }
      lines.forEach((line, index) => ctx.fillText(line, start.x, start.y + index * lineHeight));
      break;
    }
    case "step": {
      const radius = Math.max(16, action.width * 4);
      ctx.beginPath();
      ctx.arc(start.x, start.y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = Math.max(2, action.width / 2);
      ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.font = `700 ${radius}px "Segoe UI", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(action.number), start.x, start.y);
      break;
    }
  }
  ctx.restore();
}

function applyAction(canvas: HTMLCanvasElement, action: AnnotationAction) {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Image editing is unavailable in this window.");
  if (action.tool === "crop" && action.crop) {
    const { x, y, width, height } = action.crop;
    const pixels = ctx.getImageData(x, y, width, height);
    canvas.width = width;
    canvas.height = height;
    ctx.putImageData(pixels, 0, 0);
  } else drawAnnotation(ctx, action);
}

export class AnnotationDocument {
  readonly canvas = document.createElement("canvas");
  private readonly baseline = document.createElement("canvas");
  private actions: AnnotationAction[] = [];
  private baselineStep = 1;
  private undone: AnnotationAction[] = [];
  private baselineReady = false;
  hasEdits = false;
  get canRedo() { return this.undone.length > 0; }
  snapshot() { this.ensureBaseline(); return { version: 1, baseline: this.baseline.toDataURL("image/png"), actions: this.actions, undone: this.undone, baselineStep: this.baselineStep }; }
  static async restore(snapshot: ReturnType<AnnotationDocument["snapshot"]>) {
    if (snapshot.version !== 1 || snapshot.actions.length + snapshot.undone.length > 256) throw new Error("Draft format is unsupported");
    const image = new Image();
    await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error("Draft image could not load")); image.src = snapshot.baseline; });
    const result = new AnnotationDocument(image);
    result.actions = snapshot.actions; result.undone = snapshot.undone; result.baselineStep = snapshot.baselineStep; result.rebuild(); return result;
  }
  constructor(image: HTMLImageElement, lazyBaseline = false) {
    const width = image.naturalWidth,
      height = image.naturalHeight;
    if (!width || !height || width * height > MAX_IMAGE_PIXELS)
      throw new Error(
        "This image exceeds the 40 megapixel editing limit. Crop it in the source app first.",
      );
    if (width > 32767 || height > 32767)
      throw new Error(
        "This image exceeds the 32,767 pixel canvas limit. Split the capture into shorter images first.",
      );
    this.canvas.width = width;
    this.canvas.height = height;
    const ctx = this.canvas.getContext("2d");
    if (!ctx) throw new Error("Image editing is unavailable in this window.");
    ctx.drawImage(image, 0, 0);
    if (!lazyBaseline) this.ensureBaseline();
  }
  get canUndo() {
    return this.actions.length > 0;
  }
  get nextStep() {
    return nextStepNumber(this.actions, this.baselineStep);
  }
  commit(action: AnnotationAction) {
    this.ensureBaseline();
    this.hasEdits = true;
    this.undone = [];
    // Conservative allocation accounting includes point-object and array overhead.
    this.actions = trimUndoHistory(
      [...this.actions, action],
      (item) => 256 + item.points.length * 64 + (item.text?.length ?? 0) * 2,
      (item) => {
        applyAction(this.baseline, item);
        if (item.tool === "step")
          this.baselineStep = (item.number ?? this.baselineStep) + 1;
      },
      UNDO_BYTES,
      UNDO_ACTIONS,
    );
    applyAction(this.canvas, action);
  }
  undo() {
    const action = this.actions.pop();
    if(action) this.undone.push(action);
    this.rebuild();
  }
  redo() {
    const action = this.undone.pop();
    if (action) { this.actions.push(action); applyAction(this.canvas, action); }
  }
  exportPng(crop?: Rectangle | null) {
    if (!crop) return this.canvas.toDataURL("image/png");
    const {x, y, width, height} = crop;
    if (![x,y,width,height].every(Number.isInteger) || x < 0 || y < 0 || width < 1 || height < 1 || x + width > this.canvas.width || y + height > this.canvas.height)
      throw new Error("The crop is outside the image.");
    const output = document.createElement("canvas");
    try {
      output.width = width; output.height = height;
      const pixels = this.canvas.getContext("2d")!.getImageData(x, y, width, height);
      output.getContext("2d")!.putImageData(pixels, 0, 0);
      return output.toDataURL("image/png");
    } finally { output.width = output.height = 0; }
  }
  dispose() {
    this.canvas.width =
      this.canvas.height =
      this.baseline.width =
      this.baseline.height =
        0;
    this.actions = [];
    this.undone = [];
  }
  private rebuild() {
    if (!this.baselineReady) return;
    this.canvas.width = this.baseline.width;
    this.canvas.height = this.baseline.height;
    this.canvas.getContext("2d")!.drawImage(this.baseline, 0, 0);
    this.actions.forEach((action) => applyAction(this.canvas, action));
  }
  private ensureBaseline() {
    if (this.baselineReady) return;
    this.baseline.width = this.canvas.width;
    this.baseline.height = this.canvas.height;
    const ctx = this.baseline.getContext("2d");
    if (!ctx) throw new Error("Image editing is unavailable in this window.");
    ctx.drawImage(this.canvas, 0, 0);
    this.baselineReady = true;
  }
}
