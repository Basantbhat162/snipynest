# ADR 0026: The clipboard popup has its own window

Date: 2026-12-08. Status: implemented on the redesign Phase 3–4 branch. The hotkey-to-visible timing on the owner's PC is pending; see ../VERIFICATION.md.

## Context

Quick Clipboard borrowed the `main` (History) window. Each open hid it, shrank it from 380 × 900 to 360 × 480, moved it, and swapped `<App>` for `<QuickClipboard>`; the new component then asked Rust over IPC to show the window. Closing restored the old size. So every open paid for a resize of a hidden WebView, a React remount and an IPC round trip, and the first open showed "Finding clips…". It also opened next to the pointer, not where the person was typing.

## Decision

- A `clipboard` window is declared in `tauri.conf.json`: hidden, 360 × 460, undecorated, always on top, no taskbar or Alt+Tab entry, Windows 11 rounded corners, no DWM transitions (`window::prepare_popup`). It loads its own page, `clipboard.html` → `src/clipboard/main.tsx`, without Tailwind or the History app.
- The page loads at start and stays mounted while hidden. It loads the first page of clips at once and reloads on `new-clip` and `history-erased`, so the list is ready before the shortcut is pressed.
- On the shortcut, Rust records the destination, finds its text cursor (`GetGUIThreadInfo`; the caret must lie inside the destination window) or else the pointer, moves the window below the cursor (above when there is more room there), shows and focuses it, and only then emits `clipboard-opened`. The window is resized only when the target monitor has a different scale.
- Escape, a click elsewhere (blur), a paste, or the History shortcut hide it. Rust emits `clipboard-closed`; the hidden page clears the search, filter, selection, preview and Undo, so the next open starts clean.
- The paste session commands accept calls only from the `clipboard` window. Its capability (`capabilities/clipboard.json`) grants list, paste, pin, Trash/Undo, clear-unpinned, pause, "don't save the next copy", open link and the hand-off to the main window, and nothing that deletes permanently, erases data or changes settings.
- Timing marks: `quick: start → positioned → shown → event_received → first_paint`.

## Consequences

- One more WebView process stays resident. Its memory must be measured against the idle budget (Phase 3 gate: 120 MiB).
- React and the Tauri API are shared with the main page (Vite splits them into one chunk); the popup's own code is about 25 KB.
- Apps that draw their own text cursor (many Electron and terminal apps) expose no Windows caret: the popup opens at the pointer there. UI Automation could find the focused element; it is not used yet.
- The popup cannot grow past its window: menus and the preview open inside it.
