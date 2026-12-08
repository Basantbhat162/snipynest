import type { PasteKeys, PasteOverride, Preferences } from "../types/clip";

const keyChoices: [PasteKeys, string][] = [
  ["ctrl-v", "Ctrl+V"],
  ["ctrl-shift-v", "Ctrl+Shift+V"],
  ["shift-insert", "Shift+Insert"],
  ["alt-v", "Alt+V"],
];

function KeySelect({ label, value, onChange }: { label: string; value: PasteKeys; onChange: (value: PasteKeys) => void }) {
  return (
    <select aria-label={label} value={value} onChange={event => onChange(event.target.value as PasteKeys)}>
      {keyChoices.map(([keys, name]) => <option key={keys} value={keys}>{name}</option>)}
    </select>
  );
}

/** Settings › Shortcuts › Paste: how Quick Clipboard pastes into terminals and chosen apps. */
export function PasteSettings({ draft, onChange }: { draft: Preferences; onChange: (draft: Preferences) => void }) {
  const overrides = draft.pasteOverrides ?? [];
  const setOverrides = (next: PasteOverride[]) => onChange({ ...draft, pasteOverrides: next });
  const update = (index: number, change: Partial<PasteOverride>) => setOverrides(overrides.map((entry, i) => (i === index ? { ...entry, ...change } : entry)));
  return (
    <fieldset className="settings-section">
      <legend>Paste</legend>
      <p className="settings-description">
        Quick Clipboard picks the keys for you: Ctrl+V in apps; in terminals, Ctrl+Shift+V or Shift+Insert for text and Alt+V for images. Apps that run as administrator can’t receive keys from SnipyNest; the clip is copied for you to paste.
      </p>
      <label className="preference-toggle">
        <span>
          Images in terminals
          <small>Alt+V lets Claude Code attach the image. A file path works in any command.</small>
        </span>
        <select value={draft.terminalImages ?? "alt-v"} onChange={event => onChange({ ...draft, terminalImages: event.target.value as Preferences["terminalImages"] })}>
          <option value="alt-v">Press Alt+V</option>
          <option value="path">Type the file path</option>
        </select>
      </label>
      <div className="paste-overrides">
        <span id="paste-overrides-label">Keys for particular apps</span>
        <small>For an app that pastes with different keys. Use its program name, such as Code.exe.</small>
        {overrides.length > 0 && (
          <ul aria-labelledby="paste-overrides-label">
            {overrides.map((entry, index) => (
              <li key={index}>
                <input aria-label={`App ${index + 1}`} value={entry.app} placeholder="Code.exe" maxLength={100} required onChange={event => update(index, { app: event.target.value })} />
                <KeySelect label={`Text keys for app ${index + 1}`} value={entry.text} onChange={text => update(index, { text })} />
                <KeySelect label={`Image keys for app ${index + 1}`} value={entry.image} onChange={image => update(index, { image })} />
                <button type="button" className="text-button" aria-label={`Remove app ${index + 1}`} onClick={() => setOverrides(overrides.filter((_, i) => i !== index))}>Remove</button>
              </li>
            ))}
          </ul>
        )}
        <button type="button" className="button" disabled={overrides.length >= 50} onClick={() => setOverrides([...overrides, { app: "", text: "ctrl-v", image: "ctrl-v" }])}>Add app</button>
      </div>
    </fieldset>
  );
}
