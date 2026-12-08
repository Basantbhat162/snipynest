# ADR 0020: Annotations are edited through undoable edit records

Date: 2026-12-07. Status: implemented on the 2.0 development branch. Pointer, pen and touch acceptance on real devices is pending; see ../VERIFICATION.md.

## Context

The editor replays a list of actions over a baseline canvas. Once drawn, an annotation could only be undone, not moved, restyled or removed, so fixing one early arrow meant undoing everything after it. The design has to keep editing memory bounded (ADR 0005), keep the original image intact, and keep undo, redo and draft recovery working.

## Decision

- **Edits happen in place.** An annotation keeps its place in the history. A move, restyle or delete replaces it where it is, which keeps its stacking order and keeps it in the same coordinate space if crops follow it.
- **Each change appends an `edit` record** holding the before and after states. Undo puts back `before` and redo puts back `after`; both redraw from the baseline. Edit records draw nothing.
- **Deletes leave a hidden placeholder**, so later indices and edit records stay valid. Hidden steps do not count toward the next step number.
- **Indices are absolute.** Edit records count positions across actions that the undo limit merged into the baseline. If an edit's target was merged, that edit can no longer be reverted; this is a deliberate limit of the bounded history. Drafts store the merge offset.
- **Only annotations after the last crop can be selected.** Earlier ones live in pre-crop coordinates.
- **Hit testing is a pure module** (`src/annotation/hit-test.ts`). Strokes are hit by distance to the stroke and shapes, labels and steps by their area, with a reach of about 6 screen pixels.
- **The selection outline and drag preview exist only on the preview canvas.** Exported pixels never include them.

## Consequences

- Moving, recolouring, changing the stroke, nudging and deleting are each one undo step, and drafts restore them.
- Pixelate and Redact regions that are moved are recomputed from the pixels under their new place on the next redraw.
- Each edit is a full redraw from the baseline. That is acceptable within the 256-action and 4 MiB limits, but a very long history makes edits slower than drawing.
