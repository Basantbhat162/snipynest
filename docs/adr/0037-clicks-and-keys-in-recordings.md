# ADR 0037: Clicks and keys in recordings

Date: 2026-12-10. Status: implemented on `feat/recording-input` (2.2 plan, PR 3). Builds on ADR 0035 (recorder) and ADR 0036 (recording controls).

## Context

The owner asked for "show clicks and keys" in screen recordings, so a viewer can follow what was pressed. Three constraints:

- **Privacy:** a recording often shows someone typing, sometimes a password. Showing every key would put the password in the video.
- **The screen stays clean:** the person recording should not see rings and labels over their work, and drawing them in a window on screen would also put them into other apps' screenshots.
- **Cost:** SnipyNest runs all day; nothing may watch the keyboard outside a recording.

## Decision

- **Switch.** **Clicks and keys** is a switch on the Record bar (snip screen), on the recording bar (it can change while recording) and in Settings → Capture → Screen recording. It is off by default and remembered like the sound switches (`recordInput`).
- **What is shown** (`recording/input.rs`, `key_label`):
  - **Shortcuts:** any key pressed with Ctrl, Alt or Windows, written like "Ctrl + Shift + S".
  - **Special keys:** Enter, Tab, Esc, the arrows, Home, End, Page Up, Page Down and F1–F24, alone or with Shift ("Shift + Tab").
- **Never shown:**
  - letters, digits, punctuation, Space, Backspace and Delete on their own or with Shift;
  - characters typed with AltGr (the right Alt key, which many layouts use for @ or €);
  - Alt with the number pad (Alt codes);
  - keys sent by programs (`LLKHF_INJECTED`), such as SnipyNest's own paste keys.
- **Repeats.** A held key's auto-repeat counts once. The same shortcut pressed again within 1.2 s shows "Ctrl + Z ×2".
- **Clicks.** A ring at each mouse press:
  - amber for the left button, blue for the right, violet for the middle;
  - it grows from 60% to full size over 0.4 s, stays while held, and fades for 0.4 s after release;
  - with Windows animations off (Settings › Accessibility › Visual effects), it appears at full size and only fades.
- **Key label.** The label sits at the bottom centre of the video for 1.2 s after the last press, fading out over the last 0.2 s.
- **Sizes** follow the display's scale. The ring radius is 18 px at 100%. The label font is at least 20 px at 100% and 3.2% of the area's height, at most 8% of it.
- **Hooks** (`input::Hooks`):
  - low-level mouse and keyboard hooks on their own thread, only while a recording runs with the switch on;
  - each event only updates a small in-memory state (the last 8 clicks and the label being shown), so the hooks return at once;
  - nothing is written to disk or logged;
  - turning the switch off or stopping removes both hooks.
- **Drawing** (`recording/highlight.rs`). Rings and labels are drawn into the video's frames only, on the GPU:
  - **Clean copy:** while the switch is on, each new display picture's recorded area is also copied into a clean BGRA texture.
  - **On a frame with something to show:** the clean copy goes into a canvas, Direct2D and DirectWrite draw on it, and the canvas goes through the same converter as before.
  - **After the last ring or label fades:** one frame is converted from the clean copy, and recording returns to the zero-copy path.
  - **Turned on mid-recording:** drawing starts with the next display picture (moving the pointer sends one).
- **Pointer position.** Hook coordinates (per-monitor-aware desktop pixels) map to the picture through the display's origin and scale (`Mapping`).

## Consequences

- **Measured CPU** on the development PC, whole 1080p main display at 30 fps, release build, two runs each (the PC was in use during the second):
  - off: 9.2% and 6.1% of one core;
  - switch on but nothing pressed: 10.7% and 7.6%;
  - a click and Ctrl+C every 300 ms: 12.4% and 7.2%.
  - The ranges overlap: the cost is within run-to-run variation, not precisely known.
- **Hidden typing.** Shortcuts typed into a password field show only as shortcuts (for example "Ctrl + V"), never what was pasted.
- **Administrator windows.** Windows may not report input in elevated (administrator) windows to a non-elevated SnipyNest's hooks, so clicks and keys there may not be shown. Not tested.
- **Mixed DPI.** The recorded area is on one display (ADR 0035), so one scale applies to the whole video.
