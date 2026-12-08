import type { Rectangle } from "../../annotation/geometry";

/**
 * Dims everything outside the selection with four solid panels (or one, before a selection
 * exists). Solid-colour layers composite cheaply while the selection moves, unlike the
 * desktop-sized box-shadow or canvas filter they replace, which repainted every frame.
 */
export function SelectionDim({ crop, scale, width, height }: {
  crop: Rectangle | null; scale: number; width: number; height: number;
}) {
  if (!crop) return <div className="selection-dim" aria-hidden="true" style={{ left: 0, top: 0, width, height }} />;
  const left = crop.x * scale, top = crop.y * scale;
  const right = left + crop.width * scale, bottom = top + crop.height * scale;
  return <>
    <div className="selection-dim" aria-hidden="true" style={{ left: 0, top: 0, width, height: top }} />
    <div className="selection-dim" aria-hidden="true" style={{ left: 0, top: bottom, width, height: Math.max(0, height - bottom) }} />
    <div className="selection-dim" aria-hidden="true" style={{ left: 0, top, width: left, height: bottom - top }} />
    <div className="selection-dim" aria-hidden="true" style={{ left: right, top, width: Math.max(0, width - right), height: bottom - top }} />
  </>;
}
