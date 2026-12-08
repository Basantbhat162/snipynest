// Entry of the clipboard popup window. It loads once, hidden, at start and stays mounted;
// Rust shows it on the shortcut (ADR 0026). Keep this bundle small: no Tailwind, no App.
import "../../extension/theme.js";
import { startAppearance } from "../lib/appearance";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { perfMark } from "../lib/perf";
import type { Preferences } from "../types/clip";
import { PopupModel, type Session } from "./model";
import { ClipboardPopup } from "./Popup";
import "./popup.css";

startAppearance();
const model = new PopupModel((command, args) => invoke(command, args));
model.start();

let refresh: ReturnType<typeof setTimeout> | undefined;
const changed = () => { clearTimeout(refresh); refresh = setTimeout(() => model.clips.refresh(), 120); };
void listen<Session>("clipboard-opened", event => { perfMark("quick", "event_received"); model.opened(event.payload); });
void listen("clipboard-closed", () => model.closed());
// New and erased clips reach the hidden window too, so the list is ready when it opens.
void listen("new-clip", changed);
void listen("history-erased", changed);
void listen("clips-changed", changed);
void listen<Preferences>("preferences-changed", event => model.setPaused(event.payload.capturePaused));
// The shortcut may have been pressed while this page was still loading.
void invoke<Session | null>("get_quick_session").then(session => { if (session) model.opened(session); }).catch(() => {});

createRoot(document.getElementById("root")!).render(<ClipboardPopup model={model} />);
