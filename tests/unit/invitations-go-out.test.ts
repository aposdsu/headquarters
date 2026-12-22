import { expect, it, vi } from "vitest";
import {
  goOutAt,
  heldDay,
  invitationsWentOut,
} from "@/app/(app)/(shell)/members/invitations-go-out.tsx";

vi.mock("@/app/(app)/(shell)/members/actions.ts", () => ({}));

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
