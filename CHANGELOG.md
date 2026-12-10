# Changelog

## 2.2.0 — 2026-12-11

Screen and browser recording.

- **Record your screen.** The snip screen has **Snip | Record**. Choose an area, **Full screen**, or a whole display from **Display** (numbered as in Windows Settings), switch on **Sound**, **Mic** or **Clicks**, and press **Start**. After a 3-2-1 countdown a small recording bar shows the time, Pause, Stop, the sound switches and Discard; a red frame marks the area. Neither appears in the video. The tray's **Record screen** and an optional shortcut start and stop it too.
- **Fast and light.** Windows.Graphics.Capture pictures are cut, scaled and converted on the graphics card and encoded to H.264 by the hardware encoder (software when there is none), at a steady 30 or 60 fps. System sound and the mic are mixed on the same clock. A recording cut short by a crash is recovered at the next start.
- **Clicks and keys** (off by default) draws a ring where you click and a label for shortcuts such as Ctrl + C into the video only. Typed letters, numbers and symbols are never shown.
- **Videos in the Library.** Recordings are saved as MP4 in Videos\SnipyNest and listed under **Videos** with a player. Copy and drag give the video file; deleting for good moves it to the Recycle Bin.
- **Video editor.** Split, delete parts, trim, crop, remove sound, undo and redo, then **Save as new** or **Replace original**. Cuts are frame-exact, and the original is never changed unless you replace it. **Save frame** saves a picture.
- **Record a browser tab** with the Companion: **Record tab** (Alt+Shift+R) or **Record full page**, which scrolls the page while it records. The video goes to Downloads\SnipyNest and SnipyNest adds it to the Library.
- **Snip screen:** every display shows the bar with Full screen and Display; right-click has Snip/Record this display, Switch to Record/Snip and Cancel capture. Choosing a display no longer shifts the frozen picture, and a handle at the desktop's edge no longer scrolls it.

Known limits: a recording covers one display (an area across two is cut to the display holding its centre); protected video records as black; the installer isn't code-signed. Start after choosing another display, on the owner's three displays, is not yet confirmed by hand. See docs/VERIFICATION.md.

## 2.1.0 — 2026-12-09

Fixes from the owner's report on 2.0.0 (a busy PC with three displays).

- **Settings are never lost.** Settings load value by value: one value that no longer reads is reset on its own, the stored text is kept once as a backup, and a notice names what was reset. 2.0.0 reset every setting, and the next save wrote the defaults over the person's shortcuts. Single-key mode stays on or off as left. Upgrading with "Uninstall before installing" never offers to delete history.
- **Settings save themselves.** Every change applies at once with a short "Saved" note; there is no Save button and no draft to lose. Settings has a Back button, no clipped save bar and no sideways scrollbars.
- **Library:** clicking a checkbox ticks it (it used to copy the clip). Checked rows are clearly filled, the focus ring shows only for the keyboard, and the selection bar fits on one line. Windows no longer slide under the taskbar: window sizes are saved and restored as the same outer size, inside the work area. A grey Windows accent no longer makes buttons look disabled.
- **Win+V:** "Use SnipyNest for Win+V" now turns off Windows' own Win+V (Explorer restarts once, so the taskbar blinks) and registers Win+V normally, so neither Windows' panel nor the Start menu opens. Turning the setting off or uninstalling gives Win+V back. A second press while the popup opens no longer closes it.
- **No more "Not responding":** list, pin, trash, restore, delete and pause run off the UI thread; the list reads no thumbnails it doesn't show and has its own read-only database connection; housekeeping waits 8 seconds after start; a new image is no longer decoded again when the next one arrives; panel resizing no longer calls Explorer on every drag step.
- **Capture toast:** shown for every new picture, also a second picture of the same page and the same picture copied again later; skipped only when the Library is in front. A busy clipboard is read again within 2 seconds. Shortcuts recorded in Settings can't stay half-recorded: recording ends after 20 seconds or when the window hides. The toast's hint names your snip shortcut.
- **Browser keys removed:** the "Browser keys" setup and the browser actions for single keys are gone; browser captures use the browser's own shortcuts. Old bindings are dropped quietly, and the helper's registrations and files are removed at start and on install.
- **Companion:**
  - No "Permission 'debugger' cannot be listed as optional" in Brave: the one-go render is removed (it never ran in a real install) and the extension asks for no optional permissions.
  - No "SnipyNest — Your capture" window. Popup captures are copied by the popup at once; shortcut captures are copied in the page, now up to 64 MB; otherwise a PNG badge, and the next click on the SnipyNest button copies the capture.
  - Each copy carries a marker so the desktop always shows its toast for browser captures.
  - **More ways to capture → Shortcuts** lists the browser keys and opens the browser's shortcut page.
  - A page dialog no longer blocks every later capture; Cancel always works; a PDF that can't be made keeps the PNG; errors are in plain words.
