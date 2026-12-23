import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBehindNoticesTask } from "@/server/behind-notices.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  chapterSettings,
  events,
  eventSignUps,
  members,
  memberAccountTypes,
  notifications,
  outbox,
  pushSubscriptions,
  requirementTargets,
  requirementTerms,
  requirements,
  taskAudiences,
  taskCompletions,
  tasks,
  terms,
} from "@/server/db/schema.ts";
import { sendEmails } from "@/server/email/send.ts";
import { eventReminderHandlers } from "@/server/event-reminders.ts";
import type { Handler } from "@/server/jobs/outbox.ts";
import { createNotificationEmailHandler } from "@/server/notifications/email.ts";
import { plainText, type TextPart } from "@/server/notifications/model.ts";
import { createPushHandler } from "@/server/notifications/push.ts";
import { sendNotification } from "@/server/notifications/send.ts";
import { taskReminderHandlers } from "@/server/task-reminders.ts";
import { createTestDb } from "../support/db.ts";

// A notification made on time can be emailed or pushed hours later, after
// failed tries or at Gmail's daily limit. "Tomorrow" has to be true when it
// goes, while the notification in HQ stays as it was made.

vi.mock("@/server/email/send.ts", async (original) => ({
  ...(await original<typeof import("@/server/email/send.ts")>()),
  sendEmails: vi.fn(async () => {}),
}));

let t: Awaited<ReturnType<typeof createTestDb>>;
let ana: string;
let termId: string;
let typeId: string;
/** A time in the chapter's time zone, before daylight saving starts. */
const at = (wall: string) => new Date(`${wall}:00-08:00`);

beforeEach(async () => {
  t = await createTestDb();
  vi.mocked(sendEmails).mockClear();
  vi.stubGlobal("fetch", async () => new Response("{}"));
  pinClock(at("2027-02-01T12:00"));
  await t.db
    .insert(chapterSettings)
    .values({ name: "timeZone", value: "America/Los_Angeles" });
  const [term] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-03-05",
      isCurrent: true,
    })
    .returning();
  termId = term!.id;
  const [type] = await t.db
    .insert(accountTypes)
    .values({ name: "Active", pluralName: "Actives" })
    .returning();
  typeId = type!.id;
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Ana", lastName: "Test", email: "ana@example.com" })
    .returning();
  ana = member!.id;
  await t.db
    .insert(memberAccountTypes)
    .values({ memberId: ana, termId, accountTypeId: typeId });
  await t.db.insert(pushSubscriptions).values({
    memberId: ana,
    endpoint: "https://fcm.googleapis.com/fcm/send/ana",
    p256dh: "p256dh",
    auth: "auth",
  });
});
afterEach(async () => {
  unpinClock();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await t.close();
});

const run = (handler: Handler, payload: unknown) =>
  handler({ db: t.db, payload, step: (_name, fn) => fn() });

const inHq = async () =>
  (await t.db.select().from(notifications)).map((n) =>
    plainText(n.parts as TextPart[]),
  );

/** Carries out the queued email and push at that time: what each says, and how long the push may wait. */
async function deliverAt(when: Date) {
  pinClock(when);
  vi.mocked(sendEmails).mockClear();
  const pushes: { body: string; hours: number }[] = [];
  const push = createPushHandler(async (_device, payload, options) => {
    pushes.push({
      body: (JSON.parse(payload) as { body: string }).body,
      hours: options.ttl / 3600,
    });
  });
  for (const row of await t.db.select().from(outbox)) {
    if (row.kind === "push") await run(push, row.payload);
    if (row.kind === "notification-email") {
      await run(createNotificationEmailHandler(), row.payload);
    }
  }
  const emails = vi
    .mocked(sendEmails)
    .mock.calls.flatMap(([{ emails }]) => emails)
    .map((e) => ({ subject: e.subject, says: e.text.split("\n")[0] }));
  return { emails, pushes };
}

const NOTHING = { emails: [], pushes: [] };

