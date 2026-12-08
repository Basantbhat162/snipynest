# SnipyNest Companion 2.0.0 development build

Capture supported webpages as PNG or PDF, copy, or save the completed file. SnipyNest desktop must be running with monitoring enabled to collect the clipboard capture. Copied does not mean desktop storage acknowledged it. Optional Native Messaging carries desktop-key control messages; image and PDF bytes still use the bounded clipboard bridge.

PDF output also carries the capture through a bounded custom clipboard format understood by desktop 1.6.0. The normal PNG remains available to paste into image editors, chats and documents. An older desktop can collect only the PNG.

## Install or update

Requires Chromium extension APIs equivalent to Chrome 116 or later. Chrome, Edge and Brave require live acceptance testing for this build. Load this directory with Load unpacked in extension management, or reload the existing unpacked extension after updating its files. The desktop installer does not update the extension.

This build adds a stable public extension key for the optional desktop connection. Its ID is `boihglcaihdnnnpfkojeaaoicdnjdcbh`. Existing unpacked entries without that key may need to be removed and loaded again. Review actual shortcut assignments afterward; browser settings and saved theme preferences may reset for the new ID. The manifest contains only a public key, not a private signing key.

The popup has three big actions: **Visible area** (V), **Full page** (F) and **Full page as PDF** (P). **More ways to capture** holds **Area**, **Element**, **In 3 seconds**, **Scrolling panel** and **Loaded feed**, and the **Pause animations** and **Extra rendering time** switches. Protected pages show why they can't be captured instead of the buttons. **Settings** contains the theme, the full-page method, actual shortcut assignments and the optional desktop connection. Change shortcut assignments in the browser’s extension-shortcut page; the extension cannot assign arbitrary browser commands itself.

Enable file URL access separately for local HTML. Browser settings, extension stores and protected documents cannot use scrolling capture; use Win+Shift+S there.

## Full-page method

Full page, Full page as PDF and Element can be made two ways (docs/adr/0030-companion-one-go-render.md):

- **Render in one go** (recommended). The browser lays the page out once and renders it in tiles of up to 8,000 device pixels through its debugging protocol. App shells with an inner scroller are unrolled for the capture, so the header appears once and nothing is trimmed. 3D and WebGL scenes come from the composited surface. The tab doesn't have to stay in front. This needs the optional **debugger** permission. The first time you choose Full page, the popup explains it and offers **Allow and capture** or **Use the slower way**. While it works the browser shows a bar saying SnipyNest "started debugging this browser"; the bar closes a few seconds after the capture. Change the choice in **Settings › Full-page method**; choosing Scroll and stitch there also removes the permission.
- **Scroll and stitch.** No extra permission. The page scrolls in front of you and visible frames are joined, as before.

If the render fails (the permission was removed, DevTools is open on the tab, you press Cancel on the debugging bar), the same capture runs again with scroll and stitch. It waits for the debugging bar to close first, because the page grows when it does.

Before either method captures, it gets the page ready:

- **Pause animations** (on by default): transitions finish at once, finished-length animations jump to their end and endless ones hold still. Reveal-on-scroll sections show complete. Everything restarts when the page is restored.
- **Lazy content:** images marked `loading="lazy"` load now, `data-src` placeholders are swapped, and a quick pass through the page (at most 5 seconds) lets scroll-triggered loaders run. Fonts and images are awaited for up to 2.5 seconds.
- **Smooth-scroll libraries:** a page-level Lenis is stopped and restarted afterwards. A Locomotive-style wrapper that moves content with a transform is unrolled so the page scrolls normally.

## Modes

- Full page: finite documents; automatically uses the largest mostly-visible inner scrolling panel. With several panels the largest is captured instead of stopping with an error.
- Visible area: one viewport at the current scroll position.
- Area: drag a box on the page. Enter captures what you see; Escape cancels.
- Element: point at a part of the page and click. Enter captures the whole page instead. An element taller than the window is rendered in one go, or scrolled through.
- In 3 seconds: the popup closes and the badge counts 3, 2, 1, then Visible area is captured: time to open a menu or hover a control. Cancel in the popup stops the countdown.
- Loaded feed: starts at the top, capped at the initial document height or five viewports. This does not capture an infinite timeline completely.
- Scrolling panel: click inside a panel with its own scrollbar. A panel partly outside the window is scrolled into view, and if it still runs past the window its edges are trimmed (the result says so) instead of refusing. Escape cancels selection, which also times out after 60 seconds. Cross-origin embedded scrollers are unsupported.

