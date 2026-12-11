// The text color HQ picks for the chapter's color (server/chapter-settings.ts).

import { describe, expect, it } from "vitest";
import { onChapterColor } from "../../server/chapter-settings.ts";

describe("onChapterColor", () => {
  it("puts white on dark colors and #1F2328 on light ones", () => {
    expect(onChapterColor("#003087")).toBe("#FFFFFF"); // APO blue
    expect(onChapterColor("#1F2328")).toBe("#FFFFFF"); // the neutral default
    expect(onChapterColor("#FFC72C")).toBe("#1F2328"); // gold
    expect(onChapterColor("#FFFFFF")).toBe("#1F2328");
  });
});
