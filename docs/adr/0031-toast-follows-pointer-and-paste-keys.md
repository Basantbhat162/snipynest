# ADR 0031: The Capture toast follows the pointer; paste keys avoid SnipyNest's own shortcuts

Date: 2026-12-08. Status: implemented on the redesign Phase 8 branch. The toast's movement between displays and the missing title strip still need the owner's hands-on check on their three displays; see ../VERIFICATION.md.

## Context

The owner reported four problems after using the Phase 7 and 8 builds, and a 30-person user panel (reviews are kept locally, outside Git) added more:

- The toast stayed on the display where the capture happened. Moving the pointer to another display to paste left the toast two screens away.
- A light strip starting with "S" showed behind the toast's card. The toast is transparent around its card and excluded from screen capture, so the owner could only photograph it.
- After Delete on the toast, the same toast showed "Moved to Trash" with Undo again when it reappeared (for example on closing the Library).
- The editor's crop bar and hint floated over the image.
- Pasting text from the clipboard popup into Windows Terminal sent Ctrl+Shift+V. That is also the default History shortcut, registered with `RegisterHotKey`, and Windows gives a registered hotkey to its owner even when the keys are synthesized. History opened and nothing was pasted.

## Decision

**The toast follows the pointer.** While the toast is visible, a background thread reads the pointer five times a second (`window::follow_pointer`). When the pointer is on another display, the toast moves there, unless the pointer or keyboard focus is on it, or a drag or window move is in progress. It keeps its corner: the distances to its two nearest edges are carried over and scaled for the new display (`pad_follow_placement`). The same rule now applies when a toast is shown on a different display than last time, instead of jumping back to the default corner. A WinEvent hook was rejected: no event fires for pointer movement alone, and a low-level mouse hook costs more than this poll.

**The toast window can't show a caption.** Tao writes `WS_CAPTION | WS_SYSMENU` back whenever it updates window flags, and a caption painted into a transparent window stays visible around the card. The toast window is subclassed (`keep_bare`):

- `WM_STYLECHANGING` removes caption styles.
- `WM_NCPAINT` is ignored, and `WM_NCACTIVATE` is passed on with `lParam = -1`, so no frame is painted.
- `WM_ERASEBKGND` fills with GDI black, which has zero alpha in this window, so it is transparent.

The strip was reproduced in a debug build with the toast made capturable: a classic inactive caption (light blue gradient, "SnipyNest Capture Pad"), in the window's own surface behind the page, which shows through where the page is transparent. It appeared 20–160 ms after the first show, while the window style already had no caption. An erase before the show did nothing, because Windows doesn't paint hidden windows. So each show erases the window after `ShowWindow`, and again at 120, 420 and 1120 ms. Sampled every 100 ms for 2 s over three starts, the strip no longer appeared, including after a test put the caption styles back.

**A toast shown again starts fresh.** `show_capture_pad` and `reset_capture_pad` emit `pad-shown`. The toast clears Delete's Undo and its note, reloads, and says "Latest capture", because the clipboard may hold something else by now.

**Paste keys never match a SnipyNest shortcut.** `paste::avoid_shortcuts` compares the planned chord with the snip, History, monitor-capture and clipboard-list shortcuts. On a match it uses the first free choice of Shift+Insert, Ctrl+Shift+V and Ctrl+V. Terminals, conhost, mintty and Windows Terminal all paste on Shift+Insert. Alt+V for images in a terminal has no alternative and is left alone.

**The editor's controls sit under the image.** The hint, the crop bar and zoom share a bar below the image (`.annotator-foot`), and the image area shrinks to make room. The full editor opens with the drawing tool used last, Box the first time (`loadOpeningTool`). Quick edit and the screen snip still start on Crop.

## Consequences

- The poll costs one `GetCursorPos`, one `MonitorFromPoint` and one `GetWindowRect` every 200 ms while the toast is visible.
- Exactly what paints the strip after the first show was not found. The repeated erase treats the symptom; if the strip comes back on another machine, look for that paint first.
- A toast placed by hand on one display follows the pointer away from it. This is what the owner asked for.
- With History on its default shortcut, Windows Terminal receives Shift+Insert rather than Ctrl+Shift+V.
- The default shortcuts still collide with Save As, paste as plain text and Paste Special. Changing them is the owner's decision.
