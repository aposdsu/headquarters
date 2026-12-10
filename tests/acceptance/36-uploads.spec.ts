import { readFile } from "node:fs/promises";
import { test, expect } from "../support/test";
import type { Page } from "@playwright/test";

// Ticket 36, criteria 1, 2, 3 and 5: HQ shrinks an image in the browser with
// the canvas before it leaves the phone. The server-side criteria are in
// 36-uploads.test.ts (Vitest).
//
// The page these tests drive is test-only: /test/uploads (app/test/uploads/
// page.tsx, answers not found unless APP_TEST_PAGES=1, like the other /test
// pages). It needs no sign-in and sends nothing to a server: it only prepares
// the file the way HQ does before asking for an upload link. What it shows:
//   - a heading "Prepare an upload" and a line per level with the settings
//     it reads (the system admin's values, defaults from ADR 0002):
//       "Photo level: longest side <N> px, quality <Q>"
//       "Graphic level: longest side <N> px, quality <Q>"
//   - a file input labelled "Choose a file", a select labelled "Level" with
//     the options "Photo" and "Graphic", and a button "Prepare".
//   - after a good file, a region (role status) with these lines:
//       "Type: image/webp"        the type of the file that would be sent
//       "Size: <bytes> bytes"     its size
//       "Width: <px>"  "Height: <px>"
//       "Original kept: yes" / "Original kept: no"
//     and a link "Download prepared file" whose download is the exact bytes
//     that would be uploaded.
//   - after a refused file, an alert (role alert) saying why: a PDF over
//     10 MB mentions "PDF" and "10 MB"; a video says "video" and that videos
//     can't be uploaded. No region with "Type:" appears.
// The Safari behaviour is made by the tests, not by the page: they replace
// HTMLCanvasElement.toBlob so it records every call (type and quality) in
// window.__toBlobCalls and, in "safari" mode, hands back a PNG when WebP is
// asked for; in "bigger" mode, a result bigger than any original.

declare global {
  interface Window {
    __toBlobCalls: { type: string; quality: number | undefined }[];
    __mode?: "safari" | "bigger";
  }
}

async function spyOnCanvas(page: Page, mode?: "safari" | "bigger") {
  await page.addInitScript((m) => {
    window.__mode = m;
    window.__toBlobCalls = [];
    const original = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (cb, type, quality) {
      window.__toBlobCalls.push({ type: type ?? "image/png", quality });
      if (window.__mode === "safari" && type === "image/webp") {
        return original.call(this, cb, "image/png");
      }
      if (window.__mode === "bigger") {
        const bytes = new Uint8Array(200_000);
        return cb(new Blob([bytes], { type: type ?? "image/png" }));
      }
      return original.call(this, cb, type, quality);
    };
  }, mode);
}

/** Makes an image file in a separate browser page (no spy, no axe). */
async function makeImage(
  browser: import("@playwright/test").Browser,
  kind: "noisy-photo" | "flat-flyer",
): Promise<{
  name: string;
  mimeType: string;
  buffer: Buffer<ArrayBufferLike>;
}> {
  const scratch = await browser.newPage();
  try {
    const dataUrl = await scratch.evaluate((k) => {
      const w = k === "noisy-photo" ? 4000 : 300;
      const h = k === "noisy-photo" ? 3000 : 200;
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d")!;
      if (k === "noisy-photo") {
        const img = ctx.createImageData(w, h);
        for (let i = 0; i < img.data.length; i += 4) {
          img.data[i] = Math.random() * 255;
          img.data[i + 1] = Math.random() * 255;
          img.data[i + 2] = Math.random() * 255;
          img.data[i + 3] = 255;
        }
        ctx.putImageData(img, 0, 0);
        return canvas.toDataURL("image/jpeg", 0.8);
      }
      ctx.fillStyle = "#cc0000";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(20, 20, 100, 60);
      return canvas.toDataURL("image/png");
    }, kind);
    let buffer: Buffer<ArrayBufferLike> = Buffer.from(
      dataUrl.split(",")[1],
      "base64",
    );
    if (kind === "noisy-photo") buffer = withGps(buffer);
    return kind === "noisy-photo"
      ? { name: "IMG_0001.jpg", mimeType: "image/jpeg", buffer }
      : { name: "flyer.png", mimeType: "image/png", buffer };
  } finally {
    await scratch.close();
  }
}

