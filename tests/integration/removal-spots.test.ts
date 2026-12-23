import { and, eq, isNull } from "drizzle-orm";
import { afterEach, beforeEach, expect, it } from "vitest";
import { addFee, recordPayment, setDues } from "@/server/actions/dues.ts";
import { signUpForEvent, volunteerToChair } from "@/server/actions/events.ts";
import {
  deleteAccount,
  describeRemoval,
  removeMember,
  restoreMember,
} from "@/server/actions/members.ts";
import { joinWaitlist } from "@/server/actions/waitlist.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  auditLog,
  eventCarRiders,
  eventCars,
  events,
  eventSignUps,
  eventWaitlist,
  featureSwitches,
  grants,
  groups,
  memberAccountTypes,
  members,
  notifications,
  outbox,
  positionHolders,
  positions,
  rolePermissions,
  roles,
  taskAudiences,
  taskCompletions,
  tasks,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import type { Permission } from "@/server/permissions/list.ts";
import { createTestDb } from "../support/db.ts";

// What removing a member would change, as the confirmation lists it, and that
// removing gives up their places at events the way cancelling does.

let t: Awaited<ReturnType<typeof createTestDb>>;
let saved: string | undefined;
let spring: string;
let service: string;
let officer: { memberId: string };
let jordan: string;

const NOW = new Date("2027-02-10T20:00:00Z");

async function person(firstName: string, ...permissions: Permission[]) {
  const [m] = await t.db
    .insert(members)
    .values({ firstName, lastName: "Test" })
    .returning();
  if (permissions.length) {
    const [role] = await t.db
      .insert(roles)
      .values({ name: `Role ${m.id}` })
      .returning();
    await t.db
      .insert(rolePermissions)
      .values(
        permissions.map((permission) => ({ roleId: role.id, permission })),
      );
    await t.db
      .insert(grants)
      .values({ roleId: role.id, termId: spring, memberId: m.id });
  }
  return m.id;
}

/** An event with these members on its list. */
async function event(
  title: string,
  day: string,
  on: string[],
  more: Partial<typeof events.$inferInsert> = {},
) {
  const [e] = await t.db
    .insert(events)
    .values({
      title,
      startsAt: new Date(`${day}T18:00:00Z`),
      endsAt: new Date(`${day}T20:00:00Z`),
      ...more,
    })
    .returning();
  for (const memberId of on) {
    await t.db.insert(eventSignUps).values({ eventId: e.id, memberId });
  }
  return e.id;
}

const wait = (eventId: string, memberId: string, minute = 0) =>
  t.db.insert(eventWaitlist).values({
    eventId,
    memberId,
    joinedAt: new Date(NOW.getTime() - 3_600_000 + minute * 60_000),
  });

const onList = async (eventId: string) =>
  (
    await t.db
      .select({ id: eventSignUps.memberId })
      .from(eventSignUps)
      .where(
        and(
          eq(eventSignUps.eventId, eventId),
          isNull(eventSignUps.cancelledAt),
        ),
      )
  ).map((r) => r.id);

async function task(
  title: string,
  memberId: string,
  more: Partial<typeof tasks.$inferInsert> = {},
) {
  const [made] = await t.db
    .insert(tasks)
    .values({ title, termId: spring, dueOn: "2027-03-01", ...more })
    .returning();
  await t.db.insert(taskAudiences).values({ taskId: made.id, memberId });
  return made.id;
}

const describe = async (as = officer) => {
  const r = await describeRemoval(t.db, as, { memberId: jordan });
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data;
};

const remove = async () => {
  const r = await removeMember(t.db, officer, { memberId: jordan });
  expect(r.ok, JSON.stringify(r)).toBe(true);
};

beforeEach(async () => {
  saved = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
  pinClock(NOW);
  for (const name of [
    "remove-members",
    "roster",
    "events",
    "waiting-list",
    "carpools",
    "google-calendars",
    "calendar-adding",
    "tasks",
    "dues",
  ]) {
    await t.db.insert(featureSwitches).values({ name, state: "everyone" });
  }
  clearSwitchCache();
  const [term] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning();
  spring = term.id;
  const [group] = await t.db
    .insert(groups)
    .values({ name: "Service" })
    .returning();
  service = group.id;
  officer = { memberId: await person("Diego", "remove-members") };
  jordan = await person("Jordan");
});

