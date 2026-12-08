import { useState, useSyncExternalStore } from "react";
import { getThemeChoice, setTheme, subscribeTheme, type ThemeChoice as Choice } from "../../extension/theme.js";
import { getAccentChoice, setAccentChoice, subscribeAccent, type AccentChoice } from "../lib/appearance";

export function ThemeChoice() {
  const theme = useSyncExternalStore(subscribeTheme, getThemeChoice);
  const accent = useSyncExternalStore(subscribeAccent, getAccentChoice);
  const [error, setError] = useState("");
  return <section className="settings-section" aria-label="Appearance">
    <h3>Appearance</h3>
    <label className="preference-toggle">
      <span>Theme<small>System follows Windows light or dark mode. Applies immediately to every SnipyNest window.</small></span>
      <select aria-label="Theme" value={theme} onChange={event => {
        try { setTheme(event.target.value as Choice); setError(""); }
        catch { setError("Could not save theme. Please try again."); }
      }}>
        <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
      </select>
    </label>
    <label className="preference-toggle">
      <span>Accent colour<small>Windows uses your accent from Personalization. Colours are adjusted to stay readable, and grey accents use the SnipyNest teal.</small></span>
      <select aria-label="Accent colour" value={accent} onChange={event => {
        try { setAccentChoice(event.target.value as AccentChoice); setError(""); }
        catch { setError("Could not save the accent colour. Please try again."); }
      }}>
        <option value="system">Windows accent</option><option value="brand">SnipyNest teal</option>
      </select>
    </label>
    {error && <p role="alert" className="error-text">{error}</p>}
  </section>;
}
