# SnipyNest architecture map

A navigation guide to the source as of 2.0.0. Source code and docs/VERIFICATION.md remain authoritative; ADRs in docs/adr/ explain why each part works the way it does. Update this map when modules, windows, commands or data paths change.

## Processes and windows

One Rust process (`omnicopy.exe`, legacy name kept on purpose) owns everything.

| WebView label | Created | React root (`src/main.tsx`) | Purpose |
| --- | --- | --- | --- |
| `main` | `tauri.conf.json`, hidden | `MainWorkspace` → `Library` | The Library: the side panel (borderless, docked to a display edge, hides on focus loss unless kept open, optional appbar strip; `window/panel.rs`, ADR 0029) or a normal decorated window with sections, the clip list or grid, a preview pane, Settings, the Annotator and the video editor (both inline/window/fullscreen). Window placement and saved bounds in `window/library.rs` (ADR 0027). |
| `clipboard` | `tauri.conf.json`, hidden, loads `clipboard.html` | `src/clipboard/main.tsx` → `ClipboardPopup` | The clipboard popup (Quick Clipboard). Stays loaded while hidden; Rust moves it to the text cursor and shows it (ADR 0026). |
| `capture-overlay` | `tauri.conf.json`, hidden | `RegionCapture` → `AnnotatorModal` (`regionCapture`) | Screen snip over the whole virtual desktop. Native snip-freeze windows (`snip_freeze.rs`, one per display) show the captured frame until it appears (ADR 0028). Its Snip \| Record switch chooses the area of a screen recording (ADR 0036). |
| `recording-bar` | `recording::session`, at Start; destroyed at Stop | `RecordingBar` | The recording bar: timer, Pause, Stop, sound switches, Discard. Tool window excluded from capture, beside the recorded area (ADR 0036). |
| `capture-pad` | `window::ensure_pad`, lazily | `CaptureToast` | The Capture toast: latest image, PDF or recording, copied or saved, Edit/Open, Save as (`save_as.rs`), Open Library, dismiss, drag-out. Excluded from capture via display affinity (ADR 0028). Subclassed so it never paints a caption, and moved to the pointer's display while visible (ADR 0031). |

The window label, not the URL, selects the React surface in `index.html`; the clipboard popup has its own page. The Library is a normal window with a taskbar button. Utility windows are tool windows (no taskbar button), always on top, with DWM transitions disabled (`window/motion.rs`).

## Startup (`src-tauri/src/lib.rs::run`)

1. Native host check → single-instance mutex `Local\com.omnicopy.app` (`lifecycle.rs`).
2. Data directory: `ProjectDirs("com","omnicopy","OmniCopy").data_dir()` (debug builds may override with `OMNICOPY_DATA_DIR`). Contains `clips.db`, `blobs/`, `drops/`, `pad-position.json`. A `browser-control/` folder left by 2.0 is removed by `legacy_cleanup.rs`.
3. Open SQLite, load and validate Preferences (fallback to defaults without pruning Trash), prune old Trash, clean old drop sessions.
4. Start the ingestion worker thread, the clipboard listener, the single-key service and the Quick Clipboard key service.
5. Build Tauri: plugin opener, managed state (`AppState`, `region_capture::RegionState`, `quick_clipboard::State`), tray menu, window events, IPC handlers.

## Threads and their ownership

