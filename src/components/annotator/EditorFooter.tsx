import { Copy, FileDown, Save } from "lucide-react";
import type { ExportAction } from "./model";

interface Props {
  busy: ExportAction | null;
  /** True while loading, exporting or drawing. */
  locked: boolean;
  /** An unapplied crop blocks Copy and Save outside Quick edit. */
  pendingCrop: boolean;
  onCancel: () => void;
  onExport: (action: ExportAction) => void;
}

export function EditorFooter({ busy, locked, pendingCrop, onCancel, onExport }: Props) {
  return (
    <footer className="annotator-footer">
      <button onClick={onCancel} disabled={!!busy}>
        Cancel
      </button>
      <button onClick={() => onExport("copy")} disabled={locked || pendingCrop} title="Copy image (Ctrl+C)">
        <Copy size={16} />
        {busy === "copy" ? "Copying…" : "Copy image"}
      </button>
      <button onClick={() => onExport("pdf")} disabled={locked} title="Save selected area as a PDF in history (Ctrl+P)">
        <FileDown size={16} />
        {busy === "pdf" ? "Creating PDF…" : "Save PDF"}
      </button>
      <button className="is-primary" onClick={() => onExport("save")} disabled={locked || pendingCrop}>
        <Save size={16} />
        {busy === "save" ? "Saving…" : "Save image"}
      </button>
    </footer>
  );
}

export function EditorFeedback({ error, status, idle }: { error: string; status: string; idle: string }) {
  return (
    <div className="annotator-feedback" aria-live="polite">
      {error ? <p role="alert" className="annotator-error">{error}</p> : <p>{status || idle}</p>}
    </div>
  );
}
