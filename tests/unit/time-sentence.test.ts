import { expect, test } from "vitest";
import { timeSentence, timeZoneSummary } from "@/lib/time-zones";

test("the line saying which time a page shows says time once", () => {
  expect(timeSentence(timeZoneSummary("America/Los_Angeles"))).toBe(
    "Pacific time.",
  );
  expect(timeSentence(timeZoneSummary("Asia/Ho_Chi_Minh"))).toBe(
    "Ho Chi Minh time.",
  );
});
