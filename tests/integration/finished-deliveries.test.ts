import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  members,
  notifications,
  outbox,
  pushSubscriptions,
} from "@/server/db/schema.ts";
import { dailyTasks } from "@/server/jobs/handlers.ts";
import { processOutbox, type Handlers } from "@/server/jobs/outbox.ts";
import { deleteFinishedDeliveries } from "@/server/jobs/retention.ts";
import { sendNotification } from "@/server/notifications/send.ts";
import { createTestDb } from "../support/db.ts";

// The daily clean-up of the jobs that sent notifications' emails and pushes.

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
});
afterEach(async () => {
  unpinClock();
  vi.unstubAllGlobals();
  await t.close();
});

const keys = async () =>
  (await t.db.select({ key: outbox.key }).from(outbox))
    .map((o) => o.key)
    .sort();

it("deletes finished email and push jobs after 30 days, and nothing else", async () => {
  pinClock(new Date("2027-04-10T13:00:00Z"));
  const long = new Date("2027-03-11T12:59:00Z");
  const lately = new Date("2027-03-11T13:01:00Z");
  const work = (key: string, kind: string, doneAt: Date | null) => ({
    key,
    kind,
    payload: {},
    createdAt: new Date("2027-01-20T13:00:00Z"),
    doneAt,
  });
  await t.db
    .insert(outbox)
    .values([
      work("email", "notification-email", long),
      work("push", "push", long),
      work("job:push", "push", long),
      work("email-lately", "notification-email", lately),
      work("push-lately", "push", lately),
      work("email-waiting", "notification-email", null),
      work("push-waiting", "push", null),
      work("usage", "usage-alert", long),
      work("group", "group-email", long),
      work("job:event-reminder", "event-reminder", long),
      work("event", "google-event", long),
    ]);
  await deleteFinishedDeliveries(t.db);
  await deleteFinishedDeliveries(t.db);
  expect(await keys()).toEqual([
    "email-lately",
    "email-waiting",
    "event",
    "group",
    "job:event-reminder",
    "push-lately",
    "push-waiting",
    "usage",
  ]);
});

it("is part of the daily sweep", async () => {
  pinClock(new Date("2027-04-10T13:00:00Z"));
  await t.db.insert(outbox).values({
    key: "push:1",
    kind: "push",
    payload: {},
    doneAt: new Date("2027-03-01T13:00:00Z"),
  });
  vi.stubGlobal("fetch", async () => {
    throw new Error("Nothing outside HQ is reached here.");
  });
  for (const task of dailyTasks) {
    // The ones that need something outside HQ fail, and aren't what's tested.
    await task({ db: t.db, qstash: null }).catch(() => {});
  }
  expect(await keys()).not.toContain("push:1");
});

it("never sends a notification again once its jobs are gone", async () => {
  const sent: string[] = [];
  const count =
    (what: string): Handlers[string] =>
    async ({ payload }) =>
      void sent.push(
        `${what}:${(payload as { notificationId: string }).notificationId}`,
      );
  const handlers: Handlers = {
    "notification-email": count("email"),
    push: count("push"),
  };
  await t.db.insert(accounts).values({
    id: "a1",
    name: "Riley",
    email: "riley@example.test",
    emailVerified: true,
  });
  const [riley] = await t.db
    .insert(members)
    .values({
      firstName: "Riley",
      lastName: "Nguyen",
      email: "riley@example.test",
      accountId: "a1",
    })
    .returning();
  await t.db.insert(pushSubscriptions).values({
    memberId: riley!.id,
    endpoint: "https://push.example.test/1",
    p256dh: "made-up",
    auth: "made-up",
  });
  const remind = () =>
    t.db.transaction((tx) =>
      sendNotification(tx, {
        key: "event-reminder:event:2027-03-02:riley",
        memberId: riley!.id,
        category: "events",
        kind: "event-reminder",
        icon: "bell",
        text: [{ text: "Beach cleanup is tomorrow." }],
        href: null,
        email: { subject: "Tomorrow: Beach cleanup" },
      }),
    );

  pinClock(new Date("2027-03-02T02:00:00Z"));
  expect((await remind()).created).toBe(true);
  await processOutbox(t.db, handlers);
  expect(sent).toHaveLength(2);

  // Its jobs are cleaned up; the notification stays for 12 months.
  pinClock(new Date("2027-04-10T13:00:00Z"));
  await deleteFinishedDeliveries(t.db);
  expect(await keys()).toEqual([]);

  // The same reminder run again, as by a job that comes late, and a delivery
  // after it.
  expect((await remind()).created).toBe(false);
  await processOutbox(t.db, handlers);
  expect(sent).toHaveLength(2);
  expect(
    await t.db.$count(notifications, eq(notifications.memberId, riley!.id)),
  ).toBe(1);
});
