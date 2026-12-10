import { imageGeometry, frameRegion, scaledBand } from './stitch-plan.mjs';
import { screenshotPdf } from './screenshot-pdf.mjs';
import { clipboardData as representations, CHUNK } from './clipboard-delivery.mjs';
import { createTabRecorder } from './tab-recorder.mjs';

const clipboardData = result => representations(result.id, result.blob, result.pdf);
const revokeResult = result => { URL.revokeObjectURL(result.url); if (result.pdfUrl) URL.revokeObjectURL(result.pdfUrl); };
async function base64Blob(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  return btoa(binary);
}

let session;
let processing = false;
let completed;
let expiry;
async function process(action, data) {
  if (processing) throw new Error('Image processing is already in progress.');
  processing = true;
  try {
    if (action === 'result-preview') {
      if (!completed) throw new Error('The image expired. Capture it again.');
      return { url: completed.url, pdfUrl:completed.pdfUrl, width: completed.width, height: completed.height, resultId:completed.id,partial:completed.partial };
    }
    if (action === 'clipboard-chunk') {
      // One base64 chunk of the PNG or PDF, so the page copy can take captures up to 64 MB.
      if (!completed || completed.id !== data?.resultId || completed.partial) throw new Error('No complete capture available.');
      const source = data.kind === 'pdf' ? completed.pdf : completed.blob;
      if (!source) throw new Error('No such part.');
      const bytes = CHUNK / 4 * 3;
      const count = Math.max(1, Math.ceil(source.size / bytes));
      const index = Number(data.index) || 0;
      if (index < 0 || index >= count) throw new Error('No such part.');
      return { count, part: await base64Blob(source.slice(index * bytes, (index + 1) * bytes)) };
    }
    if (action === 'retry-copy') {
      if (!completed) throw new Error('The image expired. Capture it again.');
      await navigator.clipboard.write([new ClipboardItem(clipboardData(completed))]);
      return { copied: true };
    }
    if (action === 'start') {
      if (session?.canvas) session.canvas.width=session.canvas.height=0;
      session = { metrics: data, canvas: null, geometry: null, covered: 0 };
      return {};
    }
    if (action === 'abort') {
      if (session?.canvas) session.canvas.width=session.canvas.height=0;
      session=null;
      return {resultAvailable:Boolean(completed), recording:recordingHeld()};
    }
    if (!session) throw new Error('The capture session expired. Try again.');
    if (action === 'append') {
      if (typeof data?.dataUrl !== 'string' || !data.dataUrl.startsWith('data:image/png;base64,') || data.dataUrl.length > 32_000_000) throw new Error('The captured frame is invalid or too large.');
      const blob = await (await fetch(data.dataUrl)).blob();
      let image = await createImageBitmap(blob);
      // A single full-viewport frame is already the final PNG: keep it and skip re-encoding.
      const single = !session.canvas && !session.metrics.region && session.metrics.totalHeight <= session.metrics.viewportHeight;
      if(session.metrics.region){const r=session.metrics.region; const sx=image.width/r.windowWidth,sy=image.height/r.windowHeight;
        const full=image; try { image=await createImageBitmap(full,Math.round(r.x*sx),Math.round(r.y*sy),Math.round(r.width*sx),Math.round(r.height*sy)); } finally { full.close(); }
      }
      try {
        const geometry = imageGeometry(session.metrics, image);
        if (!session.canvas) {
          const canvas = document.createElement('canvas');
          canvas.width = geometry.width;
          canvas.height = geometry.height;
          session.canvas = canvas;
          session.geometry = geometry;
        } else if (geometry.width !== session.geometry.width || geometry.height !== session.geometry.height) throw new Error('The browser zoom changed during capture. Try again.');
        const region = frameRegion({ y: data.y, ...session.metrics, covered: session.covered, scale: geometry.scale });
        const context = session.canvas.getContext('2d');
        if (!context) throw new Error('The browser could not allocate image memory. Close some tabs and try again.');
        const band = scaledBand(region.destinationY, region.height, geometry.fit);
        context.drawImage(image, 0, region.sourceY, image.width, region.height, 0, band.top, session.canvas.width, band.height);
        session.covered = region.covered;
        session.direct = single && !geometry.fit && region.sourceY === 0 && region.height === image.height ? new Blob([blob], {type:'image/png'}) : null;
        return {};
      } finally { image.close(); }
    }
    if (action === 'finish') {
      const { canvas, geometry, metrics, covered } = session;
      const partial = data?.partial === true;
      if (!canvas || (!partial && covered < metrics.totalHeight)) throw new Error('The image is incomplete. Capture the page again.');
      let output = canvas;
      if (partial) {
        output=document.createElement('canvas');output.width=canvas.width;output.height=Math.min(canvas.height,Math.round(covered*geometry.scale*(geometry.fit ?? 1)));
        if (!output.height) throw new Error('No image was captured.');
        output.getContext('2d').drawImage(canvas,0,0);
      }
      // The PNG and the PDF are encoded at the same time; the browser encodes off this thread.
      const encoding = !partial && session.direct ? Promise.resolve(session.direct) : new Promise((resolve, reject) => output.toBlob(value => value ? resolve(value) : reject(new Error('The browser could not encode this PNG. Zoom out and try again.')), 'image/png'));
      const making = metrics.outputFormat === 'pdf' && !partial ? screenshotPdf(output).then(made => ({ made }), error => ({ error })) : null;
      const blob = await encoding;
      // Some Chromium browsers require focus despite clipboardWrite permission.
      // Preserve the PNG so the popup or focused result tab can finish delivery.
      if (blob.size > 64 * 1024 * 1024) throw new Error('The completed PNG exceeds 64 MB. Capture a smaller area.');
      // A PDF that can't be made (very long pages) never costs the PNG.
      let pdf = null, pdfProblem;
      if (making) {
        const { made, error } = await making;
        if (made) pdf = made;
        else pdfProblem = `PNG copied without a PDF: ${error?.message || 'the PDF could not be made'}`;
      }
      if (blob.size + (pdf?.size || 0) > 64 * 1024 * 1024) throw new Error('The PNG and PDF together exceed 64 MB. Capture a shorter page.');
      const url = URL.createObjectURL(blob);
      clearTimeout(expiry);
      if (completed) revokeResult(completed);
      completed = { id:crypto.randomUUID(), partial, blob, url, pdf, pdfUrl:pdf ? URL.createObjectURL(pdf) : undefined, width: output.width, height: output.height };
      expiry = setTimeout(() => { if (completed) revokeResult(completed); completed = null; }, 5 * 60_000);
      expiry.unref?.();
      canvas.width = canvas.height = 0; output.width=output.height=0; session = null;
      let copied = false, warning;
      try { if (!partial) { await navigator.clipboard.write([new ClipboardItem(clipboardData(completed))]); copied = true; } }
      catch { warning = 'Capture ready. Click the SnipyNest button to copy it.'; }
      return { resultId:completed.id, partial, width: completed.width, height: completed.height, byteSize: blob.size, copied, warning, ...(pdfProblem ? { notice: pdfProblem } : {}), resultAvailable: true };
    }
    throw new Error('Unknown image processing request.');
  } finally { processing = false; }
}

