# SnipyNest

A Windows clipboard workspace with searchable history, screenshot editing, a small Capture Pad, and a browser companion for webpage screenshots.

**Current source: 2.0.0 development build.** 2.0 brings a Windows 11 redesign, faster Screen snip and drag, an indexed history search, a Select tool and more editing tools, and a redesigned Companion; see CHANGELOG.md. Quick Clipboard adds compact search, filters, pins and one-action paste. Screen snip uses a binary frozen frame and disables native window transitions. Search can reveal a Clip in history, Shift-click selects a range, and Screen snip spans the extended desktop with compact tools. Image editing supports keyboard zoom and lossless PDF export. The features below require the updated desktop and Companion. The public downloads below remain 1.5.1.

## Download for Windows

**[Download Windows installer (.exe)](https://github.com/Basantbhat162/snipynest/releases/download/v1.5.1-preview/SnipyNest_1.5.1_x64-setup.exe)**

Windows 10/11 **64-bit (x64)** desktop only. No macOS, Linux, mobile or native ARM64 installer is currently provided. The browser extension is optional and installed separately.

| Download | What to do with it |
| --- | --- |
| [Windows installer — 1.5.1](https://github.com/Basantbhat162/snipynest/releases/download/v1.5.1-preview/SnipyNest_1.5.1_x64-setup.exe) | Run the `.exe` to install the desktop app. |
| [Browser extension — ZIP](https://github.com/Basantbhat162/snipynest/releases/download/v1.5.1-preview/SnipyNest-Companion-1.5.1.zip) | Extract it, then follow the [Load unpacked guide](#install-the-browser-companion). |
| [SHA-256 checksums](https://github.com/Basantbhat162/snipynest/releases/download/v1.5.1-preview/SHA256SUMS-1.5.1.txt) | Verify the downloaded files. |

[Release notes and all files](https://github.com/Basantbhat162/snipynest/releases/tag/v1.5.1-preview). You do not need Git, a GitHub account or the source-code ZIP to install the app.

**Public preview — 1.5.1.** This is usable development software, not a certified stable release. Automated checks pass, but live browser and Windows acceptance remain incomplete. Some pages with custom scrolling, infinite feeds or animations will need a smaller capture mode. Read the [known limits](docs/VERIFICATION.md).

## Download and install

Use the Windows installer link above, or open the [1.5.1 release](https://github.com/Basantbhat162/snipynest/releases/tag/v1.5.1-preview) and expand **Assets**. Choose the `.exe` for the desktop app; the Companion ZIP is a separate optional download. GitHub’s automatically generated “Source code” archives are for developers.

1. Run `SnipyNest_1.5.1_x64-setup.exe` on Windows 10/11 x64 with WebView2 installed. This preview is unsigned; verify its published SHA-256 checksum before deciding whether to run it. Do not disable antivirus protections.
2. Launch SnipyNest. Its tray icon remains available when the window is closed. Press **Ctrl+Shift+V** to open history.
3. Copy text or take a Windows screenshot. With monitoring enabled, it appears in history. Pause monitoring before handling sensitive clipboard data.

The app retains the legacy OmniCopy data and installer identity for existing users. Back up important history before trying an upgrade. Upgrade installation has not yet passed live acceptance testing.

## Install the browser companion

The extension is currently distributed unpacked, not through a browser store.

1. [Download the extension ZIP](https://github.com/Basantbhat162/snipynest/releases/download/v1.5.1-preview/SnipyNest-Companion-1.5.1.zip), right-click it in Windows Explorer, choose **Extract All**, and keep the extracted folder in a permanent location.
2. Open `brave://extensions`, `chrome://extensions`, or `edge://extensions` in your browser.
3. Enable **Developer mode**, choose **Load unpacked**, and select the extracted folder containing `manifest.json`.
4. Pin SnipyNest Companion to the toolbar. Open a normal webpage, choose a capture mode and click **Capture**. Keep that tab active while it runs.
5. Use **Copy image** or **Save PNG**. Keep the desktop app running with monitoring enabled if you want copied captures saved in history.

For updates, extract the new ZIP into the existing extension folder (or remove the old unpacked entry and load the new folder). Click **Reload** in browser extension management, confirm version **1.5.1**, and refresh the page before capturing. Desktop installation does not update the extension. See the [Companion guide](extension/README.md) for modes, errors and limits.

## Appearance

Open **Settings → General → Theme** and choose **System**, **Light** or **Dark**. The choice saves immediately and applies to history, Capture Pad and the editor. Companion has its own theme selector in **Settings**; its choice is saved separately.

History filters share one compact row. The pin and trash icons beside Links open Pinned and Trash; hover or keyboard focus exposes their accessible names.

## Everyday use

| Action | Shortcut or control |
| --- | --- |
| Open or hide history | Ctrl+Shift+V; alternative Alt+Shift+V |
| Start Screen snip | Ctrl+Shift+S or your custom key; Windows+Shift+S opens Windows snipping |
| Open Quick Clipboard | Ctrl+Alt+V by default; configurable in Settings |
| Copy the monitor under the pointer | Ctrl+Alt+S, then Ctrl+V in your destination; taskbar excluded by default |
| Copy the visible browser area as PNG | Alt+Shift+S; captures the current viewport without scrolling |
| Copy a full scrolling webpage as PNG | Alt+Shift+L |
| Capture a full scrolling webpage as PDF and copy its PNG | Alt+Shift+P |
| Search history | Ctrl+K in the app |
| Open screenshot editor | Crop/edit control on an image card |
| Editor fullscreen / fit / 100% | F11 / Ctrl+0 / Ctrl+1 |
| Copy / save a quick crop | Crop button on Capture Pad, then Ctrl+C / Ctrl+S |
| Save an edited copy | Ctrl+S inside the editor |

Restoring one of the 64 most recently seen images updates history quietly instead of replaying capture sound or reopening the Pad. Explicit Windows snips still notify, even with identical pixels.

On a search-result card, choose **Show in history** (the locate icon) to clear search and filters, jump to that Clip's page and outline its position. Trash results stay in Trash. Click a checkbox, then **Shift-click** another to select the inclusive range on that page; Shift-clicking a checked target clears the range. Use **Copy text** to copy full selected text, code or links in displayed order, separated by blank lines. Mixed image/PDF selections use Export or Drag. Selection resets when changing pages or filters.

Quick Clipboard is a small popup in the style of the Windows clipboard. It opens below the text cursor when the app shows a standard Windows cursor, and next to the pointer otherwise. Type to search; choose All, Text (including code), Images, Links, Files or the pin for pinned Clips. Click a Clip or press Enter to paste it into the app you were using; Alt+1–9 paste the numbered rows. Arrow keys move the selection, → opens a preview and ← or Escape closes it. Ctrl+C copies without pasting, Ctrl+P pins, Delete moves the Clip to Trash with Undo (Ctrl+Z), Ctrl+E edits an image, Ctrl+Enter opens a link, and Ctrl+K or ⋯ opens all actions, including Show in History. The pause button stops saving new copies until you resume it. ⋯ at the top offers Open History, Don't save the next copy, Clear unpinned clips (with confirmation and Undo; Windows history and the system clipboard are unchanged) and Settings. Escape clears the search, then closes; clicking elsewhere closes. It shows up to 200 Clips per opening; search or History finds the rest.

In **Settings → Shortcuts → Global shortcuts**, problems show as you type: a missing Ctrl or Alt, two SnipyNest shortcuts that are the same, or a combination such as Ctrl+C that most apps use. If Windows refuses a shortcut because another app owns it, the message names that shortcut and your previous shortcuts stay active. The same page includes a separate Quick Clipboard shortcut and **Use SnipyNest for Win+V**. Win+V takeover is experimental and off by default. It uses a small chord-only Windows hook while running; disabling it or exiting releases it. It does not disable Windows history or change registry mappings. Keep the regular shortcut if another tool conflicts. Quick Clipboard picks the paste keys for the destination: Ctrl+V in apps; in Windows Terminal Ctrl+Shift+V for text, in the classic console and Git Bash Shift+Insert; images in a terminal use Alt+V, which Claude Code turns into `[Image #1]`. **Settings → Shortcuts → Paste** can type the image's file path instead, and set keys for particular apps. If focus restoration or input injection is refused, the Clip remains copied and a manual-paste message appears. Apps running as administrator can't receive keys from SnipyNest: the message says so and names the keys to press. SnipyNest never elevates itself.

Desktop shortcuts can be changed in Settings. Click the Capture Pad image to open Quick edit, or a PDF to open it in your default PDF app. The history control opens history. Drag the thumbnail into a compatible app, or drag the top edge to move the Pad. The count badge shows new captures; X hides the Pad. By default it hides after eight seconds of inactivity; hover, focus and drag pause the timer. Settings controls Pad visibility, sound and return after closing history. The Pad floats near the taskbar; it is not embedded in it.

Select clips using their checkboxes. Open **Select** for **Select this page** and **Trash all matching…**. Bulk Trash requires confirmation and supports Undo. All matching excludes pinned clips unless you include them. A successful drop clears the transferred selection; cancelling keeps it selected. Images drag as files; text drags as text. For a mixed selection, use Export. Editing saves a new image and preserves the original.

**Screen snip** (Ctrl+Shift+S or your assigned spare key) freezes the extended desktop. Drag on any display or across displays to select an area. A narrow icon strip appears beside it and a small action row appears underneath. Hover or focus an icon for its name. Color/stroke and More tools open only when needed. **Ctrl+C** copies and closes; **Ctrl+S** saves an image to history; **Ctrl+P** saves a PDF. No image is copied or saved just by selecting. While choosing the area, a magnifier beside the pointer shows the pixels under it, with their colour and position. Right-click offers **Cancel capture**; Escape, Close or switching to another app also cancels. The combined desktop is bounded to 32 megapixels; gaps between displays appear black in a spanning selection. Actual mixed-DPI spanning acceptance remains incomplete.

Crop opens with a full-image guide. Drag any edge or corner, or choose **Draw area** to draw a new selection. Focus a handle and use arrow keys for one-pixel adjustments (Shift for ten pixels), then choose **Apply crop**. **Open maximized window** gives the editor the full working area of its current monitor. Originals stay unchanged. **Ctrl+plus/minus** and **Ctrl+mouse wheel** zoom the image; **Ctrl+0** fits and **Ctrl+1** shows actual pixels.

Each tool has a one-letter shortcut, shown in its tooltip: **C** Crop, **S** Select, **P** Pen, **A** Arrow, **L** Line, **B** Box, **E** Ellipse, **H** Highlight, **R** Redact, **X** Pixelate, **T** Text, **N** Step and **V** Pan. Letters type normally in text fields. **Pixelate** blurs an area into blocks; larger strokes make larger blocks. Pixelated text can sometimes be guessed, so use **Redact** for passwords and other secrets. Beside the five preset colours, the colour picker chooses any colour. The last colour and stroke are remembered for the next edit. With Text, **Label background** places the text on a filled label in the markup colour, with black or white text, whichever reads better. With Step, **Restart numbering at 1** makes the next step 1 again.

**Select** picks up anything you drew since the last crop.

- Drag it, or use the arrow keys (Shift moves ten pixels), to move it.
- Choose a colour or stroke to restyle it.
- Press **Delete** to remove it, and **Escape** to clear the selection.
- Each change is one undo step.
- The dashed outline is never part of the exported image.

For a faster crop, use the small **Quick crop** button on Capture Pad. Quick edit starts on Crop and also includes Pen, Arrow, Line, Box, Ellipse, Highlight, Redact, Pixelate, Text and Step tools. Resize the guide, add markup, then press **Ctrl+C** to copy the selected area with your annotations. Switching tools keeps the crop. **Ctrl+S** saves a new image in history. **Save PDF** or **Ctrl+P** exports the selected area and markup as a PDF in history and Capture Pad, ready to drag into another app. It preserves the source pixels with lossless compression, splitting long images into A4 pages; raster text is not selectable. Neither image nor PDF export in Quick edit needs Apply crop first. Escape or Close leaves the original unchanged and closes without a discard prompt. Quick edit leaves unfinished regular-editor drafts alone.

In history, click an image to open its editor or a PDF to open an independent copy in your default PDF app. Drag their previews to share. Text can be dragged from its content or grip; double-click selects the displayed text. Native text dragging uses the complete stored Clip.

In Companion, choose **PDF + PNG clipboard image** or press **Alt+Shift+P** for a full scrolling capture. The PDF contains image pages rather than selectable webpage text. The same capture copies a PNG for pasting. With the updated desktop running and monitoring enabled, the PDF appears in Capture Pad and All history; drag it to an app that accepts PDF files. Copy on a PDF history card copies the PDF as a file. Use **Save PDF** in the extension popup if clipboard delivery is blocked. Browser shortcut settings show actual assignments and conflicts. The extension captures page content, without browser chrome; use Ctrl+Alt+S for the whole monitor under the pointer.

Quick monitor capture hides SnipyNest surfaces first. **Settings → Shortcuts → Exclude taskbar** is on by default; turn it off to include the entire monitor. It uses Windows work-area coordinates and trims a revealed auto-hide taskbar. When monitoring is paused it copies only to the clipboard, without adding history or playing capture feedback. Protected content may appear blank.

### Use spare keys

In **Settings → Shortcuts → Single-key capture**, choose a key beside each action, or use **Record**. For example, assign Page Up to Screen snip and Page Down to Quick snapshot. Enable single-key mode, then **Save settings**. Only assigned keys are reserved while the app runs, including in the tray; modifier combinations keep their normal behavior. Recording temporarily releases assignments and restores them afterward, including when cancelled or Settings closes. It preserves the Enable single-key mode setting. The status below the switch shows whether keys are actually active in Windows. Conflicts are reported instead of silently replacing another app’s reservation.

Use **Release keys now**, the tray’s **Disable single-key mode**, or Exit to restore those keys. Mappings are remembered, but mode starts off after restarting unless **Enable again at app startup** is selected. Navigation keys, F1–F11, Print Screen, Pause, Menu/Application and the physical key beside 1 are supported. Fn is handled by keyboard firmware; F12 is reserved by Windows. Print Screen can conflict with Windows snipping. No vendor keyboard utility or hardware identity is required.

For browser actions, choose Brave, Chrome or Edge in **Browser keys** and click **Set up browser connection**. In Companion **Settings**, choose **Enable desktop-key access** and accept the optional local-native and site-access permissions. Then assign Browser visible PNG, Browser full PNG or Browser full PDF in desktop Settings. Keep the target browser tab focused. Multiple focused/ambiguous connections, tab changes and busy capture requests are refused. Disconnect in Companion Settings to remove the extra permissions. Normal browser shortcuts are changed in the browser’s shortcut settings; Companion displays their actual assignments and links there.

## When capture fails

Try **Visible area** for one screen, **Feed** for bounded loaded content, or **Scrolling panel** for a page with an inner scrollbar. An explicitly partial result is not a complete page. If offscreen and focused-page clipboard writes fail, a small extension window opens while the captured tab is still focused, copies the current PNG/PDF once, then closes. A failed write leaves Copy and Save available there. Opening an old retained capture never copies it automatically. Protected browser pages require Windows snipping. No extension can guarantee every animation or custom scrolling site.

## Privacy, help and contributing

History is local and is not encrypted. Copies that look like passwords or keys, and copies from password managers, are not saved; Settings › Privacy has ignore rules, "Ignore next copy" (also in the tray menu), the window-title switch and **Erase all data** (press and hold for 1.5 seconds). Uninstalling can also delete the history. Read [Privacy](PRIVACY.md) before use or sharing diagnostics.

- [Report a bug or request a feature](https://github.com/Basantbhat162/snipynest/issues/new/choose).
- [Contribute code or documentation](CONTRIBUTING.md); pull requests are reviewed by maintainers.
- [Report a security vulnerability privately](SECURITY.md).
- [Build and test from source](CONTRIBUTING.md#build-on-windows).
- [Maintainer guide](docs/MAINTAINING.md) for reviewing requests and publishing updates.
- [Verification](docs/VERIFICATION.md), [changelog](CHANGELOG.md) and [release checklist](docs/RELEASING.md).

Licensed under [MIT](LICENSE), with [third-party notices](THIRD_PARTY_NOTICES.md). This repository distributes the Windows app and browser extension; it is not a hosted web app.
