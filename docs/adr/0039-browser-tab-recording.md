# ADR 0039: Browser tab recording and the Downloads hand-off

Date: 2026-12-10. Status: implemented on `feat/recording-companion` (2.2 plan, PR 5). Builds on ADR 0036 (video Clips) and ADR 0038 (editor). Companion structure as in ADRs 0005, 0009 and 0032.

## Context

The owner asked for recording in the browser Companion too, in two ways: "record the tab as I use it" and "auto-scroll the whole page". Constraints:

- **Permissions.** Recording a tab needs `tabCapture`, and saving a file without a prompt needs `downloads`. Every Companion user would see new permission warnings on update if they were required. Brave refused 2.0 for listing `debugger` as optional (ADR 0032). Chromium does allow `tabCapture` and `downloads` as optional.
- **No native connection.** 2.1 removed Native Messaging, and the clipboard can't carry a video. The Companion and the desktop share only the file system.
- **The service worker can stop at any time.** It must not hold the recording.
- **The person's own Downloads.** Nothing may be saved there without the person choosing to record.

## Decision

- **Permissions** (`manifest.json`): `tabCapture` and `downloads` are `optional_permissions`.
  - The popup asks for both together the first time **Record tab** or **Record full page** is chosen, inside the click.
  - If they are refused, nothing is recorded, and the popup says why.
  - The shortcut can't ask, so before that first allow it shows "!" with the reason in the toolbar tooltip.
  - `debugger` and `nativeMessaging` stay out (`identity.test.mjs`).
- **Recording** (`tab-recorder.mjs`, in the offscreen document, which now also has the `USER_MEDIA` reason):
  1. The worker gets a stream ID with `tabCapture.getMediaStreamId` for the tab the popup or shortcut was used on.
  2. `getUserMedia` uses the tab as source, at the tab's size in device pixels (even, at most 2560 × 1440 either way round) and at most 30 fps.
  3. With **Tab sound** on, the tab's sound is recorded and played back through an `AudioContext`, because capturing a tab mutes it for the person.
  4. `MediaRecorder` writes MP4 (H.264 and AAC) when the browser can, and WebM otherwise. It writes in 1-second parts, at about 0.1 bit a pixel (2–12 Mbit/s).
- **Limits and endings.**
  - Pause leaves time out.
  - A recording stops by itself after an hour of recorded time; the popup warns from 55 minutes.
  - The tab closing, the browser ending the share, or a recorder error stops it, and what was recorded is saved.
- **Record full page** (`page-record.mjs`, injected like `page-capture.mjs`):
  - **Scrolling:** the page goes to the top, holds 1 s, then scrolls at Slow, Normal or Fast (120, 240 or 480 CSS px a second). It follows a page that grows as it loads, and holds 0.8 s at the bottom.
  - **What scrolls:** the page itself, or the biggest scrolling panel when only a panel scrolls (app shells).
  - **Page changes while recording:** smooth scrolling and snapping are turned off, and a page-level Lenis is stopped. Sticky headers stay and animations keep playing, because they are part of the page.
  - **Stopping early:** a wheel turn, click, touch or key press from the person stops the scroll, and so does a page that won't move for 2 s. The recording is saved then. Going to another page ends it too. **Record tab** follows the person from page to page instead.
  - **Afterwards:** the page is put back where it was (scroll position, styles, Lenis) after the file is made, so the restore isn't in the video.
- **Worker** (`record-control.mjs`):
  - It keeps only which tab is recorded, in session storage, so a restarted worker can still stop and save it. The badge shows REC or II.
  - Image captures wait while a tab is recorded, and the reverse.
  - The offscreen document stays open while it holds a recording or its file, and closes when the download is done.
- **Saving.** The file goes to `SnipyNest/SnipyNest tab <date> <time>.mp4` (or `page`) in the browser's download folder through `downloads.download` (no Save As prompt, and an existing name gets a number). If the browser refuses or downloads are not allowed, **Save video** in the popup saves it by hand for 10 minutes.
- **Desktop hand-off** (`src-tauri/src/recording/downloads.rs`):
  - **One thread** waits on `Downloads\SnipyNest` with `ReadDirectoryChangesW` and an event, sleeping in the kernel until something changes. If the folder doesn't exist yet, it waits on Downloads for folders only.
  - **When a file is added:** a `.mp4` or `.webm` is added after 1.5 s without changes, once the browser has let go of it. Temporary `.crdownload` files and hidden working files are ignored.
  - **Fragmented MP4s** (what MediaRecorder writes) are copied into a normal MP4 in place without re-encoding, so the Library player and the editor can seek in them. If that fails the file is kept as it is.
  - **Library entries:** a video Clip is added with source app "SnipyNest Companion". The Capture toast says "Browser recording added · in Downloads".
  - **Already known files:** a file the Library already names, in Trash too, is never added again.
  - **At start:** up to 20 unknown files already in the folder are added quietly.
  - **The switch:** Settings → Capture → Screen recording → **Add browser recordings to the Library** (on) starts and stops the thread.
- **Not in this version:** the microphone in the browser. The offscreen document can't show the browser's microphone prompt, and the desktop recorder covers it.

## Consequences

- **Updating.** People who never record see no new permission prompt. The first recording shows the browser's prompt for both permissions.
- **Headless check.** It runs with the permissions granted and the extension trusted for tab capture (`--allowlisted-extension-id`), because a headless browser can't click the toolbar button. Whether a click on the popup counts as invoking the extension for `tabCapture` in Brave, Chrome and Edge is checked only by hand.
- **Other download folders.** A browser set to ask where to save, or to save somewhere else, puts the file outside `Downloads\SnipyNest`, and the desktop doesn't see it.
- **WebM.** Files from a browser that can't make MP4 lack a length in their header, and seeking in them is limited. Exporting them in the editor depends on Windows reading WebM. Brave, Chrome and Edge make MP4 today.
- **Memory.** A long recording's parts are Blobs, which the browser moves to disk. An hour at 1080p is about 2.8 GB.
- **Desktop cost.** One waiting thread while the switch is on. Adding a file costs one stream copy and one decoded frame for the poster.
