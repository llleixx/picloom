import { expect, test } from "bun:test";
import { fit, layout } from "../web/src/components/viewer/geometry";

const box = { width: 800, height: 600 };
const image = { width: 3200, height: 1600 };

test("fit contains the whole image and native zoom is reachable for extreme sizes", () => {
  for (const size of [
    image,
    { width: 10, height: 10 },
    { width: 80000, height: 100 },
    { width: 200, height: 80000 },
  ]) {
    const frame = layout(box, size, fit);
    expect(frame.width).toBeLessThanOrEqual(box.width);
    expect(frame.height).toBeLessThanOrEqual(box.height);
    expect(layout(box, size, frame.move(1 / frame.scale)).scale).toBeCloseTo(1);
  }
});

test("resizing keeps manual image scale but recomputes fit and comparison zoom", () => {
  const taller = { width: 800, height: 800 };
  const portrait = { width: 1000, height: 1200 };
  const initial = layout(box, portrait, fit, "absolute");
  const native = initial.move(1 / initial.scale);
  const magnified = initial.move(2.5);
  expect(layout(taller, portrait, native).scale).toBe(1);
  expect(layout(taller, portrait, magnified).scale).toBe(1.25);
  expect(layout(taller, portrait, fit).height).toBe(800);
  const linked = layout(box, portrait, fit).move(2);
  expect(layout(taller, portrait, linked).height).toBe(1600);
});

test("wheel zoom keeps the cursor on the same detail across resolutions", () => {
  const view = layout(box, image, fit).move(3, { x: 300, y: -100 });
  for (const size of [image, { width: 800, height: 400 }]) {
    const frame = layout(box, size, view);
    expect(frame.x + 300 / frame.width).toBeCloseTo(0.875);
    expect(frame.y - 100 / frame.height).toBeCloseTo(0.25);
  }
});

test("pinch follows the midpoint, clamps both edges and recenters on fit", () => {
  const view = layout(box, image, fit).move(2, { x: 0, y: 0 }, { x: 80, y: 0 });
  expect(view.x).toBeCloseTo(0.45);
  const edge = layout(box, image, view).move(
    1,
    { x: 0, y: 0 },
    { x: 900, y: -500 },
  );
  expect(edge).toEqual({ x: 0.25, y: 0.625, zoom: 2 });
  expect(layout(box, image, edge).move(0.5)).toEqual(fit);
});

test("linked views center a shorter axis without stretching or changing the shared view", () => {
  const view = { zoom: 2, x: 0.25, y: 0.5 };
  const other = layout(box, { width: 300, height: 1800 }, view);
  expect(other.width).toBe(200);
  expect(other.height).toBe(1200);
  expect(other.x).toBe(0.5);
  expect(layout(box, image, view).x).toBe(0.25);
});
