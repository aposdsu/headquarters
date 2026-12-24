import { pictureType, type PictureType } from "./reading.ts";

// How big a picture really is, read from its own bytes: a page can say anything
// about its picture's size, and the card takes its shape from it.

export type Picture = { type: PictureType; width: number; height: number };

/**
 * The most a picture may open out to. A small file can hold a huge one, and a
 * phone that opens it runs out of memory.
 */
const PIXELS_MAX = 40_000_000;

/** The size markers of a JPEG: those that start a frame, whatever its kind. */
const isFrame = (marker: number) =>
  marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);

function jpegSize(view: DataView): [number, number] | null {
  let at = 2;
  for (;;) {
    if (view.getUint8(at) !== 0xff) return null;
    const marker = view.getUint8(at + 1);
    // A marker may have more of the same byte in front of it.
    if (marker === 0xff) at += 1;
    else if (isFrame(marker))
      return [view.getUint16(at + 7), view.getUint16(at + 5)];
    // The picture itself, with no frame before it.
    else if (marker === 0xda || marker === 0xd9) return null;
    else at += 2 + view.getUint16(at + 2);
  }
}

function webpSize(view: DataView): [number, number] | null {
  const uint24 = (at: number) =>
    view.getUint16(at, true) | (view.getUint8(at + 2) << 16);
  switch (view.getUint32(12)) {
    // "VP8X", "VP8L" and "VP8 ".
    case 0x56503858:
      return [uint24(24) + 1, uint24(27) + 1];
    case 0x5650384c: {
      const bits = view.getUint32(21, true);
      return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
    }
    case 0x56503820:
      return [
        view.getUint16(26, true) & 0x3fff,
        view.getUint16(28, true) & 0x3fff,
      ];
    default:
      return null;
  }
}

/** What a JPEG, PNG or WebP is and how big, or null for anything else, or one too big to open. */
export function readPicture(bytes: Uint8Array): Picture | null {
  const type = pictureType(bytes);
  if (!type) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let size: [number, number] | null;
  try {
    size =
      type === "image/png"
        ? [view.getUint32(16), view.getUint32(20)]
        : type === "image/jpeg"
          ? jpegSize(view)
          : webpSize(view);
  } catch {
    // It ends before it says.
    return null;
  }
  if (!size) return null;
  const [width, height] = size;
  const pixels = width * height;
  return pixels > 0 && pixels <= PIXELS_MAX ? { type, width, height } : null;
}
