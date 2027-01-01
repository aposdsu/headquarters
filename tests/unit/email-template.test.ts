import { describe, expect, it } from "vitest";
import {
  CENTRED_TEXT_MAX_CHARS,
  renderHtml,
  renderText,
} from "@/server/email/template.ts";

const base = {
  app: "APO SDSU App",
  chapter: "Alpha Phi Omega",
  subject: "Join APO SDSU App",
  text: "Hello",
};

describe("the shared email template", () => {
  it("wraps the body in one table with a logo, heading and footer", () => {
    const html = renderHtml({ ...base, body: "<p>Hello</p>" });
    expect(html).toContain('id="hq-email"');
    expect(html).toMatch(/<img src="[^"]*\/icons\/mark-96\.png"/);
    expect(html).toContain("<h1");
    expect(html).toContain("Join APO SDSU App</h1>");
    expect(html).toContain("Sent by APO SDSU App for Alpha Phi Omega");
    expect(html).toContain("prefers-color-scheme: dark");
  });

  it("shows a main action as a button with its plain link under it", () => {
    const url = "https://example.test/accept/abc";
    const html = renderHtml({
      ...base,
      body: "<p>Hello</p>",
      action: { label: "Accept invitation", url },
    });
    expect(html).toContain("v:roundrect");
    expect(html.split(`href="${url}"`).length - 1).toBeGreaterThanOrEqual(2);
    expect(renderText({ ...base, action: { label: "Accept", url } })).toContain(
      url,
    );
  });

  it("centers up to three lines, left-aligns longer text and lists, never justifies", () => {
    const long = "x".repeat(CENTRED_TEXT_MAX_CHARS + 1);
    const html = renderHtml({
      ...base,
      body: `<p>Short</p><p>${long}</p><ul><li>One</li></ul>`,
    });
    expect(html).toMatch(/text-align:center">Short/);
    expect(html).toMatch(new RegExp(`text-align:left">${long}`));
    expect(html).toMatch(/<ul style="[^"]*text-align:left">/);
    expect(html).not.toContain("justify");
  });

  it("puts paragraphs that follow the button after its plain link", () => {
    const url = "https://example.test/go";
    const html = renderHtml({
      ...base,
      body: "<p>Before</p>",
      action: { label: "Go", url },
      after: "<p>Afterwards</p>",
    });
    expect(html.indexOf("Before")).toBeLessThan(html.indexOf("v:roundrect"));
    expect(html.lastIndexOf(url)).toBeLessThan(html.indexOf("Afterwards"));
  });

  it("escapes what it is given in the header and heading", () => {
    const html = renderHtml({ ...base, app: "<b>", body: "", heading: "<i>" });
    expect(html).not.toContain("<b>");
    expect(html).not.toContain("<i>");
  });
});
