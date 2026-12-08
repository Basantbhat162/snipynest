import test from "node:test";
import assert from "node:assert/strict";
import { AnnotationDocument, pixelateGrid } from "../src/annotation/document.ts";

// A small pixel canvas adapter keeps the document seam testable without a GPU.
class PixelCanvas {
  #width = 0;
  #height = 0;
  pixels = [];
  get width() {
    return this.#width;
  }
  set width(value) {
    this.#width = value;
    this.reset();
  }
  get height() {
    return this.#height;
  }
  set height(value) {
    this.#height = value;
    this.reset();
  }
  reset() {
    this.pixels = Array(this.#width * this.#height).fill("clear");
  }
  getContext() {
    const canvas = this;
    return {
      canvas,
      fillStyle: "",
      save() {},
      restore() {},
      drawImage(source) {
        canvas.pixels = [...source.pixels];
      },
      fillRect(x, y, width, height) {
        for (let row = y; row < y + height; row++)
          for (let column = x; column < x + width; column++)
            canvas.pixels[row * canvas.width + column] = this.fillStyle;
      },
      getImageData(x, y, width, height) {
        const pixels = [];
        for (let row = y; row < y + height; row++)
          pixels.push(
            ...canvas.pixels.slice(
              row * canvas.width + x,
              row * canvas.width + x + width,
            ),
          );
        return { pixels, width, height };
      },
      putImageData(data) {
        canvas.pixels = [...data.pixels];
      },
    };
  }
  toDataURL() {
    return JSON.stringify({
      width: this.width,
      height: this.height,
      pixels: this.pixels,
    });
  }
}
globalThis.document = { createElement: () => new PixelCanvas() };
const image = () => ({
  naturalWidth: 4,
  naturalHeight: 3,
  pixels: Array.from({ length: 12 }, (_, index) => `p${index}`),
});
const crop = {
  tool: "crop",
  crop: { x: 1, y: 1, width: 2, height: 2 },
  points: [],
  color: "#fff",
  width: 2,
};
const redact = {
  tool: "redact",
  points: [
    { x: 1, y: 1 },
    { x: 3, y: 3 },
  ],
  color: "#f00",
  width: 2,
};

test("area capture defers the undo baseline allocation while retaining exact copy, markup and undo pixels", () => {
  const allocated=[];
  const previous=globalThis.document;
  globalThis.document={createElement:()=>{const canvas=new PixelCanvas();allocated.push(canvas);return canvas;}};
  try {
    const editor=new AnnotationDocument(image(),true);
    assert.equal(allocated.filter(canvas=>canvas.width>0).length,1);
    assert.equal(editor.hasEdits,false);
    assert.deepEqual(JSON.parse(editor.exportPng(crop.crop)).pixels,["p5","p6","p9","p10"]);
    editor.commit(redact);
    assert.equal(editor.hasEdits,true);
    editor.undo();
    assert.deepEqual(JSON.parse(editor.exportPng()).pixels,image().pixels);
    editor.dispose();
    assert.ok(allocated.every(canvas=>canvas.width===0&&canvas.height===0));
  } finally {globalThis.document=previous;}
});

test("crop exports only source pixels at original resolution and undo restores dimensions", () => {
  const editor = new AnnotationDocument(image());
  editor.commit(crop);
  assert.deepEqual(JSON.parse(editor.exportPng()), {
    width: 2,
    height: 2,
    pixels: ["p5", "p6", "p9", "p10"],
  });
  editor.undo();
  assert.deepEqual(JSON.parse(editor.exportPng()), {
    width: 4,
    height: 3,
    pixels: image().pixels,
  });
});
test("redaction is fully opaque in exported pixels and survives crop replay", () => {
  const editor = new AnnotationDocument(image());
  editor.commit(redact);
  editor.commit(crop);
  assert.deepEqual(
    JSON.parse(editor.exportPng()).pixels,
    Array(4).fill("#111111"),
  );
  editor.undo();
  assert.equal(editor.canvas.width, 4);
  assert.equal(JSON.parse(editor.exportPng()).pixels[5], "#111111");
  editor.undo();
  assert.deepEqual(JSON.parse(editor.exportPng()).pixels, image().pixels);
});
test("baked operations remain visible after exhausting the bounded undo list", () => {
  const editor = new AnnotationDocument(image());
  editor.commit(redact);
  for (let index = 0; index < 256; index++)
    editor.commit({
      ...redact,
      points: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
    });
  for (let index = 0; index < 256; index++) editor.undo();
  assert.equal(editor.canUndo, false);
  assert.equal(JSON.parse(editor.exportPng()).pixels[0], "p0");
  assert.equal(JSON.parse(editor.exportPng()).pixels[5], "#111111");
  editor.dispose();
  assert.equal(editor.canvas.width, 0);
});
test("oversized originals fail explicitly rather than creating unbounded canvases", () => {
  assert.throws(
    () => new AnnotationDocument({ naturalWidth: 10000, naturalHeight: 10000 }),
    /40 megapixel/,
  );
  assert.throws(
    () => new AnnotationDocument({ naturalWidth: 100, naturalHeight: 40000 }),
    /32,767 pixel/,
  );
});

test("redo restores crop exactly and a new edit clears redo", () => {
  const editor = new AnnotationDocument(image());
  editor.commit(crop); const expected = editor.exportPng();
  editor.undo(); assert.equal(editor.canRedo, true);
  editor.redo(); assert.equal(editor.exportPng(), expected);
  editor.undo(); editor.commit(redact); assert.equal(editor.canRedo, false);
});

test("quick crop export leaves the document and undo history unchanged", () => {
  const editor = new AnnotationDocument(image());
  const original = editor.exportPng();
  assert.deepEqual(JSON.parse(editor.exportPng(crop.crop)), {
    width: 2, height: 2, pixels: ["p5", "p6", "p9", "p10"],
  });
  assert.equal(editor.exportPng(), original);
  assert.equal(editor.canUndo, false);
  assert.throws(() => editor.exportPng({x: 3, y: 0, width: 2, height: 1}), /crop/i);
});

test("pixelate covers whole image pixels inside the image with blocks that grow with the stroke", () => {
  assert.deepEqual(pixelateGrid({ x: -5.5, y: 2.2, width: 40, height: 20.1 }, 4, 30, 100), {
    x: 0, y: 2, width: 30, height: 21, block: 12, columns: 3, rows: 2,
  });
  assert.equal(pixelateGrid({ x: 1, y: 1, width: 2, height: 2 }, 2, 100, 100).block, 6, "blocks never get smaller than 6 pixels");
  assert.equal(pixelateGrid({ x: 120, y: 0, width: 10, height: 10 }, 2, 100, 100), null, "an area outside the image draws nothing");
  assert.equal(pixelateGrid({ x: 5, y: 5, width: 0, height: 10 }, 2, 100, 100), null);
});

test("label text sits on a filled box in the markup colour with readable text", async () => {
  const { drawAnnotation, readableTextColor } = await import("../src/annotation/document.ts");
  assert.equal(readableTextColor("#ffffff"), "#111111");
  assert.equal(readableTextColor("#f59e0b"), "#111111");
  assert.equal(readableTextColor("#3b82f6"), "#111111");
  assert.equal(readableTextColor("#1e3a8a"), "#ffffff");
  assert.equal(readableTextColor("#111111"), "#ffffff");
  const calls = [];
  const ctx = {
    fillStyle: "", save() {}, restore() {}, beginPath() {},
    measureText: text => ({ width: text.length * 10 }),
    roundRect: (...args) => calls.push(["box", ...args]),
    fill() { calls.push(["fill", this.fillStyle]); },
    fillText(text, x, y) { calls.push(["text", text, x, y, this.fillStyle]); },
  };
  const action = { tool: "text", points: [{ x: 50, y: 40 }], color: "#1e3a8a", width: 4, text: "Hi\nthere", background: true };
  drawAnnotation(ctx, action);
  // 20 px type: 6 px padding, two 25 px lines, the widest line is 50 px.
  assert.deepEqual(calls, [
    ["box", 44, 34, 62, 62, 6],
    ["fill", "#1e3a8a"],
    ["text", "Hi", 50, 40, "#ffffff"],
    ["text", "there", 50, 65, "#ffffff"],
  ]);
  calls.length = 0;
  drawAnnotation(ctx, { ...action, background: false });
  assert.deepEqual(calls.map(call => call[0]), ["text", "text"], "plain text draws no box");
});

test("Select moves, restyles and deletes an annotation as undoable steps", () => {
  const editor = new AnnotationDocument(image());
  const box = { tool: "redact", points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], color: "#f00", width: 2 };
  editor.commit(box);
  const pixels = () => JSON.parse(editor.exportPng()).pixels;
  assert.equal(pixels()[0], "#111111");
  assert.equal(editor.hitTest({ x: 0.5, y: 0.5 }, 0), 0);
  assert.equal(editor.hitTest({ x: 3.5, y: 2.5 }, 0), null, "empty image areas select nothing");
  const moved = { ...box, points: [{ x: 2, y: 1 }, { x: 3, y: 2 }] };
  assert.equal(editor.replace(0, moved), 0);
  assert.equal(pixels()[0], "p0", "the old place shows the image again");
  assert.equal(pixels()[1 * 4 + 2], "#111111", "the block is drawn at its new place");
  editor.undo();
  assert.equal(pixels()[0], "#111111");
  assert.equal(pixels()[1 * 4 + 2], "p6");
  editor.redo();
  assert.equal(pixels()[0], "p0");
  assert.equal(editor.replace(0, null), null);
  assert.deepEqual(pixels(), image().pixels, "deleting removes the block");
  assert.equal(editor.hitTest({ x: 2.5, y: 1.5 }, 0), null, "a deleted annotation cannot be selected");
  editor.undo();
  assert.equal(pixels()[1 * 4 + 2], "#111111", "undo brings a deleted annotation back");
});

