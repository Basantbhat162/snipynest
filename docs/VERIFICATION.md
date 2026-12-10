# Verification: the snip screen no longer scrolls from a focused edge handle, and the owner's Display 3 report (2.2 fixes, PR 2 follow-up), December 11, 2026

**The owner's report:** a snip started on DISPLAY2 (main), then Record and Display › 3. The Record bar appeared on DISPLAY3, but nothing there responded (bar buttons, right-click).

**Tried on the installed preview 3, on the owner's three displays, with real Windows mouse input** (cursor moves and clicks sent through `mouse_event`; each click only after `WindowFromPoint` confirmed the point belonged to the snip screen; only small crops of the bar were saved):
- Started three ways: Ctrl+Shift+S on DISPLAY2, Ctrl+Shift+S with hand-like movement and pauses, and the Library's New snip button.
- Each time: Record, Display › 3. On DISPLAY3 the Mic switch toggled, the right-click menu opened, and "Switch to Snip" worked.
- `WindowFromPoint` on DISPLAY3 and DISPLAY1 returned the snip screen's `Chrome_RenderWidgetHostHWND` before and after the choice. No other window covered them.
- Not reproduced. Start was not pressed, because it would record the owner's screen. **Start after choosing another display remains unverified on these displays.**
- In headless Edge, all six start-display and chosen-display pairs (the real order: the pointer's display first, then DISPLAY2, DISPLAY3, DISPLAY1) gave a working bar and right-click menu.

**Found and fixed:** a whole display on the desktop's bottom or right edge (DISPLAY3's bottom, DISPLAY1's right side) puts three crop handles 11 px outside the window. With `overflow: hidden`, Tab to one of them scrolled the stage by 11 px. The frozen picture then no longer matched the real screen, the same kind of shift as the December 10 report. The fixed stage now uses `overflow: clip`, so it can't scroll at all.
- Failing first: a new test in tests/record-toolbar.test.mjs failed before the change. In headless Edge on the owner's layout, Tab to the bottom handles set `scrollTop` to 11.
- After: the test passes, and the same Tab sequence keeps `scrollTop` and `scrollLeft` at 0 on every handle.

# Verification: Display menu fixes, the prompt on every display, the right-click menu (2.2 fixes, PR 2 follow-up), December 10, 2026

The owner's report on the first Display menu, tried on three real displays: choosing a display made the main display's picture jump a little to the left, "3" was not the display they meant, Snip mode showed its prompt on one display only, and the prompt bar and the right-click menu looked unfinished. On `feat/record-bar-displays` (ADR 0036, amended again).

**Reproduced first, on the real displays** (debug app with its own data folder, driven through WebView2's DevTools port; DOM numbers and timings only, no screenshots of the desktop):
- Before: after choosing the left display, the frozen desktop measured 4356 × 1916 at (0, 2) instead of 4366 × 1920 at (0, 0); after the right display, 4343 × 1910 at (12, 5). A scroll bar had appeared on the stage and the picture was rescaled. Snip mode had 1 prompt; Record mode 3. The menu read "1 Left, 2 Main, 3 Right", while Windows numbers them 3, 2, 1.
- The menu itself was not slow: it opened in 5–69 ms and a choice took 8–148 ms (the first one, while the page warmed up). From Start, recording began 3.8–4.1 s later, of which 3 s is the countdown (Settings › Recording › Countdown turns it off).

**After the fix, the same live run, four rounds in a row, each recording and saving:**
- The frozen desktop stays 4366 × 1920 at (0, 0) after choosing any display.
- Snip and Record mode both show 3 prompts. The menu reads "1 Right 1366 × 768, 2 Main 1920 × 1080, 3 Left · this display 1080 × 1920", as Windows numbers them.
- All four recordings (right, main, left, right) started and saved; none failed on a second or later try. The test videos were deleted afterwards.

**Also ran:**
- Headless Edge through the UI harness, CPU slowed 4x, 87 of 87 checks, screenshots viewed. New: choosing a display doesn't move the frozen desktop; key 3 picks Windows display 3; in Snip mode a prompt on every display with 30 px controls and named buttons; the right-click menu's rows, 32 px tall with aligned labels, focus on the first row, arrows, Escape closing only the menu, and **Snip this display** selecting the display; the prompt inside the window at 390, 1366, 1440 and 1920 px in both modes with no label cut.
- New unit tests: Windows numbers (and the fallbacks for missing, zero or repeated numbers), Snip mode's prompt on every display, the right-click menu, and Rust `display_number` parsing.
- `pnpm check`; `pnpm test` (310 tests); `pnpm build`; `cargo test --locked` (205 passed, 23 ignored).

**Not checked:**
- Windows' device number usually matches the number in Settings › Display, but Windows doesn't promise it; on a PC where they differ the menu shows the device number.
- The installed build on the owner's displays with a real mouse, and mixed display scaling on real hardware (this PC runs all three displays at 100%).
- All displays recording is still not built.

# Verification: Record bar and Display menu (2.2 fixes, PR 2), December 10, 2026

The owner's report: the Record bar's Start button "looks very weird", and a request to pick any display (or all of them) from the snip screen. On `feat/record-bar-displays`, stacked on PR 1 (ADR 0036, amended).

**Cause of the Start button:** `.annotator .region-record-bar > button { padding: 0 }` outranked `.region-record-start`'s padding, so "Start" touched the edge and was cut (seen in the PR 2 screenshot `record-bar-1366.png`).

**Ran:**
- Headless Edge through the UI harness, CPU slowed 4x, 47 of 47 checks, screenshots viewed:
  - One display at 1366 × 768, 1920 × 1080 and 1440 × 900 at 150%, light and dark: the bar inside the window, no label cut, Start 70 × 30 px, every control named, no Display button. The switches flip one at a time; the focus ring shows on Start; a 10 × 10 area disables Start, which reads as muted text in a frame.
  - The owner's three displays drawn at real size (4366 × 1920 at 100%, and 2911 × 1280 CSS pixels at 150% dark): three prompts, each with Display.
  - The menu lists "1 Left 1080 × 1920", "2 Main · this display 1920 × 1080", "3 Right 1366 × 768", and "A All displays 4366 × 1920" (harness only). This display has focus, and the menu stays inside the window.
  - The pointed-at display is outlined; the arrows reach All displays, which outlines the whole desktop.
  - Escape closes only the menu and returns focus to Display; a press on the frozen screen outside the menu closes it without starting an area; key 3 selects the right display, and the bar shows 1366 × 768 on it.
- New unit tests: display numbering and names (Main, Left, Right, "Right 2", Above, the leftmost when the main display is unknown), the all-displays rectangle, Display only with more than one display, menu rows, choosing a row, All displays only when available, the switches' labels and states, Start's label, and no fixed bar width.
- `pnpm check`; `pnpm test` (306 tests); `pnpm build`; `cargo test --locked` (204 passed, 23 ignored) with the snapshot's new `main` field; a Windows installer built from this branch (below).

**Not checked:**
- The installed app on the owner's three real displays (mixed scale), and the Display menu with a real mouse.
- All displays recording: not built yet (the recorder captures one display), so the row is hidden in the app.
- A display unplugged during a recording: the recorder already stops and saves on a resolution change, but an unplugged display only stops sending pictures, so the video holds its last picture until Stop (next step, with All displays).

# Verification: Companion recording starts (2.2 fixes, PR 1), December 10, 2026

The owner's report: in Brave, **Record tab** and **Record full page** always failed with "Click SnipyNest on this tab, then choose Record tab", also after doing that. Fix on `fix/companion-record-start`, stacked on PR 5 (ADR 0039, amended).

**Cause, confirmed in Chromium's source** (`extensions/browser/permissions/active_tab_permission_granter.cc`): a toolbar click adds tab capture to the tab's grant only if the extension already holds `tabCapture`; the grant is not rebuilt by later clicks and survives same-site navigation and reloads. `tabCapture` was optional and granted from the popup after the click. Chromium's `chrome_permission_message_rules.cc` has no warning for `tabCapture`, so it is now a normal permission; `downloads` stays optional.

**Ran:**
- Regression first: the new `pnpm test:companion-record` (real toolbar click through `Extensions.triggerAction`, no `--allowlisted-extension-id`, shipped `tabCapture` setting) failed on the unfixed extension, 2 passed and 6 failed ("Recording needs your permission").
- After the fix, `pnpm test:companion-record`, 22 of 22, in headless **Edge 158** and headless **Brave 1.100 (Chromium 158)**:
  - The manifest holds `tabCapture`; without a click, Record is refused with "Click the SnipyNest button on this page first" and nothing keeps running.
  - After a click: Record tab started in 273–302 ms; pause left out; an image capture refused during the recording; saved as MP4 in the throwaway download folder.
  - Record full page scrolled 3200 px and ended by itself; a wheel turn stopped a slow one.
  - The popup the click opened names the build ("Companion · 2.2.0 preview"); its own **Record tab** button started a recording and **Stop** saved it.
  - Five recordings in one tab, then closing the tab saved the last; the offscreen document closed afterwards.
- A separate probe made three recordings in a row after clicks, with and without tab sound: all saved.
- Extension unit tests (94): `tabCapture` required and only `downloads` optional; the popup asks only for `downloads`, starts the recording when that is refused or the prompt throws, says to use Save video, and still closes for Record full page; a refused tab capture gets a plain message (no click on this tab, tab already shared, other) with the browser's words kept for Diagnostics; a browser without the API is told to use screen recording.
- `pnpm check`; `pnpm test` (303 tests); `pnpm build`; `cargo test --locked` (204 passed, 23 ignored; no Rust change); `pnpm test:companion`, the image capture suite, 16 of 16.

**Not checked:**
- Brave, Chrome and Edge with a person: the `downloads` prompt in a real popup (whether it closes the popup), Alt+Shift+R, tab sound heard while recording, a real video page, CPU and memory of a visible browser.
- Branded Chrome: it ignores `--load-extension`, so the headless suite can't load the extension there.

# Verification: browser tab recording (2.2 plan, PR 5), December 10, 2026

Companion tab recording and the Downloads\SnipyNest hand-off (ADR 0039), on `feat/recording-companion`, stacked on PR 4. Development PC as in PR 1; Microsoft Edge (headless) for the browser checks.

**Ran, all passing:**
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: 204 passed, 23 ignored. New tests cover:
  - **Which files count:** finished `.mp4` and `.webm` count; `.crdownload` and hidden working files don't.
  - **Fragmented MP4s:** told apart from normal ones; cut-off files are handled.
  - **Change lists:** Windows' change lists are read without running past a short buffer.
  - **Folder watch:** the real `ReadDirectoryChangesW` wait sees a browser-style download (temporary name, then rename). With nothing changing it only times out, and the stop event ends it at once from another thread.
  - **Already known files:** a file named by a Clip in Trash counts as known.
  - **Setting:** the new setting defaults to on.
- Ignored live test `a_browser_recording_is_prepared_for_the_library`, run with both recordings made by headless Edge below. The fragmented MP4 became a normal MP4 in place, with no working file left. Media Foundation read 1256 × 808, 2965 ms and 7983 ms, and a PNG poster.
- `pnpm check`; `pnpm test` (302 tests); `pnpm build`. New Companion tests, through production modules with simulated browser APIs:
  - **File type and limits:** MP4 or WebM by what the browser supports, the size cap, the bit rate, file names and the clock.
  - **Recorder:** tab constraints, sound played back, 1-second parts, pause left out of the length, the one-hour limit counting recorded time only, the tab ending the recording, and refusals explained.
  - **Worker:** Record tab and Record full page from start to download; the page put back before the file is made; tokens and tabs checked; a page that doesn't scroll, a browser page and a missing permission refused; pause, discard, a closed tab and a failed or forbidden download; navigation ending only an auto-scroll; a restarted worker.
  - **In-page auto-scroll:** top first, steady speed, a growing page, the hold at the bottom, the person taking over, a page that won't move, app-shell panels, restore.
  - **Popup:** the permission asked inside the click, settings restored, the running, paused and saving states, Discard asking first, Last recording with Show in folder or Save video.
  - **Manifest:** only `tabCapture` and `downloads` optional, `debugger` and `nativeMessaging` absent, at most four suggested shortcuts, and the offscreen `USER_MEDIA` reason.
  - **Toast:** the Capture toast's wording for browser recordings.
- `pnpm test:companion-record` (new, headless Edge, permissions granted and the extension trusted for tab capture as described in the Companion guide), 14 of 14:
  - Record tab started 205–225 ms after the request. A 1.5 s pause was left out (3.0 s recorded).
  - A visible-area capture during the recording was refused with its message.
  - The file `SnipyNest tab <date> <time>.mp4` landed in the throwaway download folder's `SnipyNest` folder (MP4: ftyp, moov, moof, mdat).
  - Record full page started at the top, scrolled 3200 px at Fast and ended by itself after 8.5 s. The page was back at its scroll position with the temporary style gone, saved as `SnipyNest page …mp4`.
  - A wheel turn stopped a Slow auto-scroll and saved 1.8 s.
  - Closing a recorded tab saved its recording, and the offscreen document closed once the file was saved.
- `pnpm test:companion`, the image capture suite, still passes (16 of 16) with the offscreen document's new reason.
- Popup check in headless Edge at 344 px, 100% and 150%, light and dark, with states drawn by the popup's own code: 34 of 34.
  - Record buttons named, on screen and enabled; nothing wider than the popup.
  - Tab sound and Scroll speed have names; the focus ring shows.
  - Recording, paused (the clock at 1:00:05 fits), the Discard prompt, saved, and failed with Save video.
  - Reduced motion stops the red dot's pulse.
  - Screenshots viewed: "Record scrolling page" wrapped onto two lines, so it became **Record full page**; a Discard message outlived its view and is now cleared.
- **Debug app, separate data folder, a test folder in place of Downloads\SnipyNest, Capture toast off so no window appeared:**
  - **Watching:** the watcher started with no folder, then saw the folder made. A file saved like a browser saves it (temporary name, then rename) was added 1.9 s after the rename, which includes the 1.5 s wait for quiet. The file was a normal MP4 afterwards, at 7983 ms and 1256 × 808. A second file took 1.9 s.
  - **The switch:** with it off, a new file was not added. Switched on again, the file was found.
  - **Editing:** a browser recording was edited and exported ("(edited)", 4.0 s), and the export was not added a second time by the watcher.
  - **Trash:** a recording moved to Trash was not added back after the watcher restarted.
  - The test data was deleted afterwards.

**Measured:** only the times above. The browser's CPU and memory while recording were not measured: headless Edge doesn't stand for a visible browser.

**Not checked:**
- Brave, Chrome and Edge with a person: the permission prompt, a popup click and Alt+Shift+R counting as invoking the extension for `tabCapture`, tab sound played back, recording a real video page, and a visible browser's CPU and memory.
- WebM from a browser that can't make MP4; the hour limit with a real hour; a browser that asks where to save each file.
- The installed app picking up a real browser recording in `Downloads\SnipyNest` (the debug app used a test folder so nothing was written to this PC's Downloads).

# Verification: video editor and export (2.2 plan, PR 4), December 10, 2026

The video editor and its export (ADR 0038), on `feat/recording-editor`, stacked on PR 3. Development PC as in PR 1 (hardware H.264 encoder).

**Ran, all passing:**
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: 200 passed, 22 ignored. New tests cover:
  - **Edit list to export plan:** kept parts sorted, joined and clamped to the video; nothing left, or only slivers, refused; the crop kept inside the picture and made even; smaller sizes scale the short side and never enlarge; the software encoder's 1080p limit still applies.
  - **Names:** "(edited)", then "(edited 2)", never overwriting and never stacking; a name that only looks similar is left alone.
  - **Leftovers:** only unfinished `.export-*.mp4` files are removed; a second export waits and Cancel reaches the running one.
- Ignored live tests on the development PC (graphics card and Media Foundation), each run three times or more:
  - `an_export_cuts_crops_and_keeps_the_sound_with_gpu_decoding` and `an_export_also_works_with_frames_decoded_in_memory`: a 2 s source cut to two parts and cropped to a quarter. The result is 160 × 120 at 30 fps, 1002 ms long, has sound, and the frames decoded from it show the right picture before and after the cut.
  - `cancel_stops_an_export_and_mute_drops_the_sound`: Remove sound leaves no sound track; Cancel returns "Export cancelled."; the poster is a PNG.
  - The encoder, software encoder and Clicks and keys drawing tests still pass after the encoder change (normal MP4 for exports, frames at a given time).
- `pnpm check`; `pnpm test` (279 tests). New tests cover the edit list (split, delete and restore, trim limits, slivers, crop, sizes, times, undo and redo) and the production editor component: reading the video, keyboard editing, Save as new and Replace original (which asks first) sending the edit list, progress and Cancel, closing with and without edits, crop shapes, a video without sound, Save frame, and names for every control. `pnpm build`.
- Headless Edge UI check of the editor (synthetic 1280 × 720 video, CPU slowed 4x): 52 of 52 at 390, 1366, 1440 (150%) and 1920 px, light and dark. No sideways overflow, every control named and on screen, timeline pictures drawn. Clicking the timeline, S, Delete, dragging the trim handle, Ctrl+Z and Ctrl+Y, crop 1:1, playing (stops at the end of the result), saving with progress, Cancel, the close prompt (focus on its first button) and the Replace prompt; reduced motion has no transitions. Screenshots viewed.
- The PR 2 UI check again with **Edit** on the recording toast: 61 of 61; the toast's buttons fit.
- **Debug app, separate data folder, no windows shown:** a one-minute synthetic 1080p recording was recovered into the Library, then through the editor's commands: export with two parts, crop and 480p (852 × 480, 16 s, poster, "(edited)" then "(edited 2)") in 1.4 s; a second export during an export refused; Cancel returned nothing and left no file; Save frame added a 1920 × 1080 image in 0.65 s; an edit with nothing kept was refused with its message. The test data was deleted afterwards.

**Measured** (`measure_an_export`, release build, two runs): a one-minute 1080p30 video with sound, cut to 40 s and cropped to 1280 × 720. Decoded on the graphics card: 3.1 s (13× real time), 83–85% of one core while it ran. Decoded in memory (the fallback): 23–24 s, 140–156% of one core.

**Not checked:**
- Editing in the app by hand (the editor in the real Library window, real recordings with a microphone, long recordings). The live check called the commands without showing windows, because the PC was in use.
- **Replace original** in the app: it moves a file to the Recycle Bin, which was not done with test files on this PC. The Recycle Bin step has its own live test from PR 2, and the editor's prompt and command are covered by tests.
- The recording-to-editor path with **Open the editor after recording** on, and the recorder tests that capture the screen (not rerun: the PC was in use; the encoder they use passed its own tests).
- WebM sources (browser recordings come in PR 5) and PCs without a hardware encoder (the software encoder path passed its encoder test only).

# Verification: clicks and keys in recordings (2.2 plan, PR 3), December 10, 2026

Clicks and keys drawn into the video (ADR 0037), on `feat/recording-input`, stacked on PR 2. Development PC as in PR 1.

**Ran, all passing:**
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: 193 passed, 18 ignored. New tests cover:
  - **Never shown:** typing (letters, digits, symbols, Space, Backspace, Delete, with or without Shift), AltGr characters, Alt codes, and synthetic keys.
  - **Shown:** shortcuts and special keys, with their labels.
  - **Repeats:** a repeated shortcut counts ("×2"), and auto-repeat does not.
  - **Timing:** labels fade and go; rings grow, stay while held and fade, and don't grow with Windows animations off; a lost release and too many clicks are bounded.
  - **Mapping:** pointer position to picture pixels.
  - **Sizes:** they follow the display scale and stay inside short areas.
- Ignored live tests on the development PC, three runs each:
  - `clicks_and_keys_are_drawn_into_the_frame`: on the GPU, the amber ring and the dark label are drawn, the rest of the picture and the clean copy are untouched, and a frame with nothing to show is clean again.
  - `clicks_and_keys_end_up_in_the_video`: a 640 × 360 recording with a held click and Ctrl+C added to the hooks' state. The last frame decoded from the MP4 by Media Foundation has the ring's amber stroke at its radius and the dark label at the bottom.
  - The earlier recorder tests still pass (main display with pause, system sound).
- `pnpm check`; `pnpm test` (261 tests, including the Clicks and keys switch on the Record bar and the recording bar, and its tooltip's promise); `pnpm build`.
- Headless Edge UI check of PR 2 again with the third switch: 61 of 61.

**Measured** (`measure_the_recorders_cpu_use`, release build, whole 1080p main display at 30 fps, 10 s each, two runs; the PC was in use during the second): off 9.2% and 6.1% of one core; switch on with nothing pressed 10.7% and 7.6%; a click and Ctrl+C every 300 ms 12.4% and 7.2%. No frames dropped. The ranges overlap, so the cost is within run-to-run variation.

**Not checked:**
- Real clicks and key presses in the app. The live check of the switch in the debug app couldn't open the snip screen while the PC was in use, so it was stopped rather than interrupt the person using it. The switch's commands are covered by unit tests, and the drawing path by the live recorder test.
- Administrator windows, other keyboard layouts (AltGr is covered only by unit tests), displays at other scales, and 60 fps with the switch on.

# Verification: recording controls and video clips (2.2 plan, PR 2), December 10, 2026

The Snip | Record switch, the recording bar, the frame around the area, the Record screen shortcut, tray item and single key, and recordings as video Clips (ADR 0036), on `feat/recording-ui`. Development PC as in PR 1 (three displays; the first one is portrait, 1080 × 1920).

**Ran, all passing:**
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: 185 passed, 16 ignored. New tests cover:
  - **Video clips:** a video Clip's insert, dedup by file, filters, stats, search and missing file; a recording's file released only when no Clip names it.
  - **Playback:** HTTP range parsing and a recording served in parts, only for video Clips.
  - **Settings:** recording settings checked and repaired; a folder on another drive kept.
  - **Shortcut:** the Record screen shortcut, where a taken shortcut keeps the previous one and an empty one releases it.
  - **Placement:** the frame strips outside the area and inside it at a display edge; where the recording bar sits.
  - **Save a copy:** a recording keeps its file type.
- The ignored Recycle Bin test on the development PC: a file on a local drive went to the Recycle Bin.
- `pnpm check`; `pnpm test` (261 tests); `pnpm build`. New tests cover:
  - **Record mode:** no drawing keys or copying, Enter records one display's part, and a too-small area is refused.
  - **Snip screen:** the Snip | Record switch and one Full screen per display.
  - **Record bar:** size and sound switches.
  - **Recording bar:** names, commands, Discard asking first, and the countdown.
  - **Area maths:** recording area and bar placement.
  - **Library and Settings:** Library counts; the optional Record screen shortcut in Settings.
  - **Permissions:** each window's capability; the CSP allows media only from `snipy.localhost`.
- **Headless Edge** with the UI harness and synthetic data, CPU slowed 4×: 61 of 61 checks, screenshots viewed.
  - **Library, Videos section:** at 390, 1366, 1440 and 1920 px, light and dark. Count, named player (a synthetic WebM), Show in folder, no sideways overflow, every control named, length badges in the grid.
  - **Capture toast:** with a recording at 1× and 1.5×. Labels fit.
  - **Snip screen in Record mode:** at 1366, 1920 and 1440 px (1.5×). Prompt, Full screen, Record bar size and fit; P opens no tool; Enter starts with the whole display; back to Snip shows the tools.
  - **Recording bar:** recording, paused, countdown, microphone failed and starting, at 1.5× in light and dark. The timer runs; Discard asks before deleting; reduced motion stops the pulse.
  - No page errors.
- **The real app, end to end, twice** (debug build with its own data folder and WebView2 profile, driven through WebView2's debugging port; the snip shortcut pressed as a real key):
  - snip screen → Record → three prompts (one per display) → Full screen (1080 × 1920) → Start;
  - the recording bar opened 340 ms after Start; recording began after the 3-2-1 countdown (4.1–4.3 s after Start);
  - Pause, Resume, then Stop. The Capture toast said "Recording saved · 0:06 · 1.3 MB · in Videos" 22–235 ms after Stop. A video Clip was added (6299 ms and 5666 ms long, 1080x1920) and the Videos count followed.
  - After Stop the recording bar's window was gone (the same four windows as before).
  - 3 frames were dropped at the start of the first run.
  - The test recordings were deleted afterwards.

**Measured (debug build, whole app including WebView2 processes, private memory):** idle 394–423 MB in 10 processes; while recording 784–880 MB in 11 processes (the recording bar's WebView, the GPU device and the encoders); after Stop 431–543 MB (the second run returned to within 8 MB of its start, so nothing grew from one recording to the next). A release build was not measured.

**Bugs found and fixed while testing:**
- The bar's commands ran on the UI thread, where Stop would close the bar's WebView from inside its own message callback. They now run off the UI thread.
- A start that failed after being cancelled could close the bar of a newer recording. Only the start that still owns the recording cleans up.
- The tray item's text was set while holding a lock that the UI thread could also wait for.
- Quit during a Stop could cut the file short. Quit now waits up to 5 s for it.

**Not checked (needs the owner):**
- Microphone and system sound in a real recording, and turning them on and off from the bar.
- The red frame and the bar staying out of the video (the recordings were not watched).
- Playing a recording in the Library inside the app (the player was checked in Edge with a synthetic WebM only).
- Copy and drag of a recording into File Explorer or a chat app; Show in folder; Save a copy.
- Deleting a recording for good through the app, ending in the Recycle Bin.
- Recovery at start after a crash, through the app (the recorder's recovery was tested in PR 1).
- Areas on the other two displays and mixed DPI; the Record screen shortcut and the single key pressed for real; the installer.

# Verification: recording core (2.2 plan, PR 1), December 10, 2026

The native recorder of ADR 0035 on `feat/recording-core`. No UI uses it yet. Development PC: Windows 11 23H2 (build 22631), AMD Radeon RX 6700 XT, 12 threads, three displays (main display 1920 × 1080 at 60 Hz).

**Ran, all passing:**
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: 172 passed, 15 ignored (live tests and measurements).
- The ignored recording tests, one at a time in one process: 20 of 20, run on the development PC.
  - Main display 641 × 361 region at 30 fps with a 1 s pause: 640 × 360, 30 fps, length 2999–3033 ms read back by Media Foundation (3 s recorded); no working file left; a poster picture made.
  - Whole 1080p display at 60 fps with system sound: sound track present, 2005–2026 ms read back for 2 s, 0 frames dropped.
  - The hardware encoder (AMD) and the software encoder, each fed 1 s of GPU-converted frames: 320 × 240, 30 fps, 1002 ms read back; the encoder in use was reported correctly.
  - A recording process killed 5 s in (`a_recording_cut_off_by_a_crash_is_recovered`): one working file left, recovered at the next call as a 640 × 360, 30 fps MP4 of 3999 ms; a second call found nothing more.
  - An empty working file is removed and other files in the folder are untouched; a region smaller than 32 px is refused before anything starts.
- `pnpm check`; `pnpm test` (245 tests); `pnpm build`; `python scripts/check-public-files.py` (no frontend change).

**Bugs found by the live tests and fixed:**
- Every frame was refused ("The parameter is incorrect") until the GPU buffer's length was set before writing.
- The second recording in one process crashed (access violation) after the first one's COM apartment ended. The process now keeps the apartment alive.
- With its default rate control, the AMD encoder wrote 1080p60 at 19.9 Mbps for a 9.95 Mbps target. Peak-limited variable rate keeps to the target.

**Measured** (`measure_the_recorders_cpu_use`, release build, whole 1080p main display for 10 s each, 4 runs; CPU counted in cycles with `QueryProcessCycleTime`, because sampled process times showed 0–0.2% for threads that wake briefly):

| Setting | Recorder process CPU | Share of all 12 threads | Dropped frames | File size |
| --- | --- | --- | --- | --- |
| Not recording | 0.00% of one core | 0% | | |
| 30 fps, no sound | 4.8–9.4% of one core | 0.40–0.78% | 0 | 5.8–10.4 MB/min |
| 30 fps, system sound | 5.9–9.9% of one core | 0.49–0.83% | 0 | 8.0–12.0 MB/min |
| 60 fps, system sound | 8.1–14.1% of one core | 0.68–1.17% | 0 | 15.2–23.6 MB/min |

Start to first frame: 273–331 ms. Stop to finished MP4: 41–93 ms. The screen was mostly still (a terminal); busy screens make larger files.

**Not measured or checked:**
- Work done for the recorder outside its process: Windows' capture copy in the Desktop Window Manager and the encoder's GPU time.
- Memory use; 4K displays; a display above 60 Hz; the software encoder at full size.
- A PC without a hardware encoder; Windows 11 24H2's capture rate limit; whether Windows hides the yellow capture frame for SnipyNest (the screen was not watched).
- Microphone capture (only system sound was recorded), turning sources off and on while recording, and sound-to-picture offset.
- A display changing resolution while recording; the disk-space stop.

# Verification: 2.1.0 release, December 9, 2026

- **Merged:** pull request #27 (CI run https://github.com/Basantbhat162/snipynest/actions/runs/48208465112, passed on c310b1e) was merged into `main` as 559aa86, a merge commit made locally by the owner with the GitHub noreply identity (`gh pr merge --author-email` was refused by GitHub as an invalid email). The required review was bypassed by the owner. The merged tree is identical to c310b1e. Author and committer of every merged commit are the noreply address.
- **Release:** https://github.com/Basantbhat162/snipynest/releases/tag/v2.1.0, tag `v2.1.0` on 559aa86, marked Latest and not a pre-release, at the owner's request. The notes list the open hands-on checks and say the installer is unsigned.
- **Assets:** built from 86f5d5e (the only later change before the merge is this file); downloaded again from the release, both matched `SHA256SUMS-2.1.0.txt`:
  - `SnipyNest_2.1.0_x64-setup.exe`: 3,074,262 bytes, SHA-256 e53effc59a33bec7ebedcb657caecd1dcf22fccf11ccf8e72cf64217d42bbc02.
  - `SnipyNest-Companion-2.1.0.zip`: 46,292 bytes, SHA-256 dd45b3c169ecb2e02cc8a514f5ed864564d7d0aa486b1b19635e15634071c1ec.
- **Not checked:** installing the published installer on a clean machine or over 2.0.0, and loading the published Companion ZIP in Brave, Chrome or Edge.

# Verification: 2.1.0 second round, December 9, 2026

From the owner's report after installing 2.1.0: a duplicate picture after pasting into a terminal, the panel visible in a snip started from it, a white edge after Back from Settings, sections that needed Shift+wheel in a narrow window, and slow Companion captures.

**Cause found for the duplicate:** a clipboard probe on Windows 11 (a synthetic 8×2 picture put on the clipboard as a .NET bitmap) showed `CF_DIBV5` with a 124-byte header, BI_BITFIELDS, and the three colour masks again after the header. `dib.rs` skipped trailing masks only after a 40-byte header, so the picture was read 3 pixels to the right and saved as a new clip.

**Ran, all passing:**
- `pnpm check`; `pnpm test` (245 tests); `pnpm build`.
- `cargo test --locked --manifest-path src-tauri/Cargo.toml` (157 passed, 8 ignored measurements).
- `node extension/tests/e2e/run.mjs` in headless Microsoft Edge: 16 of 16 at 1x and 1.5x.
- `python scripts/build-public.py` (local-path check passed) and `python scripts/package-release.py` from 86f5d5e: `SnipyNest_2.1.0_x64-setup.exe`, 3,074,262 bytes, SHA-256 e53effc59a33bec7ebedcb657caecd1dcf22fccf11ccf8e72cf64217d42bbc02; `SnipyNest-Companion-2.1.0.zip`, 46,292 bytes, SHA-256 dd45b3c169ecb2e02cc8a514f5ed864564d7d0aa486b1b19635e15634071c1ec. Not installed or run. CI on 86f5d5e passed.
- Headless Edge with the real Library UI and synthetic data at 620, 520 and 420 px: no section off the edge, sections on 2 rows (counted as 3 distinct row tops including the Snip button row), no sideways scroll, Settings tabs wrapped. Screenshot viewed.

**New regression tests** (each fails without its fix):
- A V5 bitmap with its masks repeated after the header decodes unshifted (built from the probed layout); without the repeat nothing is skipped.
- A Companion PDF's picture copied again as a bitmap by another app brings the PDF back and adds no picture clip; a different picture is still saved.

**Measured (headless Edge, 2x, PDF, 2 runs each, before → after):** time outside the browser's capture calls (pre-pass, scrolling, waits) fell from about 2.0–2.5 s to 0.2–0.5 s per capture (long page 8016 px: 2.46 s → 0.2–0.3 s). Whole captures: long 7.5/8.6 s → 7.7/6.7 s; app shell 6.2/8.8 s → 5.6/5.6 s; smooth scroll 8.0/5.2 s → 5.2/5.2 s. In headless Edge each browser capture call took 0.15–1.6 s and dominates; encoding the PNG and the PDF together did not measurably shorten these short pages (0.4–1.1 s). Real browsers were not measured.

**Not checked (needs the owner):**
- Pasting a picture into Windows Terminal, and a Companion PDF capture pasted there: one clip each.
- Snip from the panel: neither the panel nor the toast in the frozen screen; Home during a snip does nothing.
- Back from Settings to the panel: no white edge or shift.
- Capture speed in Brave on real pages.

# Verification: 2.1.0 fixes on `fix/2.1.0`, December 9, 2026

From the owner's report on 2.0.0 (a busy PC with three displays). Plan and decisions: ADRs 0032–0034.

**Ran, all passing:**
- `pnpm check`; `pnpm test` (245 tests); `pnpm build`.
- `cargo test --locked --manifest-path src-tauri/Cargo.toml` (155 passed, 8 ignored measurements).
- `node --test extension/tests/*.test.mjs` (70 tests).
- `node extension/tests/e2e/run.mjs` in headless Microsoft Edge, now with the real manifest plus site access only: 16 of 16 at 1x and 1.5x (long page, app shell, WebGL, smooth scroll, route change, Element, Area, In 3 seconds).
- Headless Edge with the real Library UI and synthetic data: three rows ticked by clicking their checkboxes without any copy; the selection bar on one line in the 360 px panel; no sideways scroll in Settings; no Save button; "✓ Saved" after a change.

- `python scripts/build-public.py` (local-path check passed) and `python scripts/package-release.py`, from bfee2dd (the commit before this record): `SnipyNest_2.1.0_x64-setup.exe`, 3,073,080 bytes, SHA-256 f92889168314941a42d9f57df910fda94a3fcf77be4e7e7615d42d6a3b446dc7; `SnipyNest-Companion-2.1.0.zip`, 45,669 bytes, 16 source files, SHA-256 cc516a60cf8e444c48550ca9c90ef8af1d320d19b552f7a18a7b99a0359249ce. Not installed or run.

**New regression tests** (each written to fail on the 2.0.0 behavior where practical):
- Settings: stored files with an unreadable value keep every other value; browser single keys from 2.0 are dropped quietly; a key can't be both a global shortcut and a single key; auto-save, Back and the empty paste-rule guard in the Settings page.
- Library: clicking a checkbox ticks the row and never copies.
- Windows: a pushed-aside panel's reserved strip stops at a bottom taskbar. The outer-size save and restore of the Library window has no unit test; it was read in code and needs the hands-on check below.
- Win+V: a missed Win key-up never swallows the next V; Explorer keeps its other disabled letters; the uninstaller removes only the V and never during an update (a check of the installer script text, not a run).
- Database: list reads leave previews and paths out; a new image is not decoded again when the next one arrives; the list doesn't wait for a save.
- Toast: different pictures of the same document each get a toast (fails on the 2.0.0 rule); the same picture copied again later gets one but a quick restore doesn't; a marked browser capture always gets one; a busy clipboard is read again within 2 s with bounded retries; the toast is skipped only when the Library is in front.
- Companion: no optional or debugger permissions in the manifest; no capture window; the popup copies a handed-over capture once with the marker; a pending capture is copied once by the next popup; shortcut captures are copied in the page in parts that join back exactly (13 MB synthetic image); nothing is moved into an unfocused page; a page script that never answers ends the capture and the next one runs; the Shortcuts tile lists keys and shows the address when the browser refuses to open it.
- Installer: install and uninstall remove the old browser-key connection, only SnipyNest's own registrations and files.

**Measured:** saving a same-size 4K snip (synthetic frames, release build, median of 3): 572 ms with the alias fix, 645 ms before. No other speed claim is made; snip-to-overlay time and Win+V/Home response under load were not measured in this round.

**Not checked (needs the owner):**
- Win+V 30 times fast, also with an administrator window in front; the Explorer restart when the setting changes.
- Home and Page Up after a snip, after a restart, and after upgrading from 2.0.0 with real settings.
- Copying from Notion: the toast appears. The arrival log (`SNIPYNEST_PERF_LOG`) records why if it doesn't; Notion's exact cause is not confirmed.
- Popup and shortcut captures in Brave, Chrome and Edge reach the desktop with a toast; a page over 16 MB; the PNG badge copy after switching apps.
- Window mode with the taskbar at the bottom, at 125% and with auto-hide; three displays with mixed DPI.
- Installing the built installer over 2.0.0, and the cleanup of 2.0's browser-key files on a PC that used them.

**Known limits:** paste focus still waits up to 150 ms on the UI thread; the toast's pointer follower still asks the UI thread five times a second; large frames are still broadcast to the open popup during a capture; the installer is unsigned.

# Verification: 2.0.0 release, December 8, 2026

- **Merged:** pull request #25 (CI run https://github.com/Basantbhat162/snipynest/actions/runs/48080357055, passed) was merged into `main` as 246d334, a merge commit made locally by the owner with the GitHub noreply identity. The required review was bypassed by the owner, because GitHub doesn't let an author approve their own pull request. The merged tree is identical to the commit CI tested. Superseded pull requests #20–#24 were closed; #18 and #19 show as merged.
- **Release:** https://github.com/Basantbhat162/snipynest/releases/tag/v2.0.0, tag `v2.0.0` on 246d334, marked Latest and not a pre-release, at the owner's request. `docs/RELEASING.md` asks for a pre-release while hands-on acceptance is incomplete; the release notes list the open checks and say the installer is unsigned.
- **Assets:** built with `scripts/build-public.py` (local-path check passed) and `scripts/package-release.py`, from a tree identical to 246d334. Downloaded again from the release, both matched `SHA256SUMS-2.0.0.txt`:
  - `SnipyNest_2.0.0_x64-setup.exe`: 3,052,337 bytes, SHA-256 ec23c8f57eecd24924f60d3c80698c424342d3870592eb0158273a0cf49fbf0c.
  - `SnipyNest-Companion-2.0.0.zip`: 50,488 bytes, 19 source files plus LICENSE and THIRD_PARTY_NOTICES.md, SHA-256 f6ada6d2d00c748a76edf80f3d2b90033b18833eb3cde45f3eea6f860f007eaf.
  - The checksum file has Windows line endings, so `sha256sum -c` on Linux needs them removed first. `package-release.py` now writes Unix line endings for future releases.
- **README images:** six WebP images in `docs/images/` (25–186 KiB each, 650 KiB total), taken in headless Edge at 2x from the real UI with synthetic data (`tests/showcase-data.ts`, canvas-drawn pictures, made-up clips). The Companion popup ran with a stubbed browser API. Each was viewed before committing; none shows personal data.
- **Not checked:** installing the published installer on a clean machine, upgrading from 1.5.1, and loading the published Companion ZIP in Brave, Chrome or Edge.

# Verification: owner's report and a 30-person user panel, December 8, 2026

- **What changed** (ADR 0031):
  - **Editor:** the hint, the crop bar and zoom sit in a bar under the image; nothing covers the image. Edit opens with the drawing tool used last (Box the first time); Quick edit and the screen snip still start on Crop. Apply crop stays greyed until the area changes.
  - **Capture toast:** follows the pointer to the display it is on, keeping its corner. A toast shown again (closing the Library, the tray) clears Delete's Undo and says "Latest capture". The window is subclassed so it can never paint a Windows caption, and it is erased to transparent on every show.
  - **Paste:** never with one of SnipyNest's own shortcuts. With History on Ctrl+Shift+V (the default), text to Windows Terminal and VS Code's terminal is pasted with Shift+Insert.
  - **Library:** the empty Recent view names the snip shortcut.
  - **Shortcuts:** Settings records the keys pressed in a shortcut field. Shortcuts may be Home, End, Page Up, Page Down, Insert, Print Screen, Pause, Scroll Lock or F1–F24, alone or with modifiers (`parse_shortcut`, mirrored in `src/lib/shortcuts.ts`). A key alone gets a warning naming what it does in other apps. The owner chose Home for the Library, Page Up for the snip and Win+V for the clipboard; the defaults are unchanged. Tests cover parsing on both sides, the recorder and the warnings. On the owner's machine, another running program already held Home, Page Up and Page Down (Windows refused them with error 1409 before SnipyNest started); End, Print Screen, Scroll Lock and F24 were free. Which program holds them was not found. SnipyNest names a refused shortcut in its existing conflict message.
  - **Debug builds only:** with `OMNICOPY_DATA_DIR` set, a debug build uses its own instance lock, so it can run beside the installed app. `SNIPYNEST_DEV_CAPTURABLE=1` lets the toast be screenshotted.
- **User panel:** 30 simulated people, ages 10 to 35, kept locally in `reviews/2026-12-08-user-panel/` (git-ignored). 15 findings (13 verified in code or screenshots, 2 likely), 3 dropped; 24 of 30 still using it on day 7. All four owner issues confirmed.
  - **Not fixed, needs the owner:** the default shortcuts take Save As (Ctrl+Shift+S), paste as plain text (Ctrl+Shift+V) and Paste Special (Ctrl+Alt+V) from Office, Adobe apps, browsers and Slack. This caused four of the six drop-offs.
- **Automated checks:** `pnpm check`, `pnpm test` (238) and `pnpm build` passed. `cargo test --locked` passed (142, 7 ignored as before).
  - **New tests:** a toast shown again doesn't repeat "Moved to Trash"; Edit opens on the remembered drawing tool; the hint, crop bar and zoom render in the bar under the image; Apply crop waits for a change; the opening tool is stored and ignores Crop, Select and Pan; the toast keeps its corner when it follows the pointer to a 200% display, and back; no paste uses one of SnipyNest's shortcuts.
- **UI harness (headless Edge, synthetic image):** at 1202, 1366 and 390 px the crop bar, hint and zoom no longer overlap the image.
- **Title strip, debug build on the owner's machine:** with `SNIPYNEST_DEV_CAPTURABLE=1` and a scratch data folder, the light "SnipyNest Capture Pad" strip was reproduced behind the card. It appeared 20–160 ms after the first show, while the window style already had no caption, and a later repaint removed it. After the fix (erase after the show, then at 120, 420 and 1120 ms):
  - the strip pixel, sampled every 100 ms for 2 s over three starts, was clean every time;
  - the strip stayed away when a test script put the caption styles back and sent the frame-paint messages.
  - Screenshots stay in the session scratch folder because they show the desktop.
- **Following the pointer:** in the same runs the toast moved by itself to the display the pointer was on, keeping its bottom-right corner. Nobody moved it by hand or watched it on three displays.
- **Not checked:** the terminal paste with Shift+Insert in Windows Terminal, PowerShell and Claude Code; the editor in the installed app; the toast following the pointer while being dragged or hovered. The owner checks these by hand.
- **Installer:** `python scripts/build-public.py` built `SnipyNest_2.0.0_x64-setup.exe` with these fixes and the shortcut recorder (2.91 MiB, SHA-256 83903306414e4667b1d1c3c12b121132f7dc90ad94dc5b9f289419ee4067fd8a) and passed its local-path check. It is kept in the git-ignored `artifacts/phase-8b/`. It was not installed or run here.

# Verification: redesign Phase 8: the Companion, December 8, 2026

- **What changed** (ADR 0030):
  - **Full-page method:** the one-go render (`chrome.debugger`, optional permission, tiles from `Page.captureScreenshot`) or scroll and stitch, with a fallback from the first to the second.
  - **Page preparation** (`extension/page-capture.mjs`): Pause animations, lazy content, Lenis and transform-scroller handling, inner-scroller unrolling for the render.
  - **No dead ends:** panels past the window edge are scrolled into view or trimmed, the largest of several panels is used, and a route change stops the capture.
  - **New modes:** Area, Element and In 3 seconds.
  - **Popup:** redesigned to the prototype, with a first-time render explanation and a protected-page view.
  - **Settings:** a Full-page method choice.
  - **Limits:** 120 frames and a scaled deadline.
- **Automated checks:** `pnpm check`, `pnpm test` (233, of which 75 are Companion tests) and `pnpm build` passed. `cargo test --locked` passed (140 passed, 7 ignored); there were no Rust changes.
  - **New simulated tests:** both engines, the fallback without showing the render error, "Use the slower way", several panels, a trimmed 100vh panel, route change, the countdown and its cancel, Area, Pause animations on and off, and the popup's first-time, More, and protected-page views.
  - **Changed tests:** the old "several scrolling panels" error test now checks that a chosen off-screen panel gives "Scroll the panel into view". The animation test checks that Pause animations is its own removable style.
- **Real browser:** `pnpm test:companion` loaded an unpacked copy into headless Microsoft Edge 158 and passed 26 of 26 captures at 100% and 150% scale.
  - **Pages:** a long page (fixed header, 100vh hero, reveal-on-scroll bands, JavaScript lazy image), an app shell with an inner scroller, WebGL, a Locomotive-style scroller, and a client-side route change.
  - **Engines:** each page with both engines.
  - **Modes:** Element with both engines, Area, and In 3 seconds.
  - **What each check looked at:** the PNG's colour columns, row by row. Reveal bands are complete, the lazy image is present, the header appears once, the hero isn't stretched, the app shell's footer is reached, WebGL shows, and the route change is refused.
  - **Found and fixed by this suite:** the debugging bar shrinks the viewport while it shows and stays about 5 seconds after the render. A scroll capture started in that time failed with "The browser size changed". It now waits for the bar to close.
- **Popup look:** 344 px at 100% and 150%, light and dark; ready, More, first-time, busy, error and protected-page views in headless Edge. Forced colours were emulated once (dark). The popup has a fixed width, so the 390–1920 px layout widths don't apply.
- **Not checked:**
  - Brave, Chrome or Edge with a person at the keyboard: the real permission prompt, the debugging bar, the clipboard and desktop ingestion.
  - Real sites against GoFullPage.
  - The Lenis `stop()` path (no fixture).
  - Element and Area by keyboard only (Enter falls back to Full page or Visible area).
  - CPU slowed 4×.
- **Not done:** chunked delivery over native messaging, overlap matching between frames, and growing pages.
- **Delivered:** `artifacts/phase-8/SnipyNest-Companion-2.0.0-phase8.zip`, git-ignored. The desktop installer is unchanged since Phase 7b, because the installer does not bundle the extension.

# Verification: redesign Phase 7b: the Quick edit editor, December 8, 2026

- **What changed:** the editor's chrome follows the approved round 3 prototype.
  - **Title bar:** the title and image size, Larger window (not from the panel), Full screen and Close. When the editor is docked from the side panel, dragging the title moves its frameless window (`move_utility_window`, now allowed for `main`).
  - **One toolbar:** `src/components/annotator/QuickBar.tsx` holds Select, Crop, Pen, Highlight, Arrow, Box, Text, Redact and Step, the colour and size popover, Undo, Redo, Copy, Save, and More (Line, Ellipse, Pixelate, Pan, zoom, Save PDF). A tool chosen from More shows in the bar while it is active. Menus follow `menuGuard`: a press outside More, the ⋯ included, only closes it; Escape and Tab close it and return focus to ⋯.
  - **Floating:** the hint (bottom left), the zoom group (bottom right) and the crop bar (Adjust edges / Draw area, ratio, size, Cancel or Whole image, Apply crop) float over the image. The old footer and tool row are gone (`EditorFooter.tsx`, `ToolOptions.tsx` removed).
  - **Text in place:** the Text tool types into a textarea drawn at the click, in the label's font, size and colour. Enter, Escape, or a click elsewhere commits the label; Shift+Enter adds a line. A click on a label with Text reopens it, and a drag moves it. Select double-click reopens it. Emptying a label removes it. Each commit is one undo step. The snip overlay keeps its own text field.
  - **Docked:** opened from the side panel, the editor asks for its own large window on open and docks back on close (moved from `Library.edit` into the editor, so the Capture toast's Edit gets it too).
- **Checks:** `pnpm check`, `pnpm test` (220), `pnpm build` and `cargo test --locked` (140 passed, 7 ignored) passed. The editor tests now open More for Line, Ellipse, Pixelate, Pan and Save PDF, and use the Copy and Save labels.
- **Visual and gesture check:** `tests/ui-harness.html?surface=crop` in headless Edge through the DevTools protocol, CPU slowed 4×:
  - 1920, 1366 and 980 px in dark and light, 390 px dark, and forced colours. No horizontal overflow, and no toolbar control off screen; at 390 px the toolbar wraps to two rows and the crop bar wraps.
  - More: opens with focus on its first item; ⋯ again, Escape (focus back on ⋯, editor stays open) and a press on the image each close it.
  - Colour popover: opens; the colour button again closes it.
  - Text: a click opens a focused field; typing then Enter places the label and enables Undo; a click on the label reopens it with its words; Escape commits without closing the editor; a drag moves it without opening it; Select double-click reopens it at the new place; a second Escape closes the editor.
  - The screenshots stayed local and are not committed.
- **Installer:** built from commit 162db08 with `python scripts/build-public.py` (2.90 MiB, SHA-256 c099e29462ce066766490c46505dfb6158be7e6610ce122383569f938ef69ca6) and kept in the git-ignored `artifacts/phase-7/`. It was not installed or run here.
- **Not verified:** the docked editor window on Windows (size, centring, moving by the title, docking back), text placement against the exported PNG at 125–200% display scale, IME input in the label field, and Narrator.

# Verification: redesign Phase 7: the side panel, toast Delete, popup drag and paste fix, December 8, 2026

- **What changed:** ADR 0029.
  - **Side panel:** the Library window is dressed as a panel on the right or left edge of the monitor's work area: no frame, no taskbar button, DWM rounded corners, 320–600 px wide. It hides 90 ms after focus moves to another process, unless Keep open is on. With Keep open on, Push other windows aside reserves the strip as an AppBar. "Open as a window", Trash and Settings show the normal Library window.
  - **Panel rows:** click copies, Enter copies, → previews, ← closes the preview, drag into any app. Edit, Copy, Pin and ⋯ appear under the pointer. ⋯, right-click and Shift+F10 open the Clip menu, placed from a rectangle taken at click time; it flips above near the bottom and scrolls when tall. The Library window gets the same right-click menu.
  - **Menus:** a press outside an open menu, the ⋯ that opened it included, only closes it; the click that follows is swallowed (`src/lib/menuGuard.ts`, shared with the clipboard popup). Wheel, blur and resize close menus; Home/End move within them.
  - **Capture toast:** Delete (with Undo, Delete and Ctrl+Z keys), and no Windows caption: Tao keeps WS_CAPTION/WS_SYSMENU on undecorated tool windows, so `strip_frame` removes them for the toast and the clipboard popup.
  - **Clipboard popup:** drag a row into any app; the popup closes when the drag starts.
  - **Paste fix (ae1537e):** the paste guard reads the clipboard sequence after CloseClipboard, so a paste from the popup is no longer reported as "The clipboard changed".
- **Checks:** `pnpm check`, `pnpm test` (220, including 2 new menu-guard tests), `pnpm build` and `cargo test --locked` (140 passed, 7 ignored) passed. New Rust tests cover panel bounds, scale and width limits, a narrow display, the AppBar strip, and the caption-free style.
- **Visual and gesture check:** `tests/ui-harness.html?layout=panel` in headless Edge through the DevTools protocol, CPU slowed 4×:
  - 320 (docked left), 380 and 600 px; dark, light and forced colours. No horizontal overflow; the header buttons and the six filter chips fit on one line at 320 px.
  - Panel options: opens; pressing ⋯ again closes it; Escape closes it and returns focus to ⋯; a press on a row closes it without copying the row.
  - Row ⋯: opens in view; pressing it again closes it. Right-click on the last row opens the menu above, in view; Escape closes it. Shift+F10 opens it for the active row.
  - The Images chip shows only images; → opens and ← closes the preview.
  - The screenshots stayed local and are not committed.
- **Installer:** `python scripts/build-public.py` built `SnipyNest_2.0.0_x64-setup.exe` with the toast, popup drag and paste fix, but before the side panel (2.89 MiB, SHA-256 648ea7168f4448875ffb68fd590ed8bb492450988d97fd9acdeeadb915277f8e). It is kept in the git-ignored `artifacts/phase-7/`. A second build from commit 50f72bc includes the side panel and row menus (2.90 MiB, SHA-256 73699e89a5bc7d2332a39635127db359215a2d24832faa2583d779db4261c23c), in the same folder. Neither installer was installed or run here.
- **Not verified:** the real panel window on Windows: placement on each of three monitors, mixed DPI, rounded corners, focus-loss hiding, the AppBar push and its release on exit, resizing by the edge, and the editor opening as a centred window from the panel and docking back. Paste from the popup into Notepad, a browser and Windows Terminal; the toast's Delete/Undo and caption removal on the installed build; dragging from the popup into Explorer, WhatsApp or a browser. Narrator announcements.

# Verification: redesign Phase 6: snip freeze and the Capture toast, December 8, 2026

- **What changed:** ADR 0028.
  - **Snip freeze:** Screen snip now shows the captured desktop at once in native windows, one per display, while the overlay loads underneath. The freeze closes 120 ms after the overlay shows. Escape on the freeze cancels the snip.
  - **Faster capture:** `capture_frame` uses a DIB section instead of GetDIBits.
  - **Fewer round trips:** the `region-start` event carries the snapshot.
  - **Capture toast:** it replaces the Capture Pad. It shows the picture (click to edit, drag to share); "Copied to clipboard", "Saved to Library" or "PDF saved to Library" with the size; Open Library; Dismiss; Edit or Open; and **Save as…**. Save as is the Windows Save dialog: PNG original, JPEG or PDF for an image, PDF for a PDF capture.
  - **Copied or saved:** `image_arrived` now says whether the capture was copied.
  - **Renames:** the Pad settings now name the toast.
- **Checks:** `pnpm check`, `pnpm test` (216), `pnpm build` and `cargo test --locked` (135 passed, 6 ignored) passed.
  - **New Rust tests:**
    - `snip_freeze`: a display paints its own part of the frame, checked pixel by pixel in a memory DC. This caught that `StretchDIBits` counts source rows from the bottom.
    - `save_as`: typed extensions and the picked file type decide the format; PNG is the untouched original; JPEG and PDF are valid.
    - The toast placement test was updated for the larger window.
  - **New JS tests:** `tests/capture-toast.test.mjs` (5) replaces `tests/pad-lifecycle.test.mjs`. It covers listeners attached before the first read and stale responses ignored; one native share per gesture; Dismiss and Open Library, with no window action during a share; Edit for an image and Open for a PDF; Save as naming the saved file; and the wording for copied, saved, PDF, several new captures and paused saving.
  - `tests/region-session.test.mjs` now sends the snapshot in the start event. `tests/capabilities.test.mjs` checks the toast's grants, including `save_clip_as`.
- **Capture timing on the owner's PC** (three displays, 4366 × 1920 bounding box, release build, `live_desktop_capture_timing`; only reads pixels into memory):
  - the old capture: median 72–74 ms;
  - the DIB section: 56–69 ms across runs;
  - per-display parallel capture, tried and dropped: 58–67 ms, no reliable gain;
  - the BMP copy for the overlay: about 5 ms.
- **Browser check of the toast:** headless Edge ran the UI harness (`?surface=pad`) at 296 × 262. It covered 1×, 1.25×, 1.5× and 2× scale, light, dark and forced colours. All 17 checks passed:
  - every element inside the card, with no scrolling;
  - the detail line is not cut off;
  - every control has a name;
  - Save as reports the file;
  - keyboard focus is visible;
  - Escape dismisses, and Open Library works;
  - no page errors.
- **Installer:** `scripts/build-public.py` built `SnipyNest_2.0.0_x64-setup.exe` (3,026,451 bytes, unsigned; SHA-256 `93ce4986d0bc3ff27e9bebb13b497c95739bdec86d175bd2eb7fa9599551714b`) from this branch and passed the local-path check. Local only, not installed.
- **Not checked:**
  - **The installed app on the owner's PC:**
    - the hotkey-to-freeze and hotkey-to-overlay times (`SNIPYNEST_PERF_LOG`, steps `snip: frozen` and `snip: shown`) against the plan's 100 ms gate;
    - that the freeze lines up pixel for pixel with each display, including the portrait one;
    - that the overlay replaces the freeze without a flash;
    - Escape during the freeze;
    - the toast's corner placement, transparency and shadow on Windows;
    - the Save dialog;
    - dragging from the toast.
  - **Not built:**
    - DXGI Desktop Duplication;
    - per-display WebView overlays with selections handed between them.
  - Narrator.

## Earlier verification

# Verification: redesign Phase 5: the Library, December 8, 2026

- **What changed:** ADR 0027. The `main` window is now the Library: a normal Windows window (title bar, taskbar button, Alt+Tab, Snap, resizing, minimum 380 × 420) that opens centred at 1100 × 720 and remembers its place in `library-window.json`. It replaces the right-edge History sidebar; Peek and Pinned modes, the pin button and the custom title bar are gone. The shortcut and tray toggle it, X and Escape hide it, and a snip hides it and shows it again afterwards. Inside: sections with counts, a header count (`count_clips`), search, an endless grouped list or a grid, a preview pane, a selection bar, Trash with Undo, "Move all that match to Trash…", and Settings as pages. New storage kind `words` (text and code) and `link_clips` in the statistics. The popup's "Show in History" and "Open History", the Pad button and the shortcut list now say Library. Sidebar-only rules were removed from `App.css` (27.3 KB → 15.4 KB).
- **Checks:** `pnpm check`, `pnpm test` (216), `pnpm build` and `cargo test --locked` (132 passed, 5 ignored) passed.
  - New tests: `tests/library-model.test.mjs` (11: section counts, day groups, list and grid items, the key map in list, grid, search and Trash); `tests/history.test.mjs` rewritten (8: loading more without repeats, newest request wins, refresh in bounded chunks, the Text and Trash filters); two Settings tests (tab keys; Save hidden on About). Rust: six placement tests (first start, small display, restore, partly off screen, another display with a different scale, missing display) and `library_views_count_and_list_the_same_clips` (each section's count matches its list, including `words`).
  - `tests/capabilities.test.mjs` checks the main window's new grants; `tests/clip-card.test.mjs` was removed with the card it tested.
- **Browser check:** headless Edge drove the UI harness (`tests/ui-harness.html`, 122 synthetic clips) — 136 checks, none failed. Widths 390, 800, 1100, 1366, 1440 and 1920 px; 1×, 1.25×, 1.5× and 2× scale; light, dark and forced colours; reduced motion. No sideways overflow at any size; the preview is beside the list from 1001 px and opens over it below; at 390 px the sections become a row. Keyboard: arrows, Page Up/Down, Home (back to the top with its heading), End (loads all 122), Space and Shift+arrows select, typing starts a search, Ctrl+F and Ctrl+K focus it, ↓ returns to the list, Alt+2 copies the second clip, Delete then Ctrl+Z restores, Escape clears the preview, selection and search in that order. Grid columns follow the width; the More menu, Trash, Empty Trash dialog, Restore, Settings tabs and the empty state work. No page errors.
  - Forced colours showed white-on-white text on accent buttons (system colours are kept, and the text backplate is white). Fixed for the Library's and the dialogs' primary buttons and re-checked.
- **Speed (production build of the harness, CPU slowed 4×, 122 clips):** ArrowDown work p95 26.6 ms at 1366 px and 33.8 ms at 1920 px (median 20.5 and 23.2 ms); scrolling two rows p95 20.2 ms and 20.9 ms; grid ArrowDown p95 39.4 ms, scrolling 26.5 ms. Before deferring the preview, ArrowDown at 1920 px measured p95 60 ms; without the preview pane it is about 20 ms. A development-build run measures about 5× slower and is not used.
- **Bundle:** main page JavaScript 174.3 KB (51.0 KB gzip) plus the shared editor and React chunk; the popup's own code is unchanged at 23.8 KB.
- **Installer:** `scripts/build-public.py` built `SnipyNest_2.0.0_x64-setup.exe` (2,992,072 bytes, unsigned; SHA-256 `b0befb99faa766973d6faa2c225a2fc4f74ac5210857aee5eda44f8aa56bc8f5`) from this branch and passed the local-path check. Local only, not installed.
- **Not checked:**
  - The installed app on the owner's PC: first-start centring, saved bounds after a restart, opening on the display under the pointer, mixed-DPI moves (Windows rescaling), Snap and maximize, taskbar and Alt+Tab, the window hiding during a snip and coming back, native drag from rows and tiles, and the tray click. The owner checks these by hand.
  - Memory with the larger main window; Narrator.
  - Real Brave, Chrome or Edge: the harness runs the page in headless Edge only.

## Earlier verification

# Verification: redesign Phases 3–4: the clipboard popup, December 8, 2026

- **What changed:** ADR 0026. Quick Clipboard is now its own `clipboard` window with its own page (`clipboard.html`, `src/clipboard/`). It loads hidden at start, keeps its list current while hidden, and opens below the text cursor (or at the pointer) without a resize or remount. The UI is the approved prototype's Native list: search, filter chips (All, Text, Images, Links, Files, Pinned), 48 px rows, preview, row and header menus, pause, "Don't save the next copy", Clear unpinned with Undo, Delete with Undo, and the key map in README. The main window no longer hosts it. New commands: `set_capture_paused`, `open_clip_link` (http and https only). `show_quick_clipboard` is gone. The "Text" filter now includes code, and "Files" is new.
- **Checks:** `pnpm check`, `pnpm test` (203), `pnpm build` and `cargo test --locked` (125 passed, 5 ignored) passed.
  - New tests: `tests/clipboard-popup.test.mjs` (13) covers single-flight paste, stale-search protection, copy-only sessions, the key map (IME, repeated Enter, Ctrl+C on selected search text, Alt+1–9, preview arrows), Escape layering, Clear and Delete with Undo, reset on close, and failures. Rust tests cover placement below and above the cursor, scaling and negative mixed-DPI work areas, the "Text" filter, and which links may open. `tests/capabilities.test.mjs` now includes the `clipboard` window and checks that it cannot delete permanently, erase data, change settings or capture.
  - The old `tests/quick-clipboard-interaction.test.mjs` was removed with the component it tested; its cases moved to the new test file.
- **Browser check:** headless Edge drove the UI harness (`tests/ui-harness.html?surface=quick`, synthetic clips) at 360 × 460 and 1×, 1.25×, 1.5× and 2× scale, light and dark, forced colours, and a short 360 × 340 window. Nothing overflowed and there were no page errors. Keyboard: focus starts in the search, arrows move the selection and `aria-activedescendant` follows, → and Escape open and close the preview, search highlights the match, Escape clears the search, Ctrl+K opens the row menu with focus inside it, Escape returns to the search, ⋯ on the last visible row opens a menu next to it and inside the window, Tab stays inside the popup, Clear asks first and Undo restores, and Enter pastes once. Empty and error states show.
- **Speed (production build, CPU slowed 4×):** ArrowDown median 9.9 ms, p95 16.8 ms of work; scrolling two rows median 15.3 ms, p95 34.1 ms. A first development-build run measured 114 ms per arrow; rows are now memoised and the date formatter is cached.
- **Bundle:** the popup's own code is 25.3 KB (8.3 KB gzip). With React and the Tauri API, shared with the main page, it loads 251.5 KB (79.7 KB gzip) of JavaScript, over the plan's 120 KB target; React DOM alone is most of it.
- **Installer:** `scripts/build-public.py` built `SnipyNest_2.0.0_x64-setup.exe` (2,983,627 bytes, unsigned; SHA-256 `f8852d5bd655190c7439c8f0f1b37f5377c5b6cb9968d64280c480fec7d2be99`) from this branch and passed the local-path check. Local only, not installed.
- **Not checked:**
  - The installed app: the hotkey-to-visible time (`quick: start → shown → first_paint`, `SNIPYNEST_PERF_LOG`), idle memory with the extra WebView, caret placement in real apps (Notepad, Word, Chrome, Windows Terminal), blur closing, mixed-DPI moves between monitors, and paste from the new window. The owner checks these by hand.
  - The forced-colours screenshot predates the search-box border fix.
  - Narrator.

## Earlier verification

# Verification: redesign Phase 2b: paste everywhere, December 8, 2026

- **What changed:** ADR 0025. Quick Clipboard picks paste keys by destination and clip, can paste a stored file's path into terminals, refuses to send keys to apps running as administrator and says so, and waits for focus with one `AttachThreadInput` retry. Settings › Shortcuts › Paste has "Images in terminals" and per-app keys.
- **Checks:** `cargo test --locked` passed 122 tests (5 ignored). New tests: window classification, the key table for every destination and clip kind, path mode, per-app overrides and their validation, the guard order (an elevated app, like a closed app, lost focus, held keys or a changed clipboard, receives no input), settings serialisation, and the integrity check on the test process itself. `pnpm check` and `pnpm test` (192) passed.
- **Installer:** `scripts/build-public.py` built `SnipyNest_2.0.0_x64-setup.exe` (2,966,280 bytes, unsigned; SHA-256 `a25dbe3425d6844bd6e741b5aa26a6c965517842996b706a6f21ac8565020135`) from this branch, which includes Phase 2, and passed the local-path check. Local only, not installed.
- **Not checked (owner's hands-on matrix):** Notepad, Word, Chrome; Windows Terminal with PowerShell and Claude Code (text, and image showing `[Image #1]`); the legacy console; Git Bash; VS Code's terminal; an administrator PowerShell window (expect the message, no keys).

## Earlier verification

# Verification: redesign Phase 2 installer build, December 8, 2026

- `scripts/build-public.py` built `SnipyNest_2.0.0_x64-setup.exe` (2,957,121 bytes, NSIS, unsigned) from the Phase 2 branch and passed its local-path check. SHA-256: `a72a2eaab6fc82c67e4555160cdb343898978b8ecc7e5dfb0a7c83c603e3071e`. The copy is local only (`artifacts/` is git-ignored).
- **Not checked:** installing it, the uninstaller checkbox, and every window's commands at run time (ADR 0024). The owner runs these by hand.

## Earlier verification

# Verification: redesign Phase 2, step 4: per-window permissions and release CSP, December 8, 2026

- **What changed:** ADR 0024. An app command manifest in `build.rs`; separate capabilities for the main window, the Capture Pad and the snip overlay, each granting only the commands its interface calls; `opener:default` removed; the release CSP no longer allows `localhost:1420` (kept in `devCsp`).
- **Checks:** `cargo test --locked` built with the new manifest and capabilities (tauri-build validates every permission name) and passed 117 tests (5 ignored). The new `tests/capabilities.test.mjs` (7 tests) passed: it derives each window's commands from its imports and requires exact grants. A first run caught a missed command hidden behind a nested generic type; the test was fixed and the grant was already present.
- **Not checked:** the installed app. Every surface must be exercised once (history, Quick Clipboard, editor, Settings including key recording and browser connection, Pad, snip overlay) to confirm no command is refused at run time.

## Earlier verification

# Verification: redesign Phase 2, step 3: Erase all data, December 8, 2026

- **What changed:** Settings › Privacy › Erase all data (hold 1.5 s by pointer, Space or Enter) deletes every clip and stored file, rebuilds the database file, shreds dragged files and upgrade backups, clears the WebView's cache and storage (drafts, theme), hides the Pad and keeps settings. The uninstaller's checkbox now reads "Also delete my clipboard history and settings" and also removes the legacy data folder where history lives (it previously removed only the bundle folders, so history stayed).
- **Checks:** `cargo test --locked` passed 117 tests (5 ignored), including a new test that erases text, Trash and an image, then checks the raw database and log bytes, the empty image folder and the kept settings. `pnpm check` and `pnpm test` (185 tests, including the hold timing: early release cancels, key repeat does not restart) passed.
- **Not checked:** the button on screen, clearing WebView data in the running app, and the uninstaller (the installer was not rebuilt in this step).

## Earlier verification

# Verification: redesign Phase 2, step 2: real deletion, December 8, 2026

- **What changed:** ADR 0023. Secure delete in SQLite and the search index, incremental vacuum and a log checkpoint after deletes, overwrite-then-delete for images, PDFs, previews, upgrade backups and dragged files, and `no-store` for clip images.
- **Regression first:** a new test writes a synthetic marker, empties Trash and searches the raw `test.db` and `test.db-wal` bytes. With secure delete turned off it failed; with the change it passes.
- **Checks:** `cargo test --locked` passed 116 tests (5 ignored), including the deletion test, the backup clean-up test, the drag-session sweep test and two erase tests.
- **Not checked:** an installed upgrade from 2.0.0 (the one-time `VACUUM` time on a large history), drops into real apps within the five-minute grace period, and SSD behaviour.

## Earlier verification

# Verification: redesign Phase 2, step 1: privacy check before storage, December 8, 2026

- **What changed:** copies are checked before they are stored (ADR 0022): ignore next copy, password managers and user ignore rules, and secret detection. Window titles are off by default and turning them off clears stored titles. Settings has a Privacy page; the tray has "Ignore next copy".
- **Checks:** `cargo test --locked` passed 111 tests (5 ignored), including 13 new privacy tests (provider formats with synthetic keys built at run time, private keys, JWTs, connection strings, assignments, references and placeholders, everyday copies that must not match, the scan limit, rules and the one-time skip) and a database test for window titles. `pnpm check`, `pnpm test` (183 tests, including the new list and notice tests) and `pnpm build` passed.
- **Not checked:** the installed app on Windows, copies from real password managers and browsers, the Privacy page on screen, and false-positive rates on real clipboard history.

## Earlier verification

# Verification: redesign prototype, design-skills review pass, December 8, 2026

- **What changed:** the round 2 prototype (`design/prototype/`, not app code) was reviewed against public design skills, read from their sources and not installed into the repository:
  - Used: Jakub Krehel's interface skills (better UI, typography, colours, accessibility), Emil Kowalski's animation standards, transitions.dev's open/close guidance, and aiforui's break-UI, layout-shift and animation reviews.
  - Not used: tasteskill and stageshow, which target landing pages and marketing layouts rather than tool windows.
- **Fixes from the review:**
  - Deleting a clip shows an Undo toast that stays until it is used or dismissed; other toasts leave after 5 s and pause while hovered or focused, and every toast has a Dismiss button.
  - Deleting for good (one clip, several, or Empty Trash) asks first in a modal dialog that starts on Cancel and returns focus to where it came from. A stale dialog can no longer linger behind a new one.
  - "Hold to erase all" works by holding Space or Enter, and stops on release or focus loss.
  - Hover styles apply only on devices that can hover. Small handles have a larger hit area. Headings and paragraphs use balanced wrapping. Interface text uses typographic apostrophes; counts use proper plurals.
  - The editor announces the selected mark to screen readers. Extension Area mode: Enter captures the visible area, and the hint says so.
  - The clipboard popup fits short screens (it was cut off at 200% zoom). Library thumbnails were invisible and the editor's number fields were 14 px wide; both fixed. Narrow sidebars, tabs and the tool rail scroll with thin scrollbars instead of clipping.
- **Checks in headless Edge** (`node design/prototype/check.mjs`, each group in a fresh browser): 53 layout runs with no overflow, off-screen or clipped content and no text below WCAG AA contrast, now also at 320 px and 200% zoom. The new safety group checks the persistent Undo toast, the confirm dialog (Escape keeps the Trash, confirm empties it), keyboard hold-to-erase and the editor announcement.
  - CPU slowed 4x: editor drag worst frame 50 ms (1 of 65 over 34 ms); clipboard search typing had one 103 ms long task; library scroll through 1,000 clips had 8 of 160 frames over 34 ms (worst 50 ms), and typing a library search one 137 ms long task. The groups that had failed on timing passed when run again alone.
  - Fixed waits in the checks were replaced by waits for the expected state, and a stalled screenshot is retried once, because a full run on a busy machine failed three groups on timing alone.
- **Not checked:** Brave, Firefox, Narrator, touch, real mixed-DPI monitors, and the real app (nothing in `src/` changed).

## Earlier verification

# Verification: redesign Phase 1 prototype, round 2, December 8, 2026

- **What changed:** the design prototype (`design/prototype/`, not app code) gained the Library with Settings, the Editor and the browser extension popup. The snip preview's Edit button and the clipboard's Edit, Library and Settings items now open those screens.
- **Checks in headless Edge** (`node design/prototype/check.mjs`, every group in a fresh browser):
  - Library, Settings, Editor and extension at 390, 1366, 1440 (dark), 1920 px, 150% scale and 1366 dark: no page overflow, nothing off-screen or clipped, no text below WCAG AA contrast (lowest 4.64).
  - Library keyboard: one Tab stop for the whole list; arrows, Space to select, Delete to Trash, Ctrl+Z restores with focus kept; End reaches row 1,000; settings tabs move with the arrow keys.
  - Editor text, at 1366 and 390 px: click types in place; the label drags while the Text tool is on; double-click edits it again; the corner handle resizes it; three Ctrl+Z steps return it to where it was typed.
  - Extension at 1366 and 390 px: ready, first-run permission explainer, capturing with Cancel, done, Esc closes and returns focus, desktop app closed, protected page, and Area drag. No page errors.
  - Forced colours and reduced motion for the three new screens: selection outlines show, nothing animates.
  - CPU slowed 4x: editor box drag and pen had no frame over 34 ms. Library scroll through 1,000 clips had 4 to 8 of 160 frames over 34 ms (worst 67 ms); typing a search had one long task of 104 to 129 ms; grid scroll had at most 3 slow frames.
  - The round 1 checks still pass (clipboard layout, keyboard, row-menu regression, states, reduced motion, forced colours, snip).
- **Chrome:** the round 2 layout, Library keyboard, editor text and extension groups also passed in Chrome.
- **Not checked:** Brave, Firefox, Narrator, touch, real mixed-DPI monitors, and the real app (nothing in `src/` changed). The multi-monitor snip is not mocked in the prototype; it is built and measured on the owner's three monitors in Phase 6. In one long run the Library speed group timed out once in headless Edge; it passed in three separate runs.

## Earlier verification

# Verification: redesign Phase 0 baseline, December 7, 2026

- **Memory, installed 2.0.0 (release build at idle in the tray):** `scripts/measure-memory.ps1` sampled the app and all its child processes for 10 seconds: 9 processes (8 WebView2), **304.4 MiB private memory**, 617.1 MiB summed working sets (shared pages are counted more than once), and no measurable CPU time over the window. History had been opened earlier in that session, so this is not a cold-start figure. The redesign budget is 120 MiB private at idle.
- **Clipboard privacy markers:** `scripts/clipboard-formats.ps1` lists the formats on the clipboard without printing content. A synthetic copy carrying `CanIncludeInClipboardHistory = 0` was listed with its value, and plain text showed no marker.
- **Not checked yet:**
  - Whether Chrome's and Edge's own "Copy password" buttons add a privacy marker. That needs a real saved password; the owner runs the script right after copying one.
  - Latency baselines (`SNIPYNEST_PERF_LOG`). They need the hotkey flows driven on the desktop, and are recorded at the start of Phase 3 against the same build as the after-numbers.

## Earlier verification

# Verification — SnipyNest 2.0.0 release preparation, December 7, 2026

- **Version:** 2.0.0 is aligned across `package.json`, `src-tauri/Cargo.toml` (and `Cargo.lock`), `src-tauri/tauri.conf.json` and `extension/manifest.json`. The README, Companion README and ARCHITECTURE headers are updated.
- **ADRs:**
  - 0019: Windows 11 design system shared with the Companion.
  - 0020: annotation edit records for the Select tool.
  - 0021: direct snip copy and lazy drag rendering.
- **Docs:** ARCHITECTURE lists the new modules. `docs/ACCEPTANCE-2.0.md` lists the manual Windows and browser checks that tests cannot certify.
- **Checks:** Rust passed 97 tests (5 ignored), the frontend and Companion suites passed 181 tests, and the type check and build passed.
- **Installer:** `scripts/build-public.py` built `SnipyNest_2.0.0_x64-setup.exe` (2,926,013 bytes, NSIS, unsigned) and passed its local-path check.
  - `scripts/package-release.py` verified the installer copy and `SnipyNest-Companion-2.0.0.zip` (39,700 bytes; 18 source files, plus the licence and notices).
  - SHA-256 of the installer: `8a5ada0f1fcf830f67314c30389bc00f8ed4b303f76e961fe6f02689040fd85f`.
  - SHA-256 of the Companion zip: `a418f01ede5ef6f6561fdc8b67dd7cf267264840ff9ffb240eceba0999329cdd`.
  - The artifacts are local only (`artifacts/` is git-ignored).
  - The installer was not run: install, upgrade from 1.7.0 and uninstall are untested.
- **Not done:** no GitHub Release was published and nothing was uploaded; publishing needs maintainer approval. The acceptance checklist has not been run.

## Earlier verification

# Verification — SnipyNest 2.0 off-main-thread export and draft encoding, December 7, 2026

- **Before:**
  - Every export ran a synchronous `toDataURL` on the full canvas.
  - Every autosave, 900 ms after a change, re-encoded the full baseline as PNG on the UI thread, then copied the whole draft through `JSON.stringify` and `JSON.parse`. On large images this could pause the editor.
- **Now:**
  - `canvasToPngUrl` encodes with `canvas.toBlob`, which runs off the main thread in Chromium/WebView2, with `toDataURL` as the fallback. Export uses `exportPngAsync`.
  - `snapshotAsync` caches the encoded baseline until the baseline changes (first use, or an undo-limit merge), so autosaves usually encode nothing.
  - Snapshots copy the action lists.
  - `saveDraft` deep-copies only the small parts. The image string is immutable, so it is passed through, and it still counts toward the 64 MB limit.
- **Why not OffscreenCanvas in a worker:** the document canvas would have to be transferred or copied for each export. `toBlob` already encodes off-thread without a pixel copy.
- **Tests:** new tests cover one encode for repeated snapshots, a separate action list per snapshot, async and sync export matching, and the draft image being kept and counted toward the limit. The frontend suite passed 181 tests; the type check and build passed.
- **Not measured:** the frame time on a real 40-megapixel image in WebView2.

# Verification — SnipyNest 2.0 editor Select tool, December 7, 2026

- **Model (`src/annotation/document.ts`, `hit-test.ts`):**
  - Annotations keep their place in the history. A move, restyle or delete replaces the annotation in place and adds an `edit` record holding the before and after. Undo and redo swap them back and forth and redraw.
  - A delete leaves a hidden placeholder, so later indices stay stable.
  - Edit records count positions across history merged into the baseline by the undo limit. If an edit's target was merged, it can no longer be reverted.
  - Drafts save that offset.
  - Only annotations after the last crop can be selected, because earlier ones are in pre-crop coordinates.
  - Hit testing: strokes (pen, highlight, line, arrow) by distance to the stroke; shapes, labels and steps by their area. Reach is about 6 screen pixels at any zoom.
- **Editor:**
  - While dragging, the original is left out of the canvas and its moved copy is drawn on the preview.
  - The dashed accent outline is drawn on the preview canvas only. It reads the selection through refs, so an animation frame from an earlier render cannot erase it.
  - Delete and Backspace remove the selection, and arrow keys nudge it (Shift for ten pixels). Colour or stroke changes restyle it. Escape clears it before closing anything.
  - Changing tool, undo and redo all clear the selection. The shortcut is S.
- **Tests:**
  - New document tests cover move, undo, redo, delete and undoing a delete with real pixel results, plus no selection before a crop and hiding only the dragged original.
  - New hit-test tests cover strokes versus areas, bounds and copying on move.
  - The frontend suite passed 179 tests, and the type check and build passed.
- **Visual check:** in headless Edge, a box was drawn in the Quick edit fixture, then selected, dragged and recoloured with synthetic pointer events. The box moved, the outline showed in light and dark, and the colour changed.
- **Not verified:** pen and touch input on a real device, and very long histories near the 256-action limit.

# Verification — SnipyNest 2.0 accessibility and display-scale pass, December 7, 2026

- **Contrast:** a new test (`tests/contrast.test.mjs`) reads `tokens.css` and `extension/popup.css` and requires 4.5:1 in light and dark for:
  - text and muted text on the surface, panel and raised fills;
  - accent on panel, surface and accent surface;
  - on-accent on accent;
  - danger on panel and danger surface;
  - success and warning on panel.
  - It also requires the Companion neutrals and accent to match the desktop. All pairs pass.
- **Labels:** a source scan found no icon-only `<button>` without an `aria-label` in `src/`.
- **Hidden controls:** selection boxes, Pin and Quick Clipboard row actions are hidden with opacity, not `display`, so they stay focusable and appear on `:focus-within`.
- **Display scale:** the editor preview used to cap its backing store at 2×, so it was blurry at 250% and 300%. It now uses the real scale, bounded to 4096 × 4096 backing pixels (`src/lib/pixelRatio.ts`). A `matchMedia` resolution listener resizes the preview when the window moves to a monitor with another scale.
- **Tests:** the frontend suite passed 174 tests, including new tests for the pixel budget and for re-subscribing after a scale change. The type check passed.
- **Not verified:** Narrator walkthroughs, a real move between 100% and 200% monitors, and forced colours on Windows.

# Verification — SnipyNest 2.0 shortcut conflict messages, December 7, 2026

- **Native:**
  - `conflict_message` in `clipboard/listener.rs` names each shortcut that `RegisterHotKey` refused, both at startup and on Save, where it adds that the previous shortcuts were kept.
  - `Preferences::validate` names the field with a format error, and both fields that share a shortcut, however it is spelled.
  - An unreadable stored shortcut now falls back to its default instead of stopping the listener thread.
- **Settings:**
  - `src/lib/shortcuts.ts` mirrors the native parser. Global shortcut rows show errors (format, duplicate) and warnings (Ctrl+letter combinations common in apps) as you type, with `aria-invalid` and `aria-describedby`.
  - Save is blocked only by errors, and it then opens the Shortcuts page.
- **Tests:**
  - Rust passed 97 tests (5 ignored), with new tests for conflict naming and duplicate and format messages.
  - The frontend suite has new tests for the parser and checks, and for settings blocking an invalid save but allowing a warning.
  - A visual check of the Shortcuts page with a duplicate and a warning was done in headless Edge.
- **Not verified:** a real conflict with another running app, which needs Windows with a second app holding the hotkey.

# Verification — SnipyNest 2.0 Companion redesign, December 7, 2026

- **Styles:** `extension/popup.css` is rewritten on tokens that mirror `src/styles/tokens.css`, covering light, dark, reduced motion and forced colours.
- **Popup:**
  - The markup gains icon tiles for the three capture cards and a settings icon button. The slow option becomes a `role="switch"` toggle, and Capture is the one primary button.
  - All element IDs that `popup.js` uses are unchanged.
- **Options and result pages:** these gain the app tile and `primary` buttons (Change browser shortcuts, Enable desktop-key access, Copy image).
- **Visual check:** headless Edge rendered the pages from the dev server without the `chrome` APIs, so they show only static layout. Checked:
  - the popup in light (with a stand-in last capture) and in dark (options open, progress shown);
  - options in light, and the result page in dark.
- **Tests:** the frontend and Companion suites passed 164 tests, including the popup MV3 script check.
- **Not verified:** the loaded extension in Brave, Chrome or Edge, real shortcut text in keycaps, and popup height limits.

# Verification — SnipyNest 2.0 Quick Clipboard and Capture Pad restyle, December 7, 2026

- **Scope:** CSS only (`QuickClipboard.css`, `CapturePad.css`). The markup, keys and IPC are unchanged.
- **Quick Clipboard:**
  - Selector-bar categories and Windows list rows with an accent pill on the active row.
  - Pin and Copy show on the active or hovered row, and pinned rows keep a filled pin.
  - Close turns red on hover, the info bar is tinted, and the confirm buttons are standard and destructive.
  - There are still no transitions or press scaling.
- **Capture Pad:** neutral rail hovers, with Quick edit in the accent and Close in red. The count is an accent pill, and under reduced motion the arrival is a fade.
- **Visual check:** headless Edge rendered the UI fixture: Quick Clipboard at 400 × 520 and the Pad at 260 × 160, in light and dark. The editor and Screen snip prompt were re-checked for regressions in light and dark.
- **Tests:** the frontend suite passed 164 tests.
- **Not verified:** the real flyout over other apps, high-contrast mode and touch.

# Verification — SnipyNest 2.0 History and Settings redesign, December 7, 2026

- **History:**
  - Screen snip moved from its own row to the title row (`SidebarHeader`), with the snip shortcut in its tooltip and `aria-keyshortcuts`. A Paused chip shows while capture is paused.
  - Filters became a selector bar with an accent pill.
  - Cards: a type badge that the selection box replaces on hover, focus, selection or select mode; a hover-only Pin unless pinned; code blocks; a selection pill.
  - Arrow-key focus rings appear only after keyboard navigation, using `data-keyboard` on the list, which a pointer press clears.
  - Window Close turns red on hover. On touch screens (`hover: none`), the selection boxes and Pin are always shown.
- **Settings:**
  - Four pages in a selector bar, with card rows and `role="switch"` toggles. Save sits in a sticky bar. An invalid field on a hidden page opens that page and reports the error.
  - The History key reference and Companion note moved to Shortcuts. Stats and Empty Trash moved to Storage.
  - The README paths to settings are updated.
- **Visual check:** the UI fixture (`tests/ui-harness.html`, synthetic data) was rendered in headless Edge through the DevTools protocol:
  - History at 380 and 320 px, in light and dark;
  - the Pinned and Trash views;
  - each Settings page at 400 and 320 px;
  - Quick Clipboard and the Quick edit editor, to check that the shared button and keycap styles did not break them.
  - The screenshots stayed local and are not committed.
- **Tests:** a new test covers switching settings pages, hiding Save on Storage, and opening the page of an invalid field. The frontend suite passed 164 tests (the settings test now stubs every icon). The type check and build passed. Rust was not changed, so cargo test was not re-run.
- **Not verified:** Mica behind the new header in the real window, Narrator announcements for the switches and settings pages, forced colours on a real desktop, and 150%/200% display scale.

# Verification — SnipyNest 2.0 editor: text labels and step restart, December 7, 2026

- **Label background:** the Text option draws a box with rounded corners in the markup colour behind all lines, with 0.3 em padding. The text is black or white, whichever has the higher WCAG contrast (`readableTextColor`). The flag is stored on the action, so drafts, undo and redo keep it.
- **Restart numbering:** the Step option makes the next step 1. Later steps count on from it, and undoing that step restores the earlier numbering. The button is disabled when the next step is already 1.
- **Tests:** new tests cover the label colour choice for five colours, the box geometry and drawing order, and plain text drawing no box. The frontend suite passed 163 tests, and the type check and build passed. Rust was not changed, so cargo test was not re-run.
- **Not verified on a real desktop:** label rendering with Segoe UI at each stroke size. Screen snip has no label toggle yet; it uses plain text.

# Verification — SnipyNest 2.0 editor: Pixelate, tool shortcuts and remembered style, December 7, 2026

- **Pixelate:** a new tool, drawn by `drawAnnotation` in `src/annotation/document.ts`.
  - The area is clamped to whole image pixels (`pixelateGrid`). It is shrunk to one pixel per block with smoothing, then drawn back without smoothing.
  - Blocks are at least 6 pixels and three times the stroke width.
  - The preview reads the document canvas, so it matches the committed result. Undo and redo replay it in order.
  - The hint says pixelation can sometimes be reversed and points to Redact.
- **Tool shortcuts:** these are single letters with no modifier (`toolForKey` in `annotator/model.ts`). They are ignored in text fields, on key repeat, while busy or drawing, and in Screen snip before an area is chosen. Tooltips and `aria-keyshortcuts` show them. Choosing Text by key opens the Screen snip text field.
- **Style:** a colour picker sits beside the preset colours in the editor and in Screen snip. Colour and stroke are kept in local storage (`src/annotation/markup-style.ts`). Malformed values fall back to red, Medium.
- **Tests:** new tests cover the pixelate grid, letter shortcuts with and without Ctrl, and style storage, including corrupt and blocked storage. The frontend suite passed 162 tests, and the type check and build passed. Rust was not changed, so cargo test was not re-run.
- **Not verified on a real desktop:** pixelate appearance and speed on large areas, and key handling with non-Latin keyboard layouts.

# Verification — SnipyNest 2.0 Quick Clipboard number keys and snip loupe, December 7, 2026

- **Quick Clipboard:** 1–9 paste the matching row when the list has focus, and Alt+1–9 do the same while typing a search. Plain digits still type into the search. Rows show their number, and the footer names the keys. A new interaction test covers digits in the search, Alt+1 pasting row one, and Alt+9 with no ninth row doing nothing.
- **Screen snip loupe:** while selecting, a 15 × 15 pixel magnifier at 8× shows the colour and pixel position under the pointer (`components/annotator/Loupe.tsx`).
  - It draws in an animation frame without React renders, follows the pointer through `transform`, flips at screen edges and hides outside the capture.
  - Where pixels cannot be read, it shows only the position.
  - The editor harness stubs it as a leaf.
- **Tests:** the frontend suite passed 158 tests. The type check and build passed.
- **Not verified on a real desktop:** loupe position at mixed DPI and its frame cost on 4K.


# Verification — SnipyNest 2.0 Windows 11 design foundation, December 7, 2026

- **DESIGN.md** is rewritten for the Windows 11 direction. It adds motion, accessibility and surface rules, and credits the four MIT sources and the Windows 11 guidance.
- **Tokens:** these live in `src/styles/tokens.css` and cover colour roles, radius, spacing, type ramp, elevation, motion and layers, in light and dark. Shared CSS, the editor, Quick Clipboard and the Pad now use the token radii, shadows and fills. Text boxes have the Windows focus underline.
- **Motion:**
  - Buttons scale to 0.97 when pressed. This is off for Quick Clipboard and under reduced motion.
  - Dialogs grow from 96% with a fade; under reduced motion they only fade.
  - The Pad arrival animation uses the token easing.
- **Theme:** System (the default) follows Windows light or dark mode, alongside Light and Dark, in both desktop and Companion settings.
- **Accent:**
  - The Windows accent is read from `HKCU\Software\Microsoft\Windows\DWM\AccentColor` and contrast-adjusted, and it is the default. SnipyNest teal can be chosen in Settings.
  - In forced colours, the system colours apply.
- **Mica:**
  - Mica is applied to the History window only when the build is 22000 or later and transparency effects are on.
  - The native window theme follows the app theme.
  - Otherwise, and under `prefers-reduced-transparency`, backgrounds stay solid.
- **Tests:** Rust passed 95 tests (5 ignored), including the accent byte order and the Mica support gate. The frontend suite passed 157 tests. New tests cover accent contrast for seven accents in both themes, and the System theme following and ignoring Windows changes. The type check and build passed.
- **Not verified:** these were not seen on a real desktop:
  - Mica appearance, the accent on real Windows settings and window theme switching;
  - Windows 10 fallback, mixed DPI and narrow layouts.

## Earlier verification

# Verification — SnipyNest 2.0 Companion capture speed and reliability, December 7, 2026

- **Pinned elements:** these are found with one scan, including open shadow roots, and then tracked with a `MutationObserver` over added nodes and `class`/`style` changes. Before, every element was queried with `getComputedStyle` on every frame. A change to `<html>` or `<body>` triggers a full rescan, so the worst case is the old cost.
- **Frame wait:** the fixed per-frame wait is now 250 ms instead of 500 ms. After that, the capture waits up to 1.2 s for images in view that are still loading (`img.decode`). Slow pages is unchanged at 1.4 s. The 550 ms `captureVisibleTab` floor still applies.
- **Scrollbars:** these are hidden during scrolling capture, after panel selection, and restored afterwards with the other temporary styles.
- **Visible area:** this delivers the captured PNG without decoding and encoding it again.
- **Large pages:** pages above 32 MP or 32,767 px are scaled down to fit, to no less than half resolution, instead of being refused. `scaledBand` tiles the frame bands without gaps.
- **Encode timeout:** encoding gets a 90 s timeout. Before, it shared the 20 s per-frame timeout, which could close the offscreen document during a long encode.
- **Protected pages:** extension stores, the PDF viewer and browser pages now get a clear explanation. A missing site permission keeps its own message.
- **Tests:** the frontend and Companion suite passed 152 tests. New tests cover scaled geometry and band tiling, single-frame pass-through versus stitched encoding, and protected-page messages. Existing tests confirm that pages are restored, including the new scrollbar style.
- **Not verified:** these are simulated browser tests. They do not certify Chrome, Edge or Brave on real pages, image-load waiting, shadow-DOM headers or capture timings.
- **Unchanged:** the 400 ms desktop-key poll. The native host needs it for fresh focus state and to deliver key presses within 2 s.

## Earlier verification

# Verification — SnipyNest 2.0 clipboard and history bug fixes, December 7, 2026

- **Excel and OneNote copies:** these also carry a picture of the selection, so they were saved as images.
  - When the clipboard has a document or spreadsheet marker (`Csv`, `Biff12`, `Biff8`, `XML Spreadsheet` or `Rich Text Format`) and non-blank Unicode text, the text is now saved.
  - "HTML Format" is excluded on purpose, because browsers add it to copied images.
  - A new live-clipboard test using a synthetic Excel-style copy is included, but it is ignored by default and was not run.
- **Code detection:** detection now needs several independent signals (`clipboard/classify.rs`). Before, any `{…}`, `fn ` or `const ` made a clip Code. Tests cover code in Rust, JS, Python, SQL, JSON, C and HTML, and sentences, notes and addresses that must stay text.
- **Storage stats:** PDFs are no longer counted as text, and a separate `file_clips` count appears in Housekeeping when there are any.
- **Trash text:** the empty Trash message now shows the configured retention period, not a fixed "30 days".
- **Edited images:** these now keep their origin: "Edited from Paint", kept across repeated edits.
- **Removed commands:** the unused IPC commands `export_clips` (wrote to any folder the WebView named), `prepare_drag_drop` and `get_clip_file_path` were removed. Export still uses the folder picker.
- **Tests:** Rust passed 93 tests (5 ignored: 4 live-clipboard tests and 1 benchmark). The frontend suite passed 149 tests.
- **Not verified:** real copies from Excel, OneNote, Word, PowerPoint or Firefox's Copy image.

## Earlier verification

# Verification — SnipyNest 2.0 history rendering and search, December 7, 2026

- **History cards:** `ClipCard` is memoised, and App passes it stable handlers (`useStableHandlers`). Cards now re-render only when their own data changes.
- **Search index:** schema step 2 adds `clips.search_key`, a contentless FTS5 trigram index `clips_search` and sync triggers. It drops the unused `clips_fts` word index.
- **Search rule:** history, Quick Clipboard and "Trash all matching" share one rule, `db::search_condition`.
  - Queries of 3+ characters use the index, with Unicode case folding.
  - Shorter queries scan as before, with ASCII folding.
  - Matching stays literal and substring-based.
- **Backup:** 1.x databases are now backed up before the first upgrade.
- **Tests:** Rust passed 88 tests (4 ignored). New tests cover:
  - Unicode case folding, mid-word substrings, source titles, literal quotes and `%_`, and the short-query fallback;
  - removal from the index on delete;
  - backfill and backup of 1.x history.
  The frontend suite passed 149 tests, including the stable-handler hook.
- **Not measured:** query time on a large real history, and the one-time `VACUUM INTO` and backfill time at first 2.0 start.

## Earlier verification

# Verification — SnipyNest 2.0 drag start, December 7, 2026

- **No decode at drag start:** the drag no longer decodes the image before `DoDragDrop`.
  - CF_DIBV5 is rendered from the PNG on its first `GetData` and cached for the rest of the drag. Explorer and browsers, which read only the file or PNG, never pay for it.
  - The PNG bytes are shared between formats instead of copied.
- **Drag image:** the drag now shows the clip's 160 px cached thumbnail under the pointer, through the shell `IDragSourceHelper`.
  - The data object now accepts HGLOBAL `SetData` (capped at 16 MiB), which the helper needs to store the image. Other media are refused.
  - If the helper is unavailable, the drag works as before.
- **Cleanup off the drag path:** expired drag sessions are swept on a background thread after each drag, as well as at startup, not before staging.
- **No list re-render:** the Sidebar no longer re-renders every card at drag start. A ref guards the drag instead of the shared busy state.
- **Tests:** Rust passed 87 tests (4 ignored). New tests cover:
  - lazy DIB rendering: nothing is decoded before a request, the output is cached, and pixels are correct;
  - SetData ownership and round-trip;
  - drag-image premultiplication and size bound.
  The frontend suite passed 148 tests.
- **Not verified on a real desktop:**
  - the drag image's appearance in Explorer, Word, Paint, Chrome, Teams and Slack;
  - DIB paste into targets that ask for CF_DIBV5 during DragOver;
  - timings.
- Releasing the mouse button before the drag starts still ends silently.

## Earlier verification

# Verification — SnipyNest 2.0 selection dimming, December 7, 2026

- **Dimming:** the area outside the selection is now dimmed by up to four solid panels (`components/annotator/SelectionDim.tsx`). They replace the desktop-sized `box-shadow` on the crop box and the `filter: brightness` on the snip canvas, which repainted the whole frame on every pointer move.
- **Close listener:** the editor now subscribes to `editor-close-request` once instead of on every render. Before, each pointer move added and removed an IPC listener.
- **Tests:** new tests in `tests/selection-dim.test.mjs` check that the panels cover exactly the area outside the selection at any scale, with no negative sizes. All 148 frontend tests passed, and the type check and build passed.
- **Not verified:** frame timing on a real 4K or dual-monitor desktop. The dim colour without a selection is now the crop tint, not a 65% brightness filter.

## Earlier verification

# Verification — SnipyNest 2.0 Screen snip speed, December 7, 2026

- **Copy order:** Copy now closes the overlay before encoding and publishing. Ending the session decides a race with Escape, so a cancelled Copy writes nothing.
- **No re-decode:** for an unannotated selection, the clipboard formats are built from the frame's pixels without decoding the PNG again.
  - CF_DIBV5 and CF_DIB now share one row-flipped pixel buffer, copied a row at a time. The BMP encoder and the per-pixel loop are gone.
  - The clipboard PNG uses fast lossless compression. History re-encodes its own normalised original.
- **Busy clipboard:** a busy clipboard now leaves the capture in history (unless capture is paused) and reports this, instead of leaving the overlay open.
- **Capture wait:**
  - The fixed 40 ms wait is gone. Capture starts at once when no SnipyNest window was showing.
  - When one was showing, capture waits for two DWM compositions, falling back to 40 ms if composition is unavailable.
  - The overlay is moved or resized only when the desktop layout changed.
  - The frame is captured straight into its BMP buffer, which removes one full-frame copy.
- **Tests:** Rust passed 85 tests (4 ignored, as before), including a test of the DIB header and row flip decoded as a BMP, and a test that fast PNG output is pixel-identical. The frontend suite passed 145 tests.
- **Not verified on a real desktop:**
  - paste of the new CF_DIB/CF_DIBV5 into Paint, Word or Teams;
  - DwmFlush timing with a visible Sidebar;
  - the new latency figures.
- Capture errors still appear only in the main window, so they are not seen while it is hidden.

## Earlier verification

# Verification — SnipyNest 2.0 editor split (Foundation C), December 7, 2026

- `AnnotatorModal.tsx` went from 975 to 747 lines.
  - **Moved out:** tools, palette, stroke presets, edge labels and hints are now in `components/annotator/model.ts`. The header, tool options, crop overlay, crop actions, footer, feedback, close prompt and region context menu are now hook-free child components.
  - **Behaviour:** the markup and the disabled rules are unchanged.
  - **Stayed put:** state, gestures, keyboard handling and export remain in the parent.
- The editor interaction harness now renders the production child components inline, instead of stopping at the parent, and resolves their imports to the same adapters. All 16 editor interaction tests passed unchanged. The suite passed 145 tests, and the TypeScript check and production build passed.
- No visual comparison was made on a real desktop.

## Earlier verification

# Verification — SnipyNest 2.0 schema versioning (Foundation B), December 7, 2026

- `clips.db` now carries a schema version, and changes apply as ordered migration steps (ADR 0018). Rust tests cover:
  - a fresh database reaching the latest version, and re-running being a no-op;
  - an unversioned 1.x database being adopted with its rows unchanged;
  - the pre-upgrade `VACUUM INTO` copy holding the old version and its data;
  - a failing step rolling back as a whole while earlier steps stay committed;
  - a newer database being refused without changes;
  - step numbering.
- Rust passed 83 tests (4 ignored, as before). Startup database failures now show a native error dialog instead of aborting silently. That dialog was not opened on a real desktop.

## Earlier verification

# Verification — SnipyNest 2.0 media protocol (Foundation A), December 7, 2026

- Clip images now load through the `snipy:` protocol (ADR 0017). Rust tests cover:
  - route parsing, including escaped slashes;
  - refusal of traversal, separators, invalid UTF-8, over-long IDs, unknown routes and sizes;
  - CORS limited to SnipyNest origins and non-GET refusal;
  - serving image originals, both preview sizes and PDF capture previews by Clip ID;
  - refusal of text Clips and PDF bytes;
  - Trash previews, and the stored-preview fallback when an original is missing;
  - atomic cache seeding at save time;
  - originals served unchanged when already small;
  - removal of every cached size with the blob.
- Rust passed 78 tests (4 ignored, as before), and the build has no warnings. The frontend/Companion suite passed 145 tests, including URL-shape tests for `src/lib/media.ts`. The TypeScript check and the production build passed.
- `get_clips` no longer returns base64 previews or absolute paths. `get_clip_preview`, `get_quick_preview` and `get_clip_full_image` were removed.
- Not verified on a real desktop yet:
  - the WebView loading `http://snipy.localhost` under the shipped CSP;
  - the editor canvas staying exportable with the CORS response;
  - the browser UI harness, whose images are mapped to its fixture.

## Earlier verification

# Verification — SnipyNest 2.0 Phase 0 latency instrumentation, November 27, 2026

- Added opt-in timing marks (`SNIPYNEST_PERF_LOG`) for Screen snip, Screen snip Copy, native drag, Quick Clipboard and history loading, plus `scripts/perf-report.mjs`. The method is in docs/PERFORMANCE.md. Without the variable no file is opened and no marks are written.
- Rust passed 71 tests, including a new log-line test that strips tabs, newlines and path characters coming from the WebView. Four tests remain ignored, as before. The frontend/Companion suite passed 143 tests, including 4 new report-summary tests. The TypeScript check and the production frontend build passed.
- Debug builds now optimise the `image`, `png`, `fdeflate`, `miniz_oxide` and `zune-jpeg` crates. Release settings are unchanged.
- No baseline timings have been recorded yet. A real desktop run is needed for the end-to-end Screen snip, drag and Quick Clipboard numbers. No installer was built and the installed executable was not changed.

## Earlier verification

# Verification — SnipyNest 1.7.0 Quick Clipboard and snip startup, November 6, 2026

- A production exclusion-marker regression failed with the canonical Windows marker before correction and passed afterward. A production RegionCapture regression reproduced an old decode callback revoking the replacement frame; it now verifies late decode, clear and Copy completion cannot dismiss or revoke a new capture.
- TypeScript check and the production frontend build passed. The frontend/Companion suite passed 139 tests. Rust passed 70 tests; three live-clipboard tests and one explicitly invoked synthetic benchmark are excluded from the default run. Native shortcut tests reserve real Windows hotkeys, exercise conflict rollback and verify release on Drop. Paste-gate and Win+V chord tests cover changed clipboard/focus, held modifiers, repeat, both Windows keys, release order, modified chords and injected input. They do not certify global interception or an external app accepting paste.
- Installed-Brave headless fixtures use production React components with simulated IPC. Quick Clipboard passed All/Images/Text/Code/Links, pinned filtering, search/Enter dispatch, normal search-field copying, copy-only, confirmation/Cancel/Trash/Undo, Open full and Escape. Eight light/dark combinations at 360 × 480, 320 × 480, 240 × 280 and 360 × 240 had no horizontal overflow or page errors; only four to seven virtual rows were mounted from the 40-Clip page. The default light and dark layouts were visually inspected.
- The compact region fixture still exported 630 × 410 source pixels after markup, color/stroke selection, text/Escape, extra tools and PDF actions at 320/800/1100px. Native BMP decoding and selected-region PNG tests preserve exact pixel positions and opaque alpha; invalid/overflowing bounds fail. Lazy-baseline document tests preserve crop, markup, undo, redo, original pixels and disposal.
- An old settings fixture verifies that a conflicting new Quick Clipboard default does not reset existing custom history shortcuts, capture pause or sign-in preferences. Stored metadata is bounded and recent-first; full selected text remains intact. Canonical storage identifiers and paths are unchanged.
- Ordinary Win+V registration was tested and rejected on this Windows session. Optional takeover therefore uses a chord-only hook and remains experimental/off by default; no Windows history or registry remapping settings were changed.
- Windows UI verification stopped when Computer Use could not determine the current browser URL confidently enough to enforce policy. No further native UI input was attempted. This build's no-zoom visual lifecycle, target-app paste acceptance, native X/Escape/focus-loss/rapid-reopen behavior, Win+V/Start-menu/remapper/dictation compatibility, mixed physical DPI, cold/warm p50/p95 and resource-pressure targets remain unverified. The synthetic local browser target was closed. No private clipboard database or user screenshots were used as public test fixtures.
- A ten-iteration optimized synthetic encoding benchmark passed: BMP construction plus a binary copy measured medians of 5.63 ms at 1080p and 25.39 ms at 4K; full-frame PNG compression alone measured 27.05 and 118.10 ms. These are isolated encoding/transfer-construction stages, not first-selectable-frame timing, actual IPC latency or general app-speed guarantees. Earlier unoptimized runs were much slower; they are not used as release-performance evidence. Provisional end-to-end plan targets are not marked passed.
- During compilation the drive ran out of space. After verifying the workspace target and absence of a custom Cargo target override, cargo clean removed 35.5 GiB of disposable debug output. The final Rust run uses disabled development/test debug symbols and incremental output; no user data was removed.

- The final unsigned x64 NSIS installer built and passed the local-path binary scan. Fingerprints verified that all 135 desktop/Companion build inputs remained unchanged during final packaging. The 2,914,916-byte installer copy, 35,967-byte Companion ZIP, all 18 extension source files plus notices, ZIP integrity and SHA-256 listings were verified locally. These are development artifacts, not a published GitHub Release.
- The installed executable was backed up, replaced byte-for-byte with the final 1.7.0 build and restarted in the tray. A subsequent process check confirmed it remained running, and a second byte comparison still matched. This was a local executable update, not an installer upgrade/uninstall test; existing history and configured shortcuts were preserved.
- One five-second background sample included the application and all discovered descendants: nine processes, eight WebView processes, 237.9 MiB private committed memory and 494.2 MiB summed working sets (shared pages can be counted repeatedly). Aggregate CPU counters advanced 0.0156 seconds. Compilation and other workloads were present; this observation does not establish zero CPU, peak capture memory or low-resource/end-to-end performance targets.

Public release publication and main-branch merging require separate maintainer review.

## Earlier verification

# Verification — SnipyNest 1.6.5 history and capture fixes, November 5, 2026

- Failing production-component regressions reproduced missing Show in history/Shift forwarding and right-click Cancel. A packed Windows DIB fixture reproduced bitfield masks being decoded as image pixels; it passed after correcting the pixel offset. V5 alpha and truncated-input tests also pass.
- `pnpm check`, `pnpm test` (130 passed), `pnpm build` and `cargo test --locked --manifest-path src-tauri/Cargo.toml` (61 passed, three live-clipboard tests deliberately ignored) passed on final source. The unsigned x64 NSIS installer built and passed the local-path binary scan. Packaged installer/Companion copies, ZIP integrity and checksums were verified. The installed executable was backed up, replaced byte-for-byte and restarted; this was not an installer upgrade/uninstall test.
- Synthetic installed-Brave fixtures exercised Show in history from a unique search result to page 2, inclusive 12-Clip Shift selection, mixed-selection Copy text refusal, ordered two-Clip text copying and right-click Cancel at 320px and 420px widths. The browser used the real React components with simulated IPC; no private history was loaded by the fixture. Final compact editor markup, color/stroke, text/popup Escape, copy and PDF checks also passed at 320/800/1100px; its 630 × 410 exported pixels remained unchanged. The narrow 320px history layout was visually inspected.
- Capture Pad controls remained within bounds and hit-testable for twelve extreme image layouts at simulated 100%, 125%, 150% and 200% display scale with sixfold CPU throttling. This is browser layout evidence, not native WebView recovery or low-RAM certification. The reported intermittent native disappearing-control symptom has not been reproduced.
- A synthetic 20,000-row SQLite benchmark executed the production history SQL twelve times at offset 10,000. Median query time changed from 42.17 ms to 1.46 ms; the plan changed from temporary sorting to the composite history index. These are in-memory query measurements under the current machine load, not app startup or end-to-end latency guarantees.
- Automated tests cover history position with pinned/date/ID ties and Trash, complete selected text beyond preview truncation, missing/deleted/oversized selections, preview-feedback suppression and deliberately repeated Lightshot captures. A live read-only Windows geometry test verifies that virtual-screen bounds enclose the attached displays; it does not certify spanning selection or mixed-DPI transitions.
- One five-second idle sample after the local update included the app and all descendants: nine processes, eight of them WebView processes, 264.4 MiB private committed memory and 506.5 MiB summed working sets (shared pages may be counted repeatedly). CPU counters recorded no measurable increase during that sample. This is one observation, not a zero-CPU guarantee or proof of performance under memory pressure.
- Native 1.6.5 UI acceptance could not start: the Windows Computer Use helper reported `accessibility window-opened handler did not become ready`; a fresh inventory still exposed no targetable SnipyNest window. The updated executable remained running at its installation path. Installer upgrade/uninstall, four physical monitors, low-memory Windows behavior and the complete Notion/Wispr Flow workflow remain unverified. Exact pixel identity still controls history deduplication; similar recompressed images can remain separate Clips while their repeated feedback is suppressed. Existing duplicate rows are retained.

## Earlier verification

# Verification — SnipyNest 1.6.4 compact capture controls, November 3, 2026

- The production component regression failed before the change because area capture still rendered the full editor panel and footer. It passes after replacing those controls with selection-attached icon strips. Existing-image editing and Quick edit retain their complete editor controls.
- TypeScript passed. Frontend/Companion suite: 125 passed. Placement tests cover small selections, offscreen zoom offsets, all edges and 320 × 240 through 1920 × 1080 viewports. The tool strip and action row stay within bounds and do not overlap each other.
- Synthetic installed-Brave fixture measured the tool strip at 34 × 258 pixels and the action row at 174 × 34. Drawing, color/stroke selection, text entry, popup Escape focus restoration, extra tools, Copy and PDF export passed. The copied selection remained 630 × 410 source pixels. Layouts at 320, 800 and 1100 pixels were checked; the main and two edge layouts were visually inspected. IPC was simulated.
- Rust: 54 passed, three live-clipboard tests intentionally ignored. The unsigned x64 installer built and passed local-path scanning; installer/Companion ZIP copies and checksums were verified. The installed executable was backed up, replaced byte-for-byte and restarted. Computer Use stopped before native compact-toolbar acceptance because it could not verify the browser URL. Earlier native capture, clipboard and PDF verification does not establish this build's live compact UI behavior.

## Earlier verification

# Verification — SnipyNest 1.6.3 direct area capture, November 3, 2026

- Observed failing regressions before fixes: editor Ctrl-plus did not change image scale; the production database created two image Clips from identical RGB and opaque RGBA PNGs. Both now pass. Legacy-original coverage verifies reuse of the original Clip ID/hash and unchanged original bytes.
- `pnpm check`, `pnpm test` (122 passed), `pnpm build`, and `cargo test --locked --manifest-path src-tauri/Cargo.toml` (54 passed, three live-clipboard tests intentionally ignored) passed. The unsigned x64 NSIS installer built and passed the local-path binary scan. Installer and Companion ZIP were packaged with verified copies/checksums. The installed executable was backed up, replaced byte-for-byte and restarted; this is not an installer upgrade/uninstall test.
- Synthetic installed-Brave browser fixture: Ctrl-plus/minus, Ctrl-wheel and Fit worked without changing page zoom; Quick edit had no horizontal overflow at 320/380px. Direct selection exported 450 × 280 pixels with 520 red line-markup pixels. PDF export used that same pending selection without Apply crop. Escape closed the fixture without copy. Browser IPC was simulated.
- The production native PDF encoder generated four A4 pages from a 331 × 1500 RGB fixture. Independent strict pypdf parsing recovered all 1,500 rows and every RGB pixel exactly. Poppler rendered all pages; first and last were visually inspected. The last page deliberately leaves unused paper below the remaining rows. No JPEG recompression or image downsampling occurs in this desktop PDF path.
- Actual Windows input in the updated app: Ctrl+Shift+S and the configured Page Up opened the SnipyNest area-capture window. A selected 731 × 490 synthetic-page rectangle accepted a Line annotation, Ctrl-plus displayed 150%, and Ctrl+0 restored Fit. Ctrl+P closed the overlay and stored a PDF file Clip. A targeted read of only that synthetic PDF verified its 731 × 490 pixels and 1,612 red markup pixels with strict PDF parsing.
- Native Ctrl+C copied and closed a second selection; a targeted query verified exactly one 716 × 475 synthetic image Clip. No manual Copy click was used.
- Native Escape, the overlay X control and focus loss each hid the capture overlay. Reopening afterward worked, including with Page Up. Native-host framed JSON, size rejection and origin rejection passed on the actual release executable without requesting capture.
- Not certified: Claude Code/Windows Terminal paste and drop behavior, physical keyboard variants, spanning monitors, mixed-DPI transitions, capture latency/idle memory, protected content, actual installer upgrade/uninstall and external PDF drops. Existing duplicate rows are retained. The fixed RGB/RGBA history duplication cause is covered, but that does not prove every reported terminal duplication cause is resolved. No public release was published.

## Earlier verification

# Verification — SnipyNest 1.6.2 capture workflow fixes, October 30, 2026

- Reproduced failing production-component tests for missing Pen/markup in Quick crop, inert image/PDF previews and missing text-content dragging. Reproduced a production-background failure where clipboard denial left a completed capture without automatic delivery. A replacement-capture race regression also failed before its generation guard and passed afterward. Focused delivery acknowledgements now clear the old warning.
- TypeScript check and frontend production build passed. The full frontend/Companion suite passed 119 tests; Rust passed 51 tests with three live-clipboard tests intentionally ignored. Coverage includes markup tool availability, crop retention, Pad/card click and drag separation, one-use/expired/replaced delivery leases, clipboard-error recovery and distinct browser connection/focus/readiness messages.
- Installed Brave in an isolated headless profile loaded the actual unpacked MV3 extension under its expected public ID. Real offscreen composition and PNG/PDF encoding succeeded; offscreen Clipboard API delivery was denied. The same result copied successfully from a focused extension page. A separate real automatic clipboard-write/close test used a simulated lease; an unrequested lease was refused. These tests do not read existing clipboard data or use private webpages.
- In an isolated visible Brave window, a real Alt+Shift+S input dispatched the extension command, captured the synthetic page's visible 929 × 867 viewport and reported copied=true with no manual Copy click. No delivery window remained. This verifies one real browser shortcut path; it does not certify other sites, full-page PDF shortcut dispatch, or the optional desktop-key permission connection.
- A browser test used the production Quick edit and image document: resized a 960 × 600 selection to 720 × 600, drew a pen stroke, copied and checked exported pixels for that stroke. Original/crop persistence tests passed. History image clicks and Enter opened the editor; double-click selected displayed text. Synthetic layouts covered 320/380px Quick edit and Light/Dark Companion. Popup measured 400 × 443px idle and 400 × 581px with a retained PDF, below Chromium's 600px popup height; expanded options/help can still scroll. Layout detector returned no findings for the touched capture surfaces.
- Built the unsigned x64 NSIS installer with public path remapping; binary local-path scan passed. Installer/extension byte copies and ZIP entries were verified with SHA-256 listings. The real release executable passed native-host stdio roundtrip, size and origin rejection. The local executable was backed up, replaced byte-for-byte with 1.6.2 and restarted without changing its data directory. This is an executable update, not an installer-upgrade test.
- The existing Brave entry was verified to load an older pre-public-key 1.6.0 folder. The updated Companion ZIP is prepared separately; it has not replaced/reloaded that personal browser entry. Its older ID cannot use the stable-ID native host. Browser extension installation/replacement and optional permission grants remain user actions. No browser preferences or permission settings were rewritten.
- Remaining acceptance: current personal Brave entry update and custom shortcuts; native PDF default-app opening and target-app drops; physical mixed-DPI, move/close/focus-loss and drag cancellation; optional control setup/revocation; installed upgrade/uninstall and performance. Public downloads remain the earlier preview until maintainer review and release authorization.

## Earlier 1.6.1 key-recording verification — October 29, 2026

- Reproduced a settings regression in the production KeyboardSettings component: recording changed an enabled draft to disabled, so the next Save persisted mode off even though assignments remained. The regression failed before the fix and passed after replacing permanent disarm with token-scoped temporary recording suspension.
- Frontend/Companion suite passed 112 tests and TypeScript check passed. Coverage includes preserving the enabled setting after recording, Escape, closing Settings, and distinguishing an enabled draft from inactive Windows registrations. Production frontend build passed.
- Rust source suite passed 50 tests, with three live-clipboard tests intentionally ignored. A new test uses the actual Windows registration thread: reserve F11, suspend, reject a stale recording token, restore, explicitly disarm without a late resume, and reclaim the key from a fresh service after Drop. This extends the previous simulated registration-adapter coverage; it does not inject keyboard input or capture screenshots.
- In the running Windows app, inspected the saved key configuration without reading clipboard contents, enabled the existing assignments and saved through the native Settings UI. A real Page Up key press through Windows input hid SnipyNest and launched a process with the title `Snipping Tool Overlay`. No capture region was selected by the agent. This verifies one live snip trigger; it does not certify physical keyboard variants, modified chords, monitor PNG clipboard output or browser actions. Private UI captures and local configuration remain outside Git.
- The 1.6.1 x64 NSIS installer built and passed the local-path binary scan. Installer/extension copies and ZIP entries were verified and SHA-256 listings generated; the release executable passed native-host stdio smoke checks. The local app executable was backed up, replaced with a byte-verified 1.6.1 build and restarted, preserving its existing data folder and saved enabled configuration. An initial copy hit a transient executable lock and restored/restarted the previous build; a bounded retry completed successfully. This was an executable update, not an installer-upgrade acceptance test. The final native UI recheck was interrupted by the user's physical Escape key; further Computer Use stopped, so recording/Save in the updated running UI is not claimed as live-verified.

## Earlier 1.6.0 implementation verification — October 29, 2026

- Added taskbar exclusion, opt-in spare keys and the optional desktop/browser control connection. TypeScript check and production frontend build passed. The final full frontend/Companion run passed 110 tests, including the public-extension-ID/host-allowlist and adjacent browser-setup feedback regressions. The first final run exposed a fixed 30 ms wait in the quick-crop test under build load; the test now waits for the actual export result with a bounded deadline and passed the full rerun.
- Rust passed 49 tests, zero failures, with three live-clipboard tests intentionally ignored. Coverage now includes allowed/reserved keys, registration conflict rollback/release, all work-area edges and negative monitor coordinates, revealed auto-hide taskbar trimming, bounded native frames, browser registry namespaces, nonce/focus guards and cancellation on tab change. These adapter tests do not certify physical key suppression or physical mixed-DPI displays.
- Built the x64 NSIS installer with the public path-remapping build and passed its local-user/checkout-path binary check. Packaged installer and Companion ZIP, verified ZIP layout and byte-for-byte source/installer copies, and generated SHA-256 checksums. The actual release GUI executable, copied under the helper name in an ignored test folder, passed framed JSON stdio roundtrip, oversized-message rejection and disallowed-origin rejection. The smoke test sent readiness=false and requested no capture or keyboard registration.
- Bundled Chromium loaded the actual unpacked MV3 extension under its expected public ID. Real extension APIs returned three capture commands, optional desktop permissions were off by default, the popup opened the settings page, and a theme change persisted without page errors. This exercised the extension runtime without capture or clipboard writes; it does not certify installed Brave, Chrome or Edge.
- Synthetic browser layout checks covered popup Light/Dark at 320 and 360 pixels, Companion Settings and desktop keyboard settings at 320 pixels. No horizontal select overflow or page errors were found. Visual inspection confirmed readable direct capture actions and narrow keyboard controls. The design detector flagged existing small helper text, an intentionally source-less preview hidden until a capture loads, and existing error styling; shortcut/result functional text was increased. No private screenshots were used or staged.
- Remaining acceptance: physical bare keys and their modifier combinations, conflicts with Windows Print Screen/vendor software, tray release/restart/crash recovery, per-user Native Messaging setup/upgrade/uninstall in Brave/Chrome/Edge, actual all-site permission grant/revocation, active-tab/focus races, taskbar auto-hide and mixed DPI, PDF clipboard ingestion and file paste/drop into target apps. Idle overhead from the optional polling connection has not been measured. Native automation could not initialize in this session; no claim of completed live desktop acceptance is made. Maintainer review is required before a main-branch release; this remains an unsigned preview candidate.

## Earlier 1.6.0 capture verification — October 28, 2026

- TypeScript check passed. Frontend/Companion suite: 103 passed, zero failures. After retaining the legacy command identity for the new visible shortcut, the affected browser-adapter suite passed again (18 passed), followed by a final full run (103 passed). Coverage includes shortcut routing independent of saved mode, page restoration, direct pending crop export with original/undo preservation, Ctrl+C/Ctrl+S, Escape, Pad crop targeting, PDF assembly/strip coverage and combined PNG/PDF clipboard payloads.
- Rust suite passed: 41 passed, zero failed; three live-clipboard tests intentionally ignored. Added bounds/mapping checks and production storage/staging lifecycle coverage for PDF ingestion, deduplication, query paths, file dragging, Trash rejection and original preservation after editing staged files. Updated mixed-DPI placement regression for the Pad's 112 logical pixel height. The first run exposed the prior 88px expectation; the corrected run passed.
- Production frontend build passed as part of the privacy-remapped Windows build. Optimized NSIS installer built and passed the local-path privacy check. Packaged installer: 2,751,813 bytes. Companion ZIP: 28,615 bytes; all 15 source files plus license notices matched, and ZIP integrity passed. SHA-256 checksums generated locally. These are local development artifacts, not a published release; neither installer nor extension was installed during verification.
- Synthetic in-app-browser fixture: Quick crop opened at original 960 × 600 dimensions, keyboard left-edge resize selected 950 × 600, and Copy exported a PNG with exactly 950 × 600 pixels without Apply crop. Ctrl+S dispatched save/close. At 320 × 800, the editor had equal client/scroll width of 320px with eight crop handles and Copy/Save controls reachable. The 216 × 112 Pad displayed all four controls and Quick crop dispatched open_from_pad. IPC was simulated; these checks do not certify native window or clipboard behavior.
- A real 960 × 2400 synthetic canvas was encoded using production screenshotPdf in Chromium. Independent strict pypdf parsing verified two A4 pages with 1,357 and 1,043 image rows, preserving all 2,400 rows. Both pages were rendered with bundled Poppler and visually inspected: top, middle and bottom content remained in order, without missing strips or malformed PDF objects. PDF text is rasterized, and JPEG encoding is lossy.
- Initial browser connection was refused while the development server was starting, followed by a navigation timeout; attaching to the completed fixture restored verification. Temporary viewport overrides were reset. Browser policy prevented opening a local file URL; PDF verification used offline parsing/rendering instead. Only synthetic verification data and screenshots were used, kept outside tracked source.
- Still unverified: actual installed Brave/Chrome/Edge shortcut assignment and capture, custom PDF/PNG clipboard delivery into the updated desktop, monitoring-pause acceptance, PDF file paste/drop into target apps, installed upgrade/data preservation, native X/Escape/focus/drag cancellation, physical multi-monitor/mixed-DPI behavior, sound, hibernate and prolonged use. Passing mocks and compilation do not certify those paths. No performance improvement or all-website support is claimed.

## Previous release

# Verification — SnipyNest 1.5.1 preview, October 16, 2026

- Optimized Windows NSIS build passed the local-path privacy check. Installer: 2,725,407 bytes; Companion ZIP: 25,271 bytes with 14 source files and two license notices verified. Packages were not installed during this session.
- Core dark text/action/error contrast pairs measured at least 6.75:1; this is not a full accessibility certification. Public-file scan: 165 indexed files, zero findings.
- TypeScript and production frontend build passed. Frontend/Companion tests: 95 passed, zero failures. New shared-theme tests exercise persisted restore, sibling-window storage events, invalid values, listener cleanup, selector persistence and failed-storage feedback.
- Rust tests passed: 39 passed, three live-clipboard tests intentionally ignored. Native behavior is unchanged; this run preceded the version-only bump.
- Browser fixture checked Light/Dark switching, persistence after reload, Pinned/Trash navigation and one-row filters at 320px. Settings dialog had equal client/scroll width (290px), with no horizontal overflow. Light history was inspected at 380px. Companion theme control and dark layout were inspected over localhost, not an installed extension.
- Dark editor and Capture Pad were visually inspected with a synthetic image: the original image colors stayed intact, all eight crop handles remained visible, and the Pad retained its three controls.
- Desktop windows use origin-local storage events for appearance only. Browser extension pages have a separate saved preference. Image pixels and clipboard ingestion are unchanged.
- Native installed upgrade, actual Brave extension operation, multi-monitor and hibernate acceptance remain unverified. This is an unsigned preview.

## Previous release

# Verification — SnipyNest 1.5.0 preview, October 16, 2026

## Current redesign

- Windows NSIS build and local-path privacy check passed. Installer: 2,724,693 bytes. Companion ZIP: 24,017 bytes; all 13 extension source files plus two license notices matched committed content, and archive integrity passed. SHA-256 checksums were generated. These packages were not installed during this session.

- TypeScript check passed; 92 frontend/Companion tests passed, zero failures. New production-component regressions cover stale Settings saved feedback after Reset shortcuts, edits during a pending save, and the Pad history control during native sharing.
- Rust suite passed: 39 tests, zero failures, three intentionally ignored tests that mutate the live clipboard. Native capture/storage code is unchanged by this redesign.
- Core text/action/error palette pairs measured at least 5.48:1 contrast; this does not certify every state or screen-reader interaction.
- Production frontend build passed. No added runtime dependencies, remote fonts, blur layers or looping animation. Final generated assets are about 26.95 kB CSS and 335.38 kB JavaScript before compression. Bundle size does not establish runtime latency or memory use; no new performance benchmark is claimed.
- In-app browser fixture: history, search empty-state/recovery, selection disclosure, editor crop entry, keyboard left-edge resize (960 to 959 pixels), Apply crop and Save dispatch worked. The editor fit at 320 x 800 CSS pixels with all eight resize targets and footer actions. Final settings at 320px had no horizontal overflow and full-width select values. A 418 x 880 history view was also inspected.
- Pad fixture measured 216 x 88 CSS pixels, with an image target and three separate move/history/close controls; history and close dispatched the expected native commands. Existing tests preserve arrival ordering and sharing reentry protection. Browser fixtures simulate native IPC, so these checks do not prove actual cross-app drops or window behavior.
- Companion popup HTML/CSS was visually inspected over localhost, including the native Capture help disclosure. This is not a live extension capture test; all 47 Companion production-adapter regressions passed as part of the full suite.
- Browser access disconnected mid-review; a fresh in-app browser connection restored final visual checks. Temporary viewport overrides were reset. Preview screenshots contain only synthetic fixture data and remain local.
- Live Windows install/upgrade, mixed-DPI windows, actual Brave/Chrome/Edge capture and clipboard access, physical hibernate and long-running use remain unverified. Existing 1.4.0 limitations and the Linux-only glib advisory assessment below still apply. This is an unsigned preview, not a claim that every function is bug-free.

## Previous release

# Verification — SnipyNest 1.4.0 preview, October 15, 2026

## Current update

- Frontend/Companion: 89 tests passed. TypeScript check and frontend production build passed.
- Rust: 39 passed, zero failed, three live-clipboard tests intentionally ignored. Tests include an actual hidden Win32 test window receiving power/display broadcasts, bounded retry recovery, inaccessible clipboard sequences, pause privacy, shortcut migration/conflicts, capture limits and pixel conversion. A simulated 50-cycle suspend clock test is not a physical hibernate test.
- Observed failing regressions before fixes: locked crop edges/corners refusing to shrink; injected browser preparation errors becoming null viewportWidth; interrupted worker state blocking the next capture; repeated inner-panel sticky headers; old popup results overwriting newer clipboard content; stale startup/preview responses and wrong Copy acknowledgements; permanently abandoned clipboard reads after five failed attempts; transient sequence zero replaying completed content.
- Brave HTTP fixture: Crop opened selected with a full-image guide and all eight handles; keyboard left-edge resize changed 960 to 959 pixels; mouse left-edge drag changed width to 843 pixels; Apply crop updated the original-resolution canvas to 843 x 600. Compact Pad rendered at 216 x 88 logical pixels with one close control and working close/open-history command dispatch. Fixture native IPC is simulated. After recovering from a browser-control timeout, the 320 x 800 editor fixture displayed all crop tools, eight handles and footer controls without horizontal clipping. The viewport override was reset. Actual native maximizing remains unverified.
- Production dependency audit (`pnpm audit --prod`) reported no known vulnerabilities on October 15. This does not prove the absence of application vulnerabilities. GitHub flagged [GHSA-wrw7-89jp-8q8g](https://github.com/advisories/GHSA-wrw7-89jp-8q8g) in glib 0.18.5. Locked target-specific dependency trees confirmed glib is absent from the shipped Windows x64 graph and present only through the Linux GTK stack. The alert remains open; Linux is unsupported and no Linux package is distributed.
- UI mechanical detector returned no findings for changed editor, Pad and settings surfaces. This is not an accessibility certification.
- Optimized Windows NSIS installer built and passed the local-path privacy check. Packaged installer: 2,726,026 bytes, identical to build output. Companion ZIP: 22,738 bytes, all 13 source files and two license notices verified; ZIP integrity and SHA-256 generation passed. These packages have not been installed during this session.
- Actual Brave/Search Console capture and clipboard permissions, Windows quick monitor capture, installed upgrade, cross-app native drops, mixed-DPI monitor changes, audible sound, Wispr interaction and multi-hour/hibernate reliability remain unverified. The unavailable native automation and blocked browser extension-management surface were not bypassed.
- Known remaining risks: custom/animated/virtualized pages may require a smaller mode; protected or hardware-rendered screen content can be blank; rapid clipboard overwrites can be coalesced; delayed clipboard rendering can change sequence IDs; an offscreen but visible Sidebar can suppress Pad arrivals. These changes address concrete tested defects, not every possible cause of a missing Pad.

## Earlier verification records

### SnipyNest 1.3.1 preview, October 13, 2026



- Retained result pages now copy only after an explicit Copy image click. A regression proved that loading/focusing the old result page previously attempted to write over newer clipboard content; the new behavior removes that delayed automatic write. This is a reproduced code path, not proof of the reported Wispr interaction.
- Observed red regression: shortcut clipboard failure opened a focused result tab despite the new requirement to remain on the page. The corrected regression passes.
- Frontend/Companion: 64 tests passed; TypeScript check and frontend production build passed.
- Rust 1.3.1 tests: 28 passed, zero failed, three live-clipboard tests intentionally ignored. Optimized Windows NSIS installer built successfully; public binary passed the local-path privacy check. Packaged installer: 2,706,874 bytes, identical to build output. Companion ZIP: 21,979 bytes; all 13 source files plus two license files matched, ZIP integrity passed, and SHA-256 checksums were generated.
- New coverage: focused-document fallback and focus loss, stale result/document guards, partial-result exclusion, recent-image notification suppression, bounded fingerprint cache, sequence coalescing, missed-event recovery and bounded retries after clipboard contention.
- Live browser control is now available, but policy rejected brave://extensions; reloading/testing the installed Companion through that surface was blocked. No alternative control path was used. Actual Brave/Chrome/Edge clipboard delivery remains unverified.
- Native clipboard tests that modify the user's clipboard remain ignored. Actual Wispr dictation/restoration, 2–3 hour soak, sleep/resume, multi-monitor Pad behavior, audible sound and installed upgrade remain unverified.
- Recent identical non-Windows-snip images are intentionally quiet (64 fingerprints, seeded from recent history). This is content-based suppression, not identification of Wispr or proof of its clipboard behavior. A genuinely new image from another producer still alerts. Clipboard history is never rewritten to preserve a dictation transcript.
- Recovery checks run every 500 ms; notification delivery is still primary. No measured real-time, zero CPU, zero-loss or all-websites guarantee.

## Earlier verification records

### SnipyNest 1.3.0 candidate, October 12, 2026

Status: update candidate. Automated verification is complete; live native/browser acceptance is not complete.

## Public preview publication

The maintainer authorized publishing the current project as an open-source preview on October 12, 2026, superseding the earlier completion-before-publication gate. Remaining checks below stay open and prevent a stable-release claim. Public packaging replaces the earlier supplied sound with an original synthesized cue; earlier candidate byte counts do not describe the public rebuild.

## SnipyNest 1.3.0 candidate

- Final frontend/Companion suite: 61 passed, zero failures. Combined with Rust: 85 passed, three skipped. TypeScript and optimized Windows/NSIS build passed.
- Packaged artifacts: SnipyNest_1.3.0_x64-setup.exe (2,718,201 bytes) and SnipyNest-Companion-1.3.0.zip (19,859 bytes). Installer copy matches build bytes; ZIP integrity and all 12 entries match final extension sources.
- Generated installer checks passed for SnipyNest product/publisher/version and legacy uninstall/install-location registry identity. This does not replace running the installer.

- Implemented SnipyNest display branding with legacy storage, mutex and installer upgrade identity. No GitHub publication. Installed upgrade not tested.
- Observed red regression tests for delayed scroll sampling, fractional bottom rounding, a nested main panel silently producing a one-screen image, and previous-result loss when a subsequent capture fails. Each was corrected and passed its regression.
- Added bounded scroll retries, explicitly partial output without automatic copying, shared shortcut settings, source-scoped status, result acknowledgement, cleanup watchdog and local diagnostics download.
- Added native Pad inactivity timeout (eight seconds default, configurable), optional Sidebar-close return, interaction pause, approved WAV with amplitude control/sample, and transactional snapshot-based bulk Trash/Undo.
- Rust tests: 24 passed, zero failed, three live-clipboard tests skipped (27 total). TypeScript checking passed. Sound test verifies PCM data and amplitude scaling; it does not prove audible Windows playback.
- UI static detector reported only an image without src in the extension result section. The entire section starts hidden; source is assigned before showing it. No live visual check is claimed.
- Browser-control initialization failed twice, including after resetting the kernel: “failed to write kernel assets: The system cannot find the path specified.” Browser inventory itself was inaccessible. Actual Brave/Chrome/Edge extension testing, native Pad gestures and installed app/upgrade checks could not be run. This prevents release certification.
- Remaining plan items: live original-site reproduction/verification; dynamic extent growth and arbitrary custom scrollers; persistent session recovery after worker restart; adaptive image/font settling; per-monitor Pad position memory; detailed on-disk storage breakdown/cleanup; unsaved-settings confirmation and measured performance/stress acceptance. Do not interpret candidate packaging as completion of these items.

## Previous desktop and Companion 1.2.2

- Final optimized Windows build and NSIS packaging passed after the last Settings correction. Installer: artifacts/OmniCopy_1.2.2_x64-setup.exe (2,661,905 bytes), verified identical to the build output. Companion: artifacts/OmniCopy-Companion-1.2.2.zip (17,062 bytes), ZIP integrity and all 12 entries verified against source. Packages have not been installed in this session.

- Frontend/Companion tests: 54 passed, zero failures. Rust backend: 22 passed, zero failures, three live-clipboard tests intentionally ignored (25 total). TypeScript and frontend production build passed.
- Observed failing regressions before fixes: popup retry delegated clipboard write to an unfocused offscreen document; inflated body offsetHeight caused a normal scrolling document to fail.
- New checks exercise focused popup delivery, focused result-tab creation only when the popup is absent, retained result-tab PNG and retry after clipboard denial, actual scrolling height, large pinned visual scenes, and longer render wait.
- Preview checks verify 768-pixel bounded regeneration, cached reuse, unchanged original bytes, and derived-file cleanup.
- The remaining Pad close defect was traced to mixing native show with framework cached visibility. Both close and Settings off now hide through Win32; close verifies actual native visibility. This is source-level diagnosis, not live reproduction on the user's displays. See ADR 0008.
- Capture sound uses the Windows default sound on stored image arrival, with a default-on preference. No sound, final native Pad appearance, live clipboard, or installed browser claim is made from the automated suite.

## Previous desktop 1.2.1 patch

- Optimized Rust compilation and NSIS packaging passed. The completed installer was copied to artifacts/OmniCopy_1.2.1_x64-setup.exe (2,653,774 bytes). It has not been installed in this session; prior 1.2.0 checksum files do not apply to this package.
- Final TypeScript and frontend production build passed. Frontend/Companion suite: 49 passed. Backend: 21 passed, three live-clipboard tests intentionally skipped (24 total).
- Observed failing tests before fixes: native text-only payload advertised CF_HDROP; drag pointer-down failed to suppress browser selection.
- Added production-seam checks for full Unicode native selections without file staging, mixed-selection rejection, absent Clips, image staging, movement guard reentry/cleanup, three-monitor placement with negative coordinates and mixed DPI, same-monitor preservation and work-area clamping.
- Brave browser fixture inspection confirmed the final 176x126 logical Pad layout, one close control, handle drag command dispatch, close after dragging, open history and Escape. Fixture IPC is simulated; these checks do not establish native move, hide, focus, or cross-app drop behavior.
- The user clarified that the intermittent “Cut” failure means X/close becoming unresponsive after moving a window. This is treated as a window movement/close defect, not a crop-tool defect. The actual Win32 failure has not been reproduced with native automation, which is unavailable in this session. ADR 0007 documents the concrete risks fixed and the remaining evidence limit.
- Native acceptance for this patch: move Sidebar and Pad repeatedly on all three displays; release, Escape/cancel, click X, reopen with Ctrl+Shift+V; check snips on each monitor and plain-text drops into target apps. Retest Peek blur and image-drop restoration. Installation/upgrade is not yet live-verified.
- Companion remains 1.2.0 and is unchanged by this desktop patch.

## Previous 1.2.0 baseline

- TypeScript checking and frontend production build passed.
- Frontend/Companion regression suite: 48 passed, zero failures. Production adapters run against simulated Chrome/DOM APIs. Coverage includes focus and hash changes, wrong-tab/document guards, manual scrolling during capture, visible/feed/selected-panel modes, restoration, bounded stitching, retained results after clipboard failure, crop geometry/pixels/ratio lock, redo, draft write ordering and cross-clip protection, drag gesture ownership/cancellation, and history query races.
- Rust backend: 16 passed, zero failures, three intentionally ignored tests that mutate the live clipboard (19 total). Coverage includes real storage/staging seams, original image isolation after a staged file is overwritten, complete Unicode payloads, native OLE advertised payload memory, preferences and shortcut parsing.
- Regressions were observed failing before fixes for independent drag copies, crop ratio resizing, and manual page movement during browser capture.
- Final optimized Windows compilation and NSIS packaging passed. The installer in artifacts/OmniCopy_1.2.0_x64-setup.exe matches the final build output byte for byte. All ten files in artifacts/OmniCopy-Companion-1.2.0.zip match the final extension source. SHA-256 hashes are recorded in artifacts/SHA256SUMS-1.2.0.txt. These are unsigned local packages; they have not been installed or live-certified.
- Earlier development fixture checks covered Sidebar at 380px, narrow settings/editor at 320px, paging/filter/search/error recovery and crop/undo. During this update, an existing loaded fixture showed the expanded editor at 1200x800 and the mode button changed to Return to sidebar. A subsequent refresh could not connect to the local preview through the browser tool. Final interactive draft/crop/Pad flows therefore remain unverified; the loaded fixture is not proof of the final native app.

## Live acceptance still required

- Install/update on a clean Windows account, preserving existing Clips and preferences; startup, duplicate launch, tray and uninstall behavior.
- Repeated Win+Shift+S and Ctrl+Shift+S capture, cancelled snips, paused capture, disk/queue failures, and quiet Pad arrival without stealing focus.
- The user's movement/close failure: native live reproduction is still required; the 1.2.1 movement fixes and 1.2.2 native hide correction address identified code defects but still require testing on the user's setup. Include Settings off, repeated X/Escape, sound on/off and Windows mute.
- One/five-image drops to Explorer, WhatsApp and Codex; valid target payloads; faded/hide presentation; click-through and exact restoration after cancellation without focus theft. Use the Hide during drag preference if layered-window behavior is unsuitable.
- Expanded/fullscreen native editing, dirty close, draft recovery after restart, crop handles and keyboard controls, saving/copying, and movement while a new image arrives.
- Mixed DPI at 100/125/150/200%, monitor disconnect, Pad snapping/position reset, and editor work-area bounds.
- Actual unpacked Companion in Brave, Chrome and Edge: popup/shortcut, static pages, X feeds, selected panels, browser zoom, cancellation, PNG download, clipboard denial/retry, popup closure and desktop ingestion. Protected browser pages require Windows snipping.
- Idle CPU below 0.1%, total memory including WebView2 processes, repeated editing/capture sessions, and 50 consecutive clipboard items. No measured runtime CPU/memory or zero-loss stress claim is made.

## Implemented bounds and deliberate limits

- One latest-image Pad; no automatic full Sidebar opening. It floats beside the taskbar, follows the cursor monitor sampled at the clipboard event, and remembers one desktop position, not a per-monitor layout or embedded taskbar widget. Windows toast integration is absent.
- One live editing document uses the same WebView across inline/window/fullscreen. Editor mode and bounds are not persisted. Explicit zoom remains absolute on resize, but checkpointed drafts do not preserve viewport/pan.
- Editor originals: 40MP, 32767px per side; undo history: 4 MiB accounting and 256 operations; one recovery draft: 64 MiB serialized and seven days. Saved Clips are flattened PNG, not editable project files.
- Companion output: 32MP, 32767px per side, 50 frames; one background result PNG up to 64 MiB retained five minutes or until next capture; each opened result tab owns its loaded PNG until closed. Feed mode captures at most five initial viewports. Dynamic content is not guaranteed seam-free. Cross-origin embedded scroll areas and protected browser pages are unsupported.
- Companion delivery is the system clipboard, not Native Messaging or desktop storage acknowledgement. The desktop installer does not update the extension.

Historical HANDOFF.md and walkthrough.md claims do not certify this version. ADRs 0006–0008 record the implemented architecture and subsequent corrections.
