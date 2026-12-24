import { randomUUID } from "node:crypto";
import { eq, like } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { describeCalendarAudienceChange } from "@/server/actions/calendars.ts";
import { completeTransition } from "@/server/actions/transitions.ts";
import { listCalendarEditors } from "@/server/calendar-editors.ts";
import { isPresident, listBudgets, seesEveryBudget } from "@/server/budgets.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  admins,
  budgets,
  calendarAudiences,
  calendarEditors,
  calendars,
  chapterSettings,
  events,
  featureSwitches,
  grants,
  groups,
  members,
  notifications,
  positionHolders,
  positions,
  positionTransitions,
  roles,
  savedFilters,
  tasks,
  terms,
} from "@/server/db/schema.ts";
import { treasurerName } from "@/server/dues.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { loadChoices } from "@/server/features/switches.ts";
import { resolveAudience } from "@/server/free-time.ts";
import {
  coveredMembers,
  groupEmailChoices,
  type GroupAudience,
} from "@/server/group-email.ts";
import { everyoneSees } from "@/server/messages/event-cards.ts";
import { loadAccess, loadAccessOfMany } from "@/server/permissions/check.ts";
import { audiences } from "@/server/roles.ts";
import { PRESIDENT_ROW, TREASURER_ROW } from "@/server/setup.ts";
import { tellEditors } from "@/server/suggestions.ts";
import { createTestDb } from "../support/db.ts";

// Everywhere that asks who holds a position now gives the same answer as the
// permission check: this term's holder, until the position is handed over early
// or next term starts. Over a break, email still reaches whoever had it last,
// while what a position lets someone do reaches nobody.

const IN_SPRING = new Date("2027-02-10T20:00:00Z");
const IN_THE_BREAK = new Date("2027-06-15T20:00:00Z");
const IN_FALL = new Date("2027-09-01T20:00:00Z");

let t: Awaited<ReturnType<typeof createTestDb>>;
let spring: string;
let fall: string;
let group: string;
let position: string;
let admin: string;
let outgoing: string;
let incoming: string;
let handOver: string;
let calendar: string;
let savedFilter: string;

beforeEach(async () => {
  vi.stubEnv("APP_SWITCHES", undefined);
  pinClock(IN_SPRING);
  clearSwitchCache();
  t = await createTestDb();
  await t.db
    .insert(featureSwitches)
    .values(
      [
        "budgets",
        "calendars",
        "events",
        "group-email",
        "notifications",
        "transitions",
      ].map((name) => ({ name, state: "everyone" as const })),
    );
  const [now, next] = await t.db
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
  [spring, fall] = [now!.id, next!.id];
  const people = await t.db
    .insert(members)
    .values(
      ["Ada", "Olive", "Iris"].map((firstName) => ({
        firstName,
        lastName: "Lee",
        email: `${firstName.toLowerCase()}@example.test`,
      })),
    )
    .returning();
  [admin, outgoing, incoming] = people.map((m) => m.id) as [
    string,
    string,
    string,
  ];
  await t.db.insert(admins).values({ memberId: admin });
  const [board] = await t.db
    .insert(groups)
    .values({ name: "Executive Board", isExecutiveBoard: true })
    .returning();
  group = board!.id;
  const [president] = await t.db
    .insert(positions)
    .values({ groupId: group, name: "President" })
    .returning();
  position = president!.id;
  await t.db.insert(positionHolders).values([
    { positionId: position, termId: spring, memberId: outgoing },
    { positionId: position, termId: fall, memberId: incoming },
  ]);
  const [task] = await t.db
    .insert(tasks)
    .values({
      title: "Hand over President",
      termId: spring,
      dueOn: "2027-05-14",
      how: "transition",
    })
    .returning();
  const [transition] = await t.db
    .insert(positionTransitions)
    .values({
      positionId: position,
      fromTermId: spring,
      toTermId: fall,
      taskId: task!.id,
    })
    .returning();
  handOver = transition!.id;
  const [made] = await t.db
    .insert(calendars)
    .values({ name: "Officers", color: "blue" })
    .returning();
  calendar = made!.id;
  await t.db.insert(calendarEditors).values([
    { calendarId: calendar, positionId: position },
    { calendarId: calendar, groupId: group },
  ]);
  await t.db
    .insert(calendarAudiences)
    .values({ calendarId: calendar, positionId: position });
  const [filter] = await t.db
    .insert(savedFilters)
    .values({
      memberId: admin,
      name: "President",
      filter: { position: [position] },
    })
    .returning();
  savedFilter = filter!.id;
});
afterEach(async () => {
  unpinClock();
  vi.unstubAllEnvs();
  clearSwitchCache();
  await t.close();
});

