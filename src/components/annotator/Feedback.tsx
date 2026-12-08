import { ZoomIn, ZoomOut } from "lucide-react";

/** The hint or message at the left of the bar under the image. Errors stay until fixed. */
export function EditorFeedback({ error, status, idle }: { error: string; status: string; idle: string }) {
  const text = status || idle;
  return (
    <div className="annotator-feedback" aria-live="polite">
      {error ? <p role="alert" className="annotator-error">{error}</p> : <p title={text}>{text}</p>}
    </div>
  );
}

interface ZoomProps {
  label: string;
  disabled: boolean;
  canZoomIn: boolean;
  canZoomOut: boolean;
  onZoom: (direction: number) => void;
  onToggle: () => void;
}

/** Zoom out, Fit or the current size, and zoom in, at the right of the bar under the image. */
export function ZoomPill({ label, disabled, canZoomIn, canZoomOut, onZoom, onToggle }: ZoomProps) {
  return (
    <div className="annotator-zoom" role="group" aria-label="Image zoom">
      <button aria-label="Zoom out" title="Zoom out (Ctrl+minus or Ctrl+wheel)" onClick={() => onZoom(-1)} disabled={disabled || !canZoomOut}><ZoomOut size={14} /></button>
      <button className="annotator-zoom-value" title={label === "Fit" ? "View at 100% (Ctrl+1)" : "Fit the image (Ctrl+0)"} onClick={onToggle} disabled={disabled}>{label}</button>
      <button aria-label="Zoom in" title="Zoom in (Ctrl+plus or Ctrl+wheel)" onClick={() => onZoom(1)} disabled={disabled || !canZoomIn}><ZoomIn size={14} /></button>
    </div>
  );
}
