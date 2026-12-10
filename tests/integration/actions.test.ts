import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { renameGroup } from "@/server/actions/groups.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { admins, auditLog, groups, members } from "@/server/db/schema.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
let actor: { memberId: string };
beforeEach(async () => {
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  await t.db.insert(admins).values({ memberId: member.id });
  actor = { memberId: member.id };
});
afterEach(async () => {
  unpinClock();
  await t.close();
});

it("refuses with not-found for a group that doesn't exist, and writes no audit entry", async () => {
  expect(
    await renameGroup(t.db, actor, {
      groupId: "00000000-0000-4000-8000-0000000000ff",
      name: "Fellowship",
    }),
  ).toEqual({ ok: false, error: "not-found" });
  expect(await t.db.select().from(auditLog)).toEqual([]);
});

it('puts errors about the input as a whole under the key ""', async () => {
  const result = await renameGroup(t.db, actor, "not an object");
  expect(result).toMatchObject({ ok: false, error: "invalid-input" });
  if (result.ok || result.error !== "invalid-input") return;
  expect(result.fieldErrors[""]?.length).toBeGreaterThan(0);
});

it("keeps a member who made changes from being deleted, so the log always says who", async () => {
  const [group] = await t.db
    .insert(groups)
    .values({ name: "Service Committee" })
    .returning();
  await renameGroup(t.db, actor, { groupId: group.id, name: "Service" });
  await t.db.delete(admins).where(eq(admins.memberId, actor.memberId));
  await expect(
    t.db.delete(members).where(eq(members.id, actor.memberId)),
  ).rejects.toThrow();
  expect(await t.db.select().from(auditLog)).toHaveLength(1);
});
