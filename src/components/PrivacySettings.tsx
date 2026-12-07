import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Preferences } from "../types/clip";
import { parseList } from "../lib/privacy";

type ListKey = "ignoredApps" | "ignoredTitleWords" | "secretAllowedApps";

/** A list typed one entry per line. The text is kept as typed, so new lines survive. */
function ListField({ id, label, hint, value, placeholder, onChange }: { id: string; label: string; hint: string; value: string[]; placeholder: string; onChange: (value: string[]) => void }) {
  const [text, setText] = useState(value.join("\n"));
  useEffect(() => {
    // Follow outside changes (a reset, a reload) without rewriting what is being typed.
    setText(current => (parseList(current).join("\n") === value.join("\n") ? current : value.join("\n")));
  }, [value]);
  return (
    <label className="preference-list" htmlFor={id}>
      <span>
        {label}
        <small id={`${id}-hint`}>{hint}</small>
      </span>
      <textarea
        id={id}
        rows={3}
        spellCheck={false}
        placeholder={placeholder}
        aria-describedby={`${id}-hint`}
        value={text}
        onChange={event => {
          setText(event.target.value);
          onChange(parseList(event.target.value));
        }}
      />
    </label>
  );
}

export function PrivacySettings({ draft, onChange }: { draft: Preferences; onChange: (draft: Preferences) => void }) {
  const [ignoring, setIgnoring] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    void invoke<boolean>("ignoring_next_copy").then(setIgnoring).catch(() => {});
    // The next copy, or the tray menu, changes the state while Settings is open.
    const subscription = listen<boolean>("ignore-next-copy", event => setIgnoring(event.payload));
    return () => void subscription.then(unlisten => unlisten()).catch(() => {});
  }, []);
  const list = (key: ListKey) => draft[key] ?? [];
  const setList = (key: ListKey) => (value: string[]) => onChange({ ...draft, [key]: value });
  const toggleIgnore = () => {
    setError("");
    void invoke<boolean>("ignore_next_copy", { on: !ignoring })
      .then(setIgnoring)
      .catch(reason => setError(String(reason)));
  };
  return (
    <>
      <fieldset className="settings-section">
        <legend>What is saved</legend>
        <p className="settings-description">
          Copies that look like a password, key or token are never saved. Neither are copies from password managers
          (1Password, Bitwarden, KeePass and others) or apps that mark a copy as private.
        </p>
        <label className="preference-toggle">
          <span>
            Save window titles
            <small>Titles can name private documents or chats. The app name is always saved. Turning this off removes saved titles.</small>
          </span>
          <input type="checkbox" role="switch" checked={draft.saveWindowTitles ?? false} onChange={event => onChange({ ...draft, saveWindowTitles: event.target.checked })} />
        </label>
        <div className="preference-toggle">
          <span>
            Ignore next copy
            <small id="ignore-next-hint">{ignoring ? "On. Your next copy won’t be saved." : "Copy one private thing without saving it. Also in the tray menu."}</small>
          </span>
          <button type="button" className="button" aria-pressed={ignoring} aria-describedby="ignore-next-hint" onClick={toggleIgnore}>
            {ignoring ? "Cancel" : "Ignore next copy"}
          </button>
        </div>
        {error && <p role="alert" className="error-text">{error}</p>}
      </fieldset>
      <fieldset className="settings-section">
        <legend>Ignore rules</legend>
        <ListField id="ignored-apps" label="Ignored apps" hint="One app per line, such as Signal.exe. Copies from these apps are never saved." placeholder="Signal.exe" value={list("ignoredApps")} onChange={setList("ignoredApps")} />
        <ListField id="ignored-title-words" label="Ignored window words" hint="One word per line. Copies from a window whose title contains a word are never saved." placeholder="Bank" value={list("ignoredTitleWords")} onChange={setList("ignoredTitleWords")} />
        <ListField id="secret-allowed-apps" label="Apps allowed to save keys" hint="One app per line. In these apps, text that looks like a key or password is saved anyway." placeholder="Code.exe" value={list("secretAllowedApps")} onChange={setList("secretAllowedApps")} />
      </fieldset>
    </>
  );
}
