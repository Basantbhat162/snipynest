# ADR 0019: A Windows 11 design system shared by the app and Companion

Date: 2026-12-07. Status: implemented on the 2.0 development branch. Native acceptance (Mica, the accent, forced colours and display scale on real Windows) is pending; see ../VERIFICATION.md.

## Context

Each surface had its own colours, radii and motion. The History window, Quick Clipboard, the editor, Capture Pad and the Companion pages drifted apart, and the app did not look like a Windows 11 app. Contrast was checked by eye, if at all.

## Decision

- **One token file.** `src/styles/tokens.css` holds the colour roles, radii (4, 8 and 12 px, concentric), spacing, type ramp, elevation, motion and layers for light and dark. Components use roles, never raw colours. Two exceptions are fixed: Windows critical red for destructive actions and Close hovers, and dark image chips.
- **Windows accent.** Rust reads `HKCU\Software\Microsoft\Windows\DWM\AccentColor`. `src/lib/appearance.ts` then darkens or lightens it until accent text reaches 4.5:1 on a panel. People can choose SnipyNest teal instead.
- **Mica on History only.** Mica is used when the build is 22000 or later and transparency is on. Panels stay mostly opaque over it. Every other window is solid, and nothing over a screenshot is blurred.
- **Windows patterns as plain CSS classes**, not a component library:
  - standard, primary, subtle and icon buttons;
  - text boxes with an accent underline;
  - a selector bar with a pill indicator;
  - list rows with a selection pill;
  - card rows for settings;
  - toggle switches (checkboxes with `role="switch"`);
  - info bars and keycaps.
- **Motion rules** (DESIGN.md):
  - Only transform and opacity animate.
  - Hotkey and keyboard-driven surfaces have no motion.
  - Reduced motion keeps only fades.
- **Companion mirror.** `extension/popup.css` copies the token values, because the extension cannot import app CSS. A browser cannot read the Windows accent, so the Companion uses teal.
- **Checked by tests.** `tests/contrast.test.mjs` reads both token files and requires 4.5:1 for every text role on every fill in both themes. It also requires the Companion neutrals and accent to match the desktop.

## Consequences

- A new surface starts from the classes and tokens, and drift between the app and the Companion fails a test.
- With no component library, markup and tests stay plain, but class names are a contract: renaming one means updating every surface that uses it.
- The design rules credit their MIT sources in DESIGN.md. No skill files or third-party assets are vendored.
