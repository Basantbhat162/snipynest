// Browser-independent capture seam; the adapter owns Chrome and document APIs.
export const CAPTURE_LIMITS = Object.freeze({ maxPixels: 32_000_000, maxDimension: 32_767, maxFrames: 120, intervalMs: 550 });

/** The time a capture may take: at least 90 s, and about 1.5 s per screen for long pages. */
export const captureDeadline = (totalHeight, viewportHeight) => Math.max(90_000, Math.ceil(totalHeight / viewportHeight) * 1500);

/** Below this output scale, text stops being readable, so the capture is refused instead. */
export const MIN_OUTPUT_SCALE = 0.5;

/**
 * The output scale (at most 1) that keeps a `width` × `height` pixel image inside the
 * canvas and memory limits. Long or HiDPI pages are scaled down instead of refused.
 */
export function outputFit(width, height) {
  return Math.min(1, CAPTURE_LIMITS.maxDimension / width, CAPTURE_LIMITS.maxDimension / height, Math.sqrt(CAPTURE_LIMITS.maxPixels / (width * height)));
}

export function validateMetrics(metrics) {
  for (const field of ['viewportWidth', 'viewportHeight', 'totalHeight', 'devicePixelRatio']) {
    if (!Number.isFinite(metrics?.[field]) || metrics?.[field] <= 0) throw new Error('The page returned invalid dimensions. Reload it and try again.');
  }
  const width = Math.round(metrics.viewportWidth * metrics.devicePixelRatio);
  const height = Math.round(Math.max(metrics.totalHeight, metrics.viewportHeight) * metrics.devicePixelRatio);
  if (outputFit(width, height) < MIN_OUTPUT_SCALE || Math.ceil(metrics.totalHeight / metrics.viewportHeight) > CAPTURE_LIMITS.maxFrames) {
    throw new Error('This page is too large to capture. Zoom out or capture a smaller page.');
  }
}

