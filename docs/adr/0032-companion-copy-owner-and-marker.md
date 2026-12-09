# ADR 0032: One copy owner per Companion capture, a capture marker, and no render engine or desktop keys

Date: 2026-12-09. Status: implemented on `fix/2.1.0`. Supersedes ADR 0030 and the browser-control half of ADR 0012; ADR 0003's Native Messaging companion is retired. Checked with unit tests and headless Microsoft Edge (see ../VERIFICATION.md). Brave, Chrome and Edge with a person at the keyboard are not yet checked.

## Context

The owner reported four Companion problems with 2.0.0:

- Brave listed the error "Permission 'debugger' cannot be listed as optional". Chromium never accepts `debugger` as an optional permission, in Chrome and Edge too. The one-go render of ADR 0030 therefore never ran in a real install. The headless check didn't catch it because it added `debugger` to the manifest before loading the extension.
- A "SnipyNest — Your capture" window opened after many full-page captures. It was the last fallback when every copy failed, and copies failed often: the offscreen document never has focus, and the page copy refused anything over 16 MiB.
- Captures started from the popup weren't copied until "Copy image" was clicked. The popup copied only if it was still focused at the end, and two automatic copy paths could block each other.
- The desktop toast didn't appear for a second capture of the same page: the desktop took the matching picture for a clipboard restore.

The owner also asked to remove the browser single keys and their desktop connection completely.

## Decision

**Scroll and stitch only.** The one-go render and its permission screen and setting are removed. The manifest asks for no optional permissions. The headless check loads the real manifest and adds only site access, which a headless run can't get by clicking the toolbar button. A test fails if the manifest lists `debugger` or `nativeMessaging`, or any optional permission.

**One owner copies each capture.** When a capture finishes and the offscreen document couldn't copy it, `deliver` in `background.js` asks, in order:

1. The popup. It accepts only while it has focus, which means it was just clicked, and copies once per capture ID.
2. The captured page, when it has focus (a browser shortcut). Focus is checked before anything is moved. The PNG and PDF are read from the offscreen document in parts of 6 MiB (8 MiB of base64), staged one script call at a time in the page's isolated extension world, then written with one `navigator.clipboard.write`. This reaches the 64 MiB capture budget. Nothing is posted to the page's own scripts.
3. Nobody. The toolbar shows a PNG badge. The next popup opened within 2 minutes asks the worker (`claim-copy`) and copies the capture once.

No window is opened. Partial and replaced captures never copy automatically.

**Every copy carries a marker.** The format `web application/x-snipynest-capture` holds the capture ID. Chromium stores web custom formats in the clipboard's "Web Custom Format Map". The desktop reads that map (`clipboard::pdf::capture_marker`), and `ImageArrivals::should_notify_marked` always shows the toast for a marked arrival.

**Desktop keys are removed.** The `browser_bridge` module, its commands, the "Browser keys" settings, the browser actions for single keys and `desktop-control.mjs` are deleted. Old preference files load with those bindings dropped quietly. `legacy_cleanup.rs` (8 s after start) and the installer hooks (install and uninstall) remove the current-user registrations that point at SnipyNest's own `host.json` and only the files SnipyNest generated.

**Page steps are bounded.** Each `chrome.scripting` call has a time limit (15 s; 2 min to prepare a long page; 10 min while the person picks an Area or Element), so a page dialog ends the capture. Cancel works in every phase. The page's own safety restore is pushed back at every capture step and paused while picking. Restoring always removes the page marker, even when one restore step fails.

## Consequences

- Pages that only the render engine captured well (app shells with an inner scroller, WebGL behind fixed layers) use scroll and stitch, as in 1.x. The README no longer promises the render.
- A capture made while the person is in another app is copied only when they click the SnipyNest button within 2 minutes. After that they can still use Copy image or Save PNG for five minutes.
- Single keys can't start browser captures. Browser shortcuts need Ctrl or Alt.
- The extension keeps its public key and ID. The Native Messaging host name stays reserved for the cleanup.
