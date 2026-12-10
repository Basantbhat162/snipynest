# Copy Tool Domain Glossary

The ubiquitous language for Copy Tool (SnipyNest), establishing precise definitions for all domain concepts across planning, specifications, and code.

## Language

**Clip**:
An individual captured item (text, image, link, or file reference) along with its associated metadata, timestamp, source application, and hash.
_Avoid_: Snippet, clipboard item, record, entry

**Library**:
The main window for finding, sorting and editing Clips. It opens as the Side panel or, by choice, as a normal resizable window with sections (Recent, Pinned, Images, Text, Links, Files, Trash), search, a list or grid, a preview pane and Settings. It replaced the Sidebar in 2.0.
_Avoid_: Sidebar, history panel, dashboard

**Side panel**:
The Library docked to the right or left edge of a display: one column of Clips with search and filter chips. It hides when focus moves to another app unless Keep open is on, and can push other windows aside (it reserves its strip of the screen as the taskbar does). Same window as the Library, in a compact layout (ADR 0029).
_Avoid_: Sidebar, drawer, dock

**Window material**:
The backdrop behind a window: Mica (the Windows 11 blurred, tinted wallpaper) where supported, otherwise solid.
_Avoid_: Glass, blur, transparency

**Ignore rule**:
A setting that stops copies from being stored: an ignored app (by executable name) or an ignored window word (matched in the window title). Password managers are always ignored.
_Avoid_: Blocklist, filter

**Paste keys**:
The key chord Quick Clipboard sends to paste, chosen by destination (app or terminal) and clip (text, image, file), unless Settings names keys for that app.
_Avoid_: Hotkey, shortcut

**Secret detection**:
The check that skips copied text that looks like a password, key or token, before anything is stored.
_Avoid_: Secret scanning, redaction

**Accent**:
The single highlight colour for actions and selection. By default it is the Windows accent, adjusted for contrast; otherwise SnipyNest teal.
_Avoid_: Brand colour, theme colour

**Design tokens**:
The named colour, shape, spacing, elevation and motion values in `src/styles/tokens.css` that every surface uses.
_Avoid_: Variables, theme constants

**Recording**:
A video of a screen area made by SnipyNest: H.264 and AAC in an MP4 named `SnipyNest <date> <time>.mp4`, saved in `Videos\SnipyNest` by default (ADR 0035).
_Avoid_: Screencast, capture video

**Working file**:
The fragmented MP4 (`.recording-<id>.mp4`) a Recording is written to until Stop, when its streams are copied into the final MP4. One left by a crash is turned into an MP4 at the next start.
_Avoid_: Temp file, partial

**Record mode**:
The snip screen with Record chosen in its Snip | Record switch: the selected area, or a whole display, is what a Recording will hold. Drawing tools, Copy and Save are off (ADR 0036).
_Avoid_: Video mode, recording overlay

**Edit list**:
What the video editor keeps while you edit a Recording: where it is split, which parts are deleted, the trim, the crop and whether the sound stays. The Recording itself doesn't change; saving makes a new video from the list (ADR 0038).
_Avoid_: Project, timeline file

**Browser recording**:
A Recording of one browser tab made by the Companion with **Record tab** or **Record full page**, saved by the browser in `Downloads\SnipyNest` and added to the Library from there (ADR 0039).
_Avoid_: Tab capture, web recording

**Auto-scroll recording**:
A Browser recording made with **Record full page**: the page scrolls from top to bottom at a steady speed while it records, and goes back to where it was afterwards (ADR 0039).
_Avoid_: Scrolling video, page video

**Recording bar**:
The small window beside the recorded area while a Recording runs: timer, Pause, Stop, sound switches and Discard. It is never in the video (ADR 0036).
_Avoid_: Recording toolbar, control strip

**Display menu**:
The **Display** button of the snip screen's prompt (Snip and Record mode) when more than one display is connected: it lists every display by its Windows number (as Settings › Display numbers them), with a name (Main, Left, Right…) and its size, and selects one whole display to snip or record.
_Avoid_: Monitor picker, screen chooser

**Clicks and keys**:
Rings where the mouse was pressed and labels for shortcuts and special keys, drawn into a Recording's frames only. Typed text is never shown (ADR 0037).
_Avoid_: Keystroke overlay, key logger, input display

**Video Clip**:
A Clip for a Recording. Its file stays where it was saved; the Library holds its poster, length and path. Deleting it for good moves the file to the Windows Recycle Bin.
_Avoid_: Movie, video item

**Blob Store**:
The content-addressable local filesystem storage holding binary image payloads indexed by their SHA-256 hash.
_Avoid_: Cache, media directory, assets folder, file store

**Clip History**:
The persistent chronological SQLite-backed archive of all captured Clips.
_Avoid_: Clipboard log, paste history, database records

**Multi-Drop**:
The drag-and-drop gesture where multiple selected Clips materialize simultaneously into an external target application or file path.
_Avoid_: Bulk drag, mass paste, multi drag-and-drop

