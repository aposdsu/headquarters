// How much of another site a reader takes in, and what it takes it for.

/** For the whole read: every address it's sent on to, and the page itself. */
export const READ_TIMEOUT_MS = 5_000;
export const MAX_REDIRECTS = 3;
/** Some pages are long before their title: YouTube's comes about 830 KB in. */
export const PAGE_MAX_BYTES = 1024 * 1024;
/** Preview images may be bigger than a page's head, but not much. */
export const IMAGE_MAX_BYTES = 2 * 1024 * 1024;

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** Whether a status sends the reader on to its `Location`. */
export function isRedirect(status: number): boolean {
  return REDIRECTS.has(status);
}

/** The media types read as a page. */
export const PAGE_TYPES: readonly string[] = [
  "text/html",
  "application/xhtml+xml",
];

/** A Content-Type header's media type, without its charset; "" when there's none. */
export function mediaType(contentType: string | null | undefined): string {
  return (contentType ?? "").split(";")[0]!.trim().toLowerCase();
}

/**
 * The bytes, up to `max`. What's longer is cut there, or with "refuse" is
 * null: the start of a page is worth reading, half a picture isn't. It stops
 * taking more in as soon as it knows, whatever length the site claimed.
 */
export async function readUpTo(
  chunks: AsyncIterable<Uint8Array>,
  max: number,
  longer: "cut" | "refuse",
): Promise<Uint8Array<ArrayBuffer> | null> {
  const parts: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of chunks) {
    if (total + chunk.length > max) {
      if (longer === "refuse") return null;
      parts.push(chunk.subarray(0, max - total));
      total = max;
      break;
    }
    parts.push(chunk);
    total += chunk.length;
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

export type PictureType = "image/jpeg" | "image/png" | "image/webp";

const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP = [0x57, 0x45, 0x42, 0x50];

/**
 * What a picture is by its first bytes, or null when it isn't a JPEG, PNG or
 * WebP. The site's own word for it isn't enough to keep or show a file on.
 */
export function pictureType(bytes: Uint8Array): PictureType | null {
  const has = (signature: readonly number[], at = 0) =>
    signature.every((byte, i) => bytes[at + i] === byte);
  if (has(JPEG)) return "image/jpeg";
  if (has(PNG)) return "image/png";
  // The four bytes between are the file's length.
  if (has(RIFF) && has(WEBP, 8)) return "image/webp";
  return null;
}
