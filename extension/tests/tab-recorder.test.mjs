import test from 'node:test';
import assert from 'node:assert/strict';
import { createTabRecorder } from '../tab-recorder.mjs';
import { LIMIT_MS } from '../recording-plan.mjs';

/** A browser with a tab stream and a MediaRecorder that hands over one part a call to tick(). */
function browser({ audioTracks = 1, supported = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.640028'], refuse = false } = {}) {
  const log = [];
  let time = 1000;
  const timers = new Map(); let nextTimer = 1;
  const track = kind => ({ kind, stopped: false, listeners: {}, stop() { this.stopped = true; }, addEventListener(type, fn) { this.listeners[type] = fn; }, getSettings: () => ({ width: 1280, height: 720 }) });
  const video = track('video'), audio = Array.from({ length: audioTracks }, () => track('audio'));
  const stream = { getTracks: () => [video, ...audio], getVideoTracks: () => [video], getAudioTracks: () => audio };
  let recorder;
  class FakeRecorder {
    static isTypeSupported(type) { return supported.includes(type); }
    constructor(source, options) { this.source = source; this.options = options; this.state = 'inactive'; recorder = this; log.push(['recorder', options.mimeType, options.videoBitsPerSecond]); }
    start(slice) { this.state = 'recording'; log.push(['start', slice]); }
    pause() { this.state = 'paused'; log.push(['pause']); }
    resume() { this.state = 'recording'; log.push(['resume']); }
    stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['last']) }); setTimeout(() => this.onstop?.(), 0); }
  }
  class FakeAudio { createMediaStreamSource(source) { log.push(['play back', source === stream]); return { connect: () => log.push(['to speakers']) }; } get destination() { return 'speakers'; } close() { log.push(['audio closed']); } }
  const ended = [];
  const recorderUnderTest = createTabRecorder({
    getUserMedia: async constraints => { log.push(['getUserMedia', constraints]); if (refuse) throw new Error('Permission denied'); return stream; },
    MediaRecorder: FakeRecorder, AudioContext: FakeAudio,
    now: () => time,
    setTimer: (fn, ms) => { const id = nextTimer++; timers.set(id, { fn, at: time + ms }); return id; },
    clearTimer: id => timers.delete(id),
    onEnded: reason => ended.push(reason),
  });
  return {
    recorder: recorderUnderTest, log, ended, video, audio, timers,
    advance(ms) { time += ms; for (const [id, timer] of [...timers]) if (timer.at <= time) { timers.delete(id); timer.fn(); } },
    part(text) { recorder.ondataavailable?.({ data: new Blob([text]) }); },
    get media() { return recorder; },
  };
}

test('a tab is recorded as MP4 with its sound played back, in one-second parts', async () => {
  const fake = browser();
  const started = await fake.recorder.start({ streamId: 'stream-1', width: 1920, height: 1080, sound: true });
  assert.deepEqual(started, { extension: 'mp4', sound: true });
  const constraints = fake.log[0][1];
  assert.equal(constraints.video.mandatory.chromeMediaSourceId, 'stream-1');
  assert.equal(constraints.video.mandatory.maxWidth, 1920);
  assert.equal(constraints.audio.mandatory.chromeMediaSource, 'tab');
  assert.deepEqual(fake.log.slice(1), [['recorder', 'video/mp4;codecs=avc1.640028,mp4a.40.2', 6_220_800], ['play back', true], ['to speakers'], ['start', 1000]]);
  fake.part('one'); fake.advance(1000); fake.part('two');
  assert.deepEqual(fake.recorder.status(), { recording: true, paused: false, elapsedMs: 1000, bytes: 6 });
  await assert.rejects(fake.recorder.start({ streamId: 'again', width: 10, height: 10 }), /already running/);
  const result = await fake.recorder.stop();
  assert.equal(await result.blob.text(), 'onetwolast');
  assert.equal(result.blob.type, 'video/mp4');
  assert.deepEqual([result.extension, result.durationMs, result.width, result.height], ['mp4', 1000, 1280, 720]);
  assert.ok(fake.video.stopped && fake.audio[0].stopped, 'the tab stops being shared');
  assert.ok(fake.log.some(entry => entry[0] === 'audio closed'));
  assert.equal(fake.recorder.status().recording, false);
});

test('without sound no sound is asked for, and WebM is used when MP4 is not available', async () => {
  const fake = browser({ audioTracks: 0, supported: ['video/webm;codecs=vp9'] });
  assert.deepEqual(await fake.recorder.start({ streamId: 's', width: 640, height: 360, sound: false }), { extension: 'webm', sound: false });
  assert.equal(fake.log[0][1].audio, false);
  assert.ok(!fake.log.some(entry => entry[0] === 'play back'));
  fake.part('x');
  assert.equal((await fake.recorder.stop()).blob.type, 'video/webm');
});

test('paused time is left out, and the one-hour limit counts recorded time only', async () => {
  const fake = browser();
  await fake.recorder.start({ streamId: 's', width: 640, height: 360, sound: true });
  fake.advance(10_000);
  assert.equal(fake.recorder.pause().paused, true);
  fake.advance(LIMIT_MS);
  assert.deepEqual(fake.ended, [], 'a paused recording never reaches the limit');
  assert.equal(fake.recorder.status().elapsedMs, 10_000);
  fake.recorder.resume();
  fake.advance(LIMIT_MS - 10_001);
  assert.deepEqual(fake.ended, []);
  fake.advance(1);
  assert.deepEqual(fake.ended, ['limit']);
});

test('the tab closing ends the recording, and a refused tab or empty recording is explained', async () => {
  const fake = browser();
  await fake.recorder.start({ streamId: 's', width: 640, height: 360, sound: true });
  fake.video.listeners.ended();
  assert.deepEqual(fake.ended, ['ended']);
  fake.recorder.discard();
  assert.ok(fake.video.stopped);
  assert.equal(fake.recorder.status().recording, false);
  await assert.rejects(fake.recorder.stop(), /Nothing is being recorded/);
  const refused = browser({ refuse: true });
  await assert.rejects(refused.recorder.start({ streamId: 's', width: 10, height: 10, sound: true }), /didn't let SnipyNest record this tab/);
  const none = browser({ supported: [] });
  await assert.rejects(none.recorder.start({ streamId: 's', width: 10, height: 10, sound: true }), /can't make video files/);
  assert.ok(none.video.stopped, 'a stream that can not be recorded is let go');
});
