import type { PointerEvent as ReactPointerEvent, Ref } from "react";
import { cropEdges } from "../../annotation/crop";
import type { Rectangle } from "../../annotation/geometry";
import { edgeLabels } from "./model";

type CropPointer = (event: ReactPointerEvent<HTMLDivElement>) => void;

interface Props {
  crop: Rectangle;
  scale: number;
  /** False while another tool is active: the selection stays visible but inert. */
  active: boolean;
  busy: boolean;
  overlayRef: Ref<HTMLDivElement>;
  onPointerDown: CropPointer;
  onPointerMove: CropPointer;
  onPointerUp: CropPointer;
  onPointerCancel: CropPointer;
}

export function CropOverlay({ crop, scale, active, busy, overlayRef, ...pointer }: Props) {
  return (
    <div
      className={`annotator-crop${!active ? " is-inactive" : ""}`}
      ref={overlayRef}
      tabIndex={active ? 0 : -1}
      role="group"
      aria-label="Crop selection. Arrow keys move the selection; focus an edge to resize."
      style={{ left: crop.x * scale, top: crop.y * scale, width: crop.width * scale, height: crop.height * scale }}
      onPointerDown={pointer.onPointerDown}
      onPointerMove={pointer.onPointerMove}
      onPointerUp={pointer.onPointerUp}
      onPointerCancel={pointer.onPointerCancel}
      onLostPointerCapture={pointer.onPointerCancel}
    >
      {cropEdges.map(edge => <button
        type="button"
        key={edge}
        data-edge={edge}
        aria-label={`Resize crop ${edgeLabels[edge]}`}
        title={`Resize ${edgeLabels[edge]} · arrow keys, Shift for 10 pixels`}
        disabled={busy || !active}
        tabIndex={active ? 0 : -1}
        className={"crop-handle " + edge}
      />)}
      <span>
        {crop.width} × {crop.height}
      </span>
    </div>
  );
}
