# ADR 0023: Deleting a clip removes its bytes, not only its row

Date: 2026-12-08. Status: implemented on the redesign Phase 2 branch.

## Context

Deleting a clip removed its database row and image file. The text stayed readable in free database pages, in the write-ahead log and in the search index until SQLite reused the space. Image files were unlinked, not overwritten. The WebView kept clip images in its disk cache for a year. Upgrade backups (`clips.db.before-vN.bak`) and dragged files (24 hours) lingered.

## Decision

- The database runs with `PRAGMA secure_delete = ON`, the FTS5 search index with its `secure-delete` option, and incremental auto-vacuum. Older files are rebuilt once with `VACUUM` at the first start that switches the mode.
- After a permanent delete, emptying Trash, the Trash clean-up and clearing window titles, the app runs `incremental_vacuum` and `wal_checkpoint(TRUNCATE)`.
- Image originals, previews and PDFs are overwritten with zeros, renamed and then deleted (`storage/erase.rs`).
- `snipy:` image responses are `no-store` (amends ADR 0017).
- An upgrade backup is kept for one run and shredded at the next start that needs no upgrade.
- Dragged files are shredded five minutes after the drop (the target may still read them). A cancelled drag is shredded at once, and every staged session is shredded at start-up.

## Consequences

- Deletes do slightly more work (overwrite and checkpoint). The one-time `VACUUM` lengthens the first start after the update.
- On SSDs and copy-on-write storage the drive may keep old blocks until it reuses them; overwriting cannot reach them. Encryption at rest (plan Phase 9) closes that gap.
- Images are fetched again from the local protocol after a reload instead of from the disk cache.
