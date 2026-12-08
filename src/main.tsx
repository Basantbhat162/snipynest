import "../extension/theme.js";
import { startAppearance } from "./lib/appearance";
import React from "react";
import ReactDOM from "react-dom/client";
import {MainWorkspace} from "./components/MainWorkspace";
import { CaptureToast } from "./components/CaptureToast";
import { RegionCapture } from "./components/RegionCapture";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

// Native identity is authoritative; the query is only for browser previews.
const isPad = isTauri()
  ? getCurrentWindow().label === "capture-pad"
  : new URLSearchParams(window.location.search).get("surface") === "pad";
const isRegion = isTauri() && getCurrentWindow().label === "capture-overlay";

startAppearance();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <AppErrorBoundary>
      {isRegion ? <RegionCapture /> : isPad ? <CaptureToast /> : <MainWorkspace />}
    </AppErrorBoundary>
  </React.StrictMode>,
);
