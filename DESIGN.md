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

- a draggable title bar with an accent app tile and compact window actions; Close turns Windows red on hover;
- the title, with Screen snip as the one primary (accent) button beside it, and a Paused chip when capture is paused;
- a search box with a Windows text-box underline when focused;
- one selector bar of filters: the selected filter has primary text and a 16 × 3 px accent pill under it, while Pinned and Trash are icon toggles;
- a virtualised list of cards on the base layer.

Cards are panels with a 1px stroke that darkens on hover. A selected card gets an accent stroke, a tinted fill and the Windows 3 × 16 px selection pill on its left edge.

- **Header:** a neutral type badge marks each card. On hover, on focus, when selected or while selecting, the selection box replaces the badge in the same spot, so the resting card stays quiet. Pin appears on hover unless the clip is pinned.
- **Content:** code sits in a bordered code block, and links are underlined in the accent. Images sit on a neutral stage with a dark size chip.
- **Actions:** these stay visible: drag, edit, trash, and Copy with its number key.
- **Keyboard focus:** the focus ring on a card shows only after arrow-key navigation. A pointer press hides it again.

```
[S] SnipyNest                   settings pin close
History                           [ Screen snip ]
[ Search clips                             Ctrl K ]
All  Images  Text  Code  Links    |   Pinned  Trash
 ‾‾
[type] source                               time pin
  image or text
  size                   drag edit trash [Copy 1]
```

### Settings

Settings follows Windows Settings:

- **Layout:** a selector bar of pages (General, Capture, Shortcuts, Storage) sits over the base layer. Each setting is a card row with its title and description on the left and the control on the right. Below 380px the control moves under the text.
- **Controls:** on/off settings are toggle switches (checkboxes with `role="switch"`). Storage shows count tiles.
- **Saving:** Save stays in a sticky bar at the bottom. If a field on a hidden page is invalid, that page opens and the browser explains the error.

### Quick Clipboard

Quick Clipboard is a compact, keyboard-first list:

- The search field is focused when it opens.
- Arrow keys move through the list, Enter pastes and 1–9 paste directly.
- It has no motion: no transitions, no press scaling and no opening animation.
- Categories use the same selector bar as History.
- Rows are Windows list items. The active row has a hover fill and the 3 × 16 px accent pill. Pin and Copy appear on the active or hovered row, and a pinned clip always shows a filled pin.
- Number keys show as keycaps, and Close turns red on hover.
- Thumbnails come from the `snipy:` media protocol at Quick Clipboard size, on a neutral stage with 4px corners.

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

- Most of its width belongs to the capture, and a narrow 32px rail holds Quick edit, History and Close. Quick edit hovers in the accent, and Close in Windows red.
- The new-capture count is an accent pill, and a PDF label is a dark chip on the image.
- A new capture arrives with a short fade and scale. With reduced motion it only fades.

### Companion (extension)

The Companion uses the desktop tokens. `extension/popup.css` mirrors `src/styles/tokens.css`, keeps the SnipyNest teal accent because a browser cannot read the Windows accent, and must be kept in step with it.

- **Popup:**
  - It is 400px wide, with the app tile, the loaded version and a settings icon button.
  - The three direct actions are command cards: an accent icon tile, a title and caption, and the real shortcut as a keycap.
  - More options sit in an expander card, with Windows combo boxes, a toggle switch and one primary Capture button.
  - Progress is a 4px accent bar, and errors are tinted strips.
  - The last capture is a card with a thumbnail and Copy and Save.
- **Options and result pages:** these use the same header, card panels, primary and standard buttons, a key list and an accent permission note.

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
