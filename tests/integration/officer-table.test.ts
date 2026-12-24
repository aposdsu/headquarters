import { afterAll, beforeAll, expect, it } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import { saveMemberRows } from "@/server/actions/officer-table.ts";
import {
  admins,
  featureSwitches,
  invitations,
  members,
  profileFields,
} from "@/server/db/schema.ts";
import { getPendingEmailChange } from "@/server/email-change.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { loadOfficerTable } from "@/server/members/table.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { profileViewer } from "@/server/profile-fields.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
const switches = process.env.APP_SWITCHES;
beforeAll(async () => {
  // Only the database's switches, so this test can turn one off.
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
});
afterAll(async () => {
  if (switches !== undefined) process.env.APP_SWITCHES = switches;
  await t.close();
});

it("sends nothing about anyone's account to a viewer who doesn't run the roster", async () => {
  const [viewer] = await t.db
    .insert(members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  await t.db.insert(members).values({
    firstName: "Sam",
    lastName: "Rowe",
    email: "sam@example.test",
    emailBouncedAt: new Date(),
  });
  const access = await loadAccess(t.db, viewer!.id);
  const table = await loadOfficerTable(
    t.db,
    access,
    await profileViewer(t.db, access),
  );
  expect(table.members.length).toBeGreaterThan(0);
  for (const m of table.members) {
    expect(m.values["two-step"]).toBeNull();
    expect(m.values["email-bounces"]).toBeNull();
    expect(m.values["full-first-name"]).toBeNull();
    expect(m.bounced).toBe(false);
    expect(m.bouncedOn).toBeNull();
  }
});

it("says since when an email bounces, for whoever can mark it as working, but not for someone still invited", async () => {
  const [officer, bouncing, invited] = await t.db
    .insert(members)
    .values([
      { firstName: "Wren", lastName: "Boss" },
      {
        firstName: "Kai",
        lastName: "Moss",
        email: "kai@example.test",
        emailBouncedAt: new Date("2027-03-13T20:00:00Z"),
      },
      {
        firstName: "Lee",
        lastName: "Park",
        email: "lee@example.test",
        emailBouncedAt: new Date("2027-03-13T20:00:00Z"),
      },
    ])
    .returning();
  await t.db.insert(admins).values({ memberId: officer!.id });
  const sentAt = new Date();
  await t.db.insert(invitations).values({
    memberId: invited!.id,
    tokenHash: "still-invited",
    sentAt,
    expiresAt: sentAt,
  });
  const access = await loadAccess(t.db, officer!.id);
  const table = await loadOfficerTable(
    t.db,
    access,
    await profileViewer(t.db, access),
  );
  const row = (id: string) => table.members.find((m) => m.id === id);
  expect(row(bouncing!.id)).toMatchObject({
    firstName: "Kai",
    bounced: true,
    bouncedOn: "Mar 13",
  });
  expect(row(invited!.id)).toMatchObject({ bounced: true, bouncedOn: null });
  expect(row(officer!.id)).toMatchObject({ bounced: false, bouncedOn: null });
});

it("sends a link for a signed-in member's new email instead of saving it, only for an officer who may force a password reset", async () => {
  const [officer] = await t.db
    .insert(members)
    .values({ firstName: "Ada", lastName: "Boss" })
    .returning();
  await t.db.insert(admins).values({ memberId: officer!.id });
  const email = "jo@example.test";
  const { id: accountId } = await createAccount(t.db, {
    email,
    password: "a-long-made-up-password",
    name: "Jo",
  });
  const [jo] = await t.db
    .insert(members)
    .values({ firstName: "Jo", lastName: "Lee", email, accountId })
    .returning();
  const load = async () => {
    const access = await loadAccess(t.db, officer!.id);
    const table = await loadOfficerTable(
      t.db,
      access,
      await profileViewer(t.db, access),
    );
    return table.members.find((m) => m.id === jo!.id)!;
  };
  const save = () =>
    saveMemberRows(t.db, { memberId: officer!.id }, [
      { memberId: jo!.id, email: "jo.new@example.test" },
    ]);

  // The switch is off, so there's no link to send and no cell to edit.
  await t.db
    .insert(featureSwitches)
    .values({ name: "force-password-reset", state: "off" });
  clearSwitchCache();
  expect((await load()).emailEditable).toBe(false);
  expect((await save())?.failed).toHaveLength(1);

  await t.db.update(featureSwitches).set({ state: "everyone" });
  clearSwitchCache();
  expect((await load()).emailEditable).toBe(true);
  expect(await save()).toMatchObject({
    failed: [],
    invited: [],
    linked: ["jo.new@example.test"],
  });
  expect((await load()).values.email).toBe(email);
  expect((await getPendingEmailChange(t.db, jo!.id))?.email).toBe(
    "jo.new@example.test",
  );
});

it("reports a cell that's too long as its own row's failure and saves the others", async () => {
  await t.db
    .insert(featureSwitches)
    .values({ name: "roster", state: "everyone" })
    .onConflictDoUpdate({
      target: featureSwitches.name,
      set: { state: "everyone" },
    });
  clearSwitchCache();
  const [officer, longEmail, longAnswer, fine] = await t.db
    .insert(members)
    .values([
      { firstName: "Olive", lastName: "Officer" },
      { firstName: "Ed", lastName: "Email" },
      { firstName: "Ann", lastName: "Answer" },
      { firstName: "Fay", lastName: "Fine" },
    ])
    .returning();
  await t.db.insert(admins).values({ memberId: officer!.id });
  const [field] = await t.db
    .insert(profileFields)
    .values({
      name: "Hometown",
      kind: "short-text",
      visibility: "everyone",
      whoDecides: "chapter",
      whoEdits: "member-and-officers",
      sortOrder: 900,
    })
    .returning();
  const result = await saveMemberRows(t.db, { memberId: officer!.id }, [
    { memberId: longEmail!.id, email: `${"x".repeat(260)}@example.test` },
    { memberId: longAnswer!.id, answers: { [field!.id]: "x".repeat(2001) } },
    { memberId: fine!.id, answers: { [field!.id]: "San Diego" } },
  ]);
  expect(result?.saved).toEqual([fine!.id]);
  expect(result?.failed).toEqual([
    {
      memberId: longEmail!.id,
      field: "email",
      message: "Enter an email address, like name@example.com.",
    },
    {
      memberId: longAnswer!.id,
      field: field!.id,
      message: expect.stringMatching(/characters/),
    },
  ]);
});
