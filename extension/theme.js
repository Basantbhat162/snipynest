// Shared by desktop windows and extension pages; never touches clipboard data.
// The saved choice is "system", "light" or "dark". "system" follows Windows (and the
// browser) through prefers-color-scheme. getTheme() always returns the resolved theme.
const key = "snipynest.theme";
const listeners = new Set();
const choices = ["system", "light", "dark"];
let choice = "system";
let theme = "light";
const media = (() => { try { return window.matchMedia?.("(prefers-color-scheme: dark)") ?? null; } catch { return null; } })();
try { const saved = localStorage.getItem(key); choice = choices.includes(saved) ? saved : "system"; } catch {}
export function getTheme() { return theme; }
export function getThemeChoice() { return choice; }
function apply(value) {
  choice = choices.includes(value) ? value : "system";
  theme = choice === "system" ? (media?.matches ? "dark" : "light") : choice;
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.themeChoice = choice;
  document.querySelectorAll("[data-theme-choice]").forEach(control => { control.value = choice; });
  listeners.forEach(listener => listener());
}
export function setTheme(value) {
  if (!choices.includes(value)) return;
  // Apply only after persistence succeeds so the control never claims a saved choice.
  localStorage.setItem(key, value);
  apply(value);
}
export function subscribeTheme(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
apply(choice);
media?.addEventListener?.("change", () => { if (choice === "system") apply(choice); });
window.addEventListener("storage", event => {
  if (event.key === key || event.key === null) {
    try { if (event.storageArea && event.storageArea !== localStorage) return; } catch {}
    apply(event.newValue);
  }
});
function bindControls() {
  document.querySelectorAll("[data-theme-choice]").forEach(control => {
    control.value = choice;
    control.addEventListener("change", () => {
      const status = document.getElementById("theme-status");
      try { setTheme(control.value); if (status) status.textContent = ""; }
      catch { control.value = choice; if (status) status.textContent = "Could not save theme. Please try again."; }
    });
  });
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bindControls, { once: true });
else bindControls();
