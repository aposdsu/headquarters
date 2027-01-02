import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { and, asc, eq } from "drizzle-orm";
import {
  addToEventList,
  approveSuggestion,
  cancelEvent,
  createEvent,
  declineSuggestion,
  updateEvent,
} from "@/server/actions/events.ts";
import { createRequirement } from "@/server/actions/requirements.ts";
import { eventPublicLink } from "@/server/calendar-sharing.ts";
import { EVENT_KIND } from "@/server/calendars.ts";
import * as s from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { getEvent } from "@/server/events.ts";
import {
  eventsAtSameTime,
  listSuggestions,
  nextWaitingDate,
  waitsForOthers,
} from "@/server/suggestions.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { createTestDb } from "../support/db.ts";

// A repeating suggestion is one suggestion: one row in the closing queue,
// decided and submitted again as a whole. And what an officer reads before
// deciding: the other events at the same time.

// Wednesday, noon in the chapter (America/Los_Angeles).
const NOW = new Date("2027-02-10T20:00:00Z");
const GOOGLE_CALENDAR = "service@group.calendar.google.com";

let t: Awaited<ReturnType<typeof createTestDb>>;
let savedSwitches: string | undefined;

beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  vi.stubEnv("BETTER_AUTH_SECRET", "suggested-events-test-secret");
  vi.stubEnv("BETTER_AUTH_URL", "https://hq.example.test");
  clearSwitchCache();
  pinClock(NOW);
  t = await createTestDb();
});
afterEach(async () => {
  unpinClock();
  vi.unstubAllEnvs();
  await t.close();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  clearSwitchCache();
});

type Result<T> = { ok: true; data: T } | { ok: false; error: string };
function ok<T>(r: Result<T>): T {
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.data;
}

