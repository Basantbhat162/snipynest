# ADR 0022: Every copy passes a privacy check before it is stored

Date: 2026-12-08. Status: implemented on the redesign Phase 2 branch. Behaviour with real password managers and browsers is pending; see ../VERIFICATION.md.

## Context

Web pages cannot add the clipboard markers that password managers use (`CanIncludeInClipboardHistory`, `ExcludeClipboardContentFromMonitorProcessing`). Keys copied from a cloud console, a password copied from a browser's own password page, or a `.env` line were saved to history like any other text. Window titles were stored with every clip and can name private documents and chats.

## Decision

- `src-tauri/src/privacy/` decides, on the capture worker and before any database write, whether a copy may be stored. The order is:
  1. "Ignore next copy" (tray menu and Settings › Privacy) skips exactly one copy.
  2. Copies from built-in password managers and from apps the user lists are skipped, as are copies from windows whose title holds a listed word.
  3. Text that looks like a secret is skipped unless the app is listed in "Apps allowed to save keys".
- Secret detection (`privacy/secrets.rs`) favours precision over recall:
  - known provider key formats, PEM and PuTTY private keys, JWTs, `user:password@` in URLs and `password = value` style assignments anywhere in the text (first 1 MiB);
  - a lone random-looking token or generated password only when it is the whole copy, judged by character classes, digit and case changes, letter runs and entropy.
  - Hex-only hashes, UUIDs, identifiers, file names, paths, links and email addresses are not matched. Lower-case-only random keys and plain-word passwords are missed by design.
- A skipped copy is dropped from memory and never logged. The interface receives only a reason (`clip-skipped`: `secret`, `ignored` or `once`); ignored-app copies are skipped silently.
- Window titles are stored only when "Save window titles" is on (off by default). The database applies the rule to every insert, and turning it off clears stored titles. Turning it off at start-up also clears titles stored by older versions.

## Consequences

- False positives lose a copy the user wanted; the allow list and "Ignore next copy" are the escape hatches, and the notice says why the copy was not saved.
- Detection is a heuristic, not a guarantee. PRIVACY.md says so, and the producer markers remain the reliable path for apps that set them.
- Title search finds nothing while titles are off.
