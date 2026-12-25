import {
  isImageType,
  refusal,
  UPLOAD_DEFAULTS,
  wrongKind,
  type Level,
  type UploadSettings,
} from "./uploads.ts";

// Makes an image small in the browser before it's uploaded:
// resized to the level's longest side and re-saved with the canvas, which
// drops hidden details such as a photo's GPS location. Documents are kept as
// they are. Browser only.

export type Prepared =
  | {
      ok: true;
      /** The exact bytes to upload. */
      blob: Blob;
      type: string;
      width?: number;
      height?: number;
      originalKept: boolean;
    }
  | { ok: false; reason: string };

/**
 * Why this browser can't use a file as an image, or null when it can. For
 * asking before the member does more with it; prepareUpload checks again.
 */
export async function notAnImage(file: File): Promise<string | null> {
  if (!file.type.startsWith("image/")) {
    return refusal(file.type, file.size, UPLOAD_DEFAULTS, true);
  }
  try {
    (await createImageBitmap(file)).close();
    return null;
  } catch {
    return wrongKind(true);
  }
}

export async function prepareUpload(
  file: File,
  level: Level,
  settings: UploadSettings,
  { imagesOnly = false }: { imagesOnly?: boolean } = {},
): Promise<Prepared> {
  if (!file.type.startsWith("image/")) {
    const reason = refusal(file.type, file.size, settings, imagesOnly);
    return reason
      ? { ok: false, reason }
      : { ok: true, blob: file, type: file.type, originalKept: true };
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return { ok: false, reason: wrongKind(imagesOnly) };
  }
  const { longestSide } = settings[level];
  const scale = scaleTo(bitmap, longestSide);
  const { blob, width, height } = await draw(bitmap, settings[level]);
  bitmap.close();

  // A small, already-optimised image can come out bigger. Keep the original
  // then, unless it needed shrinking or may carry a location.
  const keep =
    scale === 1 &&
    isImageType(file.type) &&
    blob.size >= file.size &&
    !(await mayHaveExif(file));
  const result = keep
    ? { blob: file as Blob, type: file.type }
    : { blob, type: blob.type };
  const reason = refusal(result.type, result.blob.size, settings, imagesOnly);
  if (reason) return { ok: false, reason };
  return { ok: true, ...result, width, height, originalKept: keep };
}

type Size = { longestSide: number; quality: number };
export type Drawn = { blob: Blob; width: number; height: number };

const scaleTo = ({ width, height }: ImageBitmap, longestSide: number) =>
  Math.min(1, longestSide / Math.max(width, height));

async function draw(
  bitmap: ImageBitmap,
  { longestSide, quality }: Size,
): Promise<Drawn> {
  const scale = scaleTo(bitmap, longestSide);
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, width, height);
  // Safari can't make WebP and silently hands back a PNG instead.
  let blob = await toBlob(canvas, "image/webp", quality / 100);
  if (blob.type !== "image/webp") {
    blob = await toBlob(canvas, "image/jpeg", quality / 100);
  }
  return { blob, width, height };
}

/**
 * An image drawn again in each of these sizes, so nothing that was in the file
 * but its picture is left. It fails on one this browser can't open.
 */
export async function drawCopies(
  file: File,
  sizes: readonly Size[],
): Promise<Drawn[]> {
  const bitmap = await createImageBitmap(file);
  try {
    const drawn: Drawn[] = [];
    for (const size of sizes) drawn.push(await draw(bitmap, size));
    return drawn;
  } finally {
    bitmap.close();
  }
}

function toBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality: number,
): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("The canvas made no image."))),
      type,
      quality,
    ),
  );
}

/**
 * True when the file holds an Exif block, where phones put the GPS location: a
 * JPEG's is at its start, and a WebP's or a PNG's can be after the picture. A
 * false alarm only means the image is re-saved.
 */
async function mayHaveExif(file: Blob): Promise<boolean> {
  return /exif/i.test(
    new TextDecoder("latin1").decode(await file.arrayBuffer()),
  );
}
