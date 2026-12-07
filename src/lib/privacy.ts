/** Reasons the app gives when it does not store a copy (privacy::Skip::reason in Rust). */
export type SkipReason = "secret" | "ignored" | "once";

/** One entry per line; blank lines and surrounding spaces are dropped, repeats kept once. */
export function parseList(text: string): string[] {
  const seen = new Set<string>();
  const entries: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const entry = line.trim();
    const key = entry.toLowerCase();
    if (entry && !seen.has(key)) {
      seen.add(key);
      entries.push(entry);
    }
  }
  return entries;
}

/** The result line after "Erase all data". */
export function eraseMessage(clips: number, browserDataCleared: boolean): string {
  const erased = clips === 1 ? "Erased 1 clip and its files." : `Erased ${clips.toLocaleString("en-US")} clips and their files.`;
  return browserDataCleared ? erased : `${erased} The web cache could not be cleared; restart SnipyNest and try again.`;
}

/** What to tell the user about a copy that was not stored. Never includes the content. */
export function skipMessage(reason: SkipReason): string | null {
  if (reason === "secret") return "That copy looked like a password or key, so it wasn’t saved.";
  if (reason === "once") return "That copy wasn’t saved, as you asked.";
  // Copies from ignored apps (password managers, your list) are skipped quietly.
  return null;
}
