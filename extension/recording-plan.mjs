// Tab recording rules shared by the worker, the offscreen recorder and the popup: the file type,
// size, bit rate, name and limits. Plain functions, so they are tested on their own.

/** A recording stops by itself after an hour; the popup warns five minutes before. */
export const LIMIT_MS = 60 * 60_000;
export const WARN_MS = 55 * 60_000;
/** Auto-scroll speeds in CSS pixels a second: about a paragraph, two or four a second. */
export const SPEEDS = { slow: 120, normal: 240, fast: 480 };
/** The largest picture asked of the browser: a 1440p screen, or a 4K screen at 150%. */
const LONG_SIDE = 2560, SHORT_SIDE = 1440;

/** MP4 (H.264 and AAC) when the browser can make it, which the desktop and its editor read
 *  best; WebM otherwise. `sound`: the tab's sound is recorded too. */
export function pickType(isTypeSupported, sound) {
  const types = sound
    ? [['video/mp4;codecs=avc1.640028,mp4a.40.2', 'mp4'], ['video/mp4;codecs=avc1,mp4a.40.2', 'mp4'], ['video/mp4', 'mp4'], ['video/webm;codecs=vp9,opus', 'webm'], ['video/webm;codecs=vp8,opus', 'webm'], ['video/webm', 'webm']]
    : [['video/mp4;codecs=avc1.640028', 'mp4'], ['video/mp4;codecs=avc1', 'mp4'], ['video/mp4', 'mp4'], ['video/webm;codecs=vp9', 'webm'], ['video/webm;codecs=vp8', 'webm'], ['video/webm', 'webm']];
  for (const [mime, extension] of types) {
    try { if (isTypeSupported(mime)) return { mime, extension }; } catch {}
  }
  return null;
}

/** The tab's picture in device pixels, kept even and within 2560 × 1440 (either way round). */
export function captureSize(width, height, scale = 1) {
  let w = Math.max(2, Math.round(width * (scale || 1))), h = Math.max(2, Math.round(height * (scale || 1)));
  const [maxWidth, maxHeight] = w >= h ? [LONG_SIDE, SHORT_SIDE] : [SHORT_SIDE, LONG_SIDE];
  const fit = Math.min(1, maxWidth / w, maxHeight / h);
  w = Math.max(2, Math.floor(w * fit / 2) * 2); h = Math.max(2, Math.floor(h * fit / 2) * 2);
  return { width: w, height: h };
}

/** About 0.1 bits a pixel at 30 frames a second, between 2 and 12 Mbit/s: sharp text, and an
 *  hour of 1080p is about 2.8 GB. */
export function bitRate(width, height, fps = 30) {
  return Math.round(Math.min(12_000_000, Math.max(2_000_000, width * height * fps * 0.1)));
}

const two = value => String(value).padStart(2, '0');
/** "SnipyNest/SnipyNest tab 2026-12-10 14-03-22.mp4", inside the browser's download folder. */
export function fileName(date, extension, mode = 'tab') {
  const stamp = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}-${two(date.getMinutes())}-${two(date.getSeconds())}`;
  return `SnipyNest/SnipyNest ${mode === 'scroll' ? 'page' : 'tab'} ${stamp}.${extension === 'webm' ? 'webm' : 'mp4'}`;
}

/** "0:42", "12:05", "1:00:00". */
export function clock(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(seconds / 3600), m = Math.floor(seconds / 60) % 60, s = seconds % 60;
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

/** "12.3 MB", "840 KB". */
export function bytes(size) {
  if (size >= 1024 * 1024 * 1024) return `${(size / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(size / 1024))} KB`;
}
