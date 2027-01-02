import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBehindNoticesTask } from "@/server/behind-notices.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accountTypes,
  chapterSettings,
  emailSends,
  events,
  eventSignUps,
  eventWaitlist,
  members,
  memberAccountTypes,
  notificationChoices,
  notifications,
  outbox,
  pushSubscriptions,
  requirementTargets,
  requirementTerms,
  requirements,
  scheduledJob,
  taskAudiences,
  taskCompletions,
  taskSubmissions,
  tasks,
  terms,
} from "@/server/db/schema.ts";
import { OverDailyLimit, sendEmails } from "@/server/email/send.ts";
import { eventReminderHandlers } from "@/server/event-reminders.ts";
import { processOutbox, type Handler } from "@/server/jobs/outbox.ts";
import { createNotificationEmailHandler } from "@/server/notifications/email.ts";
import { plainText, type TextPart } from "@/server/notifications/model.ts";
import type { NotificationKind } from "@/server/notifications/kinds.ts";
import {
  createPushHandler,
  type SendPush,
} from "@/server/notifications/push.ts";
import { sendNotification } from "@/server/notifications/send.ts";
import { taskReminderHandlers } from "@/server/task-reminders.ts";
import { fillSpot, lockEvent, passOnHold } from "@/server/waitlist.ts";
import { acceptInvitation } from "../acceptance/accept-invitation.ts";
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
  // Unsubscribe links are signed with it.
  vi.stubEnv("BETTER_AUTH_SECRET", "integration-test-secret-0123456789abcdef");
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
      requirementsStartOn: "2027-01-19",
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
  await acceptInvitation(t.db, member!);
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
  vi.unstubAllEnvs();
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
      // Sending clears the row's words. Each call here is the row's first
      // delivery, only later, so they're put back.
      await t.db
        .update(outbox)
        .set({ payload: row.payload })
        .where(eq(outbox.key, row.key));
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
      // Words that hold until it starts, for a phone that's off all night.
      pushes: [
        { body: "Trivia night is on Wed, Feb 10 at 7:00 PM.", hours: 20 },
      ],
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

  it("waits until the event starts for a phone that's off, counting nothing down", async () => {
    await reminded({ reminder: "2-hours-before" });
    expect((await deliverAt(at("2027-02-10T17:00"))).pushes).toEqual([
      { body: "Trivia night is today at 7:00 PM.", hours: 2 },
    ]);
  });

  it("waits through the day of an all-day event for a phone that's off", async () => {
    await reminded({
      allDay: true,
      startsAt: at("2027-02-10T00:00"),
      endsAt: at("2027-02-11T00:00"),
    });
    expect((await deliverAt(at("2027-02-09T18:00"))).pushes).toEqual([
      { body: "Trivia night is on Wed, Feb 10.", hours: 30 },
    ]);
  });

  it("isn't sent late to someone who has cancelled since", async () => {
    const eventId = await reminded();
    await t.db
      .update(eventSignUps)
      .set({ cancelledAt: at("2027-02-09T22:00") })
      .where(eq(eventSignUps.eventId, eventId));
    expect(await deliverAt(at("2027-02-10T07:00"))).toEqual(NOTHING);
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
  async function task(how: "tick" | "form" = "tick") {
    const [row] = await t.db
      .insert(tasks)
      .values({
        title: "Sign the waiver",
        termId,
        dueOn: "2027-02-12",
        how,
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

  it("is pushed by its date, held up to a day for a phone that's off", async () => {
    const id = await task();
    pinClock(at("2027-02-09T09:00"));
    await remind(id);
    expect((await deliverAt(at("2027-02-09T09:00"))).pushes).toEqual([
      { body: "Sign the waiver is due Fri, Feb 12.", hours: 24 },
    ]);
  });

  it("isn't sent late to someone who has done the task since", async () => {
    const id = await task();
    pinClock(at("2027-02-09T09:00"));
    await remind(id);
    await t.db.insert(taskCompletions).values({ taskId: id, memberId: ana });
    expect(await deliverAt(at("2027-02-10T07:00"))).toEqual(NOTHING);
  });

  it("isn't sent late to someone whose form is waiting for approval, unless the task isn't a form any more", async () => {
    const id = await task("form");
    pinClock(at("2027-02-09T09:00"));
    await remind(id);
    await t.db
      .insert(taskSubmissions)
      .values({ taskId: id, memberId: ana, answers: {} });
    expect(await deliverAt(at("2027-02-10T07:00"))).toEqual(NOTHING);
    await t.db.update(tasks).set({ how: "tick" }).where(eq(tasks.id, id));
    expect((await deliverAt(at("2027-02-10T07:00"))).emails).toHaveLength(1);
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
  // The next term follows straight on.
  await t.db.insert(terms).values({
    name: "Fall 2027",
    startsOn: "2027-03-06",
    endsOn: "2027-07-30",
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
  expect(await subjects("2027-03-05T07:00")).toEqual([
    "You're behind, and Spring 2027 ends today",
  ]);
  expect(await subjects("2027-03-06T07:00")).toEqual([]);
});

describe("an email offering a held spot", () => {
  /** Ana's offer, held until 11:00 AM, with sign-up emails on and pushes off. */
  async function offered() {
    const [event] = await t.db
      .insert(events)
      .values({
        title: "Trivia night",
        startsAt: at("2027-02-12T19:00"),
        endsAt: at("2027-02-12T21:00"),
        attendanceLimit: 1,
      })
      .returning();
    await t.db.insert(notificationChoices).values([
      { memberId: ana, kind: "sign-up", channel: "email", enabled: true },
      { memberId: ana, kind: "sign-up", channel: "push", enabled: false },
    ]);
    pinClock(at("2027-02-10T09:00"));
    await t.db.insert(eventWaitlist).values({
      eventId: event!.id,
      memberId: ana,
      askFirst: true,
      offeredAt: at("2027-02-10T09:00"),
      holdUntil: at("2027-02-10T11:00"),
    });
    const { id } = await sendNotification(t.db, {
      key: "spot-opened:1",
      memberId: ana,
      category: "events",
      kind: "spot-opened",
      icon: "clock",
      text: [{ text: "A spot opened for you. Accept it by 11:00 AM." }],
      href: `/events/${event!.id}`,
      actions: ["accept-spot", "decline-spot"],
      trueUntil: at("2027-02-10T11:00"),
      email: { subject: "A spot opened for you" },
    });
    return { eventId: event!.id, offerId: id };
  }
  const GONE =
    "Sorry, Chapter App couldn't tell you in time. A spot at Trivia night was held for you until 11:00 AM Wed, Feb 10, and it's gone now. You can join the waiting list again, or sign up if there's room.";

  it("goes while the spot is held", async () => {
    await offered();
    const { emails } = await deliverAt(at("2027-02-10T10:59"));
    expect(emails.map((e) => e.subject)).toEqual(["A spot opened for you"]);
    expect(await inHq()).toHaveLength(1);
  });

  it("isn't sent, on a retry inside the hold, once the member passed on the spot", async () => {
    const { eventId } = await offered();
    await t.db.delete(eventWaitlist).where(eq(eventWaitlist.eventId, eventId));
    expect(await deliverAt(at("2027-02-10T10:00"))).toEqual(NOTHING);
  });

  it("isn't sent, on a retry inside the hold, once the organiser cancelled the event", async () => {
    const { eventId } = await offered();
    await t.db
      .update(events)
      .set({ cancelledAt: at("2027-02-10T09:30") })
      .where(eq(events.id, eventId));
    expect(await deliverAt(at("2027-02-10T10:00"))).toEqual(NOTHING);
  });

  it("isn't sent, on a retry inside the hold, once the member answered it in HQ", async () => {
    const { offerId } = await offered();
    await t.db
      .update(notifications)
      .set({ actionDone: "accept-spot" })
      .where(eq(notifications.id, offerId));
    expect(await deliverAt(at("2027-02-10T10:00"))).toEqual(NOTHING);
  });

  it("says once, in HQ and by email, that the spot is gone when it couldn't go in time", async () => {
    await offered();
    // The offer itself isn't sent; what it queues instead goes next.
    expect(await deliverAt(at("2027-02-10T11:00"))).toEqual(NOTHING);
    expect(await inHq()).toContain(GONE);
    const next = await deliverAt(at("2027-02-10T11:05"));
    expect(next.emails).toEqual([
      { subject: "The spot held for you at Trivia night is gone", says: GONE },
    ]);
    expect(await inHq()).toHaveLength(2);
  });

  it("doesn't send them to a waiting list or a sign-up they may not join now", async () => {
    const { eventId } = await offered();
    const [others] = await t.db
      .insert(accountTypes)
      .values({ name: "Pledge", pluralName: "Pledges" })
      .returning();
    await t.db
      .update(events)
      .set({
        whoCanSignUp: {
          accountTypeIds: [others!.id],
          groupIds: [],
          positionIds: [],
        },
      })
      .where(eq(events.id, eventId));
    await deliverAt(at("2027-02-10T11:00"));
    expect(await inHq()).toContain(
      GONE.replace(/ You can join the waiting list again.*$/, ""),
    );
  });

  describe("with the jobs run as they really are, oldest first", () => {
    const held = at("2027-02-10T11:00");
    /** An offer as the waiting list makes it: the member's place, the job that ends the hold, and the notification. */
    async function reallyOffered(
      choice: { email: boolean; push: boolean },
      pushFrom?: Date,
    ) {
      const [event] = await t.db
        .insert(events)
        .values({
          title: "Trivia night",
          startsAt: at("2027-02-12T19:00"),
          endsAt: at("2027-02-12T21:00"),
          attendanceLimit: 1,
        })
        .returning();
      const eventId = event!.id;
      await t.db.insert(notificationChoices).values(
        (["email", "push"] as const).map((channel) => ({
          memberId: ana,
          kind: "sign-up",
          channel,
          enabled: choice[channel],
        })),
      );
      const offeredAt = at("2027-02-10T09:00");
      pinClock(offeredAt);
      await t.db.insert(eventWaitlist).values({
        eventId,
        memberId: ana,
        askFirst: true,
        offeredAt,
        holdUntil: held,
      });
      await t.db.insert(scheduledJob).values({
        key: `waitlist-hold:${eventId}:${ana}`,
        kind: "spot-opened",
        payload: { eventId, memberId: ana, offeredAt: offeredAt.toISOString() },
        runAt: held,
      });
      const { id } = await sendNotification(t.db, {
        key: `spot-opened:${eventId}:${ana}:${offeredAt.getTime()}`,
        memberId: ana,
        category: "events",
        kind: "spot-opened",
        icon: "clock",
        text: [{ text: "A spot opened for you. Accept it by 11:00 AM." }],
        href: `/events/${eventId}`,
        actions: ["accept-spot", "decline-spot"],
        trueUntil: held,
        pushFrom,
        email: { subject: "A spot opened for you" },
      });
      return id;
    }
    const pushed = vi.fn<SendPush>(async () => {});
    /** One delivery at that time, as QStash's call makes it. */
    const deliver = async (when: Date) => {
      pinClock(when);
      await processOutbox(t.db, {
        "notification-email": createNotificationEmailHandler(),
        push: createPushHandler(pushed),
        "spot-opened": passOnHold,
      });
    };
    const waitingRows = async () =>
      (await t.db.select().from(eventWaitlist)).length;
    const emailed = () =>
      vi
        .mocked(sendEmails)
        .mock.calls.flatMap(([{ emails }]) => emails)
        .map((e) => e.subject);
    beforeEach(() => {
      pushed.mockReset();
      vi.spyOn(console, "error").mockImplementation(() => {});
    });
    afterEach(() => {
      vi.mocked(sendEmails).mockReset();
    });

    it("tells a member once while Gmail's daily limit lasts, though their place is still there when the email's turn comes", async () => {
      await reallyOffered({ email: true, push: false });
      vi.mocked(sendEmails).mockRejectedValue(
        new OverDailyLimit(at("2027-02-11T00:00")),
      );
      await deliver(at("2027-02-10T09:00"));
      await deliver(at("2027-02-10T10:00"));
      expect(await inHq()).toHaveLength(1);
      expect(await waitingRows()).toBe(1);

      // The email's row is older than the job that ends the hold.
      await deliver(held);
      expect(await waitingRows()).toBe(0);
      expect(await inHq()).toContain(GONE);
      await deliver(at("2027-02-10T12:00"));
      expect(await inHq()).toHaveLength(2);

      // The limit is over: only what's still true goes.
      vi.mocked(sendEmails).mockReset();
      await deliver(at("2027-02-11T06:00"));
      expect(emailed()).toEqual([
        "The spot held for you at Trivia night is gone",
      ]);
    });

    it("tells someone who gets pushes and no emails, when the push couldn't go", async () => {
      await reallyOffered({ email: false, push: true });
      pushed.mockRejectedValue(new Error("The push service is down."));
      await deliver(at("2027-02-10T09:00"));
      expect(pushed).toHaveBeenCalledTimes(1);

      await deliver(held);
      const gone = GONE.replace("couldn't email", "couldn't reach");
      expect(await inHq()).toContain(gone);
      pushed.mockReset();
      await deliver(at("2027-02-10T11:15"));
      expect(
        pushed.mock.calls.map(([, body]) => JSON.parse(body).body as string),
      ).toEqual([gone]);
      expect(emailed()).toEqual([]);
      expect(await inHq()).toHaveLength(2);
    });

    describe.each([
      ["sent at once", undefined],
      ["timed for the morning", at("2027-02-10T09:30")],
    ])("a push %s", (_when, pushFrom) => {
      const sentAt = pushFrom ?? at("2027-02-10T09:00");

      it("that reached one of their two devices isn't followed by news that HQ couldn't tell them", async () => {
        await t.db.insert(pushSubscriptions).values({
          memberId: ana,
          endpoint: "https://fcm.googleapis.com/fcm/send/ana-laptop",
          p256dh: "p256dh",
          auth: "auth",
        });
        await reallyOffered({ email: false, push: true }, pushFrom);
        pushed.mockImplementation(async ({ endpoint }) => {
          if (endpoint.endsWith("laptop")) throw new Error("No answer.");
        });
        await deliver(sentAt);
        expect(pushed).toHaveBeenCalledTimes(2);

        await deliver(held);
        expect(await waitingRows()).toBe(0);
        expect(await inHq()).toHaveLength(1);
      });

      it("that reached a phone before the server stopped isn't", async () => {
        await t.db.insert(pushSubscriptions).values({
          memberId: ana,
          endpoint: "https://fcm.googleapis.com/fcm/send/ana-laptop",
          p256dh: "p256dh",
          auth: "auth",
        });
        await reallyOffered({ email: false, push: true }, pushFrom);
        // The second device's push never comes back, so the job never ends.
        pushed
          .mockResolvedValueOnce(undefined)
          .mockReturnValueOnce(new Promise(() => {}));
        void deliver(sentAt);
        await vi.waitFor(() => expect(pushed).toHaveBeenCalledTimes(2));

        await deliver(held);
        expect(await waitingRows()).toBe(0);
        expect(await inHq()).toHaveLength(1);
      });

      it("that arrived isn't, when Gmail's daily limit holds the email past the hold", async () => {
        await reallyOffered({ email: true, push: true }, pushFrom);
        vi.mocked(sendEmails).mockRejectedValue(
          new OverDailyLimit(at("2027-02-11T00:00")),
        );
        await deliver(sentAt);
        expect(pushed).toHaveBeenCalledTimes(1);
        expect(sendEmails).toHaveBeenCalled();

        await deliver(held);
        vi.mocked(sendEmails).mockReset();
        await deliver(at("2027-02-11T06:00"));
        expect(await waitingRows()).toBe(0);
        expect(emailed()).toEqual([]);
        expect(await inHq()).toHaveLength(1);
      });

      it("that their old phone refused for good, and their other device didn't get, is", async () => {
        await t.db.insert(pushSubscriptions).values({
          memberId: ana,
          endpoint: "https://fcm.googleapis.com/fcm/send/ana-old-phone",
          p256dh: "p256dh",
          auth: "auth",
        });
        await reallyOffered({ email: false, push: true }, pushFrom);
        pushed.mockImplementation(async ({ endpoint }) => {
          throw Object.assign(new Error("Not sent."), {
            statusCode: endpoint.endsWith("old-phone") ? 410 : 503,
          });
        });
        await deliver(sentAt);
        expect(pushed).toHaveBeenCalledTimes(2);

        await deliver(held);
        expect(await inHq()).toContain(GONE);
      });

      it("that their only phone refused for good is, once, when the hold ends", async () => {
        await reallyOffered({ email: false, push: true }, pushFrom);
        pushed.mockRejectedValue(
          Object.assign(new Error("Gone."), { statusCode: 410 }),
        );
        await deliver(sentAt);
        expect(pushed).toHaveBeenCalledTimes(1);
        expect(await inHq()).toHaveLength(1);

        await deliver(held);
        expect(await inHq()).toContain(GONE);
        await deliver(at("2027-02-10T12:00"));
        expect(await inHq()).toHaveLength(2);
      });

      it("that their only phone refused for good is, once, when someone's change to the event ends the hold before its own job", async () => {
        await reallyOffered({ email: false, push: true }, pushFrom);
        pushed.mockRejectedValue(
          Object.assign(new Error("Gone."), { statusCode: 410 }),
        );
        await deliver(sentAt);

        // What cancelling a sign-up does once the hold has run out.
        pinClock(at("2027-02-10T11:01"));
        const [event] = await t.db.select().from(events);
        await t.db.transaction(async (tx) => {
          await lockEvent(tx, event!.id);
          await fillSpot(tx, event!.id);
        });
        expect(await waitingRows()).toBe(0);
        expect(await inHq()).toContain(GONE);
        expect(await inHq()).toHaveLength(2);

        await deliver(at("2027-02-10T11:15"));
        const [job] = await t.db
          .select()
          .from(scheduledJob)
          .where(eq(scheduledJob.kind, "spot-opened"));
        expect(job!.queuedAt).not.toBeNull();
        expect(await inHq()).toHaveLength(2);
      });

      it("that found their only device removed is, once, when the hold ends", async () => {
        await reallyOffered({ email: false, push: true }, pushFrom);
        await t.db.delete(pushSubscriptions);
        await deliver(sentAt);
        expect(pushed).not.toHaveBeenCalled();
        expect(await inHq()).toHaveLength(1);

        await deliver(held);
        expect(await inHq()).toContain(GONE);
        expect(await inHq()).toHaveLength(2);
      });

      it("that reached none of their devices is", async () => {
        await reallyOffered({ email: false, push: true }, pushFrom);
        pushed.mockRejectedValue(new Error("The push service is down."));
        await deliver(sentAt);
        expect(pushed).toHaveBeenCalledTimes(1);

        await deliver(held);
        expect(await inHq()).toContain(GONE);
      });
    });

    it("says nothing when the hold ends to someone with both turned off", async () => {
      await reallyOffered({ email: false, push: false });
      await deliver(at("2027-02-10T09:00"));
      await deliver(held);
      expect(await waitingRows()).toBe(0);
      expect(await inHq()).toHaveLength(1);
    });

    it("says nothing about a late push when the email went in time", async () => {
      const id = await reallyOffered({ email: true, push: true });
      pushed.mockRejectedValue(new Error("The push service is down."));
      await deliver(at("2027-02-10T09:00"));
      expect(emailed()).toEqual(["A spot opened for you"]);
      await t.db.insert(emailSends).values({
        jobKey: `notification-email:${id}`,
        address: "ana@example.com",
        kind: "notification",
        sentAt: at("2027-02-10T09:00"),
      });
      await deliver(held);
      expect(await inHq()).toHaveLength(1);
    });
  });

  it("says nothing more to someone who answered it in HQ, or is signed up since", async () => {
    const { eventId, offerId } = await offered();
    const answer = (actionDone: string | null) =>
      t.db
        .update(notifications)
        .set({ actionDone })
        .where(eq(notifications.id, offerId));
    await answer("decline-spot");
    expect(await deliverAt(at("2027-02-10T11:00"))).toEqual(NOTHING);
    await answer(null);
    await t.db.insert(eventSignUps).values({ eventId, memberId: ana });
    expect(await deliverAt(at("2027-02-10T11:00"))).toEqual(NOTHING);
    expect(await inHq()).toHaveLength(1);
  });
});

describe("an email that the new term is waiting for review", () => {
  async function waiting() {
    pinClock(at("2027-02-10T09:00"));
    await sendNotification(t.db, {
      key: "term-started-unreviewed:1",
      memberId: ana,
      category: "members",
      kind: "term-started-unreviewed",
      icon: "clock",
      text: [{ text: "The new term has started and hasn't been reviewed." }],
      href: null,
      email: { subject: "The new term hasn't been reviewed" },
    });
  }

  it("goes while Start a term is on", async () => {
    await waiting();
    const { emails } = await deliverAt(at("2027-02-10T10:00"));
    expect(emails).toHaveLength(1);
  });

  it("isn't sent once Start a term is switched off", async () => {
    await waiting();
    vi.stubEnv("APP_SWITCHES", "on except start-a-term");
    expect(await deliverAt(at("2027-02-10T10:00"))).toEqual(NOTHING);
  });
});

it("doesn't send a kind that can't say it again, once what it says has passed", async () => {
  pinClock(at("2027-02-10T09:00"));
  await sendNotification(t.db, {
    key: "k",
    memberId: ana,
    category: "events",
    kind: "event-moved",
    icon: "clock",
    text: [{ text: "Come by 11:00 AM." }],
    href: null,
    trueUntil: at("2027-02-10T11:00"),
    email: { subject: "Come by" },
  });
  expect((await deliverAt(at("2027-02-10T10:59"))).emails).toHaveLength(1);
  expect(await deliverAt(at("2027-02-10T11:00"))).toEqual(NOTHING);
});

it("gives an event's reminder and the news that it changed one topic, so a phone that was off gets the newest", async () => {
  const [event, other] = await t.db
    .insert(events)
    .values(
      ["Trivia night", "Beach cleanup"].map((title) => ({
        title,
        startsAt: at("2027-02-10T19:00"),
        endsAt: at("2027-02-10T21:00"),
      })),
    )
    .returning();
  const topics: Record<string, string | undefined> = {};
  const send = async (kind: NotificationKind, eventId: string) => {
    const { id } = await sendNotification(t.db, {
      key: `${kind}:${eventId}:${ana}`,
      memberId: ana,
      category: "events",
      kind,
      icon: "bell",
      text: [{ text: kind }],
      href: null,
    });
    await run(
      createPushHandler(async (_device, _payload, { topic }) => {
        topics[`${kind} ${eventId}`] = topic;
      }),
      { notificationId: id },
    );
  };
  const about = [
    "event-reminder",
    "event-moved",
    "event-cancelled",
    "event-deleted",
  ] as const;
  for (const kind of about) await send(kind, event!.id);
  await send("event-moved", other!.id);
  await send("taken-off-list", event!.id);

  const topic = event!.id.replaceAll("-", "");
  expect(topic).toMatch(/^[0-9a-f]{32}$/);
  for (const kind of about) expect(topics[`${kind} ${event!.id}`]).toBe(topic);
  expect(topics[`event-moved ${other!.id}`]).not.toBe(topic);
  expect(topics[`taken-off-list ${event!.id}`]).toBeUndefined();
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
