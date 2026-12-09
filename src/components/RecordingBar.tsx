import {useEffect, useRef, useState} from "react";
import {invoke} from "@tauri-apps/api/core";
import {listen} from "@tauri-apps/api/event";
import {Pause, Play, Square, Volume2, VolumeX, Mic, MicOff, Trash2, X, MousePointerClick} from "lucide-react";
import {duration} from "../lib/clipText";
import "./RecordingBar.css";

/** What Rust reports about the recording (`recording::session::BarStatus`). */
export type RecordingStatus = {
  phase: "idle" | "countdown" | "starting" | "recording" | "stopping";
  countdown: number;
  elapsedMs?: number;
  paused?: boolean;
  software?: boolean;
  systemAudio?: boolean;
  mic?: boolean;
  systemFailed?: boolean;
  micFailed?: boolean;
  /** Clicks and keys are drawn into the video. */
  input?: boolean;
};

/** The words the bar shows for a status, and whether its recording controls apply. */
export function barText(status: RecordingStatus | null, elapsedMs: number) {
  switch (status?.phase) {
    case "countdown": return {label: `Recording in ${status.countdown}`, time: String(status.countdown), live: false};
    case "starting": return {label: "Starting", time: "", live: false};
    case "recording": return {label: status.paused ? "Paused" : "Recording", time: duration(elapsedMs), live: true};
    case "stopping": return {label: "Saving", time: "", live: false};
    default: return {label: "", time: "", live: false};
  }
}

/** The recording bar: its own small window next to the area being recorded, made at Start
 * and closed at Stop. It is left out of the video. */
export function RecordingBar() {
  const [status, setStatus] = useState<RecordingStatus | null>(null);
  const [now, setNow] = useState(() => performance.now());
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  // elapsedMs as last reported, and when it arrived, so the timer runs between reports.
  const base = useRef({elapsed: 0, at: performance.now()});
  const apply = (next: RecordingStatus) => {
    base.current = {elapsed: next.elapsedMs ?? 0, at: performance.now()};
    setStatus(next);
  };
  const report = (e: unknown) => setError(String(e));
  useEffect(() => {
    let active = true;
    const read = () => { void invoke<RecordingStatus>("get_recording_status").then(next => { if (active) apply(next); }).catch(report); };
    const changed = listen<RecordingStatus>("recording-changed", event => { if (active) apply(event.payload); });
    read();
    // Sound sources can fail without an event; a slow poll keeps the bar honest.
    const poll = setInterval(read, 1000);
    return () => { active = false; clearInterval(poll); void changed.then(stop => stop()); };
  }, []);
  const running = status?.phase === "recording" && !status.paused;
  useEffect(() => {
    if (!running) return;
    const tick = setInterval(() => setNow(performance.now()), 250);
    return () => clearInterval(tick);
  }, [running]);
  const elapsed = base.current.elapsed + (running ? Math.max(0, now - base.current.at) : 0);
  const text = barText(status, elapsed);
  const run = (request: Promise<unknown>) => { setError(""); void request.catch(report); };
  const recording = status?.phase === "recording";
  const sound = {systemAudio: !!status?.systemAudio, mic: !!status?.mic, input: !!status?.input};
  const setSound = (next: typeof sound) => {
    setStatus(current => current && {...current, ...next});
    run(invoke("set_recording_sources", next));
  };
  const waiting = status?.phase === "countdown" || status?.phase === "starting";

  if (confirm && recording) return <div className="rec-bar" role="alertdialog" aria-label="Delete this recording?">
    <span className="rec-ask">Delete this recording?</span>
    <button className="rec-text danger" onClick={() => run(invoke("discard_recording"))} autoFocus>Delete</button>
    <button className="rec-text" onClick={() => setConfirm(false)}>Keep</button>
  </div>;

  return <div className={`rec-bar${status?.paused ? " is-paused" : ""}`} role="toolbar" aria-label="Recording">
    <div className="rec-state" title={status?.software ? "Recording with Windows' software encoder: this PC's graphics encoder isn't available" : undefined}>
      <span className={`rec-dot${waiting ? " is-waiting" : ""}`} aria-hidden/>
      <span className="rec-label" aria-live="polite">{text.label}</span>
      {text.live && <span className="rec-time" role="timer">{text.time}</span>}
    </div>
    {error && <span className="rec-error" role="alert" title={error}>!</span>}
    {recording && <>
      <button className="rec-icon" aria-label={status?.paused ? "Resume recording" : "Pause recording"} title={status?.paused ? "Resume" : "Pause"} onClick={() => run(invoke("pause_recording", {paused: !status?.paused}))}>{status?.paused ? <Play size={16}/> : <Pause size={16}/>}</button>
      <button className="rec-stop" aria-label="Stop and save recording" title="Stop and save" onClick={() => run(invoke("stop_recording"))}><Square size={12} fill="currentColor"/>Stop</button>
      <span className="rec-sep" aria-hidden/>
      <button className={`rec-icon${status?.systemFailed ? " failed" : ""}`} aria-label="System sound" aria-pressed={sound.systemAudio}
        title={status?.systemFailed ? "System sound stopped. Turn it off and on to try again." : sound.systemAudio ? "System sound is recorded" : "System sound is off"}
        onClick={() => setSound({...sound, systemAudio: !sound.systemAudio})}>{sound.systemAudio ? <Volume2 size={16}/> : <VolumeX size={16}/>}</button>
      <button className={`rec-icon${status?.micFailed ? " failed" : ""}`} aria-label="Microphone" aria-pressed={sound.mic}
        title={status?.micFailed ? "The microphone stopped. Check it in Windows Sound settings." : sound.mic ? "Your microphone is recorded" : "Microphone is off"}
        onClick={() => setSound({...sound, mic: !sound.mic})}>{sound.mic ? <Mic size={16}/> : <MicOff size={16}/>}</button>
      <button className="rec-icon" aria-label="Clicks and keys" aria-pressed={sound.input}
        title={sound.input ? "Clicks and shortcuts are shown in the video (never typed text)" : "Show clicks and shortcuts in the video (never typed text)"}
        onClick={() => setSound({...sound, input: !sound.input})}><MousePointerClick size={16}/></button>
      <span className="rec-sep" aria-hidden/>
      <button className="rec-icon" aria-label="Discard recording" title="Discard" onClick={() => setConfirm(true)}><Trash2 size={16}/></button>
    </>}
    {waiting && <button className="rec-text" onClick={() => run(invoke("discard_recording"))}><X size={14}/>Cancel</button>}
  </div>;
}
