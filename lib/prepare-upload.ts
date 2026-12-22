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
  const { longestSide, quality } = settings[level];
  const scale = Math.min(
    1,
    longestSide / Math.max(bitmap.width, bitmap.height),
  );
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  // Safari can't make WebP and silently hands back a PNG instead.
  let blob = await toBlob(canvas, "image/webp", quality / 100);
  if (blob.type !== "image/webp") {
    blob = await toBlob(canvas, "image/jpeg", quality / 100);
  }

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
 * True when the file's start holds an Exif block (JPEG's APP1, PNG's eXIf,
 * WebP's EXIF), where phones put the GPS location. A false alarm only means
 * the image is re-saved.
 */
async function mayHaveExif(file: Blob): Promise<boolean> {
  const head = await file.slice(0, 64 * 1024).arrayBuffer();
  return /exif/i.test(new TextDecoder("latin1").decode(head));
}
