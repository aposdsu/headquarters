import { expect, it } from "vitest";
import { invitationsGoOutAt } from "@/app/(app)/(shell)/members/invitations-go-out.ts";

it("names the moment and the chapter's time zone", () => {
  expect(
    invitationsGoOutAt(
      { at: "2027-01-01T08:00:00.000Z", timeZone: "America/Los_Angeles" },
      "America/Los_Angeles",
    ),
  ).toBe(
    "Invitations go out on January 1, 2027 at 12:00 AM, Pacific Standard Time.",
  );
});

it("adds the device's own time when the chapter's time zone is another one", () => {
  expect(
    invitationsGoOutAt(
      { at: "2027-01-01T00:00:00.000Z", timeZone: "UTC" },
      "America/Los_Angeles",
    ),
  ).toBe(
    "Invitations go out on January 1, 2027 at 12:00 AM, Coordinated Universal Time. That's December 31, 2026 at 4:00 PM on this device.",
  );
});
