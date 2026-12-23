import { expect, it } from "vitest";
import { midSentence } from "../../lib/mid-sentence.ts";

it("puts a name in lower case, unless it has capitals of its own", () => {
  expect(midSentence("Alumni")).toBe("alumni");
  expect(midSentence("Potential New Members")).toBe("potential new members");
  expect(midSentence("DSPs")).toBe("DSPs");
});
