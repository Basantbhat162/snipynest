import { convertFileSrc } from "@tauri-apps/api/core";
import type { Clip } from "../types/clip";

/** `sm` fits Quick Clipboard rows; `md` fits Sidebar cards and the Capture Pad. */
export type ThumbSize = "sm" | "md";

// The image hash in `v` makes each URL's bytes permanent, so the WebView may cache them.
function mediaUrl(route: string, clip: Pick<Clip, "id" | "hash">, query = "") {
  return `${convertFileSrc(`${route}/${clip.id}`, "snipy")}?${query}v=${encodeURIComponent(clip.hash.slice(0, 16))}`;
}

/** A bounded preview of an image or PDF Clip, served by src-tauri/src/media.rs. */
export function clipThumbUrl(clip: Pick<Clip, "id" | "hash">, size: ThumbSize = "md") {
  return mediaUrl("thumb", clip, `s=${size}&`);
}

/** A recording, played in parts (HTTP ranges) straight from its file. */
export function clipVideoUrl(clip: Pick<Clip, "id" | "hash">) {
  return mediaUrl("video", clip);
}

/** The stored original of an image Clip. Load it with `crossOrigin = "anonymous"` to draw it on a canvas. */
export function clipImageUrl(clip: Pick<Clip, "id" | "hash">) {
  return mediaUrl("full", clip);
}
