import { afterEach, beforeEach, expect, it } from "vitest";
import {
  loadCalendarView,
  loadUpcomingEvents,
  type Show,
} from "@/server/calendar-view.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  calendars,
  events,
  eventSignUps,
  eventWaitlist,
  featureSwitches,
  hiddenChapterCalendars,
  members,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

// Hiding a calendar tidies the view. It never hides an event the member
// agreed to go to, but the calendar's other events do go.

let t: Awaited<ReturnType<typeof createTestDb>>;
let savedSwitches: string | undefined;

beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  clearSwitchCache();
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  await t.db.insert(featureSwitches).values(
    ["events", "month-calendar", "waiting-list"].map((name) => ({
      name,
      state: "everyone" as const,
    })),
  );
});
afterEach(async () => {
  unpinClock();
  await t.close();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  clearSwitchCache();
});

/** A member who hid the calendar both events are on, signed up for one. */
async function world() {
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  const [calendar] = await t.db
    .insert(calendars)
    .values({ name: "Service", color: "blue" })
    .returning();
  const [mine] = await t.db
    .insert(events)
    .values(
      ["Signed up", "Not signed up"].map((title, i) => ({
        title,
        calendarId: calendar.id,
        startsAt: new Date(`2027-02-1${2 + i}T18:00:00Z`),
        endsAt: new Date(`2027-02-1${2 + i}T20:00:00Z`),
      })),
    )
    .returning();
  await t.db
    .insert(eventSignUps)
    .values({ eventId: mine.id, memberId: member.id });
  await t.db
    .insert(hiddenChapterCalendars)
    .values({ memberId: member.id, calendarId: calendar.id });
  return member;
}

const titles = (rows: { title: string }[]) => rows.map((r) => r.title);

it("keeps the sign-up on Home, and the calendar's other events out", async () => {
  const member = await world();
  const { signedUp, open } = await loadUpcomingEvents(
    t.db,
    member.id,
    await loadAccess(t.db, member.id),
  );
  expect(titles(signedUp)).toEqual(["Signed up"]);
  expect(titles(open)).toEqual([]);
});

it.each<[Show, string[]]>([
  ["signed-up", ["Signed up"]],
  ["all", []],
])(
  "keeps the sign-up in Events' own list and count, and shows %s as %j",
  async (show, shown) => {
    const member = await world();
    const view = await loadCalendarView(t.db, member.id, {
      from: new Date("2027-02-01T08:00:00Z"),
      to: new Date("2027-03-01T08:00:00Z"),
      show,
    });
    expect(titles(view.lists.signedUp)).toEqual(["Signed up"]);
    expect(view.counts.signedUp).toBe(1);
    expect(titles(view.entries)).toEqual(shown);
  },
);

it("doesn't offer anyone else a spot that's held for someone", async () => {
  const [held, other] = await t.db
    .insert(members)
    .values(
      ["Held", "Other"].map((firstName) => ({ firstName, lastName: "Test" })),
    )
    .returning();
  const [event] = await t.db
    .insert(events)
    .values({
      title: "Trivia night",
      startsAt: new Date("2027-02-12T18:00:00Z"),
      endsAt: new Date("2027-02-12T20:00:00Z"),
      attendanceLimit: 1,
    })
    .returning();
  await t.db.insert(eventWaitlist).values({
    eventId: event.id,
    memberId: held.id,
    offeredAt: new Date("2027-02-10T19:00:00Z"),
    holdUntil: new Date("2027-02-10T22:00:00Z"),
  });
  const { open } = await loadUpcomingEvents(
    t.db,
    other.id,
    await loadAccess(t.db, other.id),
  );
  expect(titles(open)).toEqual([]);
  const view = await loadCalendarView(t.db, other.id, {
    from: new Date("2027-02-01T08:00:00Z"),
    to: new Date("2027-03-01T08:00:00Z"),
  });
  // The one spot is spoken for, so there's only the line behind it.
  expect(view.entries).toMatchObject([
    { title: "Trivia night", action: "join" },
  ]);
});
