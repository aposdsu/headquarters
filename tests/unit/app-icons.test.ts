// The installed app's icons (server/app-icons.tsx): each is a PNG of its size, with the monogram or a logo.

import { afterEach, describe, expect, it } from "vitest";
import {
  drawIcon,
  ICONS,
  type IconName,
  logoData,
  monogramSvg,
} from "../../server/app-icons.tsx";
import { resetStorage, setStorage } from "../../server/storage/client.ts";

async function png(response: Response) {
  const b = Buffer.from(await response.arrayBuffer());
  expect(b.subarray(1, 4).toString()).toBe("PNG");
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), bytes: b };
}

describe("drawIcon", () => {
  for (const [name, { size }] of Object.entries(ICONS)) {
    it(`draws ${name} as a ${size}px PNG`, async () => {
      const icon = await png(drawIcon(name as IconName, "#003087", null));
      expect([icon.w, icon.h]).toEqual([size, size]);
    });
  }

  it("fits an uploaded logo instead of the monogram", async () => {
    const logo = (await png(drawIcon("any-192.png", "#FFC72C", null))).bytes;
    const src = `data:image/png;base64,${logo.toString("base64")}`;
    const withLogo = await png(drawIcon("maskable-512.png", "#003087", src));
    const monogram = await png(drawIcon("maskable-512.png", "#003087", null));
    expect([withLogo.w, withLogo.h]).toEqual([512, 512]);
    expect(withLogo.bytes.equals(monogram.bytes)).toBe(false);
  });

  it("caches each icon for good, since its address changes with the look", () => {
    expect(
      drawIcon("favicon-32.png", "#003087", null).headers.get("cache-control"),
    ).toContain("immutable");
  });
});

describe("logoData", () => {
  afterEach(resetStorage);
  /** Storage that answers every request with this. */
  const stored = (answer: () => Response) =>
    setStorage({
      endpoint: "https://storage.example.test",
      bucket: "made-up",
      accessKeyId: "made-up",
      secretAccessKey: "made-up",
      region: "auto",
      fetch: async () => answer(),
    });

  it("draws an icon from the chapter's stored logo", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" width="8" height="8"><rect width="8" height="8" fill="#FF0000"/></svg>`;
    stored(
      () => new Response(svg, { headers: { "content-type": "image/svg+xml" } }),
    );
    const src = await logoData("logos/chapter.svg");
    expect(src).toBe(
      `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`,
    );
    const icon = await png(drawIcon("any-192.png", "#003087", src));
    const blank = await png(
      drawIcon(
        "any-192.png",
        "#003087",
        src.replace(
          /,.*/,
          `,${Buffer.from(svg.replace("#FF0000", "#FFFFFF")).toString("base64")}`,
        ),
      ),
    );
    expect([icon.w, icon.h]).toEqual([192, 192]);
    expect(icon.bytes.equals(blank.bytes)).toBe(false);
  });

  it("says so when the logo's file is missing", async () => {
    stored(() => new Response(null, { status: 404 }));
    await expect(logoData("logos/gone.png")).rejects.toThrow(
      "The logo's file is missing.",
    );
  });
});

describe("monogramSvg", () => {
  it("picks the monogram color that reads on the chapter color", () => {
    expect(monogramSvg("any-512.png", "#003087")).toContain('fill="#FFFFFF"');
    expect(monogramSvg("any-512.png", "#FFC72C")).toContain('fill="#1F2328"');
  });

  it("draws the monochrome icon white on nothing", () => {
    const svg = monogramSvg("monochrome-512.png", "#FFC72C");
    expect(svg).not.toContain("<rect");
    expect(svg).toContain('fill="#FFFFFF"');
  });

  it("rounds the any icon's corners and leaves the maskable one square", () => {
    expect(monogramSvg("any-512.png", "#003087")).toContain('rx="102.4"');
    expect(monogramSvg("maskable-512.png", "#003087")).toContain('rx="0"');
  });
});
