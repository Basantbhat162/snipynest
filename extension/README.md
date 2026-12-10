# SnipyNest Companion 2.1.0 development build

Capture supported webpages as PNG or PDF, copy, or save the completed file. Every copy goes to the clipboard and carries a small marker (`web application/x-snipynest-capture`). SnipyNest desktop, when it is running with monitoring on, saves the copy and shows its toast for every marked capture, also when the same page is captured twice. Copied does not mean desktop storage acknowledged it.

PDF output also carries the capture through a bounded custom clipboard format understood by desktop 1.6.0. The normal PNG remains available to paste into image editors, chats and documents. An older desktop can collect only the PNG.

## Install or update

Requires Chromium extension APIs equivalent to Chrome 116 or later. Chrome, Edge and Brave require live acceptance testing for this build. Load this directory with Load unpacked in extension management, or reload the existing unpacked extension after updating its files. The desktop installer does not update the extension.

The manifest keeps a stable public key, so the ID stays `boihglcaihdnnnpfkojeaaoicdnjdcbh`. The manifest contains only a public key, not a private signing key. It holds `tabCapture` for recording (no install warning), and its only optional permission is `downloads`, asked for the first time Record is chosen. `tabCapture` can't be optional in practice: Chromium adds tab capture to a tab's click grant only if the extension already holds it at the click. Chromium never allows `debugger` as optional (Brave reported "Permission 'debugger' cannot be listed as optional" for 2.0).

The popup has three big actions: **Visible area** (V), **Full page** (F) and **Full page as PDF** (P). **More ways to capture** holds **Area**, **Element**, **In 3 seconds**, **Scrolling panel**, **Loaded feed** and **Shortcuts**, and the **Pause animations** and **Extra rendering time** switches. Protected pages show why they can't be captured instead of the buttons. **Shortcuts** lists the current browser keys ("Not set" when the browser or another extension already uses a combination) and opens the browser's shortcut page; if the browser refuses to open it, the address is shown with a Copy button. **Settings** contains the theme and the same shortcut list. The extension cannot assign browser keys itself.

Enable file URL access separately for local HTML. Browser settings, extension stores and protected documents cannot use scrolling capture; use Win+Shift+S there.

## Full page

Full page, Full page as PDF and Element taller than the window scroll the page in front of you and join the visible frames (scroll and stitch). No extra permission is needed. The one-go render of 2.0 is removed: it depended on the debugger permission, which Chromium refuses as optional, so it never ran in a real install (docs/adr/0030-companion-one-go-render.md is superseded).

Before it captures, the extension gets the page ready:

- **Pause animations** (on by default): transitions finish at once, finished-length animations jump to their end and endless ones hold still. Reveal-on-scroll sections show complete. Everything restarts when the page is restored.
- **Lazy content:** images marked `loading="lazy"` load now, `data-src` placeholders are swapped, and a quick pass through the page (at most 5 seconds) lets scroll-triggered loaders run. Fonts and images are awaited for up to 2.5 seconds.
- **Smooth-scroll libraries:** a page-level Lenis is stopped and restarted afterwards. A Locomotive-style wrapper that moves content with a transform is unrolled so the page scrolls normally.

## Modes

- Full page: finite documents; automatically uses the largest mostly-visible inner scrolling panel. With several panels the largest is captured instead of stopping with an error.
- Visible area: one viewport at the current scroll position.
- Area: drag a box on the page. Enter captures what you see; Escape cancels.
- Element: point at a part of the page and click. Enter captures the whole page instead. An element taller than the window is scrolled through.
- In 3 seconds: the popup closes and the badge counts 3, 2, 1, then Visible area is captured: time to open a menu or hover a control. Cancel in the popup stops the countdown.
- Loaded feed: starts at the top, capped at the initial document height or five viewports. This does not capture an infinite timeline completely.
- Scrolling panel: click inside a panel with its own scrollbar. A panel partly outside the window is scrolled into view, and if it still runs past the window its edges are trimmed (the result says so) instead of refusing. Escape cancels selection, which also times out after 60 seconds. Cross-origin embedded scrollers are unsupported.

**Alt+Shift+S** takes a quick visible-area PNG at the current scroll position and copies it automatically. **Alt+Shift+L** captures a full scrolling page as PNG. **Alt+Shift+P** captures a full scrolling page as PDF and also copies its PNG. These shortcuts choose their own area and output regardless of saved popup mode. The old Alt+Shift+S command identity is retained for existing installations; its behavior is now visible capture. Existing custom assignments remain in place; new shortcuts may be unassigned if another extension uses them. The popup shows the actual assignments and links to shortcut settings. Desktop Ctrl+Shift+S opens SnipyNest area capture; Ctrl+Alt+S captures the monitor under the pointer.

