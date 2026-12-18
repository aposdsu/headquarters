import { describe, expect, it } from "vitest";
import { emailText } from "@/server/email/group-email";

describe("a group email's plain-text part", () => {
  it("shows spaces the editor saved as &nbsp; as spaces", () => {
    expect(emailText("<p>two&nbsp; spaces</p>")).toBe("two  spaces");
  });

  it("keeps &nbsp; that was typed as text", () => {
    expect(emailText("<p>write &amp;nbsp; for a space</p>")).toBe(
      "write &nbsp; for a space",
    );
  });

  it("keeps an image description's < and > whole", () => {
    expect(
      emailText(
        '<p><img src="https://a.org/x.png" alt="score &lt;10 and &gt;5"></p>',
      ),
    ).toBe("score <10 and >5");
  });

  it("decodes an image description and a link address only once", () => {
    expect(
      emailText(
        '<p><img src="https://a.org/x.png" alt="&amp;lt;b&amp;gt;"></p>',
      ),
    ).toBe("&lt;b&gt;");
    expect(
      emailText('<p><a href="https://a.org/?a=1&amp;b=2">here</a></p>'),
    ).toBe("here (https://a.org/?a=1&b=2)");
  });

  it("shows text typed as a tag as text", () => {
    expect(emailText("<p>&lt;script&gt;</p>")).toBe("<script>");
  });
});
