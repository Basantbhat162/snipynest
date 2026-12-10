import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useNativeDrag } from "../lib/useNativeDrag";
import { ClipThumb } from "./ClipThumb";
import { ICONS, detail, duration, type IconName } from "../lib/clipText";
import type { Clip, Preferences } from "../types/clip";
import "./CaptureToast.css";

const Icon = ({ name }: { name: IconName }) => <i className="ic" aria-hidden="true">{ICONS[name]}</i>;

/** What the last arrival did: `copied` is false for a capture saved without copying. */
type Arrival = { copied?: boolean; again?: boolean } | null;

/** The words at the top of the toast, from the capture and how it arrived. */
export function toastText(clip: (Pick<Clip, "clip_type" | "dimensions" | "char_count" | "byte_size" | "duration_ms"> & Partial<Pick<Clip, "source_app">>) | null, arrival: Arrival, unread: number, paused: boolean, snipShortcut = "Ctrl+Shift+S") {
  if (!clip) return { icon: "image" as IconName, title: "Your captures appear here", sub: paused ? "Saving is paused" : `Snip with ${snipShortcut}` };
  // A recording is saved as a file in Videos whether or not clips are being saved.
  if (clip.clip_type === "video") {
    // A tab recording from the Companion stays where the browser saved it (ADR 0039).
    const browser = clip.source_app === "SnipyNest Companion";
    return { icon: "video" as IconName, title: arrival?.again ? "Latest recording" : browser ? "Browser recording added" : "Recording saved", sub: `${detail(clip)} · in ${browser ? "Downloads" : "Videos"}` };
  }
  const pdf = clip.clip_type === "file";
  // Shown again later: the clipboard may hold something else by now, so don't claim it.
  if (arrival?.again) return { icon: (pdf ? "doc" : "image") as IconName, title: pdf ? "Latest PDF" : "Latest capture", sub: [detail(clip), paused ? "saving paused" : "in Library"].join(" · ") };
  const copied = !pdf && arrival?.copied !== false;
  const title = pdf ? "PDF saved to Library" : copied ? "Copied to clipboard" : "Saved to Library";
  // One short line: the size, then the most useful extra.
  const parts = [detail(clip)];
  if (paused) parts.push("saving paused");
  else if (unread > 1) parts.push(`${unread} new`);
  else if (copied) parts.push("in Library");
  return { icon: (pdf ? "doc" : copied ? "check" : "save") as IconName, title, sub: parts.join(" · ") };
}

/** The Capture toast (replaces the Capture Pad): the latest capture, how it arrived, and
 * Edit, Save as, Delete (with Undo), drag-out, Open Library and Dismiss. Rust shows it, places it in the
 * corner of the display, and hides it after a pause unless the pointer or focus is on it. */