const GPS_MARKER = "GPSLatitude=34.0689N GPSLongitude=118.4452W";

/** Adds an EXIF segment carrying a GPS marker right after a JPEG's start. */
function withGps(jpeg: Buffer): Buffer {
  const payload = Buffer.concat([
    Buffer.from("Exif\0\0"),
    Buffer.from(GPS_MARKER),
  ]);
  const segment = Buffer.alloc(4);
  segment.writeUInt16BE(0xffe1, 0);
  segment.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([
    jpeg.subarray(0, 2),
    segment,
    payload,
    jpeg.subarray(2),
  ]);
}

async function downloadPrepared(page: Page): Promise<Buffer> {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Download prepared file" }).click(),
  ]);
  return readFile(await download.path());
}

async function numberAfter(page: Page, label: RegExp): Promise<number> {
  const text = await page.getByRole("status").innerText();
  const found = text.match(label);
  expect(found, `"${label}" in: ${text}`).not.toBeNull();
  return Number(found![1].replace(/,/g, ""));
}

test("Confirm a 4 MB phone photo with GPS data is sent no longer than the photo level's longest side, at quality 80, with no location data", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(30_000);
  const photo = await makeImage(browser, "noisy-photo");
  expect(photo.buffer.length).toBeGreaterThan(2 * 1024 * 1024);
  expect(photo.buffer.includes(GPS_MARKER)).toBe(true);

  await spyOnCanvas(page);
  await page.goto("/test/uploads");
  const settings = await page.getByText(/Photo level:/).innerText();
  const [, side, quality] = settings.match(
    /longest side ([\d,]+) px, quality (\d+)/,
  )!;
  const longest = Number(side.replace(/,/g, ""));
  expect(quality).toBe("80");
  expect(longest).toBeLessThan(4000);

  await page.getByLabel("Level").selectOption("Photo");
  await page.getByLabel("Choose a file").setInputFiles(photo);
  await page.getByRole("button", { name: "Prepare" }).click();

  const status = page.getByRole("status");
  await expect(status).toContainText("Type: image/webp");
  const width = await numberAfter(page, /Width: ([\d,]+)/);
  const height = await numberAfter(page, /Height: ([\d,]+)/);
  expect(Math.max(width, height)).toBeLessThanOrEqual(longest);
  // Shrunk to the limit, keeping the photo's 4:3 shape.
  expect(Math.max(width, height)).toBeGreaterThanOrEqual(longest - 1);
  expect(Math.abs(width / height - 4 / 3)).toBeLessThan(0.01);
  const size = await numberAfter(page, /Size: ([\d,]+) bytes/);
  expect(size).toBeLessThan(photo.buffer.length);
  await expect(status).toContainText("Original kept: no");

  // Re-saved with the canvas at quality 80.
  const calls = await page.evaluate(() => window.__toBlobCalls);
  expect(calls.at(-1)).toEqual({ type: "image/webp", quality: 0.8 });

  // The bytes that would be sent hold no location data.
  const sent = await downloadPrepared(page);
  expect(sent.length).toBe(size);
  expect(sent.includes(GPS_MARKER)).toBe(false);
  expect(sent.includes("GPSLatitude")).toBe(false);
  expect(sent.includes("Exif\0\0")).toBe(false);
  // No EXIF chunk in the WebP container either (walk the chunks, don't search
  // the pixel data, where any four letters can turn up by chance).
  expect(sent.toString("ascii", 0, 4)).toBe("RIFF");
  expect(sent.toString("ascii", 8, 12)).toBe("WEBP");
  const chunks: string[] = [];
  for (let at = 12; at + 8 <= sent.length;) {
    chunks.push(sent.toString("ascii", at, at + 4));
    at += 8 + sent.readUInt32LE(at + 4) + (sent.readUInt32LE(at + 4) % 2);
  }
  expect(chunks).not.toContain("EXIF");
  await page.screenshot({ path: testInfo.outputPath("photo-prepared.png") });
});

