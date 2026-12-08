// Functions that run inside the captured page through chrome.scripting.executeScript.
// Each one is serialized on its own, so it must not use anything from this module's scope.
// They return failures as {__captureError} because Chrome does not reliably pass on thrown errors.

/**
 * Prepares the page and returns the capture metrics.
 * mode: visible | full | feed | region (choose a scrolling panel) | area (drag a box) | element.
 * options.engine 'render' unrolls inner scrollers so the browser can render the page in one pass;
 * options.freeze finishes transitions and animations so moving parts are captured complete.
 */
export async function preparePage(token, mode, settleMs, options = {}) {
  try {
    // The worker serializes captures; an old page token can survive its restart.
    window.__omnicopyCapture?.restore?.();
    if (window.__omnicopyCapture) throw new Error('A previous capture is still restoring this page. Reload it and try again.');
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const render = options.engine === 'render';
    const addStyle = text => { const node = document.createElement('style'); node.textContent = text; (document.head || document.documentElement).append(node); return node; };
    const style = document.createElement('style');
    style.textContent = 'html,body,* {scroll-behavior:auto!important;scroll-snap-type:none!important;overflow-anchor:none!important} *,*::before,*::after{caret-color:transparent!important}'
      // Smooth-scroll libraries: a stopped Lenis must still allow programmatic scrolling.
      + ' html.lenis-stopped{overflow:auto!important}'
      // Unrolled scrollers and smooth-scroll wrappers, marked while the capture runs.
      + ' [data-snipynest-unroll]{overflow:visible!important;height:auto!important;max-height:none!important}'
      + ' [data-snipynest-unroll~=fixed]{position:relative!important;inset:auto!important}'
      + ' [data-snipynest-unroll~=moved]{transform:none!important}';
    const state = { token, mode, render, region: null, regionY: 0, x: window.scrollX, y: window.scrollY, style, hidden: new Map(), marked: [], paused: [], notice: '' };
    window.__omnicopyCapture = state;
    state.restore = () => {
      if (window.__omnicopyCapture !== state) return;
      clearTimeout(state.watchdog);
      for (const [node, original] of state.hidden) {
        if (original.value) node.style.setProperty('visibility', original.value, original.priority);
        else node.style.removeProperty('visibility');
      }
      state.cancelSelection?.();
      state.observer?.disconnect();
      state.scrollbars?.remove();
      state.freeze?.remove();
      for (const node of state.marked) { try { node.removeAttribute('data-snipynest-unroll'); } catch {} }
      for (const animation of state.paused) { try { animation.play(); } catch {} }
      try { state.lenis?.start?.(); } catch {}
      if (state.region) state.region.scrollTop = state.regionY;
      window.scrollTo({ left: state.x, top: state.y, behavior: 'instant' });
      state.style.remove(); delete window.__omnicopyCapture;
    };
    state.watchdog = setTimeout(state.restore, 180000);
    state.watchdog.unref?.();
    (document.head || document.documentElement).append(style);
    const mark = (node, kinds) => {
      if (!node?.setAttribute) return;
      const previous = node.getAttribute?.('data-snipynest-unroll');
      node.setAttribute('data-snipynest-unroll', [previous, ...kinds].filter(Boolean).join(' ') || 'yes');
      if (!previous) state.marked.push(node);
    };

    // Finished animations show their end state; endless ones hold still until the page is restored.
    state.settle = () => {
      if (!options.freeze || typeof document.getAnimations !== 'function') return;
      for (const animation of document.getAnimations()) {
        try {
          const end = animation.effect?.getComputedTiming?.().endTime;
          if (Number.isFinite(end) && end < 60_000) animation.finish();
          else if (animation.playState === 'running') { animation.pause(); state.paused.push(animation); }
        } catch {}
      }
    };
    if (options.freeze && mode !== 'visible') state.freeze = addStyle('*,*::before,*::after{transition-duration:0s!important;transition-delay:0s!important;animation-delay:0s!important}');
    try { const lenis = window.lenis || window.__lenis; if (mode !== 'visible' && typeof lenis?.stop === 'function') { lenis.stop(); state.lenis = lenis; } } catch {}

    const pick = kind => new Promise((resolve, reject) => {
      // A full-window layer takes the pointer so the page does not react to the selection.
      const layer = document.createElement('div');
      layer.setAttribute?.('data-snipynest-picker', '');
      layer.style.cssText = 'position:fixed;inset:0;z-index:2147483647;cursor:crosshair;background:transparent';
      const box = document.createElement('div');
      box.style.cssText = 'position:fixed;display:none;outline:2px solid #116b66;background:rgba(17,107,102,.12);pointer-events:none;z-index:2147483647';
      const hint = document.createElement('div');
      hint.textContent = kind === 'area' ? 'Drag over the part you want. Enter captures what you see. Escape cancels.'
        : kind === 'element' ? 'Point at a part of the page, then click. Enter captures the whole page. Escape cancels.'
          : 'Click inside the scrolling panel to capture. Escape cancels.';
      hint.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#1b1b1b;color:#fff;padding:8px 12px;border-radius:8px;font:13px/18px "Segoe UI",system-ui,sans-serif;pointer-events:none;max-width:calc(100% - 24px)';
      const parts = kind === 'region' ? [hint] : [layer, box, hint];
      document.documentElement.append(...parts);
      let start = null, target = null;
      const under = event => {
        layer.style.pointerEvents = 'none';
        const node = document.elementFromPoint?.(event.clientX, event.clientY);
        layer.style.pointerEvents = '';
        return node;
      };
      const show = (x, y, width, height) => Object.assign(box.style, { display: 'block', left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
      const finish = (value, error) => {
        clearTimeout(timer);
        for (const part of parts) part.remove();
        document.removeEventListener('click', choose, true);
        document.removeEventListener('keydown', key, true);
        state.cancelSelection = null;
        error ? reject(new Error(error)) : resolve(value);
      };
      const move = event => {
        if (kind === 'element') {
          let node = under(event);
          if (!node || node === document.documentElement || node === document.body) { box.style.display = 'none'; target = null; return; }
          let b = node.getBoundingClientRect();
          // Tiny inline elements are rarely what people mean: prefer a block that contains them.
          while (node.parentElement && node.parentElement !== document.body && (b.width < 24 || b.height < 24)) { node = node.parentElement; b = node.getBoundingClientRect(); }
          target = node; show(b.left, b.top, b.width, b.height);
        } else if (start) show(Math.min(start.x, event.clientX), Math.min(start.y, event.clientY), Math.abs(event.clientX - start.x), Math.abs(event.clientY - start.y));
      };
      const down = event => { if (kind === 'area' && event.button === 0) { start = { x: event.clientX, y: event.clientY }; layer.setPointerCapture?.(event.pointerId); event.preventDefault(); } };
      const up = event => {
        if (kind === 'area' && start) {
          const x = Math.min(start.x, event.clientX), y = Math.min(start.y, event.clientY), width = Math.abs(event.clientX - start.x), height = Math.abs(event.clientY - start.y);
          start = null;
          if (width < 8 || height < 8) { box.style.display = 'none'; return; }
          finish({ x, y, width, height });
        } else if (kind === 'element' && target) finish(target);
      };
      const choose = event => {
        // The page must not see clicks made while picking an area or element.
        if (kind !== 'region') { if (event.target === layer) { event.preventDefault(); event.stopPropagation(); } return; }
        let node = event.target;
        while (node && node !== document.body) { const css = getComputedStyle(node); if (node.scrollHeight > node.clientHeight + 4 && /auto|scroll/.test(css.overflowY)) break; node = node.parentElement; }
        event.preventDefault(); event.stopPropagation();
        if (!node || node === document.body) { hint.textContent = 'Choose a panel with its own vertical scrollbar, or Escape to cancel.'; return; }
        finish(node);
      };
      const key = event => {
        if (event.key === 'Escape') { event.preventDefault?.(); finish(null, 'Selection cancelled.'); }
        else if (event.key === 'Enter' && kind !== 'region') { event.preventDefault?.(); finish(kind === 'area' ? 'visible' : 'full'); }
      };
      const timer = setTimeout(() => finish(null, 'Selection timed out.'), 60000);
      state.cancelSelection = () => finish(null, 'Selection cancelled.');
      if (kind !== 'region') { layer.addEventListener('pointermove', move); layer.addEventListener('pointerdown', down); layer.addEventListener('pointerup', up); }
      document.addEventListener('click', choose, true); document.addEventListener('keydown', key, true);
    });

    const root = document.documentElement;
    const body = document.body;
    const rootHeight = () => document.scrollingElement?.scrollHeight ?? Math.max(root.scrollHeight, body?.scrollHeight || 0);
    let picked = null;
    if (mode === 'region') {
      state.region = await pick('region');
      state.regionY = state.region.scrollTop;
    } else if (mode === 'area' || mode === 'element') {
      picked = await pick(mode);
      // Enter turns Area into Visible area and Element into Full page.
      if (picked === 'visible' || picked === 'full') { mode = picked; state.mode = mode; picked = null; }
      // Let the browser paint the page without the selection layer.
      await new Promise(resolve => (window.requestAnimationFrame || setTimeout)(() => setTimeout(resolve, 0)));
    }
    // Scrollbars would repeat down the right edge of every frame. They stay visible in Visible area.
    if (mode !== 'visible') state.scrollbars = addStyle('html,body,*{scrollbar-width:none!important}*::-webkit-scrollbar{display:none!important}');

    // A smooth-scroll wrapper (Locomotive, ScrollSmoother) moves content with a transform while the
    // document itself never scrolls. Unroll it so the page scrolls normally during the capture.
    if (mode === 'full' || mode === 'feed') {
      try {
        if (rootHeight() <= window.innerHeight + 4 && typeof document.querySelector === 'function') {
          const box = document.querySelector('[data-scroll-container],#smooth-content,[data-lenis-content]');
          if (box && box.scrollHeight > window.innerHeight * 1.2) {
            mark(box, ['moved']);
            for (let node = box.parentElement; node; node = node.parentElement) mark(node, getComputedStyle(node).position === 'fixed' ? ['fixed'] : []);
            window.scrollTo({ left: 0, top: 0, behavior: 'instant' });
          }
        }
      } catch {}
    }

    // The main inner scroller of an app shell: the largest panel with its own scrollbar.
    if (!state.region && (mode === 'full' || mode === 'feed')) {
      const rootExtent = rootHeight();
      const view = window.innerWidth * window.innerHeight;
      const candidates = [];
      for (const node of document.querySelectorAll('body *')) {
        if (!(node.scrollHeight > node.clientHeight + 4)) continue;
        const css = getComputedStyle(node);
        if (!/auto|scroll/.test(css.overflowY) || css.visibility === 'hidden' || css.display === 'none') continue;
        const bounds = node.getBoundingClientRect();
        const x = bounds.left + node.clientLeft, y = bounds.top + node.clientTop;
        const area = node.clientWidth * node.clientHeight;
        const shown = Math.max(0, Math.min(window.innerWidth, x + node.clientWidth) - Math.max(0, x)) * Math.max(0, Math.min(window.innerHeight, y + node.clientHeight) - Math.max(0, y));
        // A panel may run a little past the window (a 100vh panel under a header); most of it must show.
        if (!area || shown < area * 0.8 || shown < view * 0.3) continue;
        candidates.push({ node, area: shown });
      }
      candidates.sort((a, b) => b.area - a.area);
      if (candidates.length && (rootExtent <= window.innerHeight + 4 || candidates[0].area > view * 0.65)) {
        state.region = candidates[0].node;
        state.regionY = state.region.scrollTop;
      }
    }

    // Lazy content: images that wait for the viewport load now, and a quick pass through the page
    // lets scroll-triggered loaders and reveal effects run before the real capture.
    const loadImages = () => {
      try {
        for (const img of document.querySelectorAll('img')) {
          if (img.tagName !== 'IMG') continue;
          if (img.loading === 'lazy') img.loading = 'eager';
          const placeholder = !img.getAttribute('src') || /^data:/i.test(img.getAttribute('src'));
          const source = img.dataset?.src || img.dataset?.lazySrc || img.dataset?.original;
          if (placeholder && source) img.src = source;
          const set = img.dataset?.srcset || img.dataset?.lazySrcset;
          if (set && !img.getAttribute('srcset')) img.srcset = set;
        }
      } catch {}
    };
    const waitForContent = async limit => {
      const until = Date.now() + limit;
      const pending = [];
      for (const img of document.images || []) {
        if (img.complete || typeof img.decode !== 'function') continue;
        pending.push(img.decode().catch(() => {}));
        if (pending.length >= 80) break;
      }
      if (document.fonts?.ready) pending.push(document.fonts.ready.catch(() => {}));
      if (pending.length) await Promise.race([Promise.all(pending), sleep(Math.max(0, until - Date.now()))]);
    };
    const passThrough = async (getTop, setTop, viewHeight, total) => {
      if (total <= viewHeight * 1.2) return;
      const until = Date.now() + 5000;
      for (let top = viewHeight; top < total && Date.now() < until; top += viewHeight) { setTop(top); await sleep(70); }
      setTop(0); await sleep(80);
    };

    if (render && state.region && mode === 'full') {
      // The browser renders beyond the window only for the document, so the panel and its
      // ancestors grow to their content for the length of the capture.
      for (let node = state.region; node; node = node.parentElement) mark(node, []);
      state.region = null;
    }

    if (mode === 'full' || mode === 'feed') {
      loadImages();
      if (state.region) {
        const panel = state.region;
        await passThrough(() => panel.scrollTop, top => { panel.scrollTop = top; }, panel.clientHeight, Math.min(panel.scrollHeight, panel.clientHeight * (mode === 'feed' ? 5 : 120)));
      } else {
        await passThrough(() => window.scrollY, top => window.scrollTo({ left: 0, top, behavior: 'instant' }), window.innerHeight, Math.min(rootHeight(), window.innerHeight * (mode === 'feed' ? 5 : 120)));
      }
      await waitForContent(2500);
    } else if (mode === 'element') {
      loadImages();
      await waitForContent(1500);
    }
    state.settle();

    const dpr = window.devicePixelRatio || 1;
    const view = { width: window.innerWidth, height: window.innerHeight };
    const docRect = node => { const r = node.getBoundingClientRect(); return { left: r.left + window.scrollX, top: r.top + window.scrollY, width: r.width, height: r.height }; };

    if (render) {
      // One-pass render: the worker asks the browser for tiles of the laid-out page.
      const tile = total => Math.max(1, Math.min(total, Math.floor(8000 / dpr)));
      if (mode === 'element' && picked) {
        const r = docRect(picked);
        const width = Math.max(1, Math.round(r.width)), height = Math.max(1, Math.round(r.height));
        return { engine: 'render', settleMs, scope: 'Element', viewportWidth: width, viewportHeight: tile(height), totalHeight: height, devicePixelRatio: dpr, origin: { x: Math.max(0, Math.round(r.left)), y: Math.max(0, Math.round(r.top)) } };
      }
      window.scrollTo({ left: 0, top: 0, behavior: 'instant' });
      await sleep(50);
      state.settle();
      const width = root.clientWidth || view.width;
      const total = Math.max(view.height, rootHeight());
      const height = mode === 'feed' ? Math.min(total, view.height * 5) : total;
      return { engine: 'render', settleMs, scope: 'Page', viewportWidth: width, viewportHeight: tile(height), totalHeight: height, devicePixelRatio: dpr, origin: { x: 0, y: 0 } };
    }

    const crop = (x, y, width, height) => ({ x, y, width, height, windowWidth: view.width, windowHeight: view.height });
    if (mode === 'area' && picked) {
      const { x, y, width, height } = picked;
      state.regionBounds = { x, y, width, height }; state.fixedView = true;
      return { settleMs, scope: 'Area', viewportWidth: width, viewportHeight: height, totalHeight: height, devicePixelRatio: dpr, region: crop(x, y, width, height) };
    }
    if (mode === 'element' && picked) {
      let r = picked.getBoundingClientRect();
      if (r.height <= view.height && (r.top < 0 || r.bottom > view.height || r.left < 0 || r.right > view.width)) {
        try { picked.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' }); } catch {}
        await sleep(60); state.settle(); r = picked.getBoundingClientRect();
      }
      const left = Math.max(0, r.left), right = Math.min(view.width, r.right);
      if (right - left < 4) throw new Error('Scroll the element into view and try again.');
      if (r.height <= view.height + 1) {
        const top = Math.max(0, r.top), bottom = Math.min(view.height, r.bottom);
        if (bottom - top < 4) throw new Error('Scroll the element into view and try again.');
        state.regionBounds = { x: left, y: top, width: right - left, height: bottom - top }; state.fixedView = true;
        return { settleMs, scope: 'Element', viewportWidth: right - left, viewportHeight: bottom - top, totalHeight: bottom - top, devicePixelRatio: dpr, region: crop(left, top, right - left, bottom - top) };
      }
      // Taller than the window: scroll the document through it and keep its columns.
      const top = r.top + window.scrollY;
      const maxScroll = rootHeight() - view.height;
      if (top > maxScroll + 1) throw new Error('Scroll the element into view and try again.');
      state.clip = { top, height: Math.min(r.height, rootHeight() - top) };
      state.regionBounds = { x: left, y: 0, width: right - left, height: view.height };
      return { settleMs, scope: 'Element', viewportWidth: right - left, viewportHeight: view.height, totalHeight: Math.round(state.clip.height), devicePixelRatio: dpr, region: crop(left, 0, right - left, view.height) };
    }

    if (state.region) {
      const panel = state.region;
      const measure = () => { const b = panel.getBoundingClientRect(); return { x: b.left + panel.clientLeft, y: b.top + panel.clientTop, width: panel.clientWidth, height: panel.clientHeight }; };
      let raw = measure();
      const outside = r => r.x < -2 || r.y < -2 || r.x + r.width > view.width + 2 || r.y + r.height > view.height + 2;
      if (outside(raw) && typeof panel.scrollIntoView === 'function') {
        // Bring the panel into the window first instead of refusing.
        try { panel.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' }); } catch {}
        await sleep(60); raw = measure();
      }
      const x0 = Math.max(0, raw.x), y0 = Math.max(0, raw.y), x1 = Math.min(view.width, raw.x + raw.width), y1 = Math.min(view.height, raw.y + raw.height);
      if (x1 - x0 < 40 || y1 - y0 < 40) throw new Error('Scroll the panel into view and try again.');
      const hiddenTop = y0 - raw.y, hiddenBottom = raw.y + raw.height - y1;
      if (x0 - raw.x > 2 || raw.x + raw.width - x1 > 2 || hiddenTop > 2 || hiddenBottom > 2) state.notice = 'Part of the panel was outside the window, so its edges were trimmed.';
      state.regionRaw = raw;
      state.regionBounds = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
      const content = Math.max(y1 - y0, panel.scrollHeight - hiddenTop - hiddenBottom);
      return { settleMs, scope: 'Scrolling panel', notice: state.notice || undefined, viewportWidth: x1 - x0, viewportHeight: y1 - y0, totalHeight: mode === 'feed' ? Math.min(content, (y1 - y0) * 5) : content, devicePixelRatio: dpr, region: crop(x0, y0, x1 - x0, y1 - y0) };
    }
    const scrollHeight = rootHeight();
    return { settleMs, viewportWidth: view.width, viewportHeight: view.height, totalHeight: mode === 'visible' ? view.height : mode === 'feed' ? Math.min(view.height * 5, Math.max(scrollHeight, view.height)) : Math.max(view.height, scrollHeight), devicePixelRatio: dpr };
  } catch (error) {
    return { __captureError: error instanceof Error ? error.message : 'The page could not complete this capture step.' };
  }
}

/** Scrolls to the next frame for the scroll-and-stitch engine and hides repeated pinned content. */
export async function scrollPage(token, targetY, hide) {
  try {
    const state = window.__omnicopyCapture;
    if (state?.token !== token) throw new Error('The page navigated during capture. Try again on the loaded page.');
    const settle = async () => {
      let previous = NaN, stable = 0;
      for (let sample = 0; sample < 12; sample++) {
        await new Promise(resolve => setTimeout(resolve, 40));
        const actual = state.region ? state.region.scrollTop : window.scrollY;
        stable = Math.abs(actual - previous) < 0.1 ? stable + 1 : 0;
        previous = actual;
        if (stable >= 2) return;
      }
      throw new Error('The page keeps moving. Stop scrolling and try again.');
    };
    // Wait briefly for images now in view to finish loading, instead of a long fixed delay.
    const imagesReady = async () => {
      const view = state.regionBounds || { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
      const pending = [];
      for (const img of document.images || []) {
        if (img.complete || typeof img.decode !== 'function') continue;
        const box = img.getBoundingClientRect();
        if (box.bottom > view.y && box.top < view.y + view.height && box.right > view.x && box.left < view.x + view.width) pending.push(img.decode().catch(() => {}));
        if (pending.length >= 40) break;
      }
      if (pending.length) await Promise.race([Promise.all(pending), new Promise(resolve => setTimeout(resolve, 1200))]);
    };
    const still = state.mode === 'visible' || state.fixedView;
    state.expectedWindow = { width: window.innerWidth, height: window.innerHeight, x: window.scrollX, y: window.scrollY };
    if (state.region) {
      state.region.scrollTop = targetY;
      await settle();
      await imagesReady();
      state.expectedRegionY = state.region.scrollTop;
      const bounds = state.region.getBoundingClientRect(), raw = state.regionRaw;
      if (raw && (Math.abs(bounds.left + state.region.clientLeft - raw.x) > 1 || Math.abs(bounds.top + state.region.clientTop - raw.y) > 1 || state.region.clientWidth !== raw.width || state.region.clientHeight !== raw.height)) throw new Error('The selected panel moved or resized. Try again.');
    } else {
      if (!still) window.scrollTo({ left: state.clip ? window.scrollX : 0, top: state.clip ? state.clip.top + targetY : targetY, behavior: 'instant' });
      await settle();
      if (!still) await imagesReady();
      state.expectedWindow = { width: window.innerWidth, height: window.innerHeight, x: window.scrollX, y: window.scrollY };
    }
    state.settle?.();
    const captureBounds = state.regionBounds || { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
    // Keep pinned content once in the first viewport, then prevent repeated headers.
    // The page is scanned once (including open shadow roots); afterwards only elements that
    // were added, or whose class or style changed, are examined again.
    const candidates = () => {
      const consider = node => {
        if (node?.nodeType !== undefined && node.nodeType !== 1) return;
        const position = getComputedStyle(node).position;
        if (position === 'fixed' || position === 'sticky') state.pinned.add(node);
      };
      const scan = root => {
        for (const node of root.querySelectorAll(root === document ? 'body *' : '*')) { consider(node); if (node.shadowRoot) scan(node.shadowRoot); }
      };
      if (!state.pinned) {
        state.pinned = new Set();
        scan(document);
        if (typeof MutationObserver === 'function') {
          state.changed = new Set();
          state.observer = new MutationObserver(records => {
            for (const record of records) {
              if (record.type === 'attributes') state.changed.add(record.target);
              else for (const node of record.addedNodes) if (node.nodeType === 1) state.changed.add(node);
            }
          });
          state.observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style'] });
        }
      } else if (state.changed?.size) {
        const changed = [...state.changed];
        state.changed.clear();
        if (changed.some(node => node === document.body || node === document.documentElement)) scan(document);
        else for (const node of changed) { if (!node.isConnected) continue; consider(node); scan(node); }
      }
      return state.pinned;
    };
    if (hide && !still) for (const node of candidates()) {
      if (state.hidden.has(node) || (state.region && !state.region.contains?.(node))) continue;
      const computed = getComputedStyle(node);
      const position = computed.position;
      if (position !== 'fixed' && position !== 'sticky') continue;
      // Large pinned scenes/canvases are page content, not repeated navigation.
      const scene = node.getBoundingClientRect();
      if (scene.width * scene.height > captureBounds.width * captureBounds.height * 0.35 || node.tagName === 'CANVAS' || node.tagName === 'VIDEO') continue;
      if (position === 'sticky') {
        const bounds = node.getBoundingClientRect();
        const insetTop = Number.parseFloat(computed.top);
        const insetBottom = Number.parseFloat(computed.bottom);
        const pinnedTop = Number.isFinite(insetTop) && Math.abs(bounds.top - (captureBounds.y + insetTop)) < 2;
        const pinnedBottom = Number.isFinite(insetBottom) && Math.abs(bounds.bottom - (captureBounds.y + captureBounds.height - insetBottom)) < 2;
        if (!pinnedTop && !pinnedBottom) continue;
      }
      state.hidden.set(node, { value: node.style.getPropertyValue('visibility'), priority: node.style.getPropertyPriority('visibility') });
      node.style.setProperty('visibility', 'hidden', 'important');
    }
    if (state.region) return { y: state.region.scrollTop, viewportWidth: captureBounds.width, viewportHeight: captureBounds.height };
    if (state.clip) return { y: window.scrollY - state.clip.top, viewportWidth: captureBounds.width, viewportHeight: captureBounds.height };
    if (state.fixedView) return { y: 0, viewportWidth: captureBounds.width, viewportHeight: captureBounds.height };
    return { y: state.mode === 'visible' ? 0 : window.scrollY, viewportWidth: window.innerWidth, viewportHeight: window.innerHeight };
  } catch (error) {
    return { __captureError: error instanceof Error ? error.message : 'The page could not complete this capture step.' };
  }
}

/** Confirms the page is the one being captured and has not scrolled or resized underneath it. */
export function checkPage(token) {
  try {
    const state = window.__omnicopyCapture;
    if (state?.token !== token) return false;
    const expected = state.expectedWindow;
    if (expected && (window.innerWidth !== expected.width || window.innerHeight !== expected.height || Math.abs(window.scrollX - expected.x) > 1 || Math.abs(window.scrollY - expected.y) > 1)) throw new Error('The page scrolled or resized during capture. Keep the page still and try again.');
    if (state.region && expected) {
      const bounds = state.region.getBoundingClientRect(), r = state.regionRaw;
      if (Math.abs(state.region.scrollTop - state.expectedRegionY) > 1 || (r && (Math.abs(bounds.left + state.region.clientLeft - r.x) > 1 || Math.abs(bounds.top + state.region.clientTop - r.y) > 1 || state.region.clientWidth !== r.width || state.region.clientHeight !== r.height))) throw new Error('The selected panel moved or scrolled during capture. Try again.');
    }
    return true;
  } catch (error) {
    return { __captureError: error instanceof Error ? error.message : 'The page could not complete this capture step.' };
  }
}

export function restorePage(token) {
  const state = window.__omnicopyCapture;
  if (state?.token !== token) return;
  state.restore();
}

export function cancelSelection() { window.__omnicopyCapture?.cancelSelection?.(); }