describe("an event reminder", () => {
  async function reminded(over: Partial<typeof events.$inferInsert> = {}) {
    const startsAt = at("2027-02-10T19:00");
    const [event] = await t.db
      .insert(events)
      .values({
        title: "Trivia night",
        startsAt,
        endsAt: new Date(startsAt.getTime() + 2 * 60 * 60 * 1000),
        ...over,
      })
      .returning();
    await t.db
      .insert(eventSignUps)
      .values({ eventId: event!.id, memberId: ana });
    pinClock(
      over.reminder === "2-hours-before"
        ? at("2027-02-10T17:00")
        : at("2027-02-09T18:00"),
    );
    await run(eventReminderHandlers()["event-reminder"]!, {
      eventId: event!.id,
    });
    return event!.id;
  }

  it("goes as it was made while that's true, without reading the event again", async () => {
    await reminded();
    const read = vi.spyOn(t.client, "query");
    expect(await deliverAt(at("2027-02-09T23:00"))).toEqual({
      emails: [
        {
          subject: "Tomorrow: Trivia night, 7:00 PM",
          says: "Trivia night is tomorrow at 7:00 PM.",
        },
      ],
      // Until midnight, when it stops being tomorrow.
      pushes: [{ body: "Trivia night is tomorrow at 7:00 PM.", hours: 1 }],
    });
    expect(
      read.mock.calls.filter(([sql]) => /from "events"/.test(String(sql))),
    ).toEqual([]);
  });

  it("says today once tomorrow has come, and stays as it was in HQ", async () => {
    await reminded();
    expect(await deliverAt(at("2027-02-10T07:00"))).toEqual({
      emails: [
        {
          subject: "Today: Trivia night, 7:00 PM",
          says: "Trivia night is today at 7:00 PM.",
        },
      ],
      pushes: [{ body: "Trivia night is today at 7:00 PM.", hours: 12 }],
    });
    expect(await inHq()).toEqual(["Trivia night is tomorrow at 7:00 PM."]);
  });

  it("stops saying in 2 hours a quarter of an hour late", async () => {
    await reminded({ reminder: "2-hours-before" });
    const onTime = await deliverAt(at("2027-02-10T17:10"));
    expect(onTime.emails[0]!.subject).toBe("In 2 hours: Trivia night, 7:00 PM");
    const late = await deliverAt(at("2027-02-10T18:00"));
    expect(late.emails[0]!.subject).toBe("Today: Trivia night, 7:00 PM");
    expect(late.pushes[0]!.body).toBe("Trivia night is today at 7:00 PM.");
  });

  it("isn't sent once the event has started, or was cancelled meanwhile", async () => {
    const eventId = await reminded();
    expect(await deliverAt(at("2027-02-10T19:00"))).toEqual(NOTHING);
    await t.db
      .update(events)
      .set({ cancelledAt: at("2027-02-10T06:00") })
      .where(eq(events.id, eventId));
    expect(await deliverAt(at("2027-02-10T07:00"))).toEqual(NOTHING);
    expect(await inHq()).toHaveLength(1);
  });

  it("says the new day when the event was moved meanwhile", async () => {
    const eventId = await reminded();
    await t.db
      .update(events)
      .set({
        startsAt: at("2027-02-13T19:00"),
        endsAt: at("2027-02-13T21:00"),
      })
      .where(eq(events.id, eventId));
    const { emails } = await deliverAt(at("2027-02-10T07:00"));
    expect(emails[0]!.subject).toBe("Sat, Feb 13: Trivia night, 7:00 PM");
  });
});