// Tab recording (ADR 0039). It runs beside image work, so it is not behind the processing lock.
const recorder = createTabRecorder({
  getUserMedia: constraints => navigator.mediaDevices.getUserMedia(constraints),
  MediaRecorder: globalThis.MediaRecorder,
  AudioContext: globalThis.AudioContext,
  onEnded: reason => { void chrome.runtime.sendMessage({ action: 'recording-ended', reason }).catch(() => {}); },
});
// The finished file, until the download has it (or ten minutes for Save video).
let recorded = null;
const recordingHeld = () => recorder.status().recording || Boolean(recorded);
function dropRecorded() { if (!recorded) return; clearTimeout(recorded.expiry); URL.revokeObjectURL(recorded.url); recorded = null; }
async function record(action, data) {
  if (action === 'record-start') { dropRecorded(); return recorder.start(data); }
  if (action === 'record-pause') return recorder.pause();
  if (action === 'record-resume') return recorder.resume();
  if (action === 'record-status') return recorder.status();
  if (action === 'record-discard') { recorder.discard(); return {}; }
  if (action === 'record-stop') {
    const result = await recorder.stop();
    dropRecorded();
    recorded = { url: URL.createObjectURL(result.blob), expiry: setTimeout(dropRecorded, 10 * 60_000) };
    return { url: recorded.url, bytes: result.blob.size, extension: result.extension, durationMs: result.durationMs, width: result.width, height: result.height };
  }
  if (action === 'record-release') { dropRecorded(); return {}; }
  if (action === 'idle') return { idle: !completed && !session && !recordingHeld() };
  throw new Error('Unknown recording request.');
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message.target !== 'offscreen') return;
  if (message.action === 'idle' || String(message.action).startsWith('record-')) {
    record(message.action, message.data).then(result => respond({ success: true, ...result })).catch(error => respond({ success: false, error: error.message || String(error) }));
    return true;
  }
  process(message.action, message.data).then(result => respond({ success: true, ...result })).catch(error => respond({ success: false, error: error.message || String(error) }));
  return true;
});
