// Functions that run inside the recorded page through chrome.scripting.executeScript. Each one is
// serialized on its own, so it must not use anything from this module's scope. Failures come
// back as {__captureError}, like page-capture.mjs.

/** The tab's size, and whether anything on it scrolls (the page, or its biggest panel). */
export function recordingPage() {
  try {
    const root = document.scrollingElement || document.documentElement;
    let scrollable = root.scrollHeight - window.innerHeight > 1;
    if (!scrollable) {
      for (const node of document.querySelectorAll('body *')) {
        if (node.scrollHeight - node.clientHeight > 1 && node.clientHeight > window.innerHeight / 3 && /(auto|scroll|overlay)/.test(getComputedStyle(node).overflowY)) { scrollable = true; break; }
      }
    }
    return { width: window.innerWidth, height: window.innerHeight, scale: window.devicePixelRatio || 1, scrollable };
  } catch (error) { return { __captureError: String(error?.message || error) }; }
}

/**
 * Scrolls the page from the top to the bottom at `speed` CSS pixels a second while it is
 * recorded: first `leadMs` at the top, then down (following a page that grows as it loads),
 * then `holdMs` at the bottom. It tells the worker when it is done ("end"), when the person
 * scrolls, clicks or presses a key ("person") or when the page won't move ("stuck"). The page
 * stays where it ended until stopAutoScroll puts everything back.
 */
export function autoScroll(token, speed, leadMs = 1000, holdMs = 800) {
  try {
    window.__snipynestScroll?.restore?.();
    const root = document.scrollingElement || document.documentElement;
    // The page itself, or the biggest scrolling panel when only a panel scrolls (app shells).
    let target = root;
    if (root.scrollHeight - window.innerHeight <= 1) {
      let best = 0;
      for (const node of document.querySelectorAll('body *')) {
        if (node.scrollHeight - node.clientHeight <= 1 || !/(auto|scroll|overlay)/.test(getComputedStyle(node).overflowY)) continue;
        const box = node.getBoundingClientRect();
        const area = Math.max(0, Math.min(box.right, window.innerWidth) - Math.max(box.left, 0)) * Math.max(0, Math.min(box.bottom, window.innerHeight) - Math.max(box.top, 0));
        if (area > best) { best = area; target = node; }
      }
    }
    const isRoot = target === root;
    const read = () => isRoot ? window.scrollY : target.scrollTop;
    const write = y => { if (isRoot) window.scrollTo({ left: window.scrollX, top: y, behavior: 'instant' }); else target.scrollTop = y; };
    const bottom = () => Math.max(0, isRoot ? root.scrollHeight - window.innerHeight : target.scrollHeight - target.clientHeight);
    const style = document.createElement('style');
    // Smooth scrolling and snapping would fight the steady scroll; a stopped Lenis must still scroll.
    style.textContent = 'html,body,*{scroll-behavior:auto!important;scroll-snap-type:none!important} html.lenis-stopped{overflow:auto!important}';
    (document.head || document.documentElement).append(style);
    const state = { token, x: window.scrollX, y: window.scrollY, top: isRoot ? 0 : target.scrollTop, target, isRoot, style, done: false, frame: 0 };
    try { const lenis = window.lenis || window.__lenis; if (typeof lenis?.stop === 'function') { lenis.stop(); state.lenis = lenis; } } catch {}
    const events = ['wheel', 'keydown', 'pointerdown', 'touchstart'];
    const person = () => finish('person');
    const finish = reason => {
      if (state.done) return;
      state.done = true;
      cancelAnimationFrame(state.frame);
      for (const type of events) window.removeEventListener(type, person, true);
      try { chrome.runtime.sendMessage({ action: 'auto-scroll-done', token, reason }).catch?.(() => {}); } catch {}
    };
    state.finish = finish;
    state.restore = () => {
      if (window.__snipynestScroll !== state) return;
      state.done = true;
      cancelAnimationFrame(state.frame);
      clearTimeout(state.watchdog);
      for (const type of events) window.removeEventListener(type, person, true);
      try { state.lenis?.start?.(); } catch {}
      try { if (!state.isRoot) state.target.scrollTop = state.top; } catch {}
      window.scrollTo({ left: state.x, top: state.y, behavior: 'instant' });
      try { state.style.remove(); } catch {}
      delete window.__snipynestScroll;
    };
    // Put back by itself if the extension never answers (a recording lasts at most an hour).
    state.watchdog = setTimeout(state.restore, 65 * 60_000);
    window.__snipynestScroll = state;
    for (const type of events) window.addEventListener(type, person, { capture: true, passive: true });
    write(0);
    const startAt = performance.now() + leadMs;
    let position = 0, last = null, heldSince = null, moved = { at: read(), time: startAt };
    const step = time => {
      if (state.done) return;
      if (time < startAt) { state.frame = requestAnimationFrame(step); return; }
      const elapsed = last === null ? 0 : Math.min(100, time - last);
      last = time;
      const end = bottom();
      if (position < end) {
        heldSince = null;
        position = Math.min(end, position + speed * elapsed / 1000);
        write(position);
        // A page that keeps its own scroll position (or snaps back) is followed, and given up on
        // if it doesn't move for two seconds.
        const actual = read();
        if (Math.abs(actual - moved.at) > 1) moved = { at: actual, time };
        else if (time - moved.time > 2000) { finish('stuck'); return; }
        if (Math.abs(actual - position) > 40) position = actual;
      } else {
        heldSince ??= time;
        moved = { at: read(), time };
        if (time - heldSince >= holdMs) { finish('end'); return; }
      }
      state.frame = requestAnimationFrame(step);
    };
    state.frame = requestAnimationFrame(step);
    return { started: true };
  } catch (error) { return { __captureError: String(error?.message || error) }; }
}

/** Stops the scrolling and puts the page back where the person left it. */
export function stopAutoScroll(token) {
  const state = window.__snipynestScroll;
  if (state && (state.token === token || !token)) state.restore();
  return true;
}
