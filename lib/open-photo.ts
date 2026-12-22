// Opening a chosen photo in the browser, ready to crop.

const MAX_BYTES = 20 * 1024 * 1024;
const TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
];
const EXTENSIONS = /\.(jpe?g|png|webp|heic|heif)$/i;
const NOT_A_PHOTO = "Choose a photo: a JPG, PNG, HEIC or WebP file.";

/** What a file input for a photo accepts. */
export const PHOTO_ACCEPT = TYPES.join(",");

/** A decoded photo and a link that shows it. The caller frees both. */
export type OpenedPhoto = { bitmap: ImageBitmap; url: string };

export async function openPhoto(
  file: File,
): Promise<{ ok: true; photo: OpenedPhoto } | { ok: false; problem: string }> {
  if (!TYPES.includes(file.type) && !EXTENSIONS.test(file.name)) {
    return { ok: false, problem: NOT_A_PHOTO };
  }
  if (file.size > MAX_BYTES) {
    const mb = Math.round(file.size / (1024 * 1024));
    return {
      ok: false,
      problem: `That photo is ${mb} MB. Choose one up to 20 MB.`,
    };
  }
  try {
    const bitmap = await createImageBitmap(file);
    return { ok: true, photo: { bitmap, url: URL.createObjectURL(file) } };
  } catch {
    return { ok: false, problem: NOT_A_PHOTO };
  }
}
