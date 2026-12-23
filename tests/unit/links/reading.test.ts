import { describe, expect, it } from "vitest";
import {
  IMAGE_MAX_BYTES,
  isRedirect,
  mediaType,
  pictureType,
  readUpTo,
} from "../../../lib/links/reading.ts";

/** Chunks of `size` bytes that never end, counting how many were taken. */
function endless(size: number) {
  const taken = { chunks: 0, closed: false };
  async function* chunks() {
    try {
      for (;;) {
        taken.chunks++;
        yield new Uint8Array(size).fill(taken.chunks);
      }
    } finally {
      taken.closed = true;
    }
  }
  return { taken, chunks: chunks() };
}
async function* of(...chunks: number[][]) {
  for (const chunk of chunks) yield Uint8Array.from(chunk);
}

describe("taking in no more than a limit", () => {
  it("gives everything, in order, when it fits exactly", async () => {
    expect(await readUpTo(of([1, 2], [], [3]), 3, "refuse")).toEqual(
      Uint8Array.of(1, 2, 3),
    );
    expect(await readUpTo(of(), 3, "refuse")).toEqual(new Uint8Array());
  });

  it("cuts a page at the limit", async () => {
    expect(await readUpTo(of([1, 2], [3, 4, 5]), 3, "cut")).toEqual(
      Uint8Array.of(1, 2, 3),
    );
    expect(await readUpTo(of([1, 2], [3]), 2, "cut")).toEqual(
      Uint8Array.of(1, 2),
    );
  });

  it("refuses a picture over 2 MB, and stops taking it in", async () => {
    const { taken, chunks } = endless(1024 * 1024);
    expect(await readUpTo(chunks, IMAGE_MAX_BYTES, "refuse")).toBeNull();
    expect(taken).toEqual({ chunks: 3, closed: true });
  });

  it("stops taking in a page that never ends", async () => {
    const { taken, chunks } = endless(400);
    expect(await readUpTo(chunks, 1_000, "cut")).toHaveLength(1_000);
    expect(taken).toEqual({ chunks: 3, closed: true });
  });

  it("fails when the page does, as when its time runs out", async () => {
    async function* stopped() {
      yield Uint8Array.of(1);
      throw new Error("Out of time.");
    }
    await expect(readUpTo(stopped(), 10, "cut")).rejects.toThrow(
      "Out of time.",
    );
  });
});

describe("what a picture is", () => {
  const bytes = (text: string) =>
    Uint8Array.from(text, (char) => char.charCodeAt(0));

  it("comes from its first bytes", () => {
    expect(pictureType(bytes("\xff\xd8\xff\xe0rest"))).toBe("image/jpeg");
    expect(pictureType(bytes("\x89PNG\r\n\x1a\nrest"))).toBe("image/png");
    expect(pictureType(bytes("RIFF\x24\x00\x00\x00WEBPVP8 "))).toBe(
      "image/webp",
    );
  });

  it.each([
    ["nothing", ""],
    ["a web page", "<!doctype html><title>Not a picture</title>"],
    [
      "an SVG, which can carry script",
      "<svg xmlns='http://www.w3.org/2000/svg'>",
    ],
    ["a GIF", "GIF89a\x01\x00\x01\x00"],
    ["a PDF", "%PDF-1.7"],
    ["a sound in the same wrapper as WebP", "RIFF\x24\x00\x00\x00WAVEfmt "],
    ["a WebP cut short", "RIFF\x24\x00\x00\x00WEB"],
    ["a PNG cut short", "\x89PNG"],
    ["a JPEG that starts late", " \xff\xd8\xff"],
  ])("isn't a picture when it's %s", (_, text) => {
    expect(pictureType(bytes(text))).toBeNull();
  });
});

it("reads a media type without its charset, whatever its case", () => {
  expect(mediaType("Text/HTML; charset=utf-8")).toBe("text/html");
  expect(mediaType(" image/png ")).toBe("image/png");
  expect(mediaType(null)).toBe("");
  expect(mediaType(undefined)).toBe("");
});

it("is sent on by a redirect and by no other answer", () => {
  expect([301, 302, 303, 307, 308].every(isRedirect)).toBe(true);
  expect([200, 204, 300, 304, 305, 404, 500].some(isRedirect)).toBe(false);
});
