# SnipyNest 2.0 acceptance checklist

These are the checks automated tests cannot certify (see AGENTS.md and VERIFICATION.md). Run them on Windows 11 with the 2.0 installer and the Companion from the same version, then record the results in VERIFICATION.md before a stable release. Use synthetic content, not private pages.

## Install and upgrade

- [ ] Install over 1.7.0. History, pins, Trash, shortcuts and settings are kept. A backup copy of the database is made before the schema upgrade.
- [ ] Start at sign-in works when enabled.
- [ ] The tray menu opens History, Screen snip and Settings.

## Screen snip

- [ ] Ctrl+Shift+S, or your shortcut, opens at once on one monitor, on two, and with mixed 100%/150%/200% scaling.
- [ ] The magnifier follows the pointer and shows the colour.
- [ ] Ctrl+C closes the overlay immediately. The image pastes into Paint, Word, Chrome and Teams with the same pixels.
- [ ] Escape, Close, right-click Cancel and switching apps all cancel without copying.
- [ ] Every tool works in the snip:
  - Select, Pixelate, a text label and step restart;
  - one-letter tool keys and the custom colour.

## Editor

- [ ] Draw each tool type.
- [ ] Select an annotation, then drag it, nudge it with the arrows and with Shift+arrows, recolour it, change its stroke and delete it.
- [ ] Undo and redo each of those changes.
- [ ] Close mid-edit, then use Resume draft: annotations, positions and edits come back.
- [ ] A 30–40 megapixel image saves and copies without the window freezing.
- [ ] Move the editor between monitors with different scaling; it stays sharp.

## History, Quick Clipboard and Capture Pad

- [ ] Search finds Unicode text (for example `école` and `ÉCOLE`), short words and long words.
- [ ] Hover a card to show its checkbox, use Shift-click for a range, then try Select and Trash all matching.
- [ ] Arrow keys show the focus ring, and a click hides it.
- [ ] Drag image, text and PDF Clips into Explorer, Word, Paint, Chrome and Teams. The thumbnail follows the pointer.
- [ ] Quick Clipboard:
  - opens by hotkey with no animation;
  - 1–9 and Alt+1–9 paste the right row;
  - Escape, focus loss, Win+V takeover (if enabled) and the Alt+Shift+V fallback all work.
- [ ] Capture Pad: arrival, hide timer, Quick crop, History, Close, and dragging it by its edge.

## Appearance

- [ ] Mica shows behind History with transparency on. With it off, or on Windows 10, History is solid.
- [ ] The accent follows Windows Personalization, and SnipyNest teal can be chosen.
- [ ] The System, Light and Dark themes all apply to History, the editor, Quick Clipboard, the Pad and the Companion.
- [ ] High contrast: every control is visible, and selection uses the Highlight colour.
- [ ] Reduced motion: no scaling, only fades.
- [ ] Narrator reads tool names, switches (on/off), settings pages and shortcut errors.

## Settings

- [ ] Each of the four pages saves.
- [ ] A duplicate or invalid shortcut is flagged while typing, and Save then opens Shortcuts.
- [ ] A shortcut owned by another app, for example Lightshot or ShareX, shows a message naming it. The previous shortcuts still work.

## Companion (Brave, Chrome and Edge)

- [ ] The popup, settings and result pages render in light and dark.
- [ ] Quick snapshot, scrolling image and scrolling PDF work.
- [ ] Cancel works mid-capture.
- [ ] Very long pages are scaled, not refused.
- [ ] Store and PDF pages explain why they cannot be captured.
- [ ] The captures arrive in the Pad and History.

## Release

- [ ] Follow docs/RELEASING.md: public build, package, checksums.
- [ ] Mark the GitHub Release as a prerelease if any box above is unchecked.
