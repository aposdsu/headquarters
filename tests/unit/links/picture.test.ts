import { expect, it } from "vitest";
import { readPicture } from "@/lib/links/picture.ts";

const be = (n: number, bytes: number) =>
  Array.from({ length: bytes }, (_, i) => (n >>> (8 * (bytes - 1 - i))) & 255);
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = (width: number, height: number) =>
  new Uint8Array([
    ...PNG,
    ...be(13, 4),
    ...[0x49, 0x48, 0x44, 0x52],
    ...be(width, 4),
    ...be(height, 4),
  ]);

it("finds a JPEG's size past its other blocks, a table that looks like one included", () => {
  const bytes = new Uint8Array([
    ...[0xff, 0xd8],
    // Photo details, then a Huffman table, with a filler byte before the frame.
    ...[0xff, 0xe1, ...be(6, 2), 0xff, 0xc0, 1, 2],
    ...[0xff, 0xc4, ...be(4, 2), 9, 9],
    ...[0xff, 0xff, 0xc2, ...be(17, 2), 8, ...be(600, 2), ...be(900, 2)],
  ]);
  expect(readPicture(bytes)).toEqual({
    type: "image/jpeg",
    width: 900,
    height: 600,
  });
});

it("takes nothing that ends before its size, or says it has none", () => {
  for (const bytes of [
    png(10, 10).subarray(0, 20),
    png(0, 10),
    new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]),
    // The picture with no frame before it.
    new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 4, 0, 0, 0, 0, 0, 0]),
    // A block that claims no length, over and over.
    new Uint8Array(4_000).fill(0xff),
    new Uint8Array(),
  ])
    expect(readPicture(bytes)).toBeNull();
});

it("takes no picture that a phone couldn't open, however small its file", () => {
  expect(readPicture(png(30_000, 30_000))).toBeNull();
  expect(readPicture(png(0xffffffff, 0xffffffff))).toBeNull();
  expect(readPicture(png(6_000, 4_000))).toMatchObject({ width: 6_000 });
});
