import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { postScheduled } from "@/server/actions/announcements.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  announcements,
  events,
  eventSignUps,
  members,
  outbox,
  pushSubscriptions,
} from "@/server/db/schema.ts";
import { sendEventCancelledEmails } from "@/server/email/event-cancelled.ts";
import { sendEventChangedNotices } from "@/server/notifications/event-changed.ts";
import type { Handler } from "@/server/jobs/outbox.ts";
import { createTestDb } from "../support/db.ts";

// A job's pushes are outbox rows of their own, carried out by a delivery after
// the job's. The job has to ask for that one: with nobody else changing
// anything, they would wait for the daily sweep.

let t: Awaited<ReturnType<typeof createTestDb>>;
let ana: string;
let ben: string;
const asked = vi.fn(async () => new Response("{}"));

beforeEach(async () => {
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  for (const name of [
    "QSTASH_TOKEN",
    "QSTASH_CURRENT_SIGNING_KEY",
    "QSTASH_NEXT_SIGNING_KEY",
  ])
    vi.stubEnv(name, "test");
  vi.stubEnv("QSTASH_URL", "https://qstash.example.test");
  vi.stubEnv("BETTER_AUTH_URL", "https://app.example.test");
  vi.stubGlobal("fetch", asked);
  asked.mockClear();
  const made = await t.db
    .insert(members)
    .values(["Ana", "Ben"].map((firstName) => ({ firstName, lastName: "T" })))
    .returning({ id: members.id });
  [ana, ben] = made.map((m) => m.id) as [string, string];
});
afterEach(async () => {
  unpinClock();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await t.close();
});

const phone = () =>
  t.db.insert(pushSubscriptions).values({
    memberId: ana,
    endpoint: "https://fcm.googleapis.com/fcm/send/ana",
    p256dh: "p256dh",
    auth: "auth",
  });

const run = (handler: Handler, payload: unknown) =>
  handler({ db: t.db, payload, step: (_name, fn) => fn() });

const pushes = async () =>
  (await t.db.select().from(outbox)).filter((r) => r.kind === "push").length;

async function signedUpEvent(cancelled: boolean) {
  const [event] = await t.db
    .insert(events)
    .values({
      title: "Beach cleanup",
      startsAt: new Date("2027-03-02T22:00:00Z"),
      endsAt: new Date("2027-03-03T00:00:00Z"),
      organiserMemberId: ben,
      createdByMemberId: ben,
      ...(cancelled ? { cancelledAt: new Date("2027-02-10T20:00:00Z") } : {}),
    })
    .returning({ id: events.id });
  await t.db.insert(eventSignUps).values({ eventId: event!.id, memberId: ana });
  return event!.id;
}

const jobs: Record<string, () => Promise<void>> = {
  "a scheduled announcement": async () => {
    const [row] = await t.db
      .insert(announcements)
      .values({
        postedBy: ben,
        text: "The meeting moved.",
        audience: { kind: "everyone" },
        priority: "standard",
        bannerTone: "urgent",
        bannerText: "The meeting moved",
        bannerFrom: new Date("2027-02-10T20:00:00Z"),
        bannerUntil: new Date("2027-02-12T20:00:00Z"),
        postAt: new Date("2027-02-10T20:00:00Z"),
      })
      .returning({ id: announcements.id });
    await run(postScheduled, { announcementId: row!.id });
  },
  "a changed event": async () => {
    const eventId = await signedUpEvent(false);
    await run(
      sendEventChangedNotices(async () => {}),
      { at: "1", changes: [{ eventId, time: true, place: false }] },
    );
  },
  "a cancelled event": async () => {
    const eventId = await signedUpEvent(true);
    await run(
      sendEventCancelledEmails(async () => {}),
      { eventIds: [eventId] },
    );
  },
};

for (const [name, job] of Object.entries(jobs)) {
  it(`asks for one delivery when ${name} queues a push`, async () => {
    await phone();
    await job();
    expect(await pushes()).toBe(1);
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it(`asks for none when ${name} has nobody to push to`, async () => {
    await job();
    expect(await pushes()).toBe(0);
    expect(asked).not.toHaveBeenCalled();
  });
}
