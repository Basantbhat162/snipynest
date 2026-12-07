import { Clipboard, Pause, Pin, ScanLine, Search, Settings2, X } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { useNativeDrag } from "../lib/useNativeDrag";
interface Props {
  search: string;
  onSearchChange: (value: string) => void;
  isPinned: boolean;
  onTogglePin: () => void;
  onOpenHousekeeping: () => void;
  onClose: () => void;
  onSnip: () => void;
  snipDisabled: boolean;
  capturePaused: boolean;
  snipShortcut: string;
  historyShortcut: string;
}
/**
 * The History title area: a draggable title bar with window actions, the title with the
 * primary Screen snip action, and the search box.
 */
export function SidebarHeader({
  search,
  onSearchChange,
  isPinned,
  onTogglePin,
  onOpenHousekeeping,
  onClose,
  onSnip,
  snipDisabled,
  capturePaused,
  snipShortcut,
  historyShortcut,
}: Props) {
  const move = useNativeDrag(() => { void invoke("move_utility_window").catch(console.error); });
  return (
    <header className="sidebar-header">
      <div className="titlebar">
        <div className="window-handle" {...move} title="Drag to move window">
          <span className="brand-tile" aria-hidden="true"><Clipboard size={14} /></span>
          <span className="brand-name">SnipyNest</span>
        </div>
        <div className="header-actions">
          <button
            className="icon-button"
            onClick={onOpenHousekeeping}
            aria-label="Settings and storage"
            title="Settings and storage"
          >
            <Settings2 size={16} />
          </button>
          <button
            className={"icon-button " + (isPinned ? "is-active" : "")}
            onClick={onTogglePin}
            aria-pressed={isPinned}
            aria-label={isPinned ? "Switch to Peek mode" : "Keep sidebar open"}
            title={isPinned ? "Pinned mode: stays open" : "Peek mode: hides on focus loss"}
          >
            <Pin size={16} />
          </button>
          <button
            className="icon-button window-close"
            onClick={onClose}
            aria-label="Hide sidebar"
            title={`Hide (Escape). ${historyShortcut} opens it again.`}
          >
            <X size={17} />
          </button>
        </div>
      </div>
      <div className="title-row">
        <h1 className="workspace-title">History</h1>
        {capturePaused && (
          <span className="status-chip warning" title="New copies are not saved. Turn this off in Settings.">
            <Pause size={12} aria-hidden="true" />
            Paused
          </span>
        )}
        <button
          className="button primary snip-button"
          disabled={snipDisabled || capturePaused}
          onClick={onSnip}
          title={capturePaused ? "Capture is paused in Settings" : `Screen snip (${snipShortcut})`}
          aria-keyshortcuts={snipShortcut.replace(/\s+/g, "").replace(/\bCtrl\b/g, "Control")}
        >
          <ScanLine size={16} aria-hidden="true" />
          Screen snip
        </button>
      </div>
      <div className="search-field">
        <Search size={16} aria-hidden="true" />
        <input
          id="clip-search"
          type="search"
          aria-label="Search clipboard history"
          placeholder="Search clips"
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        {search ? (
          <button className="icon-button compact" aria-label="Clear search" title="Clear search" onClick={() => onSearchChange("")}>
            <X size={14} />
          </button>
        ) : (
          <kbd aria-hidden="true">Ctrl K</kbd>
        )}
      </div>
    </header>
  );
}