- **Second round, after installing 2.1.0:**
  - **No duplicate after pasting into a terminal.** Pictures that .NET apps (Windows Terminal, PowerShell) put back on the clipboard were read three pixels to the right, because Windows repeats the colour masks after the header of the format it makes for them; the shifted picture was saved as a new clip. Those masks are now skipped. A Companion PDF capture's picture copied again by another app brings the PDF to the top instead of adding a picture clip (database step 3).
  - **Snip from the panel:** the Library and the toast disappear at once instead of fading, so the frozen screen no longer shows them. The Library shortcut does nothing while a snip is on screen.
  - **Back to the panel** from Settings no longer shows a white edge and a shifted panel: the window changes between panel and window while hidden.
  - **Narrow Library:** the sections wrap onto a second row instead of scrolling sideways out of sight (it needed Shift+wheel).
  - **Companion is quicker:** the pass that loads lazy content waits one painted frame per screen instead of 70 ms and at most 3 s; each frame waits for the scroll to stop and two painted frames instead of a fixed 250 ms; the PNG and the PDF are encoded at the same time. The browser still allows two screen captures a second, so a page of n screens takes at least n ÷ 2 seconds.

## 2.0.0 — 2026-12-08

The first public release since 1.5.1. It also includes every change listed under 1.6.0–1.7.0 below; those versions were never released separately.

- Fixes from the owner's report and a 30-person user panel:
  - **Editor:** the hint, crop bar and zoom sit in a bar under the image instead of over it. Edit opens with the drawing tool used last (Box the first time) instead of Crop. Apply crop stays greyed until the area changes.
  - **Capture toast:** follows the pointer to the display it is on, keeping its corner; no longer repeats “Moved to Trash” when shown again (it says “Latest capture”); and can no longer show a light Windows title strip behind its card.
  - **Paste:** pasting text into Windows Terminal or VS Code's terminal no longer opens History. SnipyNest never pastes with one of its own shortcuts; terminals get Shift+Insert instead of Ctrl+Shift+V when History uses Ctrl+Shift+V.
  - The empty Library names the snip shortcut.
  - **Shortcuts:** click a shortcut field in Settings and press the keys. Shortcuts can now be keys that don't type, alone or with modifiers: Home, End, Page Up, Page Down, Insert, Print Screen, Pause, Scroll Lock and F1–F24. Settings warns when a key alone takes over what it does in other apps.

- Companion is rebuilt for hard pages:
  - **Render in one go:** with the optional debugger permission, Full page, Full page as PDF and Element are rendered by the browser in one pass. App shells with an inner scroller come out whole, 3D/WebGL scenes show, and the tab can go to the background. The popup explains it the first time; "Use the slower way" keeps scroll and stitch. A failed render retries with scroll and stitch.
  - **Pause animations** (on by default) finishes transitions and reveal effects and holds endless animations still; lazy images load first, and Lenis and Locomotive-style scrolling are handled.
  - No more "Keep the entire selected panel visible": a panel past the window edge is scrolled into view or trimmed, and with several panels the largest is captured.
  - A client-side route change during capture stops with "The page changed while capturing" instead of joining two pages.
  - New: **Area** (drag a box), **Element** (point and click) and **In 3 seconds**.
  - The popup is redesigned: Visible area, Full page and Full page as PDF as big actions with V/F/P keys, More ways to capture, a protected-page view, and a quieter status line.
  - Up to 120 frames, with a longer deadline for long pages.

- The editor is redesigned as Quick edit: a title bar, one toolbar (the everyday tools, colour and size, Undo, Copy, Save and More), and the hint, zoom and crop bar in a bar under the image. Text is typed where you click, can be dragged, and opens again with a click (Text) or a double-click (Select). From the side panel the editor opens in its own large window and docks back when it closes.
- The Library opens as a side panel on the right or left edge of the screen: compact rows, filter chips, click to copy, drag into any app, → to preview. It hides when you click elsewhere, or stays with Keep open, and can push other windows aside like the taskbar. Drag its edge to resize it. "Open as a window" (and Settings › General) still give the full Library window.
- The Capture toast has Delete, with Undo, and no longer shows a Windows title bar around its card.
- Drag clips out of the clipboard popup into any app.
- Panel rows show Edit, Copy, Pin and ⋯ under the pointer; ⋯, right-click or Shift+F10 opens the Clip's menu, which flips above the row near the bottom of the screen. The Library window has the same right-click menu.
- Menus close like Windows menus: pressing ⋯ again closes the menu, and a press outside it doesn't also act on what is behind it.
- Fixed: pasting from the clipboard popup always said "The clipboard changed. Automatic paste was cancelled."

