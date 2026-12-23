import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  chapterSettings,
  events,
  eventSignUps,
  eventWaitlist,
  featureSwitches,
  memberAccountTypes,
  members,
  notifications,
  outbox,
  terms,
} from "@/server/db/schema.ts";
import { sendEmails } from "@/server/email/send.ts";
import { weeklyEventsHandlers } from "@/server/email/weekly-events.ts";
import { eventReminderHandlers } from "@/server/event-reminders.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { plainText, type TextPart } from "@/server/notifications/model.ts";
import { acceptInvitation } from "../acceptance/accept-invitation.ts";
import { createTestDb } from "../support/db.ts";

// Timed messages can be delivered hours or days late, after an outage. What
// they say has to be true when they go, and an event that has started gets
// nothing.

vi.mock("@/server/email/send.ts", async (original) => ({
  ...(await original<typeof import("@/server/email/send.ts")>()),
  sendEmails: vi.fn(async () => {}),
}));

let t: Awaited<ReturnType<typeof createTestDb>>;
let savedSwitches: string | undefined;
let memberId: string;
/** A time in the chapter's time zone, in winter. */
const at = (wall: string) => new Date(`${wall}:00-08:00`);

beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  clearSwitchCache();
  vi.mocked(sendEmails).mockClear();
  t = await createTestDb();
  // Unsubscribe links are signed with it.
  vi.stubEnv("BETTER_AUTH_SECRET", "integration-test-secret-0123456789abcdef");
  pinClock(at("2027-02-01T12:00"));
  await t.db
    .insert(chapterSettings)
    .values({ name: "timeZone", value: "America/Los_Angeles" });
  await t.db.insert(featureSwitches).values(
    ["notifications", "events"].map((name) => ({
      name,
      state: "everyone" as const,
    })),
  );
  const [term] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning();
  const [type] = await t.db
    .insert(accountTypes)
    .values({ name: "Active", pluralName: "Actives" })
    .returning();
  const [ana] = await t.db
    .insert(members)
    .values({ firstName: "Ana", lastName: "Test", email: "ana@example.com" })
    .returning();
  memberId = ana!.id;
  await acceptInvitation(t.db, ana!);
  await t.db
    .insert(memberAccountTypes)
    .values({ memberId, termId: term!.id, accountTypeId: type!.id });
});
afterEach(async () => {
  vi.unstubAllEnvs();
  unpinClock();
  await t.close();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  clearSwitchCache();
});

const newEvent = async (over: Partial<typeof events.$inferInsert> = {}) => {
  const startsAt = over.startsAt ?? at("2027-02-10T19:00");
  const [event] = await t.db
    .insert(events)
    .values({
      title: "Trivia night",
      startsAt,
      endsAt: new Date(startsAt.getTime() + 2 * 60 * 60 * 1000),
      locations: [{ text: "the Student Union", note: null }],
      ...over,
    })
    .returning();
  await t.db.insert(eventSignUps).values({ eventId: event!.id, memberId });
  return event!.id;
};