**Alt+Shift+S** takes a quick visible-area PNG at the current scroll position and copies it automatically. **Alt+Shift+L** captures a full scrolling page as PNG. **Alt+Shift+P** captures a full scrolling page as PDF and also copies its PNG. These shortcuts choose their own area and output regardless of saved popup mode. The old Alt+Shift+S command identity is retained for existing installations; its behavior is now visible capture. Existing custom assignments remain in place; new shortcuts may be unassigned if another extension uses them. The popup shows the actual assignments and links to shortcut settings. Desktop Ctrl+Shift+S opens SnipyNest area capture; Ctrl+Alt+S captures the monitor under the pointer.

With scroll and stitch, keep the captured tab selected, the browser restored, and size/zoom unchanged. The popup may close while capture continues. Focus and `#hash` changes don't fail a capture. Changing tabs (scroll and stitch only), replacing the document, or a client-side route change to another address (a Next.js navigation, say) stops it: "The page changed while capturing". Cancel restores scroll and temporary styles. Dynamic content can still cause seams; use Visible area or Windows snipping when coverage is unreliable.

Enable **Extra rendering time** for slower pages. Turn **Pause animations** off to capture moving parts as they are. Large pinned scenes are kept. No extension can guarantee every custom scroll engine or JavaScript-driven animation (requestAnimationFrame motion is not paused); Visible area is the reliable fallback for a particular frame. Full page measures the actual scrolling element to avoid false end-of-page failures.

## Results and limits

Choose **More capture options → Output → PDF + PNG clipboard image** for a PDF of the chosen capture area, or use **Scrolling PDF** / its shortcut. PDFs use A4 image pages with JPEG encoding at quality 0.95; text is not selectable or searchable. The limit is 100 pages, 32 MiB PDF, and 64 MiB combined retained PNG/PDF. Page content stays local; PDF generation needs no external service or download permission (the debugger permission is only for the optional one-go render). Save PDF and Save PNG are available in the popup for five minutes. Partial results stay PNG-only and are never automatically copied as complete captures.

## Optional desktop keys

In desktop **Settings → Shortcuts → Browser keys**, select your browser and set up the connection. This registers `com.snipynest.companion` under the current Windows account and prepares a versioned local helper. In Companion **Settings**, enable desktop-key access. Its permission prompt requests Native Messaging and all-site capture access because an external desktop key does not grant activeTab for a newly opened page. Ordinary popup capture and browser shortcuts keep working without this permission grant.

Assign spare keys in desktop **Single-key capture**, enable the mode and save. Browser visible PNG always captures one viewport; Browser full PNG and Browser full PDF always scroll the full bounded page, independently of saved popup options. A focused normal tab and an idle capture service are required. Focus loss or tab changes cancel pending control requests. The control channel carries only action codes, temporary session IDs, tab IDs and readiness, never page URLs or captured pixels. It uses local Windows messages, without a TCP listener. Native messages are bounded to 4 KiB.

**Disconnect and remove extra access** closes the port and removes the optional permissions. Closing the desktop restores reserved keys; the helper cannot restart the app or capture by itself. App startup refreshes an existing helper registration. After an upgrade, disconnect and reconnect Companion if its old helper port remains open. The helper is user-installed code, not a hardware driver.

With desktop 1.6.0 running and monitoring enabled, a copied PDF capture appears as a PDF in Capture Pad and All history. Drag its preview or grip to a compatible file-drop destination; not every app accepts PDFs. The PDF is copied into staging before sharing, preserving the stored original. Desktop monitoring pause prevents collection. Clipboard success alone does not certify that desktop stored the PDF. If copying fails, keep the captured page active or reopen the popup and choose Copy PNG + PDF, or Save PDF.

