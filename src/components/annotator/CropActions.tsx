import { Check } from "lucide-react";
import type { Rectangle } from "../../annotation/geometry";

interface Props {
  crop: Rectangle | null;
  aspect: number;
  locked: boolean;
  ready: boolean;
  quickCrop: boolean;
  onAspect: (aspect: number) => void;
  onCancel: () => void;
  onApply: () => void;
}

export function CropActions({ crop, aspect, locked, ready, quickCrop, onAspect, onCancel, onApply }: Props) {
  return (
    <div className="annotator-crop-actions">
      <label>Ratio <select value={aspect} disabled={locked || !ready} onChange={e => onAspect(Number(e.target.value))}><option value={0}>Free</option><option value={1}>1:1</option><option value={16/9}>16:9</option><option value={4/3}>4:3</option></select></label>
      <span>
        {crop ? `${crop.width} × ${crop.height} px` : "Select an area"}
      </span>
      <button onClick={onCancel} disabled={locked || !crop}>
        Cancel crop
      </button>
      {!quickCrop && <button className="is-primary" onClick={onApply} disabled={locked || !crop || crop.width < 1 || crop.height < 1}>
        <Check size={16} />
        Apply crop
      </button>}
    </div>
  );
}
