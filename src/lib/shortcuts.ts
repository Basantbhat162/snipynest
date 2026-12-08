/**
 * Shortcut checks for Settings. They mirror `parse_shortcut` in
 * src-tauri/src/clipboard/listener.rs, so problems show while typing instead of only on Save.
 * The native side still validates and reports conflicts with other apps.
 */
export interface ParsedShortcut { ctrl: boolean; shift: boolean; alt: boolean; key: string }

/** Keys that may stand alone because they don't type a character, by their written name. */
const NAMED: Record<string, string> = {
  home: "Home", end: "End", pageup: "Page Up", pgup: "Page Up", pagedown: "Page Down", pgdn: "Page Down",
  insert: "Insert", ins: "Insert", printscreen: "Print Screen", prtsc: "Print Screen", prtscn: "Print Screen",
  pause: "Pause", scrolllock: "Scroll Lock",
};
function namedKey(part: string): string | null {
  const name = part.replace(/\s+/g, "").toLowerCase();
  if (NAMED[name]) return NAMED[name];
  const f = /^f(\d{1,2})$/.exec(name);
  return f && Number(f[1]) >= 1 && Number(f[1]) <= 24 ? `F${Number(f[1])}` : null;
}

export function parseShortcut(value: string): ParsedShortcut | string {
  const parsed: ParsedShortcut = { ctrl: false, shift: false, alt: false, key: "" };
  let named = false;
  for (const raw of value.split("+")) {
    const part = raw.trim().toLowerCase();
    if (part === "ctrl") { parsed.ctrl = true; continue; }
    if (part === "shift") { parsed.shift = true; continue; }
    if (part === "alt") { parsed.alt = true; continue; }
    const letter = /^[a-z0-9]$/.test(part) ? part.toUpperCase() : null;
    const name = letter ? null : namedKey(part);
    if (!letter && !name) return "Use a letter or number with Ctrl or Alt, or a key such as Home, Page Up, F8 or Print Screen";
    if (parsed.key) return "Use one key in a shortcut, plus Ctrl, Shift or Alt";
    parsed.key = (letter ?? name)!;
    named = !letter;
  }
  if (!parsed.key) return "A shortcut needs a key, not only Ctrl, Shift or Alt";
  if (!named && !parsed.ctrl && !parsed.alt) return "A letter or number needs Ctrl or Alt";
  return parsed;
}

/**
 * The shortcut for a key press in a shortcut field ("Ctrl+Shift+S", "Page Up"), or null when
 * the press is only a modifier or a key that can't be a shortcut. Mirrors `parseShortcut`.
 */
export function shortcutFromKey(event: { key: string; code?: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): string | null {
  const key = event.key;
  if (["Control", "Shift", "Alt", "Meta", "OS", "AltGraph"].includes(key)) return null;
  const fromCode = event.code && /^(Key[A-Z]|Digit[0-9])$/.test(event.code) ? event.code.slice(-1) : null;
  const name = fromCode ?? (/^[a-z0-9]$/i.test(key) ? key.toUpperCase() : namedKey(key));
  if (!name) return null;
  const value = [event.ctrlKey && "Ctrl", event.altKey && "Alt", event.shiftKey && "Shift", name].filter(Boolean).join("+");
  return typeof parseShortcut(value) === "string" ? null : value;
}

/** One spelling for comparing shortcuts: "Ctrl+Shift+S". */
export function normalizeShortcut(value: string) {
  const parsed = parseShortcut(value);
  if (typeof parsed === "string") return null;
  return [parsed.ctrl && "Ctrl", parsed.alt && "Alt", parsed.shift && "Shift", parsed.key].filter(Boolean).join("+");
}

/** What a key does in most apps when it is pressed alone. */
const ALONE: Record<string, string> = {
  Home: "moves to the start of a line or page", End: "moves to the end of a line or page",
  "Page Up": "scrolls up a page", "Page Down": "scrolls down a page", Insert: "switches overtype",
  F1: "opens Help", F2: "renames", F5: "reloads", F11: "goes full screen", F12: "opens developer tools",
};

// Ctrl+letter combinations most Windows apps use for editing and files.
const COMMON: Record<string, string> = {
  "Ctrl+A": "Select all", "Ctrl+C": "Copy", "Ctrl+V": "Paste", "Ctrl+X": "Cut", "Ctrl+Z": "Undo",
  "Ctrl+Y": "Redo", "Ctrl+S": "Save", "Ctrl+P": "Print", "Ctrl+F": "Find", "Ctrl+N": "New",
  "Ctrl+O": "Open", "Ctrl+W": "Close", "Ctrl+T": "New tab", "Ctrl+R": "Reload", "Ctrl+B": "Bold",
  "Ctrl+I": "Italic", "Ctrl+U": "Underline", "Ctrl+K": "Insert link", "Ctrl+H": "Replace",
  "Ctrl+L": "Address bar",
};

export interface ShortcutCheck { error?: string; warning?: string }

/**
 * Checks each named shortcut: format errors, duplicates within SnipyNest, and a warning when
 * a global shortcut would take over a combination most apps rely on.
 */
export function checkShortcuts(entries: readonly (readonly [label: string, value: string])[]): ShortcutCheck[] {
  const seen = new Map<string, string>();
  return entries.map(([label, value]) => {
    const parsed = parseShortcut(value);
    if (typeof parsed === "string") return { error: parsed };
    const key = normalizeShortcut(value)!;
    const other = seen.get(key);
    if (other) return { error: `${other} already uses ${key}.` };
    seen.set(key, label);
    const common = COMMON[key];
    if (common) return { warning: `${key} is ${common} in most apps. SnipyNest would take it over everywhere.` };
    const alone = ALONE[key];
    if (alone) return { warning: `${key} ${alone} in most apps. While SnipyNest runs, it will open SnipyNest instead.` };
    if (key === "Print Screen") return { warning: "If Print Screen opens the Snipping Tool, turn that off in Windows Settings › Accessibility › Keyboard so SnipyNest can use it." };
    return {};
  });
}
