# Measuring SnipyNest latency

SnipyNest can record timing marks for the flows people notice: Screen snip, Screen snip Copy, native drag, Quick Clipboard and history loading. Recording is off unless you turn it on, and it is the same in debug and release builds.

## Record

1. Quit the running SnipyNest from the tray.
2. In PowerShell, start the build you want to measure with a log file outside the repository:

   ```powershell
   $env:SNIPYNEST_PERF_LOG = "$env:TEMP\snipynest-perf.log"
   & "<path to the SnipyNest executable>"
   ```

3. Repeat each flow at least 10 times. Wait about a second between runs so background saving finishes.
   - **Screen snip:** press the snip shortcut, wait for the overlay, then press Escape.
   - **Screen snip Copy:** press the snip shortcut, select an area, then press Ctrl+C.
   - **Native drag:** drag one image Clip from the Sidebar into File Explorer or Paint.
   - **Quick Clipboard:** press its shortcut, then press Escape.
   - **History:** open the Sidebar, then switch categories.
4. Quit SnipyNest and summarise the log:

   ```powershell
   node scripts/perf-report.mjs "$env:TEMP\snipynest-perf.log"
   ```

The report shows each step as milliseconds after that flow's `start`, as the median and the 95th percentile across runs. Log lines hold flow names, step names, sizes and counts. They never hold Clip content, window titles or file paths. Delete the log afterwards, and never commit it.

## Steps

| Flow | Steps in order | Where |
|---|---|---|
| `snip` | start → prepared → settled → captured → event_sent → event_received → frame_served → frame_received → image_decoded → document_ready → show_requested → shown | `commands::capture_screen`, `region_capture.rs`, `RegionCapture.tsx`, `AnnotatorModal.tsx` |
| `snip_copy` | start → png_ready → clipboard_written → overlay_hidden | `region_capture::copy_region_capture` |
| `drag` | start (pointer passed the 6 px threshold) → command_received → staged → payload_ready → drag_loop_begin → drag_loop_end | `App.tsx`, `commands::start_native_drag` |
| `quick` | start → positioned → event_sent → event_received → show_requested → shown | `quick_clipboard.rs`, `MainWorkspace.tsx`, `QuickClipboard.tsx` |
| `history` | start → query_done (rows, thumbnail bytes, SQL time) → received | `App.tsx`, `commands::get_clips` |

Rust and the WebView both stamp wall-clock time, so their steps share one timeline. Clock reads differ by well under a millisecond. Each mark from the WebView goes through one IPC call, but that call does not delay the step being measured.

What the marks do not show:

- `shown` is when Windows was asked to show the window. The first frame the compositor actually paints comes slightly later.
- `drag_loop_end` includes the time the user spends dragging.
- For `drag`, the useful number is `drag_loop_begin`: the time until a drop target can receive the Clip.

## Memory

Measure memory with the app idle in the tray, after it has been running for at least a minute:

```powershell
powershell -NoProfile -File scripts/measure-memory.ps1 -Seconds 10
```

It sums the app and every child process (the WebView2 browser, renderer, GPU and utility processes). Compare **private memory** across builds. Summed working sets count shared pages more than once, so they only show the trend. Note which windows had been opened before the sample, because a window that has been shown keeps its renderer alive.

## Baseline

Record results in docs/VERIFICATION.md with the build (debug or release), monitor resolution and scale, and the number of runs. Compare like with like. Debug builds now optimise the image and compression crates, but they are still slower than release.
