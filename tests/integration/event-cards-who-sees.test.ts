import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  calendarAudiences,
  calendars,
  eventChairs,
  events,
  eventSignUps,
  featureSwitches,
  members,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { everyoneSees, sharedEvents } from "@/server/messages/event-cards.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

// Someone who chairs an event or signed up for it sees it whatever its
// calendar, so whoever shares it isn't told that they can't. That's asked about
// other people, not only about who's looking.

let t: Awaited<ReturnType<typeof createTestDb>>;
let n = 0;

beforeEach(async () => {
  vi.stubEnv("APP_SWITCHES", undefined);
  pinClock(new Date("2027-02-10T20:00:00Z"));
  clearSwitchCache();
  t = await createTestDb();
  await t.db
    .insert(featureSwitches)
    .values({ name: "events", state: "everyone" });
});
afterEach(async () => {
  vi.unstubAllEnvs();
  unpinClock();
  clearSwitchCache();
  await t.close();
});

async function person() {
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Pat", lastName: `Rivera${++n}` })
    .returning({ id: members.id });
  return member!.id;
}

it("counts someone who signed up or chairs as seeing an event their calendars don't show them", async () => {
  const [me, signedUp, chair, cancelled, other] = [
    await person(),
    await person(),
    await person(),
    await person(),
    await person(),
  ];
  const [calendar] = await t.db
    .insert(calendars)
    .values({ name: "Officers", color: "blue" })
    .returning();
  await t.db
    .insert(calendarAudiences)
    .values({ calendarId: calendar!.id, memberId: me });
  const [event] = await t.db
    .insert(events)
    .values({
      title: "Retreat",
      startsAt: new Date("2027-02-20T18:00:00Z"),
      endsAt: new Date("2027-02-20T20:00:00Z"),
      calendarId: calendar!.id,
      locations: [
        { text: "Aztec Student Union", note: null },
        { text: "Library Walk", note: null },
      ],
    })
    .returning();
  await t.db.insert(eventSignUps).values([
    { eventId: event!.id, memberId: signedUp },
    { eventId: event!.id, memberId: cancelled, cancelledAt: new Date() },
  ]);
  await t.db
    .insert(eventChairs)
    .values({ eventId: event!.id, memberId: chair });

  const access = await loadAccess(t.db, me);
  const seen = (...people: string[]) =>
    everyoneSees(t.db, access, event!.id, [me, ...people]);
  expect(await seen(signedUp, chair)).toBe(true);
  expect(await seen(cancelled)).toBe(false);
  expect(await seen(signedUp, other)).toBe(false);

  const { events: cards } = await sharedEvents(t.db, access, [event!.id]);
  expect(cards).toMatchObject([
    { title: "Retreat", place: "Aztec Student Union +1 more" },
  ]);
});
