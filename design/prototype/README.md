# Redesign prototype (Phase 1)

A clickable design prototype for the SnipyNest 2.0 redesign. It is not app code: nothing here ships, and the app does not import it. It exists so the owner can approve the look and the behaviour before any UI code changes.

- `index.html` is the page, with synthetic sample content. Open it in Edge or Chrome. Round 2 adds `library.js`, `editor.js`, `extension.js` and `round2.css` next to it; keep the five files together.
  - **Clipboard** shows the Win+V popup at the text cursor in a sample email. The picker at the bottom switches between three list styles: Native, Quiet and Dense (keys 1 to 3 or the left and right arrows when the popup is closed).
  - **Screen snip** shows the snip overlay, the toolbar beside the selection and the corner preview after Copy.
  - **Library** replaces the right-side History panel: sections, search, list or grid, a preview pane, multi-select with an action bar, Trash with Undo, and Settings pages in the same window.
  - **Editor** replaces "Quick edit": click to type in place, drag any mark (also with the Text tool on), double-click text to edit it, handles, snap guides, exact X/Y/W/H, crop with ratios, Hide with pixels or a solid block, step numbers that renumber, eyedropper, undo and redo.
  - **Extension** shows the browser popup on a deliberately hard page (sticky header, moving 3D canvas, reveal-on-scroll sections): Visible area, Full page, Full page as PDF, plus Area, Element and a 3-second delay. The first full page explains the one-time browser permission.
  - The dark bar at the top is test chrome: theme, list state (loading, empty, error), a blocked paste, a skipped secret, the Library start states and the extension states.
- `check.mjs` opens the page in headless Edge through the DevTools protocol and checks it at 390, 1366, 1440 and 1920 px, at 125, 150 and 200% display scale, in light, dark and forced colours, with reduced motion, with the keyboard only, and with the CPU slowed 4x. It writes screenshots and `report.json` to the folder given with `--out`. Keep that folder outside the repository. Each group runs in its own fresh browser; `--only r2layout,edtext` runs a subset (groups: layout, keyboard, menu, states, motion, perf, forced, snip, r2layout, libkeys, libsafety, edtext, edperf, libperf, ext, r2special). Widths include 320 px (WCAG reflow) and a 1366 × 768 screen at 200% zoom.

```sh
node design/prototype/check.mjs --out "$TEMP/snipynest-prototype-check"
node design/prototype/check.mjs --out "$TEMP/snipynest-prototype-check-chrome" --browser "C:/Program Files/Google/Chrome/Application/chrome.exe"
```

What these checks cannot show: the real Segoe fonts and icons on Windows 10, Narrator, touch screens, monitors with different scaling side by side, and pasting into real apps. Those are checked on the installed build.
