import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { GoingOutFlash } from "@/app/(app)/(shell)/members/invitations/going-out-flash.tsx";
import {
  goOutAt,
  heldDay,
  invitationsWentOut,
  sentOrWaits,
  updateSent,
} from "@/app/(app)/(shell)/members/invitations-go-out.tsx";

const pacific = {
  at: "2027-01-01T08:00:00.000Z",
  timeZone: "America/Los_Angeles",
};
const utc = { at: "2027-01-01T00:00:00.000Z", timeZone: "UTC" };
const device = "America/Los_Angeles";

it("names the moment and the time zone as chapter settings do", () => {
  expect(goOutAt(pacific, device)).toEqual({
    line: "Invitations go out on January 1, 2027 at 12:00 AM, Pacific time (Los Angeles).",
    onDevice: null,
  });
  // A zone whose clock agrees at that moment is no reason to warn.
  expect(goOutAt(pacific, "America/Tijuana").onDevice).toBeNull();
});

it("adds the device's own time when its clock disagrees", () => {
  expect(goOutAt(utc, device)).toEqual({
    line: "Invitations go out on January 1, 2027 at 12:00 AM, UTC.",
    onDevice: "That's December 31, 2026 at 4:00 PM on this device.",
  });
  expect(heldDay(utc)).toBe("January 1");
});

it("says when they go out once the import is done", () => {
  expect(invitationsWentOut(null)).toBe(
    "Invitations go out over the next few minutes.",
  );
  expect(invitationsWentOut(pacific, device)).toBe(
    "Invitations go out on January 1, 2027 at 12:00 AM, Pacific time (Los Angeles).",
  );
  expect(invitationsWentOut(utc, device)).toBe(
    "Invitations go out on January 1, 2027 at 12:00 AM, UTC. That's December 31, 2026 at 4:00 PM on this device. If the time zone is wrong, change it before then, and the invitations move with it.",
  );
});

it("says when one sent by hand goes, if not now", () => {
  const liam = { name: "Liam Patel" };
  expect(sentOrWaits(liam, "works", "Sent.")).toBe("Sent.");
  expect(sentOrWaits(liam, "paused", "Sent.")).toBe(
    "Liam Patel's invitation goes out by itself, once Gmail takes more email.",
  );
  expect(sentOrWaits(liam, "stopped", "Sent.")).toBe(
    "Liam Patel's invitation goes out by itself, once the app can send email again.",
  );
  // Before the day, that's when it goes, whatever Gmail does now.
  expect(sentOrWaits({ ...liam, heldUntil: pacific }, "paused", "Sent.")).toBe(
    "Their invitation goes out on January 1.",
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

it("says nothing about invitations after an import that invited nobody", () => {
  for (const held of [null, pacific]) {
    expect(
      invitationsWentOut(held, device, { count: 0, email: "stopped" }),
    ).toBeNull();
  }
});

it("says after an update when its invitations and links go, if not now", () => {
  const after = (
    invitations: number,
    linked: string[],
    email: "works" | "paused" | "stopped",
    held: typeof pacific | null = null,
  ) => updateSent({ invitations, linked, held, email }, device);
  const jordan = "Jordan Lee";
  const changes = "Jordan Lee's sign-in email changes once Jordan opens";

  expect(after(3, [jordan], "works")).toBe(
    `Invitations go out over the next few minutes. ${changes} the link.`,
  );
  expect(after(3, [jordan], "paused")).toBe(
    `Gmail's sending limit is reached. The invitations are sent within a day or so. No action needed. ${changes} the link.`,
  );
  expect(after(1, [], "paused")).toBe(
    "Gmail's sending limit is reached. The invitation is sent within a day or so. No action needed.",
  );
  expect(after(3, [], "stopped")).toBe(
    "Email isn't working. An admin needs to fix it. The invitations are sent once it's fixed.",
  );
  expect(after(1, [], "stopped")).toBe(
    "Email isn't working. An admin needs to fix it. The invitation is sent once it's fixed.",
  );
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
  const usual =
    "Invitations go out on January 1, 2027 at 12:00 AM, Pacific time (Los Angeles).";
  expect(after(3, [], "stopped", pacific)).toBe(
    `${usual} The app can't send email yet, so an admin has to fix that first.`,
  );
  // A limit of Gmail's is over by then.
  expect(after(3, [], "paused", pacific)).toBe(usual);
});
