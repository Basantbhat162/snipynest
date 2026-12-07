# Copy Tool Domain Glossary

The ubiquitous language for Copy Tool (SnipyNest), establishing precise definitions for all domain concepts across planning, specifications, and code.

## Language

**Clip**:
An individual captured item (text, image, link, or file reference) along with its associated metadata, timestamp, source application, and hash.
_Avoid_: Snippet, clipboard item, record, entry

**Sidebar**:
The vertical desktop surface housing Clip history, categorization, search, and action triggers.
_Avoid_: Flyout, drawer, popup, floating window

**Window material**:
The backdrop behind the Sidebar: Mica (the Windows 11 blurred, tinted wallpaper) where supported, otherwise solid.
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

**Peek Mode**:
Window state where the Sidebar automatically dismisses when user focuses another application or clicks outside.
_Avoid_: Auto-hide, dismissible mode, ephemeral mode

**Pinned Mode**:
Window state where the Sidebar stays visible and anchored across external clicks and focus shifts.
_Avoid_: Always-on-top, sticky mode, persistent window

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

**Trash**:
The soft-delete quarantine area retaining removed Clips for a configurable recovery window before permanent purging.
_Avoid_: Recycle bin, deleted items, archive

**Capture Pad**:
The movable utility surface showing the latest capture and unread count. Click its image for Quick edit or its PDF for the default PDF app; the history control opens Sidebar. Drag the thumbnail to share, or the top edge to reposition. It follows the cursor monitor sampled when a capture reaches the clipboard, preserving manual placement on that monitor. It can dock beside the taskbar but is not an embedded taskbar widget.

In 1.6.0 it shows the latest image or PDF capture. Images have a Quick crop button; PDFs drag as files.

**Quick crop**:
The Capture Pad entry into a transient Annotator session, labelled Quick edit. It starts on Crop and includes all markup tools. Copy exports the pending selection with its annotations directly, Save creates a new image Clip, and Close discards only this transient session without affecting the original or regular-editor Draft.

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

**Single-key mode**:
An opt-in Windows hotkey reservation for selected spare keys. Each assigned bare key triggers one SnipyNest action while the process runs; releasing the mode restores the keys. It does not remap keyboard firmware or record typed input.

**Desktop browser control**:
The optional Companion Native Messaging connection to a per-user local helper. It routes capture actions to the focused, ready browser session using bounded Windows control messages; captured content continues through the clipboard bridge.

**Quick Clipboard**:
The clipboard popup: a small window, opened by a shortcut at the text cursor, for finding a Clip and pasting it into the app where the user was working. It has its own window and stays loaded while hidden. The detailed Sidebar remains the full workspace.

**Paste Session**:
The temporary association between an open Quick Clipboard and its original destination, allowing one chosen Clip to be delivered once or left copied for manual paste.
