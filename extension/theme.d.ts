/** The resolved theme that styles every surface. */
export type Theme = "light" | "dark";
/** The saved choice; "system" follows Windows (and the browser) light or dark mode. */
export type ThemeChoice = "system" | Theme;
export function getTheme(): Theme;
export function getThemeChoice(): ThemeChoice;
export function setTheme(value: ThemeChoice): void;
export function subscribeTheme(listener: () => void): () => void;
