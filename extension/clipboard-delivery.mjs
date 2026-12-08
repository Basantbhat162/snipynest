// Copying a finished capture inside the captured page, for captures started with a browser
// shortcut (the page has focus there; the offscreen document never does).
// The image reaches the page's isolated extension world in chunks of at most 8 MiB of base64,
// one chrome.scripting call each, so captures up to the 64 MiB budget can be copied. Nothing is
// posted to the page itself. Each function is serialized on its own: keep them self-contained.

/** Base64 characters per chunk (6 MiB of bytes). */
export const CHUNK = 8 * 1024 * 1024;
/** The marker every copy from the extension carries; the desktop app shows its toast for it. */
export const MARKER_TYPE = 'web application/x-snipynest-capture';
export const PDF_TYPE = 'web application/x-snipynest-capture-pdf';

/** Splits base64 text into chunks the page receives one at a time. */
export function chunks(base64, size = CHUNK) {
  const parts = [];
  for (let start = 0; start < base64.length; start += size) parts.push(base64.slice(start, start + size));
  return parts.length ? parts : [''];
}

/** Stores one chunk for the capture `token`. Runs in the page's isolated world. */
export function stageChunk(token, kind, index, part) {
  if (window.__omnicopyCapture?.token !== token || typeof part !== 'string' || part.length > 8 * 1024 * 1024) return false;
  if (window.__snipynestTransfer?.token !== token) window.__snipynestTransfer = { token, png: [], pdf: [] };
  const list = window.__snipynestTransfer[kind];
  if (!Array.isArray(list) || index < 0 || index > 16) return false;
  list[index] = part;
  return true;
}

/** Writes the staged capture once, if the page still has focus. Always drops the staged data. */
export async function copyStaged(token, resultId, pngCount, pdfCount) {
  const transfer = window.__snipynestTransfer;
  try {
    if (window.__omnicopyCapture?.token !== token || transfer?.token !== token || !document.hasFocus()) return false;
    const join = (list, count) => list.length === count && list.every(part => typeof part === 'string') ? list.join('') : null;
    const png = join(transfer.png, pngCount);
    const pdf = pdfCount ? join(transfer.pdf, pdfCount) : '';
    if (!png || pdf === null || png.length + pdf.length > 88 * 1024 * 1024) return false;
    const bytes = text => Uint8Array.from(atob(text), char => char.charCodeAt(0));
    const data = {
      'image/png': new Blob([bytes(png)], { type: 'image/png' }),
      'web application/x-snipynest-capture': new Blob([String(resultId)], { type: 'application/x-snipynest-capture' }),
    };
    if (pdf) data['web application/x-snipynest-capture-pdf'] = new Blob([bytes(pdf)], { type: 'application/x-snipynest-capture-pdf' });
    if (window.__omnicopyCapture?.token !== token || !document.hasFocus()) return false;
    await navigator.clipboard.write([new ClipboardItem(data)]);
    return true;
  } catch { return false; }
  finally { if (window.__snipynestTransfer === transfer) delete window.__snipynestTransfer; }
}

/** The clipboard representations of a capture: PNG, the marker, and the PDF when there is one. */
export function clipboardData(resultId, png, pdf) {
  return {
    'image/png': png,
    [MARKER_TYPE]: new Blob([String(resultId)], { type: MARKER_TYPE.slice(4) }),
    ...(pdf ? { [PDF_TYPE]: new Blob([pdf], { type: PDF_TYPE.slice(4) }) } : {}),
  };
}