- Screen snip freezes the screen as soon as it has taken its picture, on every display at once, instead of waiting for the selection tools to load. Capturing is also faster (a DIB section instead of a separate pixel read).
- The Capture toast replaces the Capture Pad: after a capture, a card in the corner shows the picture, whether it was copied or only saved, and Edit and Save as… (PNG, JPEG or PDF through the Windows Save dialog). Drag the picture into any app; drag the title to move the card.
- The Library replaces the History sidebar. It is a normal window you can resize, snap and find on the taskbar, and it remembers where you left it. Sections for Recent, Pinned, Images, Text, Links and Files; one endless list grouped by day, or a grid; a preview pane with the clip's actions; Settings as pages inside it. Peek and Pinned modes are gone: the clipboard popup does the quick glance, and the Library stays until you hide it.
- Redesigned History:
  - Screen snip sits beside the title.
  - Filters use a Windows selector bar.
  - Quieter cards: the selection box appears on hover or while selecting, code shows as a code block, and a selection pill marks selected cards.
  - Keycap number badges, and a focus ring that appears only when you use the keyboard.
- Quick Clipboard and Capture Pad match the new look: Quick Clipboard has the selector bar, list rows with a selection pill, and row actions that appear on the active row. Capture Pad has a quieter control rail.
- Companion popup, settings and result pages are redesigned to match the desktop: capture actions are command cards with shortcut keycaps, options sit in a tidy expander with a toggle switch, and pages use card panels with one primary button.
- Shortcut settings check as you type and name the exact shortcut that conflicts, whether with another SnipyNest shortcut, a common app shortcut, or another app that already owns it.
- The editor stays sharp on 250% and 300% displays, and when you move it to a monitor with a different scale.
- Settings now has four pages (General, Capture, Shortcuts, Storage). Settings are card rows with toggle switches, and Save stays visible at the bottom.
- Editor:
  - New Pixelate tool. It points to Redact for secrets, because pixelation can sometimes be reversed.
  - One-letter tool shortcuts, shown in tooltips.
  - A custom colour picker beside the presets. The last colour and stroke are remembered.
  - Text can sit on a filled label, and step numbering can restart at 1.
  - Large images no longer freeze the editor while saving, copying or autosaving. PNG encoding runs off the main thread, and the draft image is encoded only when it changes.
  - New Select tool: move, nudge, recolour, resize the stroke of, or delete anything you drew, with undo.
- Quick Clipboard: press 1–9 to paste a row, or Alt+1–9 while searching.
- Screen snip shows a pixel magnifier with the colour under the pointer while you select.
- New Windows 11 look:
  - Mica behind History on Windows 11.
  - Your Windows accent colour, adjusted to stay readable, or SnipyNest teal.
  - A System theme that follows Windows light or dark mode.
  - Rounded Fluent-style controls and soft shadows.
  - Brief press and dialog motion that respects reduced motion.
- Companion browser capture:
  - Scrolls faster and stutters less: it waits for images instead of a fixed delay, and no longer re-scans the whole page each frame.
  - Hides scrollbars while scrolling.
  - Scales very long pages down instead of refusing them.
  - Explains why store and PDF pages cannot be captured.
- Fixed:
  - Excel and OneNote copies are saved as text, not as a picture of the cells.
  - Sentences containing "const", "fn" or braces are no longer marked as Code.
  - PDFs are no longer counted as text in storage stats.
  - The Trash message shows your retention setting.
  - Edited images say where they came from.
- Removed three unused internal commands, including one that could write exports to any folder.
- History search uses an index for queries of three or more characters, and now ignores case for all languages (for example `école` finds `ÉCOLE`). History cards re-render only when they change.
- Dragging a Clip out starts sooner and shows its thumbnail under the pointer. The image is decoded only if the drop target asks for a bitmap.
- Dragging a selection no longer repaints the whole screen each frame.
- Screen snip is faster.
  - It starts capturing at once unless a SnipyNest window was showing, and then waits only for the compositor instead of a fixed 40 ms.
  - Copy closes the overlay first, then publishes PNG/DIB formats built straight from the captured pixels.
  - A busy clipboard no longer loses the capture.
