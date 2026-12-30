import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { saveMemberRows } from "../../server/actions/officer-table.ts";
import { filterMembers } from "../../server/members/filter-members.ts";
import { loadAccess } from "../../server/permissions/check.ts";
import {
  accountTypes,
  grants,
  memberAccountTypes,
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

describe("a saved filter on a removed field", () => {
  it("Confirm a filter on the day members last signed in to APOonline covers nobody, so a group email never reaches more people than chosen", async () => {
    const { db, close } = await createTestDb();
    try {
      const [term] = await db
        .insert(terms)
        .values(currentTestTerm())
        .returning({ id: terms.id });
      const [officer] = await db
        .insert(members)
        .values({
          firstName: "Pat",
          lastName: "Officer",
          email: "officer@example.test",
        })
        .returning({ id: members.id });
      const [role] = await db
        .insert(roles)
        .values({ name: "Roster" })
        .returning({ id: roles.id });
      await db
        .insert(rolePermissions)
        .values({ roleId: role!.id, permission: "manage-the-roster" });
      await db
        .insert(grants)
        .values({ roleId: role!.id, termId: term!.id, memberId: officer!.id });
      const [field] = await db
        .select({ id: profileFields.id })
        .from(profileFields)
        .where(eq(profileFields.key, "last-signed-in-apoonline"));
      // The import still keeps the date.
      await db.insert(profileAnswers).values({
        memberId: officer!.id,
        fieldId: field!.id,
        value: "2026-11-30",
      });

      const access = await loadAccess(db, officer!.id);
      for (const [condition, value] of [
        ["after", "2000-01-01"],
        ["before", "2100-01-01"],
      ] as const) {
        expect(
          await filterMembers(db, access, {
            rows: [{ column: field!.id, condition, value }],
          }),
          condition,
        ).toEqual([]);
      }
      expect(await filterMembers(db, access, {})).toEqual([officer!.id]);
    } finally {
      await close();
    }
  });
});

describe("changing statuses without Manage the roster", () => {
  let savedSwitches: string | undefined;
  beforeEach(() => {
    savedSwitches = process.env.APP_SWITCHES;
    process.env.APP_SWITCHES = "on";
  });
  afterEach(() => {
    if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
    else process.env.APP_SWITCHES = savedSwitches;
  });

  /** An officer with only Change a member's status, and members who are PNMs. */
  async function statusOfficer() {
    const { db, close } = await createTestDb();
    const [term] = await db
      .insert(terms)
      .values(currentTestTerm())
      .returning({ id: terms.id });
    const types = await db
      .insert(accountTypes)
      .values([
        { name: "Pledge", pluralName: "Pledges" },
        { name: "Brother", pluralName: "Brothers" },
      ])
      .returning({ id: accountTypes.id });
    const [pledge, brother] = [types[0]!.id, types[1]!.id];
    let n = 0;
    const member = async (accountTypeId?: string) => {
      const [row] = await db
        .insert(members)
        .values({
          firstName: "Pat",
          lastName: `Person${++n}`,
          email: `person${n}@example.test`,
        })
        .returning({ id: members.id });
      if (accountTypeId) {
        await db
          .insert(memberAccountTypes)
          .values({ memberId: row!.id, termId: term!.id, accountTypeId });
      }
      return row!.id;
    };
    const officer = await member();
    const [role] = await db
      .insert(roles)
      .values({ name: "Statuses" })
      .returning({ id: roles.id });
    await db
      .insert(rolePermissions)
      .values({ roleId: role!.id, permission: "change-a-members-status" });
    await db
      .insert(grants)
      .values({ roleId: role!.id, termId: term!.id, memberId: officer });
    const typeOf = async (memberId: string) =>
      (
        await db
          .select({ type: memberAccountTypes.accountTypeId })
          .from(memberAccountTypes)
          .where(eq(memberAccountTypes.memberId, memberId))
      )[0]?.type;
    return {
      db,
      close,
      actor: { memberId: officer },
      pledge,
      brother,
      member,
      typeOf,
    };
  }

  it("Confirm someone with Change a member's status but not Manage the roster can save a status from the officer table, and nothing else", async () => {
    const w = await statusOfficer();
    try {
      const a = await w.member(w.pledge);
      const b = await w.member(w.pledge);
      const c = await w.member(w.pledge);
      const d = await w.member(w.pledge);

      const result = await saveMemberRows(w.db, w.actor, [
        { memberId: a, status: w.brother },
        { memberId: b, email: "changed@example.test" },
        { memberId: c, positionIds: [] },
        { memberId: d, answers: { [randomUUID()]: "Biology" } },
      ]);

      expect(result).toMatchObject({
        saved: [a],
        failed: [
          { memberId: b, field: "email" },
          { memberId: c, field: "position" },
          { memberId: d, field: "answers" },
        ],
      });
      expect(await w.typeOf(a)).toBe(w.brother);
    } finally {
      await w.close();
    }
  });

  it("Confirm changing several statuses at once leaves a deleted member's as it was and saves the others", async () => {
    const w = await statusOfficer();
    try {
      const goes = await w.member(w.pledge);
      const stays = await w.member(w.pledge);
      await w.db
        .update(members)
        .set({ removedAt: new Date(), deletedAt: new Date(), email: null })
        .where(eq(members.id, goes));

      const result = await saveMemberRows(
        w.db,
        w.actor,
        [goes, stays].map((memberId) => ({ memberId, status: w.brother })),
      );

      expect(result).toMatchObject({
        saved: [stays],
        failed: [{ memberId: goes }],
      });
      expect(await w.typeOf(goes)).toBe(w.pledge);
      expect(await w.typeOf(stays)).toBe(w.brother);
    } finally {
      await w.close();
    }
  });
});
