import { Expand, Maximize2, Minimize2, Shrink, SquarePen, X } from "lucide-react";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import type { EditorMode } from "./model";

interface Props {
  title: string;
  size: { width: number; height: number } | null;
  mode: EditorMode;
  /** Opened from the side panel: the editor is its own window and docks back when it closes. */
  docked: boolean;
  locked: boolean;
  closeLocked: boolean;
  /** Drags a frameless editor window by its title. */
  onMoveStart?: (event: ReactPointerEvent<HTMLElement>) => void;
  onMode: (mode: EditorMode) => void;
  onClose: () => void;
  /** The video editor's own mark, details ("1920 × 1080 · 0:12.4") and Close name. */
  icon?: ReactNode;
  detail?: string;
  closeLabel?: string;
}

/** The editor's title bar: what is being edited, window size controls and Close. */
export function AnnotatorHeader({ title, size, mode, docked, locked, closeLocked, onMoveStart, onMode, onClose, icon, detail, closeLabel = "Close image editor" }: Props) {
  const full = mode === "fullscreen";
  return (
    <header className="annotator-header" onPointerDown={event => { if (!(event.target as HTMLElement).closest("button")) onMoveStart?.(event); }}>
      <span className="annotator-mark" aria-hidden="true">{icon ?? <SquarePen size={15} />}</span>
      <h2 id="annotator-title">{title}</h2>
      <span className="annotator-size">
        {detail ?? (size ? `${size.width.toLocaleString("en-US")} × ${size.height.toLocaleString("en-US")}` : "")}
      </span>
      <div className="annotator-header-actions">
        {!docked && !full && (
          <button aria-label={mode === "inline" ? "Larger editor window" : "Smaller editor"} title={mode === "inline" ? "Larger window" : "Back to the Library size"}
            onClick={() => onMode(mode === "inline" ? "window" : "inline")} disabled={locked}>
            {mode === "inline" ? <Maximize2 size={15} /> : <Minimize2 size={15} />}
          </button>
        )}
        <button aria-label={full ? "Leave full screen" : "Full screen"} title={full ? "Leave full screen (F11)" : "Full screen (F11)"} onClick={() => onMode(full ? "window" : "fullscreen")} disabled={locked}>
          {full ? <Shrink size={15} /> : <Expand size={15} />}
        </button>
        <button className="annotator-close" aria-label={closeLabel} title="Close (Esc)" onClick={onClose} disabled={closeLocked}>
          <X size={17} />
        </button>
      </div>
    </header>
  );
}