test("annotations before a crop cannot be selected, and dragging hides only the original", () => {
  const editor = new AnnotationDocument(image());
  editor.commit({ tool: "redact", points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], color: "#f00", width: 2 });
  editor.commit({ tool: "crop", crop: { x: 0, y: 0, width: 3, height: 3 }, points: [], color: "#fff", width: 2 });
  assert.equal(editor.hitTest({ x: 0.5, y: 0.5 }, 0), null);
  editor.commit({ tool: "redact", points: [{ x: 2, y: 2 }, { x: 3, y: 3 }], color: "#f00", width: 2 });
  assert.equal(editor.hitTest({ x: 2.5, y: 2.5 }, 0), 2);
  editor.previewWithout(2);
  assert.equal(JSON.parse(editor.exportPng()).pixels[8], "p10");
  editor.previewWithout(null);
  assert.equal(JSON.parse(editor.exportPng()).pixels[8], "#111111");
});

test("drafts encode the baseline once until it changes, and async export matches the sync export", async () => {
  const editor = new AnnotationDocument(image());
  let encodes = 0;
  const original = PixelCanvas.prototype.toDataURL;
  PixelCanvas.prototype.toDataURL = function (...args) { encodes++; return original.apply(this, args); };
  try {
    editor.commit(redact);
    const first = await editor.snapshotAsync();
    const second = await editor.snapshotAsync();
    assert.equal(encodes, 1, "an unchanged baseline is not encoded again");
    assert.equal(second.baseline, first.baseline);
    assert.notEqual(second.actions, first.actions, "each snapshot owns its action list");
    assert.equal(await editor.exportPngAsync(crop.crop), editor.exportPng(crop.crop));
  } finally { PixelCanvas.prototype.toDataURL = original; }
});
