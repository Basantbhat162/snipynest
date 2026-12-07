import {
  Pin,
  Trash2,
  Copy,
  Crop,
  GripVertical,
  Undo2,
  Image as ImageIcon,
  FileText,
  Code2,
  Link2,
  LocateFixed,
} from "lucide-react";
import type { Clip } from "../types/clip";
import { formatBytes, clipDate } from "../lib/format";
import { useNativeDrag } from "../lib/useNativeDrag";
import { ClipThumb } from "./ClipThumb";
import { memo, useRef } from "react";
interface Props {
  clip: Clip;
  isSelected: boolean;
  isFocused?: boolean;
  shortcutNumber?: number;
  busy?: boolean;
  onSelect: (id: string, range: boolean) => void;
  onReveal?: (id: string) => void;
  onCopy: (clip: Clip) => void;
  onTogglePin: (id: string) => void;
  onTrash: (id: string) => void;
  onRestore: (id: string) => void;
  onPermanentDelete: (id: string) => void;
  onOpenAnnotator: (clip: Clip) => void;
  onOpenPreview: (clip: Clip) => void;
  onNativeDrag: (id: string) => void;
  isTrashView?: boolean;
}
/** One history card. Memoised: it re-renders only when its own props change. */
export const ClipCard = memo(function ClipCard({
  clip,
  isSelected,
  isFocused = false,
  shortcutNumber,
  busy,
  onSelect,
  onReveal,
  onCopy,
  onTogglePin,
  onTrash,
  onRestore,
  onPermanentDelete,
  onOpenAnnotator,
  onOpenPreview,
  onNativeDrag,
  isTrashView = false,
}: Props) {
  const dragged = useRef(false);
  const drag = useNativeDrag(() => {
    if (!busy && !isTrashView) { dragged.current = true; onNativeDrag(clip.id); }
  });
  const Icon =
    clip.clip_type === "image"
      ? ImageIcon
      : clip.clip_type === "code"
        ? Code2
        : clip.clip_type === "link"
          ? Link2
          : FileText;
  return (
    <article
      className={
        "clip-card" +
        (isSelected ? " selected" : "") +
        (isFocused ? " focused" : "")
      }
      aria-label={
        clip.clip_type + " clip from " + (clip.source_app || "Unknown app")
      }
    >
      <div className="clip-meta">
        <label className="select-clip">
          <input
            type="checkbox"
            aria-label="Select clip"
            checked={isSelected}
            disabled={busy}
            title="Select clip. Shift-click another checkbox to select the range."
            onChange={() => {}}
            onClick={event => onSelect(clip.id, event.shiftKey)}
          />
        </label>
        <span className={"clip-type type-" + clip.clip_type} aria-hidden="true"><Icon size={13} /></span>
        <span
          className="clip-source"
          title={clip.source_title || clip.source_app}
        >
          {clip.source_app?.replace(/\.exe$/i, "") || "Clipboard"}
        </span>
        <time title={new Date(clip.created_at).toLocaleString()}>
          {clipDate(clip.created_at)}
        </time>
        {!isTrashView && (
          <button
            className={
              "icon-button compact clip-pin" + (clip.is_pinned ? " is-active" : "")
            }
            aria-label={clip.is_pinned ? "Unpin clip" : "Pin clip"}
            aria-pressed={clip.is_pinned}
            title={clip.is_pinned ? "Unpin" : "Pin"}
            onClick={() => onTogglePin(clip.id)}
            disabled={busy}
          >
            <Pin size={14} />
          </button>
        )}
      </div>
      {clip.clip_type === "image" || clip.clip_type === "file" ? (
        <button type="button" className="clip-image" {...(!isTrashView ? drag : {})}
          onPointerDown={event => { dragged.current=false; if(!busy && !isTrashView) drag.onPointerDown(event); }}
          disabled={busy || isTrashView} aria-label={clip.clip_type === "file" ? "Open PDF capture" : "Open captured image"}
          title={clip.clip_type === "file" ? "Open PDF · drag to share" : "Open image · drag to share"}
          onClick={() => { if (dragged.current) { dragged.current=false; return; } if (!busy && !isTrashView) onOpenPreview(clip); }}>
          <ClipThumb
            clip={clip}
            alt={clip.source_title || (clip.clip_type === "file" ? "PDF capture preview" : "Clipboard image")}
            fallback={<span className="muted">{clip.clip_type === "file" ? "PDF capture · drag to share" : "Image preview unavailable"}</span>}
          />
          {clip.clip_type === "file" && <span className="image-dimensions">PDF</span>}
          {clip.dimensions && (
            <span className="image-dimensions">{clip.dimensions}</span>
          )}
        </button>
      ) : (
        <p
          {...(!isTrashView ? drag : {})}
          onDoubleClick={event => { const selection = window.getSelection(); const range = document.createRange(); range.selectNodeContents(event.currentTarget); selection?.removeAllRanges(); selection?.addRange(range); }}
          className={
            "clip-text " +
            (clip.clip_type === "code"
              ? "code"
              : clip.clip_type === "link"
                ? "link"
                : "")
          }
          title={clip.text_content}
        >
          {clip.text_content || "Empty clip"}
        </p>
      )}
      <div className="clip-footer">
        <span className="clip-size">
          {clip.clip_type === "image" || clip.clip_type === "file"
            ? formatBytes(clip.byte_size)
            : clip.char_count.toLocaleString() + " characters"}
        </span>
        <div className="clip-actions">
          {onReveal && <button className="icon-button" aria-label="Show in history" title="Show in history · clear search and jump to this clip" disabled={busy} onClick={() => onReveal(clip.id)}><LocateFixed size={16}/></button>}
          {isTrashView ? (
            <>
              <button
                className="text-button"
                onClick={() => onRestore(clip.id)}
                disabled={busy}
              >
                <Undo2 size={14} />
                Restore
              </button>
              <button
                className="icon-button danger"
                aria-label="Delete clip permanently"
                title="Delete permanently"
                onClick={() => onPermanentDelete(clip.id)}
                disabled={busy}
              >
                <Trash2 size={15} />
              </button>
            </>
          ) : (
            <>
              {clip.clip_type !== "image" && clip.clip_type !== "file" && <button
                className="icon-button drag-handle"
                {...drag}
                aria-label="Drag clip to another app"
                title="Drag to another app"
                disabled={busy}
              >
                <GripVertical size={16} />
              </button>}
              {clip.clip_type === "image" && (
                <button
                  className="icon-button"
                  aria-label="Edit image"
                  title="Crop and annotate"
                  onClick={() => onOpenAnnotator(clip)}
                  disabled={busy}
                >
                  <Crop size={16} />
                </button>
              )}
              <button
                className="icon-button"
                aria-label="Move clip to Trash"
                title="Move to Trash"
                onClick={() => onTrash(clip.id)}
                disabled={busy}
              >
                <Trash2 size={15} />
              </button>
              <button
                className="text-button copy-button"
                onClick={() => onCopy(clip)}
                disabled={busy}
              >
                <Copy size={14} />
                Copy{shortcutNumber && <kbd>{shortcutNumber}</kbd>}
              </button>
            </>
          )}
        </div>
      </div>
    </article>
  );
});
