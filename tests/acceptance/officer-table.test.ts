import { describe, expect, it } from "vitest";
import { buildMenu } from "../../server/menu.ts";

// Where the menu's Membership entry goes. The end-to-end servers force every
// feature switch the same way, so mixed switches are checked here.

const PERMISSIONS = [
  "invite-and-import-members",
  "manage-the-roster",
  "remove-members",
  "delete-an-account",
  "change-a-members-status",
] as const;

const entry = (permission: string, off: string[] = []) =>
  buildMenu({
    isAdmin: false,
    can: (p) => p === permission,
    isOn: (f) => !off.includes(f),
  })
    .flatMap((g) => g.items)
    .find((i) => i.label === "Membership")?.href;

describe("the menu's Membership entry", () => {
  it("Confirm Membership opens the Members tab for anyone who can invite, manage the roster, remove members, delete an account or change a member's status", () => {
    for (const permission of PERMISSIONS) {
      expect(entry(permission), permission).toBe("/members/manage");
    }
    expect(entry("view-reports")).toBeUndefined();
  });

  it("Confirm Membership opens Invitations while the roster is off, for someone who can invite", () => {
    expect(entry("invite-and-import-members", ["roster"])).toBe(
      "/members/invitations",
    );
    expect(entry("manage-the-roster", ["roster"])).toBeUndefined();
  });

  it("Confirm Membership still opens the Members tab while invitations are off", () => {
    expect(entry("manage-the-roster", ["invitations"])).toBe("/members/manage");
  });
});
