import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { getActor } from "@/server/actions/actor.ts";
import { saveTwoStepSettingsAsSystemAdmin } from "@/server/actions/two-step.ts";
import {
  accounts,
  admins,
  auditLog,
  members,
  sessions,
} from "@/server/db/schema.ts";
import { seed, seedAccounts, seedMembers } from "@/server/db/seed.ts";
import {
  getTwoStepSettings,
  mustSetUpTwoStep,
  twoStepCounts,
  twoStepRule,
} from "@/server/two-step.ts";
import { createTestDb } from "../support/db.ts";

// The system admin's two-step rules and what they ask of one account.
let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
  await seed(t.db);
});
afterEach(() => t.close());

const member = { account: seedAccounts[1].id, id: seedMembers[1].id };
const save = (input: unknown) => saveTwoStepSettingsAsSystemAdmin(t.db, input);

it("starts Off for everyone and admins, with authenticator apps allowed", async () => {
  expect(await getTwoStepSettings(t.db)).toEqual({
    everyone: "off",
    admins: "off",
    app: true,
    email: false,
  });
  expect((await twoStepRule(t.db, member.account))?.level).toBe("off");
});

it("refuses admins lower than everyone, and no kind at all", async () => {
  expect(
    await save({
      everyone: "required",
      admins: "optional",
      app: true,
      email: false,
    }),
  ).toMatchObject({ ok: false, error: "invalid-input" });
  expect(
    await save({ everyone: "off", admins: "off", app: false, email: false }),
  ).toMatchObject({ ok: false, error: "invalid-input" });
  expect((await getTwoStepSettings(t.db)).everyone).toBe("off");
});

it("gives admins the admins' rule and logs the change", async () => {
  await t.db.delete(admins).where(eq(admins.memberId, member.id));
  expect(
    await save({
      everyone: "optional",
      admins: "required",
      app: true,
      email: true,
    }),
  ).toEqual({ ok: true, data: undefined });
  expect((await twoStepRule(t.db, member.account))?.level).toBe("optional");
  await t.db.insert(admins).values({ memberId: member.id });
  expect(await twoStepRule(t.db, member.account)).toMatchObject({
    level: "required",
    app: true,
    email: true,
  });
  const [entry] = await t.db.select().from(auditLog);
  expect(entry.summary).toBe(
    "Set two-step sign-in to required for admins, optional for members",
  );
});

it("holds a member back until they set it up, only while it's required", async () => {
  await t.db.delete(admins).where(eq(admins.memberId, member.id));
  await t.db.insert(sessions).values({
    id: "session",
    userId: member.account,
    token: "token",
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const signedIn = async () => ({ id: member.account, sessionId: "session" });
  await save({
    everyone: "optional",
    admins: "optional",
    app: true,
    email: false,
  });
  expect(await getActor(new Headers(), t.db, signedIn)).not.toBeNull();

  await save({
    everyone: "required",
    admins: "required",
    app: true,
    email: false,
  });
  expect(await mustSetUpTwoStep(t.db, { id: member.account })).toBe(true);
  expect(await getActor(new Headers(), t.db, signedIn)).toBeNull();

  await t.db
    .update(accounts)
    .set({ twoFactorEnabled: true })
    .where(eq(accounts.id, member.account));
  expect(
    await mustSetUpTwoStep(t.db, {
      id: member.account,
      twoFactorEnabled: true,
    }),
  ).toBe(false);
  expect((await twoStepCounts(t.db)).everyone.setUp).toBe(1);
});

it("counts nobody who was removed from the chapter", async () => {
  await t.db.delete(admins);
  await t.db.insert(admins).values({ memberId: member.id });
  await t.db
    .update(accounts)
    .set({ twoFactorEnabled: true })
    .where(eq(accounts.id, member.account));
  const before = await twoStepCounts(t.db);
  expect(before).toMatchObject({
    everyone: { setUp: 1 },
    admins: { setUp: 1, notSetUp: 0 },
  });
  await t.db
    .update(members)
    .set({ removedAt: new Date() })
    .where(eq(members.id, member.id));
  expect(await twoStepCounts(t.db)).toEqual({
    everyone: { setUp: 0, notSetUp: before.everyone.notSetUp },
    admins: { setUp: 0, notSetUp: 0 },
  });
});
