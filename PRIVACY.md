# Privacy and local data

SnipyNest stores clipboard text, source application metadata and images locally so you can retrieve them later. History is not an encrypted vault. Anyone with access to your Windows account or its backups may be able to read it.

The current desktop and Companion have no project-operated upload service, analytics or account system. The extension captures pixels from the active page, composes the PNG locally and copies it to the Windows clipboard or downloads it. Other applications and clipboard sync services may read clipboard contents; SnipyNest does not control them.

The desktop retains the legacy OmniCopy application-data location for upgrade compatibility. Settings provides storage information. Pause monitoring before copying sensitive information. Supported clipboard privacy flags are respected, but applications may omit those flags. Moving a clip to Trash is reversible. Deleting for good (or emptying Trash) zeroes the clip's text in the database, its log and the search index, and overwrites its image files before deleting them; images are not kept in the app's web cache. Dragged files are overwritten five minutes after the drop, and upgrade backups at the next start. On SSDs the drive itself may keep old blocks for a while, and Windows backups or File History copies are outside the app's control.

**Erase all data** (Settings › Privacy, press and hold) deletes every clip including Trash, all stored images, previews and PDFs, upgrade backups, dragged files, unfinished edits and the app's web cache and storage, using the same overwrite-then-delete steps. Your settings and ignore rules are kept. Uninstalling with "Also delete my clipboard history and settings" ticked removes the whole data folder (`%APPDATA%\omnicopy\OmniCopy`) without overwriting it first.

Before a copy is stored, SnipyNest checks it (Settings › Privacy):

- Copies from password managers (1Password, Bitwarden, KeePass, KeePassXC, Dashlane, Keeper, LastPass, Proton Pass, Enpass, RoboForm, NordPass and the Windows credential prompt) are never stored, nor are copies from apps or window-title words you list.
- Text that looks like a password, API key, private key or token is not stored. The check looks for known key formats, `password = value` style lines, passwords in connection strings and lone random-looking strings. It is a heuristic: it can miss a secret, such as a password made of plain words, and can skip a harmless copy. For an app where that happens often, add it to "Apps allowed to save keys".
- "Ignore next copy", in Settings and the tray menu, skips one copy.
- Skipped copies are not written to disk or logged; the app shows only that a copy was not saved, never its content.
- Window titles are stored only if you turn on "Save window titles". Turning it off removes the titles already stored. The app name is always stored.

The Capture Pad can expose previews on screen. Disable it or hide it when sharing a desktop. Browser diagnostics are downloaded only when requested and contain capture stages, coordinates and errors; review files before attaching them publicly. No automatic diagnostic upload is implemented.

The Companion requests activeTab, scripting, tabs, offscreen, clipboardWrite and storage permissions to capture an invoked page, compose images, copy results and remember capture preferences. The tabs permission is used for active-tab identity and capture status. See extension/manifest.json for the authoritative permission list. Protected browser pages and some embedded/custom scrolling content cannot be captured fully.

Single-key mode stores only chosen key/action assignments and uses Windows hotkey registration. It does not record typed text, install a keyboard driver, change firmware or collect a keyboard hardware identity. Assigned keys are reserved only while the desktop process runs; mode is off after restarting unless startup resume was explicitly enabled.

Quick Clipboard remembers only the original destination window for the current open session. Selecting a Clip writes its existing native clipboard formats (or, for an image or file going to a terminal when you chose it, the stored file's path as text) and may send one paste chord (Ctrl+V, Ctrl+Shift+V, Shift+Insert or Alt+V, by destination) after checking destination identity, integrity level, foreground focus, clipboard sequence and released modifiers. It reads the destination window's class and program name to choose the keys and does not store them. It never submits Enter, logs destination content or raises privilege.

Optional Win+V replacement uses a low-level Windows keyboard hook only while enabled. The detector tracks the two Windows modifier keys and V, ignores injected events, and passes unrelated shortcuts through. It retains no typed text or key-event history. A non-character injected key prevents the Start menu opening after the consumed chord. Turning the option off or exiting removes the hook; Windows can also remove a slow hook. The ordinary Quick Clipboard shortcut remains available. This is separate from single-key mode, which continues using hotkey registration.

The optional desktop-to-browser connection requests nativeMessaging and all-site access separately. This permits capture of a newly opened page when triggered from desktop without a browser click. Standard captures do not require these extra permissions. The local helper exchanges temporary session IDs, numeric tab IDs, focus/readiness and capture action codes; it sends no page URL, screenshot or PDF through that control channel and opens no network port. Disconnect in Companion Settings to remove optional access. Endpoint metadata, helper executables and the current-user browser registration remain local; uninstall removes the app-owned registration and helper files while retaining clipboard history.

GitHub is a separate service. Public issues, pull requests, commit identities and attachments are visible to everyone. Never upload real clipboard history, private webpages, passwords or personal screenshots to this repository.
