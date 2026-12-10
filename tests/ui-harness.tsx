// Development-only verification fixture. Excluded from the production entry/build.
import React from "react";
import { createRoot } from "react-dom/client";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import type { Clip } from "../src/types/clip";
const canvas = document.createElement("canvas");
canvas.width = 960;
canvas.height = 600;
const ctx = canvas.getContext("2d")!;
ctx.fillStyle = "#e6edf2";
ctx.fillRect(0, 0, 960, 600);
ctx.fillStyle = "#223749";
ctx.fillRect(55, 50, 850, 100);
ctx.fillStyle = "#ffffff";
ctx.font = "32px Segoe UI";
ctx.fillText("Project notes", 85, 112);
ctx.fillStyle = "#527a91";
ctx.fillRect(55, 190, 400, 300);
ctx.fillStyle = "#a9c2cf";
ctx.fillRect(490, 190, 415, 140);
ctx.fillStyle = "#36566a";
ctx.font = "24px Segoe UI";
ctx.fillText("A full-resolution test image", 495, 390);
const image = canvas.toDataURL("image/png");
let clips: Clip[] = Array.from({ length: 125 }, (_, i) => ({
  id: String(i),
  hash: "a".repeat(64),
  clip_type:
    i % 5 === 0
      ? "image"
      : i % 5 === 1
        ? "text"
        : i % 5 === 2
          ? "code"
          : "link",
  text_content:
    i === 116 ? "Unique resource fixture for locating history" : i % 5 === 1
      ? "Remember to review the updated proposal before Friday. The client asked for a simpler onboarding flow."
      : i % 5 === 2
        ? "const selection = history.filter(clip => clip.is_pinned);"
        : "https://example.com/research/clipboard-workflows",
  char_count: 125,
  byte_size: 24800,
  dimensions: i % 5 === 0 ? "960 × 600" : undefined,
  source_app: i % 5 === 0 ? "Chrome.exe" : "Code.exe",
  source_title: "Verification fixture",
  created_at: new Date(Date.now() - i * 3600000).toISOString(),
  is_pinned: i === 2,
  is_deleted: i > 121,
  thumbnail: i % 5 === 0 ? image : undefined,
}));
const isPad = new URLSearchParams(location.search).get("surface") === "pad";
const isQuickCrop = new URLSearchParams(location.search).get("surface") === "crop";
const isRegion = new URLSearchParams(location.search).get("surface") === "region";
const isPdf = new URLSearchParams(location.search).get("surface") === "pdf";
const isQuick = new URLSearchParams(location.search).get("surface") === "quick";
// ?surface=record: the snip screen in Record mode; ?surface=bar&phase=…: the recording bar.
const isRecord = new URLSearchParams(location.search).get("surface") === "record";
const isBar = new URLSearchParams(location.search).get("surface") === "bar";
// A two-second synthetic WebM (1280 × 720), so the Library's player and the video editor
// have something real to load. ?surface=video opens the editor on it.
const isVideoEditor = new URLSearchParams(location.search).get("surface") === "video";
let sampleVideo = "";
if ((new URLSearchParams(location.search).get("videos") === "1" || isVideoEditor) && typeof MediaRecorder !== "undefined") {
  const source = document.createElement("canvas"); source.width = 1280; source.height = 720;
  const paint = source.getContext("2d")!; const stream = source.captureStream(15);
  const recorder = new MediaRecorder(stream, { mimeType: "video/webm" }); const parts: Blob[] = [];
  recorder.ondataavailable = event => parts.push(event.data);
  const done = new Promise(resolve => { recorder.onstop = resolve; });
  recorder.start(); const began = performance.now();
  await new Promise<void>(resolve => { const frame = () => { const t = performance.now() - began; paint.fillStyle = t < 1000 ? "#223749" : "#2f4a3a"; paint.fillRect(0, 0, 1280, 720); paint.fillStyle = "#e6edf2"; paint.fillRect(80 + t / 2.5, 300, 240, 140); paint.font = "600 48px Segoe UI"; paint.fillText(`Synthetic recording ${(t / 1000).toFixed(1)} s`, 80, 160); if (t < 2000) requestAnimationFrame(frame); else resolve(); }; frame(); });
  recorder.stop(); await done;
  sampleVideo = URL.createObjectURL(new Blob(parts, { type: "video/webm" }));
}
// ?videos=1 adds synthetic recordings (the first clip is one), for the Library and the toast.
if (new URLSearchParams(location.search).get("videos") === "1") {
  for (const index of [0, 7, 15]) clips[index] = { ...clips[index], clip_type: "video", text_content: `SnipyNest 2026-12-10 10-0${index % 10}-12.mp4`, char_count: 0, duration_ms: 95_000 + index * 61_000, byte_size: 24_600_000 + index * 1_000_000, dimensions: "1920 × 1080", source_app: "SnipyNest", source_title: "Screen recording", thumbnail: image };
}
const harnessStart = performance.now();
let videoExportCancelled = false;
let recordingStatus: any = { phase: new URLSearchParams(location.search).get("phase") ?? "recording", countdown: 3, elapsedMs: 754_000, paused: new URLSearchParams(location.search).get("paused") === "1", software: false, systemAudio: true, mic: false, input: true, systemFailed: false, micFailed: new URLSearchParams(location.search).get("micFailed") === "1" };
// ?surface=crop&full=1 opens the full editor (Edit from the toast or Library), not Quick crop.
const isFullEditor = new URLSearchParams(location.search).get("full") === "1";
let quickBatch: string[]=[];
const copiedPng = document.createElement("img");
copiedPng.id = "fixture-copy"; copiedPng.alt = "Copied crop verification";
copiedPng.style.cssText = "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none";
// ?layout=panel draws the Library as the side panel (ADR 0029); &side=left docks it left.
let panelLayout={panel:new URLSearchParams(location.search).get("layout")==="panel",side:new URLSearchParams(location.search).get("side")==="left"?"left":"right",keepOpen:false,pushAside:false,width:380};
let preferences = {
  capturePaused: false,
  trashRetentionDays: 30,
  startAtLogin: false,
  padMode: "arrival",
  padPrivacy: false,
};
/** The fixture's version of the database query: same filters and order as storage/db.rs. */
function matching(f: any) {
  const result = clips.filter(
    (c) =>
      c.is_deleted === !!f.trash_only &&
      (!f.pinned_only || c.is_pinned) &&
      (!f.clip_type || c.clip_type === f.clip_type || (f.clip_type === "capture" && ["image", "file", "video"].includes(c.clip_type)) || (f.clip_type === "words" && ["text", "code"].includes(c.clip_type))) &&
      (!f.search || `${c.text_content ?? ""} ${c.source_app ?? ""}`.toLowerCase().includes(f.search.toLowerCase())),
  );
  return result.sort((a, b) => Number(b.is_pinned) - Number(a.is_pinned) || b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
}
mockWindows(isPad ? "capture-pad" : "main");
// The media protocol is native; serve the fixture image instead. The fragment keeps the
// URL's query (`?s=…&v=…`) out of the data URL's payload.
(window as any).__TAURI_INTERNALS__ ??= {};
(window as any).__TAURI_INTERNALS__.convertFileSrc = (path: string) => path.startsWith("video/") && sampleVideo ? `${sampleVideo}#` : `${image}#`;
// ?demo=1: the synthetic showcase data used for the README screenshots (scripts/readme-screenshots.mjs).
if (new URLSearchParams(location.search).get("demo") === "1") {
  const { showcaseClips, showcaseImage } = await import("./showcase-data");
  clips = showcaseClips;
  (window as any).__TAURI_INTERNALS__.convertFileSrc = (path: string) => `${showcaseImage(path)}#`;
}
mockIPC(
  async (command, payload: any) => {
    switch (command) {
      case "get_quick_session": return isQuick?{id:"fixture-quick",can_paste:true,paused:false}:null;
      case "dismiss_quick_clipboard": document.body.dataset.closed="true";return;
      case "open_quick_workspace": document.body.dataset.workspace=`${payload.action??"reveal"}:${payload.clipId??"all"}`;return;
      case "set_capture_paused": preferences={...preferences,capturePaused:payload.paused};return payload.paused;
      case "ignore_next_copy": document.body.dataset.ignoreNext=String(payload.on);return payload.on;
      case "open_clip_link": document.body.dataset.opened=payload.id;return;
      case "get_clip_by_id": return clips.find(c=>c.id===payload.id)??null;
      case "get_quick_clips": {
        if(new URLSearchParams(location.search).get("state")==="error")throw "The clipboard history file is busy.";
        if(new URLSearchParams(location.search).get("state")==="empty")return [];
        const result=clips.filter(c=>!c.is_deleted&&(!payload.pinned||c.is_pinned)&&(!payload.kind||c.clip_type===payload.kind||(payload.kind==="text"&&c.clip_type==="code"))&&(!payload.search||(c.text_content||"").toLowerCase().includes(payload.search.toLowerCase())));
        return result.slice(payload.offset,payload.offset+40).map(c=>({...c,thumbnail:undefined,file_path:undefined}));
      }
      case "paste_quick_clip": {
        const calls=JSON.parse(document.body.dataset.quickCalls||"[]");calls.push(payload);document.body.dataset.quickCalls=JSON.stringify(calls);
        if(payload.copyOnly)return {pasted:false,message:"Copied. Paste with Ctrl+V."};
        document.body.dataset.closed="true";return {pasted:true};
      }
      case "prepare_clip_batch": quickBatch=payload.ids?.length?clips.filter(c=>payload.ids.includes(c.id)).map(c=>c.id):(payload.filter?matching({...payload.filter,trash_only:false}):clips.filter(c=>!c.is_deleted)).filter(c=>payload.includePinned||!c.is_pinned).map(c=>c.id);return {token:"quick-batch",count:quickBatch.length};
      case "trash_clip_batch": clips.forEach(c=>{if(quickBatch.includes(c.id))c.is_deleted=true;});return quickBatch.length;
      case "undo_clip_batch": clips.forEach(c=>{if(quickBatch.includes(c.id))c.is_deleted=false;});return quickBatch.length;
      case "get_pad_unread": return 3;
      // The timer keeps time like the recorder: elapsed grows unless paused.
      case "get_recording_status": return { ...recordingStatus, elapsedMs: recordingStatus.elapsedMs + (recordingStatus.paused ? 0 : performance.now() - harnessStart) };
      case "pause_recording": recordingStatus = { ...recordingStatus, paused: payload.paused }; await emit("recording-changed", recordingStatus); return;
      case "set_recording_sources": recordingStatus = { ...recordingStatus, ...payload }; return;
      case "stop_recording": recordingStatus = { ...recordingStatus, phase: "stopping" }; await emit("recording-changed", recordingStatus); document.body.dataset.recording = "stopped"; return;
      case "discard_recording": document.body.dataset.recording = "discarded"; return;
      case "start_recording": document.body.dataset.recording = JSON.stringify(payload); return;
      case "show_clip_file": document.body.dataset.shown = payload.id; return;
      case "get_video_details": return { width: 1280, height: 720, fps: 30, durationMs: 2000, hasAudio: new URLSearchParams(location.search).get("silent") !== "1" };
      case "save_video_frame": document.body.dataset.frame = String(payload.atMs); return clips[0];
      case "cancel_video_export": videoExportCancelled = true; return;
      case "export_video": {
        // Progress in steps, as the native export reports it; Cancel ends it with nothing saved.
        videoExportCancelled = false;
        document.body.dataset.exported = JSON.stringify(payload);
        for (let step = 1; step <= 10; step++) {
          await new Promise(resolve => setTimeout(resolve, 150));
          if (videoExportCancelled) return null;
          await emit("video-export-progress", { id: payload.id, fraction: step / 10 });
        }
        return { clip: clips[0], notice: null };
      }
      case "open_clip_file": document.body.dataset.opened = payload.id; return;
      case "get_library_layout": return panelLayout;
      case "set_panel_options": panelLayout={...panelLayout,...Object.fromEntries(Object.entries(payload).filter(([,v])=>v!==undefined))};if(payload.pushAside)panelLayout.keepOpen=true;panelLayout.pushAside=panelLayout.keepOpen&&panelLayout.pushAside;return panelLayout;
      case "set_library_as_window": panelLayout={...panelLayout,panel:!payload.asWindow};await emit("library-layout",panelLayout);return;
      case "resize_panel": document.body.dataset.panelWidth=String(payload.width);return;
      case "save_clip_as": return "C:/Fixture/Pictures/SnipyNest capture.png";
      case "show_region_capture": document.body.dataset.regionShown = "true"; return;
      case "cancel_region_capture": document.body.dataset.closed = "true"; return;
      case "save_image_pdf": document.body.dataset.pdf = payload.dataBase64; return {...clips[0], id:"pdf-fixture", clip_type:"file"};
      case "dismiss_capture_pad":
      case "move_utility_window":
      case "open_from_pad": {
        const status = document.getElementById("fixture-status");
        if (status) status.textContent = `Fixture command: ${command}`;
        return;
      }
      case "get_preferences":
        return preferences;
      case "update_preferences":
        preferences = payload.preferences;
        return preferences;
      case "get_clips": {
        const f = payload.filter;
        if (new URLSearchParams(location.search).get("state") === "empty") return [];
        return matching(f).slice(f.offset || 0, (f.offset || 0) + f.limit);
      }
      case "locate_clip_in_history": {
        const ordered=clips.filter(c=>c.is_deleted===payload.trash).sort((a,b)=>Number(b.is_pinned)-Number(a.is_pinned)||b.created_at.localeCompare(a.created_at)||b.id.localeCompare(a.id));
        const index=ordered.findIndex(c=>c.id===payload.id);return index<0?null:index;
      }
      case "get_storage_stats":
        return {
          total_clips: clips.filter((c) => !c.is_deleted).length,
          image_clips: clips.filter((c) => !c.is_deleted && c.clip_type === "image").length,
          text_clips: clips.filter((c) => !c.is_deleted && ["text", "code", "link"].includes(c.clip_type)).length,
          link_clips: clips.filter((c) => !c.is_deleted && c.clip_type === "link").length,
          file_clips: 0,
          video_clips: clips.filter((c) => !c.is_deleted && c.clip_type === "video").length,
          pinned_clips: clips.filter((c) => c.is_pinned).length,
          trash_clips: clips.filter((c) => c.is_deleted).length,
          total_bytes: 15728640,
        };
      case "hide_library": document.body.dataset.hidden = "true"; return;
      case "count_clips": return matching(payload.filter).length;
      case "copy_clip_to_clipboard":
        return new URLSearchParams(location.search).get("copyFail") !== "1";
      case "copy_selected_text": document.body.dataset.copiedSelection=JSON.stringify(payload.ids);return true;
      case "copy_image_base64_to_clipboard":
        copiedPng.src = payload.dataBase64;
        document.body.append(copiedPng);
        return true;
      case "toggle_clip_pin": {
        const c = clips.find((c) => c.id === payload.id)!;
        c.is_pinned = !c.is_pinned;
        return c.is_pinned;
      }
      case "trash_clip":
        clips.find((c) => c.id === payload.id)!.is_deleted = true;
        return;
      case "restore_clip":
        clips.find((c) => c.id === payload.id)!.is_deleted = false;
        return;
      case "delete_clip_permanently":
        clips = clips.filter((c) => c.id !== payload.id);
        return;
      case "empty_trash":
        clips = clips.filter((c) => !c.is_deleted);
        return;
      case "save_annotated_image": {
        const saved = {
          ...clips[0],
          id: "edited-" + Date.now(),
          thumbnail: payload.dataBase64,
        };
        clips.unshift(saved);
        await emit("new-clip", saved);
        return saved;
      }
      case "export_clips_with_picker":
        return payload.clipIds.length;
      case "start_native_drag": {
        const dropped = new URLSearchParams(location.search).get("dropSuccess") === "1";
        await emit("native-drag-end", { dropped });
        return dropped;
      }
      default:
        return;
    }
  },
  { shouldMockEvents: true },
);
const { Library } = await import("../src/library/Library");
const { CaptureToast } = await import("../src/components/CaptureToast");
const { AnnotatorModal } = await import("../src/components/AnnotatorModal");
const { ClipboardPopup } = await import("../src/clipboard/Popup");
const { RecordingBar } = await import("../src/components/RecordingBar");
const { VideoEditorModal } = await import("../src/components/VideoEditorModal");
// The owner's three displays in frame pixels: 1080 × 1920 portrait on the left, the 1920 × 1080
// main display, 1366 × 768 on the right. The gaps between them are black, as in a real snip.
const desktopScreens = [{ x: 0, y: 0, width: 1080, height: 1920 }, { x: 1080, y: 420, width: 1920, height: 1080 }, { x: 3000, y: 420, width: 1366, height: 768 }];
let desktop = "";
function desktopImage() {
  if (desktop) return desktop;
  const frame = document.createElement("canvas"); frame.width = 4366; frame.height = 1920;
  const paint = frame.getContext("2d")!;
  paint.fillStyle = "#000"; paint.fillRect(0, 0, 4366, 1920);
  desktopScreens.forEach((screen, index) => {
    paint.fillStyle = ["#dfe7ec", "#e6edf2", "#eef1f4"][index]; paint.fillRect(screen.x, screen.y, screen.width, screen.height);
    paint.fillStyle = "#223749"; paint.fillRect(screen.x + 60, screen.y + 60, screen.width - 120, 120);
    paint.fillStyle = "#fff"; paint.font = "56px Segoe UI"; paint.fillText(["Notes", "Project plan", "Chat"][index], screen.x + 100, screen.y + 140);
    paint.fillStyle = "#a9c2cf"; paint.fillRect(screen.x + 60, screen.y + 240, (screen.width - 120) * 0.6, 260);
  });
  return (desktop = frame.toDataURL("image/png"));
}
function RecordFixture() {
  const [active, setActive] = React.useState(true);
  const [sound, setSound] = React.useState({ systemAudio: false, mic: true, input: true });
  // ?displays=3: the owner's layout in frame pixels, scaled to the synthetic image (portrait on
  // the left, the main display, a small one on the right).
  const three = new URLSearchParams(location.search).get("displays") === "3";
  const screens = three ? desktopScreens : [{ x: 0, y: 0, width: 960, height: 600 }];
  return <AnnotatorModal regionCapture={{ id: "fixture-record", image: three ? desktopImage() : image, screens, main: three ? { x: 1080, y: 420 } : undefined, numbers: three ? [3, 2, 1] : undefined }} quickCrop clip={clips[0]} onClose={() => { document.body.dataset.closed = "true"; }} onSave={async () => {}} onCopyResult={async () => {}}
    record={{ active, onMode: setActive, recording: false, ...sound, onSound: setSound, allDisplays: three, onStart: async area => { document.body.dataset.recording = JSON.stringify(area); } }} />;
}
const { PopupModel } = await import("../src/clipboard/model");
if (isQuick) { await import("../src/clipboard/popup.css"); document.documentElement.dataset.frame = ""; }
function QuickFixture(){
  const [model]=React.useState(()=>{
    const model=new PopupModel((command,args)=>import("@tauri-apps/api/core").then(({invoke})=>invoke(command,args)));
    model.start();
    setTimeout(()=>model.opened({id:"fixture-quick",can_paste:true,paused:false}),0);
    return model;
  });
  return <ClipboardPopup model={model}/>;
}
function PdfFixture() {
  const [url,setUrl] = React.useState("");
  return <main><h1>PDF capture verification</h1><p>Synthetic 960 × 2400 capture. Production PDF encoder; no clipboard writes.</p><button onClick={async()=>{
    const {screenshotPdf} = await import("../extension/screenshot-pdf.mjs");
    const source = document.createElement("canvas");source.width=960;source.height=2400;
    const context=source.getContext("2d")!;
    for(let index=0;index<3;index++) {
      context.fillStyle=["#e6edf2","#a9c2cf","#e3f2ee"][index];context.fillRect(0,index*800,960,800);
      context.fillStyle="#172b3a";context.font="40px Segoe UI";context.fillText(["Top of capture","Middle of capture","Bottom of capture"][index],60,index*800+90);
    }
    try { const pdf=await screenshotPdf(source); if(url)URL.revokeObjectURL(url);setUrl(URL.createObjectURL(pdf)); }
    finally {source.width=source.height=0;}
  }}>Generate sample PDF</button>{url && <a href={url} download="synthetic-capture.pdf">Save sample PDF</a>}</main>;
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {isVideoEditor ? <VideoEditorModal clip={{ ...clips[0], clip_type: "video", duration_ms: 2000 }} docked={false} onClose={() => { document.body.dataset.closed = "true"; }} onSaved={message => { document.body.dataset.saved = message; }} /> : isBar ? <div style={{ position: "relative", width: 456, height: 64 }}><RecordingBar /></div> : isRecord ? <RecordFixture /> : isQuick ? <QuickFixture/> : isPad ? <><div style={{ position:"relative", width:296, height:262 }}><CaptureToast /></div><p id="fixture-status" role="status">Toast fixture: native actions are simulated</p></> : isQuickCrop || isRegion ? <AnnotatorModal regionCapture={isRegion ? {id:"fixture-region", image} : undefined} quickCrop={!isFullEditor} clip={clips[0]} onClose={()=>{document.body.dataset.closed="true";}} onSave={async png=>{document.body.dataset.saved=png;}} onCopyResult={async png=>{copiedPng.src=png;document.body.append(copiedPng);}}/> : isPdf ? <PdfFixture/> : <Library />}
  </React.StrictMode>,
);
