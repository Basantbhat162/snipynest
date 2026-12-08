# ADR 0024: Each window may call only its own commands

Date: 2026-12-08. Status: implemented on the redesign Phase 2 branch. The installed app has not been exercised window by window yet; see ../VERIFICATION.md.

## Context

One capability (`capabilities/default.json`) covered the main window, the Capture Pad and the snip overlay, and no app command manifest existed, so every window could call every command: the Pad could erase history or change settings. The release Content Security Policy still allowed the development server (`localhost:1420`).

## Decision

- `build.rs` declares every registered command in an app manifest, so each command has an `allow-<command>` permission.
- `capabilities/main.json`, `capture-pad.json` and `capture-overlay.json` grant each window only what its own interface calls, plus `core:default`. The main window keeps `core:window:allow-start-dragging`. `opener:default` is dropped: the interface never calls the opener plugin; Rust opens files directly.
- Commands no interface calls (`get_clip_by_id`, `toggle_sidebar`, `trash_clip`, `settle_capture_pad`, `show_capture_pad`, `capture_monitor`) are granted to no window. Rust still calls the functions directly.
- `tests/capabilities.test.mjs` follows each window's imports from its root component, collects the commands its code calls and requires each capability to grant exactly those. It also checks that the manifest matches the registered commands, that the Pad and overlay cannot reach destructive or settings commands, and that the release CSP has no development server.
- The release CSP drops `localhost:1420`; `devCsp` keeps it for `tauri dev`.

## Consequences

- A new command needs an entry in `build.rs` and in the capability of the window that calls it; the test names what is missing.
- A command called with a name built at run time would not be found by the test. Only `mutate("…")` in App.tsx does this, and the test reads it.
