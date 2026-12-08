# ADR 0017: Clip images load through the `snipy:` media protocol

Date: 2026-12-07. Status: implemented on the 2.0 development branch. Native acceptance is pending; see ../VERIFICATION.md.

## Context

The history list sent every row's stored 768-pixel preview as a base64 data URL inside `get_clips`, which came to several megabytes of JSON per page. Each mounted image card then asked again through `get_clip_preview`, one card at a time behind a global lock. The editor received the full original as one base64 string, which can reach about 85 MB. All of this was decoded on the WebView's main thread, and it duplicated work the browser engine already does well.

## Decision

A custom asynchronous URI scheme, `snipy`, serves Clip images to SnipyNest's own windows. On Windows they address it as `http://snipy.localhost/`.

- **`thumb/<clip id>?s=sm|md`** returns a bounded PNG preview of an image or PDF Clip.
  - `md` reuses the existing `<hash>.preview-v2.png` cache.
  - `sm` (160 px) is new, for Quick Clipboard rows.
  - Previews are generated once, written atomically beside the blob, and served concurrently afterwards. Generation is serialised to bound decode memory.
  - An image already within the bound is served as its original bytes, with no extra file.
  - A PDF Clip, or an image whose original is missing, serves the preview stored at capture time.
- **`full/<clip id>`** returns the stored original PNG of an image Clip. The editor loads it with `crossOrigin="anonymous"` so the canvas stays exportable. The response allows only SnipyNest's own page origins: `tauri.localhost`, plus the Vite dev server in debug builds.
- **Security boundaries.** Requests name a Clip ID, never a path. Malformed IDs, path separators, unknown routes, unknown sizes and non-GET methods fail with a bare status code. Text Clips and PDF bytes never resolve. Only the `main`, `capture-pad` and `capture-overlay` webviews are answered. The CSP adds only `http://snipy.localhost` to `img-src`.
- **Caching.** URLs carry the image hash (`v=`). Responses were first marked immutable; since ADR 0022's privacy work they are `no-store`, so a deleted clip's image is not kept in the WebView's disk cache. Images shown on the same page are still reused from memory.
- **Smaller IPC payloads.** `get_clips` no longer returns base64 previews or absolute blob paths. Internal Rust callers keep both.
- **Removed commands.** `get_clip_preview`, `get_quick_preview` and `get_clip_full_image` are gone.

## Consequences

- The WebView fetches and decodes images natively, lazily and off its main thread.
- History payloads shrink to metadata.
- Opening the editor no longer builds or parses a base64 string the size of the image.
- The drag picture and future surfaces can reuse the same URLs.
- One preview format per size is cached on disk. Deleting a blob removes every size.
