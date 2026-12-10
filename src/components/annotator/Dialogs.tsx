import type { KeyboardEvent, Ref } from "react";
import type { LucideIcon } from "lucide-react";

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

/** One row of the snip screen's right-click menu. */
export interface RegionMenuItem { id: string; label: string; icon: LucideIcon; shortcut?: string; disabled?: boolean; onSelect: () => void; separatorBefore?: boolean }

/**
 * The snip screen's right-click menu, laid out like a Windows 11 context menu: an icon column,
 * the label, and the shortcut on the right. Arrows, Home and End move; Escape and Tab close it.
 */
export function RegionContextMenu({ position, items, onDismiss }: {
  position: { x: number; y: number }; items: readonly RegionMenuItem[]; onDismiss: () => void;
}) {
  const keydown = (event: KeyboardEvent<HTMLDivElement>) => {
    const rows = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)"));
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    const move = (to: number) => { event.preventDefault(); rows[(to + rows.length) % rows.length]?.focus({ preventScroll: true }); };
    if (event.key === "ArrowDown") move(at + 1);
    else if (event.key === "ArrowUp") move(at - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(rows.length - 1);
    else if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); event.stopPropagation(); onDismiss(); }
    // Enter presses the focused row; the snip screen must not also act on it.
    else if (event.key === "Enter") event.stopPropagation();
  };
  const first = items.findIndex(item => !item.disabled);
  return (
    <div className="region-context-menu" role="menu" aria-label="Area capture" data-region-context style={{ left: position.x, top: position.y }} onKeyDown={keydown}>
      {items.flatMap(({ id, label, icon: Icon, shortcut, disabled, onSelect, separatorBefore }, index) => [
        separatorBefore && <span key={`${id}-sep`} className="region-context-sep" role="separator"/>,
        <button key={id} role="menuitem" autoFocus={index === first} disabled={disabled} aria-keyshortcuts={shortcut === "Esc" ? "Escape" : shortcut} onClick={onSelect}>
          <Icon size={16} aria-hidden/><span>{label}</span><span className="region-context-shortcut" aria-hidden>{shortcut ?? ""}</span>
        </button>,
      ])}
    </div>
  );
}
