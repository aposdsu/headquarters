import { expect, it } from "vitest";
import { isDailyLimit } from "../../src/daily-limit.ts";

it.each([
  "Exceeded allowed duration in Durable Objects free tier.",
  "Error: Exceeded allowed rows read or written in Durable Objects free tier.",
  "Exceeded allowed rows read or written in Durable Objects free tier.",
])("takes %j for a daily limit", (message) => {
  expect(isDailyLimit(new Error(message))).toBe(true);
});

it.each([
  "SQLITE_FULL: database or disk is full",
  "Exceeded allowed rows read or written in Durable Objects paid tier.",
])("does not take %j for a daily limit", (message) => {
  expect(isDailyLimit(new Error(message))).toBe(false);
});

it("does not take something that is not an error", () => {
  expect(
    isDailyLimit("Exceeded allowed rows in Durable Objects free tier."),
  ).toBe(false);
});
