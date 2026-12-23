import { afterEach, beforeEach, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  graduateMembers,
  setGraduationOrder,
} from "@/server/actions/graduation.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  admins,
  groups,
  memberAccountTypeChanges,
  memberAccountTypes,
  members,
  positionHolders,
  positions,
  terms,
} from "@/server/db/schema.ts";
import { loadOfficerTable } from "@/server/members/table.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { profileViewer } from "@/server/profile-fields.ts";
import { createTestDb } from "../support/db.ts";

let t: Awaited<ReturnType<typeof createTestDb>>;
const switches = process.env.APP_SWITCHES;
beforeEach(async () => {
  process.env.APP_SWITCHES = "on";
  pinClock(new Date("2027-02-10T20:00:00Z"));
  t = await createTestDb();
});
afterEach(async () => {
  unpinClock();
  if (switches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = switches;
  await t.close();
});

async function world() {
  const [now, later] = await t.db
    .insert(terms)
    .values([
      {
        name: "Spring 2027",
        startsOn: "2027-01-19",
        endsOn: "2027-05-14",
        isCurrent: true,
      },
      { name: "Fall 2027", startsOn: "2027-08-23", endsOn: "2027-12-17" },
    ])
    .returning();
  const [first, second, third] = await t.db
    .insert(accountTypes)
    .values(
      ["First", "Second", "Third"].map((name, i) => ({
        name: `${name} T`,
        pluralName: `${name}s T`,
        sortOrder: 100 + i,
      })),
    )
    .returning();
  const [admin, person] = await t.db
    .insert(members)
    .values([
      { firstName: "Ada", lastName: "Boss" },
      { firstName: "Sam", lastName: "Rowe" },
    ])
    .returning();
  await t.db.insert(admins).values({ memberId: admin!.id });
  await t.db.insert(memberAccountTypes).values({
    memberId: person!.id,
    termId: now!.id,
    accountTypeId: first!.id,
  });
  const actor = { memberId: admin!.id };
  const setOrder = async (accountTypeIds: string[]) => {
    const r = await setGraduationOrder(t.db, actor, { accountTypeIds });
    expect(r.ok, JSON.stringify(r)).toBe(true);
  };
  const graduate = (termId: string) =>
    graduateMembers(t.db, actor, {
      termId,
      members: [{ id: person!.id, from: first!.id, to: second!.id }],
    });
  const graduation = async () => {
    const access = await loadAccess(t.db, admin!.id);
    const viewer = await profileViewer(t.db, access);
    return (await loadOfficerTable(t.db, access, viewer)).graduation;
  };
  const changes = () =>
    t.db
      .select()
      .from(memberAccountTypeChanges)
      .where(eq(memberAccountTypeChanges.memberId, person!.id));
  return {
    now: now!.id,
    later: later!.id,
    types: [first!.id, second!.id, third!.id],
    person: person!.id,
    setOrder,
    graduate,
    graduation,
    changes,
  };
}

it("records the day someone graduated part way through the term, as any other status change does", async () => {
  const w = await world();
  await w.setOrder(w.types);
  expect(await w.graduate(w.later)).toMatchObject({ ok: true });
  // A term that hasn't started has no day part way through it.
  expect(await w.changes()).toEqual([]);

  expect(await w.graduate(w.now)).toMatchObject({
    ok: true,
    data: { graduated: [w.person] },
  });
  expect(await w.changes()).toEqual([
    { memberId: w.person, termId: w.now, changedOn: "2027-02-10" },
  ]);
});

it("tells a changed order apart from a changed status when it leaves someone as they are", async () => {
  const w = await world();
  const [first, second, third] = w.types;
  await w.setOrder([first!, third!, second!]);
  expect(await w.graduate(w.now)).toMatchObject({
    data: { graduated: [], skipped: { statusChanged: 0, orderChanged: 1 } },
  });

  await w.setOrder(w.types);
  await w.graduate(w.now);
  expect(await w.graduate(w.now)).toMatchObject({
    data: { graduated: [], skipped: { statusChanged: 1, orderChanged: 0 } },
  });
});

it("shows the officer each open term's statuses and who holds a position in it, with or without an order", async () => {
  const w = await world();
  expect(await w.graduation()).toMatchObject({ order: [], canSetOrder: true });

  await w.setOrder(w.types);
  const [group] = await t.db
    .insert(groups)
    .values({ name: "Made-up board" })
    .returning();
  const [position] = await t.db
    .insert(positions)
    .values({ name: "Made-up chair", groupId: group!.id })
    .returning();
  await t.db.insert(positionHolders).values({
    positionId: position!.id,
    memberId: w.person,
    termId: w.later,
  });
  const graduation = await w.graduation();
  expect(graduation).toMatchObject({
    order: w.types,
    terms: [{ id: w.now }, { id: w.later }],
    statuses: { [w.now]: { [w.person]: w.types[0] } },
  });
  expect(graduation!.holders).toEqual({ [w.later]: { [w.person]: "Sam" } });
});
