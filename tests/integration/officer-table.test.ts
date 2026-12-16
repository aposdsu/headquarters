import { afterAll, beforeAll, expect, it } from "vitest";
import { createAccount } from "@/server/accounts.ts";
import { saveMemberRows } from "@/server/actions/officer-table.ts";
import { admins, featureSwitches, members } from "@/server/db/schema.ts";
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
  }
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