- The history database now has a schema version and ordered, transactional upgrades. It makes a backup copy before upgrading, refuses databases from newer versions without changing them, and shows a clear error dialog if history cannot be opened, instead of failing silently.
- Clip images now load straight from disk through a scoped `snipy:` protocol instead of base64 text over IPC. History pages carry only metadata, previews load in parallel and are cached, Quick Clipboard uses 160 px previews, and the editor opens originals without an image-sized string.
- Added opt-in latency marks (`SNIPYNEST_PERF_LOG`) and a report script, so speed work can be measured. See docs/PERFORMANCE.md.

## 1.7.0 — unreleased

- Added Quick Clipboard: a compact, keyboard-accessible view with search, five type filters, pins, copy-only, Clear/Undo and Open full workspace. It reuses the main WebView and queries bounded metadata.
- Added destination-checked one-action paste, with clipboard-sequence and modifier guards and a manual-paste fallback. The full Sidebar shortcut remains independent.
- Added a configurable Quick Clipboard shortcut and experimental opt-in Win+V replacement while the app runs. No Windows history or registry remapping changes are made.
- Screen snip disables per-window DWM transitions, sends a bounded bitmap through binary IPC, defers its undo baseline until needed, and encodes only the selected region for unannotated Copy. Confirmed clipboard success closes the overlay before bounded archival work.
- Corrected the canonical Windows clipboard-monitor exclusion marker while retaining legacy marker compatibility.

## 1.6.5 — unreleased

- Added Show in history on search results, with destination-page scrolling and a visible position outline. Stale results clear as search changes.
- Added inclusive Shift-click checkbox ranges and Copy text for complete selected text, code and links in displayed order.
- Screen snip covers the extended desktop, including negative display origins, with tools placed on a real display. Right-click offers Cancel capture. The existing 32-megapixel memory limit remains.
- Corrected Windows packed-bitmap mask offsets that could shift clipboard pixels and create different image identities. Sequence-bound reads avoid processing a newer clipboard under an older event.
- Similar recompressed paste/dictation restores no longer replay capture feedback; altered images remain in history. Deliberate Lightshot/Windows snips still notify.
- Indexed history ordering, moved history/statistics queries off the UI thread, coalesced arrival statistics, skipped repeat image encoding and released the database connection during legacy image decoding. Capture Pad uses a bounded preview/control grid.

## 1.6.4 — unreleased

- Replaced the large area-capture editor panel with a narrow icon strip beside the selection and a small action row underneath it. Controls move inside the screen at its edges.
- Color/stroke, text entry and extra tools open only when requested. Copy, image save, PDF save, undo/redo and cancel remain available without the full editor panel.

## 1.6.3 — unreleased

- Screen snip opens SnipyNest's own area-selection overlay on the monitor under the pointer. Select first, add markup, then copy, save an image or save a PDF. Escape and focus loss cancel.
- Added Ctrl-plus/minus and Ctrl-wheel image zoom, plus a straight Line tool. Quick edit keeps its pending crop when undoing markup.
- Added Save PDF / Ctrl+P to the image editor. It exports the selection and markup as full-resolution, losslessly compressed image pages into history and Capture Pad.
- Fixed identical RGB and opaque RGBA clipboard images becoming duplicate history entries when another app rewrites the image. Legacy originals remain intact; existing duplicate rows are not removed automatically.

## 1.6.2 — unreleased

- Quick edit from Capture Pad now includes pen, arrows, shapes, highlight, text, steps and redaction. A pending crop survives tool switches and Ctrl+C/Ctrl+S includes the markup without Apply crop.
- Browser clipboard denial opens a small focused delivery window for a one-time automatic PNG/PDF copy. It closes after success and retains Copy/Save after failure; stale or partial captures are never automatically delivered.
- Companion has an explicit 400px popup width, compact result layout and visible version. Advanced options and help remain available without crowding the default capture view.
- Clicking image previews opens the editor; PDF previews open independent staged copies in the default PDF app. Image/PDF drag buttons and the Pad move icon are removed; thumbnail dragging and movement from the Pad edge remain.
- Text content is draggable, double-click selects its displayed text, and the text drag control remains available. Browser-key errors now distinguish missing connection, focus and tab readiness.

## 1.6.1 — unreleased

- Fixed key recording permanently disabling single-key mode: recording now suspends and restores registrations while preserving the enabled setting, including cancel/close. Settings shows actual Windows registration status, and Save reconciles missing registrations.

