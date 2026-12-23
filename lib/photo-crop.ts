// The maths and the canvas work behind cropping a photo. The crop is a frame
// `d` (in screen pixels) over the photo: a circle's diameter, or a rectangle's
// size. What's inside it is saved. A crop is the photo's zoom (1 is just
// covering the frame, 4 is four times that) and the point of the photo under
// the frame's centre, in the photo's own pixels, so it survives the stage
// being resized.

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;
/** The zoom buttons move a quarter of the way along the slider. */
export const ZOOM_STEP = (MAX_ZOOM - MIN_ZOOM) / 4;

/** The saved copies' sides: the profile's and Members'. */
export const PHOTO_LARGE = 512;
export const PHOTO_SMALL = 128;
export const PHOTO_QUALITY = 0.92;

export type Crop = { zoom: number; cx: number; cy: number };
export type Size = { width: number; height: number };
/** A circle's diameter, or a rectangle's size, in screen pixels. */
export type Frame = number | Size;

const sizeOf = (d: Frame): Size =>
  typeof d === "number" ? { width: d, height: d } : d;

/** Photo pixels to screen pixels: the photo just covers the frame at zoom 1. */
export function scaleOf(crop: Crop, photo: Size, d: Frame) {
  const { width, height } = sizeOf(d);
  return Math.max(width / photo.width, height / photo.height) * crop.zoom;
}

/** Keeps the zoom in range and the frame inside the photo, so no edge is empty. */
export function clampCrop(crop: Crop, photo: Size, d: Frame): Crop {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, crop.zoom));
  const scale = scaleOf({ ...crop, zoom }, photo, d);
  const { width, height } = sizeOf(d);
  const within = (v: number, side: number, half: number) =>
    Math.min(side - half, Math.max(half, v));
  return {
    zoom,
    cx: within(crop.cx, photo.width, width / scale / 2),
    cy: within(crop.cy, photo.height, height / scale / 2),
  };
}

/** Just covering the frame, centred. */
export const startCrop = (photo: Size): Crop => ({
  zoom: MIN_ZOOM,
  cx: photo.width / 2,
  cy: photo.height / 2,
});

/** Moves the photo by `dx`, `dy` screen pixels. */
export function moveBy(
  crop: Crop,
  dx: number,
  dy: number,
  photo: Size,
  d: Frame,
): Crop {
  const scale = scaleOf(crop, photo, d);
  return clampCrop(
    { ...crop, cx: crop.cx - dx / scale, cy: crop.cy - dy / scale },
    photo,
    d,
  );
}

/**
 * Zooms to `zoom` around a point given in screen pixels from the frame's
 * centre, so the part of the photo under that point stays under it.
 */
export function zoomAround(
  crop: Crop,
  zoom: number,
  px: number,
  py: number,
  photo: Size,
  d: Frame,
): Crop {
  const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
  const before = scaleOf(crop, photo, d);
  const after = scaleOf({ ...crop, zoom: next }, photo, d);
  return clampCrop(
    {
      zoom: next,
      cx: crop.cx + px / before - px / after,
      cy: crop.cy + py / before - py / after,
    },
    photo,
    d,
  );
}

/** The square of the photo, in its own pixels, that's inside the circle. */
export function squareInCircle(crop: Crop, photo: Size, d: number) {
  const { x, y, width: side } = areaInFrame(crop, photo, d);
  return { x, y, side };
}

/** The part of the photo, in its own pixels, that's inside the frame. */
export function areaInFrame(crop: Crop, photo: Size, d: Frame) {
  const scale = scaleOf(crop, photo, d);
  const frame = sizeOf(d);
  const width = frame.width / scale;
  const height = frame.height / scale;
  return { x: crop.cx - width / 2, y: crop.cy - height / 2, width, height };
}

/**
 * The circle's square drawn `pixels` wide as a JPEG at quality 92. Drawing
 * from the photo again for each copy keeps the small one sharp, and a canvas
 * saves no metadata, so a photo's location doesn't survive. Browser only.
 */
export async function renderSquare(
  bitmap: ImageBitmap,
  crop: Crop,
  d: number,
  pixels: number,
): Promise<Blob> {
  return renderFrame(bitmap, crop, d, { width: pixels, height: pixels });
}

/** What's inside the frame drawn at `saved` size, as `renderSquare` does. */
export async function renderFrame(
  bitmap: ImageBitmap,
  crop: Crop,
  d: Frame,
  saved: Size,
): Promise<Blob> {
  const { x, y, width, height } = areaInFrame(crop, bitmap, d);
  const canvas = document.createElement("canvas");
  canvas.width = saved.width;
  canvas.height = saved.height;
  const context = canvas.getContext("2d")!;
  context.imageSmoothingQuality = "high";
  context.drawImage(
    bitmap,
    x,
    y,
    width,
    height,
    0,
    0,
    saved.width,
    saved.height,
  );
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("The canvas made no photo."))),
      "image/jpeg",
      PHOTO_QUALITY,
    ),
  );
}
