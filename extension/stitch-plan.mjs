import { MIN_OUTPUT_SCALE, outputFit } from './capture-core.mjs';

/**
 * Canvas geometry for a capture. `scale` maps CSS pixels to screenshot pixels; `fit` (at
 * most 1) shrinks the stitched output when the full resolution would exceed the limits.
 */
export function imageGeometry(metrics, image) {
  const scale = image.width / metrics.viewportWidth;
  if (!Number.isFinite(scale) || scale <= 0 || Math.abs(image.height - metrics.viewportHeight * scale) > 2) throw new Error('Screenshot dimensions changed. Keep the browser size and zoom unchanged.');
  const height = Math.round(metrics.totalHeight * scale);
  const fit = outputFit(image.width, height);
  if (fit < MIN_OUTPUT_SCALE) throw new Error('This page is too large at the captured resolution. Zoom out and try again.');
  if (fit === 1) return { width: image.width, height, scale };
  return { width: Math.floor(image.width * fit), height: Math.floor(height * fit), scale, fit };
}

/** Destination rows for a frame band in a (possibly scaled) output canvas. */
export function scaledBand(destinationY, height, fit = 1) {
  const top = Math.round(destinationY * fit);
  return { top, height: Math.max(1, Math.round((destinationY + height) * fit) - top) };
}

export function frameRegion({ y, viewportHeight, totalHeight, covered, scale }) {
  if (!Number.isFinite(y) || y < 0 || y > covered + 1) throw new Error('A gap appeared while scrolling. Try capturing the page again.');
  const end = Math.min(totalHeight, y + viewportHeight);
  if (end <= covered) throw new Error('The page stopped scrolling before the capture finished.');
  const destinationY = Math.round(covered * scale);
  const sourceY = destinationY - Math.round(y * scale);
  return { sourceY, destinationY, height: Math.round(end * scale) - destinationY, covered: end };
}