export function createCaptureController(adapter) {
  let busy = false;
  let cancelled = false;
  let lastCaptureAt = -Infinity;
  let status = { phase: 'idle', message: 'Ready to capture.' };
  function update(next) {
    status = { ...next, busy };
    adapter.publish(status);
  }
  function checkCancelled() {
    if (cancelled) throw new Error('Capture cancelled.');
  }
  return {
    getStatus: () => ({ ...status, busy }),
    // Cancel always works, also while copying: a stuck step must never block later captures.
    cancel: () => { if (busy) cancelled = true; },
    async capture() {
      if (busy) return { success: false, error: 'A capture is already running. Wait or cancel it first.' };
      busy = true;
      cancelled = false;
      let tab;
      let prepared = false;
      let result;
      const startedAt = adapter.now();
      update({ phase: 'preparing', message: 'Preparing the page…' });
      try {
        tab = await adapter.getTab();
        if (!tab?.id) throw new Error('Open a webpage before capturing.');
        // Cleanup is also attempted when preparation fails after changing the page.
        prepared = true;
        // Where the time goes, for Diagnostics and the speed check: milliseconds per step.
        const timings = { prepare: 0, scroll: 0, settle: 0, check: 0, capture: 0, append: 0, finish: 0 };
        const timed = async (key, run) => { const begun = adapter.now(); try { return await run(); } finally { timings[key] += adapter.now() - begun; } };
        const metrics = await timed('prepare', () => adapter.prepare(tab));
        await adapter.assertActive(tab);
        validateMetrics(metrics);
        const totalHeight = Math.max(metrics.totalHeight, metrics.viewportHeight);
        await adapter.start({ ...metrics, totalHeight });
        const deadline = captureDeadline(totalHeight, metrics.viewportHeight);
        let covered = 0;
        let frameCount = 0;
        while (covered < totalHeight) {
          checkCancelled();
          if(adapter.now()-startedAt>deadline) throw new Error("Capture timed out. Choose Visible area or a shorter section.");
          if (frameCount >= CAPTURE_LIMITS.maxFrames) throw new Error('The page did not finish scrolling. Try a smaller page.');
          const readPosition = async () => {
            const reply = await timed('scroll', () => adapter.scroll(tab, covered, frameCount > 0));
            if (!reply || typeof reply !== 'object') throw new Error('The page did not respond while scrolling. Reload it and try again, or use Visible area.');
            return reply;
          };
          let position = await readPosition();
          for (let retry = 0; retry < 2 && position.y + metrics.viewportHeight <= covered; retry++) {
            checkCancelled();
            await adapter.sleep(250 * (retry + 1));
            position = await readPosition();
          }
          // Browsers can clamp the last offset to a fractional CSS pixel.
          const tolerance = 1 / Math.max(1, metrics.devicePixelRatio);
          if (Math.abs(position.y + metrics.viewportHeight - totalHeight) <= tolerance) {
            position = { ...position, y: Math.max(0, totalHeight - metrics.viewportHeight) };
          }
          if (position.viewportWidth !== metrics.viewportWidth || position.viewportHeight !== metrics.viewportHeight) throw new Error('The browser size changed during capture. Keep the window size unchanged and try again.');
          if (!Number.isFinite(position.y) || position.y < 0 || position.y > covered + 1 || position.y + metrics.viewportHeight <= covered) {
            if (covered > 0 && adapter.finishPartial) {
              const image = await adapter.finishPartial();
              result = {success:true,...image,partial:true,copied:false,capturesCount:frameCount,warning:'Partial capture: the page stopped moving. Save the captured section or choose a scrolling panel.'};
              break;
            }
            throw new Error('The page stopped scrolling before its reported end. Try Visible area, Loaded feed, or Choose scrolling panel.');
          }
          await timed('settle', async () => {
            // The page has already waited for the scroll to stop, images in view and two painted
            // frames; this is only the extra wait asked for with "slow page".
            if (metrics.settleMs > 0) await adapter.sleep(Math.min(1600, metrics.settleMs));
            const waitMs = CAPTURE_LIMITS.intervalMs - (adapter.now() - lastCaptureAt);
            if (waitMs > 0) await adapter.sleep(waitMs);
          });
          checkCancelled();
          await timed('check', () => adapter.assertActive(tab));
          lastCaptureAt = adapter.now();
          const before = adapter.now();
          const dataUrl = await timed('capture', () => adapter.capture(tab, position.y));
          (timings.calls ||= []).push(adapter.now() - before);
          await timed('check', () => adapter.assertActive(tab));
          checkCancelled();
          await timed('append', () => adapter.append(metrics, { y: position.y, dataUrl }));
          covered = Math.min(totalHeight, position.y + metrics.viewportHeight);
          frameCount += 1;
          update({ phase: 'capturing', progress: covered / totalHeight, message: `Capturing page · ${Math.round(covered / totalHeight * 100)}%` });
        }
        checkCancelled();
        update({ phase: 'copying', progress: 1, message: 'Writing PNG to clipboard…' });
        if (!result) {
          const image = await timed('finish', () => adapter.finish());
          result = { success: true, ...image, capturesCount: frameCount, scope:metrics.scope || 'Page', ...(metrics.notice ? { notice: metrics.notice } : {}) };
        }
        result.timings = timings;
      } catch (error) {
        result = { success: false, error: error instanceof Error ? error.message : String(error) };
      } finally {
        if (prepared) {
          try { await adapter.cleanup(tab); }
          catch { if (result?.success) result.warning = 'The image is ready, but the page could not be restored. Reload the page if needed.'; }
        }
        try { await adapter.release(); } catch { /* The document may have been closed already. */ }
        busy = false;
      }
      update(result.success
        ? { phase: 'complete', message: result.copied === false ? 'Image ready. Retry Copy or save PNG.' : `Copied ${result.width} × ${result.height} PNG.`, ...result }
        : { phase: cancelled ? 'cancelled' : 'error', message: result.error });
      return result;
    },
  };
}
