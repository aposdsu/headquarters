import { describe, expect, it } from "vitest";
import { chapterSettingsSchema } from "@/server/chapter-settings";
import { isEmailAddress } from "@/lib/email-address";

const REFUSED = [
  "",
  "name",
  "name@example",
  "name@example.c",
  "first..last@example.com",
  "a..b@example.com",
  "name @example.com",
  `${"a".repeat(250)}@example.com`,
];
const ACCEPTED = ["name@example.com", "first.last+tag@sub.example.org"];

describe("isEmailAddress", () => {
  it.each(REFUSED)("refuses %j", (address) => {
    expect(isEmailAddress(address)).toBe(false);
  });

  it.each(ACCEPTED)("accepts %j", (address) => {
    expect(isEmailAddress(address)).toBe(true);
  });

  it("agrees with the reply address setting on every address here", () => {
    const reply = chapterSettingsSchema.shape.contactEmail;
    for (const address of [...REFUSED, ...ACCEPTED]) {
      if (address === "") continue;
      expect(reply.safeParse(address).success).toBe(isEmailAddress(address));
    }
  });
});
