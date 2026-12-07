import { Check, ZoomIn, ZoomOut } from "lucide-react";
import type { AnnotationTool } from "../../annotation/document";
import { palette, strokes, tools, type CropMode } from "./model";

interface Props {
  tool: AnnotationTool;
  /** Tools and options are unavailable while loading, exporting or drawing. */
  disabled: boolean;
  textDisabled: boolean;
  ready: boolean;
  drawing: boolean;
  color: string;
  width: number;
  text: string;
  cropMode: CropMode;
  zoom: number | null;
  scale: number;
  maxZoom: number;
  hint: string;
  textBackground: boolean;
  onTextBackground: (value: boolean) => void;
  canRestartSteps: boolean;
  onRestartSteps: () => void;
  onTool: (tool: AnnotationTool) => void;
  onColor: (color: string) => void;
  onWidth: (width: number) => void;
  onText: (text: string) => void;
  onCropMode: (mode: CropMode) => void;
  onZoom: (direction: number) => void;
  onZoomToggle: () => void;
}

export function ToolOptions(props: Props) {
  const { tool, disabled, ready, drawing, zoom, scale } = props;
  return <>
    <div className="annotator-tools" role="group" aria-label="Image tools">
      {tools.map(({ id, label, icon: Icon, key }) => (
        <button key={id} aria-pressed={tool === id} disabled={disabled} title={`${label} (${key})`} aria-keyshortcuts={key} onClick={() => props.onTool(id)}>
          <Icon size={16} />
          <span>{label}</span>
        </button>
      ))}
    </div>
    <div className="annotator-options">
      {tool !== "crop" && <><div className="annotator-palette" role="group" aria-label="Annotation color">
        {palette.map((item) => (
          <button
            key={item.color}
            aria-label={`${item.label} annotation color`}
            aria-pressed={props.color === item.color}
            disabled={disabled}
            onClick={() => props.onColor(item.color)}
          >
            <span style={{ backgroundColor: item.color }} />
            {props.color === item.color && <Check size={12} />}
          </button>
        ))}
        <input
          type="color"
          className="annotator-custom-color"
          aria-label="Custom annotation color"
          title="Custom color"
          value={props.color}
          disabled={disabled}
          onChange={(event) => props.onColor(event.target.value)}
        />
      </div>
      <label>
        Stroke{" "}
        <select value={props.width} disabled={disabled} onChange={(event) => props.onWidth(Number(event.target.value))}>
          {strokes.map(stroke => <option key={stroke.width} value={stroke.width}>{stroke.label}</option>)}
        </select>
      </label>
      </>}
      {tool === "crop" && <div className="annotator-crop-modes" role="group" aria-label="Crop method">
        <button aria-pressed={props.cropMode === "adjust"} disabled={disabled} onClick={() => props.onCropMode("adjust")}>Adjust edges</button>
        <button aria-pressed={props.cropMode === "draw"} disabled={disabled} onClick={() => props.onCropMode("draw")}>Draw area</button>
      </div>}
      <div className="annotator-zoom" role="group" aria-label="Image zoom">
        <button aria-label="Zoom out" title="Zoom out (Ctrl+minus or Ctrl+wheel)" onClick={() => props.onZoom(-1)} disabled={!ready || zoom === null || drawing}>
          <ZoomOut size={16} />
        </button>
        <button title={zoom === null ? "View image at 100%" : "Fit image in editor"} onClick={props.onZoomToggle} disabled={!ready || drawing}>
          {zoom === null ? "Fit" : `${Math.round(scale * 100)}%`}
        </button>
        <button aria-label="Zoom in" title="Zoom in (Ctrl+plus or Ctrl+wheel)" onClick={() => props.onZoom(1)} disabled={!ready || scale >= props.maxZoom || drawing}>
          <ZoomIn size={16} />
        </button>
      </div>
    </div>
    {tool === "text" && (
      <div className="annotator-text">
        <label>
          Annotation text
          <textarea value={props.text} maxLength={1000} placeholder="Type a label…" rows={2} disabled={props.textDisabled} onChange={(event) => props.onText(event.target.value)} />
        </label>
        <button type="button" className="annotator-toggle" aria-pressed={props.textBackground} disabled={disabled} onClick={() => props.onTextBackground(!props.textBackground)}>
          Label background
        </button>
      </div>
    )}
    {tool === "step" && (
      <div className="annotator-text">
        <button type="button" className="annotator-toggle" disabled={disabled || !props.canRestartSteps} onClick={props.onRestartSteps}>
          Restart numbering at 1
        </button>
      </div>
    )}
    <p className="annotator-hint">{props.hint}</p>
  </>;
}
