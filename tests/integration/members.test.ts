import { afterEach, beforeEach, expect, it } from "vitest";
import { addMember } from "@/server/actions/members.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  admins,
  auditLog,
  members,
  terms,
} from "@/server/db/schema.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
let actor: { memberId: string };
let active: string;
beforeEach(async () => {
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  await t.db.insert(admins).values({ memberId: member.id });
  await t.db.insert(terms).values({
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  [{ id: active }] = await t.db
    .insert(accountTypes)
    .values({ name: "Active" })
    .returning();
  actor = { memberId: member.id };
});
afterEach(async () => {
  unpinClock();
  await t.close();
});

it("adds one member and writes one audit entry when the same form is sent twice", async () => {
  const input = {
    id: "00000000-0000-4000-8000-0000000000a1",
    firstName: "Robin",
    lastName: "Vale",
    accountTypeId: active,
  };
  const first = await addMember(t.db, actor, input);
  const retry = await addMember(t.db, actor, input);
  expect(first).toMatchObject({ ok: true, data: { id: input.id } });
  expect(retry).toMatchObject({ ok: true, data: { id: input.id } });
  expect(await t.db.select().from(members)).toHaveLength(2);
  expect(await t.db.select().from(auditLog)).toHaveLength(1);
});

it("refuses an id that belongs to another member, and changes nothing", async () => {
  const result = await addMember(t.db, actor, {
    id: actor.memberId,
    firstName: "Robin",
    lastName: "Vale",
    accountTypeId: active,
  });
  expect(result).toMatchObject({ ok: false, error: "invalid-input" });
  expect(await t.db.select().from(members)).toHaveLength(1);
  expect(await t.db.select().from(auditLog)).toEqual([]);
});

it("refuses a status that was deleted while the form was open, and adds nobody", async () => {
  await t.db
    .update(accountTypes)
    .set({ deletedAt: new Date("2027-02-10T19:00:00Z") });
  const result = await addMember(t.db, actor, {
    firstName: "Robin",
    lastName: "Vale",
    accountTypeId: active,
  });
  expect(result).toEqual({ ok: false, error: "not-found" });
  expect(await t.db.select().from(members)).toHaveLength(1);
  expect(await t.db.select().from(auditLog)).toEqual([]);
});
