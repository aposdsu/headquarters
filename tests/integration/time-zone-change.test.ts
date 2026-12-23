import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  changeChapterSettings,
  describeTimeZoneChange,
} from "@/server/actions/chapter-settings.ts";
import { formatChapterTime } from "@/server/chapter-time.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import * as s from "@/server/db/schema.ts";
import { scheduleDuesReminder } from "@/server/dues-reminders.ts";
import { createWeeklyEventsTask } from "@/server/email/weekly-events.ts";
import { timeEventReminders } from "@/server/event-reminders.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { timeTaskReminders } from "@/server/task-reminders.ts";
import { afterTermChange } from "@/server/term-start.ts";
import { createTestDb } from "../support/db.ts";

// What a new chapter time zone does to what's already saved. Timed events keep
// the moment they start; whole days stay on their day, and a reminder that goes
// at a time of day goes at that time in the new zone.

const PACIFIC = "America/Los_Angeles";
const HAWAII = "Pacific/Honolulu";
const EASTERN = "America/New_York";

let t: Awaited<ReturnType<typeof createTestDb>>;
let admin: { memberId: string };
let termId: string;
let savedSwitches: string | undefined;

const at = (iso: string) => new Date(iso);
/** A stored moment as the clock reads it in a zone. */
const reads = (d: Date, zone: string) =>
  formatChapterTime(d, zone, "yyyy-MM-dd HH:mm");

beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
  // Wednesday, February 10, noon in Los Angeles.
  pinClock(at("2027-02-10T20:00:00Z"));
  await t.db
    .insert(s.featureSwitches)
    .values({ name: "chapter-setup", state: "everyone" });
  clearSwitchCache();
  const [term] = await t.db
    .insert(s.terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning();
  termId = term.id;
  const [riley] = await t.db
    .insert(s.members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  await t.db.insert(s.admins).values({ memberId: riley.id });
  admin = { memberId: riley.id };
  await change(PACIFIC);
});
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  clearSwitchCache();
  unpinClock();
  await t.close();
});

async function change(timeZone: string) {
  const r = await changeChapterSettings(t.db, admin, { timeZone });
  expect(r.ok, JSON.stringify(r)).toBe(true);
}

async function event(
  values: Partial<typeof s.events.$inferInsert> & { startsAt: Date },
) {
  const [row] = await t.db
    .insert(s.events)
    .values({
      title: "Meeting",
      endsAt: new Date(values.startsAt.getTime() + 60 * 60 * 1000),
      createdAt: at("2027-02-01T20:00:00Z"),
      ...values,
    })
    .returning();
  return row;
}
const eventNow = async (id: string) =>
  (await t.db.select().from(s.events).where(eq(s.events.id, id)))[0];
const waiting = async () =>
  new Map(
    (await t.db.select().from(s.scheduledJob)).map((j) => [
      j.key,
      { runAt: j.runAt, payload: j.payload },
    ]),
  );

