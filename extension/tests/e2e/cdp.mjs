// A small Chrome DevTools Protocol client for the real-browser suite. It starts a headless
// Chromium browser with a throwaway profile, and always removes that profile afterwards.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PREFIX = 'snipynest-proto-ext-';

/** Removes profiles that earlier, interrupted runs left behind (older than one hour). */
export function sweepProfiles() {
  for (const name of readdirSync(tmpdir())) {
    if (!name.startsWith(PREFIX)) continue;
    const path = join(tmpdir(), name);
    try { if (Date.now() - statSync(path).mtimeMs > 3_600_000) rmSync(path, { recursive: true, force: true }); } catch {}
  }
}

/** preferences: written to the new profile before the browser starts (the download folder, say). */
export async function launch(browser, extraArgs = [], preferences = null) {
  sweepProfiles();
  const profile = mkdtempSync(join(tmpdir(), PREFIX));
  if (preferences) { mkdirSync(join(profile, 'Default'), { recursive: true }); writeFileSync(join(profile, 'Default', 'Preferences'), JSON.stringify(preferences)); }
  const port = 9300 + Math.floor(Math.random() * 500);
  const proc = spawn(browser, ['--headless=new', '--hide-scrollbars', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows', '--window-size=1280,900', ...extraArgs, 'about:blank'], { stdio: 'ignore' });
  let closed = false;
  const close = async () => {
    if (closed) return; closed = true;
    try { proc.kill(); } catch {}
    await new Promise(resolve => setTimeout(resolve, 800));
    for (let attempt = 0; attempt < 5; attempt++) {
      try { rmSync(profile, { recursive: true, force: true }); break; } catch { await new Promise(resolve => setTimeout(resolve, 500)); }
    }
  };
  process.once('exit', () => { try { proc.kill(); } catch {} });
  let version;
  for (let attempt = 0; attempt < 100 && !version; attempt++) {
    try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch { await new Promise(resolve => setTimeout(resolve, 150)); }
  }
  if (!version) { await close(); throw new Error('The browser did not start its debugging endpoint.'); }
  const socket = new WebSocket(version.webSocketDebuggerUrl);
  if (socket.readyState !== WebSocket.OPEN) await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let id = 0;
  const pending = new Map();
  const listeners = new Set();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id); pending.delete(message.id);
      message.error ? reject(new Error(message.error.message)) : resolve(message.result);
    } else for (const listener of listeners) listener(message);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const messageId = ++id;
    pending.set(messageId, { resolve, reject });
    socket.send(JSON.stringify({ id: messageId, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  const on = listener => { listeners.add(listener); return () => listeners.delete(listener); };
  /** Opens a page target and returns a session bound to it. */
  const page = async url => {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const call = (method, params) => send(method, params, sessionId);
    await call('Page.enable');
    await call('Runtime.enable');
    if (url) await navigate(call, sessionId, url);
    return { targetId, sessionId, call, evaluate: async expression => {
      const reply = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
      return reply.result.value;
    } };
  };
  const navigate = (call, sessionId, url) => new Promise((resolve, reject) => {
    const stop = on(message => { if (message.sessionId === sessionId && message.method === 'Page.loadEventFired') { stop(); resolve(); } });
    call('Page.navigate', { url }).catch(error => { stop(); reject(error); });
  });
  return { send, on, page, close, port, profile };
}
