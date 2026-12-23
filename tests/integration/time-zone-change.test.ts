import { eq } from "drizzle-orm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  changeChapterSettings,
  describeTimeZoneChange,
} from "@/server/actions/chapter-settings.ts";
import { DraftRows } from "@/app/(app)/(shell)/blog/post-rows.tsx";
import { ATTENDANCE_NOTICE_KIND } from "@/server/attendance-notices.ts";
import { listOwnPosts } from "@/server/blog/read.ts";
import { getChapterSettings } from "@/server/chapter-settings.ts";
import { formatChapterTime } from "@/server/chapter-time.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import * as s from "@/server/db/schema.ts";
import { scheduleDuesReminder } from "@/server/dues-reminders.ts";
import { createWeeklyEventsTask } from "@/server/email/weekly-events.ts";
import {
  eventReminderHandlers,
  timeEventReminders,
} from "@/server/event-reminders.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import type { QStashClient } from "@/server/jobs/qstash.ts";
import { createSweepScheduleHandler } from "@/server/jobs/sweep-schedule.ts";
import { timeTaskReminders } from "@/server/task-reminders.ts";
import { afterTermChange } from "@/server/term-start.ts";
import { createTestDb } from "../support/db.ts";

// What a new chapter time zone does to what's already saved. Timed events keep
// the moment they start; whole days stay on their day, and a reminder that goes
// at a time of day goes at that time in the new zone.

/** What was sent to QStash, while a test has one. */
const sent: unknown[] = [];
let qstash: QStashClient | null = null;
vi.mock("@/server/jobs/qstash.ts", async (original) => ({
  ...(await original<typeof import("@/server/jobs/qstash.ts")>()),
  getQStash: () => qstash,
}));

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
  sent.length = 0;
  qstash = null;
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

