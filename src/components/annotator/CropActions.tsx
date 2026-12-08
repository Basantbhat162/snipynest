import { Check } from "lucide-react";
import type { Rectangle } from "../../annotation/geometry";
import { ratios, type CropMode } from "./model";

interface Props {
  crop: Rectangle | null;
  aspect: number;
  locked: boolean;
  ready: boolean;
  quickCrop: boolean;
  /** The area differs from the whole image, so Apply would change something. */
  changed: boolean;
  mode: CropMode;
  onMode: (mode: CropMode) => void;
  onAspect: (aspect: number) => void;
  onCancel: () => void;
  onApply: () => void;
}

/** The crop bar under the image: method, ratio, size, Cancel and Apply. */
export function CropActions({ crop, aspect, locked, ready, quickCrop, changed, mode, onMode, onAspect, onCancel, onApply }: Props) {
  return (
    <div className="annotator-crop-actions" role="toolbar" aria-label="Crop">
      <span className="annotator-seg" role="group" aria-label="Crop method">
        <button aria-pressed={mode === "adjust"} disabled={locked || !ready} title="Start from the whole image and drag its edges" onClick={() => onMode("adjust")}>Adjust edges</button>
        <button aria-pressed={mode === "draw"} disabled={locked || !ready} title="Draw a new area on the image" onClick={() => onMode("draw")}>Draw area</button>
      </span>
      <span className="annotator-seg" role="group" aria-label="Crop ratio">
        {ratios.map(ratio => (
          <button key={ratio.label} aria-pressed={Math.abs(aspect - ratio.value) < 0.001} disabled={locked || !ready} onClick={() => onAspect(ratio.value)}>{ratio.label}</button>
        ))}
      </span>
      <span className="annotator-crop-size">{crop ? `${crop.width.toLocaleString("en-US")} × ${crop.height.toLocaleString("en-US")}` : "Draw an area"}</span>
      <button onClick={onCancel} disabled={locked || !crop}>
        {quickCrop ? "Whole image" : "Cancel"}
      </button>
      {!quickCrop && <button className="is-primary" onClick={onApply} disabled={locked || !changed || !crop || crop.width < 1 || crop.height < 1}
        title={changed ? "Apply crop (Enter)" : "Drag an edge or draw an area first"}>
        <Check size={15} />
        Apply crop
      </button>}
    </div>
  );
}
