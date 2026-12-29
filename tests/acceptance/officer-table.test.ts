import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { saveMemberRows } from "../../server/actions/officer-table.ts";
import {
  grants,
  members,
  profileAnswers,
  profileFields,
  rolePermissions,
  roles,
  terms,
} from "../../server/db/schema.ts";
import { buildMenu } from "../../server/menu.ts";
import { createTestDb } from "../support/db.ts";
import { currentTestTerm } from "./current-term-helpers";

// Where the menu's Membership entry goes, and what saving the officer table
// does with a row it can't take. The end-to-end servers force every feature
// switch the same way, so mixed switches are checked here.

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

describe("saving the officer table", () => {
  let savedSwitches: string | undefined;
  beforeEach(() => {
    savedSwitches = process.env.APP_SWITCHES;
    process.env.APP_SWITCHES = "on";
  });
  afterEach(() => {
    if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
    else process.env.APP_SWITCHES = savedSwitches;
  });

  it("Confirm an email over 254 characters or an answer over its limit fails only its own row, with the reason, and the other rows are saved", async () => {
    const { db, close } = await createTestDb();
    try {
      const [term] = await db
        .insert(terms)
        .values(currentTestTerm())
        .returning({ id: terms.id });
      const member = async (lastName: string) => {
        const [row] = await db
          .insert(members)
          .values({
            firstName: "Pat",
            lastName,
            email: `${lastName.toLowerCase()}@example.test`,
          })
          .returning({ id: members.id });
        return row!;
      };
      const officer = await member("Officer");
      const [role] = await db
        .insert(roles)
        .values({ name: "Roster" })
        .returning({ id: roles.id });
      // Changing someone's email needs the second permission as well.
      await db.insert(rolePermissions).values([
        { roleId: role!.id, permission: "manage-the-roster" },
        { roleId: role!.id, permission: "edit-member-details" },
      ]);
      await db
        .insert(grants)
        .values({ roleId: role!.id, termId: term!.id, memberId: officer.id });
      const [field] = await db
        .insert(profileFields)
        .values({
          name: "About me",
          kind: "paragraph",
          visibility: "officers",
          whoDecides: "chapter",
          whoEdits: "member-and-officers",
          sortOrder: 99,
        })
        .returning({ id: profileFields.id });
      const longEmail = await member("Email");
      const longAnswer = await member("Answer");
      const fine = await member("Fine");

      const result = await saveMemberRows(db, { memberId: officer.id }, [
        {
          memberId: longEmail.id,
          email: `${"a".repeat(250)}@example.test`,
        },
        {
          memberId: longAnswer.id,
          answers: { [field!.id]: "a".repeat(2001) },
        },
        {
          memberId: fine.id,
          email: "changed@example.test",
          answers: { [field!.id]: "Biology" },
        },
      ]);

      expect(result).not.toBeNull();
      expect(result!.saved).toEqual([fine.id]);
      expect(result!.failed).toHaveLength(2);
      expect(result!.failed).toEqual(
        expect.arrayContaining([
          {
            memberId: longEmail.id,
            field: "email",
            message: "Enter an email address, like name@example.com.",
          },
          {
            memberId: longAnswer.id,
            field: field!.id,
            message: "Keep the about me to 2,000 characters or fewer.",
          },
        ]),
      );
      const stored = await db
        .select({ id: members.id, email: members.email })
        .from(members);
      const emailOf = (id: string) => stored.find((m) => m.id === id)?.email;
      expect(emailOf(fine.id)).toBe("changed@example.test");
      expect(emailOf(longEmail.id)).toBe("email@example.test");
      expect(
        await db
          .select({
            memberId: profileAnswers.memberId,
            value: profileAnswers.value,
          })
          .from(profileAnswers),
      ).toEqual([{ memberId: fine.id, value: "Biology" }]);
    } finally {
      await close();
    }
  });
});
