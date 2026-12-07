# Redesign prototype (Phase 1)

A clickable design prototype for the SnipyNest 2.0 redesign. It is not app code: nothing here ships, and the app does not import it. It exists so the owner can approve the look and the behaviour before any UI code changes.

- `index.html` is one self-contained page with synthetic sample content. Open it in Edge or Chrome.
  - **Clipboard** shows the Win+V popup at the text cursor in a sample email. The picker at the bottom switches between three list styles: Native, Quiet and Dense (keys 1 to 3 or the left and right arrows when the popup is closed).
  - **Screen snip** shows the snip overlay, the toolbar beside the selection and the corner preview after Copy.
  - The dark bar at the top is test chrome: theme, list state (loading, empty, error), a blocked paste and a skipped secret.
- `check.mjs` opens the page in headless Edge through the DevTools protocol and checks it at 390, 1366, 1440 and 1920 px, at 125, 150 and 200% display scale, in light, dark and forced colours, with reduced motion, with the keyboard only, and with the CPU slowed 4x. It writes screenshots and `report.json` to the folder given with `--out`. Keep that folder outside the repository.

```sh
node design/prototype/check.mjs --out "$TEMP/snipynest-prototype-check"
node design/prototype/check.mjs --out "$TEMP/snipynest-prototype-check-chrome" --browser "C:/Program Files/Google/Chrome/Application/chrome.exe"
```

What these checks cannot show: the real Segoe fonts and icons on Windows 10, Narrator, touch screens, monitors with different scaling side by side, and pasting into real apps. Those are checked on the installed build.