| Thread | Owner module | Work |
| --- | --- | --- |
| Tauri UI thread | Tauri | All native window operations (`run_on_main_thread`), OLE drag loop, folder picker, move loop. |
| Clipboard listener | `clipboard/listener.rs` | Message-only window: `WM_CLIPBOARDUPDATE`, 500 ms recovery timer, power/display recovery, global hotkeys IDs 1–4. |
| Clipboard reader | `clipboard/listener.rs` | One-slot channel; `SequenceGate` (`clipboard/arrival.rs`) coalesces and bounds retries; reads a snapshot via `clipboard/win32.rs`. |
| Ingestion worker | `lib.rs` | Bounded queue (8 items, 64 MiB pending): classify, insert into SQLite/blobs, emit `new-clip`, trigger the Capture toast and sound. |
| Single-key service | `keyboard.rs` | `RegisterHotKey` for bare spare keys (IDs 100+), token-scoped recording suspension. |
| Quick keys service | `quick_keys.rs` + `win_v.rs` | Quick Clipboard hotkey (ID 801) and the opt-in low-level Win+V chord hook. |
| Record key service | `record_key.rs` | The optional Record screen hotkey (ID 803); registers nothing while unset. |
| Recording start | `recording::session` | Exists from Start to the first frame: the 3-2-1 countdown, then `Recorder::start`. Stop and Discard finish the file on a short-lived thread; recovery of crashed recordings runs once, 8 s after launch. |
| Appearance | `window/appearance.rs`, `src/lib/appearance.ts` | Reads the Windows accent (registry), applies Mica to `main` only on build 22000+ with transparency on, and matches the native window theme. The frontend contrast-adjusts the accent into CSS tokens (`src/styles/tokens.css`). |
| Toast timer | `window/pad_timer.rs` | Blocking timer for Capture toast auto-hide and deferred arrivals; generation counters drop stale callbacks. |
| Toast follower | `window::follow_pointer` (`surfaces.rs`) | Polls the pointer every 200 ms while the toast is visible and moves the toast to the pointer's display, keeping its corner (ADR 0031). |
| Region archive worker | `region_capture.rs` | Bounded (2 jobs, 64 MiB) history save after a Screen snip copy. |
| Recorder | `recording/recorder.rs` | Exists only while recording, above normal priority: newest display picture, GPU cut and convert, constant-rate frames, sound writes, disk check (ADR 0035). |
| Recording input | `recording/input.rs` | Exists only while recording with Clicks and keys on: low-level mouse and keyboard hooks that update a small in-memory state (ADR 0037). |
| Video export | `recording/editor.rs` → `export.rs` | Exists only while the video editor saves: one blocking-pool thread decodes, cuts and encodes, reports progress ten times a second and stops on Cancel (ADR 0038). |
| Browser recordings | `recording/downloads.rs` | While **Add browser recordings to the Library** is on: waits on `Downloads\SnipyNest` with `ReadDirectoryChangesW` (asleep until a change), copies browser MP4s into normal MP4s and adds them as video Clips (ADR 0039). |
| Recording sound | `recording/audio.rs` | One thread per sound source that is switched on (system loopback, microphone), MMCSS "Audio", polls WASAPI every 10 ms. |
| Tokio blocking pool | `commands.rs` etc. | DB queries, clipboard writes, image decode/encode, staging. |

## Global shortcuts

| Source | ID / key | Default | Action |
| --- | --- | --- | --- |
| Listener | 1 | Ctrl+Shift+S | Screen snip (`region_capture::start`) |
| Listener | 2 | Ctrl+Shift+V | Show the Library, or hide it when it is in front |
| Listener | 3 | Alt+Shift+V | Fallback Library toggle (only if not reassigned) |
| Listener | 4 | Ctrl+Alt+S | Quick monitor capture (`screen_capture::capture_monitor`) |
| Quick keys | 801 | Ctrl+Alt+V | Toggle Quick Clipboard |
| Quick keys | hook | Win+V (opt-in) | Toggle Quick Clipboard |
| Single keys | 100+ | none | Snip, snapshot, history, browser visible/full/PDF |
| Companion | browser commands | Alt+Shift+S / L / P | Visible PNG / full PNG / full PDF+PNG |

Shortcut syntax is `Ctrl|Alt|Shift + one letter or digit` and must include Ctrl or Alt (`listener::parse_shortcut`). Preferences validation keeps the four app shortcuts distinct.

## Rust modules (`src-tauri/src`)

