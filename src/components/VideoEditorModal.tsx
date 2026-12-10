import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { Camera, Check, Crop as CropIcon, Film, Pause, Play, Redo2, RotateCcw, Scissors, StepBack, StepForward, Trash2, Undo2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { adjustCrop, initialCrop, type CropEdge } from "../annotation/crop";
import type { Rectangle } from "../annotation/geometry";
import { clipVideoUrl } from "../lib/media";
import * as v from "../recording/edits";
import type { Clip } from "../types/clip";
import { AnnotatorHeader } from "./annotator/AnnotatorHeader";
import { CropOverlay } from "./annotator/CropOverlay";
import { EditorFeedback } from "./annotator/Feedback";
import type { EditorMode } from "./annotator/model";
import { SelectionDim } from "./annotator/SelectionDim";
import { Timeline } from "./video/Timeline";
import "./Annotator.css";
import "./VideoEditor.css";

/** What the native side reads from the file (src-tauri/src/recording/editor.rs). */
export interface VideoDetails { width: number; height: number; fps: number; durationMs: number; hasAudio: boolean }
interface Exported { clip: Clip; notice: string | null }

interface Props {
  clip: Clip;
  /** Opened from the side panel: the editor asks for a large window at once. */
  docked: boolean;
  onMoveWindow?: () => Promise<unknown>;
  onClose: () => void;
  /** A finished export: what to tell the person in the Library. */
  onSaved: (message: string) => void;
}

/** Crop shapes; 9:16 suits phone-sized clips. */
export const cropRatios = [
  { label: "Free", value: 0 },
  { label: "16:9", value: 16 / 9 },
  { label: "9:16", value: 9 / 16 },
  { label: "1:1", value: 1 },
  { label: "4:3", value: 4 / 3 },
] as const;

const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error);
const sameCrop = (a: Rectangle | null, b: Rectangle | null) => a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);
const typing = (target: EventTarget | null) => /^(INPUT|SELECT|TEXTAREA)$/.test((target as HTMLElement | null)?.tagName ?? "");

/**
 * The video editor (ADR 0038): a modal in the Library window like the image editor. It plays
 * the recording from its file and keeps an edit list (trim, split, deleted parts, crop,
 * sound); Save makes a new video from it on the native side, so the original stays as it was
 * unless the person chooses Replace original.
 */