describe("what the question says", () => {
  const ask = async (timeZone: string) => {
    const r = await describeTimeZoneChange(t.db, admin, { timeZone });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    return r.ok ? r.data : null;
  };

  it("counts the events still to come whose clock time moves, with the next one's time in both zones", async () => {
    // 7:00 PM in Los Angeles.
    await event({ title: "Later", startsAt: at("2027-03-04T03:00:00Z") });
    // 5:30 PM.
    await event({ title: "Next", startsAt: at("2027-02-13T01:30:00Z") });
    await event({ title: "Past", startsAt: at("2027-02-02T03:00:00Z") });
    await event({
      title: "Cancelled",
      startsAt: at("2027-02-12T03:00:00Z"),
      cancelledAt: at("2027-02-09T03:00:00Z"),
    });
    await event({
      title: "All day",
      allDay: true,
      startsAt: at("2027-02-12T08:00:00Z"),
      endsAt: at("2027-02-13T08:00:00Z"),
    });

    expect(await ask(EASTERN)).toEqual({
      refused: null,
      events: 2,
      next: { from: "5:30 PM", to: "8:30 PM", day: null },
    });
  });

  it("says when the next one lands on another day", async () => {
    // 11:30 PM in Los Angeles.
    await event({ startsAt: at("2027-02-13T07:30:00Z") });
    expect((await ask("America/Denver"))?.next).toEqual({
      from: "11:30 PM",
      to: "12:30 AM",
      day: "after",
    });
    await t.db.delete(s.events);
    // 1:00 AM.
    await event({ startsAt: at("2027-02-13T09:00:00Z") });
    expect((await ask(HAWAII))?.next).toEqual({
      from: "1:00 AM",
      to: "11:00 PM",
      day: "before",
    });
  });

  it("counts none when nothing's coming, for the same zone, or for a zone that reads the same", async () => {
    expect(await ask(EASTERN)).toEqual({
      refused: null,
      events: 0,
      next: null,
    });
    await event({ startsAt: at("2027-02-13T01:30:00Z") });
    expect((await ask(PACIFIC))?.events).toBe(0);
    // Denver and Phoenix differ only in summer.
    await change("America/Denver");
    expect((await ask("America/Phoenix"))?.events).toBe(0);
    await event({ startsAt: at("2027-04-13T01:30:00Z") });
    expect((await ask("America/Phoenix"))?.events).toBe(1);
  });

  it("saves nothing, and refuses someone who can't change chapter settings", async () => {
    await event({ startsAt: at("2027-02-13T01:30:00Z") });
    await ask(EASTERN);
    const [zone] = await t.db
      .select()
      .from(s.chapterSettings)
      .where(eq(s.chapterSettings.name, "timeZone"));
    expect(zone.value).toBe(PACIFIC);
    const [plain] = await t.db
      .insert(s.members)
      .values({ firstName: "Sam", lastName: "Ortiz" })
      .returning();
    expect(
      await describeTimeZoneChange(
        t.db,
        { memberId: plain.id },
        { timeZone: EASTERN },
      ),
    ).toEqual({ ok: false, error: "forbidden" });
  });

  it("says why it would be refused, when it's another day there and that changes who can change permissions", async () => {
    // 9 PM on the 10th in Los Angeles, the 11th in New York.
    pinClock(at("2027-02-11T05:00:00Z"));
    const role = async (permission: string, forTerm: string, who: string) => {
      const [r] = await t.db
        .insert(s.roles)
        .values({ name: permission })
        .returning();
      await t.db.insert(s.rolePermissions).values({ roleId: r.id, permission });
      await t.db
        .insert(s.grants)
        .values({ roleId: r.id, termId: forTerm, memberId: who });
    };
    await t.db
      .update(s.terms)
      .set({ endsOn: "2027-02-10" })
      .where(eq(s.terms.id, termId));
    const [next] = await t.db
      .insert(s.terms)
      .values({ name: "Next", startsOn: "2027-02-11", endsOn: "2027-05-14" })
      .returning();
    const [officer, giver] = await t.db
      .insert(s.members)
      .values([
        { firstName: "Sam", lastName: "Ortiz" },
        { firstName: "Ana", lastName: "Lopez" },
      ])
      .returning();
    await role("change-chapter-settings", termId, officer.id);
    await role("change-permissions", next.id, giver.id);

    const r = await describeTimeZoneChange(
      t.db,
      { memberId: officer.id },
      { timeZone: EASTERN },
    );
    expect(r).toMatchObject({
      ok: true,
      data: { refused: expect.stringContaining("can choose Eastern time now") },
    });
  });
});

describe("what's saved", () => {
  it.each([HAWAII, EASTERN])(
    "keeps an all-day event on its days, and a timed one at its moment, in %s",
    async (zone) => {
      const allDay = await event({
        allDay: true,
        startsAt: at("2027-02-20T08:00:00Z"),
        endsAt: at("2027-02-22T08:00:00Z"),
      });
      const past = await event({
        allDay: true,
        startsAt: at("2026-10-03T07:00:00Z"),
        endsAt: at("2026-10-04T07:00:00Z"),
      });
      const timed = await event({ startsAt: at("2027-02-13T01:30:00Z") });

      await change(zone);

      const days = async (id: string) => {
        const e = await eventNow(id);
        return [reads(e.startsAt, zone), reads(e.endsAt, zone)];
      };
      expect(await days(allDay.id)).toEqual([
        "2027-02-20 00:00",
        "2027-02-22 00:00",
      ]);
      expect(await days(past.id)).toEqual([
        "2026-10-03 00:00",
        "2026-10-04 00:00",
      ]);
      expect((await eventNow(timed.id)).startsAt).toEqual(timed.startsAt);
    },
  );

  it("keeps a subscribed calendar's all-day events on their day too", async () => {
    const [calendar] = await t.db
      .insert(s.calendars)
      .values({ name: "School", color: "blue" })
      .returning();
    await t.db.insert(s.subscribedCalendarEvents).values([
      {
        calendarId: calendar.id,
        googleEventId: "holiday",
        allDay: true,
        startsAt: at("2027-02-15T08:00:00Z"),
        endsAt: at("2027-02-16T08:00:00Z"),
      },
      {
        calendarId: calendar.id,
        googleEventId: "talk",
        startsAt: at("2027-02-15T20:00:00Z"),
        endsAt: at("2027-02-15T21:00:00Z"),
      },
    ]);
    await change(HAWAII);
    const rows = await t.db.select().from(s.subscribedCalendarEvents);
    const holiday = rows.find((r) => r.googleEventId === "holiday")!;
    expect(reads(holiday.startsAt, HAWAII)).toBe("2027-02-15 00:00");
    expect(reads(holiday.endsAt, HAWAII)).toBe("2027-02-16 00:00");
    expect(rows.find((r) => r.googleEventId === "talk")!.startsAt).toEqual(
      at("2027-02-15T20:00:00Z"),
    );
  });

  it("changes nothing when the same zone is saved again", async () => {
    const e = await event({
      allDay: true,
      startsAt: at("2027-02-20T08:00:00Z"),
      endsAt: at("2027-02-21T08:00:00Z"),
    });
    await change(PACIFIC);
    expect(await eventNow(e.id)).toEqual(e);
  });
});

