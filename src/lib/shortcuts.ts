/**
 * Shortcut checks for Settings. They mirror `parse_shortcut` in
 * src-tauri/src/clipboard/listener.rs, so problems show while typing instead of only on Save.
 * The native side still validates and reports conflicts with other apps.
 */
export interface ParsedShortcut { ctrl: boolean; shift: boolean; alt: boolean; key: string }

export function parseShortcut(value: string): ParsedShortcut | string {
  const parsed: ParsedShortcut = { ctrl: false, shift: false, alt: false, key: "" };
  for (const raw of value.split("+")) {
    const part = raw.trim().toLowerCase();
    if (part === "ctrl") parsed.ctrl = true;
    else if (part === "shift") parsed.shift = true;
    else if (part === "alt") parsed.alt = true;
    else if (/^[a-z0-9]$/.test(part)) {
      if (parsed.key) return "Use one letter or number in a shortcut";
      parsed.key = part.toUpperCase();
    } else return "Use Ctrl, Shift or Alt plus a letter or number";
  }
  if (!parsed.ctrl && !parsed.alt) return "A shortcut must include Ctrl or Alt";
  if (!parsed.key) return "A shortcut needs a letter or number";
  return parsed;
}

/** One spelling for comparing shortcuts: "Ctrl+Shift+S". */
export function normalizeShortcut(value: string) {
  const parsed = parseShortcut(value);
  if (typeof parsed === "string") return null;
  return [parsed.ctrl && "Ctrl", parsed.alt && "Alt", parsed.shift && "Shift", parsed.key].filter(Boolean).join("+");
}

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
    return common ? { warning: `${key} is ${common} in most apps. SnipyNest would take it over everywhere.` } : {};
  });
}