export function CaptureToast() {
  const [clip, setClip] = useState<Clip | null>(null);
  const [unread, setUnread] = useState(0);
  const [arrival, setArrival] = useState<Arrival>(null);
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [fresh, setFresh] = useState(false);
  /** The capture just moved to Trash; Undo brings it back until the next capture arrives. */
  const [deleted, setDeleted] = useState<Clip | null>(null);
  const suppressClickUntil = useRef(0);
  const hovered = useRef(false);
  const focused = useRef(false);
  const busyRef = useRef(false);
  const report = (e: unknown) => setError(String(e));
  const interaction = () => { void invoke("set_pad_interacting", { active: hovered.current || focused.current || busyRef.current }).catch(report); };
  useEffect(() => { interaction(); }, [busy]);

  const dismiss = () => { void invoke("dismiss_capture_pad").catch(report); };
  const move = useNativeDrag(() => { void invoke("move_utility_window").catch(report); });
  const drag = useNativeDrag(() => {
    if (!clip || busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError("");
    suppressClickUntil.current = Infinity;
    void invoke("start_native_drag", { clipIds: [clip.id] }).catch(report).finally(() => { suppressClickUntil.current = Date.now() + 500; busyRef.current = false; setBusy(false); });
  });
  const act = (run: () => Promise<unknown>) => {
    if (busyRef.current) return;
    setError(""); setNote("");
    void run().catch(report);
  };
  const remove = () => {
    if (!clip || busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError(""); setNote("");
    const gone = clip;
    void invoke("trash_clip", { id: gone.id })
      .then(() => setDeleted(gone))
      .catch(report)
      .finally(() => { busyRef.current = false; setBusy(false); });
  };
  const undo = () => {
    if (!deleted || busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError("");
    const back = deleted;
    void invoke("restore_clip", { id: back.id })
      .then(() => { setDeleted(null); setClip(back); setNote("Restored"); })
      .catch(report)
      .finally(() => { busyRef.current = false; setBusy(false); });
  };
  const edit = () => act(() => clip?.clip_type === "file" || clip?.clip_type === "video" ? invoke("open_clip_file", { id: clip.id }) : invoke("open_from_pad", clip ? { quickCropId: clip.id } : {}));
  const editVideo = () => act(() => clip ? invoke("open_from_pad", { videoId: clip.id }) : Promise.resolve());
  const showFile = () => act(() => clip ? invoke("show_clip_file", { id: clip.id }) : Promise.resolve());
  const saveAs = () => {
    if (!clip || busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError(""); setNote("");
    void invoke<string | null>("save_clip_as", { id: clip.id })
      .then(path => { if (path) setNote(`Saved as ${path.split(/[\\/]/).pop()}`); })
      .catch(report)
      .finally(() => { busyRef.current = false; setBusy(false); });
  };

  useEffect(() => {
    let active = true;
    let revision = 0;
    const reload = async () => {
      const request = ++revision;
      const [clips, count, prefs] = await Promise.all([
        invoke<Clip[]>("get_clips", { filter: { clip_type: "capture", limit: 1, offset: 0 } }),
        invoke<number>("get_pad_unread"), invoke<Preferences>("get_preferences")]);
      if (active && request === revision) { setClip(clips[0] || null); setUnread(count); setPreferences(prefs); setError(""); setDeleted(null); }
    };
    const resetInteraction = () => { hovered.current = false; focused.current = false; interaction(); };
    const subscriptions = [
      listen<Arrival>("pad-updated", event => {
        if (event.payload && typeof event.payload === "object") { setArrival(event.payload); setNote(""); setDeleted(null); setFresh(true); }
        void reload().catch(e => active && report(e));
      }),
      // Shown again without a new capture (closing the Library, the tray): start fresh, so an
      // old "Moved to Trash" or note never reappears.
      listen("pad-shown", () => {
        setDeleted(null); setNote(""); setArrival({ again: true });
        void reload().catch(e => active && report(e));
      }),
      listen("pad-read", () => setUnread(0)),
      listen<Preferences>("preferences-changed", e => setPreferences(e.payload)),
    ];
    // Read after subscriptions attach so an arrival cannot fall into the startup gap.
    void Promise.all(subscriptions).then(() => reload()).catch(e => active && report(e));
    window.addEventListener("blur", resetInteraction);
    return () => {
      active = false;
      window.removeEventListener("blur", resetInteraction);
      subscriptions.forEach(p => void p.then(f => f()).catch(() => {}));
    };
  }, []);

  const hidden = !!preferences?.padPrivacy;
  const pdf = clip?.clip_type === "file";
  const video = clip?.clip_type === "video";
  const text = deleted
    ? { icon: "del" as IconName, title: "Moved to Trash", sub: "Undo brings it back" }
    : toastText(clip, arrival, unread, !!preferences?.capturePaused, preferences?.snipShortcut);
  const placeholder = <span className="placeholder"><Icon name={pdf ? "doc" : video ? "video" : "image"} /><span>{hidden ? "Capture saved" : "No preview"}</span></span>;
  return (
    <main
      className={"toast" + (fresh ? " fresh" : "")}
      aria-label="Capture"
      onAnimationEnd={() => setFresh(false)}
      onPointerEnter={() => { hovered.current = true; interaction(); }}
      onPointerLeave={() => { hovered.current = false; interaction(); }}
      onFocus={() => { focused.current = true; interaction(); }}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) { focused.current = false; interaction(); } }}
      onKeyDown={e => {
        if (e.key === "Escape") dismiss();
        else if (e.key === "Delete" && !deleted) { e.preventDefault(); remove(); }
        else if (e.key.toLowerCase() === "z" && (e.ctrlKey || e.metaKey) && deleted) { e.preventDefault(); undo(); }
      }}
    >
      {deleted ? <div className="thumb gone" aria-hidden="true">
        {!hidden && <ClipThumb clip={deleted} size="md" alt="" fallback={placeholder} />}
      </div> :
      <button className="thumb" type="button" {...drag} disabled={busy || !clip}
        aria-label={pdf ? "Open the PDF, or drag it into an app" : video ? "Play the recording, or drag it into an app" : "Edit the capture, or drag it into an app"}
        title={pdf ? "Click to open · drag into any app" : video ? "Click to play · drag into any app" : "Click to edit · drag into any app"}
        onClick={() => { if (busy || Date.now() <= suppressClickUntil.current) return; edit(); }}>
        {clip && !hidden ? <ClipThumb clip={clip} size="md" alt={pdf ? "Latest PDF capture" : video ? "Latest recording" : "Latest capture"} fallback={placeholder} /> : placeholder}
        {pdf && !hidden && <span className="tag">PDF</span>}
        {video && <span className="tag dur">{duration(clip.duration_ms ?? 0)}</span>}
        {busy && <span className="tag busy" role="status">Working…</span>}
      </button>}
      <div className="tt">
        <span className="lead"><Icon name={text.icon} /></span>
        <div className="words" {...move} title="Drag to move">
          <b role="status">{text.title}</b>
          <small className={error ? "err" : undefined} role={error ? "alert" : undefined} title={error || note || text.sub}>{error || note || text.sub}</small>
        </div>
        <button className="ib" type="button" disabled={busy} aria-label="Open Library" title="Open Library" onClick={() => act(() => invoke("open_from_pad"))}><Icon name="library" /></button>
        <button className="ib" type="button" aria-label="Dismiss" title="Dismiss (Escape)" onClick={dismiss}><Icon name="close" /></button>
      </div>
      {deleted ? <div className="ta">
        <button className="btn primary" type="button" disabled={busy} onClick={undo} autoFocus><Icon name="undo" />Undo</button>
      </div> : <div className="ta">
        {video ? <>
          <button className="btn" type="button" disabled={busy} onClick={edit}><Icon name="play" />Play</button>
          <button className="btn" type="button" disabled={busy} onClick={editVideo} title="Trim, cut and crop in the Library"><Icon name="edit" />Edit</button>
          <button className="btn sq" type="button" disabled={busy} onClick={showFile} aria-label="Show in folder" title="Show in folder"><Icon name="folder" /></button>
          <button className="btn sq" type="button" disabled={busy} onClick={saveAs} aria-label="Save a copy as" title="Save a copy as…"><Icon name="save" /></button>
        </> : <>
          <button className="btn" type="button" disabled={busy || !clip} onClick={edit}><Icon name={pdf ? "open" : "edit"} />{pdf ? "Open" : "Edit"}</button>
          <button className="btn" type="button" disabled={busy || !clip} onClick={saveAs}><Icon name="save" />Save as…</button>
        </>}
        <button className="btn sq danger" type="button" disabled={busy || !clip} onClick={remove}
          aria-label={pdf ? "Move the PDF to Trash" : video ? "Move the recording to Trash" : "Move the capture to Trash"} title="Move to Trash (Delete)"><Icon name="del" /></button>
      </div>}
    </main>
  );
}