describe("a task reminder", () => {
  async function task() {
    const [row] = await t.db
      .insert(tasks)
      .values({
        title: "Sign the waiver",
        termId,
        dueOn: "2027-02-12",
        how: "tick",
      })
      .returning();
    await t.db
      .insert(taskAudiences)
      .values({ taskId: row!.id, accountTypeId: typeId });
    return row!.id;
  }
  const remind = (taskId: string) =>
    run(taskReminderHandlers()["task-due"]!, { taskId });

  it("says how many days are left when it goes", async () => {
    const id = await task();
    pinClock(at("2027-02-09T09:00"));
    await remind(id);
    const says = async (when: string) =>
      (await deliverAt(at(when))).emails.map((e) => e.says);
    expect(await says("2027-02-09T20:00")).toEqual([
      "Sign the waiver is due in 3 days (Fri, Feb 12).",
    ]);
    expect(await says("2027-02-10T07:00")).toEqual([
      "Sign the waiver is due in 2 days (Fri, Feb 12).",
    ]);
    expect(await says("2027-02-11T07:00")).toEqual([
      "Sign the waiver is due tomorrow (Fri, Feb 12).",
    ]);
    expect(await says("2027-02-12T07:00")).toEqual([
      "Sign the waiver is due today (Fri, Feb 12).",
    ]);
    // The reminder that it's overdue says so instead.
    expect(await deliverAt(at("2027-02-13T07:00"))).toEqual(NOTHING);
  });

  it("isn't sent late to someone who has done the task since", async () => {
    const id = await task();
    pinClock(at("2027-02-09T09:00"));
    await remind(id);
    await t.db.insert(taskCompletions).values({ taskId: id, memberId: ana });
    expect(await deliverAt(at("2027-02-10T07:00"))).toEqual(NOTHING);
  });

  it("says the days left when its own job runs late, and nothing once it's overdue", async () => {
    const id = await task();
    pinClock(at("2027-02-13T09:00"));
    await remind(id);
    expect(await inHq()).toEqual([]);
    pinClock(at("2027-02-11T09:00"));
    await remind(id);
    expect(await inHq()).toEqual([
      "Sign the waiver is due tomorrow (Fri, Feb 12).",
    ]);
  });
});

it("counts the days to the end of term again in a late email about being behind", async () => {
  const [requirement] = await t.db
    .insert(requirements)
    .values({ name: "Service", kind: "hours", color: "blue" })
    .returning();
  await t.db
    .insert(requirementTerms)
    .values({ requirementId: requirement!.id, termId });
  await t.db.insert(requirementTargets).values({
    requirementId: requirement!.id,
    termId,
    accountTypeId: typeId,
    amount: 600,
  });
  // 14 days before the term ends.
  pinClock(at("2027-02-19T06:00"));
  await createBehindNoticesTask()({ db: t.db, qstash: null });
  const subjects = async (when: string) =>
    (await deliverAt(at(when))).emails
      .map((e) => e.subject)
      .filter((s) => s.includes("ends"));
  expect(await subjects("2027-02-19T09:00")).toEqual([
    "You're behind, and Spring 2027 ends in 14 days",
  ]);
  expect(await subjects("2027-02-20T07:00")).toEqual([
    "You're behind, and Spring 2027 ends in 13 days",
  ]);
  expect(await subjects("2027-03-06T07:00")).toEqual([]);
});

it("doesn't send a kind that can't say it again, once what it says has passed", async () => {
  pinClock(at("2027-02-10T09:00"));
  await sendNotification(t.db, {
    key: "k",
    memberId: ana,
    category: "events",
    kind: "spot-opened",
    icon: "clock",
    text: [{ text: "Accept it by 11:00 AM Wed, Feb 10." }],
    href: null,
    trueUntil: at("2027-02-10T11:00"),
    email: { subject: "A spot opened for you" },
  });
  expect((await deliverAt(at("2027-02-10T10:59"))).emails).toHaveLength(1);
  expect(await deliverAt(at("2027-02-10T11:00"))).toEqual(NOTHING);
});

it("sends anything else as late as before", async () => {
  pinClock(at("2027-02-10T09:00"));
  await sendNotification(t.db, {
    key: "k",
    memberId: ana,
    category: "events",
    kind: "event-moved",
    icon: "clock",
    text: [{ text: "Trivia night moved." }],
    href: null,
    email: { subject: "Trivia night moved" },
  });
  expect(await deliverAt(at("2027-02-12T08:00"))).toEqual({
    emails: [{ subject: "Trivia night moved", says: "Trivia night moved." }],
    pushes: [{ body: "Trivia night moved.", hours: 24 }],
  });
});