export function VideoEditorModal({ clip, docked, onMoveWindow, onClose, onSaved }: Props) {
  const [mode, setMode] = useState<EditorMode>("inline");
  const [details, setDetails] = useState<VideoDetails | null>(null);
  const [loadError, setLoadError] = useState("");
  const [history, setHistory] = useState<v.History<v.VideoEdits> | null>(null);
  /** A trim handle being dragged: shown at once, saved as one undo step when it is let go. */
  const [draft, setDraft] = useState<v.VideoEdits | null>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [cropping, setCropping] = useState(false);
  const [liveCrop, setLiveCrop] = useState<Rectangle | null>(null);
  const [aspect, setAspect] = useState(0);
  const [size, setSize] = useState<number | null>(null);
  const [busy, setBusy] = useState<"export" | "frame" | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [prompt, setPrompt] = useState<"replace" | "close" | null>(null);
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);
  const promptRef = useRef<HTMLDivElement>(null);
  const cropRef = useRef<HTMLDivElement>(null);
  const cropDrag = useRef<{ id: number; x: number; y: number; rect: Rectangle; edge: CropEdge; last: Rectangle } | null>(null);
  const busyRef = useRef(false);
  const edits = draft ?? history?.present ?? null;
  const editsRef = useRef(edits);
  editsRef.current = edits;
  const picture = details && { width: details.width, height: details.height };
  const frameMs = 1000 / (details?.fps || 30);
  const src = clipVideoUrl(clip);
  const locked = !!busy;
  const ready = !!edits && !!picture && !loadError;

  useEffect(() => {
    let live = true;
    invoke<VideoDetails>("get_video_details", { id: clip.id })
      .then(found => { if (!live) return; setDetails(found); setHistory(v.startHistory(v.initialEdits(found.durationMs))); })
      .catch(e => { if (live) setLoadError(messageOf(e)); });
    return () => { live = false; };
  }, [clip.id]);

  const switchMode = async (next: EditorMode) => {
    if (busyRef.current) return;
    try { await invoke("set_editor_mode", { mode: next }); setMode(next); }
    catch (e) { setError(messageOf(e)); }
  };
  // A docked panel is too narrow to edit in: the editor asks for its own large window at once.
  useEffect(() => { if (docked) void switchMode("window"); }, [clip.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const element = stageRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setStage({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const previous = typeof document === "undefined" ? null : document.activeElement as HTMLElement | null;
    modalRef.current?.focus();
    return () => previous?.focus?.();
  }, []);

  useEffect(() => {
    const subscription = listen<{ id: string; fraction: number }>("video-export-progress", event => {
      if (event.payload.id === clip.id) setProgress(event.payload.fraction);
    });
    return () => { void subscription.then(stop => stop()); };
  }, [clip.id]);

  // Playing skips what the edit leaves out, so the preview plays like the result will.
  useEffect(() => {
    if (!playing || typeof requestAnimationFrame === "undefined") return;
    let frame = 0;
    const tick = () => {
      const video = videoRef.current, current = editsRef.current;
      if (!video || !current) return;
      const now = video.currentTime * 1000;
      const next = v.nextKept(current, now);
      if (next === null) {
        const ranges = v.keptRanges(current);
        const end = ranges.length ? ranges[ranges.length - 1][1] : now;
        video.pause();
        // The last kept frame stays on screen, not the first one cut out after it.
        video.currentTime = Math.max(0, end - 1) / 1000;
        setTime(end);
        setPlaying(false);
        return;
      }
      if (next > now + 1) video.currentTime = next / 1000;
      setTime(next);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  // React sets `muted` only when the player is created; the switch must reach it later too.
  useEffect(() => { if (videoRef.current) videoRef.current.muted = !!edits?.mute; }, [edits?.mute]);

  const seek = (ms: number) => {
    const at = Math.max(0, Math.min(ms, edits?.duration ?? 0));
    setTime(at);
    if (videoRef.current) videoRef.current.currentTime = at / 1000;
  };
  const pause = () => { videoRef.current?.pause(); setPlaying(false); };
  const play = () => {
    const video = videoRef.current;
    if (!edits || !video || locked) return;
    const ranges = v.keptRanges(edits);
    if (!ranges.length) return;
    let at = v.nextKept(edits, time);
    if (at === null || at >= ranges[ranges.length - 1][1] - frameMs) at = ranges[0][0];
    seek(at);
    void video.play().then(() => setPlaying(true)).catch(e => setError("The video can't play: " + messageOf(e)));
  };
  const togglePlay = () => { if (playing) pause(); else play(); };
  /** One frame back or on; the extra millisecond keeps the browser on the frame asked for. */
  const step = (direction: number, by = 0) => {
    pause();
    if (by) { seek(time + direction * by); return; }
    const frame = Math.floor(time / frameMs + 0.001) + direction;
    seek(Math.max(0, frame * frameMs + 1));
  };

  const apply = (change: (current: v.VideoEdits) => v.VideoEdits) => {
    if (busyRef.current) return;
    setStatus("");
    setError("");
    setHistory(current => current && v.commit(current, change(current.present)));
  };
  const canUndo = !!history?.past.length && !locked;
  const canRedo = !!history?.future.length && !locked;
  const undo = () => { if (canUndo) { setHistory(current => current && v.undo(current)); setDraft(null); } };
  const redo = () => { if (canRedo) { setHistory(current => current && v.redo(current)); setDraft(null); } };

  const split = () => {
    if (!edits || locked) return;
    if (!v.canSplit(edits, time)) { setStatus("Move the playhead at least a tenth of a second from the ends and other splits."); return; }
    apply(current => v.split(current, time));
    setStatus("Split. Select a part and press Delete to cut it out.");
  };
  const current = edits ? v.partAt(edits, time) : null;
  const togglePart = () => {
    if (!edits || !current || locked) return;
    if (!current.removed && !v.canDelete(edits, time)) {
      setStatus(edits.cuts.length ? "That's the last part left, so it can't be deleted." : "Split the video first (S), then delete the part you don't want.");
      return;
    }
    apply(e => v.togglePart(e, time));
  };
  const toggleMute = () => { if (details?.hasAudio && !locked) apply(e => ({ ...e, mute: !e.mute })); };

  const startCrop = () => {
    if (!picture || !edits || locked) return;
    pause();
    setCropping(true);
    setLiveCrop(edits.crop ?? initialCrop(picture.width, picture.height, aspect));
  };
  const endCrop = () => { cropDrag.current = null; setCropping(false); setLiveCrop(null); };
  const commitCrop = (rect: Rectangle | null) => {
    if (!picture) return;
    const even = v.evenCrop(rect, picture.width, picture.height);
    apply(e => sameCrop(e.crop, even) ? e : { ...e, crop: even });
  };
  const changeAspect = (next: number) => {
    setAspect(next);
    if (!picture) return;
    const base = liveCrop ?? { x: 0, y: 0, ...picture };
    const fitted = initialCrop(base.width, base.height, next);
    const rect = { ...fitted, x: base.x + fitted.x, y: base.y + fitted.y };
    setLiveCrop(rect);
    commitCrop(rect);
  };
  const wholePicture = () => {
    if (!picture) return;
    setAspect(0);
    setLiveCrop(initialCrop(picture.width, picture.height, 0));
    commitCrop(null);
  };

  // Crop gestures: the image editor's frame and handles, in video pixels.
  const fit = picture && stage.width > 0 ? Math.min((stage.width - 32) / picture.width, (stage.height - 32) / picture.height, 2) : 0;
  const scale = Math.max(fit, 0.01);
  const displayWidth = picture ? Math.max(1, Math.round(picture.width * scale)) : 0;
  const displayHeight = picture ? Math.max(1, Math.round(picture.height * scale)) : 0;
  const cropDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!liveCrop || !picture || event.button !== 0 || busyRef.current || cropDrag.current) return;
    const edge = ((event.target as HTMLElement).dataset?.edge ?? "move") as CropEdge;
    event.currentTarget.setPointerCapture(event.pointerId);
    cropDrag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, rect: liveCrop, edge, last: liveCrop };
    event.preventDefault();
  };
  const cropMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = cropDrag.current;
    if (!drag || drag.id !== event.pointerId || !picture) return;
    const next = adjustCrop(drag.rect, (event.clientX - drag.x) / scale, (event.clientY - drag.y) / scale, drag.edge, picture.width, picture.height, aspect);
    if (next.width < v.MIN_CROP || next.height < v.MIN_CROP) return;
    drag.last = next;
    setLiveCrop(next);
  };
  const cropUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = cropDrag.current;
    if (!drag || drag.id !== event.pointerId) return;
    cropDrag.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    commitCrop(drag.last);
  };
  const cropCancel = () => {
    const drag = cropDrag.current;
    if (!drag) return;
    cropDrag.current = null;
    setLiveCrop(drag.rect);
  };

  const trim = (edge: "start" | "end", ms: number, done: boolean) => {
    if (!history || busyRef.current) return;
    const base = history.present;
    const next = edge === "start" ? v.setTrim(base, ms, base.trimEnd) : v.setTrim(base, base.trimStart, ms);
    pause();
    seek(edge === "start" ? next.trimStart : Math.max(next.trimStart, next.trimEnd - frameMs));
    if (done) { setDraft(null); apply(() => next); }
    else setDraft(next);
  };

  const finishClose = async () => {
    pause();
    try { await invoke("set_editor_mode", { mode: "inline" }); } catch { /* the window keeps its size; closing still works */ }
    onClose();
  };
  const close = () => {
    if (busyRef.current) return;
    if (edits && v.changed(edits)) setPrompt("close");
    else void finishClose();
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => { const subscription = listen("editor-close-request", () => closeRef.current()); return () => { void subscription.then(stop => stop()); }; }, []);
  useEffect(() => { if (prompt) promptRef.current?.querySelector<HTMLButtonElement>("button")?.focus(); }, [prompt]);

  const save = async (replace: boolean) => {
    setPrompt(null);
    if (!edits || busyRef.current) return;
    if (!v.changed(edits)) { setStatus("Make an edit first: trim, delete a part, crop or remove the sound."); return; }
    pause();
    endCrop();
    busyRef.current = true;
    setBusy("export");
    setProgress(0);
    setError("");
    setStatus("");
    try {
      const result = await invoke<Exported | null>("export_video", { id: clip.id, edit: v.exportEdit(edits, size), replace });
      if (!result) { setStatus("Export cancelled. Nothing was saved."); return; }
      onSaved(result.notice ?? (replace ? "Recording replaced. The original is in the Recycle Bin." : "Edited video saved to the Library."));
      busyRef.current = false;
      await finishClose();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };
  const cancelExport = () => { void invoke("cancel_video_export").catch(e => setError(messageOf(e))); };
  const saveFrame = async () => {
    if (!ready || busyRef.current) return;
    pause();
    busyRef.current = true;
    setBusy("frame");
    setError("");
    try {
      await invoke("save_video_frame", { id: clip.id, atMs: Math.round(time) });
      setStatus(`The frame at ${v.clock(time)} is in the Library as a picture.`);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const keydown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (busyRef.current) return;
      if (prompt) { setPrompt(null); modalRef.current?.focus(); return; }
      if (cropDrag.current) { cropCancel(); return; }
      if (cropping) { endCrop(); return; }
      if (mode === "fullscreen") { void switchMode("window"); return; }
      close();
      return;
    }
    if (prompt || typing(event.target)) return;
    const key = event.key.toLowerCase(), ctrl = event.ctrlKey || event.metaKey;
    if (ctrl && key === "z") { event.preventDefault(); if (event.shiftKey) redo(); else undo(); return; }
    if (ctrl && key === "y") { event.preventDefault(); redo(); return; }
    if (ctrl && key === "s") { event.preventDefault(); void save(false); return; }
    if (event.key === "F11") { event.preventDefault(); void switchMode(mode === "fullscreen" ? "window" : "fullscreen"); return; }
    if (ctrl || event.altKey || !ready || locked) return;
    const target = event.target as HTMLElement;
    // Arrow keys on the crop frame move it; on a handle they move that edge.
    if (cropping && liveCrop && picture && event.key.startsWith("Arrow") && target.closest?.(".annotator-crop")) {
      event.preventDefault();
      const by = event.shiftKey ? 10 : 1;
      const dx = event.key === "ArrowLeft" ? -by : event.key === "ArrowRight" ? by : 0;
      const dy = event.key === "ArrowUp" ? -by : event.key === "ArrowDown" ? by : 0;
      const next = adjustCrop(liveCrop, dx, dy, (target.dataset.edge ?? "move") as CropEdge, picture.width, picture.height, aspect);
      if (next.width >= v.MIN_CROP && next.height >= v.MIN_CROP) { setLiveCrop(next); commitCrop(next); }
      return;
    }
    if (cropping && event.key === "Enter" && !target.closest?.("button")) { event.preventDefault(); endCrop(); return; }
    const onButton = !!target.closest?.("button,select");
    if (event.key === " " && !onButton) { event.preventDefault(); togglePlay(); return; }
    if (key === "k") { event.preventDefault(); togglePlay(); return; }
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); step(event.key === "ArrowLeft" ? -1 : 1, event.shiftKey ? 5_000 : 0); return; }
    if (event.key === "Home" && edits) { event.preventDefault(); pause(); seek(v.keptRanges(edits)[0]?.[0] ?? 0); return; }
    if (event.key === "End" && edits) { event.preventDefault(); pause(); const ranges = v.keptRanges(edits); seek(ranges.length ? ranges[ranges.length - 1][1] - frameMs : 0); return; }
    if (key === "s") { event.preventDefault(); split(); return; }
    if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); togglePart(); return; }
    if (key === "c") { event.preventDefault(); if (cropping) endCrop(); else startCrop(); return; }
    if (key === "m") { event.preventDefault(); toggleMute(); }
  };

  const shownCrop = cropping ? liveCrop : edits?.crop ?? null;
  const resultSize = picture && (edits?.crop ?? picture);
  const choices = resultSize ? v.sizeChoices(resultSize.width, resultSize.height) : [];
  const keptNow = !edits || v.nextKept(edits, time) === time || v.keptRanges(edits).some(([, end]) => end === time);
  const changed = !!edits && v.changed(edits);
  const detail = picture && edits ? `${picture.width.toLocaleString("en-US")} × ${picture.height.toLocaleString("en-US")} · ${v.clock(edits.duration)}` : "";
  const hint = cropping
    ? "Drag the frame or its edges. Arrow keys move it, Shift by 10 pixels. Enter or Done finishes."
    : "Space plays. S splits at the playhead, Delete cuts out that part, and the ends of the timeline trim.";
  useEffect(() => { if (!choices.some(choice => choice.value === size)) setSize(null); }, [choices.map(choice => choice.value).join()]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="annotator video-editor" role="dialog" aria-modal="true" aria-labelledby="annotator-title" tabIndex={-1} ref={modalRef} onKeyDown={keydown}>
      <div className="annotator-controls">
        <AnnotatorHeader title="Edit video" size={null} detail={detail} icon={<Film size={15} />} closeLabel="Close video editor" mode={mode} docked={docked}
          locked={locked} closeLocked={locked} onMode={next => void switchMode(next)} onClose={close}
          onMoveStart={docked && onMoveWindow && mode !== "fullscreen" ? event => { if (event.button === 0) void onMoveWindow().catch(e => setError(messageOf(e))); } : undefined} />
        <div className="annotator-bar ve-bar" role="toolbar" aria-label="Video editing">
          <button aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={undo}><Undo2 size={16} /></button>
          <button aria-label="Redo" title="Redo (Ctrl+Y)" disabled={!canRedo} onClick={redo}><Redo2 size={16} /></button>
          <span className="annotator-sep" aria-hidden="true" />
          <button className="ve-tool" aria-label="Split at the playhead" title="Split at the playhead (S)" disabled={!ready || locked || !v.canSplit(edits!, time)} onClick={split}>
            <Scissors size={16} /><span>Split</span>
          </button>
          {current?.removed ? (
            <button className="ve-tool" aria-label="Restore this part" title="Bring this part back (Delete)" disabled={!ready || locked} onClick={togglePart}>
              <RotateCcw size={16} /><span>Restore part</span>
            </button>
          ) : (
            <button className="ve-tool" aria-label="Delete this part" title="Cut out the part under the playhead (Delete)" disabled={!ready || locked || !v.canDelete(edits!, time)} onClick={togglePart}>
              <Trash2 size={16} /><span>Delete part</span>
            </button>
          )}
          <button className="ve-tool annotator-tool" aria-label="Crop" aria-pressed={cropping} title="Crop the picture (C)" disabled={!ready || locked} onClick={cropping ? endCrop : startCrop}>
            <CropIcon size={16} /><span>Crop</span>
          </button>
          <button className="ve-tool annotator-tool" aria-label="Remove sound" aria-pressed={!!edits?.mute} disabled={!ready || locked || !details?.hasAudio}
            title={details && !details.hasAudio ? "This video has no sound" : "Leave the sound out of the result (M)"} onClick={toggleMute}>
            <VolumeX size={16} /><span>Remove sound</span>
          </button>
          <span className="annotator-grow" />
          <button className="ve-tool" aria-label="Save frame as picture" title="Add the picture at the playhead to the Library" disabled={!ready || locked} onClick={() => void saveFrame()}>
            <Camera size={16} /><span>Save frame</span>
          </button>
          {choices.length > 1 && <label className="ve-size">
            <span className="annotator-sr">Result size</span>
            <select value={size ?? ""} disabled={!ready || locked} title="Size of the saved video" onChange={event => setSize(event.target.value ? Number(event.target.value) : null)}>
              {choices.map(choice => <option key={choice.label} value={choice.value ?? ""}>{choice.label}</option>)}
            </select>
          </label>}
          <button className="annotator-text-button" disabled={!ready || locked || !changed} title="Save the edit over the original; the original goes to the Recycle Bin" onClick={() => setPrompt("replace")}>Replace original</button>
          <button className="annotator-text-button is-primary" disabled={!ready || locked || !changed} title="Save the edit as a new video (Ctrl+S)" onClick={() => void save(false)}>
            <Check size={15} />Save as new
          </button>
        </div>
      </div>
      <div className="annotator-stage ve-stage" ref={stageRef}>
        {loadError ? <div className="annotator-load-error"><p>{loadError}</p></div> : !ready && <p className="annotator-loading" role="status">Loading video…</p>}
        <div className="annotator-canvas-container ve-frame" style={{ width: displayWidth, height: displayHeight, visibility: ready ? "visible" : "hidden" }}>
          <video ref={videoRef} src={src} preload="auto" playsInline aria-label="The video being edited"
            onClick={() => { if (!cropping) togglePlay(); }}
            onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
            onError={() => setLoadError("The video can't be played. The file may have been moved or deleted.")} />
          {shownCrop && <SelectionDim crop={shownCrop} scale={scale} width={displayWidth} height={displayHeight} />}
          {cropping && liveCrop && <CropOverlay crop={liveCrop} scale={scale} active busy={locked} overlayRef={cropRef}
            onPointerDown={cropDown} onPointerMove={cropMove} onPointerUp={cropUp} onPointerCancel={cropCancel} />}
          {ready && !keptNow && <span className="ve-note">Not in the result</span>}
        </div>
      </div>
      <div className="ve-transport">
        <button className="ve-play" aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause (Space)" : "Play (Space)"} disabled={!ready || locked} onClick={togglePlay}>
          {playing ? <Pause size={17} /> : <Play size={17} />}
        </button>
        <button aria-label="Previous frame" title="Previous frame (Left arrow, Shift for 5 seconds)" disabled={!ready || locked} onClick={() => step(-1)}><StepBack size={16} /></button>
        <button aria-label="Next frame" title="Next frame (Right arrow, Shift for 5 seconds)" disabled={!ready || locked} onClick={() => step(1)}><StepForward size={16} /></button>
        <span className="ve-time">{v.clock(time)}<span> / {v.clock(edits?.duration ?? 0)}</span></span>
        <span className="annotator-grow" />
        {edits && <span className="ve-result" title="How long the saved video will be">
          Result {v.clock(v.resultLength(edits))}{edits.crop ? ` · ${edits.crop.width} × ${edits.crop.height}` : ""}{edits.mute ? " · no sound" : ""}
        </span>}
      </div>
      {edits && <Timeline src={src} edits={edits} time={time} frameMs={frameMs} disabled={!ready || locked} onSeek={ms => { pause(); seek(ms); }} onTrim={trim} />}
      <div className="annotator-foot">
        {busy === "export" ? (
          <div className="ve-progress" role="status">
            <progress max={1} value={progress} aria-label="Saving the video" />
            <span>Saving… {Math.round(progress * 100)}%</span>
            <button onClick={cancelExport}>Cancel</button>
          </div>
        ) : <EditorFeedback error={error} status={busy === "frame" ? "Saving the frame…" : status} idle={hint} />}
        {cropping && busy !== "export" && (
          <div className="annotator-crop-actions" role="toolbar" aria-label="Crop">
            <span className="annotator-seg" role="group" aria-label="Crop shape">
              {cropRatios.map(ratio => (
                <button key={ratio.label} aria-pressed={Math.abs(aspect - ratio.value) < 0.001} disabled={locked} onClick={() => changeAspect(ratio.value)}>{ratio.label}</button>
              ))}
            </span>
            <span className="annotator-crop-size">{liveCrop ? `${liveCrop.width.toLocaleString("en-US")} × ${liveCrop.height.toLocaleString("en-US")}` : ""}</span>
            <button onClick={wholePicture} disabled={locked || !edits?.crop}>Whole picture</button>
            <button className="is-primary" onClick={endCrop}><Check size={15} />Done</button>
          </div>
        )}
      </div>
      {prompt === "close" && (
        <div ref={promptRef} className="annotator-close-prompt" role="alertdialog" aria-modal="true" aria-label="Discard your edits?">
          <p>Discard your edits? The original video stays as it is.</p>
          <button onClick={() => { setPrompt(null); modalRef.current?.focus(); }}>Keep editing</button>
          <button onClick={() => void finishClose()}>Discard and close</button>
        </div>
      )}
      {prompt === "replace" && (
        <div ref={promptRef} className="annotator-close-prompt" role="alertdialog" aria-modal="true" aria-label="Replace the original video?">
          <p>Replace the original video? It goes to the Recycle Bin, so you can still get it back.</p>
          <button onClick={() => { setPrompt(null); modalRef.current?.focus(); }}>Cancel</button>
          <button className="is-primary" onClick={() => void save(true)}>Replace original</button>
        </div>
      )}
    </div>
  );
}
