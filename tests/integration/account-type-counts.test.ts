import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { listAccountTypes } from "@/server/account-types.ts";
import { deleteAccountType } from "@/server/actions/account-types.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  admins,
  featureSwitches,
  memberAccountTypes,
  members,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { createTestDb } from "../support/db.ts";

// Someone can have one account type this term and another next term, and next
// term can be marked current early. The count on Account types is this term's.

let t: Awaited<ReturnType<typeof createTestDb>>;
let ids: Record<
  "spring" | "summer" | "pnm" | "active" | "admin" | "maya",
  string
>;
let saved: string | undefined;
beforeEach(async () => {
  saved = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  const db = t.db;
  await db
    .insert(featureSwitches)
    .values({ name: "chapter-setup", state: "everyone" });
  const [spring, summer] = await db
    .insert(terms)
    .values([
      { name: "Spring 2027", startsOn: "2027-01-19", endsOn: "2027-05-14" },
      {
        name: "Summer 2027",
        startsOn: "2027-06-01",
        endsOn: "2027-08-14",
        isCurrent: true,
      },
    ])
    .returning();
  const [pnm, active] = await db
    .insert(accountTypes)
    .values([
      { name: "PNM", sortOrder: 1 },
      { name: "Active", sortOrder: 2 },
    ])
    .returning();
  const [admin, maya] = await db
    .insert(members)
    .values([
      { firstName: "Diego", lastName: "Flores" },
      { firstName: "Maya", lastName: "Chen" },
    ])
    .returning();
  await db.insert(admins).values({ memberId: admin.id });
  // Maya is a PNM this term and an Active from summer on.
  await db.insert(memberAccountTypes).values([
    { memberId: maya.id, termId: spring.id, accountTypeId: pnm.id },
    { memberId: maya.id, termId: summer.id, accountTypeId: active.id },
  ]);
  ids = {
    spring: spring.id,
    summer: summer.id,
    pnm: pnm.id,
    active: active.id,
    admin: admin.id,
    maya: maya.id,
  };
});
afterEach(async () => {
  unpinClock();
  clearSwitchCache();
  await t.close();
  if (saved === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = saved;
});

const counts = async () =>
  Object.fromEntries(
    (await listAccountTypes(t.db)).map((a) => [a.name, a.memberCount]),
  );

it("counts each member once, by the term that includes today, whichever is marked current", async () => {
  expect(await counts()).toEqual({ PNM: 1, Active: 0 });
});

it("counts by the term marked current between terms", async () => {
  pinClock(new Date("2027-05-20T20:00:00Z"));
  expect(await counts()).toEqual({ PNM: 0, Active: 1 });
});

it("leaves out members removed from the chapter, as the Members list does", async () => {
  await t.db
    .update(members)
    .set({ removedAt: new Date("2027-02-01T20:00:00Z") })
    .where(eq(members.id, ids.maya));
  expect(await counts()).toEqual({ PNM: 0, Active: 0 });
  // Nobody can give them another type first.
  const r = await deleteAccountType(
    t.db,
    { memberId: ids.admin },
    { id: ids.pnm },
  );
  expect(r.ok, JSON.stringify(r)).toBe(true);
});

it("refuses to delete a type members have only in a term that hasn't started, naming the first", async () => {
  const [fall] = await t.db
    .insert(terms)
    .values({ name: "Fall 2027", startsOn: "2027-08-23", endsOn: "2027-12-17" })
    .returning();
  await t.db.insert(memberAccountTypes).values({
    memberId: ids.maya,
    termId: fall.id,
    accountTypeId: ids.active,
  });
  await t.db.update(terms).set({ isCurrent: false });
  await t.db
    .update(terms)
    .set({ isCurrent: true })
    .where(eq(terms.id, ids.spring));
  const why = async () => {
    const r = await deleteAccountType(
      t.db,
      { memberId: ids.admin },
      { id: ids.active },
    );
    return !r.ok && r.error === "invalid-input" ? r.fieldErrors.id?.[0] : r.ok;
  };
  expect(await why()).toBe(
    "1 member has it in Summer 2027. Give them another status first.",
  );
  // Once summer is over it's only a record of the past.
  await t.db
    .delete(memberAccountTypes)
    .where(eq(memberAccountTypes.termId, fall.id));
  pinClock(new Date("2027-08-15T20:00:00Z"));
  await t.db.update(terms).set({ isCurrent: false });
  expect(await why()).toBe(true);
});

it("still refuses to delete a type members have in the term marked current, naming that term", async () => {
  expect(
    await deleteAccountType(
      t.db,
      { memberId: ids.admin },
      {
        id: ids.active,
      },
    ),
  ).toEqual({
    ok: false,
    error: "invalid-input",
    fieldErrors: {
      id: ["1 member has it in Summer 2027. Give them another status first."],
    },
  });
  await t.db
    .delete(memberAccountTypes)
    .where(eq(memberAccountTypes.termId, ids.summer));
  const r = await deleteAccountType(
    t.db,
    { memberId: ids.admin },
    { id: ids.active },
  );
  expect(r.ok, JSON.stringify(r)).toBe(true);
});
