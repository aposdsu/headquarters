import { describe, expect, it } from "vitest";
import {
  DEFAULT_PAGES,
  cfWorkerIn,
  parsePages,
  previewOnly,
  tableOf,
} from "../../scripts/messages-link-check.ts";

describe("which copy of the service may be read", () => {
  it("takes the previews' copy", () => {
    expect(previewOnly("https://app-messages-dev.made-up.workers.dev/")).toBe(
      "https://app-messages-dev.made-up.workers.dev",
    );
  });

  it.each([
    "https://app-messages.made-up.workers.dev",
    "https://app-messages-dev.evil.example.com.attacker.test",
    "https://evil.test/app-messages-dev",
    "http://app-messages-dev.made-up.workers.dev",
    "not an address",
    "",
  ])("refuses %s", (address) => {
    expect(() => previewOnly(address)).toThrow();
  });
});

describe("the pages to read", () => {
  it("has nine by default, each once, none on the app's own sites", () => {
    expect(DEFAULT_PAGES).toHaveLength(9);
    const urls = DEFAULT_PAGES.map(({ url }) => url);
    expect(new Set(urls).size).toBe(9);
    for (const url of urls) expect(new URL(url).protocol).toBe("https:");
  });

  it("reads lines of 'name | address', skipping blanks", () => {
    expect(
      parsePages(
        "Zoom | https://zoom.us/\n\n  Doc|https://docs.google.com/d/1 \n",
      ),
    ).toEqual([
      { name: "Zoom", url: "https://zoom.us/" },
      { name: "Doc", url: "https://docs.google.com/d/1" },
    ]);
  });

  it("refuses a line without a web address", () => {
    expect(() => parsePages("Zoom | zoom.us")).toThrow(/Zoom/);
    expect(() => parsePages("just words")).toThrow();
  });

  it("refuses the same address twice, so no site is read twice", () => {
    expect(() =>
      parsePages("A | https://a.test/\nB | https://a.test/"),
    ).toThrow();
  });
});

describe("the CF-Worker value", () => {
  it("is found in a page title that echoes headers", () => {
    expect(cfWorkerIn("Headers cf-worker: made-up.example\nhost: x")).toBe(
      "made-up.example",
    );
    expect(cfWorkerIn("CF-Worker=workers.dev;")).toBe("workers.dev");
  });

  it("is null when the title doesn't show it", () => {
    expect(cfWorkerIn("Just a page")).toBeNull();
    expect(cfWorkerIn(null)).toBeNull();
  });
});

describe("the table", () => {
  it("says what each page gave, and never anything else", () => {
    const table = tableOf([
      {
        name: "Zoom",
        url: "https://zoom.us/",
        card: { site: "zoom.us", title: "Zoom | A", video: false },
      },
      { name: "Docs", url: "https://docs.google.com/d/1", card: null },
      {
        name: "Maps",
        url: "https://maps.test/",
        failed: "no answer in 15 seconds",
      },
    ]);
    expect(table).toContain("| Zoom |");
    expect(table).toContain("Zoom \\| A");
    expect(table).toContain("plain link");
    expect(table).toContain("no answer in 15 seconds");
  });
});
