# ADR 0038: Video editor and export

Date: 2026-12-10. Status: implemented on `feat/recording-editor` (2.2 plan, PR 4). Builds on ADR 0035 (recorder), ADR 0036 (video Clips) and ADR 0037.

## Context

The owner asked for a video editor that "does the basic things properly": trim, cut out the middle, crop and remove the sound, then save. Constraints:

- **The original is precious.** A recording can't be made again. Editing must never change it unless the person asks.
- **No new heavy parts.** SnipyNest runs all day; the editor may cost only while it is open, and an export only while it runs.
- **Exact cuts.** A cut that lands a second early or late (the nearest keyframe) is not "properly".
- **Same look and keys as the image editor**, so it feels like one app.

## Decision

- **Where.** The editor is a modal in the Library window (`VideoEditorModal`), like the image editor:
  - the same title bar, window sizes (inline, larger window, full screen) and close behaviour (the window asks before edits are lost);
  - opened by **Edit** on a recording in the Library (preview, row, menu, Ctrl+E), by **Edit** on the recording's Capture toast (`open_from_pad` with `videoId`), or after recording when **Open the editor after recording** is on (Settings, off by default);
  - no new window or WebView.
- **Playing.** The `<video>` element plays the file through the `snipy:video/<id>` route (ADR 0036). Space, K and the Play button play and pause; the arrows step one frame (Shift: 5 s); Home and End go to the ends of the result. Playing skips deleted parts and stops at the end of the result, so the preview plays like the saved video will.
- **The edit list** (`src/recording/edits.ts`): what to keep, never a changed file.
  - **Splits** at the playhead (S) divide the video into parts. **Delete** (Del) removes the part under the playhead, or brings a deleted part back.
  - **Trim** handles at both ends of the timeline (drag, or arrow keys: a frame, Shift a second).
  - **Crop** (C): the image editor's frame and handles, with Free, 16:9, 9:16, 1:1 and 4:3, kept even and at least 32 px a side.
  - **Remove sound** (M), only when the video has sound.
  - **Undo and Redo** (Ctrl+Z, Ctrl+Y) keep whole edit lists, up to 100 steps.
  - Rules: parts shorter than 0.1 s are left out, and the last kept part can't be deleted.
- **Timeline.** Pictures along the strip are drawn once by a hidden player stepping through the video, onto canvases that are never read. Deleted parts are hatched, trimmed ends dimmed, splits are white lines, the playhead is accented. The strip, both handles and the playhead are sliders with names and values for keyboards and screen readers.
- **Export** (`recording/export.rs`, `recording/editor.rs`), on a worker thread:
  - **Decode:** a Media Foundation source reader with the Direct3D device, so the graphics card decodes into NV12 textures. If the decoder hands back frames in memory, the export starts again with BGRA frames in memory uploaded to the GPU.
  - **Crop and size:** the same GPU video processor as recording cuts out the crop and scales it. Sizes: Original, or 1080p and 720p (the short side), offered only when smaller.
  - **Encode:** the recorder's H.264/AAC encoder (hardware when available), writing a normal MP4 at the High quality bit rate.
  - **Exact cuts:** each kept part is sought to its keyframe and decoded from there; a frame is kept when its middle is inside the part. Sound is cut to the same times sample by sample, and gaps are filled with silence so it stays in sync.
  - **Progress** goes to the Library ten times a second; **Cancel** stops the export and removes the half-written file. One export runs at a time.
  - **Saving:** the export is written to `.export-<id>.mp4` beside the original, then renamed. **Save as new** names it "Name (edited).mp4" (then "(edited 2)" and so on, never stacking the words) and adds a new video Clip. **Replace original** asks first, moves the original to the Recycle Bin and gives the edit its name and Clip. If Windows refuses either step, both files are kept and the person is told.
  - Leftover `.export-*.mp4` files (SnipyNest closed during an export) are removed at the next start, from the recordings folder.
- **Save frame** adds the picture at the playhead to the Library as an image, decoded at full size by Media Foundation.

## Consequences

- **Measured** (`measure_an_export`, release build, development PC with a hardware H.264 encoder, two runs): a one-minute 1080p30 video with sound, cut to 40 s in two parts and cropped to 1280 × 720, exported in 3.1 s (13× real time) using 83–85% of one core while it ran. With frames decoded in memory instead it took 23–24 s at 140–156%.
- **Re-encoding.** Every export is decoded and encoded again, so a little quality is lost each time. The plan's stream-copy shortcut for trims that fall on keyframes is not built: with a keyframe every second, few cuts would qualify, and exact cuts matter more.
- **Formats.** Exports read what Media Foundation reads. Browser recordings saved as WebM (PR 5) need Windows' VP9 support to export; this is unchecked.
- **Big files.** The timeline draws at most 16 pictures and the player loads the file in parts, so a long recording costs no more memory to open than a short one. Not measured on recordings longer than a minute.
- **No drafts.** Unsaved edits are lost when the editor closes (it asks first); unlike images, there is no draft to resume.
