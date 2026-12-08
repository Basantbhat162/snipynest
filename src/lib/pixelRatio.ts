/**
 * Display scale for canvases. Windows can mix 100%, 150% and 200% monitors; moving a window
 * between them changes `devicePixelRatio`, and a canvas sized for the old scale turns blurry
 * or wastes memory until it is resized.
 */

/** A preview canvas never exceeds 4096 × 4096 backing pixels (64 MiB of RGBA). */
export const MAX_PREVIEW_PIXELS = 4096 * 4096;

/** The backing-store scale for a preview of `width` × `height` CSS pixels. */
export function previewPixelRatio(ratio: number, width: number, height: number) {
  const scale = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
  const area = Math.max(1, width) * Math.max(1, height);
  return Math.max(0.25, Math.min(scale, Math.sqrt(MAX_PREVIEW_PIXELS / area)));
}

export function currentPixelRatio() {
  return typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
}

/** Calls `listener` whenever the display scale changes, including moves between monitors. */
export function subscribePixelRatio(listener: (ratio: number) => void) {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  let query: MediaQueryList | null = null;
  const changed = () => { listener(currentPixelRatio()); watch(); };
  const watch = () => {
    query?.removeEventListener("change", changed);
    query = window.matchMedia(`(resolution: ${currentPixelRatio()}dppx)`);
    query.addEventListener("change", changed);
  };
  watch();
  return () => query?.removeEventListener("change", changed);
}