## 1.6.0 — unreleased
- Added Capture Pad Quick crop: Ctrl+C copies a pending selection and Ctrl+S saves it directly, preserving the original and regular-editor drafts.
- Split browser shortcuts into visible PNG (Alt+Shift+S), full scrolling PNG (Alt+Shift+L) and full scrolling PDF plus clipboard PNG (Alt+Shift+P).
- Added local paginated PDF output, popup PDF download, bounded clipboard delivery to desktop, PDF storage and native file dragging from Capture Pad/history.
- Kept the existing Ctrl+Alt+S monitor snapshot shortcut and separate Ctrl+Shift+S Windows region snipping.
- Added default-on taskbar exclusion for monitor snapshots, including revealed auto-hide taskbars.
- Added opt-in spare-key assignments, recording, conflict recovery, immediate release and optional startup resume for standard Windows keyboards.
- Added an optional per-user browser control helper for spare-key visible PNG, full PNG and full PDF captures. Permissions are requested separately and can be removed from Companion Settings.
- Rebuilt Companion around three direct capture actions, folded advanced options, actual shortcut badges and a separate settings page. Added a stable public extension ID for local host registration.

## 1.5.1 — October 16, 2026

- Added persistent Light and Dark themes to desktop history, settings, Capture Pad, editor and browser Companion. Theme changes apply immediately; desktop and extension choices are separate.
- Compacted history filters to one row with Pinned and Trash icon controls and accessible names.


## 1.5.0 — October 16, 2026

- Rebuilt desktop and Companion presentation as a light capture workbench with slate text and teal controls.
- Thumbnail-first Capture Pad removes repeated labels and separates move, history and close controls.
- History uses grouped filters and an optional Select toolbar; bulk deletion is explicitly labelled Trash all matching.
- Editor and settings use responsive controls, semantic groups and clear keyboard focus.
- Fixed stale Settings saved feedback after resetting shortcuts, and blocked edits during pending saves.
- No new runtime dependency, remote font or image service. Native capture and storage behavior remain unchanged.


## 1.4.0 — 2026-10-15 (public preview)

- Crop opens with adjustable full-image edges and corners; Draw area remains available. Fixed shrinking locked ratios, cancelled gestures and maximized editor opening.
- Added configurable Ctrl+Alt+S quick capture of the monitor under the pointer, copied ready to paste.
- Added bounded recovery after clipboard contention, sleep/resume and display changes; minimized history no longer suppresses the Capture Pad.
- Made the Pad a compact horizontal surface with one close control, a thumbnail and an explicit Open history label.
- Successful multi-image drops clear their selection; cancelled drops preserve it.
- Fixed lost browser injection errors, stale interrupted capture state and repeating sticky headers inside scrolling panels.
- Opening the extension no longer copies old captures over newer clipboard contents; asynchronous preview and Copy results keep their image identity.
- Live Windows hibernate/long-duration use, installer upgrades and actual Brave/Search Console capture remain acceptance checks, not certified by simulated tests.

## 1.3.1 — 2026-10-13 (public preview)

- Retained result pages now copy only after an explicit Copy image click. A regression proved that loading/focusing the old result page previously attempted to write over newer clipboard content; the new behavior removes that delayed automatic write. This is a reproduced code path, not proof of the reported Wispr interaction.
- Keep shortcut captures on the current page; retry image copying in the focused captured document instead of opening a result tab. Keep Copy/Save in the popup when automatic copying is unavailable.
- Quietly record recently restored images without repeating capture sound/Pad alerts. Explicit Windows snips still notify.
- Coalesce duplicate clipboard sequences, retry temporarily unavailable snapshots, and check for missed notifications every 500 ms. Recreate failed listener windows and keep image decoding off the hotkey thread.
- Release the Windows clipboard before bitmap conversion/PNG encoding.
- Defer Pad arrivals during native moves/drags and use native visibility when restoring drag surfaces.
- Live Wispr interaction, multi-hour reliability, installation and actual browser clipboard delivery still require acceptance testing.


## 1.3.0 — public preview

- Renamed desktop and Companion to SnipyNest, retaining legacy local-data and upgrade identities.
- Added bounded scroll retries, settled scroll measurements, dominant-panel detection and explicitly partial capture recovery.
- Retained successful PNGs after failed attempts and improved focused clipboard retry.
- Added Capture Pad inactivity settings, capture sound volume/sample and bulk Trash/Undo.
- Added public installation, privacy, contribution and release documentation.

Automated checks pass; live browser/native acceptance remains incomplete. See docs/VERIFICATION.md. This preview does not promise support for every website or animation.