| Module | Responsibility |
| --- | --- |
| `lib.rs` | Startup wiring, ingestion worker, text classification (link/code/text), tray, window-event policy (close hides the Library), IPC registration. |
| `commands.rs` | Most IPC commands: history queries, pin/Trash/restore/delete, copy, batch Trash/Undo, editor save/PDF, native drag, export, preferences update with rollback, Library hide and count (`hide_library`, `count_clips`). |
| `clipboard/` | `listener` (window, hotkeys, recovery), `win32` (read priority: Companion PDF → document text (non-blank text when a `Csv`/`Biff`/`XML Spreadsheet`/`Rich Text Format` marker is present, so Excel and OneNote copies stay text) → PNG → DIB → Unicode text; writers for text, PNG+DIBV5+DIB, CF_HDROP; exclusion markers; own-write marker), `arrival` (sequence gate, restored-image feedback suppression), `dib` (packed DIB decode), `classify` (link / code / text decision from several independent signals), `pdf` (Chromium custom-format bridge validation). |
| `storage/` | `migrations` (ordered `user_version` schema steps with pre-upgrade backup, ADR 0018), `db` (inserts with dedup and image aliases, queries, Trash, stats, preferences; `search_condition` is the one search rule for history, Quick Clipboard and "Trash all matching", using the trigram index `clips_search` for 3+ characters), `blob` (content-addressed normalized RGBA PNG, PDFs, cached 160/768px previews, decode limits), `batch` (snapshot Trash/Undo tokens), `selection` (full text for Copy text), `quick` (Quick Clipboard metadata query), `model` (Clip, ClipFilter, StorageStats), `recycle` (a deleted recording's file to the Windows Recycle Bin, ADR 0036). Recordings are `video` Clips whose file stays where it was saved (`media_path`). |
| `drag_drop/` | `stager` (independent copies under `drops/<session>`, export to folder), `native` (hand-written OLE `IDataObject`/`IDropSource`, folder picker). |
| `window/` | `surfaces` (Pad lifecycle, drag presentation, editor modes, history-close Pad, resume recovery), `position` (monitor work area, DPI, Pad placement), `movement` (native move loop guard), `pad_timer`, `motion` (DWM transitions off). |
| `media.rs` | `snipy:` protocol serving Clip previews (`thumb/<id>`) and originals (`full/<id>`) to SnipyNest windows by Clip ID only (ADR 0017), and recordings in HTTP ranges (`video/<id>`, Library only, ADR 0036). |
| `perf.rs` | Opt-in latency marks written only when `SNIPYNEST_PERF_LOG` is set; see docs/PERFORMANCE.md. |
| `region_capture.rs` | Screen snip session: virtual-desktop frame, binary BMP transport to the overlay, native crop copy, archive queue, 15 s orphan timeout. |
| `screen_capture.rs` | GDI capture, 32 MP bound, virtual desktop/monitor geometry, taskbar trimming, quick monitor capture, global `CaptureGuard`. |
| `recording/` | Screen recorder (ADR 0035): `plan` (region, sizes, bit rate, file names), `clock` (pause-aware media time, frame grid), `mixer` (two sound sources summed and limited), `capture` (Windows.Graphics.Capture), `d3d` (device, GPU cut/scale/NV12), `encode` (Media Foundation H.264/AAC into fragmented MP4, copy to MP4), `audio` (WASAPI), `recorder` (`Recorder`, crash `recover`), `session` (the one recording: countdown, recording bar, Stop to video Clip, commands; ADR 0036), `border` (the red frame around the area), `input` (which presses to show, and the hooks) and `highlight` (Direct2D drawing of rings and key labels into frames; ADR 0037), `downloads` (the Downloads\SnipyNest watcher for browser recordings, ADR 0039), `edit` (the video editor's edit list checked into an export plan, edited file names), `export` (decode, GPU crop and scale, encode, exact cuts) and `editor` (export, cancel, save frame and open-the-editor commands; ADR 0038). |
| `quick_clipboard.rs` | Clipboard popup session (destination window, caret placement, show/hide of the `clipboard` window, hand-off to `main`), paste flow with focus/clipboard guards. |
| `paste.rs` | `Destination` identity and the single guarded Ctrl+V dispatch (`dispatch_once`). |
| `win_v.rs`, `quick_keys.rs` | Win+V chord state machine and hook; Quick Clipboard hotkey thread. |
| `keyboard.rs` | Spare-key bindings, validation, registration, recording. |
| `legacy_cleanup.rs` | Removes what 2.0's browser-key connection left: current-user Chrome/Edge/Brave Native Messaging registrations that point at our own `host.json`, and only the files SnipyNest generated. Runs once in the background 8 s after start; the installer hooks do the same. |
| `preferences.rs` | Preferences schema/defaults/legacy migration/validation; per-user Run key. |
| `image_pdf.rs` | Lossless A4 PDF from a PNG (Flate RGB strips). |
| `sound.rs` | Bundled WAV playback with volume scaling. |
| `lifecycle.rs` | Single-instance mutex and second-launch activation. |

## Frontend (`src`)

- `main.tsx` chooses the surface by window label. `extension/theme.js` is shared by desktop and Companion.
- `components/MainWorkspace.tsx` renders `library/Library.tsx`.
- `library/Library.tsx` owns the Library: sections, header count (`count_clips`), search, an endless virtual list or grid (`lib/history.ts` controller, 100 rows per load, bounded refresh; `@tanstack/react-virtual`), selection (`lib/selection.ts`), reveal-in-Library, the preview pane, notices, dialogs, batch Trash with Undo, drag and export. `library/model.ts` holds the pure parts (section counts, day groups, list and grid items, the `libraryKey` key map). `library/Settings.tsx` draws the Settings pages (General, Clipboard, Privacy, Capture, Shortcuts, Storage, About) with `KeyboardSettings`, `PasteSettings` and `ThemeChoice`; `lib/shortcuts.ts` mirrors the native shortcut parser for checks while typing. `lib/clipText.ts` holds clip text helpers and icon code points shared with the popup.
- `VideoEditorModal.tsx` is the video editor (ADR 0038): it plays the recording, keeps the edit list (`recording/edits.ts`: splits, deleted parts, trim, crop, sound, undo history) and asks the native side to export it. It reuses the image editor's `AnnotatorHeader`, `CropOverlay`, `SelectionDim` and `Feedback`; its timeline is `components/video/Timeline.tsx`.
- `AnnotatorModal.tsx` is the single image editor implementation: existing images, the toast's Quick edit (`quickCrop`) and Screen snip (`regionCapture`, compact `RegionToolbar`). It owns state, gestures, keyboard and export. Its hook-free parts are in `components/annotator/`: `model` (tools, palette, hints), `AnnotatorHeader` (title bar), `QuickBar` (the toolbar, its More menu and the colour and size popover), `Feedback` (the hint and zoom in the bar under the image), `CropOverlay`, `CropActions` (the crop bar, in the same bar) and `Dialogs`. Text labels are typed in place in a textarea over the canvas. Model in `annotation/document.ts` (baseline + bounded undo, in-place `edit` records for the Select tool per ADR 0020, off-thread PNG encoding), hit testing in `annotation/hit-test.ts`, remembered colour, stroke and opening drawing tool in `annotation/markup-style.ts`, display-scale handling in `lib/pixelRatio.ts`, the Screen snip magnifier in `annotator/Loupe.tsx`, crop math in `annotation/crop.ts`, geometry, drafts (IndexedDB, 64 MiB, 7 days) and region toolbar layout.
- `lib/quickClipboard.ts` serializes Quick Clipboard queries (40 per page, 200 cap); `clipboard/model.ts` holds the popup's state, actions and key map, and `clipboard/Popup.tsx` draws it; `lib/dragGesture.ts` and `useNativeDrag.ts` separate click from native drag; `media.ts` builds `snipy:` image URLs, rendered by `components/ClipThumb.tsx`.
- Styling: `src/styles/tokens.css` holds every colour, radius, elevation and motion token; `App.css` defines the shared Windows 11 control classes; each surface has its own sheet. `extension/popup.css` mirrors the tokens for the Companion (ADR 0019, checked by `tests/contrast.test.mjs`).

## Companion (`extension`)

MV3 service worker `background.js` wires commands and messages to `capture-core.mjs` (cancellable capture controller and limits). Full pages are scrolled and stitched through `captureVisibleTab`; the one-go render of 2.0 is removed (ADR 0032). Each page step runs through `inject` with a time limit. `offscreen.js` stitches frames, encodes the PNG (and PDF) and tries the clipboard. One place copies each capture (`deliver` in `background.js`): the focused popup, else the focused captured page through `clipboard-delivery.mjs` (parts of at most 8 MiB of base64 staged in the isolated world, then one `navigator.clipboard.write`), else a PNG badge and a copy by the next popup within 2 minutes. Every copy carries the capture marker `web application/x-snipynest-capture`; the desktop reads it from Chromium's "Web Custom Format Map" (`clipboard::pdf::capture_marker`) and always shows the toast for it.

Tab recording (ADR 0039): `record-control.mjs` in the worker asks for a `tabCapture` stream ID, starts `tab-recorder.mjs` in the offscreen document (MediaRecorder, 1-second parts), runs the auto-scroll from `page-record.mjs` in the page, and saves the file with `downloads.download` to `SnipyNest/` in the download folder. `recording-plan.mjs` holds the file type, size, bit rate, name and limits. The worker keeps only which tab is recorded (session storage); the offscreen document holds the recording.

## Key flows

- **Command permissions**: `build.rs` lists every app command; `capabilities/<window>.json` grants each window (main, capture-pad, capture-overlay, clipboard, recording-bar) only the commands its interface calls (ADR 0024, checked by tests/capabilities.test.mjs).
- **Clipboard ingestion**: listener signal → reader snapshot (exclusion markers, `CanIncludeInClipboardHistory`, sequence check) → bounded queue → privacy check (`privacy::check`: ignore next copy, ignored apps and title words, secret detection; a skip emits `clip-skipped` with a reason only, ADR 0022) → `insert_pdf`/`insert_text`/`insert_image` (window titles dropped unless `saveWindowTitles`) (dedup bumps `created_at`) → `new-clip` → Pad arrival and sound for image/file only, unless the arrival cache marks it as a restore. Own writes carry `Clipboard Viewer Ignore` and are not re-ingested.
- **Screen snip**: hotkey → `region_capture::start` hides surfaces, waits 40 ms, GDI-captures the virtual desktop → `region-start` → overlay fetches BMP bytes → decode → `show_region_capture`. Copy: unannotated selections crop natively; annotated ones send a PNG. Clipboard success closes the overlay, then history archiving runs on its worker. Escape, close, focus loss and right-click Cancel call `cancel`.
- **Quick Clipboard**: hotkey → record foreground `Destination` → move the hidden `clipboard` window to the caret (or pointer), show and focus it, emit `clipboard-opened` → choose a Clip → `paste_quick_clip` copies only while the popup is active and foreground, waits for keys to be released, dismisses, restores focus, then sends one Ctrl+V if destination, foreground, modifiers and clipboard sequence still match. Any failure leaves the Clip copied and reopens a copy-only session with the message.
- **Native drag**: `start_native_drag` stages independent files or full text, runs `DoDragDrop` on the UI thread inside `DragPresentation` (fade/hide surfaces), and emits `native-drag-end`.
- **Editor save**: `save_annotated_image` always creates a new Clip; `save_image_pdf` creates a PDF file Clip. Originals are never rewritten.

## IPC events (Rust → WebView)

`new-clip`, `capture-error`, `preferences-changed`, `pad-updated`, `pad-read`, `quick-crop-request`, `quick-clipboard-changed`, `quick-paste-fallback`, `reveal-clip`, `editor-close-request`, `native-drag-end`, and overlay-only `region-start` / `region-cleared`.

## Tests

- `pnpm test` runs `tests/*.test.mjs` (production React components and libs with simulated IPC) and `extension/tests/*.test.mjs` (production Companion adapters with simulated Chrome APIs). `tests/ui-harness.html` is a synthetic layout fixture for the dev server.
- `cargo test --locked --manifest-path src-tauri/Cargo.toml` runs Rust unit tests in each module. Three live-clipboard tests and one benchmark are `#[ignore]`. Some tests use real Windows hotkey registration and virtual-screen geometry.
- CI (`.github/workflows/ci.yml`, Windows, read-only permissions) runs the public-file scan, check, tests, build and cargo tests. It does not build the installer.

## Compatibility identifiers to preserve

Cargo package `omnicopy` / lib `omnicopy_lib`, Tauri identifier `com.omnicopy.app`, mutex `Local\com.omnicopy.app`, data path `omnicopy/OmniCopy`, listener class `OmniCopyClipboardListenerClass`, legacy installer registry keys in `src-tauri/installer/installer.nsi`, Companion command ID `capture-full-page`, manifest public key and extension ID in `extension/tests/companion_id.txt`, Native Messaging host `com.snipynest.companion`. Changing any of these needs an explicit, tested migration (see AGENTS.md).
