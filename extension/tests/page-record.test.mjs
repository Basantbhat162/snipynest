import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { recordingPage, autoScroll, stopAutoScroll } from '../page-record.mjs';

/** A page in a sandbox, with a clock the test moves one painted frame at a time. */
function page({ height = 3000, panel = null, follows = true } = {}) {
  let now = 0, frames = [];
  const listeners = new Map(), sent = [], styles = [];
  const root = { scrollHeight: height, clientHeight: 800 };
  const window = {
    innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1.25, scrollX: 0, scrollY: 600,
    scrollTo({ top }) { if (follows) this.scrollY = Math.max(0, Math.min(top, root.scrollHeight - this.innerHeight)); },
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type) { listeners.delete(type); },
  };
  const document = {
    scrollingElement: root, documentElement: root,
    head: { append(node) { styles.push(node); node.remove = () => styles.splice(styles.indexOf(node), 1); } },
    createElement: () => ({}),
    querySelectorAll: () => panel ? [panel] : [],
  };
  const context = vm.createContext({
    window, document, performance: { now: () => now },
    requestAnimationFrame: fn => { frames.push(fn); return frames.length; },
    cancelAnimationFrame: () => { frames = []; },
    getComputedStyle: node => ({ overflowY: node.overflowY || 'visible' }),
    setTimeout: () => 1, clearTimeout: () => {},
    chrome: { runtime: { sendMessage: async message => { sent.push(JSON.parse(JSON.stringify(message))); } } },
  });
  const run = (fn, ...args) => vm.runInContext(`(${fn.toString()})`, context)(...JSON.parse(JSON.stringify(args)));
  return {
    run, window, root, sent, styles, listeners,
    frame(ms = 16) { now += ms; const due = frames; frames = []; for (const fn of due) fn(now); },
    run_for(ms) { for (let t = 0; t < ms; t += 16) this.frame(16); },
  };
}

test('the page reports its size and whether it scrolls', () => {
  assert.deepEqual({ ...page().run(recordingPage) }, { width: 1280, height: 800, scale: 1.25, scrollable: true });
  assert.equal(page({ height: 800 }).run(recordingPage).scrollable, false);
  const shell = page({ height: 800, panel: { scrollHeight: 4000, clientHeight: 700, overflowY: 'auto', getBoundingClientRect: () => ({ left: 0, top: 100, right: 1280, bottom: 800 }) } });
  assert.equal(shell.run(recordingPage).scrollable, true);
});

test('auto-scroll starts at the top, scrolls steadily to the bottom, holds, then says it is done', () => {
  const tab = page();
  assert.equal(tab.run(autoScroll, 'token-1', 600, 1000, 800).started, true);
  assert.equal(tab.window.scrollY, 0, 'the recording starts at the top');
  tab.run_for(992);
  assert.equal(tab.window.scrollY, 0, 'the top stays in view for the first second');
  tab.run_for(1008);
  assert.ok(Math.abs(tab.window.scrollY - 600) < 20, `one second of scrolling at 600 px/s moved ${tab.window.scrollY} px`);
  // The page grows as it scrolls (lazy loading): the new end is followed.
  tab.root.scrollHeight = 3400;
  tab.run_for(5000);
  assert.equal(tab.window.scrollY, 2600);
  assert.deepEqual(tab.sent, [{ action: 'auto-scroll-done', token: 'token-1', reason: 'end' }]);
  // The bottom stays on screen until the worker stops the recording, then the page is put back.
  assert.equal(tab.styles.length, 1);
  tab.run(stopAutoScroll, 'token-1');
  assert.equal(tab.window.scrollY, 600);
  assert.equal(tab.styles.length, 0);
  assert.equal(tab.window.__snipynestScroll, undefined);
});

test('the person scrolling or pressing a key stops it, and a page that will not move is given up', () => {
  const tab = page();
  tab.run(autoScroll, 't', 600, 0, 800);
  tab.run_for(500);
  tab.listeners.get('wheel')();
  assert.deepEqual(tab.sent.map(message => message.reason), ['person']);
  const moved = tab.window.scrollY;
  tab.run_for(500);
  assert.equal(tab.window.scrollY, moved, 'nothing scrolls after the person takes over');
  assert.equal(tab.listeners.size, 0);

  const stuck = page({ follows: false });
  stuck.run(autoScroll, 't', 600, 0, 800);
  stuck.run_for(2200);
  assert.deepEqual(stuck.sent.map(message => message.reason), ['stuck']);
});

test('an app shell scrolls its biggest panel, and the old token cannot stop a newer scroll', () => {
  const panel = { scrollHeight: 2000, clientHeight: 700, scrollTop: 150, overflowY: 'auto', getBoundingClientRect: () => ({ left: 0, top: 100, right: 1280, bottom: 800 }) };
  const shell = page({ height: 800, panel });
  shell.run(autoScroll, 'new', 600, 0, 100);
  assert.equal(panel.scrollTop, 0);
  shell.run_for(3000);
  assert.equal(panel.scrollTop, 1300);
  shell.run(stopAutoScroll, 'old');
  assert.ok(shell.window.__snipynestScroll, 'an old token leaves the running scroll alone');
  shell.run(stopAutoScroll, 'new');
  assert.equal(panel.scrollTop, 150);
});