async function handedOver() {
  expect(
    await completeTransition(
      t.db,
      { memberId: admin },
      { transitionId: handOver },
    ),
  ).toMatchObject({ ok: true, data: { finished: true } });
}

const asAdmin = () => loadAccess(t.db, admin);
const toPosition = () => ({
  accountTypeIds: [],
  groupIds: [] as string[],
  positionIds: [position],
});
const toGroup = () => ({ ...toPosition(), groupIds: [group], positionIds: [] });

/** Whom a group email to the position, its group or a saved filter on it goes to. */
async function emailed() {
  const access = await asAdmin();
  const covered = async (audience: GroupAudience) =>
    (await coveredMembers(t.db, access, audience)).map((m) => m.id);
  const byPosition = await covered(toPosition());
  expect(await covered(toGroup())).toEqual(byPosition);
  expect(
    await covered({
      ...toPosition(),
      positionIds: [],
      savedFilterId: savedFilter,
    }),
  ).toEqual(byPosition);
  const counts = (await groupEmailChoices(t.db, access)).flatMap((c) =>
    c.id === group || c.id === position ? c.members : [],
  );
  expect(counts).toEqual([byPosition.length, byPosition.length]);
  return byPosition;
}

/** The calendar's editors, as its page names them, and whom making it admins' only would shut out. */
async function onCalendar() {
  const row = await t.db
    .select({ id: calendars.id, requirementId: calendars.requirementId })
    .from(calendars)
    .where(eq(calendars.id, calendar));
  const lines = (await listCalendarEditors(t.db, row[0]!, await asAdmin())).map(
    (e) => e.line,
  );
  const change = await describeCalendarAudienceChange(
    t.db,
    { memberId: admin },
    {
      calendarId: calendar,
      audience: { kind: "custom", memberIds: [admin] },
    },
  );
  if (!change.ok) throw new Error(JSON.stringify(change));
  const edits = [];
  for (const id of [outgoing, incoming]) {
    if ((await loadAccess(t.db, id)).editsCalendarIds.has(calendar)) {
      edits.push(id);
    }
  }
  return { lines, lose: change.data.lose.map((m) => m.memberId), edits };
}

const held = (name: string, id: string) => ({
  lines: [`Position · ${name} Lee`, "Group · 1 member"],
  lose: [id],
  edits: [id],
});
const heldByNobody = {
  lines: ["Position · Nobody this term", "Group · 0 members"],
  lose: [],
  edits: [],
};

it("emails, and names on the calendar, the next holder from the day the position is handed over", async () => {
  expect(await emailed()).toEqual([outgoing]);
  expect(await onCalendar()).toEqual(held("Olive", outgoing));

  await handedOver();

  expect(await emailed()).toEqual([incoming]);
  expect(await onCalendar()).toEqual(held("Iris", incoming));
});

it("moves both with the terms when nothing was handed over early", async () => {
  pinClock(IN_FALL);
  expect(await emailed()).toEqual([incoming]);
  expect(await onCalendar()).toEqual(held("Iris", incoming));
});

it("emails whoever had it last over a break, when nobody may edit through it", async () => {
  pinClock(IN_THE_BREAK);
  expect(await emailed()).toEqual([outgoing]);
  expect(await onCalendar()).toEqual(heldByNobody);

  // Next term marked current early: its holders are the ones to reach.
  await t.db
    .update(terms)
    .set({ isCurrent: false })
    .where(eq(terms.id, spring));
  await t.db.update(terms).set({ isCurrent: true }).where(eq(terms.id, fall));
  expect(await emailed()).toEqual([incoming]);
  expect(await onCalendar()).toEqual(heldByNobody);
});

it("keeps emailing the next holder over the break after an early hand-over", async () => {
  await handedOver();
  pinClock(IN_THE_BREAK);
  expect(await emailed()).toEqual([incoming]);
  expect(await onCalendar()).toEqual(heldByNobody);
});

