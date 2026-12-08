# ADR 0027: The Library replaces the History sidebar

Date: 2026-12-08. Status: implemented on the redesign Phase 5 branch. Hands-on checks on the owner's PC (window placement across their three monitors, mixed DPI, snap, taskbar) are pending; see ../VERIFICATION.md.

## Context

The `main` window was a 380 px sidebar docked to the right edge of the active display: undecorated, always on top, hidden from the taskbar and Alt+Tab. In Peek mode it hid when it lost focus; a pin button kept it open. Every clip was a tall card (about 170 px, 258 px for images), 100 to a page with page buttons, and Settings was a dialog on top. That suited a quick glance, not finding an older clip, and the quick glance now belongs to the clipboard popup (ADR 0026).

The approved design (design/prototype/library.js, round 2) makes the main window a Library: a normal window with sections, an endless list or a grid, a preview pane and Settings inside it.

## Decision

- **A normal window.** `main` keeps its label, so capabilities, events and the image editor keep working. It now has the Windows title bar, a taskbar button, Alt+Tab, Snap, resizing (minimum 380 × 420) and the Windows open and close animations. It is no longer always on top and never hides on blur. Peek and Pinned modes, `set_sidebar_pinned`, `get_sidebar_pinned` and the custom title bar are removed.
- **Placement** (`window/library.rs`). The first start centres it at 1100 × 720 logical pixels, smaller on small displays. Hiding saves its rectangle and maximized state to `library-window.json` in the data folder; the next start restores it if that place is still on a connected display. When the shortcut shows a hidden Library and the pointer is on another display, it moves there, keeping its logical size; otherwise it opens where it was left. Placement is a pure function with unit tests.
- **Shortcut and tray.** The Library shortcut (Ctrl+Shift+V by default, `historyShortcut` unchanged) and a tray click hide the Library when it is in front, otherwise bring it to the front. X and Escape (when there is nothing to clear) hide it; SnipyNest keeps running in the tray.
- **Snips.** A snip or a quick monitor capture still hides a showing Library so it is not in the picture, and now shows it again when the capture ends, however it ends (a drop guard covers early returns).
- **Layout.** Sections on the left (Recent, Pinned, Images, Text, Links, Files; Trash and Settings at the bottom; New snip at the top), a header with a count, search, list or grid and a More menu, and a 340 px preview with the clip's actions. Below 1000 px the preview opens over the list; below 640 px the sections become a row along the top.
- **One endless list.** `HistoryController` loads 100 rows at a time as the list scrolls, never repeats a row, and reloads every shown row after a change in bounded queries (the database caps one query at 200). Rows are 52 px and grouped by day (Pinned first, then Today, Yesterday, This week, This month, Older), drawn by a virtual list.
- **Text includes code.** The Text section asks for kind `words` (text and code), a new value accepted by `get_clips`, `count_clips` and `prepare_clip_batch`. Storage statistics gain `link_clips` for the section counts. `count_clips` gives the header count without loading rows.
- **Selection and Trash.** Checkboxes, Ctrl+click, Shift+click, Space and Shift+arrows select; the selection bar copies text, pins, drags, exports or moves to Trash. Moving to Trash happens at once with Undo (`prepare_clip_batch` and `trash_clip_batch` with the chosen ids); "Move all that match to Trash…" asks first and can include pinned clips. Deleting for good and emptying Trash ask first.
- **Settings** are pages inside the window (General, Clipboard, Privacy, Capture, Shortcuts, Storage, About) with one Save button, built from the previous Settings dialog's fields.
- **Keys** are a pure function (`libraryKey` in `src/library/model.ts`) with tests: arrows, Page Up/Down, Home/End, Enter copies, Alt+1–9 copies one of the first nine, Ctrl+C/P/E/A/Z, Delete, typing starts a search, Ctrl+F or Ctrl+K focuses search, Escape clears the preview, then the selection, then the search, then hides.
- **Permissions.** The main window gains `count_clips`, `get_clip_by_id` (the full text of a long clip for the preview), `hide_library` (replaces `hide_sidebar`), `open_clip_link` and `set_capture_paused` (the Resume button), and loses the sidebar pin commands and `move_utility_window`.

## Consequences

- Copying from the Library no longer hides it. Quick paste belongs to the clipboard popup; the Library is for finding, sorting and editing.
- The "Copy" key hint on the first nine cards is gone; Alt+1–9 still copies them (plain digits now type into search). The Code category tab is merged into Text, as in the approved design.
- The Library remembers one rectangle. A display that is removed while SnipyNest is closed sends it back to the centre of the active display.
- On the owner's mixed-DPI setup, moving across displays relies on Windows rescaling the window (WM_DPICHANGED); this is not yet checked by hand.
- Holding an arrow key costs about 27 ms of work per step at a 4× slower CPU (production harness), above the 16 ms frame budget; the preview follows a moment later through `useDeferredValue`. Recorded in VERIFICATION.md.
