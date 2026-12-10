// Records one tab in the offscreen document: the tab's picture (and sound, if chosen) from a
// tabCapture stream, encoded by the browser's MediaRecorder into 1-second parts kept as Blobs
// (the browser moves large Blobs to disk). The browser APIs are passed in, so tests can run it.
import { pickType, bitRate, LIMIT_MS } from './recording-plan.mjs';

export function createTabRecorder({ getUserMedia, MediaRecorder, AudioContext, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout, onEnded = () => {} }) {
  let state = null;

  const elapsed = () => state ? (state.pausedAt ?? now()) - state.startedAt - state.pausedMs : 0;
  const release = () => {
    if (!state) return;
    clearTimer(state.limit);
    for (const track of state.stream.getTracks()) { try { track.stop(); } catch {} }
    try { state.audio?.close(); } catch {}
  };
  const armLimit = () => {
    clearTimer(state.limit);
    const current = state;
    state.limit = setTimer(() => { if (state === current) onEnded('limit'); }, Math.max(0, LIMIT_MS - elapsed()));
  };

  return {
    async start({ streamId, width, height, sound }) {
      if (state) throw new Error('A recording is already running.');
      const video = { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId, maxWidth: width, maxHeight: height, maxFrameRate: 30 } };
      let stream;
      try { stream = await getUserMedia({ video, audio: sound ? { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } } : false }); }
      catch (error) { throw new Error(`The browser didn't let SnipyNest record this tab (${error?.message || error}). Try again. If it keeps happening, stop other apps or extensions that record or share this tab.`); }
      const withSound = sound && stream.getAudioTracks().length > 0;
      const type = pickType(value => MediaRecorder.isTypeSupported(value), withSound);
      if (!type) {
        for (const track of stream.getTracks()) track.stop();
        throw new Error('This browser can\'t make video files. Update it and try again.');
      }
      let recorder;
      try { recorder = new MediaRecorder(stream, { mimeType: type.mime, videoBitsPerSecond: bitRate(width, height), audioBitsPerSecond: 128_000 }); }
      catch (error) { for (const track of stream.getTracks()) track.stop(); throw new Error(`The recording could not start: ${error?.message || error}`); }
      // Capturing a tab's sound silences it in the tab: play it back so the person still hears it.
      let audio = null;
      if (withSound && AudioContext) {
        try { audio = new AudioContext(); audio.createMediaStreamSource(stream).connect(audio.destination); } catch { audio = null; }
      }
      const current = { stream, recorder, audio, chunks: [], bytes: 0, extension: type.extension, mime: type.mime, width, height, startedAt: now(), pausedAt: null, pausedMs: 0, limit: null };
      state = current;
      recorder.ondataavailable = event => { if (event.data?.size) { current.chunks.push(event.data); current.bytes += event.data.size; } };
      recorder.onerror = () => { if (state === current) onEnded('error'); };
      // The tab closed, or the browser stopped sharing it: what was recorded is saved.
      for (const track of stream.getVideoTracks()) track.addEventListener('ended', () => { if (state === current) onEnded('ended'); });
      recorder.start(1000);
      armLimit();
      return { extension: type.extension, sound: withSound };
    },
    pause() {
      if (!state || state.pausedAt !== null) return this.status();
      state.recorder.pause(); state.pausedAt = now(); clearTimer(state.limit);
      return this.status();
    },
    resume() {
      if (!state || state.pausedAt === null) return this.status();
      state.recorder.resume(); state.pausedMs += now() - state.pausedAt; state.pausedAt = null; armLimit();
      return this.status();
    },
    status() {
      return { recording: Boolean(state), paused: state?.pausedAt != null, elapsedMs: elapsed(), bytes: state?.bytes || 0 };
    },
    /** Ends the recording and returns the whole file. */
    async stop() {
      if (!state) throw new Error('Nothing is being recorded.');
      const current = state;
      const durationMs = elapsed();
      if (current.recorder.state !== 'inactive') {
        await new Promise(resolve => { current.recorder.onstop = resolve; try { current.recorder.stop(); } catch { resolve(); } });
      }
      release(); state = null;
      const blob = new Blob(current.chunks, { type: current.extension === 'webm' ? 'video/webm' : 'video/mp4' });
      if (!blob.size) throw new Error('Nothing was recorded.');
      const settings = current.stream.getVideoTracks()[0]?.getSettings?.() || {};
      return { blob, extension: current.extension, durationMs, width: settings.width || current.width, height: settings.height || current.height };
    },
    discard() {
      if (!state) return;
      const current = state;
      current.recorder.ondataavailable = null;
      try { if (current.recorder.state !== 'inactive') current.recorder.stop(); } catch {}
      release(); state = null;
    },
  };
}
