import { invoke, isTauri } from "@tauri-apps/api/core";
import { getTheme, subscribeTheme, type Theme } from "../../extension/theme.js";

/** The brand teal, used when Windows reports no accent or the person prefers it. */
export const BRAND_ACCENT = "#116b66";
const PANEL: Record<Theme, string> = { light: "#ffffff", dark: "#2b2b2b" };
const ACCENT_KEY = "snipynest.accent";
export type AccentChoice = "system" | "brand";

type Rgb = [number, number, number];
const parse = (hex: string): Rgb | null => {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const value = Number.parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
};
const format = ([r, g, b]: Rgb) => `#${[r, g, b].map(c => Math.round(c).toString(16).padStart(2, "0")).join("")}`;
const mix = (a: Rgb, b: Rgb, amount: number): Rgb => [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * amount) as Rgb;
const luminance = (rgb: Rgb) => {
  const [r, g, b] = rgb.map(c => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG contrast ratio between two colours. */
export const contrast = (a: string, b: string) => {
  const [x, y] = [parse(a), parse(b)];
  if (!x || !y) return 1;
  const [hi, lo] = [luminance(x), luminance(y)].sort((m, n) => n - m);
  return (hi + 0.05) / (lo + 0.05);
};

export interface AccentTokens {
  accent: string;
  accentHover: string;
  onAccent: string;
  accentSurface: string;
  focus: string;
}

/**
 * Accent roles for one theme. The colour is darkened (light theme) or lightened (dark
 * theme) until text in it reaches 4.5:1 on a panel, so any Windows accent stays readable.
 */
export function accentTokens(hex: string, theme: Theme): AccentTokens {
  const base = parse(hex) ?? parse(BRAND_ACCENT)!;
  const panel = PANEL[theme];
  const toward: Rgb = theme === "light" ? [0, 0, 0] : [255, 255, 255];
  let accent = base;
  for (let step = 1; step <= 20 && contrast(format(accent), panel) < 4.5; step++) accent = mix(base, toward, step * 0.05);
  const value = format(accent);
  const onAccent = contrast(value, "#ffffff") >= contrast(value, "#111111") ? "#ffffff" : "#111111";
  return {
    accent: value,
    accentHover: format(mix(accent, toward, 0.14)),
    onAccent,
    accentSurface: format(mix(parse(panel)!, accent, theme === "light" ? 0.1 : 0.2)),
    focus: value,
  };
}

/** The accent SnipyNest paints with: the Windows accent, unless it is missing or so grey that
 *  buttons, ticks and the current tab would look disabled; then the brand teal. */
export function usableAccent(system: string | null): string {
  const rgb = system ? parse(system) : null;
  if (!rgb) return BRAND_ACCENT;
  return Math.max(...rgb) - Math.min(...rgb) < 40 ? BRAND_ACCENT : format(rgb);
}

export function getAccentChoice(): AccentChoice {
  try { return localStorage.getItem(ACCENT_KEY) === "brand" ? "brand" : "system"; } catch { return "system"; }
}

let systemAccent: string | null = null;
const listeners = new Set<() => void>();

function paint() {
  const theme = getTheme();
  const hex = getAccentChoice() === "system" ? usableAccent(systemAccent) : BRAND_ACCENT;
  const tokens = accentTokens(hex, theme);
  const style = document.documentElement.style;
  style.setProperty("--accent", tokens.accent);
  style.setProperty("--accent-hover", tokens.accentHover);
  style.setProperty("--on-accent", tokens.onAccent);
  style.setProperty("--accent-surface", tokens.accentSurface);
  style.setProperty("--focus", tokens.focus);
  listeners.forEach(listener => listener());
}

export function setAccentChoice(choice: AccentChoice) {
  localStorage.setItem(ACCENT_KEY, choice);
  paint();
}
export function subscribeAccent(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

async function matchWindow() {
  if (!isTauri()) return;
  try {
    const material = await invoke<string>("set_window_appearance", { dark: getTheme() === "dark" });
    document.documentElement.dataset.material = material;
  } catch {
    document.documentElement.dataset.material = "solid";
  }
}

/** Applies the accent and window material now and whenever the theme changes. */
export function startAppearance() {
  paint();
  void matchWindow();
  subscribeTheme(() => { paint(); void matchWindow(); });
  window.addEventListener("storage", event => { if (event.key === ACCENT_KEY) paint(); });
  if (isTauri()) {
    void invoke<string | null>("system_accent_color").then(hex => { systemAccent = hex; paint(); }).catch(() => {});
  }
}
