import { describe, expect, it } from "vitest";
import { markdownToHtml, readingPage } from "@/lib/reading-page";

describe("markdownToHtml", () => {
  it("renders the Markdown the content files use", () => {
    const html = markdownToHtml(
      [
        "# About <HQ>",
        "Line one",
        "line two with **bold**, `code` and [a link](/privacy#x).",
        "- one",
        "- two",
        "1. first",
        "| A | B |",
        "|---|---|",
        "| a | b |",
        "## Your Google Calendar, if you connect it",
      ].join("\n"),
    );
    expect(html).toBe(
      [
        '<h1 id="about-hq">About &lt;HQ&gt;</h1>',
        '<p>Line one line two with <strong>bold</strong>, <code>code</code> and <a href="/privacy#x">a link</a>.</p>',
        "<ul><li>one</li><li>two</li></ul>",
        "<ol><li>first</li></ol>",
        '<table><thead><tr><th scope="col">A</th><th scope="col">B</th></tr></thead><tbody><tr><td>a</td><td>b</td></tr></tbody></table>',
        '<h2 id="your-google-calendar-if-you-connect-it">Your Google Calendar, if you connect it</h2>',
      ].join("\n"),
    );
  });
});

describe("markdownToHtml headings", () => {
  it("takes a heading's anchor from {#id} when it has one", () => {
    expect(
      markdownToHtml("## Adding the app to your home screen {#home-screen}"),
    ).toBe('<h2 id="home-screen">Adding the app to your home screen</h2>');
  });

  it("leaves out HTML comments, whole-line or after text", () => {
    expect(
      markdownToHtml(
        ["<!-- a note -->", "# Help", "Text <!-- inline --> here."].join("\n"),
      ),
    ).toBe(['<h1 id="help">Help</h1>', "<p>Text here.</p>"].join("\n"));
  });
});

describe("readingPage", () => {
  it("builds the help page with the anchors the menu and other pages link to", () => {
    const page = readingPage("help-page.md", {});
    expect(page.title).toBe("Help");
    for (const id of [
      "signing-in",
      "home-screen",
      "progress",
      "signing-up",
      "checking-in",
      "attendance",
      "tasks",
      "dues",
      "notifications",
      "report-a-bug",
    ]) {
      expect(page.html).toContain(`<h2 id="${id}">`);
      expect(page.html).toContain(`<a href="#${id}">`);
    }
  });

  it("fills in the chapter's name and contact address", () => {
    const page = readingPage("about-page.md", {
      CHAPTER_NAME: "XYZ",
      CHAPTER_CONTACT_EMAIL: "help@example.org",
    });
    expect(page.appName).toBe("XYZ App");
    expect(page.title).toBe("About XYZ App");
    expect(page.html + page.footerHtml).toContain(
      '<a href="mailto:help@example.org">help@example.org</a>',
    );
    expect(page.html + page.footerHtml).not.toMatch(/\[[a-z ]+\]/i);
  });

  it("refuses to build the live site without them", () => {
    expect(() =>
      readingPage("privacy-notice.md", { VERCEL_ENV: "production" }),
    ).toThrow(/CHAPTER_NAME/);
  });
});