afterEach(async () => {
  unpinClock();
  clearSwitchCache();
  if (saved === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = saved;
  await t.close();
});

it("says there's nothing only after finding no positions, sign-ups or tasks", async () => {
  expect(await describe()).toEqual({
    positions: [],
    events: { count: 0, first: null },
    tasks: { count: 0, titles: [] },
    owedCents: "hidden",
    losesCalendars: false,
    keepsCalendars: { emails: 0, why: [] },
  });
});

it("lists positions in terms that haven't ended, soonest first, without past terms or deleted positions", async () => {
  const [past, fall] = await t.db
    .insert(terms)
    .values([
      { name: "Fall 2026", startsOn: "2026-08-24", endsOn: "2026-12-11" },
      { name: "Fall 2027", startsOn: "2027-08-23", endsOn: "2027-12-10" },
    ])
    .returning();
  const [historian, treasurer, gone] = await t.db
    .insert(positions)
    .values([
      { groupId: service, name: "Historian" },
      { groupId: service, name: "Treasurer" },
      { groupId: service, name: "Old post", deletedAt: NOW },
    ])
    .returning();
  await t.db.insert(positionHolders).values([
    { positionId: historian.id, memberId: jordan, termId: past.id },
    { positionId: treasurer.id, memberId: jordan, termId: fall.id },
    { positionId: historian.id, memberId: jordan, termId: spring },
    { positionId: gone.id, memberId: jordan, termId: spring },
  ]);
  expect((await describe()).positions).toEqual([
    { name: "Historian", term: "Spring 2027" },
    { name: "Treasurer", term: "Fall 2027" },
  ]);
});

it("counts upcoming sign-ups and waiting-list places, soonest first, leaving out past, cancelled and given-up ones", async () => {
  await event("Later cleanup", "2027-04-01", [jordan]);
  await event("Beach cleanup", "2027-03-02", [jordan]);
  await wait(await event("Full house", "2027-03-20", []), jordan);
  await event("Last week", "2027-02-03", [jordan]);
  await event("Called off", "2027-03-03", [jordan], { cancelledAt: NOW });
  const left = await event("Changed my mind", "2027-03-01", [jordan]);
  await t.db
    .update(eventSignUps)
    .set({ cancelledAt: NOW })
    .where(eq(eventSignUps.eventId, left));
  expect((await describe()).events).toEqual({
    count: 3,
    first: "Beach cleanup, Tue, Mar 2",
  });
});

it("counts an event the officer can't see without naming it", async () => {
  const hidden = {
    whoCanSee: { accountTypeIds: [], groupIds: [service], positionIds: [] },
  };
  await event("Exec retreat", "2027-03-02", [jordan], hidden);
  expect((await describe()).events).toEqual({ count: 1, first: null });
  await event("Beach cleanup", "2027-03-09", [jordan]);
  expect((await describe()).events).toEqual({
    count: 2,
    first: "Beach cleanup, Tue, Mar 9",
  });
});

it("lists open tasks, never a done or closed one or the dues task", async () => {
  await task("Sign the risk waiver", jordan, { dueOn: "2027-03-09" });
  await task("Spring transcript", jordan);
  await task("Pay Spring 2027 dues", jordan, {
    how: "dues",
    duesTermId: spring,
  });
  const done = await task("Meet your big", jordan);
  await t.db.insert(taskCompletions).values({ taskId: done, memberId: jordan });
  await task("Someone else's", officer.memberId);
  expect((await describe()).tasks).toEqual({
    count: 2,
    titles: ["Spring transcript", "Sign the risk waiver"],
  });
});

it("counts a task for a past event the officer can't see without naming the event", async () => {
  // They were on its list and never checked in, so HQ asks for their attendance.
  await event("Exec retreat", "2027-02-03", [jordan], {
    whoCanSee: { accountTypeIds: [], groupIds: [service], positionIds: [] },
  });
  // They run this one, so HQ asks them to close it.
  await event("Exec dinner", "2027-02-04", [], {
    organiserMemberId: jordan,
    whoCanSee: { accountTypeIds: [], groupIds: [service], positionIds: [] },
  });
  await event("Beach cleanup", "2027-02-05", [jordan]);
  const impact = await describe();
  expect(impact.tasks).toEqual({
    count: 3,
    titles: ["Submit attendance for Beach cleanup"],
  });
  expect(JSON.stringify(impact)).not.toContain("Exec");
});

it("says what they still owe only to an officer who manages dues, and tells the others it's hidden whether or not they owe", async () => {
  const treasurer = {
    memberId: await person("Maya", "remove-members", "manage-dues-and-fees"),
  };
  expect((await describe(treasurer)).owedCents).toBeNull();
  const [type] = await t.db
    .insert(accountTypes)
    .values({ name: "Active", pluralName: "Actives" })
    .returning();
  await t.db.insert(memberAccountTypes).values({
    memberId: jordan,
    termId: spring,
    accountTypeId: type.id,
  });
  await setDues(t.db, treasurer, {
    termId: spring,
    dueOn: "2027-03-19",
    amounts: [{ accountTypeId: type.id, amount: "85.00" }],
  });
  await addFee(t.db, treasurer, {
    name: "Formal",
    amount: "20.00",
    memberIds: [jordan],
  });
  const paid = await recordPayment(t.db, treasurer, {
    memberId: jordan,
    amount: "50.00",
    paidOn: "2027-02-09",
    charge: { kind: "dues", termId: spring },
  });
  expect(paid.ok, JSON.stringify(paid)).toBe(true);
  expect((await describe(treasurer)).owedCents).toBe(5500);
  expect((await describe()).owedCents).toBe("hidden");
});

it("refuses to describe a removal to someone who can neither remove nor delete, and allows someone who can only delete", async () => {
  const ask = (memberId: string) =>
    describeRemoval(t.db, { memberId }, { memberId: jordan });
  expect(await ask(await person("Sam", "manage-the-roster"))).toEqual({
    ok: false,
    error: "forbidden",
  });
  expect((await ask(await person("Ava", "delete-an-account"))).ok).toBe(true);
});

it("removing frees their spot for the next person waiting, who is told, and leaves past sign-ups and other people's alone", async () => {
  const noa = await person("Noa");
  const kai = await person("Kai");
  const full = await event("Full house", "2027-03-02", [jordan], {
    attendanceLimit: 1,
  });
  await wait(full, noa, 0);
  await wait(full, kai, 1);
  const shared = await event("Beach cleanup", "2027-03-09", [jordan, kai]);
  const past = await event("Last week", "2027-02-03", [jordan]);

  await remove();

  expect(await onList(full)).toEqual([noa]);
  expect(await onList(shared)).toEqual([kai]);
  expect(await onList(past)).toEqual([jordan]);
  const told = await t.db.select().from(notifications);
  expect(told.map((n) => [n.memberId, n.kind])).toEqual([
    [noa, "sign-up-confirmed"],
  ]);
  expect(
    (await t.db.select().from(auditLog)).filter(
      (a) => a.action === "members.remove",
    ),
  ).toHaveLength(1);
});

it("frees a spot even after sign-ups lock, when the waiting list no longer moves", async () => {
  const noa = await person("Noa");
  const locked = await event("Locked", "2027-03-02", [jordan], {
    attendanceLimit: 1,
    signUpsLockAt: new Date("2027-02-09T20:00:00Z"),
  });
  await wait(locked, noa);
  await remove();
  expect(await onList(locked)).toEqual([]);
});

it("takes them off waiting lists, and passes on a spot held for them", async () => {
  const noa = await person("Noa");
  const full = await event("Full house", "2027-03-02", [officer.memberId], {
    attendanceLimit: 2,
  });
  await wait(full, jordan, 0);
  await wait(full, noa, 1);
  await t.db
    .update(eventWaitlist)
    .set({ offeredAt: NOW, holdUntil: new Date("2027-02-11T20:00:00Z") })
    .where(eq(eventWaitlist.memberId, jordan));

  await remove();

  expect(await t.db.select().from(eventWaitlist)).toEqual([]);
  expect((await onList(full)).sort()).toEqual([officer.memberId, noa].sort());
});

it("tells the riders in their car, and queues taking the event out of their Google Calendar", async () => {
  const noa = await person("Noa");
  const id = await event("Beach cleanup", "2027-03-02", [jordan, noa]);
  await t.db
    .insert(eventCars)
    .values({ eventId: id, driverId: jordan, seats: 3 });
  await t.db
    .insert(eventCarRiders)
    .values({ eventId: id, memberId: noa, driverId: jordan });

  await remove();

  expect(await t.db.select().from(eventCars)).toEqual([]);
  expect(
    (await t.db.select().from(notifications)).map((n) => [n.memberId, n.kind]),
  ).toEqual([[noa, "driver-stopped"]]);
  const copies = (await t.db.select().from(outbox)).filter(
    (o) => o.kind === "member-event-copy",
  );
  expect(copies.map((o) => o.payload)).toEqual([
    { eventId: id, memberId: jordan, add: false },
  ]);
});

it("restoring doesn't bring their sign-ups or waiting-list places back", async () => {
  const id = await event("Beach cleanup", "2027-03-02", [jordan]);
  await wait(await event("Full house", "2027-03-09", []), jordan);
  await remove();
  await restoreMember(t.db, officer, { memberId: jordan });
  expect(await onList(id)).toEqual([]);
  expect(await t.db.select().from(eventWaitlist)).toEqual([]);
});

it("deleting an account frees their spots too", async () => {
  const deleter = { memberId: await person("Ava", "delete-an-account") };
  const noa = await person("Noa");
  const full = await event("Full house", "2027-03-02", [jordan], {
    attendanceLimit: 1,
  });
  await wait(full, noa);
  const r = await deleteAccount(t.db, deleter, { memberId: jordan });
  expect(r.ok, JSON.stringify(r)).toBe(true);
  expect(await onList(full)).toEqual([noa]);
});

it("doesn't name a driver whose account is deleted to their riders", async () => {
  const deleter = { memberId: await person("Ava", "delete-an-account") };
  const noa = await person("Noa");
  const id = await event("Beach cleanup", "2027-03-02", [jordan, noa]);
  await t.db
    .insert(eventCars)
    .values({ eventId: id, driverId: jordan, seats: 3 });
  await t.db
    .insert(eventCarRiders)
    .values({ eventId: id, memberId: noa, driverId: jordan });
  await deleteAccount(t.db, deleter, { memberId: jordan });
  const [told] = await t.db.select().from(notifications);
  expect(JSON.stringify(told)).toContain("Your driver");
  expect(JSON.stringify(told)).not.toContain("Jordan");
});

/** Marks someone removed without giving up their places, as removing did before. */
const removedEarlier = (memberId: string) =>
  t.db.update(members).set({ removedAt: NOW }).where(eq(members.id, memberId));

it("never gives a freed spot to someone removed who is still on the waiting list, or keeps one held for them", async () => {
  const gone = await person("Gone");
  const held = await person("Held");
  const noa = await person("Noa");
  const kai = await person("Kai");
  const full = await event("Full house", "2027-03-02", [jordan], {
    attendanceLimit: 2,
  });
  await wait(full, held, 0);
  await t.db
    .update(eventWaitlist)
    .set({ offeredAt: NOW, holdUntil: new Date("2027-02-11T20:00:00Z") })
    .where(eq(eventWaitlist.memberId, held));
  await wait(full, gone, 1);
  await wait(full, noa, 2);
  await wait(full, kai, 3);
  await removedEarlier(gone);
  await removedEarlier(held);

  await remove();

  expect((await onList(full)).sort()).toEqual([noa, kai].sort());
  expect(await t.db.select().from(eventWaitlist)).toEqual([]);
});

it("deleting the account of someone already removed frees the places they still had", async () => {
  const deleter = { memberId: await person("Ava", "delete-an-account") };
  const noa = await person("Noa");
  const full = await event("Full house", "2027-03-02", [jordan], {
    attendanceLimit: 1,
  });
  await wait(full, noa);
  await wait(await event("Also full", "2027-03-09", []), jordan);
  await removedEarlier(jordan);
  const r = await deleteAccount(t.db, deleter, { memberId: jordan });
  expect(r.ok, JSON.stringify(r)).toBe(true);
  expect(await onList(full)).toEqual([noa]);
  expect(await t.db.select().from(eventWaitlist)).toEqual([]);
});

it("refuses a sign-up, a volunteer to chair and a place in line from someone who has been removed", async () => {
  const open = await event("Beach cleanup", "2027-03-02", [], {
    volunteerChairs: 2,
  });
  const full = await event("Full house", "2027-03-09", [officer.memberId], {
    attendanceLimit: 1,
  });
  await removedEarlier(jordan);
  const as = { memberId: jordan };
  const refused = { ok: false, error: "forbidden" };
  expect(await signUpForEvent(t.db, as, { id: open })).toEqual(refused);
  expect(await volunteerToChair(t.db, as, { id: open })).toEqual(refused);
  expect(await joinWaitlist(t.db, as, { eventId: full })).toEqual(refused);
  expect(await onList(open)).toEqual([]);
  expect(await t.db.select().from(eventWaitlist)).toEqual([]);
});