The latest completed PNG stays available for five minutes or until a replacement capture succeeds. Reopen the popup for preview, Copy retry or Save PNG. When offscreen copying fails, the extension tries the focused captured page, then the action popup. If those cannot deliver, a small focused extension window opens while the captured tab is still selected and its browser focused. A result-bound, single-use 30-second lease permits one automatic PNG/PDF write. Success closes the window; failure leaves Copy and Save controls. Partial, replaced, expired or manually reopened results never copy automatically. A PNG toolbar badge marks an uncopied result. Page transfer is limited to 16 MiB; the focused extension window uses retained Blob URLs within the existing 64 MiB budget.

The popup uses an explicit 344px width and shows the loaded version below SnipyNest. If it still shows the old theme selector and long capture form, the browser is loading an older folder. Updating the desktop does not update an unpacked extension. Version 1.6.2 uses the stable public ID shown above; replace pre-key entries through browser extension management, then review shortcut bindings. Browser commands need Ctrl or Alt combinations; bare function/navigation keys use the optional desktop connection. That connection is not required for browser Ctrl/Alt shortcuts or clipboard collection by desktop.

Limits: 32 million pixels and 32,767 pixels per side. A longer or sharper page is scaled down to fit, to no less than half resolution; beyond that it is refused. Other limits: 120 frames or tiles, at least 550 ms between scrolled frames (tiles of a one-go render have no wait), a capture deadline of 90 seconds or 1.5 seconds per screen for longer pages, a 20-second timeout per frame, a 90-second timeout for encoding the result, and 64 MiB completed PNG.

During a scrolling capture, scrollbars are hidden. Each frame waits about 250 ms, plus up to 1.2 s for images in view that are still loading; Slow pages keeps 1.4 s. Pinned headers are found with one page scan, including open shadow roots, and changes are then tracked instead of scanning again for every frame. Visible area delivers the browser's own PNG without encoding it again. Extension stores, PDF viewers and browser pages are refused with an explanation. Raw canvas memory can reach 128 MB plus temporary bitmap/encoding memory. Horizontal overflow is omitted. The offscreen document closes on failure/cancellation; successful captures retain the bounded result.

## Verification

Run node --test extension/tests/*.test.mjs. Tests execute production adapters through simulated Chrome/DOM APIs, including focus/hash handling, active-tab/document protection, capture modes, both full-page methods and the fallback, cleanup, stitching and clipboard failure recovery.

`pnpm test:companion` (`extension/tests/e2e/run.mjs`) loads an unpacked copy into headless Microsoft Edge and captures synthetic fixture pages at 100% and 150%: a long page with a fixed header, a 100vh hero, reveal-on-scroll sections and a JavaScript lazy image; an app shell with an inner scroller; a WebGL canvas; a Locomotive-style transform scroller; a client-side route change; Element, Area and In 3 seconds. It checks the PNG row by row. Branded Chrome ignores `--load-extension`, so Edge is the default. Neither suite certifies Brave, Chrome or Edge with a person at the keyboard.

Live acceptance still requires Chrome/Edge/Brave popup and shortcut captures, nested panels, feeds, zoom/DPI, cancellation, clipboard denial, PNG download and installed desktop ingestion. See docs/VERIFICATION.md in the project.

## 1.3.0 recovery

Scroll offsets are measured after settling. Fractional bottom rounding is tolerated, and stalls get two bounded retries. A permanent stall with captured frames produces an explicitly partial image that is not automatically copied. Capture visible area and Choose scrolling panel are directly available after errors. Save capture diagnostics downloads a local bounded trace without page text or screenshots. No diagnostics are uploaded.

This is a public preview. Production-adapter regressions do not certify actual Brave/Chrome/Edge clipboard permission behavior. Browser automation could inspect its inventory, but policy blocked access to extension management to reload and verify this build. No claim of all-website support or live certification is made.

Opening the popup does not automatically copy an older retained result over your current clipboard. Use **Copy image** for that result; a new capture started in the popup can still finish copying automatically while focused. Interrupted capture state is restored before retrying. If a page has several similar scrolling panels, use **Choose scrolling panel** to select the intended content.

### Appearance

Choose Light or Dark from the Theme selector in Companion Settings. The selection persists for extension pages independently of the desktop app. Screenshots retain their original colors.
