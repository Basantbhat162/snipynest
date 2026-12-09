# ADR 0030: Companion renders full pages in one go, with scroll and stitch as the fallback

Date: 2026-12-08. Status: superseded by ADR 0032 (2.1 removes the one-go render: Chromium refuses "debugger" as an optional permission, so it never ran in a real install). Implemented on the redesign Phase 8 branch. Checked in headless Microsoft Edge with synthetic fixture pages; Brave, Chrome and Edge with a person at the keyboard are not yet checked (see ../VERIFICATION.md).

## Context

The Companion captured full pages only by scrolling the window and joining visible frames (`chrome.tabs.captureVisibleTab`). The owner reported that it failed where GoFullPage works:

- "Keep the entire selected panel visible before capturing": any inner scroller that ran even 1 px past the window was refused. A 100vh panel under a header always was.
- Animated sites: reveal-on-scroll sections were captured mid-fade or invisible.
- 3D/WebGL backgrounds repeated in every frame, or blanked.
- Smooth-scroll sites (Lenis, Locomotive) gave one frame or "The page keeps moving".
- A Next.js client navigation during capture joined two pages.

The owner chose "Both, smart": a one-pass render through the browser's DevTools protocol by default, which shows a debugging bar, and a smarter scroll and stitch as the fallback.

## Decision

**Two engines behind the same capture controller** (`capture-core.mjs`). The adapter in `background.js` picks the engine for each capture:

- **One-go render** for Full page, Full page as PDF and Element when the optional `debugger` permission is granted and the person hasn't chosen "Use the slower way" (`captureEngine` in extension storage). The worker attaches to the tab, the page is prepared (below), and `Page.captureScreenshot` with `captureBeyondViewport` and `fromSurface` returns tiles of at most 8,000 device pixels. The tiles go through the existing offscreen stitcher unchanged: the controller treats a tile as a frame, `scroll` returns the tile offset without scrolling, and the 550 ms frame pacing is skipped because no capture quota applies. An inner scroller (an app shell) is unrolled first: it and its ancestors are marked, and a stylesheet rule sets `overflow: visible; height: auto`, so the document grows to the content and the browser renders it once. Checked in headless Edge: a 100vh hero is not stretched by `captureBeyondViewport`, and a fixed header appears once.
- **Scroll and stitch** for everything else, and as the fallback. If a render fails for any reason other than cancellation, its error is held back and the capture runs once more with scroll and stitch.

**The debugging bar resizes the page.** Chromium shows "SnipyNest started debugging this browser" when the worker attaches, which shrinks the viewport, and keeps it for about five seconds after detaching. The render waits 150 ms after attaching before it measures. Scroll and stitch, after a render on the same tab, waits until the viewport is back to its height before the render (at most 7 seconds); otherwise it fails with "The browser size changed".

**Page preparation, shared by both engines** (`page-capture.mjs`, injected functions):

- Pause animations (default on, a popup switch): a removable style makes transitions instant; `document.getAnimations()` are finished if they have an end and paused if not; this runs again before each frame. Paused animations are resumed on restore. requestAnimationFrame motion is not paused (no virtual time), so canvases keep drawing.
- Lazy content: `loading=lazy` becomes eager, `data-src` placeholders are swapped, and a fast pass through the page (capped at 5 seconds) triggers scroll-driven loaders before fonts and images are awaited (2.5 seconds).
- Smooth scroll: a page-level Lenis is stopped and started again; a transform-scrolled wrapper (`[data-scroll-container]`, `#smooth-content`, `[data-lenis-content]`) is unrolled.
- Everything is undone in `restore()`, which the watchdog also calls.

**No dead ends in scroll and stitch:** auto-detection takes the largest inner scroller that is at least 80% visible; several panels no longer stop the capture. A chosen panel outside the window is scrolled into view; if it still runs past the window it is trimmed to what shows and the result carries a notice.

**Route changes:** each frame compares the tab's address without its `#hash` to the one the capture started on.

**New modes:** Area (a drag on a full-window layer, one cropped frame), Element (hover and click; rendered with a clip in one go, or cropped / scrolled through with scroll and stitch) and In 3 seconds (a countdown in the badge, cancellable).

**Limits:** 120 frames (was 50), and a deadline of 90 seconds or 1.5 seconds per screen, whichever is longer.

## Consequences

- The debugger permission is optional and asked for from a click, with a one-paragraph explanation first. People who decline keep the previous behaviour.
- While a render runs, the browser shows its debugging bar. DevTools open on the same tab blocks the attach, so that capture uses scroll and stitch.
- Delivery is unchanged: the PNG (and PDF) still goes through the clipboard. Chunked delivery over native messaging, overlap matching between frames and re-measuring growing pages are not done.
- `extension/tests/e2e/run.mjs` is the first real-browser test of the Companion. It needs Edge, because branded Chrome ignores `--load-extension`, and it makes the optional permissions required in its throwaway copy.