test("Confirm Safari's PNG answer is noticed and JPEG is used instead", async ({
  page,
  browser,
}, testInfo) => {
  const photo = await makeImage(browser, "noisy-photo");
  await spyOnCanvas(page, "safari");
  await page.goto("/test/uploads");
  await page.getByLabel("Level").selectOption("Photo");
  await page.getByLabel("Choose a file").setInputFiles(photo);
  await page.getByRole("button", { name: "Prepare" }).click();

  const status = page.getByRole("status");
  await expect(status).toContainText("Type: image/jpeg");
  await expect(status).not.toContainText("image/png");
  const calls = await page.evaluate(() => window.__toBlobCalls);
  // WebP was tried first, then JPEG at the same quality.
  expect(calls.map((c) => c.type).slice(-2)).toEqual([
    "image/webp",
    "image/jpeg",
  ]);
  expect(calls.at(-1)?.quality).toBe(0.8);

  const sent = await downloadPrepared(page);
  expect([...sent.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  await page.screenshot({ path: testInfo.outputPath("safari-fallback.png") });
});

test("Confirm a small flyer whose re-saved file would be bigger is kept as the original when prepared as a graphic", async ({
  page,
  browser,
}, testInfo) => {
  const flyer = await makeImage(browser, "flat-flyer");
  await spyOnCanvas(page, "bigger");
  await page.goto("/test/uploads");
  const settings = await page.getByText(/Graphic level:/).innerText();
  expect(settings).toMatch(/quality 92/);

  await page.getByLabel("Level").selectOption("Graphic");
  await page.getByLabel("Choose a file").setInputFiles(flyer);
  await page.getByRole("button", { name: "Prepare" }).click();

  const status = page.getByRole("status");
  await expect(status).toContainText("Original kept: yes");
  await expect(status).toContainText("Type: image/png");
  expect(await numberAfter(page, /Size: ([\d,]+) bytes/)).toBe(
    flyer.buffer.length,
  );
  const sent = await downloadPrepared(page);
  expect(sent.equals(flyer.buffer)).toBe(true);
  const calls = await page.evaluate(() => window.__toBlobCalls);
  expect(calls.at(-1)?.quality).toBe(0.92);
  await page.screenshot({ path: testInfo.outputPath("flyer-original.png") });
});

test("Confirm a PDF over 10 MB or a video is refused before uploading, with the reason", async ({
  page,
}, testInfo) => {
  const uploads: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET") uploads.push(`${r.method()} ${r.url()}`);
  });
  await page.goto("/test/uploads");
  const alert = page.getByRole("alert").filter({ hasText: /\S/ });

  await page.getByLabel("Choose a file").setInputFiles({
    name: "handbook.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.alloc(11 * 1024 * 1024, 1),
  });
  await page.getByRole("button", { name: "Prepare" }).click();
  await expect(alert).toContainText("PDF");
  await expect(alert).toContainText("10 MB");
  await page.screenshot({ path: testInfo.outputPath("pdf-refused.png") });

  await page.getByLabel("Choose a file").setInputFiles({
    name: "clip.mp4",
    mimeType: "video/mp4",
    buffer: Buffer.alloc(1024, 1),
  });
  await page.getByRole("button", { name: "Prepare" }).click();
  await expect(alert).toContainText(/video/i);
  await expect(page.getByText("Type:")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("video-refused.png") });

  // Nothing was sent anywhere.
  expect(uploads).toEqual([]);
});
