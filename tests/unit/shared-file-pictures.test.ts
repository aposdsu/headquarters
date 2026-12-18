import { describe, expect, it } from "vitest";
import { slugOf } from "@/server/shared-files/slug";
import {
  firstPagePicture,
  PICTURE_WIDTH,
} from "@/server/shared-files/pdf-picture";

/** A one-page PDF with a line of text, built by hand so the test needs no fixture file. */
function onePagePdf(text: string): Uint8Array {
  const content = `BT /F1 24 Tf 40 340 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets
    .map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)
    .join("");
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(out);
}

describe("firstPagePicture", () => {
  it("draws a PDF's first page as a PNG as wide as a thumbnail needs", async () => {
    const png = await firstPagePicture(onePagePdf("Rush week"));
    expect(png).not.toBeNull();
    expect([...png!.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    // The PNG header holds the width, then the height, as 32-bit numbers.
    expect(png!.readUInt32BE(16)).toBe(PICTURE_WIDTH);
    expect(png!.readUInt32BE(20)).toBe(Math.ceil((PICTURE_WIDTH / 300) * 400));
  });

  it("has no picture for bytes that aren't a PDF", async () => {
    expect(
      await firstPagePicture(new TextEncoder().encode("hello")),
    ).toBeNull();
  });
});

describe("slugOf", () => {
  it("makes lowercase words joined by hyphens", () => {
    expect(slugOf("Rush week schedule")).toBe("rush-week-schedule");
    expect(slugOf("  Café Menu (v2)!  ")).toBe("cafe-menu-v2");
    expect(slugOf("Fall '26 — Handbook.pdf")).toBe("fall-26-handbook-pdf");
  });

  it("falls back to 'file' when a name has no letters or numbers", () => {
    expect(slugOf("!!!")).toBe("file");
    expect(slugOf("会議")).toBe("file");
  });

  it("keeps a long name to a short address", () => {
    expect(slugOf("a ".repeat(100)).length).toBeLessThanOrEqual(60);
  });
});
