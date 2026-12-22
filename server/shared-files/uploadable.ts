// Which files can be uploaded to Shared files. Nothing here reads the database
// or the request, so the browser can check a file before sending any of it.

export const MAX_UPLOAD_MB = 50;
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;

/** Each type HQ takes, by the extensions its files have. */
const TYPES: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
const TAKEN = new Set(Object.values(TYPES));

/** What the device's file chooser offers. */
export const UPLOAD_ACCEPT = Object.keys(TYPES)
  .map((extension) => `.${extension}`)
  .join(",");

/**
 * The file's type, or null when HQ doesn't take it. A browser on a computer
 * without Office gives no type for Office files, so then the name says.
 */
export function uploadType(name: string, type: string): string | null {
  const given = type.toLowerCase();
  if (given && given !== "application/octet-stream") {
    return TAKEN.has(given) ? given : null;
  }
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  return (extension && TYPES[extension]) || null;
}
