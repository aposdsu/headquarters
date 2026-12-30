// The installed app's icons (server/app-icons.tsx): each is a PNG of its size, with the letter mark or a logo.

import { inflateSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  drawIcon,
  ICONS,
  type IconName,
  logoData,
  letterStyle,
} from "../../server/app-icons.tsx";
import { resetStorage, setStorage } from "../../server/storage/client.ts";

async function png(response: Response) {
  const b = Buffer.from(await response.arrayBuffer());
  expect(b.subarray(1, 4).toString()).toBe("PNG");
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), bytes: b };
}

/** The color halfway along a PNG's top edge, one pixel in, as #RRGGBB. */
function topEdge(bytes: Buffer): string {
  const width = bytes.readUInt32BE(16);
  const data: Buffer[] = [];
  for (let at = 8; at < bytes.length; at += 12 + bytes.readUInt32BE(at)) {
    if (bytes.toString("latin1", at + 4, at + 8) === "IDAT")
      data.push(bytes.subarray(at + 8, at + 8 + bytes.readUInt32BE(at)));
  }
  // 8-bit RGBA, not interlaced, which is what the image library writes.
  expect([bytes[24], bytes[25], bytes[28]]).toEqual([8, 6, 0]);
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * 4;
  let above = new Uint8Array(stride);
  for (let y = 0; y < 2; y++) {
    const filter = raw[y * (stride + 1)];
    const line = new Uint8Array(stride);
    for (let i = 0; i < stride; i++) {
      const left = i < 4 ? 0 : line[i - 4];
      const up = above[i];
      const corner = i < 4 ? 0 : above[i - 4];
      const p = left + up - corner;
      const distance = (v: number) => Math.abs(p - v);
      const paeth =
        distance(left) <= distance(up) && distance(left) <= distance(corner)
          ? left
          : distance(up) <= distance(corner)
            ? up
            : corner;
      const add = [0, left, up, (left + up) >> 1, paeth][filter];
      line[i] = raw[y * (stride + 1) + 1 + i] + add;
    }
    above = line;
  }
  const at = Math.floor(width / 2) * 4;
  const rgb = Buffer.from(above.subarray(at, at + 3)).toString("hex");
  return `#${rgb.toUpperCase()}`;
}

const blue = { color: "#003087", letter: "A" };

describe("drawIcon", () => {
  for (const [name, { size }] of Object.entries(ICONS)) {
    it(`draws ${name} as a ${size}px PNG`, async () => {
      const icon = await png(drawIcon(name as IconName, blue, null));
      expect([icon.w, icon.h]).toEqual([size, size]);
    });
  }

  it("fits an uploaded logo instead of the letter mark", async () => {
    const gold = { color: "#FFC72C", letter: "A" };
    const logo = (await png(drawIcon("any-192.png", gold, null))).bytes;
    const src = `data:image/png;base64,${logo.toString("base64")}`;
    const withLogo = await png(drawIcon("maskable-512.png", blue, src));
    const letter = await png(drawIcon("maskable-512.png", blue, null));
    expect([withLogo.w, withLogo.h]).toEqual([512, 512]);
    expect(withLogo.bytes.equals(letter.bytes)).toBe(false);
  });

  it("puts a transparent logo on the chapter color, out to the edge", async () => {
    // A gold dot in the middle of nothing.
    const dot = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8" width="8" height="8"><circle cx="4" cy="4" r="2" fill="#F7B512"/></svg>`;
    const src = `data:image/svg+xml;base64,${Buffer.from(dot).toString("base64")}`;
    const look = { color: "#0033AB", letter: "A" };
    for (const name of Object.keys(ICONS) as IconName[]) {
      if (ICONS[name].kind === "monochrome") continue;
      const icon = await png(drawIcon(name, look, src));
      expect(topEdge(icon.bytes), name).toBe("#0033AB");
    }
  });

  it("draws the name's own letter", async () => {
    const a = await png(drawIcon("any-192.png", blue, null));
    const z = await png(
      drawIcon("any-192.png", { ...blue, letter: "Z" }, null),
    );
    expect(a.bytes.equals(z.bytes)).toBe(false);
  });

  it("caches each icon for good, since its address changes with the look", () => {
    expect(
      drawIcon("favicon-32.png", blue, null).headers.get("cache-control"),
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
    const icon = await png(drawIcon("any-192.png", blue, src));
    const blank = await png(
      drawIcon(
        "any-192.png",
        blue,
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

describe("letterStyle", () => {
  it("picks the letter color that reads on the chapter color", () => {
    expect(letterStyle("any-512.png", "#003087").color).toBe("#FFFFFF");
    expect(letterStyle("any-512.png", "#FFC72C").color).toBe("#1F2328");
  });

  it("draws the monochrome icon white on nothing", () => {
    expect(letterStyle("monochrome-512.png", "#FFC72C")).toMatchObject({
      background: "transparent",
      color: "#FFFFFF",
    });
  });

  it("rounds the any icon's corners and leaves the maskable one square", () => {
    expect(letterStyle("any-512.png", "#003087").borderRadius).toBe(102.4);
    expect(letterStyle("maskable-512.png", "#003087").borderRadius).toBe(0);
    expect(letterStyle("favicon-16.png", "#003087").borderRadius).toBe(3);
  });

  it("sizes the letter at half the icon, 56% on the favicon and page mark, and 11px bold at 16px", () => {
    expect(letterStyle("any-512.png", "#003087").fontSize).toBe(256);
    expect(letterStyle("favicon-32.png", "#003087").fontSize).toBeCloseTo(
      17.92,
    );
    expect(letterStyle("mark-96.png", "#003087").fontSize).toBeCloseTo(53.76);
    expect(letterStyle("favicon-16.png", "#003087")).toMatchObject({
      fontSize: 11,
      fontWeight: 700,
    });
  });
});
