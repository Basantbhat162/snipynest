import { useEffect, useRef } from "react";

const GRID = 15;          // source pixels across
const ZOOM = 8;           // screen pixels per source pixel
const SIZE = GRID * ZOOM; // loupe canvas size in CSS pixels
const OFFSET = 24;        // gap between the pointer and the loupe

export function hex(pixel: ArrayLike<number>) {
  return `#${[pixel[0], pixel[1], pixel[2]].map(c => c.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

/**
 * A magnifier for precise Screen snip selection: 15 × 15 source pixels at 8×, a centre
 * marker and the colour under the pointer. It follows the pointer over `area` only and
 * draws in an animation frame, without React renders, so it never slows the selection.
 */
export function Loupe({ source, area, active }: {
  source: React.RefObject<HTMLCanvasElement | null>;
  area: React.RefObject<HTMLElement | null>;
  active: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLCanvasElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    let point: { x: number; y: number } | null = null;
    const draw = () => {
      frame = 0;
      const box = root.current, canvas = source.current, target = view.current;
      if (!box || !canvas || !target) return;
      if (!point) { box.hidden = true; return; }
      const rect = canvas.getBoundingClientRect();
      const sx = (point.x - rect.left) * canvas.width / Math.max(1, rect.width);
      const sy = (point.y - rect.top) * canvas.height / Math.max(1, rect.height);
      if (sx < 0 || sy < 0 || sx >= canvas.width || sy >= canvas.height) { box.hidden = true; return; }
      const context = target.getContext("2d");
      if (!context) return;
      const ratio = window.devicePixelRatio || 1;
      if (target.width !== SIZE * ratio) { target.width = target.height = SIZE * ratio; }
      context.imageSmoothingEnabled = false;
      context.clearRect(0, 0, target.width, target.height);
      const half = Math.floor(GRID / 2);
      context.drawImage(canvas, Math.floor(sx) - half, Math.floor(sy) - half, GRID, GRID, 0, 0, target.width, target.height);
      try {
        const pixel = canvas.getContext("2d")?.getImageData(Math.floor(sx), Math.floor(sy), 1, 1).data;
        if (label.current) label.current.textContent = pixel ? `${hex(pixel)} · ${Math.floor(sx)}, ${Math.floor(sy)}` : "";
      } catch {
        if (label.current) label.current.textContent = `${Math.floor(sx)}, ${Math.floor(sy)}`;
      }
      // Keep the loupe beside the pointer and inside the window.
      const width = SIZE, height = SIZE + 22;
      const left = point.x + OFFSET + width > window.innerWidth ? point.x - OFFSET - width : point.x + OFFSET;
      const top = point.y + OFFSET + height > window.innerHeight ? point.y - OFFSET - height : point.y + OFFSET;
      box.style.transform = `translate(${Math.max(0, left)}px, ${Math.max(0, top)}px)`;
      box.hidden = false;
    };
    const move = (event: PointerEvent) => {
      const inside = event.target instanceof Node && !!area.current?.contains(event.target);
      point = inside ? { x: event.clientX, y: event.clientY } : null;
      if (!frame) frame = requestAnimationFrame(draw);
    };
    const leave = () => { point = null; if (!frame) frame = requestAnimationFrame(draw); };
    window.addEventListener("pointermove", move, { passive: true });
    document.addEventListener("pointerleave", leave);
    return () => {
      window.removeEventListener("pointermove", move);
      document.removeEventListener("pointerleave", leave);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [active, source, area]);
  if (!active) return null;
  return <div className="snip-loupe" ref={root} hidden aria-hidden="true">
    <canvas ref={view} style={{ width: SIZE, height: SIZE }}/>
    <span ref={label}/>
  </div>;
}