async function world() {
  const { db } = t;
  const [term] = await db
    .insert(s.terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning();
  await db.insert(s.featureSwitches).values(
    ["requirements", "events", "notifications"].map((name) => ({
      name,
      state: "everyone" as const,
    })),
  );
  await db
    .insert(s.chapterSettings)
    .values({ name: "timeZone", value: "America/Los_Angeles" });
  clearSwitchCache();

  const person = async (firstName: string, ...permissions: string[]) => {
    const [m] = await db
      .insert(s.members)
      .values({
        firstName,
        lastName: "Lee",
        email: `${firstName.toLowerCase()}@example.test`,
      })
      .returning();
    if (permissions.length) {
      const [role] = await db
        .insert(s.roles)
        .values({ name: `Role ${firstName}` })
        .returning();
      await db
        .insert(s.rolePermissions)
        .values(
          permissions.map((permission) => ({ roleId: role!.id, permission })),
        );
      await db
        .insert(s.grants)
        .values({ roleId: role!.id, termId: term!.id, memberId: m!.id });
    }
    return { memberId: m!.id };
  };
  const suggester = await person("Jordan");
  const officer = await person("Priya", "edit-all-calendars");
  const setter = await person("Robin", "set-requirements");
  const { id: requirementId } = ok(
    await createRequirement(db, setter, { name: "Service", kind: "hours" }),
  );
  // Jordan can suggest on the requirement's calendar, through an account type.
  const [calendar] = await db
    .select({ id: s.calendars.id })
    .from(s.calendars)
    .where(eq(s.calendars.requirementId, requirementId));
  const [type] = await db
    .insert(s.accountTypes)
    .values({ name: "Active" })
    .returning();
  await db.insert(s.memberAccountTypes).values({
    memberId: suggester.memberId,
    termId: term!.id,
    accountTypeId: type!.id,
  });
  await db
    .insert(s.calendarSuggesters)
    .values({ calendarId: calendar!.id, accountTypeId: type!.id });
  await db
    .insert(s.chapterSettings)
    .values({ name: "suggestingEvents", value: "true" });
  const input = {
    title: "Movie night",
    starts: "2027-03-02T19:00",
    ends: "2027-03-02T21:00",
    attendCredit: [{ requirementId, credit: "2h" }],
  };
  const suggestWeekly = async () =>
    ok(
      await createEvent(db, suggester, {
        ...input,
        repeat: { every: 1, unit: "week", days: ["TU"], ends: { after: 3 } },
      }),
    ).id;
  const dates = async (id: string) => {
    const [{ seriesId }] = (await db
      .select({ seriesId: s.events.seriesId })
      .from(s.events)
      .where(eq(s.events.id, id))) as [{ seriesId: string }];
    return db
      .select({ id: s.events.id, state: s.events.suggestionState })
      .from(s.events)
      .where(eq(s.events.seriesId, seriesId))
      .orderBy(asc(s.events.startsAt));
  };
  const waitingFor = async (who: { memberId: string }) =>
    listSuggestions(db, await loadAccess(db, who.memberId));
  return {
    db,
    typeId: type!.id,
    suggester,
    officer,
    setter,
    input,
    suggestWeekly,
    dates,
    waitingFor,
  };
}

it("shows a repeating suggestion as one row, to those who can approve it", async () => {
  const w = await world();
  await w.suggestWeekly();
  expect(await w.waitingFor(w.officer)).toEqual([
    expect.objectContaining({
      title: "Movie night",
      suggestedBy: "Jordan Lee",
      startsAt: new Date("2027-03-03T03:00:00Z"),
      credit: [expect.objectContaining({ text: "Service 2h" })],
    }),
  ]);
  expect(await w.waitingFor(w.suggester)).toEqual([]);
});

it("approves every date still to come at once, and leaves a passed one waiting", async () => {
  const w = await world();
  const id = await w.suggestWeekly();
  pinClock(new Date("2027-03-05T20:00:00Z"));
  const [passed, next] = await w.dates(id);
  expect(await w.waitingFor(w.officer)).toEqual([
    expect.objectContaining({ id: next!.id }),
  ]);
  ok(await approveSuggestion(w.db, w.officer, { eventId: next!.id }));
  expect((await w.dates(id)).map((d) => d.state)).toEqual([
    "waiting",
    null,
    null,
  ]);
  expect(await w.waitingFor(w.officer)).toEqual([]);
  expect(
    await approveSuggestion(w.db, w.officer, { eventId: passed!.id }),
  ).toMatchObject({ ok: false, error: "invalid-input" });
});

it("submits every declined date again when its suggester changes one, and tells the editors again", async () => {
  const w = await world();
  const id = await w.suggestWeekly();
  const told = async () =>
    (
      await w.db
        .select()
        .from(s.notifications)
        .where(
          and(
            eq(s.notifications.memberId, w.officer.memberId),
            eq(s.notifications.kind, "event-suggested"),
          ),
        )
    ).length;
  ok(await declineSuggestion(w.db, w.officer, { eventId: id }));
  expect((await w.dates(id)).map((d) => d.state)).toEqual([
    "declined",
    "declined",
    "declined",
  ]);
  expect(await told()).toBe(1);

  // An officer changing it doesn't submit it for its suggester.
  ok(await updateEvent(w.db, w.officer, { ...w.input, id, title: "Films" }));
  expect((await w.dates(id))[0]!.state).toBe("declined");

  ok(await updateEvent(w.db, w.suggester, { ...w.input, id }));
  expect((await w.dates(id)).map((d) => d.state)).toEqual([
    "waiting",
    "waiting",
    "waiting",
  ]);
  expect(await told()).toBe(2);
});

it("lists the events at the same time that are on the calendar, not other suggestions", async () => {
  const w = await world();
  const suggested = ok(await createEvent(w.db, w.suggester, w.input)).id;
  ok(await createEvent(w.db, w.suggester, { ...w.input, title: "Another" }));
  ok(
    await createEvent(w.db, w.officer, {
      ...w.input,
      title: "Board games",
      starts: "2027-03-02T20:30",
      ends: "2027-03-02T22:00",
    }),
  );
  // Starts as the suggestion ends.
  ok(
    await createEvent(w.db, w.officer, {
      ...w.input,
      title: "Late",
      starts: "2027-03-02T21:00",
      ends: "2027-03-02T22:00",
    }),
  );
  const event = (await getEvent(w.db, suggested))!;
  expect(
    await eventsAtSameTime(
      w.db,
      await loadAccess(w.db, w.officer.memberId),
      event,
    ),
  ).toEqual([
    expect.objectContaining({ title: "Board games", calendarName: "Service" }),
  ]);
});

it("refuses to cancel a suggestion or put people on its list", async () => {
  const w = await world();
  const id = ok(await createEvent(w.db, w.suggester, w.input)).id;
  expect((await cancelEvent(w.db, w.suggester, { id })).ok).toBe(false);
  expect(
    (
      await addToEventList(w.db, w.officer, {
        eventId: id,
        memberIds: [w.setter.memberId],
      })
    ).ok,
  ).toBe(false);
  expect(await w.db.select().from(s.eventSignUps)).toEqual([]);
});

/**
 * Whoever creates a requirement edits its calendar, and the one member set
 * both up, so they're taken off the first.
 */
/** Lets Jordan's account type suggest on a requirement's calendar too. */
async function suggestOn(
  w: Awaited<ReturnType<typeof world>>,
  requirementId: string,
) {
  const [calendar] = await w.db
    .select({ id: s.calendars.id })
    .from(s.calendars)
    .where(eq(s.calendars.requirementId, requirementId));
  await w.db
    .insert(s.calendarSuggesters)
    .values({ calendarId: calendar!.id, accountTypeId: w.typeId });
}

async function editsOnlySocial(w: Awaited<ReturnType<typeof world>>) {
  const [service] = await w.db
    .select({ id: s.calendars.id })
    .from(s.calendars)
    .where(eq(s.calendars.name, "Service"));
  await w.db
    .delete(s.calendarEditors)
    .where(eq(s.calendarEditors.calendarId, service!.id));
}

it("leaves a date on a calendar the officer can't edit waiting for its own editors", async () => {
  const w = await world();
  const { id: social } = ok(
    await createRequirement(w.db, w.setter, { name: "Social", kind: "hours" }),
  );
  await suggestOn(w, social);
  const id = await w.suggestWeekly();
  await editsOnlySocial(w);
  ok(
    await updateEvent(w.db, w.suggester, {
      ...w.input,
      attendCredit: [{ requirementId: social, credit: "2h" }],
      id,
    }),
  );
  ok(await approveSuggestion(w.db, w.setter, { eventId: id }));
  expect((await w.dates(id)).map((d) => d.state)).toEqual([
    null,
    "waiting",
    "waiting",
  ]);
});

it("changes only the dates still suggested from a suggested one, and only those on the calendar from one on it", async () => {
  const w = await world();
  const id = await w.suggestWeekly();
  pinClock(new Date("2027-03-05T20:00:00Z"));
  const [passed, next] = await w.dates(id);
  ok(await approveSuggestion(w.db, w.officer, { eventId: next!.id }));
  const titles = async () =>
    Promise.all(
      (await w.dates(id)).map(async (d) => (await getEvent(w.db, d.id))!.title),
    );

  ok(
    await updateEvent(w.db, w.officer, {
      ...w.input,
      id: passed!.id,
      title: "Old one",
      applyTo: "all",
    }),
  );
  expect(await titles()).toEqual(["Old one", "Movie night", "Movie night"]);

  ok(
    await updateEvent(w.db, w.officer, {
      ...w.input,
      starts: "2027-03-09T19:00",
      ends: "2027-03-09T21:00",
      id: next!.id,
      title: "Live ones",
      applyTo: "all",
    }),
  );
  expect(await titles()).toEqual(["Old one", "Live ones", "Live ones"]);
});

it("leads each officer from a passed date to the next one they can approve, and nobody else", async () => {
  const w = await world();
  const { id: social } = ok(
    await createRequirement(w.db, w.setter, { name: "Social", kind: "hours" }),
  );
  await suggestOn(w, social);
  const id = await w.suggestWeekly();
  await editsOnlySocial(w);
  const [first, second, third] = await w.dates(id);
  for (const [date, day] of [
    [first!, "2027-03-02"],
    [third!, "2027-03-16"],
  ] as const) {
    ok(
      await updateEvent(w.db, w.suggester, {
        ...w.input,
        starts: `${day}T19:00`,
        ends: `${day}T21:00`,
        attendCredit: [{ requirementId: social, credit: "2h" }],
        id: date.id,
      }),
    );
  }
  const next = async (who: { memberId: string }) =>
    nextWaitingDate(
      w.db,
      await loadAccess(w.db, who.memberId),
      (await getEvent(w.db, id))!,
    );
  expect(await next(w.officer)).toBeNull();

  pinClock(new Date("2027-03-05T20:00:00Z"));
  expect(await next(w.officer)).toBe(second!.id);
  expect(await next(w.setter)).toBe(third!.id);
  expect(await next(w.suggester)).toBeNull();

  ok(await approveSuggestion(w.db, w.officer, { eventId: second!.id }));
  expect(await next(w.officer)).toBeNull();
});

it("knows when a repeating suggestion has dates only other officers can decide", async () => {
  const w = await world();
  const { id: social } = ok(
    await createRequirement(w.db, w.setter, { name: "Social", kind: "hours" }),
  );
  await suggestOn(w, social);
  const id = await w.suggestWeekly();
  await editsOnlySocial(w);
  ok(
    await updateEvent(w.db, w.suggester, {
      ...w.input,
      attendCredit: [{ requirementId: social, credit: "2h" }],
      id,
    }),
  );
  const others = async (who: { memberId: string }) =>
    waitsForOthers(
      w.db,
      await loadAccess(w.db, who.memberId),
      (await getEvent(w.db, id))!,
    );
  expect(await others(w.officer)).toBe(false);
  expect(await others(w.setter)).toBe(true);
});

it("tells nobody about a decision once whoever suggested the event has left", async () => {
  const w = await world();
  const id = ok(await createEvent(w.db, w.suggester, w.input)).id;
  await w.db
    .update(s.members)
    .set({ removedAt: new Date() })
    .where(eq(s.members.id, w.suggester.memberId));
  ok(await declineSuggestion(w.db, w.officer, { eventId: id }));
  expect(
    await w.db
      .select()
      .from(s.notifications)
      .where(eq(s.notifications.memberId, w.suggester.memberId)),
  ).toEqual([]);
});

it("a suggestion has no public link and never reaches Google until it's approved", async () => {
  const w = await world();
  const { db } = w;
  process.env.APP_SWITCHES = "on";
  clearSwitchCache();
  const suggest = async () =>
    ok(await createEvent(db, w.suggester, w.input)).id as string;
  const [approved, declined] = [await suggest(), await suggest()];
  // Made in Google and open to everyone there.
  await db
    .update(s.calendars)
    .set({ googleCalendarId: GOOGLE_CALENDAR, openingSince: null });
  const officer = await loadAccess(db, w.officer.memberId);
  const link = (id: string) => eventPublicLink(db, officer, id);
  const sentToGoogle = async () =>
    (
      await db
        .select({ payload: s.outbox.payload })
        .from(s.outbox)
        .where(eq(s.outbox.kind, EVENT_KIND))
    ).map((row) => (row.payload as { eventId: string }).eventId);

  expect(await link(approved)).toBeNull();
  expect(await sentToGoogle()).toEqual([]);

  ok(await approveSuggestion(db, w.officer, { eventId: approved }));
  ok(
    await declineSuggestion(db, w.officer, {
      eventId: declined,
      reason: "Too many events that week.",
    }),
  );
  expect(await sentToGoogle()).toEqual([approved]);

  // What sending it to Google leaves behind.
  await db
    .insert(s.googleEventCopies)
    .values({ eventId: approved, googleCalendarId: GOOGLE_CALENDAR });
  expect(await link(approved)).toMatch(
    /^https:\/\/calendar\.google\.com\/calendar\/event\?eid=/,
  );
  expect(await link(declined)).toBeNull();
});
