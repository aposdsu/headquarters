import { describe, expect, it } from "vitest";
import {
  areaInFrame,
  clampCrop,
  MAX_ZOOM,
  moveBy,
  squareInCircle,
  startCrop,
  zoomAround,
} from "../../lib/photo-crop.ts";

const photo = { width: 4000, height: 3000 };
const d = 400;

describe("photo crop", () => {
  it("starts just covering the circle, centred", () => {
    const crop = startCrop(photo);
    expect(squareInCircle(crop, photo, d)).toEqual({
      x: 500,
      y: 0,
      side: 3000,
    });
  });

  it("never moves far enough to show an empty edge", () => {
    const far = moveBy(startCrop(photo), 1e6, -1e6, photo, d);
    const { x, y, side } = squareInCircle(far, photo, d);
    expect(x).toBeGreaterThanOrEqual(0);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(x + side).toBeLessThanOrEqual(photo.width);
    expect(y + side).toBeLessThanOrEqual(photo.height);
  });

  it("zooms between covering the circle and four times that, keeping the edges full", () => {
    const out = zoomAround(startCrop(photo), 0, 0, 0, photo, d);
    expect(out.zoom).toBe(1);
    const corner = zoomAround(startCrop(photo), 99, 200, 200, photo, d);
    expect(corner.zoom).toBe(MAX_ZOOM);
    const { x, y, side } = squareInCircle(corner, photo, d);
    expect(side).toBeCloseTo(3000 / MAX_ZOOM);
    expect(x + side).toBeLessThanOrEqual(photo.width + 1e-9);
    expect(y + side).toBeLessThanOrEqual(photo.height + 1e-9);
  });

  it("keeps the point under the pointer still while zooming", () => {
    const crop = { zoom: 1.5, cx: 2000, cy: 1500 };
    const scale = (d / 3000) * crop.zoom;
    const under = (c: typeof crop, s: number) => c.cx + 100 / s;
    const next = zoomAround(crop, 2.5, 100, 0, photo, d);
    expect(under(next, (d / 3000) * 2.5)).toBeCloseTo(under(crop, scale));
  });

  it("pulls a crop back inside when the circle grows", () => {
    const clamped = clampCrop({ zoom: 1, cx: 0, cy: 0 }, photo, d);
    expect(clamped.cx).toBe(1500);
    expect(clamped.cy).toBe(1500);
  });
});

describe("a 16:9 frame", () => {
  const frame = { width: 400, height: 225 };

  it("starts just covering the frame, centred", () => {
    // 3000 × 2000 is taller than 16:9, so its width fills the frame.
    const tall = { width: 3000, height: 2000 };
    expect(areaInFrame(startCrop(tall), tall, frame)).toEqual({
      x: 0,
      y: 156.25,
      width: 3000,
      height: 1687.5,
    });
  });

  it("keeps the frame inside the photo on each side", () => {
    const wide = { width: 4000, height: 900 };
    const crop = moveBy(startCrop(wide), 10_000, 10_000, wide, frame);
    const area = areaInFrame(crop, wide, frame);
    expect(area.x).toBeCloseTo(0);
    expect(area.y).toBeCloseTo(0);
    expect(area.width).toBeCloseTo(1600);
    expect(area.height).toBeCloseTo(900);
  });
});