With scroll and stitch, keep the captured tab selected, the browser restored, and size/zoom unchanged. The popup may close while capture continues. Focus and `#hash` changes don't fail a capture. Changing tabs (scroll and stitch only), replacing the document, or a client-side route change to another address (a Next.js navigation, say) stops it: "The page changed while capturing". Cancel restores scroll and temporary styles. Dynamic content can still cause seams; use Visible area or Windows snipping when coverage is unreliable.

Enable **Extra rendering time** for slower pages. Turn **Pause animations** off to capture moving parts as they are. Large pinned scenes are kept. No extension can guarantee every custom scroll engine or JavaScript-driven animation (requestAnimationFrame motion is not paused); Visible area is the reliable fallback for a particular frame. Full page measures the actual scrolling element to avoid false end-of-page failures.

## Record a tab

The popup's **Record** row has **Record tab** (R) and **Record full page**, with **Tab sound** (on) and **Scroll speed** (Slow, Normal, Fast). **Alt+Shift+R** starts and stops a tab recording. See ADR 0039 in the project for the design.

- **Permission:** the first Record asks the browser to let SnipyNest manage downloads, so the video can be saved to `Downloads\SnipyNest` by itself. The recording starts either way; if you refuse, use **Save video** when you stop. The browser lets an extension record a tab only after a click on its button (or its shortcut) on that tab, so Record in the popup and Alt+Shift+R always work, and a failed start shows **!** on the button with the reason in its tooltip.
- **Record tab** records the tab as you use it, also across pages you open in it. **Record full page** goes to the top, waits a second, scrolls to the bottom (following content that loads as it goes), waits 0.8 s and stops. A wheel turn, click, touch or key on the page stops the scroll early, and the recording is saved. So does going to another page. The page's scroll position and styles are put back after the video is made.
- **While recording:** the button shows **REC** (**II** when paused). The popup shows the time with **Pause**/**Resume**, **Stop and save** and **Discard**, which asks for a second click. Image captures wait until the recording ends.
- **Saving:** MP4 (H.264 and AAC) when the browser can make it, otherwise WebM. Files go to `Downloads/SnipyNest/SnipyNest tab <date> <time>.mp4` (or `page`) without a Save As prompt. **Last recording** shows its length, size and picture size, and **Show in folder**. If the browser refuses the download, **Save video** saves it by hand for 10 minutes.
- **Stops by itself** after an hour of recorded time (the popup warns from 55 minutes), when the tab closes, or when the browser stops sharing the tab. What was recorded is saved.
- **Limits:** the picture is the tab at its device pixels, at most 2560 × 1440 (or 1440 × 2560), 30 frames a second. Browser pages, extension stores and PDF viewers can't be recorded, and protected video records black. The microphone is not recorded; use SnipyNest screen recording for that. Parts are kept as Blobs, which the browser moves to disk; an hour at 1080p is about 2.8 GB.
- **SnipyNest desktop 2.2** adds each new video in `Downloads\SnipyNest` to the Library, unless **Add browser recordings to the Library** is off. A browser set to ask where to save, or to save somewhere else, puts the file out of its sight.

## Results and limits

Choose **More capture options → Output → PDF + PNG clipboard image** for a PDF of the chosen capture area, or use **Scrolling PDF** / its shortcut. PDFs use A4 image pages with JPEG encoding at quality 0.95; text is not selectable or searchable. The limit is 100 pages, 32 MiB PDF, and 64 MiB combined retained PNG/PDF. Page content stays local; PDF generation needs no external service or download permission (the debugger permission is only for the optional one-go render). Save PDF and Save PNG are available in the popup for five minutes. Partial results stay PNG-only and are never automatically copied as complete captures.

## Desktop keys removed

2.0's optional desktop connection (single keys such as Page Up for browser captures, through a native-messaging helper) is removed. Use the browser shortcuts above. SnipyNest desktop 2.1 removes the helper's registrations and generated files on its first start and when it is installed; it touches only registrations that point at its own `host.json`.

With desktop 1.6.0 running and monitoring enabled, a copied PDF capture appears as a PDF in Capture Pad and All history. Drag its preview or grip to a compatible file-drop destination; not every app accepts PDFs. The PDF is copied into staging before sharing, preserving the stored original. Desktop monitoring pause prevents collection. Clipboard success alone does not certify that desktop stored the PDF. If copying fails, keep the captured page active or reopen the popup and choose Copy PNG + PDF, or Save PDF.

## Who copies a capture

One place copies each capture, so it is copied once:

1. A capture started from the popup is copied by the popup while it is open and focused.
2. A capture started with a browser shortcut is copied inside the captured page, which has focus then. The image reaches the extension's private script world in parts of at most 8 MiB of base64, one script call each, up to the 64 MiB capture budget. Nothing is posted to the page's own scripts. Focus is checked before anything is moved.
3. If neither can copy (you switched apps during a long capture), the toolbar shows a **PNG** badge. The next time you click the SnipyNest button within 2 minutes, the popup copies that capture once. No extra window opens.

Partial and replaced captures never copy automatically. The latest completed PNG stays available for five minutes for **Copy image** and **Save PNG**. A PDF that can't be made (for example over 100 pages) never costs the PNG: the PNG is copied and the popup says why the PDF is missing.

Every step that runs in the page has a time limit, so a page dialog (alert, "Leave site?") ends the capture with a message instead of blocking later ones. **Cancel** always works. If the extension stops answering, the page restores itself 2 minutes after the last capture step; picking an Area or Element doesn't count against that.

The popup uses an explicit 344px width and shows the loaded version below SnipyNest. If it still shows the old theme selector and long capture form, the browser is loading an older folder. Updating the desktop does not update an unpacked extension. Browser commands need Ctrl or Alt combinations.

Limits: 32 million pixels and 32,767 pixels per side. A longer or sharper page is scaled down to fit, to no less than half resolution; beyond that it is refused. Other limits: 120 frames or tiles, at least 550 ms between scrolled frames (tiles of a one-go render have no wait), a capture deadline of 90 seconds or 1.5 seconds per screen for longer pages, a 20-second timeout per frame, a 90-second timeout for encoding the result, and 64 MiB completed PNG.

During a scrolling capture, scrollbars are hidden. Before the frames, the page is passed through once, one painted frame per screen and at most 3 s, so lazy content loads. Each frame waits until the scroll stops, for images in view that are still loading (up to 1.2 s) and for two painted frames; Slow pages adds 1.4 s. The browser allows two captures a second, so a page of n screens takes at least n ÷ 2 seconds. A PDF is encoded while the PNG is. Pinned headers are found with one page scan, including open shadow roots, and changes are then tracked instead of scanning again for every frame. Visible area delivers the browser's own PNG without encoding it again. Extension stores, PDF viewers and browser pages are refused with an explanation. Raw canvas memory can reach 128 MB plus temporary bitmap/encoding memory. Horizontal overflow is omitted. The offscreen document closes on failure/cancellation; successful captures retain the bounded result.

## Verification

Run node --test extension/tests/*.test.mjs. Tests execute production adapters through simulated Chrome/DOM APIs, including focus/hash handling, active-tab/document protection, capture modes, both full-page methods and the fallback, cleanup, stitching and clipboard failure recovery.

`pnpm test:companion` (`extension/tests/e2e/run.mjs`) loads an unpacked copy into headless Microsoft Edge and captures synthetic fixture pages at 100% and 150%: a long page with a fixed header, a 100vh hero, reveal-on-scroll sections and a JavaScript lazy image; an app shell with an inner scroller; a WebGL canvas; a Locomotive-style transform scroller; a client-side route change; Element, Area and In 3 seconds. It checks the PNG row by row. Branded Chrome ignores `--load-extension`, so Edge is the default. Neither suite certifies Brave, Chrome or Edge with a person at the keyboard.

`pnpm test:companion-record` (`extension/tests/e2e/record.mjs`) records the synthetic long page in headless Edge with Record tab (pause, resume, scroll, stop) and Record full page (to the end, and stopped by a wheel turn), closes a recorded tab, and checks the files saved in a throwaway download folder. Each recording starts with a real toolbar-button click (`Extensions.triggerAction`, which needs `--enable-unsafe-extension-debugging`), and one uses the popup's own Record tab and Stop buttons; a start without a click must be refused. A headless browser can't answer the permission prompt, so that copy lists only `downloads` as granted. Pass `--browser <path to brave.exe>` to run it in Brave.

The headless Edge check (`node extension/tests/e2e/run.mjs`) loads the real manifest, adding only site access because a headless run can't click the toolbar button. Live acceptance still requires Chrome/Edge/Brave popup and shortcut captures, nested panels, feeds, zoom/DPI, cancellation, clipboard denial, PNG download and installed desktop ingestion. See docs/VERIFICATION.md in the project.

## 1.3.0 recovery

Scroll offsets are measured after settling. Fractional bottom rounding is tolerated, and stalls get two bounded retries. A permanent stall with captured frames produces an explicitly partial image that is not automatically copied. Capture visible area and Choose scrolling panel are directly available after errors. **Diagnostics** downloads a local bounded trace without page text or screenshots, including where each copy was attempted and why it was skipped or failed. It survives the browser putting the extension to sleep for the rest of the browser session. No diagnostics are uploaded.

This is a public preview. Production-adapter regressions do not certify actual Brave/Chrome/Edge clipboard permission behavior. Browser automation could inspect its inventory, but policy blocked access to extension management to reload and verify this build. No claim of all-website support or live certification is made.

Opening the popup copies only a capture that nobody could copy yet, once, within 2 minutes; it never copies an older result over newer clipboard content. Use **Copy image** for that. Interrupted capture state is restored before retrying. If a page has several similar scrolling panels, use **Choose scrolling panel** to select the intended content.

### Appearance

Choose Light or Dark from the Theme selector in Companion Settings. The selection persists for extension pages independently of the desktop app. Screenshots retain their original colors.
