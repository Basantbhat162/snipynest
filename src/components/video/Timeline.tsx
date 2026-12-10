import { useEffect, useRef } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { clock, parts, type VideoEdits } from "../../recording/edits";

interface Props {
  /** The video's address, for the picture strip. */
  src: string;
  edits: VideoEdits;
  time: number;
  /** One frame in milliseconds: the arrow keys' step. */
  frameMs: number;
  disabled: boolean;
  onSeek: (ms: number) => void;
  /** A trim handle moved to `ms`; `done` when the drag or key press ends. */
  onTrim: (edge: "start" | "end", ms: number, done: boolean) => void;
}

const percent = (ms: number, duration: number) => `${duration > 0 ? Math.max(0, Math.min(100, (ms / duration) * 100)) : 0}%`;

/** The time under `clientX` on the track that holds `element`. */
function timeAt(element: Element, clientX: number, duration: number): number {
  const track = element.closest(".ve-timeline")?.querySelector(".ve-track") ?? element;
  const box = track.getBoundingClientRect();
  return box.width > 0 ? Math.max(0, Math.min(duration, ((clientX - box.left) / box.width) * duration)) : 0;
}

/** A key's step on a slider: a frame, or `big` with Shift; Page keys move ten seconds. */
function keyStep(event: ReactKeyboardEvent, frameMs: number, big: number): number | "start" | "end" | null {
  switch (event.key) {
    case "ArrowLeft": case "ArrowDown": return -(event.shiftKey ? big : frameMs);
    case "ArrowRight": case "ArrowUp": return event.shiftKey ? big : frameMs;
    case "PageDown": return -10_000;
    case "PageUp": return 10_000;
    case "Home": return "start";
    case "End": return "end";
    default: return null;
  }
}

/**
 * The timeline under the video: a strip of pictures, the parts (deleted ones hatched), the
 * splits, the playhead and the two trim handles. Click or drag the strip to move the
 * playhead; drag a handle to trim. Every part is also reachable from the keyboard.
 */
export function Timeline({ src, edits, time, frameMs, disabled, onSeek, onTrim }: Props) {
  const { duration, trimStart, trimEnd } = edits;
  const seekTo = (event: ReactPointerEvent<HTMLDivElement>) => onSeek(timeAt(event.currentTarget, event.clientX, duration));
  const trackKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = keyStep(event, frameMs, 5_000);
    if (step === null) return;
    event.preventDefault();
    event.stopPropagation();
    if (disabled) return;
    onSeek(step === "start" ? trimStart : step === "end" ? trimEnd : time + step);
  };
  const handle = (edge: "start" | "end") => {
    const at = edge === "start" ? trimStart : trimEnd;
    const label = edge === "start" ? "Trim start" : "Trim end";
    return <div
      className={`ve-handle is-${edge}`}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-disabled={disabled || undefined}
      aria-valuemin={0}
      aria-valuemax={duration}
      aria-valuenow={Math.round(at)}
      aria-valuetext={clock(at)}
      title={`${label}: drag, or use the arrow keys (Shift for a second)`}
      style={{ left: percent(at, duration) }}
      onPointerDown={event => {
        if (disabled || event.button !== 0) return;
        event.stopPropagation();
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        event.currentTarget.focus();
      }}
      onPointerMove={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        onTrim(edge, timeAt(event.currentTarget, event.clientX, duration), false);
      }}
      onPointerUp={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        event.currentTarget.releasePointerCapture(event.pointerId);
        onTrim(edge, timeAt(event.currentTarget, event.clientX, duration), true);
      }}
      onPointerCancel={() => onTrim(edge, at, true)}
      onKeyDown={event => {
        const step = keyStep(event, frameMs, 1_000);
        if (step === null) return;
        event.preventDefault();
        event.stopPropagation();
        if (disabled) return;
        onTrim(edge, step === "start" ? 0 : step === "end" ? duration : at + step, true);
      }}
    ><span aria-hidden="true" /></div>;
  };
  return (
    <div className={`ve-timeline${disabled ? " is-disabled" : ""}`}>
      <div
        className="ve-track"
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label="Playhead"
        aria-disabled={disabled || undefined}
        aria-valuemin={0}
        aria-valuemax={duration}
        aria-valuenow={Math.round(time)}
        aria-valuetext={`${clock(time)} of ${clock(duration)}`}
        onPointerDown={event => {
          if (disabled || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          seekTo(event);
        }}
        onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) seekTo(event); }}
        onPointerUp={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}
        onKeyDown={trackKey}
      >
        <div className="ve-strip" aria-hidden="true">
          <Thumbs src={src} duration={duration} />
          {parts(edits).map(part => part.removed && <span key={part.start} className="ve-removed"
            style={{ left: percent(part.start, duration), width: percent(part.end - part.start, duration) }} />)}
          <span className="ve-trimmed" style={{ left: 0, width: percent(trimStart, duration) }} />
          <span className="ve-trimmed" style={{ left: percent(trimEnd, duration), right: 0 }} />
          {edits.cuts.map(cut => <span key={cut} className="ve-cut" style={{ left: percent(cut, duration) }} />)}
        </div>
        <span className="ve-playhead" aria-hidden="true" style={{ left: percent(time, duration) }} />
      </div>
      {handle("start")}
      {handle("end")}
    </div>
  );
}

/**
 * Pictures along the timeline, drawn once by a hidden player that steps through the video.
 * The canvases are only drawn on, never read, so the video needs no extra permission.
 */
function Thumbs({ src, duration }: { src: string; duration: number }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = host.current;
    if (!strip || duration <= 0 || typeof document === "undefined") return;
    const count = Math.max(4, Math.min(16, Math.round(strip.clientWidth / 88) || 8));
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const canvases = Array.from({ length: count }, () => {
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round((strip.clientWidth / count) * ratio));
      canvas.height = Math.max(1, Math.round(strip.clientHeight * ratio));
      return canvas;
    });
    strip.replaceChildren(...canvases);
    const player = document.createElement("video");
    player.muted = true;
    player.preload = "auto";
    let index = 0, stopped = false;
    const at = (n: number) => ((n + 0.5) / count) * (duration / 1000);
    const draw = () => {
      if (stopped) return;
      const canvas = canvases[index], paint = canvas.getContext("2d");
      const w = player.videoWidth, h = player.videoHeight;
      if (paint && w && h) {
        // Cover: fill the canvas and cut the overflow evenly.
        const scale = Math.max(canvas.width / w, canvas.height / h);
        const sw = canvas.width / scale, sh = canvas.height / scale;
        paint.drawImage(player, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
      }
      index += 1;
      if (index < count) player.currentTime = at(index);
      else finish();
    };
    const finish = () => {
      stopped = true;
      player.removeEventListener("seeked", draw);
      player.removeAttribute("src");
      player.load();
    };
    player.addEventListener("seeked", draw);
    player.addEventListener("loadeddata", () => { if (!stopped) player.currentTime = at(0); }, { once: true });
    player.addEventListener("error", finish, { once: true });
    player.src = src;
    return () => { if (!stopped) finish(); };
  }, [src, duration]);
  return <div className="ve-thumbs" ref={host} aria-hidden="true" />;
}
