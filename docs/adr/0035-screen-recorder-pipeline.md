# ADR 0035: Screen recorder pipeline

Date: 2026-12-10. Status: the native recorder core is implemented on `feat/recording-core`, with unit tests and live tests on the development PC. It has no UI yet: the Snip | Record switch, the recording bar, video clips in the Library and the editor follow in later changes of the 2.2 plan.

## Context

The owner asked for recording "like the Snipping Tool", with "optimizations with full so it will not impact the users". Choices made on 2026-12-09: mic and system sound as two switches, MP4 files in `Videos\SnipyNest` that are also listed in the Library, pause and resume, trim, clicks and keys, and a basic video editor.

- **Idle cost:** SnipyNest runs all day, so recording must cost nothing while it is off.
- **Light while on:** the user is usually doing something demanding (a game, a call, a build) while recording.
- **Editors:** the file must open in common editors and players, and in the planned SnipyNest editor.
- **Crashes:** a crash or power cut must not lose a long recording.
- **Crates:** existing crates (`windows-capture`, `scap`) were considered. `windows-capture` encodes through `MediaTranscoder` with HEVC by default, can't crop an arbitrary region on the GPU and has no pause. The `windows` crate 0.62 was already in `Cargo.lock` through Tauri, so using it directly adds no second copy.

## Decision

`src-tauri/src/recording/` holds a recorder that keeps pictures on the graphics card from capture to encoder:

- **Capture.** Windows.Graphics.Capture for the display that holds the region (`capture.rs`), with a free-threaded frame pool of two buffers. The recorder takes the newest picture each tick and closes the rest at once.
  - The yellow capture frame is turned off where Windows allows it (`GraphicsCaptureAccess` Borderless, then `IsBorderRequired = false`). It is never part of the video.
  - On Windows 11 24H2 and later, the capture is limited to twice the frame rate (`MinUpdateInterval`), so a 144 Hz display isn't copied 144 times a second.
- **Cut, scale, convert.** A D3D11 video processor cuts the region out, scales it and converts BGRA to NV12 (BT.709 limited range) in one GPU pass (`d3d.rs`).
  - Sizes are even. The long side stays within 4096 px and the area within the H.264 level limit.
  - The software path is capped at 1920 × 1080 in either orientation (`plan.rs`).
- **Frame pacing.** Frames are written on a fixed grid, 30 or 60 a second, repeating the last picture while the screen is still (constant frame rate, which editors handle best).
  - The clock is the performance counter in 100 ns units, which Windows also uses to stamp sound packets.
  - **Pause** records the paused interval; media time skips it, so video and sound continue without a gap (`clock.rs`).
  - When more than two frames are late, the pacer skips ahead and counts the dropped frames instead of bunching them.
- **Encoding.** Media Foundation's sink writer with a DXGI device manager and hardware transforms, H.264 High plus AAC 48 kHz stereo (`encode.rs`).
  - Frames go from the converter into textures of a sample allocator, so no pixel reaches the CPU.
  - Without a hardware encoder, the software encoder gets NV12 read back through a staging texture.
  - **Bit rate:** 0.08 bits per pixel (Standard, capped at 20 Mbps) or 0.14 (High, capped at 40 Mbps), with a keyframe every second.
  - **Rate control:** hardware encoders use peak-limited variable rate (mean = target, peak = 1.5×). With its own default, the AMD encoder on the development PC wrote 1080p60 at twice the target (19.9 Mbps for 9.95). With this mode, 1080p30 recordings of the development PC's mostly still screen fell from 35.6 MB to 5.8–12 MB a minute.
  - The encoder actually chosen is read back (`MFT_ENUM_HARDWARE_URL_Attribute`), so the status reports software encoding truthfully.
- **Sound.** WASAPI shared-mode capture: loopback of the default output and the default microphone, each on its own thread under the MMCSS "Audio" class (`audio.rs`).
  - Windows converts both to 48 kHz float stereo (`AUTOCONVERTPCM`).
  - Each packet goes into the mixer at the position its performance-counter stamp gives. The mixer sums and limits the sources and fills silence; it tolerates 10 ms of jitter (`mixer.rs`).
  - Sound is written 200 ms behind real time, so late packets still land in place.
  - A device is open only while its switch is on (Windows' mic indicator goes off with it). Turning a failed source off and on tries it again.
- **Files and crashes.**
  - **Working file:** a recording is written as fragmented MP4 to `.recording-<id>.mp4` in the recordings folder.
  - **Stop:** the streams are copied (no re-encode) into a normal MP4 named `SnipyNest <date> <time>.mp4`, never overwriting an existing file.
  - **Crash:** `recover` turns working files left by a crash into MP4s, keeping everything before a cut-off fragment.
  - **Disk:** recording refuses to start below 500 MB free and stops cleanly when free space falls below that.
- **Threads and COM.** One recorder thread (above normal priority) runs capture, conversion, pacing and writing; sound threads exist only while a source is on.
  - **Idle:** nothing of this exists while SnipyNest is idle.
  - **COM:** the process keeps the multithreaded COM apartment alive once a recording has run (`CoIncrementMTAUsage`). Without it the second recording crashed (access violation): Windows objects cached by the first recording were freed when its thread ended, and the crash reproduced in the live tests.

## Consequences

- **Sound files:** a recording has a sound track only if a source was on at Start. Sources can be switched while recording; while both are off the track holds silence.
- **One display:** a region must lie on one display. A resolution change on that display stops the recording and keeps what was recorded.
- **Yellow frame:** Windows may still draw it on screen where it doesn't allow turning it off.
- **Black content:** DRM-protected video records as black.
- **HDR:** HDR displays are recorded as SDR.
- **Software encoding:** PCs without a hardware H.264 encoder use the software encoder, which uses more CPU and is capped at 1080p.
- **Next:** the recording UI, video clips and the Downloads hand-off build on `Recorder` (`start`, `pause`, `set_sources`, `status`, `stop`, `discard`) and `recover`; clicks and keys are drawn into each frame before it is encoded.
