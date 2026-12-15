// The maths and the canvas work behind cropping a profile photo. The crop is
// a circle of diameter `d` (in screen pixels) over the photo; what's inside
// it is saved. A crop is the photo's zoom (1 is just covering the circle,
// 4 is four times that) and the point of the photo under the circle's centre,
// in the photo's own pixels, so it survives the stage being resized.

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

/** Photo pixels to screen pixels: the photo just covers the circle at zoom 1. */
export const scaleOf = (crop: Crop, photo: Size, d: number) =>
  (d / Math.min(photo.width, photo.height)) * crop.zoom;

/** Keeps the zoom in range and the circle inside the photo, so no edge is empty. */
export function clampCrop(crop: Crop, photo: Size, d: number): Crop {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, crop.zoom));
  const half = d / scaleOf({ ...crop, zoom }, photo, d) / 2;
  const within = (v: number, side: number) =>
    Math.min(side - half, Math.max(half, v));
  return {
    zoom,
    cx: within(crop.cx, photo.width),
    cy: within(crop.cy, photo.height),
  };
}

/** Just covering the circle, centred. */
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
  d: number,
): Crop {
  const scale = scaleOf(crop, photo, d);
  return clampCrop(
    { ...crop, cx: crop.cx - dx / scale, cy: crop.cy - dy / scale },
    photo,
    d,
  );
}

/**
 * Zooms to `zoom` around a point given in screen pixels from the circle's
 * centre, so the part of the photo under that point stays under it.
 */
export function zoomAround(
  crop: Crop,
  zoom: number,
  px: number,
  py: number,
  photo: Size,
  d: number,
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
  const side = d / scaleOf(crop, photo, d);
  return { x: crop.cx - side / 2, y: crop.cy - side / 2, side };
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
  const { x, y, side } = squareInCircle(crop, bitmap, d);
  const canvas = document.createElement("canvas");
  canvas.width = pixels;
  canvas.height = pixels;
  const context = canvas.getContext("2d")!;
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, x, y, side, side, 0, 0, pixels, pixels);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("The canvas made no photo."))),
      "image/jpeg",
      PHOTO_QUALITY,
    ),
  );
}
