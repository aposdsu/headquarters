import { describe, expect, it } from "vitest";
import { previewFromHtml } from "@/server/links/preview";

// A page is up to about 1 MB, and its author chooses every byte: reading its
// tags must take time in proportion to its length, so a page built to make
// the parser backtrack can't hold the server long after the read has stopped.
const ONE_MB = 1024 * 1024;
const page = (unit: string) => unit.repeat(Math.ceil(ONE_MB / unit.length));

describe("reading a page's tags", () => {
  it.each([
    ["unclosed meta tags", "<meta "],
    ["unclosed link tags", "<link "],
    ["unclosed title tags", "<title>"],
    ["meta tags with an unclosed quote", '<meta content="'],
    ["meta tags with an unclosed single quote", "<meta content='"],
    ["charset declarations that never end", "<meta charset"],
  ])("finishes a 1 MB page of %s quickly", (_, unit) => {
    const started = performance.now();
    expect(previewFromHtml(page(unit), "https://example.org/")).toBeNull();
    expect(performance.now() - started).toBeLessThan(1_000);
  });

  it("still reads a normal page's tags", () => {
    const html =
      '<head><title>Old</title><meta property="og:title" content="A &amp; B">' +
      '<meta name="description" content="Says &quot;hi&quot;"><link rel="icon" href="/i.png"></head>';
    expect(previewFromHtml(html, "https://www.example.org/x")).toMatchObject({
      title: "A & B",
      description: 'Says "hi"',
      site: "example.org",
      iconUrl: "https://www.example.org/i.png",
    });
  });
});
