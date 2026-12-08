import { invoke } from "@tauri-apps/api/core";
import { useState, useEffect, useRef, type KeyboardEvent } from "react";
import type { StorageStats, Preferences } from "../types/clip";
import { formatBytes } from "../lib/format";
import { ThemeChoice } from "../components/ThemeChoice";
import { KeyboardSettings } from "../components/KeyboardSettings";
import { PrivacySettings } from "../components/PrivacySettings";
import { PasteSettings } from "../components/PasteSettings";
import { checkShortcuts, shortcutFromKey } from "../lib/shortcuts";
import { version } from "../../package.json";

export type Page = "general" | "clipboard" | "privacy" | "capture" | "shortcuts" | "storage" | "about";
export const PAGES: { id: Page; label: string }[] = [
  { id: "general", label: "General" },
  { id: "clipboard", label: "Clipboard" },
  { id: "privacy", label: "Privacy" },
  { id: "capture", label: "Capture" },
  { id: "shortcuts", label: "Shortcuts" },
  { id: "storage", label: "Storage" },
  { id: "about", label: "About" },
];
/** Pages without preferences to save. */
const READ_ONLY: Page[] = ["storage", "about"];

/** Settings, inside the Library window: a row of pages and one form saved with one button. */
export function Settings({
  page,
  onPageChange,
  stats,
  preferences,
  onPreferencesChange,
  onEmptyTrash,
  onEraseAll,
}: {
  page: Page;
  onPageChange: (page: Page) => void;
  stats: StorageStats | null;
  preferences: Preferences | null;
  onPreferencesChange: (value: Preferences) => Promise<void>;
  onEmptyTrash: () => Promise<void>;
  onEraseAll: () => Promise<string>;
}) {
  const [draft, updateDraft] = useState<Preferences | null>(preferences);
  const dirty = useRef(false);
  const setDraft = (value: Preferences) => { dirty.current = true; updateDraft(value); };
  useEffect(() => {
    // A pause or resume from elsewhere updates the draft without losing unsaved edits.
    if (preferences) updateDraft(current => dirty.current && current ? { ...current, capturePaused: preferences.capturePaused, singleKeyEnabled: preferences.singleKeyEnabled === false ? false : current.singleKeyEnabled } : preferences);
  }, [preferences]);
  const [saved, setSaved] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [keyboardBusy, setKeyboardBusy] = useState(false);
  const [error, setError] = useState("");
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  // Index order: Screen snip, Library, Quick monitor capture, Clipboard.
  const checks = draft ? checkShortcuts([
    ["Screen snip", draft.snipShortcut ?? "Ctrl+Shift+S"],
    ["Library", draft.historyShortcut ?? "Ctrl+Shift+V"],
    ["Quick monitor capture", draft.quickCaptureShortcut ?? "Ctrl+Alt+S"],
    ["Clipboard", draft.quickClipboardShortcut ?? "Ctrl+Alt+V"],
  ]) : [];
  const note = (index: number) => {
    const check = checks[index];
    if (check?.error) return <small className="field-error" id={`shortcut-note-${index}`}>{check.error}</small>;
    if (check?.warning) return <small className="field-warning" id={`shortcut-note-${index}`}>{check.warning}</small>;
    return null;
  };
  const noteProps = (index: number) => ({
    "aria-invalid": checks[index]?.error ? true : undefined,
    "aria-describedby": checks[index]?.error || checks[index]?.warning ? `shortcut-note-${index}` : undefined,
  });
  const edit = (value: Preferences) => { setDraft(value); setSaved(false); };
  // Shortcut fields record what you press (Ctrl+Shift+S, Home, Page Up, F8); plain typing
  // still works. Tab keeps moving focus. Chromium reports Print Screen only on key up.
  const recordKeys = (set: (value: string) => void) => ({
    placeholder: "Press the keys",
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "Tab" || event.key === "Escape") return;
      const keys = shortcutFromKey(event);
      if (keys) { event.preventDefault(); set(keys); }
    },
    onKeyUp: (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === "PrintScreen") { event.preventDefault(); set(shortcutFromKey(event) ?? "Print Screen"); }
    },
  });
  async function empty() {
    setBusy(true);
    setError("");
    try {
      await onEmptyTrash();
      setConfirm(false);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  const tabKey = (event: KeyboardEvent, index: number) => {
    const last = PAGES.length - 1;
    const next = event.key === "ArrowRight" ? (index === last ? 0 : index + 1)
      : event.key === "ArrowLeft" ? (index === 0 ? last : index - 1)
      : event.key === "Home" ? 0 : event.key === "End" ? last : -1;
    if (next < 0) return;
    event.preventDefault();
    onPageChange(PAGES[next].id);
    tabs.current[next]?.focus();
  };
  return (
    <div className="lsettings">
      <div className="pivot" role="tablist" aria-label="Settings pages">
        {PAGES.map(({ id, label }, index) => (
          <button
            key={id}
            ref={element => { tabs.current[index] = element; }}
            type="button"
            role="tab"
            id={`settings-tab-${id}`}
            aria-selected={page === id}
            aria-controls="settings-panel"
            tabIndex={page === id ? 0 : -1}
            onClick={() => onPageChange(id)}
            onKeyDown={event => tabKey(event, index)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="settings-scroll" id="settings-panel" role="tabpanel" aria-labelledby={`settings-tab-${page}`}>
        <div className="settings-column">
          <div data-page="general" hidden={page !== "general"}><ThemeChoice /></div>
          {draft && (
            <form
              onChange={() => setSaved(false)}
              onInvalidCapture={(event) => {
                // A field on a hidden page failed validation: show its page, then explain.
                const owner = (event.target as HTMLElement).closest<HTMLElement>("[data-page]")?.dataset.page as Page | undefined;
                if (owner && owner !== page) {
                  onPageChange(owner);
                  const form = event.currentTarget;
                  requestAnimationFrame(() => form.reportValidity());
                }
              }}
              className="preferences"
              onSubmit={(event) => {
                event.preventDefault();
                if (checks.some(check => check.error)) {
                  onPageChange(checks.findIndex(check => check.error) === 3 ? "clipboard" : "shortcuts");
                  setError("Fix the highlighted shortcut before saving.");
                  return;
                }
                setBusy(true);
                setError("");
                setSaved(false);
                void onPreferencesChange(draft)
                  .then(() => { dirty.current = false; setSaved(true); })
                  .catch((e) => setError(String(e)))
                  .finally(() => setBusy(false));
              }}
            >
              <div data-page="general" hidden={page !== "general"}>
                <fieldset className="settings-section" disabled={busy}>
                  <legend>Saving and startup</legend>
                  <label className="preference-toggle">
                    <span>Pause saving copies<small>New copies are not saved until you resume.</small></span>
                    <input type="checkbox" role="switch" checked={draft.capturePaused} onChange={(e) => edit({ ...draft, capturePaused: e.target.checked })} />
                  </label>
                  <label className="preference-toggle">
                    <span>Start with Windows<small>Opens quietly in the system tray, so copies are saved from sign-in.</small></span>
                    <input type="checkbox" role="switch" checked={draft.startAtLogin} onChange={(e) => edit({ ...draft, startAtLogin: e.target.checked })} />
                  </label>
                  <label className="preference-toggle">
                    <span>Keep deleted clips<small>Days in Trash before they are deleted for good, at the next start.</small></span>
                    <input aria-label="Trash retention days" type="number" min="1" max="365" required value={draft.trashRetentionDays} onChange={(e) => edit({ ...draft, trashRetentionDays: Number(e.target.value) })} />
                  </label>
                </fieldset>
                <fieldset className="settings-section" disabled={busy}>
                  <legend>The Library</legend>
                  <label className="preference-toggle">
                    <span>Open the Library as<small>A side panel sits along the edge of the screen while you work. A window can be moved and resized.</small></span>
                    <select aria-label="Open the Library as" value={draft.libraryLayout ?? "panel"} onChange={(e) => edit({ ...draft, libraryLayout: e.target.value as "panel" | "window" })}>
                      <option value="panel">Side panel</option>
                      <option value="window">Window</option>
                    </select>
                  </label>
                  {(draft.libraryLayout ?? "panel") === "panel" && <>
                    <label className="preference-toggle">
                      <span>Panel side</span>
                      <select aria-label="Panel side" value={draft.panelSide ?? "right"} onChange={(e) => edit({ ...draft, panelSide: e.target.value as "right" | "left" })}>
                        <option value="right">Right</option>
                        <option value="left">Left</option>
                      </select>
                    </label>
                    <label className="preference-toggle">
                      <span>Keep the panel open while I work<small>Off: it hides when you click into another app.</small></span>
                      <input type="checkbox" role="switch" checked={draft.panelKeepOpen ?? false} onChange={(e) => edit({ ...draft, panelKeepOpen: e.target.checked, panelPushAside: e.target.checked ? draft.panelPushAside : false })} />
                    </label>
                    <label className="preference-toggle">
                      <span>Push other windows aside<small>Maximized windows end where the panel begins, like they do at the taskbar.</small></span>
                      <input type="checkbox" role="switch" checked={draft.panelPushAside ?? false} onChange={(e) => edit({ ...draft, panelPushAside: e.target.checked, panelKeepOpen: e.target.checked ? true : draft.panelKeepOpen })} />
                    </label>
                  </>}
                </fieldset>
              </div>
              <div data-page="clipboard" hidden={page !== "clipboard"}>
                <fieldset className="settings-section" disabled={busy}>
                  <legend>Opening the clipboard</legend>
                  <label className="preference-toggle"><span>Clipboard shortcut<small>Opens the clipboard at the text cursor, ready to paste.</small>{note(3)}</span><input aria-label="Clipboard shortcut" {...noteProps(3)} value={draft.quickClipboardShortcut ?? "Ctrl+Alt+V"} onChange={e => edit({ ...draft, quickClipboardShortcut: e.target.value })} {...recordKeys(value => edit({ ...draft, quickClipboardShortcut: value }))} /></label>
                  <label className="preference-toggle"><span>Use SnipyNest for Win+V<small>While SnipyNest runs. Turn it off to get the Windows clipboard back.</small></span><input type="checkbox" role="switch" checked={draft.replaceWinV ?? false} onChange={e => edit({ ...draft, replaceWinV: e.target.checked })} /></label>
                </fieldset>
                <PasteSettings draft={draft} onChange={edit} />
              </div>
              <div data-page="privacy" hidden={page !== "privacy"}>
                <PrivacySettings draft={draft} onChange={edit} onEraseAll={onEraseAll} />
              </div>
              <div data-page="capture" hidden={page !== "capture"}>
                <fieldset className="settings-section" disabled={busy}>
                  <legend>Screen snip</legend>
                  <label className="preference-toggle"><span>Screen snip shortcut{note(0)}</span><input aria-label="Screen snip shortcut" {...noteProps(0)} value={draft.snipShortcut ?? "Ctrl+Shift+S"} onChange={e => edit({ ...draft, snipShortcut: e.target.value })} {...recordKeys(value => edit({ ...draft, snipShortcut: value }))} /></label>
                  <label className="preference-toggle"><span>Quick monitor capture<small>Copies the monitor under your pointer.</small>{note(2)}</span><input aria-label="Quick monitor capture shortcut" {...noteProps(2)} value={draft.quickCaptureShortcut ?? "Ctrl+Alt+S"} onChange={e => edit({ ...draft, quickCaptureShortcut: e.target.value })} {...recordKeys(value => edit({ ...draft, quickCaptureShortcut: value }))} /></label>
                  <label className="preference-toggle"><span>Exclude taskbar<small>Quick monitor captures use the monitor’s usable work area.</small></span><input type="checkbox" role="switch" checked={draft.excludeTaskbar ?? true} onChange={e => edit({ ...draft, excludeTaskbar: e.target.checked })} /></label>
                </fieldset>
                <fieldset className="settings-section" disabled={busy}>
                  <legend>Capture toast</legend>
                  <p className="settings-description">A card in the corner after each capture, to edit it, save it as a file or drag it into an app.</p>
                  <label className="preference-toggle"><span>Capture toast<small>Shows the latest capture with Edit and Save as.</small></span><select value={draft.padMode ?? "arrival"} onChange={e => edit({ ...draft, padMode: e.target.value as Preferences["padMode"] })}><option value="arrival">After each capture</option><option value="always">Always visible</option><option value="off">Off</option></select></label>
                  <label className="preference-toggle"><span>Hide toast after<small>The timer pauses while the pointer or keyboard is on it.</small></span><select value={draft.padHideSeconds ?? 8} onChange={e => edit({ ...draft, padHideSeconds: Number(e.target.value) })}>{[3, 5, 8, 15, 30, 0].map(seconds => <option key={seconds} value={seconds}>{seconds ? seconds + " seconds" : "Never"}</option>)}</select></label>
                  <label className="preference-toggle"><span>Show toast when closing the Library</span><input type="checkbox" role="switch" checked={draft.padOnHistoryClose ?? true} onChange={e => edit({ ...draft, padOnHistoryClose: e.target.checked })} /></label>
                  <label className="preference-toggle"><span>Hide thumbnail previews</span><input type="checkbox" role="switch" checked={draft.padPrivacy ?? false} onChange={e => edit({ ...draft, padPrivacy: e.target.checked })} /></label>
                  <button type="button" className="button" onClick={() => void invoke("reset_capture_pad").catch(e => setError(String(e)))}>Show / reset toast</button>
                </fieldset>
                <fieldset className="settings-section" disabled={busy}>
                  <legend>Sound and dragging</legend>
                  <label className="preference-toggle"><span>Capture sound<small>Play the SnipyNest sound when a new image is saved.</small></span><input type="checkbox" role="switch" checked={draft.captureSound ?? true} onChange={e => edit({ ...draft, captureSound: e.target.checked })} /></label>
                  <label className="preference-toggle"><span>Sound volume: {draft.soundVolume ?? 70}%</span><input aria-label="Capture sound volume" type="range" min="0" max="100" step="5" value={draft.soundVolume ?? 70} onChange={e => edit({ ...draft, soundVolume: Number(e.target.value) })} /></label>
                  <button type="button" className="button" onClick={() => void invoke("preview_capture_sound", { volume: draft.soundVolume ?? 70 }).catch(e => setError(String(e)))}>Play sound sample</button>
                  <label className="preference-toggle"><span>Hide during drag<small>Otherwise the Library turns see-through while you drag a clip out.</small></span><input type="checkbox" role="switch" checked={draft.hideDuringDrag ?? false} onChange={e => edit({ ...draft, hideDuringDrag: e.target.checked })} /></label>
                </fieldset>
              </div>
              <div data-page="shortcuts" hidden={page !== "shortcuts"}>
                <fieldset className="settings-section" disabled={busy}>
                  <legend>Global shortcuts</legend>
                  <p className="settings-description">These shortcuts work in any app while SnipyNest runs in the tray. The snip and clipboard shortcuts are on the Capture and Clipboard pages.</p>
                  <label className="preference-toggle"><span>Library shortcut<small>Opens the Library, or hides it when it is in front.</small>{note(1)}</span><input aria-label="Library shortcut" {...noteProps(1)} value={draft.historyShortcut ?? "Ctrl+Shift+V"} onChange={e => edit({ ...draft, historyShortcut: e.target.value })} {...recordKeys(value => edit({ ...draft, historyShortcut: value }))} /></label>
                  <button type="button" className="text-button" onClick={() => edit({ ...draft, snipShortcut: "Ctrl+Shift+S", historyShortcut: "Ctrl+Shift+V", quickCaptureShortcut: "Ctrl+Alt+S", quickClipboardShortcut: "Ctrl+Alt+V", replaceWinV: false })}>Reset shortcuts</button>
                </fieldset>
                <KeyboardSettings draft={draft} onChange={edit} busy={busy} onBusyChange={setKeyboardBusy} />
                <section className="settings-section" aria-label="Library keys">
                  <h3>In the Library</h3>
                  <dl className="shortcut-list">
                    <div><dt>Search</dt><dd><kbd>Ctrl F</kbd></dd></div>
                    <div><dt>Move between clips</dt><dd><kbd>↑ ↓</kbd></dd></div>
                    <div><dt>Copy the current clip</dt><dd><kbd>Enter</kbd></dd></div>
                    <div><dt>Copy one of the first nine</dt><dd><kbd>Alt 1–9</kbd></dd></div>
                    <div><dt>Select, or a range</dt><dd><kbd>Space</kbd> <kbd>Shift Space</kbd></dd></div>
                    <div><dt>Select all shown</dt><dd><kbd>Ctrl A</kbd></dd></div>
                    <div><dt>Pin</dt><dd><kbd>Ctrl P</kbd></dd></div>
                    <div><dt>Edit an image</dt><dd><kbd>Ctrl E</kbd></dd></div>
                    <div><dt>Move to Trash, then undo</dt><dd><kbd>Delete</kbd> <kbd>Ctrl Z</kbd></dd></div>
                    <div><dt>Clear, then hide the Library</dt><dd><kbd>Esc</kbd></dd></div>
                  </dl>
                </section>
              </div>
              <div className="preferences-save" hidden={READ_ONLY.includes(page)}>
                <span role="status">{saved ? "Settings saved" : ""}</span>
                <button className="button primary" type="submit" disabled={busy || keyboardBusy}>
                  {busy ? "Saving…" : "Save settings"}
                </button>
              </div>
            </form>
          )}
          <div data-page="storage" hidden={page !== "storage"}>
            <section className="settings-section" aria-label="Your clipboard">
              <h3>Your clipboard</h3>
              {stats ? (
                <dl className="storage-list">
                  <div><dt>Saved clips</dt><dd>{stats.total_clips.toLocaleString()}</dd></div>
                  <div><dt>Images</dt><dd>{stats.image_clips.toLocaleString()}</dd></div>
                  {stats.file_clips > 0 && <div><dt>PDFs</dt><dd>{stats.file_clips.toLocaleString()}</dd></div>}
                  <div><dt>Pinned clips</dt><dd>{stats.pinned_clips.toLocaleString()}</dd></div>
                  <div><dt>Content size</dt><dd>{formatBytes(stats.total_bytes)}</dd></div>
                  <div><dt>Trash</dt><dd>{stats.trash_clips.toLocaleString()}</dd></div>
                </dl>
              ) : (
                <p role="status">Loading storage information…</p>
              )}
              <p className="muted">
                Clips are stored on this computer only. Deleted clips stay in Trash for{" "}
                {preferences?.trashRetentionDays ?? 30} days before they are deleted for good.
              </p>
            </section>
            {!!stats?.trash_clips && (
              <div className="trash-action">
                {confirm ? (
                  <>
                    <p>Delete all {stats.trash_clips} clips in Trash for good? This can’t be undone.</p>
                    <div className="dialog-actions">
                      <button className="button" onClick={() => setConfirm(false)} disabled={busy}>Keep clips</button>
                      <button className="button destructive" onClick={() => void empty()} disabled={busy}>{busy ? "Deleting…" : "Delete for good"}</button>
                    </div>
                  </>
                ) : (
                  <button className="button" onClick={() => setConfirm(true)}>Empty Trash</button>
                )}
              </div>
            )}
          </div>
          <div data-page="about" hidden={page !== "about"}>
            <section className="settings-section" aria-label="About SnipyNest">
              <h3>SnipyNest {version}</h3>
              <p className="muted">Clipboard, screen snip and browser capture for Windows. Everything stays on this computer.</p>
            </section>
            <section className="settings-section" aria-label="Browser companion">
              <h3>Browser companion</h3>
              <p className="muted">
                Use the SnipyNest Companion in Brave, Chrome or Edge to capture a page.
                Keep SnipyNest running; the captured image arrives through your clipboard.
              </p>
            </section>
          </div>
          {error && <p role="alert" className="error-text">{error}</p>}
        </div>
      </div>
    </div>
  );
}
