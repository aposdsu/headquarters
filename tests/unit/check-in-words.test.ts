import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ScanResult, type Result } from "@/app/check-in/[code]/results.tsx";
import { distanceWords } from "@/lib/distance.ts";
import { failedOnServer } from "@/lib/utils.ts";

const words = (result: Result) =>
  renderToStaticMarkup(
    createElement(ScanResult, {
      result,
      eventId: "e1",
      retry: { busy: false, onRetry: () => {} },
    }),
  ).replaceAll("&#x27;", "'");

it.each([
  [100, "350 feet"],
  [200, "650 feet"],
  [300, "1,000 feet"],
  [400, "0.2 miles"],
  [2400, "1.5 miles"],
])("gives %i meters as %s", (meters, expected) => {
  expect(distanceWords(meters)).toBe(expected);
});

it("blames the connection only when nothing came back", () => {
  const rest = "ry again. If it keeps failing, ask the organiser";
  const noAnswer = words({ kind: "no-answer" });
  expect(noAnswer).toContain("Couldn't check you in");
  expect(noAnswer).toContain(`Check your connection and t${rest}`);
  const refused = words({ kind: "refused" });
  expect(refused).toContain("Couldn't check you in");
  expect(refused).toContain(`T${rest}`);
  expect(refused).not.toContain("connection");
  for (const html of [noAnswer, refused]) {
    expect(html).toMatch(/<button[^>]*>Try again<\/button>/);
    expect(html).not.toContain("expired");
  }
});

it("offers no retry for a code that really expired", () => {
  const html = words({ kind: "expired" });
  expect(html).toContain("This code has expired");
  expect(html).not.toContain("Try again");
});

it("tells someone early to scan again once check-in opens", () => {
  expect(words({ kind: "not-open", time: "1:30 PM" })).toContain(
    "It opens at 1:30 PM. Scan the code again then.",
  );
});

it("tells an error thrown on the server from a lost connection", () => {
  const thrown = Object.assign(new Error("Failed"), { digest: "123" });
  expect(failedOnServer(thrown)).toBe(true);
  expect(failedOnServer(new TypeError("Failed to fetch"))).toBe(false);
  expect(failedOnServer(new Error("Timed out."))).toBe(false);
});
