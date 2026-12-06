import { Expand, Maximize2, Minimize2, Redo2, RotateCcw, X } from "lucide-react";
import type { EditorMode } from "./model";

interface Props {
  title: string;
  size: { width: number; height: number } | null;
  mode: EditorMode;
  locked: boolean;
  closeLocked: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onMode: (mode: EditorMode) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClose: () => void;
}

export function AnnotatorHeader({ title, size, mode, locked, closeLocked, canUndo, canRedo, onMode, onUndo, onRedo, onClose }: Props) {
  return (
    <header className="annotator-header">
      <div>
        <h2 id="annotator-title">{title}</h2>
        <span>
          {size
            ? `${size.width.toLocaleString()} × ${size.height.toLocaleString()} px`
            : "Original resolution"}
        </span>
      </div>
      <div className="annotator-header-actions">
        <button aria-label={mode === "inline" ? "Open editor in maximized window" : "Return to sidebar"} title={mode === "inline" ? "Open maximized window" : "Return to sidebar"} onClick={() => onMode(mode === "inline" ? "window" : "inline")} disabled={locked}>{mode === "inline" ? <Maximize2 size={17}/> : <Minimize2 size={17}/>}</button>
        <button aria-label="Toggle fullscreen editor" title="Fullscreen (F11)" onClick={() => onMode(mode === "fullscreen" ? "window" : "fullscreen")} disabled={locked}><Expand size={17}/></button>
        <button aria-label="Redo last edit" title="Redo (Ctrl+Shift+Z)" disabled={!canRedo || locked} onClick={onRedo}><Redo2 size={17}/></button>
        <button aria-label="Undo last edit (Ctrl+Z)" title="Undo (Ctrl+Z)" onClick={onUndo} disabled={!canUndo || locked}>
          <RotateCcw size={17} />
        </button>
        <button aria-label="Close image editor" title="Close (Escape)" onClick={onClose} disabled={closeLocked}>
          <X size={19} />
        </button>
      </div>
    </header>
  );
}
