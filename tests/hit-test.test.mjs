import test from "node:test";
import assert from "node:assert/strict";
import { actionBounds, hitsAction, isMovable, translateAction } from "../src/annotation/hit-test.ts";

const action = (tool, points, extra = {}) => ({ tool, points, color: "#f00", width: 4, ...extra });

test("strokes are hit near the line, shapes anywhere inside", () => {
  const line = action("line", [{ x: 0, y: 0 }, { x: 100, y: 100 }]);
  assert.equal(hitsAction(line, { x: 50, y: 52 }, 3), true);
  assert.equal(hitsAction(line, { x: 80, y: 20 }, 3), false, "a diagonal line does not claim its whole box");
  const pen = action("pen", [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]);
  assert.equal(hitsAction(pen, { x: 11, y: 5 }, 2), true);
  assert.equal(hitsAction(pen, { x: 3, y: 7 }, 2), false);
  const rect = action("rect", [{ x: 10, y: 10 }, { x: 50, y: 40 }]);
  assert.equal(hitsAction(rect, { x: 30, y: 25 }, 0), true);
  assert.equal(hitsAction(rect, { x: 60, y: 25 }, 2), false);
  const step = action("step", [{ x: 100, y: 100 }], { number: 1 });
  assert.equal(hitsAction(step, { x: 110, y: 110 }, 0), true);
});

test("bounds include strokes, label padding and text size", () => {
  assert.deepEqual(actionBounds(action("rect", [{ x: 10, y: 10 }, { x: 50, y: 40 }])), { x: 8, y: 8, width: 44, height: 34 });
  assert.deepEqual(actionBounds(action("redact", [{ x: 10, y: 10 }, { x: 50, y: 40 }])), { x: 10, y: 10, width: 40, height: 30 });
  const label = action("text", [{ x: 0, y: 0 }], { text: "ab\nabcd", background: true });
  assert.deepEqual(actionBounds(label, text => text.length * 10), { x: -6, y: -6, width: 52, height: 62 });
});

test("only real drawings are movable, and moving copies the points", () => {
  assert.equal(isMovable(action("crop", [{ x: 0, y: 0 }])), false);
  assert.equal(isMovable(action("edit", [])), false);
  assert.equal(isMovable(action("rect", [{ x: 0, y: 0 }], { hidden: true })), false);
  const original = action("arrow", [{ x: 1, y: 2 }, { x: 3, y: 4 }]);
  const moved = translateAction(original, 10, -1);
  assert.deepEqual(moved.points, [{ x: 11, y: 1 }, { x: 13, y: 3 }]);
  assert.deepEqual(original.points, [{ x: 1, y: 2 }, { x: 3, y: 4 }], "the original is unchanged");
});