**Snip**:
A localized screen-region or window capture initiated by shortcut or toolbar action.
_Avoid_: Screenshot, screen grab, print screen

**Page Snip**:
A high-definition capture of an entire webpage or scrolling document from top to bottom.
_Avoid_: Full page screenshot, scrolling capture, web grab

**Annotator**:
The inline, windowed or fullscreen image workspace for cropping, highlighting, drawing, text, numbered steps, opaque redaction and pixelation; saving creates a new Clip while keeping the original.
_Avoid_: Editor, paint tool, markup screen

**Select tool**:
The Annotator tool that picks up an earlier annotation to move, restyle or delete it. Each change is an undoable edit record; annotations made before the last crop cannot be selected.
_Avoid_: Move tool, pointer

**Pixelate**:
An Annotator tool that blurs an area into blocks. It hides detail but is not redaction: pixelated text can sometimes be recovered.
_Avoid_: Blur, Mosaic

**Companion**:
The browser extension that captures supported page regions at native device resolution and writes PNG to the clipboard. Clip History ingestion requires the desktop listener; clipboard success alone does not acknowledge storage.
_Avoid_: Plugin, browser add-on, web scraper

**One-go render**:
Removed in 2.1. A Companion full-page method of 2.0 that asked the browser, through its debugging protocol, to render the page in tiles. It needed the debugger permission, which Chromium refuses as optional. Full pages use Scroll and stitch.
_Avoid_: CDP mode, debugger capture

**Scroll and stitch**:
The Companion's permission-free full-page method: the page is scrolled and visible frames are joined into one image.
_Avoid_: Engine B, stitching mode

**Trash**:
The soft-delete quarantine area retaining removed Clips for a configurable recovery window before permanent purging.
_Avoid_: Recycle bin, deleted items, archive

**Capture toast**:
The card that appears in the corner of the display after a capture: the picture, whether it was copied or only saved, Edit (Open for a PDF), Save as…, Open Library and Dismiss. Drag the picture to share it, or the title to move the card. It hides after a pause unless the pointer or focus is on it, and moves to whichever display the pointer is on. It replaced the Capture Pad in 2.0; its window keeps the `capture-pad` label.
_Avoid_: Pad, notification, popup

**Snip freeze**:
The native windows, one per display, that show the frozen desktop the moment a Screen snip is captured, until the snip overlay appears on top of them (ADR 0028).
_Avoid_: Splash, placeholder

**Quick crop**:
The Capture toast's Edit into a transient Annotator session, labelled Quick edit. It starts on Crop and includes all markup tools. Copy exports the pending selection with its annotations directly, Save creates a new image Clip, and Close discards only this transient session without affecting the original or regular-editor Draft.

**Area capture**:
A transient frozen view of the extended desktop, bounded to 32 megapixels. A selection can span displays; empty layout gaps appear black. Selecting an area and adding markup do not write the clipboard or create a Clip until Copy or Save. The Screen snip shortcut opens it; right-click Cancel, Escape, close and focus loss cancel it.

**PDF capture**:
A Companion capture encoded as bounded A4 image pages, stored as a file Clip through an explicit custom clipboard representation. The same clipboard item includes a standard PNG for image paste. It is not a selectable-text webpage printout.

**Draft**:
One bounded local recovery checkpoint for an unfinished Annotator session, distinct from a saved Clip. It expires after seven days and never silently replaces another image's unfinished edit.

**Capture result**:
The Companion's completed PNG retained for retrying clipboard copy or saving a file. The background copy expires after five minutes or when a replacement capture succeeds. A focused result tab retains its loaded PNG independently until closed, allowing clipboard retry and file saving.

**Quick monitor capture**:
A single-action image of the monitor under the pointer, ready to paste. Taskbar exclusion is enabled by default and can be turned off. Distinct from a region Snip or a browser Page Snip.
_Avoid_: Quick snip, full page capture

**Capture marker**:
The clipboard format `web application/x-snipynest-capture` that every Companion copy carries, holding a random capture ID. The desktop shows its toast for each marked copy, even when the picture matches an earlier one.
_Avoid_: tag, watermark

**Single-key mode**:
An opt-in Windows hotkey reservation for selected spare keys. Each assigned bare key triggers one SnipyNest action while the process runs; releasing the mode restores the keys. It does not remap keyboard firmware or record typed input.

**Desktop browser control**:
Removed in 2.1. The optional Companion Native Messaging connection of 1.6–2.0 that let desktop single keys start browser captures. SnipyNest removes its leftovers at start and on install.

**Quick Clipboard**:
The clipboard popup: a small window, opened by a shortcut at the text cursor, for finding a Clip and pasting it into the app where the user was working. It has its own window and stays loaded while hidden. The Library remains the full workspace.

**Paste Session**:
The temporary association between an open Quick Clipboard and its original destination, allowing one chosen Clip to be delivered once or left copied for manual paste.
