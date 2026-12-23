import { afterEach, beforeEach, expect, it } from "vitest";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { emailSends, outbox } from "@/server/db/schema.ts";
import { deleteOldEmailRecords } from "@/server/email/retention.ts";
import { createTestDb } from "../support/db.ts";

// The daily clean-up of records of email older than 12 months.

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
  pinClock(new Date("2028-03-01T14:00:00Z"));
});
afterEach(async () => {
  unpinClock();
  await t.close();
});

const OLD = new Date("2027-02-10T20:00:00Z");
const RECENT = new Date("2027-04-10T20:00:00Z");

it("deletes who old emails went to, keeping the count of a group email's copies", async () => {
  const sent = (jobKey: string, at: Date, sentAt: Date | null = at) => ({
    jobKey,
    address: `${jobKey}@example.test`,
    kind: "k",
    createdAt: at,
    sentAt,
  });
  await t.db
    .insert(emailSends)
    .values([
      sent("reminder-old", OLD),
      sent("reminder-recent", RECENT),
      sent("group-email:old", OLD),
      sent("group-email:never-sent", OLD, null),
      sent("group-email:recent", RECENT),
    ]);
  await deleteOldEmailRecords(t.db);
  await deleteOldEmailRecords(t.db);
  const left = await t.db.select().from(emailSends).orderBy(emailSends.jobKey);
  expect(left.map((r) => r.jobKey)).toEqual([
    "group-email:old",
    "group-email:recent",
    "reminder-recent",
  ]);
  expect(left[0]).toMatchObject({
    address: `old:${left[0]!.id}`,
    sentAt: OLD,
  });
  expect(left[1]!.address).toBe("group-email:recent@example.test");
});

it("deletes the work that sent old emails, gives up what never went, and leaves other kinds", async () => {
  const work = (key: string, kind: string, doneAt: Date | null) => ({
    key,
    kind,
    payload: {},
    createdAt: OLD,
    doneAt,
  });
  await t.db
    .insert(outbox)
    .values([
      work("old", "notification-email", OLD),
      work("recent", "notification-email", RECENT),
      work("group-old", "group-email", OLD),
      work("group-recent", "group-email", RECENT),
      work("waiting", "notification-email", null),
      work("moved", "invitation-moved", OLD),
      work("reset", "two-step-reset-email", OLD),
      work("weekly", "weekly-events", null),
      work("weekly-done", "weekly-events", OLD),
      { ...work("new", "notification-email", null), createdAt: RECENT },
      work("stop", "calendar-unshare", null),
      work("event", "google-event", OLD),
      work("share", "calendar-share", OLD),
    ]);
  await deleteOldEmailRecords(t.db);
  const left = await t.db.select().from(outbox);
  expect(left.map((o) => o.key).sort()).toEqual([
    "event",
    "group-recent",
    "new",
    "recent",
    "share",
    "stop",
    "weekly-done",
  ]);
});

it("leaves the records alone while an old email is being sent", async () => {
  await t.db.insert(emailSends).values({
    jobKey: "sending",
    address: "a@example.test",
    kind: "k",
    createdAt: OLD,
    sentAt: OLD,
  });
  await t.db.insert(outbox).values({
    key: "sending",
    kind: "group-email",
    payload: {},
    createdAt: OLD,
    claimedUntil: new Date("2028-03-01T14:05:00Z"),
  });
  await deleteOldEmailRecords(t.db);
  expect(await t.db.$count(emailSends)).toBe(1);
  expect(await t.db.$count(outbox)).toBe(1);
});