it("gives everything else that asks the same answer", async () => {
  await t.db.insert(chapterSettings).values([
    { name: PRESIDENT_ROW, value: position },
    { name: TREASURER_ROW, value: position },
  ]);
  const [other] = await t.db
    .insert(positions)
    .values({ groupId: group, name: "Historian" })
    .returning();
  await t.db.insert(budgets).values({
    termId: spring,
    positionId: other!.id,
    name: "Historian",
    cents: 10_000,
  });
  const [event] = await t.db
    .insert(events)
    .values({
      title: "Officer retreat",
      startsAt: new Date("2027-02-20T18:00:00Z"),
      endsAt: new Date("2027-02-20T20:00:00Z"),
      calendarId: calendar,
    })
    .returning();

  const holders = async () => {
    const access = await asAdmin();
    const both = [outgoing, incoming];
    const only = async (test: (id: string) => Promise<boolean>) => {
      const found = [];
      for (const id of both) if (await test(id)) found.push(id);
      return found;
    };
    const { choices } = await loadChoices(t.db);
    const suggested = { ...event!, id: randomUUID(), repeats: false };
    await t.db.transaction((tx) =>
      tellEditors(tx as typeof t.db, suggested, calendar, admin),
    );
    const told = await t.db
      .select({ id: notifications.memberId })
      .from(notifications)
      .where(like(notifications.key, `event-suggested:${suggested.id}:%`));
    return {
      freeTime: await resolveAudience(t.db, toPosition()),
      president: await only((id) => isPresident(t.db, id)),
      budgets: await only(
        async (id) =>
          (await listBudgets(t.db, await loadAccess(t.db, id), spring)).length >
          0,
      ),
      payTo: await treasurerName(t.db),
      seesEvent: await only((id) =>
        everyoneSees(t.db, access, event!.id, [id]),
      ),
      told: told.map((n) => n.id),
      switches: choices.find((c) => c.id === position)?.reach,
      grants: (await audiences(t.db, spring)).get(`position:${position}`),
    };
  };
  const all = (id: string, name: string) => ({
    freeTime: [id],
    president: [id],
    budgets: [id],
    payTo: `${name} Lee`,
    seesEvent: [id],
    told: [id],
    switches: [id],
    grants: [id],
  });

  expect(await holders()).toEqual(all(outgoing, "Olive"));
  await handedOver();
  expect(await holders()).toEqual(all(incoming, "Iris"));
});

it("gives no position holder the budgets between terms", async () => {
  await t.db
    .insert(chapterSettings)
    .values({ name: PRESIDENT_ROW, value: position });
  const sees = async () => [
    await isPresident(t.db, outgoing),
    await seesEveryBudget(t.db, await loadAccess(t.db, outgoing)),
  ];
  expect(await sees()).toEqual([true, true]);
  pinClock(IN_THE_BREAK);
  expect(await sees()).toEqual([false, false]);
});

it("shows this term's budget for a position to whoever holds it now, and next term's to its own holder", async () => {
  await t.db.insert(budgets).values(
    [spring, fall].map((termId) => ({
      termId,
      positionId: position,
      name: "President",
      cents: 10_000,
    })),
  );
  const seen = async (id: string) => {
    const access = await loadAccess(t.db, id);
    const terms = [];
    for (const termId of [spring, fall]) {
      if ((await listBudgets(t.db, access, termId)).length) terms.push(termId);
    }
    return terms;
  };
  expect([await seen(outgoing), await seen(incoming)]).toEqual([
    [spring],
    [fall],
  ]);
  await handedOver();
  expect([await seen(outgoing), await seen(incoming)]).toEqual([
    [],
    [spring, fall],
  ]);
  // Once the term is over it goes back to being its own holders' record.
  pinClock(IN_FALL);
  expect([await seen(outgoing), await seen(incoming)]).toEqual([
    [spring],
    [fall],
  ]);
});

it("reads many members' access as it reads each one's", async () => {
  const [role] = await t.db.insert(roles).values({ name: "Edits" }).returning();
  await t.db
    .insert(grants)
    .values({ roleId: role!.id, termId: spring, positionId: position });
  await t.db
    .insert(calendarEditors)
    .values({ calendarId: calendar, memberId: outgoing });
  const same = async () => {
    const people = [admin, outgoing, incoming];
    const of = await loadAccessOfMany(t.db, people);
    for (const id of people) {
      expect(of(id)).toEqual(await loadAccess(t.db, id));
    }
  };
  await same();
  await handedOver();
  await same();
  pinClock(IN_THE_BREAK);
  await same();
  pinClock(IN_FALL);
  await same();
});
