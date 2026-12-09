# ADR 0033: Win+V by turning off Windows' own Win+V and registering the hotkey

Date: 2026-12-09. Status: implemented on `fix/2.1.0`. Unit tests cover the registry edit and the fallback hook's key tracking. Pressing Win+V on a real desktop, also with an administrator window in front, still needs the owner's hands-on check (see ../VERIFICATION.md).

## Context

With "Use SnipyNest for Win+V" on, 2.0.0 used a low-level keyboard hook to swallow Win+V. On the owner's busy PC, Win+V sometimes did nothing, sometimes opened Windows' own clipboard panel as well, and sometimes opened the Start menu. The owner asked to turn Windows' clipboard panel off completely while the setting is on.

The causes:

- The hook tracked the Win key only from its own events. A missed key-up left Win "held", so V was swallowed without a popup and releasing Win opened Start.
- Windows stops waiting for a slow hook (LowLevelHooksTimeout) and passes V on to Explorer, whose panel then opens too.
- With an administrator window in front, the hook isn't called at all.
- Explorer owns Win+V, so `RegisterHotKey` fails with error 1409 while Explorer's own Win+V is on.

## Decision

While the setting is on, SnipyNest adds "V" to the per-user Explorer value `HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced\DisabledHotkeys` and restarts Explorer once. It records that it did so in `HKCU\Software\SnipyNest\TurnedOffWindowsWinV`. Then it registers Win+V with `RegisterHotKey` (`MOD_WIN | MOD_NOREPEAT`). Windows delivers a registered hotkey without a hook and without opening Start, also when an administrator window is in front.

The hook stays only as a fallback when registration still fails. It now reads the real Win key state, so a missed key-up can't swallow the next V, and it masks Start with an injected unassigned key (vkE8).

Turning the setting off removes only the V that SnipyNest added, keeping other letters, and restarts Explorer. The uninstaller does the same when the marker is set, but never during an update.

The popup opens or focuses on Win+V. A second press within 400 ms is ignored, and focus lost within that time is taken back, so a repeat or a slow focus hand-over doesn't close the popup that is opening.

## Consequences

- The taskbar blinks once when the setting changes. Explorer picks up the change only after a restart, and a sign-out also works.
- Windows clipboard history is not switched off; only its Win+V panel is.
- If SnipyNest is removed without its uninstaller, Win+V stays off until "V" is removed from `DisabledHotkeys`. The README says so.
