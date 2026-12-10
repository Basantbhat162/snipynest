# ADR 0036: Recording controls and video clips

Date: 2026-12-10. Status: implemented on `feat/recording-ui` (2.2 plan, PR 2). The recorder itself is ADR 0035. Clicks and keys, the video editor and browser recording follow in later changes.

## Context

ADR 0035 added a recorder with no way to use it. The owner's choices (2026-12-09):

- recording starts from the snip screen, like the Snipping Tool's Snip | Record switch;
- mic and system sound are two switches;
- pause and resume;
- the file goes to `Videos\SnipyNest` and also appears in the Library.

Three things constrained the design:

- **Nothing may load while idle.** SnipyNest runs all day.
- **The toast window can't double as the recording bar.** The Capture toast (`capture-pad`) follows the pointer between displays and hides on a timer (ADR 0031). A recording bar must stay beside the recorded area for the whole recording.
- **Recordings are large and belong to the person.** Unlike images, they can't live in SnipyNest's blob store.

## Decision

### Starting

- **Snip | Record.** The snip screen (`capture-overlay`) gains a Snip | Record switch.
- **Record mode** reuses the crop selection of the area editor. It turns off the drawing tools and their keys, and Copy, Save and PDF.
  - **Without an area:** every display shows a prompt with **Full screen**, which selects that display. With more than one display, the prompt also has **Display**, a menu (amended below).
  - **With an area:** a Record bar sits by the area. It shows the size, the **Sound**, **Mic** and **Clicks** switches, **Start** (also Enter) and Close.
- **Same coordinates.** The area is chosen in the frozen frame's pixels, so the recorded area is exactly what was selected. Rust adds the desktop origin it stored with the frame (`Session.origin`).
- **One display.** The area is cut to the display that holds its centre, in even pixels (`src/recording/area.ts`). The recorder picks the same display.
- **Shortcut.** An optional **Record screen** shortcut (unset by default, ID 803, `record_key.rs`) opens the snip screen in Record mode. The `record` single key and the tray's **Record screen** do the same. While recording, all three stop it, and the tray item reads **Stop recording**.
- **Remembered sound.** The sound switches are remembered from the last Start (`recordSystemAudio`, `recordMic`).

### Amendment: the Record bar's layout and the Display menu (2026-12-10, `feat/record-bar-displays`)

The owner said the Start button "looks very weird". `.annotator .region-record-bar > button { padding: 0 }` outranked the Start button's own padding, so its label touched the edge and was cut. The bar also had a fixed 440 px width, icon-only switches whose state was a pale tint, and a disabled Start that faded a red block to 40%.

- **Sizing.** The bar is as wide as its contents (`width: max-content`). It measures itself in a layout effect before the first paint and is placed with that width, so it neither jumps nor cuts a label at any text size. `RECORD_BAR.width` is only the first guess.
- **Controls.** Everything is 30 px tall with the same corners. The switches show an icon and a short label (**Sound**, **Mic**, **Clicks**). When on, they have an accent fill, an accent border and the "on" icon; when off, muted text and the crossed icon, so the state doesn't rest on colour alone. **Start** matches the recording bar's **Stop**. When the area is too small, Start is plain muted text in a frame, with the reason in its tooltip.
- **Display menu.** With more than one display, each Record prompt has **Display**, a menu button next to **Full screen** (Full screen stays one click).
  - It lists every display left to right with its number, a name and its real size. The name is **Main** for the Windows main display; the others are named by where they sit from it (**Left**, **Right 2**, **Above**). The display the prompt is on is marked "this display" and has focus.
  - A small map shows the arrangement. The display a row names is outlined on the frozen screen while the row is pointed at or focused.
  - Keys: arrows, Home and End move; 1–9 choose by number; A chooses All displays; Enter chooses; Escape or Tab closes only the menu and returns focus to Display.
  - Choosing a row selects that whole display and shows the Record bar, so the sound switches are seen before Start.
  - **All displays** is listed only when the host says recording every display together is available (`record.allDisplays`). The recorder captures one display for now, so it is off in the app and shown only in the UI harness (`?surface=record&displays=3`).
  - To name the main display, the snip screen's snapshot now carries `main`, the main display's corner in frame pixels (Windows puts it at 0,0 of the desktop).

### Amendment: one prompt on every display, Windows display numbers, the right-click menu (2026-12-10, `feat/record-bar-displays`)

The owner tried the first version on three displays (main `\\.\DISPLAY2` 1920 × 1080, portrait `DISPLAY3` on its left, `DISPLAY1` 1366 × 768 on its right) and reported that choosing a display "glitched" the main display, which "moved a little to the left"; that "3" was not the display they meant; that Snip mode showed its prompt on one display only; and that the prompt bar and the right-click menu looked unfinished.

