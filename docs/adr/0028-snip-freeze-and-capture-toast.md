# ADR 0028: Freeze the screen at once on Screen snip, and replace the Capture Pad with a toast

Date: 2026-12-08. Status: implemented on the redesign Phase 6 branch. The hotkey-to-freeze time on the owner's three displays is pending; see ../VERIFICATION.md.

## Context

Screen snip felt slow: 1–2 s from the shortcut to a usable overlay on the owner's three displays (1920 × 1080, 1080 × 1920 portrait and 1366 × 768). The desktop bounding box is 4366 × 1920, or 8.4 megapixels. Before the overlay showed, the snip did these steps in order:

1. capture the whole virtual desktop with GDI;
2. send the 33.5 MB BMP to the overlay's WebView;
3. decode it in the WebView and draw it onto a canvas;
4. lay out the editor, then ask Rust to show the window.

Nothing happened on screen until all of that was done.

Measured on that PC (release build, `live_desktop_capture_timing`):

- **The old capture,** BitBlt into a device bitmap and then GetDIBits, took 72–74 ms (median).
- **Capturing into a DIB section** (BitBlt straight into system memory, no GetDIBits pass) took 56–69 ms.
- **Capturing each display on its own thread** and assembling the frame took 58–67 ms. That isn't reliably faster: assembling an 8.4 MP frame costs what the parallel reads save.
- **Copying the frame for the IPC transfer** took about 5 ms.

So the capture is a minority of the delay. The rest is the WebView's transfer, decode, canvas copy and layout of a large frame, and the screen shows nothing until it has all finished.

The Capture Pad was a 216 × 112 always-on-top shelf with a rail of three buttons: Quick crop, History and Close. The approved design (plan v2 §3) replaces it with a corner toast that says what happened and offers Edit and Save as.

## Decision

**Snip freeze**

- As soon as the frame is captured, `snip_freeze.rs` covers each display with a plain native window and paints that display's part of the frame with `StretchDIBits`. The windows are topmost, have no taskbar entry and use no DWM transitions. The pointer is a crosshair.
- The snip overlay keeps loading underneath. When it shows, it lands on top of the freeze windows, which close 120 ms later. Escape on the freeze cancels the snip, and every end of a snip (cancel, copy, save, timeout) closes them.
- The windows use each display's physical pixels, so mixed scaling doesn't stretch them. A unit test paints into a memory DC and checks the pixel order, because `StretchDIBits` counts source rows from the bottom even for top-down bitmaps.
- `capture_frame` now uses a DIB section instead of GetDIBits.
- The `region-start` event carries the snapshot (id and display rectangles), which saves one IPC round trip.

**Capture toast**

- The `capture-pad` window keeps its label, timer, display-affinity exclusion and arrival logic, and becomes the toast: a 280 × 246 card in a 296 × 262 transparent window in the corner of the work area. It shows:
  - the picture, which you can drag out or click to edit;
  - "Copied to clipboard", "Saved to Library" or "PDF saved to Library", with the size;
  - Open Library and Dismiss;
  - **Edit** (Open for a PDF) and **Save as…**.
- `image_arrived` now takes a `copied` flag, and `pad-updated` carries it. It is false for a snip saved with Ctrl+S, for an editor PDF and for a capture the clipboard refused.
- **Save as** (`save_as.rs`, the command `save_clip_as`, granted only to the toast) opens the Windows Save dialog. An image saves as its stored PNG, as JPEG (quality 92) or as a PDF (`image_pdf`). A PDF capture saves as PDF. The original is never changed. If the typed extension is one of these, it decides the format; otherwise the extension of the chosen file type is added.
- The title row drags the toast, so moving it still works. The existing settings (when it shows, hide delay, hidden picture, show on closing the Library) are renamed for the toast.

**Not done in this phase**

- **Desktop Duplication (DXGI) capture.** It would take the `windows` crate with Direct3D 11. It also needs warm duplication objects per output, which must be recreated after display changes and fail on some hybrid-GPU and remote sessions. The freeze already hides most of the capture time. Revisit it if the owner's measured hotkey-to-freeze time is still over 100 ms.
- **Per-display WebView overlays, and selections handed between them.** The single overlay still spans the virtual desktop. The freeze windows are per display, but the selection tools are not yet.

## Consequences

- Something visible happens about one capture time (about 60 ms on the owner's desktop) after the shortcut, instead of after the whole WebView load. Until the overlay appears, clicks and drags on the freeze do nothing; only Escape works.
- During the overlay's load, the freeze briefly holds a second reference to the frame, but no extra copy.
- The toast's message line is short by design: the size, then one of "saving paused", "N new" or "in Library".
- The old Pad's Quick crop and History buttons are now the toast's Edit and Open Library buttons. The unread count shows as "N new".
