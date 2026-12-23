// Choosing a photo on Edit profile, for the specs that save one.
import type { Browser, Page } from "@playwright/test";
import { click } from "./shell-helpers";

/** Put into a made photo, to prove that what's saved no longer has it. */
export const GPS_MARKER = "GPSLatitude=34.0689N GPSLongitude=118.4452W";

export type Photo = { name: string; mimeType: string; buffer: Buffer };

/** A JPEG made in a separate browser page: light colours only, so a dark pixel in a crop is an empty edge. */
export async function makePhoto(
  browser: Browser,
  width: number,
  height: number,
  options: { gps?: boolean; name?: string } = {},
): Promise<Photo> {
  const scratch = await browser.newPage();
  try {
    const dataUrl = await scratch.evaluate(
      ([w, h]) => {
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d")!;
        const g = ctx.createLinearGradient(0, 0, w, h);
        g.addColorStop(0, "#ffe680");
        g.addColorStop(1, "#80e6ff");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
        return canvas.toDataURL("image/jpeg", 0.95);
      },
      [width, height],
    );
    let buffer = Buffer.from(dataUrl.split(",")[1]!, "base64");
    if (options.gps) {
      const payload = Buffer.concat([
        Buffer.from("Exif\0\0"),
        Buffer.from(GPS_MARKER),
      ]);
      const segment = Buffer.alloc(4);
      segment.writeUInt16BE(0xffe1, 0);
      segment.writeUInt16BE(payload.length + 2, 2);
      buffer = Buffer.concat([
        buffer.subarray(0, 2),
        segment,
        payload,
        buffer.subarray(2),
      ]);
    }
    return {
      name: options.name ?? "IMG_0001.jpg",
      mimeType: "image/jpeg",
      buffer,
    };
  } finally {
    await scratch.close();
  }
}

export const cropDialog = (page: Page) =>
  page.getByRole("dialog", { name: "Crop your photo" });

/** Presses the photo button and picks the file in the device's chooser. */
export async function choosePhoto(page: Page, label: RegExp, file: Photo) {
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    click(page.getByRole("button", { name: label })),
  ]);
  await chooser.setFiles(file);
}