describe("an event reminder", () => {
  /** Runs its job at that time: what the member is told, and the email's subject. */
  const runAt = async (eventId: string, when: Date) => {
    pinClock(when);
    await eventReminderHandlers()["event-reminder"]!({
      db: t.db,
      payload: { eventId },
    } as never);
    const told = await t.db.select().from(notifications);
    const emails = (await t.db.select().from(outbox)).filter(
      (row) => row.kind === "notification-email",
    );
    return {
      told: told.map((n) => plainText(n.parts as TextPart[])),
      subjects: emails.map((e) => (e.payload as { subject: string }).subject),
    };
  };

  it.each<[string, Date, Partial<typeof events.$inferInsert>, string, string]>([
    [
      "the evening before, on time",
      at("2027-02-09T18:00"),
      {},
      "Trivia night is tomorrow at 7:00 PM, at the Student Union.",
      "Tomorrow: Trivia night, 7:00 PM",
    ],
    [
      "the evening before, sent the next morning",
      at("2027-02-10T08:00"),
      {},
      "Trivia night is today at 7:00 PM, at the Student Union.",
      "Today: Trivia night, 7:00 PM",
    ],
    [
      "2 hours before, on time",
      at("2027-02-10T17:00"),
      { reminder: "2-hours-before" },
      "Trivia night starts at 7:00 PM, in 2 hours, at the Student Union.",
      "In 2 hours: Trivia night, 7:00 PM",
    ],
    [
      "2 hours before, sent half an hour before",
      at("2027-02-10T18:30"),
      { reminder: "2-hours-before" },
      "Trivia night is today at 7:00 PM, at the Student Union.",
      "Today: Trivia night, 7:00 PM",
    ],
    [
      "an event moved to another day while its job waited to run",
      at("2027-02-07T08:00"),
      {},
      "Trivia night is on Wed, Feb 10 at 7:00 PM, at the Student Union.",
      "Wed, Feb 10: Trivia night, 7:00 PM",
    ],
  ])("says when the event is: %s", async (_, when, over, text, subject) => {
    const eventId = await newEvent(over);
    expect(await runAt(eventId, when)).toEqual({
      told: [text],
      subjects: [subject],
    });
  });

  it("isn't sent once the event has started", async () => {
    const eventId = await newEvent();
    const nothing = { told: [], subjects: [] };
    expect(await runAt(eventId, at("2027-02-10T19:00"))).toEqual(nothing);
    expect(await runAt(eventId, at("2027-02-13T09:00"))).toEqual(nothing);
    // An all-day event has started once its day has.
    const allDay = await newEvent({
      allDay: true,
      startsAt: at("2027-02-12T00:00"),
      endsAt: at("2027-02-13T00:00"),
    });
    expect(await runAt(allDay, at("2027-02-12T08:00"))).toEqual(nothing);
  });
});

describe("the Sunday email of the week's events", () => {
  const sendAt = at("2027-02-07T18:00");
  const runAt = async (when: Date) => {
    pinClock(when);
    vi.mocked(sendEmails).mockClear();
    await weeklyEventsHandlers()["weekly-events"]!({
      db: t.db,
      payload: { sendAt: sendAt.toISOString() },
    } as never);
    return vi
      .mocked(sendEmails)
      .mock.calls.flatMap(([{ emails }]) => emails)
      .map((e) => ({ subject: e.subject, text: e.text }));
  };

  it.each([
    ["signed up for", "Signed up · "],
    ["have a spot held at", "Spot held until 9:00 AM Tue, Feb 9 · "],
  ])(
    "lists an event they %s only while they can see it",
    async (standing, start) => {
      await newEvent({ title: "Study hours" });
      const eventId = await newEvent();
      if (standing !== "signed up for") {
        await t.db
          .delete(eventSignUps)
          .where(eq(eventSignUps.eventId, eventId));
        await t.db.insert(eventWaitlist).values({
          eventId,
          memberId,
          offeredAt: sendAt,
          holdUntil: at("2027-02-09T09:00"),
        });
      }
      const [seen] = await runAt(sendAt);
      expect(seen!.text).toContain(`${start}Wed, Feb 10 · 7:00 PM · Trivia`);

      const [others] = await t.db
        .insert(accountTypes)
        .values({ name: "Pledge", pluralName: "Pledges" })
        .returning();
      await t.db
        .update(events)
        .set({
          whoCanSee: {
            accountTypeIds: [others!.id],
            groupIds: [],
            positionIds: [],
          },
        })
        .where(eq(events.id, eventId));
      const [hidden] = await runAt(sendAt);
      expect(hidden!.subject).toBe("This week: 1 event");
      expect(hidden!.text).toContain("Study hours");
      expect(hidden!.text).not.toContain("Trivia night");
      expect(hidden!.text).not.toContain(eventId);
    },
  );

  it("leaves out events that have started when it's sent late", async () => {
    await newEvent({ title: "Study hours", startsAt: at("2027-02-08T10:00") });
    await newEvent();
    const [onTime] = await runAt(sendAt);
    expect(onTime!.text).toContain("Study hours");
    expect(onTime!.text).toContain("Trivia night");

    const [late] = await runAt(at("2027-02-09T09:00"));
    expect(late!.subject).toBe("This week: 1 event");
    expect(late!.text).not.toContain("Study hours");
    expect(late!.text).toContain("Trivia night");
    expect(await runAt(at("2027-02-11T09:00"))).toEqual([]);
  });
});
