# ADR 0025: Quick Clipboard chooses paste keys by destination

Date: 2026-12-08. Status: implemented on the redesign Phase 2b branch. The owner's terminal matrix (Windows Terminal with PowerShell and Claude Code, legacy console, VS Code, an administrator window) is pending; see ../VERIFICATION.md.

## Context

Quick Clipboard always sent Ctrl+V straight after `SetForegroundWindow`, without waiting for focus to arrive. In terminals Ctrl+V is often not paste: PowerShell's line editor in the classic console reads it, and Claude Code attaches a clipboard image only on Alt+V (it then shows `[Image #1]`). Windows silently drops keys sent to an app running as administrator (UIPI), so those pastes were reported as done.

## Decision

- `paste::target_kind` classifies the destination by window class (`CASCADIA_HOSTING_WINDOW_CLASS`, `ConsoleWindowClass`, `mintty`) and then by executable (Windows Terminal, Alacritty, WezTerm and others).
- `paste::plan` picks the keys:

  | Destination | Text | Image | File (PDF) |
  |---|---|---|---|
  | App | Ctrl+V | Ctrl+V | Ctrl+V |
  | Windows Terminal, other terminals | Ctrl+Shift+V | Alt+V | file path, Ctrl+Shift+V |
  | Classic console, mintty | Shift+Insert | Alt+V | file path, Shift+Insert |

  "Images in terminals: type the file path" replaces Alt+V with the stored image's path (quoted when it has spaces). A per-app entry in Settings › Shortcuts › Paste wins over the table.
- Before any key is sent, a process at a higher integrity level than SnipyNest (or one whose token SnipyNest may not read) is treated as elevated: nothing is sent, and the message names the keys to press.
- After `SetForegroundWindow`, SnipyNest waits up to 75 ms for focus, retries once with its input queue joined to the destination's (`AttachThreadInput`, detached at once), and waits up to 75 ms more. The existing guards (destination identity, released keys, unchanged clipboard, single dispatch) stay.

## Consequences

- VS Code and other editors with built-in terminals are classified as apps (Ctrl+V); a per-app entry covers them.
- Alt+V in a terminal without Claude Code does nothing visible; the setting offers the file path instead.
- The path option exposes the stored image's location in the data folder to the terminal.
