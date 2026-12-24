import { expect, it } from "vitest";
import { shownError } from "@/server/jobs/shown-error.ts";

it("shows a technical error whole, without where it happened", () => {
  const whole = [
    "QStash refused the message (503).",
    'The messages service answered "delete-member" with 500.',
    "GoogleUnavailable: Google still answered 503 after 3 retries.",
    "GoogleTimeout: Google didn't answer within 9 ms.",
    "TypeError: fetch failed",
  ];
  for (const message of whole) {
    expect(shownError(`Error: ${message}\n    at send (a.ts:1:1)`)).toBe(
      message,
    );
  }
});

it("stops at the first word it doesn't know", () => {
  const cut = [
    ["Couldn't send to Hannah Park: 550", "Couldn't send to …"],
    ["Hannah: not found", "…"],
    ["The number (415) 555-0100 is invalid", "The …"],
    ["Google answered 415 555 0100", "Google answered …"],
    [
      'Failed query: insert into "guests" values ($1)\nparams: Hannah',
      "Failed query: …",
    ],
    ["Google answered 400 for a@example.test", "Google answered 400 for …"],
  ];
  for (const [saved, shown] of cut) expect(shownError(saved!)).toBe(shown);
});

it("has nothing to show when no error was saved", () => {
  expect(shownError(null)).toBeNull();
  expect(shownError("")).toBeNull();
});
