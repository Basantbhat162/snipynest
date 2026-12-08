# Redesign prototype (Phase 1)

A clickable design prototype for the SnipyNest 2.0 redesign. It is not app code: nothing here ships, and the app does not import it. It exists so the owner can approve the look and the behaviour before any UI code changes.

- `index.html` is the page, with synthetic sample content. Open it in Edge or Chrome. Round 2 adds `library.js`, `editor.js`, `extension.js` and `round2.css` next to it; round 3 adds `panel.js` and `round3.css`. Keep the seven files together.
  - **Clipboard** shows the Win+V popup at the text cursor in a sample email. The picker at the bottom switches between three list styles: Native, Quiet and Dense (keys 1 to 3 or the left and right arrows when the popup is closed).
  - **Side panel** (round 3) shows the Library docked to the right or left edge of the screen, over a sample document, like the old History sidebar but built for that shape:
    - search, filter chips and compact rows (images get a wider thumbnail) in one column;
    - click copies; double-click or Ctrl+E opens an image in Quick edit; → previews over the list; Space, Ctrl+click or the checkbox selects, with a bar for Copy text, Pin and Delete;
    - ⋯ docks it left or right, keeps it open while you work (or hides it when you click elsewhere), pushes other windows aside, pauses saving, and opens Trash, Settings or the full Library window;
    - drag its inner edge to resize it (320–600 px; double-click resets).
    - drag any clip into the sample document: text lands as a paragraph, an image as a picture; the panel fades while you drag;
    - menus behave like Windows menus everywhere in the prototype: pressing ⋯ again closes the menu, a press outside closes it without also acting on what was pressed, and scrolling, resizing or leaving the window closes it.
  - **Quick edit** (round 3, from the side panel or the Capture toast) is one window with one bar: Select, Crop, Pen, Highlight, Arrow, Box, Text, Hide, Step, a colour-and-size button, Undo and Redo, then Copy, Save and More. Line, Ellipse, the colour picker, copying text from the image and the full editor live in More. Esc closes it (twice if you drew something).
  - **Screen snip** shows the snip overlay, the toolbar beside the selection and the corner preview after Copy.
  - **Library** replaces the right-side History panel: sections, search, list or grid, a preview pane, multi-select with an action bar, Trash with Undo, and Settings pages in the same window.
  - **Editor** replaces "Quick edit": click to type in place, drag any mark (also with the Text tool on), double-click text to edit it, handles, snap guides, exact X/Y/W/H, crop with ratios, Hide with pixels or a solid block, step numbers that renumber, eyedropper, undo and redo.
  - **Extension** shows the browser popup on a deliberately hard page (sticky header, moving 3D canvas, reveal-on-scroll sections): Visible area, Full page, Full page as PDF, plus Area, Element and a 3-second delay. The first full page explains the one-time browser permission.
  - The dark bar at the top is test chrome: theme, list state (loading, empty, error), a blocked paste, a skipped secret, the Library start states and the extension states.
- `check.mjs` opens the page in headless Edge through the DevTools protocol and checks it at 390, 1366, 1440 and 1920 px, at 125, 150 and 200% display scale, in light, dark and forced colours, with reduced motion, with the keyboard only, and with the CPU slowed 4x. It writes screenshots and `report.json` to the folder given with `--out`. Keep that folder outside the repository. Each group runs in its own fresh browser; `--only r2layout,edtext` runs a subset (groups: layout, keyboard, menu, states, motion, perf, forced, snip, r2layout, libkeys, libsafety, edtext, edperf, libperf, ext, r2special, r3layout, r3keys, r3perf, r3gest). `r3gest` presses the panel, its menus and Quick edit with real pointer events. Widths include 320 px (WCAG reflow) and a 1366 × 768 screen at 200% zoom.

```sh
node design/prototype/check.mjs --out "$TEMP/snipynest-prototype-check"
node design/prototype/check.mjs --out "$TEMP/snipynest-prototype-check-chrome" --browser "C:/Program Files/Google/Chrome/Application/chrome.exe"
```

What these checks cannot show: the real Segoe fonts and icons on Windows 10, Narrator, touch screens, monitors with different scaling side by side, and pasting into real apps. Those are checked on the installed build.
