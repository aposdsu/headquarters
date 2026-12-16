import { expect, it } from "vitest";
import { linkKind } from "@/lib/locations.ts";
import {
  richTextFileIds,
  sanitizeRichText,
  withImageLinks,
} from "@/lib/rich-text.ts";
import { formatTime, parseTime, repeatChoices } from "@/lib/times.ts";

it("keeps the editor's elements and rebuilds everything else as text", () => {
  expect(sanitizeRichText("<div><b>Bold</b> and <i>it</i></div>")).toBe(
    "<p><strong>Bold</strong> and <em>it</em></p>",
  );
  expect(sanitizeRichText('<p style="color:red" class="x">hi</p>')).toBe(
    "<p>hi</p>",
  );
  // Tags it doesn't know go, their text stays.
  expect(sanitizeRichText("<span>a</span><font>b</font>")).toBe("ab");
  // Never closed, closed for it; closing tags with nothing open are dropped.
  expect(sanitizeRichText("<ul><li>one")).toBe("<ul><li>one</li></ul>");
  expect(sanitizeRichText("</p>text")).toBe("text");
});

it("lets nothing run", () => {
  const cases = [
    "<script>alert(1)</script>",
    "<SCRIPT src=x>",
    '<img src=x onerror="alert(1)">',
    '<a href="javascript:alert(1)">x</a>',
    '<a href="&#106;avascript:alert(1)">x</a>',
    '<a href=" JaVaScRiPt:alert(1)">x</a>',
    '<a href="data:text/html,<script>alert(1)</script>">x</a>',
    '<p title="a>b" onclick=alert(1)>x</p>',
    "<svg><script>alert(1)</script></svg>",
    "<iframe src=https://example.com></iframe>",
    "<!--<script>alert(1)</script>-->",
    "<<script>script>alert(1)<</script>/script>",
    '<img src="https://example.com/a.png" alt=\'"><script>alert(1)</script>\'>',
  ];
  for (const html of cases) {
    const out = sanitizeRichText(html);
    expect(out, html).not.toMatch(
      /<script|<svg|<iframe|\son\w+=|javascript:|data:/i,
    );
  }
});

it("keeps only web, mail and stored-file addresses", () => {
  expect(
    sanitizeRichText('<a href="https://example.com/x?a=1&amp;b=2">x</a>'),
  ).toBe('<a href="https://example.com/x?a=1&amp;b=2">x</a>');
  expect(sanitizeRichText('<a href="mailto:a@example.com">m</a>')).toContain(
    'href="mailto:a@example.com"',
  );
  expect(sanitizeRichText('<a href="/relative">r</a>')).toBe("<a>r</a>");
  const id = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11";
  const stored = sanitizeRichText(
    `<img data-file-id="${id}" src="https://r2.example/signed?x=1">`,
  );
  expect(stored).toBe(`<img data-file-id="${id}">`);
  expect(richTextFileIds(stored)).toEqual([id]);
  expect(withImageLinks(stored, new Map([[id, "https://r2/a?b=1&c=2"]]))).toBe(
    `<img data-file-id="${id}" src="https://r2/a?b=1&amp;c=2">`,
  );
  // An image with neither is dropped.
  expect(sanitizeRichText('<img src="http://example.com/a.png">')).toBe("");
});

it("reads times the way people type them", () => {
  expect(parseTime("2")).toBe(14 * 60);
  expect(parseTime("2pm")).toBe(14 * 60);
  expect(parseTime("2:30 PM")).toBe(14 * 60 + 30);
  expect(parseTime("14:30")).toBe(14 * 60 + 30);
  expect(parseTime("230p")).toBe(14 * 60 + 30);
  expect(parseTime("9")).toBe(9 * 60);
  expect(parseTime("12am")).toBe(0);
  expect(parseTime("12 pm")).toBe(12 * 60);
  expect(parseTime("0:15")).toBe(15);
  for (const bad of ["", "25", "2:75", "13pm", "noon", "2:3"]) {
    expect(parseTime(bad), bad).toBeNull();
  }
  expect(formatTime(0)).toBe("12:00 AM");
  expect(formatTime(14 * 60 + 5)).toBe("2:05 PM");
});

it("words the repeat choices from the start date", () => {
  // Tue, Mar 16 2027 is the third Tuesday; Wed, Mar 31 the last Wednesday.
  expect(repeatChoices("2027-03-16")).toEqual([
    "Does not repeat",
    "Every day",
    "Every week on Tuesday",
    "Every month on the third Tuesday",
    "Custom…",
  ]);
  expect(repeatChoices("2027-03-31")[3]).toBe(
    "Every month on the last Wednesday",
  );
});

it("names a call link by its kind and leaves places alone", () => {
  expect(linkKind("zoom.us/j/1")).toBe("Zoom");
  expect(linkKind("https://sdsu.zoom.us/j/1")).toBe("Zoom");
  expect(linkKind("https://notzoom.us/j/1")).toBe("Link");
  expect(linkKind("www.example.com")).toBe("Link");
  expect(linkKind("De Anza Cove, 3000 N Mission Bay Dr")).toBeNull();
  expect(linkKind("Room 101")).toBeNull();
  expect(linkKind("Main St.")).toBeNull();
});
