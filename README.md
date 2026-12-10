# SnipyNest

A Windows clipboard workspace with searchable history, screenshot editing, screen recording, a Capture toast, and a browser companion for webpage screenshots and tab recording.

**SnipyNest 2.0** is a ground-up redesign for Windows 11: a clipboard popup that opens at the text cursor and pastes into any app (terminals included), a Library side panel, a screen snip that freezes every display at once, a Capture toast with Edit and Save as, a faster editor with text typed in place, and a rebuilt browser Companion that renders full pages in one go. **2.2** adds screen recording: record an area, a display or a browser tab with sound, show your clicks and shortcuts, and trim or crop the video in the built-in editor. See [CHANGELOG.md](CHANGELOG.md).

<p align="center">
  <img src="docs/images/hero.webp" width="900" alt="SnipyNest on Windows 11: the editor with arrows and boxes on a screenshot, the clipboard popup, the Library side panel and the Capture toast">
</p>

## Download for Windows

**[Download Windows installer (.exe)](https://github.com/Basantbhat162/snipynest/releases/download/v2.2.0/SnipyNest_2.2.0_x64-setup.exe)**

Windows 10/11 **64-bit (x64)** desktop only. No macOS, Linux, mobile or native ARM64 installer is currently provided. The browser extension is optional and installed separately.

| Download | What to do with it |
| --- | --- |
| [Windows installer — 2.2.0](https://github.com/Basantbhat162/snipynest/releases/download/v2.2.0/SnipyNest_2.2.0_x64-setup.exe) | Run the `.exe` to install the desktop app. |
| [Browser extension — ZIP](https://github.com/Basantbhat162/snipynest/releases/download/v2.2.0/SnipyNest-Companion-2.2.0.zip) | Extract it, then follow the [Load unpacked guide](#install-the-browser-companion). |
| [SHA-256 checksums](https://github.com/Basantbhat162/snipynest/releases/download/v2.2.0/SHA256SUMS-2.2.0.txt) | Verify the downloaded files. |

[Release notes and all files](https://github.com/Basantbhat162/snipynest/releases/tag/v2.2.0). You do not need Git, a GitHub account or the source-code ZIP to install the app.

**Release 2.2.0.** Automated checks pass (frontend, Rust and simulated browser tests). The installer is not code-signed, so Windows SmartScreen may warn before it runs. Some hands-on checks are still open, such as every browser on real pages, three-display setups and terminal paste; read the [known limits](docs/VERIFICATION.md). Pages with unusual custom scrolling may need a smaller capture mode.

## A quick look

<table>
  <tr>
    <td width="50%"><img src="docs/images/clipboard.webp" alt="The clipboard popup in dark and light themes: search, filters and numbered recent clips"><br><b>Clipboard popup.</b> Opens at your text cursor. Type to search, press a number or Enter to paste into any app.</td>
    <td width="50%"><img src="docs/images/library.webp" alt="The Library side panel in dark and light themes with pinned clips, screenshots, links and code"><br><b>Library.</b> A panel on the edge of your screen with everything you copied. Click to copy, drag into any app.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/editor.webp" alt="The screenshot editor with a box, an arrow, a text label and numbered steps on a dashboard"><br><b>Editor.</b> Boxes, arrows, text, numbered steps, redact and crop, then Copy or Save.</td>
    <td width="50%"><img src="docs/images/toast.webp" alt="The Capture toast after a screen snip with the picture, Edit, Save as and Delete"><br><b>Capture toast.</b> After a snip: the picture, Edit, Save as and Delete. Drag the picture into any app.</td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/recording.webp" alt="Record mode on the snip screen with an area chosen, the Sound, Mic and Clicks switches and Start, and the recording bar with the time, Pause and Stop"><br><b>Screen recording.</b> Choose an area or a display, switch on sound, mic or clicks, and Start. A small bar shows the time, Pause and Stop.</td>
    <td width="50%"><img src="docs/images/video-editor.webp" alt="The video editor with Split, Delete part, Crop and Remove sound above the video and a timeline of frames below"><br><b>Video editor.</b> Split, cut out parts, trim, crop and remove sound. The original stays as it was.</td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/images/companion.webp" alt="The browser Companion popup in dark and light themes with Visible area, Full page and Full page as PDF"><br><b>Browser Companion.</b> Capture the visible area, a full page in one image, or a full page as PDF in Brave, Chrome and Edge.</td>
  </tr>
</table>

Screenshots come from the real app with made-up sample data (`scripts/readme-screenshots.mjs`).

## Download and install

Use the Windows installer link above, or open the [2.2.0 release](https://github.com/Basantbhat162/snipynest/releases/tag/v2.2.0) and expand **Assets**. Choose the `.exe` for the desktop app; the Companion ZIP is a separate optional download. GitHub’s automatically generated “Source code” archives are for developers.

1. Run `SnipyNest_2.2.0_x64-setup.exe` on Windows 10/11 x64 with WebView2 installed. The installer is unsigned; verify its published SHA-256 checksum before deciding whether to run it. Do not disable antivirus protections.
2. Launch SnipyNest. Its tray icon remains available when the window is closed. Press **Ctrl+Shift+V** to open the Library, **Ctrl+Alt+V** for the clipboard popup and **Ctrl+Shift+S** to snip the screen. Change any of them in Settings.
3. Copy text or take a Windows screenshot. With monitoring enabled, it appears in the Library. Pause monitoring before handling sensitive clipboard data.

**Upgrading from 1.5.1:** quit SnipyNest from the tray, then run the new installer. Your history stays where it was: the app keeps the legacy OmniCopy data folder and installer identity. Back up important history first; upgrade installation has not yet passed live acceptance testing. Update the browser Companion separately (below).

## Install the browser companion

The extension is currently distributed unpacked, not through a browser store.

1. [Download the extension ZIP](https://github.com/Basantbhat162/snipynest/releases/download/v2.2.0/SnipyNest-Companion-2.2.0.zip), right-click it in Windows Explorer, choose **Extract All**, and keep the extracted folder in a permanent location.
2. Open `brave://extensions`, `chrome://extensions`, or `edge://extensions` in your browser.
3. Enable **Developer mode**, choose **Load unpacked**, and select the extracted folder containing `manifest.json`.
4. Pin SnipyNest Companion to the toolbar. Open a normal webpage and choose **Visible area**, **Full page** or **Full page as PDF** (or press V, F or P). **More ways to capture** has Area, Element, In 3 seconds, Scrolling panel and Loaded feed. The first Full page asks whether the browser may render the page in one go (it shows a "started debugging" bar while it works) or use the slower scroll-and-stitch way.
5. Use **Copy image** or **Save PNG**. Keep the desktop app running with monitoring enabled if you want copied captures saved in the Library.

For updates, extract the new ZIP into the existing extension folder (or remove the old unpacked entry and load the new folder). Click **Reload** in browser extension management, confirm version **2.2.0**, and refresh the page before capturing. Desktop installation does not update the extension. See the [Companion guide](extension/README.md) for modes, errors and limits.

## Appearance

Open **Settings → General → Theme** and choose **System**, **Light** or **Dark**. The choice saves immediately and applies to the Library, the clipboard popup, the Capture toast and the editor. Companion has its own theme selector in **Settings**; its choice is saved separately.

## The Library

The Library opens as a **side panel** along the right edge of the screen, so you can keep working beside it. Ctrl+Shift+V or a click on the tray icon opens it on the display under the pointer, and closes it when it is open. It hides when you click into another app; turn on **Keep open** (the pin at the top) to keep it there while you work. With Keep open on, ⋯ › **Push other windows aside** makes maximized windows end where the panel begins, as they do at the taskbar. ⋯ also docks it on the left. Drag its inner edge to make it wider or narrower.

In the panel, click a Clip to copy it, drag it into any app, double-click an image to edit it, and press → to see all of it. Point at a Clip for Edit, Copy, Pin and ⋯; ⋯, a right-click or Shift+F10 opens its menu (Copy, Preview, Edit, Open, Pin, Show in the Library window, Move to Trash). Menus close like Windows menus: press ⋯ again, press Escape, or click anywhere else, and that click does nothing else. The filter chips (All, Pinned, Images, Text, Links, Files) sit under the search. Trash, Settings and **Open as a window** in ⋯ open the full Library window. Settings › General › The Library chooses whether it opens as a side panel or a window.

As a window, the Library is a normal Windows window: resize it, snap it, maximize it, or find it on the taskbar and in Alt+Tab. It remembers its size and place. Ctrl+Shift+V or a click on the tray icon brings it to the front, and hides it when it is already in front. X or Escape hides it; SnipyNest keeps running in the tray. When you press the shortcut with the pointer on another display, it opens there. A screen snip hides it while you choose an area and shows it again afterwards.

The sections on the left are Recent, Pinned, Images, Text (including code), Links and Files, with Trash and Settings at the bottom and **New snip** at the top. The list scrolls through every saved Clip, grouped by day, with pinned Clips first in Recent. Choose list or grid at the top. The pane on the right shows the current Clip in full with Copy, Edit, Open, Pin and Delete; in windows narrower than 1,000 pixels it opens over the list when you click a Clip or press Enter.

| In the Library | Keys |
| --- | --- |
| Move through Clips | Arrow keys, Page Up/Down, Home, End |
| Copy the current Clip | Enter or double-click (an image opens in the editor) |
| Copy one of the first nine | Alt+1–9 |
| Search | Start typing, or Ctrl+F or Ctrl+K; ↓ moves to the list |
| Select | Space, Ctrl+click, Shift+click, Shift+arrows, Ctrl+A |
| Copy text / pin / edit | Ctrl+C / Ctrl+P / Ctrl+E |
| Move to Trash, then undo | Delete, then Ctrl+Z or Undo |
| Back out | Escape closes the narrow preview, then clears the selection, then the search, then hides the Library |

With Clips selected, the bar at the bottom copies their text, pins them, drags or exports them, or moves them to Trash. ⋯ at the top selects every shown Clip, moves every Clip that matches the section and search to Trash (it asks first and leaves pinned Clips unless you include them), or refreshes. In Trash, restore Clips or delete them for good; **Empty Trash** asks first.

Settings opens inside the Library, with pages for General, Clipboard, Privacy, Capture, Shortcuts, Storage and About. Changes apply when you press **Save**.

2.0 replaces the old right-edge History sidebar and its Peek and Pinned modes with the side panel. The clipboard popup does the quick glance at the text cursor.

## Everyday use

| Action | Shortcut or control |
| --- | --- |
| Open or hide the Library | Ctrl+Shift+V; alternative Alt+Shift+V |
| Start Screen snip | Ctrl+Shift+S or your custom key; Windows+Shift+S opens Windows snipping |
| Open Quick Clipboard | Ctrl+Alt+V by default; configurable in Settings |
| Copy the monitor under the pointer | Ctrl+Alt+S, then Ctrl+V in your destination; taskbar excluded by default |
| Record the screen | Record on the snip screen, the tray's **Record screen**, or a shortcut you choose in Settings → Capture |
| Edit a recording | **Edit** on the recording's notice, or select it in the Library and press Ctrl+E |
| Record a browser tab | **Record tab** or **Record full page** in the Companion popup, or Alt+Shift+R |
| Copy the visible browser area as PNG | Alt+Shift+S; captures the current viewport without scrolling |
| Copy a full scrolling webpage as PNG | Alt+Shift+L |
| Capture a full scrolling webpage as PDF and copy its PNG | Alt+Shift+P |
| Search the Library | Type, or Ctrl+F or Ctrl+K in the Library |
| Open screenshot editor | Double-click an image, Ctrl+E, or Edit in the preview |
| Editor fullscreen / fit / 100% | F11 / Ctrl+0 / Ctrl+1 |
| Copy / save a quick crop | Edit on the Capture toast, then Ctrl+C / Ctrl+S |
| Save an edited copy | Ctrl+S inside the editor |

Restoring one of the 64 most recently seen images updates the Library quietly instead of replaying capture sound or showing the Capture toast again. Explicit Windows snips still notify, even with identical pixels.

In the clipboard popup, **Show in Library** opens the Library at that Clip in Recent, with the search cleared. Shift-click a second checkbox to select the range between; **Copy text** copies the full text, code or links of the selected Clips in the order shown, separated by blank lines. Mixed image and PDF selections use Export or Drag. Selection resets when you change sections or the search.

Quick Clipboard is a small popup in the style of the Windows clipboard. It opens below the text cursor when the app shows a standard Windows cursor, and next to the pointer otherwise. Type to search; choose All, Text (including code), Images, Links, Files or the pin for pinned Clips. Click a Clip or press Enter to paste it into the app you were using; Alt+1–9 paste the numbered rows. Arrow keys move the selection, → opens a preview and ← or Escape closes it. Ctrl+C copies without pasting, Ctrl+P pins, Delete moves the Clip to Trash with Undo (Ctrl+Z), Ctrl+E edits an image, Ctrl+Enter opens a link, and Ctrl+K or ⋯ opens all actions, including Show in Library. The pause button stops saving new copies until you resume it. ⋯ at the top offers Open Library, Don't save the next copy, Clear unpinned clips (with confirmation and Undo; Windows history and the system clipboard are unchanged) and Settings. Escape clears the search, then closes; clicking elsewhere closes. It shows up to 200 Clips per opening; search or the Library finds the rest.

In **Settings → Shortcuts → Global shortcuts**, problems show as you type: a missing Ctrl or Alt, two SnipyNest shortcuts that are the same, or a combination such as Ctrl+C that most apps use. If Windows refuses a shortcut because another app owns it, the message names that shortcut and your previous shortcuts stay active. The same page includes a separate Quick Clipboard shortcut and **Use SnipyNest for Win+V**. Win+V takeover is off by default. Turning it on switches off Windows' own Win+V panel for your account (Explorer restarts once, so the taskbar blinks) and registers Win+V for SnipyNest, so neither Windows' panel nor the Start menu opens. Turning it off or uninstalling gives Win+V back to Windows; other Windows key shortcuts are left alone. Windows clipboard history itself is not changed. If SnipyNest is deleted without its uninstaller, remove the letter V from `DisabledHotkeys` under `HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced` and sign out to get Windows' Win+V back. Keep the regular shortcut if another tool conflicts. Quick Clipboard picks the paste keys for the destination: Ctrl+V in apps; in Windows Terminal Ctrl+Shift+V for text, in the classic console and Git Bash Shift+Insert; images in a terminal use Alt+V, which Claude Code turns into `[Image #1]`. **Settings → Shortcuts → Paste** can type the image's file path instead, and set keys for particular apps. If focus restoration or input injection is refused, the Clip remains copied and a manual-paste message appears. Apps running as administrator can't receive keys from SnipyNest: the message says so and names the keys to press. SnipyNest never elevates itself.

Desktop shortcuts can be changed in Settings: click a shortcut field and press the keys. A shortcut is Ctrl or Alt with a letter or number (Shift optional), or a key that doesn't type, alone or with modifiers: Home, End, Page Up, Page Down, Insert, Print Screen, Pause, Scroll Lock or F1–F24. A key used alone stops doing its usual job in every app while SnipyNest runs (Home, for example, no longer moves to the start of a line), and Settings says so. To open SnipyNest's clipboard with Win+V, turn on **Settings → Clipboard → Use SnipyNest for Win+V**. After each capture, the **Capture toast** appears in the corner of the display: the picture, what happened ("Copied to clipboard", "Saved to Library" or "PDF saved to Library"), the size, and **Edit** (Open for a PDF) and **Save as…**. Save as opens the Windows Save dialog and saves an image as PNG (the original), JPEG or PDF. Click the picture to edit it, or drag it into any app. The Library button opens the Library; X or Escape dismisses the toast. Drag its title to move it. While it shows, it follows the pointer to whichever display the pointer is on, keeping its corner. Shown again later (for example when you close the Library), it shows the latest capture, not an old “Moved to Trash”. By default it hides after eight seconds; the pointer or keyboard focus on it pauses the timer. **Settings → Capture → Capture toast** sets when it appears, how long it stays, whether it hides its picture, and whether it appears when you close the Library. It replaces the Capture Pad of earlier builds.

Select clips using their checkboxes. Open **Select** for **Select this page** and **Trash all matching…**. Bulk Trash requires confirmation and supports Undo. All matching excludes pinned clips unless you include them. A successful drop clears the transferred selection; cancelling keeps it selected. Images drag as files; text drags as text. For a mixed selection, use Export. Editing saves a new image and preserves the original.

**Screen snip** (Ctrl+Shift+S or your assigned spare key) freezes the extended desktop. Drag on any display or across displays to select an area. A narrow icon strip appears beside it and a small action row appears underneath. Hover or focus an icon for its name. Color/stroke and More tools open only when needed. **Ctrl+C** copies and closes; **Ctrl+S** saves an image to history; **Ctrl+P** saves a PDF. No image is copied or saved just by selecting. While choosing the area, a magnifier beside the pointer shows the pixels under it, with their colour and position. Every display shows the same bar at its top: **Snip | Record**, **Full screen** (that whole display), **Display** (with more than one display: a menu of every display, numbered as in Windows Settings) and Close. Right-click opens a menu with **Snip this display** (or **Record this display**), **Switch to Record** (or Snip) and **Cancel capture**; Escape, Close or switching to another app also cancels. The combined desktop is bounded to 32 megapixels; gaps between displays appear black in a spanning selection. Actual mixed-DPI spanning acceptance remains incomplete.

The screen freezes as soon as Screen snip has taken its picture: SnipyNest shows the captured pixels on every display at once, then the selection tools appear on top a moment later. Escape cancels at any time.

The editor has a title bar and one toolbar. The toolbar holds Select, Crop, Pen, Highlight, Arrow, Box, Text, Redact and Step, then the colour and size button, Undo, Redo, **Copy**, **Save** and ⋯ (More). More holds Line, Ellipse, Pixelate and Pan, zoom, and **Save PDF**. The colour and size button opens a small panel with the colours, the size, and the options for Text and Step. Under the image, a bar holds the hint for the current tool (left), the crop bar while cropping, and zoom (right); nothing sits on top of the image. **Edit** opens with the drawing tool you used last (Box the first time); Quick edit and the screen snip start on Crop. Menus close when you press ⋯ again, press Escape, or click elsewhere.

Crop opens with a full-image guide and the crop bar under the image. Drag any edge or corner, or choose **Draw area** to draw a new selection. The crop bar also sets the ratio (Free, 1:1, 4:3 or 16:9). Focus a handle and use arrow keys for one-pixel adjustments (Shift for ten pixels), then choose **Apply crop**, which stays greyed until the area differs from the whole image. The title bar's **Larger window** button gives the editor the full working area of its current monitor. From the side panel, the editor opens in its own large window and goes back to the panel when it closes; drag its title to move it. Originals stay unchanged. **Ctrl+plus/minus** and **Ctrl+mouse wheel** zoom the image; **Ctrl+0** fits and **Ctrl+1** shows actual pixels.

Each tool has a one-letter shortcut, shown in its tooltip: **C** Crop, **S** Select, **P** Pen, **A** Arrow, **L** Line, **B** Box, **E** Ellipse, **H** Highlight, **R** Redact, **X** Pixelate, **T** Text, **N** Step and **V** Pan. Letters type normally in text fields. **Pixelate** blurs an area into blocks; larger strokes make larger blocks. Pixelated text can sometimes be guessed, so use **Redact** for passwords and other secrets. Beside the five preset colours, the colour picker chooses any colour. The last colour and stroke are remembered for the next edit. **Text** types where you click. Enter finishes the label, Shift+Enter adds a line, and Escape or a click elsewhere also finishes it. Click a label with Text to change its words, or drag it to move it; with Select, double-click a label to change it. Empty a label's words to remove it. With Text, **Filled background** places the text on a filled label in the markup colour, with black or white text, whichever reads better. With Step, **Restart at 1** makes the next step 1 again.

**Select** picks up anything you drew since the last crop.

- Drag it, or use the arrow keys (Shift moves ten pixels), to move it.
- Choose a colour or stroke to restyle it.
- Press **Delete** to remove it, and **Escape** to clear the selection.
- Each change is one undo step.
- The dashed outline is never part of the exported image.

For a faster crop, choose **Edit** on the Capture toast. Quick edit starts on Crop and also includes Pen, Arrow, Line, Box, Ellipse, Highlight, Redact, Pixelate, Text and Step tools. Resize the guide, add markup, then press **Ctrl+C** to copy the selected area with your annotations. Switching tools keeps the crop. **Ctrl+S** saves a new image in the Library. **Save PDF** or **Ctrl+P** exports the selected area and markup as a PDF in the Library and the Capture toast, ready to drag into another app. It preserves the source pixels with lossless compression, splitting long images into A4 pages; raster text is not selectable. Neither image nor PDF export in Quick edit needs Apply crop first. Escape or Close leaves the original unchanged and closes without a discard prompt. Quick edit leaves unfinished regular-editor drafts alone.

In the Library, double-click an image to open its editor, or a PDF to open an independent copy in your default PDF app; Edit and Open in the preview do the same. Drag rows or tiles into another app to share them; dragging a text Clip drags its complete stored text.

In Companion, choose **PDF + PNG clipboard image** or press **Alt+Shift+P** for a full scrolling capture. The PDF contains image pages rather than selectable webpage text. The same capture copies a PNG for pasting. With the updated desktop running and monitoring enabled, the PDF appears in the Capture toast and the Library; drag it to an app that accepts PDF files. Copy on a PDF history card copies the PDF as a file. Use **Save PDF** in the extension popup if clipboard delivery is blocked. Browser shortcut settings show actual assignments and conflicts. The extension captures page content, without browser chrome; use Ctrl+Alt+S for the whole monitor under the pointer.

Quick monitor capture hides SnipyNest surfaces first. **Settings → Shortcuts → Exclude taskbar** is on by default; turn it off to include the entire monitor. It uses Windows work-area coordinates and trims a revealed auto-hide taskbar. When monitoring is paused it copies only to the clipboard, without adding history or playing capture feedback. Protected content may appear blank.

### Record your screen

Open Screen snip and choose **Record** at the top (or the tray's **Record screen**, or the Record screen shortcut you set in **Settings → Capture → Screen recording**). Drag to choose an area, or choose **Full screen** on the display you want. With more than one display, **Display** opens a list of your displays (numbered as in Windows Settings, with their sizes, and a small map); pointing at one outlines it, and choosing one, or pressing its number, selects that whole display. The bar beside the area shows its size and three switches: **Sound** (what your PC plays), **Mic** and **Clicks** (below). Sound and Mic start off, and SnipyNest remembers how you left them. Press **Start** or Enter.

After a 3, 2, 1 countdown (you can turn it off in Settings), recording starts. A thin red frame marks the area, and the **recording bar** sits beside it with the time, **Pause**, **Stop**, the sound switches and **Discard**, which asks before deleting. Neither the frame nor the bar appears in the video. Press the shortcut again, or choose **Stop recording** in the tray, to stop.

The video is saved as an MP4 in **Videos\SnipyNest**, and the Capture toast shows it with **Play**, **Edit**, **Show in folder** and **Save a copy**. The Library lists recordings under **Videos**, with a player in the preview. Copy puts the video file on the clipboard, ready to paste into a folder, chat or email; dragging it does the same. Moving a recording to Trash keeps the file; deleting it for good moves the file to the Windows Recycle Bin. If SnipyNest or the PC stops during a recording, what was recorded is saved the next time SnipyNest starts, as "Recovered recording".

Turn on **Clicks and keys** (the **Clicks** switch beside the sound switches, or **Settings → Capture → Screen recording**) to show them in the video: a ring where you click (amber for the left button, blue for the right) and a label at the bottom for shortcuts such as **Ctrl + C** and keys such as Enter, Esc, Tab, the arrows and F-keys. Typed letters, numbers and symbols are never shown, so a password you type while recording stays out of the video. They are drawn into the video only, never on your screen. You can turn the switch on or off from the recording bar while recording.

An area is recorded from one display: one that crosses two displays is cut to the display holding its centre. Pop-up notifications that appear in the area are recorded too, so turn on Do Not Disturb first if that matters. Protected video, such as streaming services, records as black. **Settings → Capture → Screen recording** also sets the frame rate (30 or 60), quality and folder.

### Edit a recording

Choose **Edit** on a recording (in the Library, or on its notice right after recording). The editor opens over the Library and never changes the original until you choose to replace it.

- **Play** with Space or the Play button. The arrow keys step one frame (Shift for 5 seconds), and clicking the timeline jumps there.
- **Trim** by dragging the handles at either end of the timeline.
- **Cut out the middle:** move the playhead to where the unwanted part starts and press **Split** (S), do the same where it ends, then put the playhead inside it and press **Delete part** (Delete). Deleted parts are striped; press Delete again on one to bring it back.
- **Crop** (C): drag the frame or its edges, or pick 16:9, 9:16, 1:1 or 4:3. **Whole picture** undoes the crop.
- **Remove sound** (M) leaves the sound out.
- **Undo** and **Redo** with Ctrl+Z and Ctrl+Y.
- **Save frame** adds the picture at the playhead to the Library as an image.

Playing skips what you cut, so you hear and see the result. The length of the result is shown beside the timeline. Choose **Save as new** (Ctrl+S) to save "… (edited).mp4" next to the original, or **Replace original**, which moves the original to the Windows Recycle Bin. For a large video you can also pick a smaller size (1080p or 720p). Saving shows its progress and can be cancelled. To skip the notice and go straight to the editor after each recording, turn on **Open the editor after recording** in Settings → Capture → Screen recording.

### Record a browser tab

The Companion records the tab you're on, without the browser's own toolbar or other windows:

- **Record tab** (or R in the popup, or Alt+Shift+R) records the tab as you use it, also when you open other pages in it.
- **Record full page** scrolls the page from top to bottom while it records, at the **Scroll speed** you choose, then stops by itself. Scroll, click or press a key on the page to stop it early. Afterwards the page goes back to where you were.
- **Tab sound** records what the page plays. You still hear it while recording.

The first time, the browser asks to let SnipyNest manage downloads, so the video is saved to Downloads\SnipyNest by itself. Recording works either way: without it, choose **Save video** when you stop. While recording, the toolbar button shows **REC**. Open the popup to see the time, and to **Pause**, **Stop and save** or **Discard**. Press Alt+Shift+R again to stop. Recordings stop by themselves after an hour, or when you close the tab.

The video is saved as an MP4 in **Downloads\SnipyNest**, and SnipyNest adds it to the Library under **Videos** with a "Browser recording added" notice. It can be played, copied and edited like a screen recording. To keep browser recordings out of the Library, turn off **Add browser recordings to the Library** in **Settings → Capture → Screen recording**. The browser can't record its own pages, extension stores or PDF viewers, and records protected video as black. If your browser asks where to save each download, or saves to another folder, SnipyNest won't see the file.

### Use spare keys

In **Settings → Shortcuts → Single-key capture**, choose a key beside each action, or use **Record** to press it. Record screen can have a key too. For example, assign Page Up to Screen snip and Page Down to Quick snapshot. Enable single-key mode; changes apply at once. Only assigned keys are reserved while the app runs, including in the tray; modifier combinations keep their normal behavior. Recording temporarily releases assignments and restores them afterward, including when cancelled or Settings closes. It preserves the Enable single-key mode setting. The status below the switch shows whether keys are actually active in Windows. Conflicts are reported instead of silently replacing another app’s reservation.

Use **Release keys now**, the tray’s **Disable single-key mode**, or Exit to restore those keys. Mappings and the on/off state are remembered across restarts and updates. Navigation keys, F1–F11, Print Screen, Pause, Menu/Application and the physical key beside 1 are supported. Fn is handled by keyboard firmware; F12 is reserved by Windows. Print Screen can conflict with Windows snipping. No vendor keyboard utility or hardware identity is required.

Browser captures use the browser's own shortcuts (for example Alt+Shift+L for a full page). Change them in the Companion: **More ways to capture → Shortcuts**. The "Browser keys" connection of 2.0 is removed; SnipyNest 2.1 removes its helper files and registrations.

## When capture fails

Try **Visible area** for one screen, **Area** or **Element** for one part, **Loaded feed** for bounded loaded content, or **Scrolling panel** for a page with an inner scrollbar. An explicitly partial result is not a complete page. If a capture can't be copied (you switched apps during a long capture), the toolbar button shows **PNG**; click it within 2 minutes and the capture is copied. Opening the popup never copies an older capture over newer clipboard content. Protected browser pages require Windows snipping. No extension can guarantee every animation or custom scrolling site.

## Privacy, help and contributing

History is local and is not encrypted. Copies that look like passwords or keys, and copies from password managers, are not saved; Settings › Privacy has ignore rules, "Ignore next copy" (also in the tray menu), the window-title switch and **Erase all data** (press and hold for 1.5 seconds). Uninstalling can also delete the history. Read [Privacy](PRIVACY.md) before use or sharing diagnostics.

- [Report a bug or request a feature](https://github.com/Basantbhat162/snipynest/issues/new/choose).
- [Contribute code or documentation](CONTRIBUTING.md); pull requests are reviewed by maintainers.
- [Report a security vulnerability privately](SECURITY.md).
- [Build and test from source](CONTRIBUTING.md#build-on-windows).
- [Maintainer guide](docs/MAINTAINING.md) for reviewing requests and publishing updates.
- [Verification](docs/VERIFICATION.md), [changelog](CHANGELOG.md) and [release checklist](docs/RELEASING.md).

Licensed under [MIT](LICENSE), with [third-party notices](THIRD_PARTY_NOTICES.md). This repository distributes the Windows app and browser extension; it is not a hosted web app.
