import type { KeyboardEvent, Ref } from "react";
import { X } from "lucide-react";

export function ClosePrompt({ promptRef, onContinue, onKeep, onDiscard }: {
  promptRef: Ref<HTMLDivElement>; onContinue: () => void; onKeep: () => void; onDiscard: () => void;
}) {
  return (
    <div ref={promptRef} className="annotator-close-prompt" role="alertdialog" aria-modal="true" aria-label="Keep unfinished edit?">
      <p>Keep this unfinished edit for later?</p>
      <button onClick={onContinue}>Continue editing</button>
      <button onClick={onKeep}>Keep draft & close</button>
      <button onClick={onDiscard}>Discard & close</button>
    </div>
  );
}

export function RegionContextMenu({ position, disabled, onCancelCapture, onDismiss }: {
  position: { x: number; y: number }; disabled: boolean; onCancelCapture: () => void; onDismiss: () => void;
}) {
  const keydown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onDismiss();
  };
  return (
    <div className="region-context-menu" role="menu" aria-label="Area capture" data-region-context style={{ left: position.x, top: position.y }} onKeyDown={keydown}>
      <button role="menuitem" autoFocus disabled={disabled} onClick={onCancelCapture}><X size={16}/> Cancel capture <kbd>Esc</kbd></button>
    </div>
  );
}
