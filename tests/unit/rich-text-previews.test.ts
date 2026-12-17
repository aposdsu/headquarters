import { describe, expect, it } from "vitest";
import {
  richTextPreviewLinks,
  sanitizeRichText,
  splitAtPreviews,
} from "@/lib/rich-text";

const card = (url: string) =>
  `<p><a href="${url}" data-preview="">${url}</a></p>`;

describe("the preview mark in rich text", () => {
  it("keeps data-preview on http and https links only", () => {
    expect(sanitizeRichText(card("https://a.org/"))).toBe(
      card("https://a.org/"),
    );
    expect(
      sanitizeRichText('<a href="mailto:x@y.org" data-preview>x</a>'),
    ).toBe('<a href="mailto:x@y.org">x</a>');
    expect(sanitizeRichText('<a data-preview href="javascript:x">x</a>')).toBe(
      "<a>x</a>",
    );
  });

  it("lists the first three previewed links, decoded", () => {
    const html = [
      card("https://a.org/?x=1&amp;y=2"),
      '<p><a href="https://plain.org/">plain</a></p>',
      card("https://b.org/"),
      card("https://c.org/"),
      card("https://d.org/"),
    ].join("");
    expect(richTextPreviewLinks(html)).toEqual([
      "https://a.org/?x=1&y=2",
      "https://b.org/",
      "https://c.org/",
    ]);
  });
});

describe("splitAtPreviews", () => {
  it("puts each card after the top-level element holding its link", () => {
    const html = `<p>Intro</p>${card("https://a.org/")}<ul><li>one</li></ul>`;
    expect(splitAtPreviews(html, () => true)).toEqual([
      { kind: "html", html: `<p>Intro</p>${card("https://a.org/")}` },
      { kind: "card", url: "https://a.org/" },
      { kind: "html", html: "<ul><li>one</li></ul>" },
    ]);
  });

  it("leaves the text whole when no link has a card", () => {
    const html = `${card("https://a.org/")}<p>after<br>more</p>`;
    expect(splitAtPreviews(html, () => false)).toEqual([
      { kind: "html", html },
    ]);
  });

  it("shows at most three cards", () => {
    const urls = ["a", "b", "c", "d"].map((x) => `https://${x}.org/`);
    const parts = splitAtPreviews(urls.map(card).join(""), () => true);
    expect(parts.filter((p) => p.kind === "card")).toHaveLength(3);
  });

  it("is not thrown by images and line breaks inside paragraphs", () => {
    const html = `<p><img data-file-id="00000000-0000-0000-0000-000000000000" src="https://x.org/i.png"><a href="https://a.org/" data-preview="">a</a><br></p><p>end</p>`;
    expect(splitAtPreviews(html, () => true).map((p) => p.kind)).toEqual([
      "html",
      "card",
      "html",
    ]);
  });
});
