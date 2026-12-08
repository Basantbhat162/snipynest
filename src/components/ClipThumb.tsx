import { useState, type ReactNode } from "react";
import { clipThumbUrl, type ThumbSize } from "../lib/media";
import type { Clip } from "../types/clip";

/** Loads a Clip preview through the media protocol, decoded off the main thread. */
export function ClipThumb({ clip, size = "md", alt, fallback }: {
  clip: Pick<Clip, "id" | "hash">; size?: ThumbSize; alt: string; fallback: ReactNode;
}) {
  const src = clipThumbUrl(clip, size);
  const [failed, setFailed] = useState<string | null>(null);
  if (failed === src) return <>{fallback}</>;
  return <img src={src} alt={alt} draggable={false} loading="lazy" decoding="async" onError={() => setFailed(src)} />;
}