describe("reminders already waiting", () => {
  it("moves the evening before to 6 PM in the new zone, and leaves the ones that count back from the start", async () => {
    const evening = await event({ startsAt: at("2027-02-20T03:00:00Z") });
    const twoHours = await event({
      startsAt: at("2027-02-20T03:00:00Z"),
      reminder: "2-hours-before",
    });
    const allDay = await event({
      allDay: true,
      startsAt: at("2027-02-20T08:00:00Z"),
      endsAt: at("2027-02-21T08:00:00Z"),
      reminder: "2-hours-before",
    });
    await timeEventReminders(t.db, [evening.id, twoHours.id, allDay.id]);

    await change(HAWAII);

    const jobs = await waiting();
    const runs = (id: string) => jobs.get(`event-reminder:${id}`)!.runAt;
    // The event is at 5 PM on the 19th there, so its evening before is the 18th.
    expect(reads(runs(evening.id), HAWAII)).toBe("2027-02-18 18:00");
    expect(runs(twoHours.id)).toEqual(at("2027-02-20T01:00:00Z"));
    // Its day starts at midnight in the new zone.
    expect(reads(runs(allDay.id), HAWAII)).toBe("2027-02-19 22:00");
  });

  it("moves a task's and the dues' reminders to 9 AM in the new zone", async () => {
    const [task] = await t.db
      .insert(s.tasks)
      .values({ title: "Form", termId, dueOn: "2027-02-20" })
      .returning();
    await timeTaskReminders(t.db, task);
    await t.db.insert(s.duesTerms).values({ termId, dueOn: "2027-03-19" });
    await scheduleDuesReminder(t.db, { id: termId, dueOn: "2027-03-19" });

    await change(EASTERN);

    const jobs = await waiting();
    const runs = (key: string) => reads(jobs.get(key)!.runAt, EASTERN);
    expect(runs(`task-due:${task.id}`)).toBe("2027-02-17 09:00");
    expect(runs(`task-overdue:${task.id}`)).toBe("2027-02-21 09:00");
    expect(runs(`dues-reminder:${termId}:2027-03-19`)).toBe("2027-03-12 09:00");
  });

  it("moves the Sunday email to 6 PM in the new zone, once", async () => {
    await createWeeklyEventsTask()({ db: t.db, qstash: null } as never);
    await change(EASTERN);
    await createWeeklyEventsTask()({ db: t.db, qstash: null } as never);

    const jobs = [...(await waiting())].filter(([key]) =>
      key.startsWith("weekly-events"),
    );
    expect(jobs).toHaveLength(1);
    const [, job] = jobs[0];
    expect(reads(job.runAt, EASTERN)).toBe("2027-02-14 18:00");
    expect(job.payload).toEqual({ sendAt: job.runAt.toISOString() });
  });

  it("moves the night the next term starts", async () => {
    await t.db
      .insert(s.featureSwitches)
      .values({ name: "start-a-term", state: "everyone" });
    clearSwitchCache();
    const [next] = await t.db
      .insert(s.terms)
      .values({
        name: "Fall 2027",
        startsOn: "2027-08-23",
        endsOn: "2027-12-10",
      })
      .returning();
    await afterTermChange(t.db, next.id, "created", admin.memberId);
    await change(EASTERN);
    const [job, ...more] = [...(await waiting()).values()];
    expect(more).toEqual([]);
    expect(reads(job.runAt, EASTERN)).toBe("2027-08-22 23:45");
  });

  it("still sends a reminder whose new time has just passed, at the time it had", async () => {
    // 4 PM in Los Angeles, two hours before the reminder; 7 PM in New York.
    const e = await event({ startsAt: at("2027-02-12T03:00:00Z") });
    await timeEventReminders(t.db, [e.id]);
    const key = `event-reminder:${e.id}`;
    const { runAt } = (await waiting()).get(key)!;
    expect(reads(runAt, PACIFIC)).toBe("2027-02-10 18:00");
    pinClock(at("2027-02-11T00:00:00Z"));
    await change(EASTERN);
    expect((await waiting()).get(key)!.runAt).toEqual(runAt);
  });
});