it("shows a scheduled blog post at the new zone's time in the list of posts, publishing at the same moment", async () => {
  await t.db.insert(s.blogPosts).values({
    authorMemberId: admin.memberId,
    title: "Spring service",
    state: "scheduled",
    // 9:30 PM on Friday in Los Angeles.
    publishAt: at("2027-02-13T05:30:00Z"),
  });
  const list = async () =>
    renderToStaticMarkup(
      createElement(DraftRows, {
        rows: await listOwnPosts(t.db, admin.memberId),
        timeZone: (await getChapterSettings(t.db)).timeZone,
        now: now(),
      }),
    );
  expect(await list()).toContain("Publishes Fri, Feb 12, 9:30 PM");

  await change(EASTERN);
  expect(await list()).toContain("Publishes Sat, Feb 13, 12:30 AM");
  const [post] = await t.db.select().from(s.blogPosts);
  expect(post.publishAt).toEqual(at("2027-02-13T05:30:00Z"));
});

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
      announcements: false,
      blogPosts: false,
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
      announcements: false,
      blogPosts: false,
    });
    await event({ startsAt: at("2027-02-13T01:30:00Z") });
    expect((await ask(PACIFIC))?.events).toBe(0);
    // Denver and Phoenix differ only in summer.
    await change("America/Denver");
    expect((await ask("America/Phoenix"))?.events).toBe(0);
    await event({ startsAt: at("2027-04-13T01:30:00Z") });
    expect((await ask("America/Phoenix"))?.events).toBe(1);
  });

  it("says whether an announcement or a blog post has a time still to come", async () => {
    const past = at("2027-02-09T20:00:00Z");
    const soon = at("2027-02-12T20:00:00Z");
    const said = async () => {
      const { announcements, blogPosts } = (await ask(EASTERN))!;
      return { announcements, blogPosts };
    };
    const banner = (bannerFrom: Date, bannerUntil: Date) => ({
      bannerText: "Rush week",
      bannerTone: "notice",
      bannerFrom,
      bannerUntil,
    });
    const popup = (popupFrom: Date, popupUntil: Date) => ({
      popupTitle: "Vote",
      popupText: "Today",
      popupFrom,
      popupUntil,
    });
    const over = at("2027-02-08T20:00:00Z");
    for (const [values, counts] of [
      [{ postedAt: past, ...banner(over, past), ...popup(over, past) }, false],
      [{ postAt: past, postedAt: past }, false],
      [{ postAt: soon }, true],
      // Showing now, with an end to come.
      [{ postedAt: past, ...banner(past, soon) }, true],
      [{ postedAt: past, ...popup(soon, at("2027-02-13T20:00:00Z")) }, true],
    ] as const) {
      await t.db.insert(s.announcements).values({
        postedBy: admin.memberId,
        text: "Hello",
        audience: { kind: "everyone" },
        ...values,
      });
      expect(await said()).toEqual({ announcements: counts, blogPosts: false });
      await t.db.delete(s.announcements);
    }
    for (const [state, publishAt, counts] of [
      ["draft", soon, false],
      ["submitted", soon, true],
      ["scheduled", soon, true],
      ["scheduled", past, false],
    ] as const) {
      await t.db.insert(s.blogPosts).values({
        title: "Service day",
        authorMemberId: admin.memberId,
        state,
        publishAt,
      });
      expect(await said(), state).toEqual({
        announcements: false,
        blogPosts: counts,
      });
      await t.db.delete(s.blogPosts);
    }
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

  it("saves the new times without waiting for QStash, then hands over the ones due before the next sweep", async () => {
    // Tomorrow, and next week.
    const soon = await event({ startsAt: at("2027-02-12T03:00:00Z") });
    const later = await event({ startsAt: at("2027-02-20T03:00:00Z") });
    const steady = await event({
      startsAt: at("2027-02-12T03:00:00Z"),
      reminder: "2-hours-before",
    });
    await timeEventReminders(t.db, [soon.id, later.id, steady.id]);
    await t.db
      .update(s.scheduledJob)
      .set({ handedOverAt: at("2027-02-09T00:00:00Z") });
    qstash = {
      publish: async ({ body }) => void sent.push(body),
      verify: async () => true,
    };

    await change(EASTERN);
    // Only the call for a delivery, which comes after the change is saved.
    expect(sent).toEqual([{}]);

    sent.length = 0;
    await createSweepScheduleHandler(() => ({
      list: async () => [],
      create: async () => {},
      delete: async () => {},
    }))({ db: t.db } as never);
    // The one counted back from the start didn't move, so QStash has it already.
    expect(sent).toEqual([{ job: `event-reminder:${soon.id}` }]);
  });

  it("hands reminders over though the schedule is refused, and tries again only what QStash didn't take", async () => {
    const first = await event({ startsAt: at("2027-02-12T03:00:00Z") });
    const second = await event({ startsAt: at("2027-02-12T04:00:00Z") });
    await timeEventReminders(t.db, [first.id, second.id]);
    await change(EASTERN);
    const [one, two] = [first, second].map((e) => `event-reminder:${e.id}`);

    let refused: string | null = two;
    let scheduled = 0;
    qstash = {
      publish: async ({ body }) => {
        const { job } = body as { job: string };
        if (job === refused) throw new Error("Refused");
        sent.push(job);
      },
      verify: async () => true,
    };
    let scheduleFails = true;
    const follow = () =>
      createSweepScheduleHandler(() => ({
        list: async () => [],
        create: async () => {
          if (scheduleFails) throw new Error("No schedule");
          scheduled++;
        },
        delete: async () => {},
      }))({ db: t.db } as never);

    await expect(follow()).rejects.toThrow("No schedule");
    expect(sent).toEqual([one]);

    scheduleFails = false;
    await expect(follow()).rejects.toThrow("didn't take 1");
    expect(scheduled).toBe(1);

    refused = null;
    await follow();
    expect(sent).toEqual([one, two]);
  });

  it("sends an all-day event's reminder at once when the day starts before its old time", async () => {
    const day = {
      allDay: true,
      startsAt: at("2027-02-20T08:00:00Z"),
      endsAt: at("2027-02-21T08:00:00Z"),
    };
    // 7 PM on the 19th in Tokyo: past its new time, and the day starts at midnight.
    pinClock(at("2027-02-19T10:00:00Z"));
    const e = await event(day);
    await timeEventReminders(t.db, [e.id]);
    await change("Asia/Tokyo");
    expect((await waiting()).get(`event-reminder:${e.id}`)!.runAt).toEqual(
      at("2027-02-19T10:00:00Z"),
    );
  });

  it("reminds once for the day it's on, and again when the event then moves to another day", async () => {
    await t.db
      .insert(s.featureSwitches)
      .values({ name: "notifications", state: "everyone" });
    clearSwitchCache();
    const e = await event({ startsAt: at("2027-02-12T03:00:00Z") });
    await t.db
      .insert(s.eventSignUps)
      .values({ eventId: e.id, memberId: admin.memberId });
    await timeEventReminders(t.db, [e.id]);
    const key = `event-reminder:${e.id}`;
    const remind = async () => {
      await t.db
        .update(s.scheduledJob)
        .set({ queuedAt: new Date() })
        .where(eq(s.scheduledJob.key, key));
      await eventReminderHandlers()["event-reminder"]({
        payload: { eventId: e.id },
        db: t.db,
      } as never);
      return t.db.$count(
        s.notifications,
        eq(s.notifications.kind, "event-reminder"),
      );
    };
    pinClock(at("2027-02-11T02:00:00Z"));
    expect(await remind()).toBe(1);

    // Two hours before it would go there.
    await change(HAWAII);
    expect(await remind()).toBe(1);

    await t.db
      .update(s.events)
      .set({
        startsAt: at("2027-02-19T03:00:00Z"),
        endsAt: at("2027-02-19T04:00:00Z"),
      })
      .where(eq(s.events.id, e.id));
    await timeEventReminders(t.db, [e.id]);
    expect(reads((await waiting()).get(key)!.runAt, HAWAII)).toBe(
      "2027-02-17 18:00",
    );
    pinClock(at("2027-02-18T04:00:00Z"));
    expect(await remind()).toBe(2);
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

  it("ends where it began when the zone changes and changes back", async () => {
    const allDay = await event({
      allDay: true,
      startsAt: at("2027-02-20T08:00:00Z"),
      endsAt: at("2027-02-21T08:00:00Z"),
    });
    const timed = await event({ startsAt: at("2027-02-20T03:00:00Z") });
    await timeEventReminders(t.db, [allDay.id, timed.id]);
    await createWeeklyEventsTask()({ db: t.db, qstash: null } as never);
    const before = await waiting();

    await change(HAWAII);
    await change("Asia/Tokyo");
    await change(PACIFIC);

    expect(await eventNow(allDay.id)).toEqual(allDay);
    const after = await waiting();
    for (const [key, job] of before) expect(after.get(key), key).toEqual(job);
  });

  it("keeps the Sunday email on its Sunday when a zone where it's already Monday comes between", async () => {
    // Sunday, 5 PM in Los Angeles: an hour to go. In Tokyo it's Monday morning.
    pinClock(at("2027-02-15T01:00:00Z"));
    await createWeeklyEventsTask()({ db: t.db, qstash: null } as never);
    const [key, made] = [...(await waiting())][0];
    expect(reads(made.runAt, PACIFIC)).toBe("2027-02-14 18:00");
    await change("Asia/Tokyo");
    expect((await waiting()).get(key)).toEqual(made);
    await change(HAWAII);
    expect(reads((await waiting()).get(key)!.runAt, HAWAII)).toBe(
      "2027-02-14 18:00",
    );
  });

  it("doesn't send again what has already gone", async () => {
    const e = await event({ startsAt: at("2027-02-12T03:00:00Z") });
    await timeEventReminders(t.db, [e.id]);
    // It went at 6 PM; in Honolulu that's still two hours away.
    pinClock(at("2027-02-11T02:05:00Z"));
    await t.db
      .update(s.scheduledJob)
      .set({ queuedAt: at("2027-02-11T02:00:00Z") });
    const sent = await waiting();
    await change(HAWAII);
    expect(await waiting()).toEqual(sent);
  });

  it("leaves a timed event under way alone, and ends an all-day one at midnight in the new zone", async () => {
    // Noon in Los Angeles.
    const timed = await event({
      startsAt: at("2027-02-10T19:00:00Z"),
      endsAt: at("2027-02-10T22:00:00Z"),
    });
    const allDay = await event({
      allDay: true,
      startsAt: at("2027-02-10T08:00:00Z"),
      endsAt: at("2027-02-11T08:00:00Z"),
    });
    const asked = await describeTimeZoneChange(t.db, admin, {
      timeZone: EASTERN,
    });
    expect(asked).toMatchObject({ ok: true, data: { events: 0, next: null } });
    await change(EASTERN);
    expect(await eventNow(timed.id)).toEqual(timed);
    const ends = (await eventNow(allDay.id)).endsAt;
    expect(reads(ends, EASTERN)).toBe("2027-02-11 00:00");
    // The notice to who didn't check in goes when it ends.
    const notices = [...(await waiting())].filter(([key]) =>
      key.startsWith(`${ATTENDANCE_NOTICE_KIND}:${allDay.id}`),
    );
    expect(notices.map(([, job]) => job.runAt)).toEqual([ends]);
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
