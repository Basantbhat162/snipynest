import test from 'node:test';
import assert from 'node:assert/strict';
import { pickType, captureSize, bitRate, fileName, clock, bytes, LIMIT_MS, WARN_MS, SPEEDS } from '../recording-plan.mjs';

test('MP4 is preferred, WebM is the fallback, and sound decides the codecs', () => {
  const only = list => value => list.includes(value);
  assert.deepEqual(pickType(only(['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/webm']), true), { mime: 'video/mp4;codecs=avc1.640028,mp4a.40.2', extension: 'mp4' });
  assert.deepEqual(pickType(only(['video/mp4;codecs=avc1', 'video/webm']), false), { mime: 'video/mp4;codecs=avc1', extension: 'mp4' });
  assert.deepEqual(pickType(only(['video/webm;codecs=vp9,opus']), true), { mime: 'video/webm;codecs=vp9,opus', extension: 'webm' });
  assert.equal(pickType(() => false, true), null);
  assert.equal(pickType(() => { throw new Error('unsupported'); }, false), null);
});

test('the picture is the tab in device pixels, even, and never larger than 2560 by 1440', () => {
  assert.deepEqual(captureSize(1280, 720, 1.5), { width: 1920, height: 1080 });
  assert.deepEqual(captureSize(1001, 601, 1), { width: 1000, height: 600 });
  assert.deepEqual(captureSize(2560, 1440, 1.5), { width: 2560, height: 1440 });
  assert.deepEqual(captureSize(900, 1600, 2), { width: 1440, height: 2560 });
  assert.deepEqual(captureSize(1600, 1600, 2), { width: 1440, height: 1440 });
  assert.deepEqual(captureSize(0, 0, 1), { width: 2, height: 2 });
});

test('the bit rate follows the picture size within 2 and 12 Mbit/s', () => {
  assert.equal(bitRate(1920, 1080), 6_220_800);
  assert.equal(bitRate(320, 240), 2_000_000);
  assert.equal(bitRate(3840, 2160), 12_000_000);
});

test('files are named by time inside a SnipyNest folder, and times read like a clock', () => {
  const at = new Date(2026, 11, 10, 9, 5, 7);
  assert.equal(fileName(at, 'mp4'), 'SnipyNest/SnipyNest tab 2026-12-10 09-05-07.mp4');
  assert.equal(fileName(at, 'webm', 'scroll'), 'SnipyNest/SnipyNest page 2026-12-10 09-05-07.webm');
  assert.equal(fileName(at, '../evil'), 'SnipyNest/SnipyNest tab 2026-12-10 09-05-07.mp4');
  assert.deepEqual([clock(0), clock(42_900), clock(725_000), clock(LIMIT_MS)], ['0:00', '0:42', '12:05', '1:00:00']);
  assert.deepEqual([bytes(1000), bytes(12.3 * 1024 * 1024), bytes(2.5 * 1024 ** 3)], ['1 KB', '12.3 MB', '2.5 GB']);
  assert.ok(WARN_MS < LIMIT_MS && SPEEDS.slow < SPEEDS.normal && SPEEDS.normal < SPEEDS.fast);
});