- **The shift (cause measured live).** Choosing a whole display at the desktop's edge puts the selection's handles past the edge, so the stage (`overflow: auto`) grew a scroll bar. The scroll bar narrowed the stage, the frozen desktop was rescaled to fit (4366 → 4356 px wide, 12 px offset), and every display's picture moved. The stage now never scrolls while the frozen desktop is shown at its real size (`.annotator-stage.is-fixed`, `overflow: hidden`), and the menu focuses rows with `preventScroll`.
- **Numbers.** The menu numbered displays left to right, so "3" was the right display while Windows calls the left one 3. The snapshot now carries `numbers`: each display's Windows number, read from its device name (`\\.\DISPLAYn`, `GetMonitorInfoW`). The menu lists displays by that number and keys 1–9 use it. If Windows gives no number or two displays the same one, it falls back to left to right.
- **One prompt per display in both modes.** Snip mode now shows the prompt on every display too, with **Full screen** and **Display**, which select that display for a snip. The prompt uses the Record bar's sizes: 40 px tall, 30 px controls, separators, the hint "Drag to choose an area" (or "…what to record") in muted text, and no key caps. On a display under 600 px wide the hint is dropped so no button is cut.
- **Right-click menu.** Windows 11 rows: an icon column, the label, the shortcut on the right, 32 px rows, a line before **Cancel capture**. It adds **Snip this display** (or **Record this display**) for the display under the pointer and **Switch to Record** (or **Snip**). Arrows, Home and End move; Escape and Tab close only the menu; focus starts on the first usable row.

### While recording

`recording/session.rs` owns the one recording. Its phases are countdown, starting, recording and stopping.

- **Countdown.** It runs on its own thread (3, 2, 1, on by default). Without it, the recorder waits 200 ms so the closing snip screen isn't the first frame.
- **Recording bar.** A dedicated WebView window (`recording-bar`) shows the timer, Pause/Resume, Stop, the sound switches and Discard (which asks first).
  - **Lifetime:** made at Start and destroyed at Stop, so no WebView stays loaded while idle.
  - **Placement:** under the area, else above it, else at the top of its display.
  - **Capture:** it is a tool window and is excluded from capture (`WDA_EXCLUDEFROMCAPTURE`).
  - **Status:** it reads status once a second and on each change event. Sound-source failures have no event, so the slow poll catches them.
- **Frame.** A 2 px red frame marks the area: four native click-through windows outside the area, or inside it at a display edge (`recording/border.rs`). They are excluded from capture.
- **Commands.** Only the recording bar may pause, stop, discard or change sound. Only the snip screen may start a recording, with its own session ID. Each window's capability grants exactly these commands (ADR 0024).
- **Quitting.** Quit from the tray finishes and keeps a running recording first. A crash leaves the working file, which ADR 0035's recovery finishes and adds at the next start, 8 s after launch, as "Recovered recording".

### Saved recordings: the `video` clip type

- **Database.** Migration 4 adds `media_path` (the file) and `duration_ms` to `clips`, and an index on `media_path`.
  - **Poster:** the poster frame becomes the stored thumbnail (384 px PNG).
  - **Dedup:** the hash is SHA-256 of the path, size and length, so adding the same file again brings its clip to the top instead of duplicating it.
- **Where videos show.**
  - **Library:** a **Videos** section, also counted under captures, with the length on tiles. The preview has a `<video>` player with `preload="none"`, so nothing loads until Play, plus Show in folder and Copy.
  - **Capture toast:** "Recording saved", with the length and size, Play, Show in folder, Save a copy and Trash.
  - **Not shown in:** Quick Clipboard, which pastes, and has nothing to paste for a video.
- **Playback.** `snipy:video/<id>` serves the file in parts with HTTP ranges: at most 4 MiB a request, 206 and 416 as HTTP defines them. It serves the Library window only. The CSP allows `media-src http://snipy.localhost`.
- **Files.**
  - **Drag, Copy (CF_HDROP), Open and Save a copy** use the original file. It is never staged, because it can be gigabytes and drags only ever copy.
  - **Show in folder** selects the file in File Explorer.
  - **Trash** keeps the file.
  - **Deleting for good** moves the file to the **Windows Recycle Bin** (`storage/recycle.rs`, `SHFileOperationW` with undo, local drives only). This covers Delete for good, Empty Trash, Trash expiry and Erase all, and only when no other clip names the same file. Recordings live in the person's own Videos folder, so they are never shredded.
- **Settings → Capture → Screen recording:** the shortcut, frame rate (30/60), quality (Standard/High), folder (empty is `Videos\SnipyNest`), and the countdown.

## Consequences

- **Idle cost.** While idle, recording costs one sleeping hotkey thread. The recording bar, frame windows, recorder and sound threads exist only while a recording runs.
- **Moved files.** A recording moved or deleted outside SnipyNest leaves its clip without a file. The preview says "The video file was moved or deleted", and Copy, Play and Show in folder report it.
- **Browser recordings** (PR 5) will arrive as video clips through the same type. The Downloads watcher planned for this change moved to that PR, where the files come from.
- **Spanning displays.** The recording bar and frame follow the area's display. An area spanning displays is cut to one, as ADR 0035 requires.
