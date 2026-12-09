# ADR 0034: Settings load value by value and save at once

Date: 2026-12-09. Status: implemented on `fix/2.1.0`, with tests for stored settings from earlier releases and for the Settings page. Upgrading from 2.0.0 with the owner's real settings still needs a hands-on check.

## Context

The owner reported: "Whenever I update the app, my current settings go completely removed."

- 2.0.0 parsed the stored preferences as one value. Any field that no longer read caused a fallback to every default: an option from an older version, a new validation rule, or one bad list entry. The next automatic save then wrote those defaults over the real settings.
- Single-key mode was switched off at every start unless a separate "enable again at startup" option was on.
- Settings edits lived in a draft until **Save settings**. The save bar was clipped and could sit under the taskbar, so a recorded shortcut was easy to lose by leaving the page.

## Decision

- **Load value by value.** `Preferences::load_stored` starts from the defaults and reads each stored field on its own. A value that no longer reads is tidied (for example one bad list entry dropped) or reset alone. The stored text is kept once as `preferences_backup` before anything is written, and a one-time notice names the reset values. Bindings for actions removed in a later version, such as 2.0's browser actions, are dropped without a notice.
- **Keep single-key mode as left.** Its on/off state is restored at start. A key Windows refuses is reported, and the mode stays on.
- **Keep keys apart.** A key can't be both a global shortcut and a single key, because Windows gives it to one owner only.
- **Save at once.** The Settings page saves 400 ms after each change and shows "Saved". It has no Save button and no draft. A change is held back while a paste rule's app name is empty, because that value wouldn't be valid. Recording a shortcut ends after 20 s or when the window hides, and the keys are registered again.

## Consequences

- A change can't be dropped by leaving the page or closing the window.
- A change Windows or validation refuses is shown at the top of Settings ("Not saved: …") and is not saved, so the settings saved before it stay in effect.
- Settings files from releases since 1.5.1 load. Tests use synthetic files that copy their shapes.
