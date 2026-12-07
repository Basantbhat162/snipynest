# ADR 0021: Screen snip copies from captured pixels, and drag renders bitmaps lazily

Date: 2026-12-07. Status: implemented on the 2.0 development branch. Timings on real hardware and drops into each target app are pending; see ../VERIFICATION.md.

## Context

Copying a Screen snip ran four steps before the overlay closed:

1. encode PNG;
2. decode the PNG again;
3. build a DIBV5;
4. encode a BMP.

The overlay itself waited a fixed 40 ms. Dragging a Clip decoded the full image to BGRA before `DoDragDrop` could start, copied the whole payload on every `GetData`, showed no drag image, and cleaned up old sessions on the drag path. Both actions felt slow.

## Decision

- **Snip copy:**
  - The overlay closes first, and ending the session settles any race with Escape.
  - PNG (with fast compression), `CF_DIBV5` and `CF_DIB` are then built from the same cropped BGRA rows, with no decode round trip.
  - When a SnipyNest window was showing, capture waits for the compositor (`DwmFlush`) instead of a fixed sleep. Otherwise it does not wait.
  - The overlay position and size are set only when they change.
- **Drag:**
  - The data object holds the PNG and renders `CF_DIBV5` only when a drop target asks for a bitmap, caching the result in a `OnceLock`.
  - Shared payloads are reference-counted, not copied per request.
  - `SetData` accepts targets' HGLOBAL formats up to 16 MiB.
  - `IDragSourceHelper` shows the 160 px thumbnail under the pointer.
  - Session cleanup runs on a background thread after the drag.

## Consequences

- The overlay disappears as soon as Copy is chosen, and the clipboard holds the same pixels in every format.
- A drag starts without decoding the image. Targets that only want a file or PNG never pay for a bitmap.
- The clipboard copy's PNG is larger than a maximum-compression encode. The archive keeps its own encode.
- `DwmFlush` depends on the compositor; if it fails, the capture proceeds without waiting.
