# SnipyNest design

SnipyNest is a Windows utility. Captures and clips are the content. The interface should feel like it belongs on Windows 11, then get out of the way.

## Direction: Windows 11 native

- **Material:** the History window uses Mica on Windows 11 when transparency effects are on. Panels stay mostly opaque over it so text keeps its contrast. Windows 10, transparency turned off and reduced transparency all get the solid colours. Other windows are solid. Menus and toolbars over a screenshot are never blurred, because a backdrop filter would repaint on every pointer move.
- **Accent:** by default the accent is the Windows accent from Personalization. Settings can switch it back to SnipyNest teal (`#116b66`). Any accent is darkened (light theme) or lightened (dark theme) until accent text reaches 4.5:1 on a panel (`src/lib/appearance.ts`).
- **Theme:** System (the default) follows Windows light or dark mode; Light and Dark are fixed. The native window theme follows the app theme, so Mica tints to match. The browser Companion uses the same choices.
- **Type:** Segoe UI Variable, with Segoe UI as the fallback. No font downloads. Ramp: caption 12, body 14, subtitle 20, title 28. Sentence case, and `tabular-nums` for counts, sizes and times.
- **Shape:** controls use a 4px radius, cards and windows 8px, dialogs 12px. Radii are concentric, so an inner radius equals the outer radius minus the padding.
- **Colour roles:** all colours live in `src/styles/tokens.css`. The roles are surface, panel, raised, hover and press fills, border and strong border, text, muted and faint text, accent, on-accent, accent surface, danger, success and warning. Each view has one accent, and red is only for destructive actions and failures. No gradients or glows.
- **Elevation:** shadows lift (`--shadow-1` to `--shadow-3`: buttons, toolbars, dialogs and menus) and 1px strokes separate. Never use both heavily on the same element.

## Motion

- Animate only `transform` and `opacity`. Never use `transition: all`.
- **Press feedback:** pressed buttons scale to 0.97 over 120 ms on pointer press. Quick Clipboard has none, because it is driven by keys.
- **Hotkeys and keyboard:** anything opened by a hotkey or moved by keyboard navigation appears at once, with no animation. This covers Screen snip, Quick Clipboard and arrow keys.
- **Entrances:** an element enters from `scale(0.96)` and opacity 0, never from `scale(0)`. Exits are faster than entrances or instant. Feedback stays under 200 ms and menus under 250 ms, with easing `cubic-bezier(0.23, 1, 0.32, 1)`.
- **Reduced motion:** with reduced motion on, only fades remain, and press scaling is off.

## Interaction and accessibility

- Every control has a visible `:focus-visible` ring in the accent colour. Icon-only buttons have an `aria-label` and a tooltip.
- Hit areas are at least 32px in dense rows, and 40px where there is space.
- Disabled controls look disabled and say why nearby when it is not obvious.
- An empty state offers one clear next step.
- Everything must work at 320px wide, at 100%–200% display scale, in forced colours and with keyboard only.
- Feedback is immediate. Use a notice or status line for results, and an inline message next to the control for errors.

## Surfaces

### History (Sidebar)

History is a quiet list of reusable content:

- compact window controls;
- a title;
- a search box with a Windows text-box underline when focused;
- one row of filters;
- the Screen snip action;
- a virtualised list of cards.

Cards are panels with a 1px stroke. Images sit on a neutral stage. Actions stay visible: drag, edit, trash and Copy.

```
SnipyNest                       pin settings close
History
[ Search clips                             Ctrl K ]
All  Images  Text  Code  Links    |   Pinned  Trash
[ Screen snip ]                       shortcut
  source                               time
  image or text
  size                       drag edit trash Copy
```

### Quick Clipboard

Quick Clipboard is a compact, keyboard-first list:

- The search field is focused when it opens.
- Arrow keys move through the list, Enter pastes and 1–9 paste directly.
- It has no motion.
- Thumbnails come from the `snipy:` media protocol at Quick Clipboard size.

### Screen snip

Screen snip is the frozen desktop under a dim layer, with the selection cut out.

- Solid panels outside the selection do the dimming, which stays cheap while dragging.
- The selection has round accent handles and a size readout above it.
- Its toolbars are solid panels with an 8px radius and `--shadow-2`.
- Nothing is copied until Ctrl+C or Copy.

### Editor

The editor is a white tool surface around the canvas.

- Selected tools use the accent surface.
- An action footer stays visible.
- Quick edit starts on Crop. Its pending crop survives tool changes and exports directly.

### Capture Pad

The Capture Pad is a miniature capture shelf.

- Most of its width belongs to the capture, and a narrow rail holds Quick edit, History and Close.
- A new capture arrives with a short fade and scale. With reduced motion it only fades.

### Companion (extension)

The Companion matches the desktop tokens in a 400px popup with three direct actions, real shortcut badges and the loaded version.

## Constraints

- Never alter captured pixels. Guides, handles and dims stay out of exported images.
- Add no UI dependency for styling: use plain CSS and tokens. Tailwind is used only for preflight.
- Native APIs stay separate from presentation. Browser fixtures check layout and command dispatch. They do not certify Windows dragging, DPI, Mica or real-site capture.

## Sources

The motion, polish and accessibility rules above are merged and adapted from these projects, all under the MIT licence:

- Emil Kowalski, [emilkowalski/skills](https://github.com/emilkowalski/skills): animation purpose, easing, durations, press feedback and no motion for keyboard-driven actions.
- Jakub Krehel, [jakubkrehel/make-interfaces-feel-better](https://github.com/jakubkrehel/make-interfaces-feel-better): concentric radii, tabular numbers, entrance and exit details, and shadows versus borders.
- Hassan El Mghari (Nutlope), [nutlope/hallmark](https://github.com/nutlope/hallmark): baseline quality rules for typography, contrast and states. Its landing-page guidance does not apply to a desktop utility.
- Julien Thibeaut (ibelick), [ibelick/ui-skills](https://github.com/ibelick/ui-skills): accessible names, focus, hit areas, reduced motion and constraints for interface code.

Microsoft's Windows 11 design principles (Mica, the type ramp, corner radii and accent use) guide the platform look. No Microsoft assets are included.
