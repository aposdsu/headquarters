import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { GoingOutFlash } from "@/app/(app)/(shell)/members/invitations/going-out-flash.tsx";
import {
  importedNotInvited,
  sentOrWaits,
  updateSent,
} from "@/app/(app)/(shell)/members/invitations-go-out.tsx";

it("says when one sent by hand goes, if not now", () => {
  const liam = { name: "Liam Patel" };
  expect(sentOrWaits(liam, "works", "Sent.")).toBe("Sent.");
  expect(sentOrWaits(liam, "paused", "Sent.")).toBe(
    "Liam Patel's invitation goes out by itself, once Gmail takes more email.",
  );
  expect(sentOrWaits(liam, "stopped", "Sent.")).toBe(
    "Liam Patel's invitation goes out by itself, once the app can send email again.",
  );
});

it("says how many are still going out, and why, until none is", () => {
  const says = (due: number, email: "works" | "paused" | "stopped") =>
    renderToStaticMarkup(createElement(GoingOutFlash, { due, email }))
      .replaceAll("&#x27;", "'")
      .match(/<p>[^<]*<\/p>/g)
      ?.map((p) => p.slice(3, -4));
  expect(says(0, "stopped")).toBeUndefined();
  expect(says(412, "works")).toEqual([
    "412 invitations are still going out.",
    "Sent a few at a time. No action needed.",
  ]);
  expect(says(412, "paused")).toEqual([
    "412 invitations are still going out.",
    "Gmail's sending limit is reached. The rest are sent within a day or so. No action needed.",
  ]);
  expect(says(412, "stopped")).toEqual([
    "412 invitations haven't gone out yet.",
    "Email isn't working. An admin needs to fix it. They're sent once it's fixed.",
  ]);
  expect(says(1, "works")).toEqual([
    "1 invitation is still going out.",
    "Not sent yet. It's sent automatically. No action needed.",
  ]);
  expect(says(1, "paused")).toEqual([
    "1 invitation is still going out.",
    "Gmail's sending limit is reached. The invitation is sent within a day or so. No action needed.",
  ]);
  expect(says(1, "stopped")).toEqual([
    "1 invitation hasn't gone out yet.",
    "Email isn't working. An admin needs to fix it. It's sent once it's fixed.",
  ]);
});

it("says who waits to be invited after an import, and nobody when none do", () => {
  expect(importedNotInvited(0)).toBeNull();
  expect(importedNotInvited(3)).toBe(
    "They aren't invited yet. Send their invitations from Membership › Invitations.",
  );
});

it("says who waits to be invited after an import, and nobody when none do", () => {
  expect(importedNotInvited(0)).toBeNull();
  expect(importedNotInvited(3)).toBe(
    "They aren't invited yet. Send their invitations from Membership › Invitations.",
  );
});

it("says after an update who waits to be invited and whose sign-in email changes", () => {
  const after = (
    held: number,
    linked: string[],
    email: "works" | "paused" | "stopped",
  ) => updateSent({ held, linked, email });
  const jordan = "Jordan Lee";
  const changes = "Jordan Lee's sign-in email changes once Jordan opens";
  const waiting =
    "People who got a first email aren't invited yet. Send their invitations from Membership › Invitations.";

  expect(after(0, [], "works")).toBe("");
  expect(after(3, [], "stopped")).toBe(waiting);
  expect(after(3, [jordan], "works")).toBe(`${waiting} ${changes} the link.`);
  expect(after(0, [jordan], "stopped")).toBe(
    `The app can't send email right now, so the link to Jordan waits until an admin fixes it. ${changes} it.`,
  );
  expect(after(0, [jordan], "paused")).toBe(
    `Gmail's sending limit is reached, so the link to Jordan may take a day or so. ${changes} it.`,
  );
  expect(after(0, [jordan, "Sam Oh"], "stopped")).toBe(
    "The app can't send email right now, so the links wait until an admin fixes it. 2 sign-in emails change once those members open their links.",
  );
  expect(after(0, [jordan, "Sam Oh"], "paused")).toBe(
    "Gmail's sending limit is reached, so the links may take a day or so. 2 sign-in emails change once those members open their links.",
  );
});
