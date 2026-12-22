// What HQ accepts as an upload, shared by the browser (which makes images
// small before they leave the phone) and the server (which signs the upload
// link). Images are made small in the browser before they leave the phone.

export type Level = "photo" | "graphic";

export type UploadSettings = {
  photo: { longestSide: number; quality: number };
  graphic: { longestSide: number; quality: number };
  /** No image over this is signed, so nobody can skip the shrinking. */
  imageCapBytes: number;
  documentCapBytes: number;
};

const MB = 1024 * 1024;

/** What uploads use until the system admin saves other values. */
export const UPLOAD_DEFAULTS: UploadSettings = {
  photo: { longestSide: 1600, quality: 80 },
  graphic: { longestSide: 2048, quality: 92 },
  imageCapBytes: 2 * MB,
  documentCapBytes: 10 * MB,
};

/** What the canvas can produce: WebP, or JPEG where it can't (Safari). */
export const IMAGE_TYPES = ["image/webp", "image/jpeg", "image/png"] as const;
// ponytail: PDFs only; Word, Excel and so on join when a screen needs them.
export const DOCUMENT_TYPES = ["application/pdf"] as const;

export const UPLOAD_TYPES = [...IMAGE_TYPES, ...DOCUMENT_TYPES] as const;

export const isImageType = (type: string) =>
  (IMAGE_TYPES as readonly string[]).includes(type);

/** What to choose instead: a field for images only never offers a PDF. */
const choose = (imagesOnly: boolean) =>
  // Without PDF is placeholder copy, not yet worded by the designer.
  imagesOnly ? "Choose a PNG or JPG." : "Choose a PNG, JPG or PDF.";

export const wrongKind = (imagesOnly = false) =>
  `HQ can't use this kind of file. ${choose(imagesOnly)}`;

/**
 * Why a file of this type and size can't be uploaded, in words for the
 * member, or null when it can. Images are checked after they're made small.
 * Names PDFs and videos so the member knows which rule it was (the wording
 * of those two is placeholder copy, not yet worded by the designer).
 */
export function refusal(
  type: string,
  size: number,
  settings: UploadSettings,
  imagesOnly = false,
): string | null {
  const mb = (bytes: number) => `${bytes / MB} MB`;
  if (type.startsWith("video/")) {
    return `HQ can't use videos. ${choose(imagesOnly)}`;
  }
  if (isImageType(type)) {
    return size > settings.imageCapBytes
      ? `This image is over ${mb(settings.imageCapBytes)}. Choose a smaller one.`
      : null;
  }
  if (type === "application/pdf" && !imagesOnly) {
    return size > settings.documentCapBytes
      ? `This PDF is over ${mb(settings.documentCapBytes)}. Choose a smaller one.`
      : null;
  }
  return wrongKind(imagesOnly);
}
