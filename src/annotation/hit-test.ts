import type { Point, Rectangle } from "./geometry.ts";
import type { AnnotationAction } from "./document.ts";

/** Measures text the way the canvas draws it; a rough estimate is used without a canvas. */
export type MeasureText = (text: string, font: string) => number;
const estimate: MeasureText = (text, font) => text.length * (Number.parseFloat(font.replace(/^\D+/, "")) || 16) * 0.6;

/** Annotations the Select tool can pick up. Crops, pans and edit records are not shapes. */
export function isMovable(action: AnnotationAction) {
  return !action.hidden && !["crop", "pan", "select", "edit"].includes(action.tool) && action.points.length > 0;
}

/** The area an annotation covers on the image, including its stroke. */
export function actionBounds(action: AnnotationAction, measure: MeasureText = estimate): Rectangle | null {
  const points = action.points;
  if (!points.length) return null;
  const start = points[0];
  if (action.tool === "text") {
    const fontSize = Math.max(16, action.width * 5);
    const lines = action.text?.split("\n") ?? [""];
    const font = `600 ${fontSize}px "Segoe UI", sans-serif`;
    const width = Math.max(1, ...lines.map(line => measure(line, font)));
    const pad = action.background ? Math.round(fontSize * 0.3) : 0;
    return { x: start.x - pad, y: start.y - pad, width: width + pad * 2, height: lines.length * fontSize * 1.25 + pad * 2 };
  }
  if (action.tool === "step") {
    const radius = Math.max(16, action.width * 4) + Math.max(2, action.width / 2);
    return { x: start.x - radius, y: start.y - radius, width: radius * 2, height: radius * 2 };
  }
  const xs = points.map(point => point.x), ys = points.map(point => point.y);
  const stroke = action.tool === "highlight" ? action.width * 5 : action.tool === "arrow" ? Math.max(12, action.width * 4) : action.width;
  const pad = ["redact", "pixelate"].includes(action.tool) ? 0 : stroke / 2;
  const left = Math.min(...xs) - pad, top = Math.min(...ys) - pad;
  return { x: left, y: top, width: Math.max(...xs) + pad - left, height: Math.max(...ys) + pad - top };
}

function distanceToSegment(point: Point, a: Point, b: Point) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length)) : 0;
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

/**
 * Whether `point` picks up the annotation. Strokes (pen, highlight, line, arrow) are hit near
 * the stroke itself; shapes, labels and steps anywhere inside their area. `tolerance` is in
 * image pixels, so the caller converts a fixed screen distance at the current zoom.
 */
export function hitsAction(action: AnnotationAction, point: Point, tolerance: number, measure?: MeasureText) {
  if (!isMovable(action)) return false;
  const points = action.points;
  if (["pen", "highlight", "line", "arrow"].includes(action.tool)) {
    const reach = tolerance + (action.tool === "highlight" ? action.width * 2.5 : action.width / 2);
    if (points.length === 1) return Math.hypot(point.x - points[0].x, point.y - points[0].y) <= reach;
    const path = action.tool === "line" || action.tool === "arrow" ? [points[0], points[points.length - 1]] : points;
    for (let index = 1; index < path.length; index++)
      if (distanceToSegment(point, path[index - 1], path[index]) <= reach) return true;
    return false;
  }
  const box = actionBounds(action, measure);
  if (!box) return false;
  return point.x >= box.x - tolerance && point.x <= box.x + box.width + tolerance
    && point.y >= box.y - tolerance && point.y <= box.y + box.height + tolerance;
}

/** A copy of the annotation moved by `dx`, `dy` image pixels. */
export function translateAction(action: AnnotationAction, dx: number, dy: number): AnnotationAction {
  return { ...action, points: action.points.map(point => ({ x: point.x + dx, y: point.y + dy })) };
}
