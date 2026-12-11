// The installed app's icons (server/app-icons.tsx, DESIGN.md › Logo mark and
// app icon): each is a PNG of its size, with the monogram or a logo.

import { describe, expect, it } from "vitest";
import {
  drawIcon,
  ICONS,
  type IconName,
  monogramSvg,
} from "../../server/app-icons.tsx";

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
