# ADR 0018: Versioned schema migrations for clips.db

Date: 2026-12-07. Status: implemented on the 2.0 development branch.

## Context

The schema was created with `CREATE … IF NOT EXISTS` only. There was no way to tell which shape a database had, so any change to an existing table (a column, an index rebuild, a search-index backfill) could not be applied safely. An older build opening a newer database would also run against a shape it did not understand. A database failure at startup panicked; release builds abort without output, so SnipyNest silently failed to start.

## Decision

- **Version number.** The schema version is SQLite's `PRAGMA user_version`. `storage/migrations.rs` holds an ordered list of steps, where step `n` upgrades version `n − 1` to `n`.
- **One transaction per step.** Each step and its version bump commit together, so a failed step leaves the previous version intact.
- **Baseline step.** Step 1 is the 1.x schema as `IF NOT EXISTS` statements. 1.x databases report version 0 and are adopted unchanged.
- **Backup before upgrading.** Before upgrading a database that already holds history, a consistent copy is written beside it with `VACUUM INTO`, named `clips.db.before-v<N>.bak`. This includes 1.x databases at version 0, because step 2 changes their schema. Fresh databases need no copy.
- **Search index (step 2).** A contentless FTS5 trigram index, `clips_search`, is keyed by a stable `clips.search_key` column, because `VACUUM` may renumber the implicit rowid. Triggers keep the index in sync. It replaces the unused `clips_fts` word index, which stored a second copy of all text.
- **Pictures of saved PDFs (step 3, 2.1.0).** `pdf_pictures` maps the normalized PNG hash of the picture that came with a Companion PDF to the PDF's hash. When another app copies that picture again (a terminal re-copies a pasted picture as a bitmap), `insert_image` brings the PDF clip to the top instead of saving the picture as a second clip.
- **Newer databases are refused.** A database newer than the build is refused unchanged, with a message telling the person to install the newer SnipyNest.
- **Startup errors are shown.** Startup database errors appear in a native error dialog, and the app then exits. Data is not touched.
- **Rules for new steps.** Steps are append-only and additive where possible. Data paths and legacy identifiers are unchanged.

## Consequences

Later 2.0 work, such as search over the existing FTS table and new preview metadata, can change the schema with a recoverable path. A downgrade after a schema change shows a clear message instead of corrupting history or crashing silently.
