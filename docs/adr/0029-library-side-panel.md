# ADR 0029: The Library as a side panel

Date: 2026-12-08. Status: implemented on the redesign Phase 7 branch. Docking, hiding and pushing windows aside still need the owner's hands-on check on their three displays; see ../VERIFICATION.md.

## Context

ADR 0027 replaced the right-docked History sidebar with the Library window: a normal, resizable window. The owner used it and found it too big for the moment they open it. They are typing in another app, press the Library shortcut, and a near-full-screen window covers their work. Snapping the window to the left or right half with Windows Snap doesn't help: half the screen is still far wider than a list of clips needs.

The owner asked for a panel designed for the edge of the screen, on the right or the left, compact like the old sidebar. They approved the round 3 prototype (`design/prototype`, "Side panel"). They also reported that pressing a menu's ⋯ again didn't close the menu, and asked for basic gestures to behave like Windows.

## Decision

**One window, two layouts.** The Library window (label `main`) is either a side panel or a normal window. Settings › General › "Open the Library as" chooses which; the default is the side panel. A second window was rejected: another WebView costs about 30–60 MB, and the list, search, selection and editor would be duplicated.

**The panel** (`src-tauri/src/window/panel.rs`):

- **Shape:** borderless, rounded by Windows 11 (DWM corner preference), no taskbar button.
- **Size and place:** it runs the full height of the work area of the display under the pointer, 8 px from the edges. It is 380 px wide by default, 320–600 px, scaled for that display.
- **Resizing:** the page drags its inner edge, and Rust moves the window as the pointer moves.
- **Hiding:** it hides when focus moves to another app, after 90 ms, so focus can settle. It stays when focus moves to SnipyNest's own windows or dialogs (the clipboard popup, a Save dialog), during a drag, a window move or an edit.
- **Keep open while I work:** the panel stays and is always on top.
- **Push other windows aside** (needs Keep open): the panel registers a Windows application desktop toolbar (`SHAppBarMessage`) for its strip. Maximized windows then end where the panel begins, as they do at the taskbar. The strip is set again on each show and resize, and given back when the panel hides, becomes a window, or the app quits.
- **Open as a window:** turns it into the normal Library window until it is next hidden. So do Trash and Settings, which need the room.
- **Editing:** the editor opens in a large centred window and docks back when it closes.
- **The shortcut** toggles the panel on whether it is showing, not whether it has focus. A kept-open panel beside your work counts as open.

**The page** (`src/library/Library.tsx`, `library.css`) draws a compact layout when Rust says the window is a panel (the `library-layout` event):

- **Header:** search, New snip, Keep open, the ⋯ menu (dock side, keep open, push aside, pause, Trash, Open as a window, Settings) and Close.
- **Filters:** a row of filter chips.
- **List:** the virtual list (52 px rows, images with a 72 × 40 thumbnail), and a footer with the count and "Open as window".
- **Click** copies, double-click edits an image, Enter copies, → previews over the list, ← or Esc goes back. Space, Ctrl+click or Shift+click selects.

**Menus behave like Windows menus** in the panel, the Library, the clipboard popup and the prototype:

- pressing the button that opened a menu closes it;
- a press outside closes it and is used up, so the row behind it is not also pasted or copied;
- scrolling, resizing or leaving the window closes it.

## Consequences

- One shortcut, one window, one set of keys: the panel is the Library, not a second app.
- Windows that are maximized while "Push other windows aside" is on are resized by Windows. If SnipyNest is ended without closing (Task Manager), Windows keeps the strip until Explorer notices the window is gone.
- Notifications about the reserved strip (`ABN_POSCHANGED`, for example when the taskbar moves) aren't handled yet. The strip is placed again the next time the panel shows.
- The panel width is a preference (`panelWidth`). Live resizing sends one command per animation frame.
