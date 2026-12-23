import { createECDH, randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import https from "node:https";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { generateVAPIDKeys } from "web-push";
import { postScheduled } from "@/server/actions/announcements.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  announcements,
  events,
  eventSignUps,
  eventWaitlist,
  members,
  notifications,
  outbox,
  pushSubscriptions,
} from "@/server/db/schema.ts";
import { sendEventCancelledEmails } from "@/server/email/event-cancelled.ts";
import { sendEventChangedNotices } from "@/server/notifications/event-changed.ts";
import { createPushHandler } from "@/server/notifications/push.ts";
import { loadPushSetup } from "@/server/notifications/push-setup.ts";
import { sendNotification } from "@/server/notifications/send.ts";
import { removeFromChapter } from "@/server/members/removal.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import type { Handler } from "@/server/jobs/outbox.ts";
import { acceptInvitation } from "../acceptance/accept-invitation.ts";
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
  for (const member of made) await acceptInvitation(t.db, member);
  [ana, ben] = made.map((m) => m.id) as [string, string];
});
afterEach(async () => {
  unpinClock();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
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

async function notify(kind: "event-moved" | "spot-opened", href: string) {
  const { id } = await sendNotification(t.db, {
    key: "k",
    memberId: ana,
    category: "events",
    kind,
    icon: "clock",
    text: [{ text: "Something happened." }],
    href,
  });
  return id;
}

it("drops a push that is two days old", async () => {
  await phone();
  const notificationId = await notify("event-moved", "/events");
  const send = vi.fn(async () => {});
  pinClock(new Date("2027-02-12T19:59:00Z"));
  await run(createPushHandler(send), { notificationId });
  expect(send).toHaveBeenCalledTimes(1);
  pinClock(new Date("2027-02-12T20:01:00Z"));
  await run(createPushHandler(send), { notificationId });
  expect(send).toHaveBeenCalledTimes(1);
});

it("doesn't push a notification already answered in HQ", async () => {
  await phone();
  const notificationId = await notify("event-moved", "/events");
  await t.db
    .update(notifications)
    .set({ actions: ["mark-done"], actionDone: "mark-done" })
    .where(eq(notifications.id, notificationId));
  const send = vi.fn(async () => {});
  await run(createPushHandler(send), { notificationId });
  expect(send).not.toHaveBeenCalled();
});

it("pushes a held spot only while it's held and its event is on", async () => {
  await phone();
  const eventId = await signedUpEvent(false);
  await t.db.insert(eventWaitlist).values({
    eventId,
    memberId: ana,
    askFirst: true,
    offeredAt: new Date("2027-02-10T20:00:00Z"),
    holdUntil: new Date("2027-02-10T23:00:00Z"),
  });
  const notificationId = await notify("spot-opened", `/events/${eventId}`);
  const send = vi.fn(async () => {});
  await run(createPushHandler(send), { notificationId });
  expect(send).toHaveBeenCalledTimes(1);

  await t.db
    .update(events)
    .set({ cancelledAt: new Date("2027-02-10T20:00:00Z") })
    .where(eq(events.id, eventId));
  await run(createPushHandler(send), { notificationId });
  expect(send).toHaveBeenCalledTimes(1);
});

it("forgets a member's devices when they're removed from the chapter", async () => {
  await phone();
  await t.db.transaction((tx) =>
    removeFromChapter(tx, { id: ana, accountId: null }, null),
  );
  expect(await t.db.select().from(pushSubscriptions)).toEqual([]);
});

/** The push service answers `status`; the requests HQ makes are returned. */
function pushServiceAnswers(status: number) {
  const sent: https.RequestOptions[] = [];
  vi.spyOn(https, "request").mockImplementation(((
    options: https.RequestOptions,
    answered: (response: unknown) => void,
  ) => {
    sent.push(options);
    const response = Object.assign(new EventEmitter(), { statusCode: status });
    return Object.assign(new EventEmitter(), {
      write: () => true,
      end: () => {
        answered(response);
        response.emit("end");
      },
    });
  }) as unknown as typeof https.request);
  return sent;
}

it("sends a signed, encrypted message to the push service, and removes a device it says is gone", async () => {
  const keys = generateVAPIDKeys();
  vi.stubEnv("VAPID_PUBLIC_KEY", keys.publicKey);
  vi.stubEnv("VAPID_PRIVATE_KEY", keys.privateKey);
  vi.stubEnv("CHAPTER_CONTACT_EMAIL", "contact@example.org");
  // web-push checks the token's end by the computer's own time.
  vi.useFakeTimers({ toFake: ["Date"], now: now() });
  const browser = createECDH("prime256v1");
  browser.generateKeys();
  await t.db.insert(pushSubscriptions).values({
    memberId: ana,
    endpoint: "https://fcm.googleapis.com/fcm/send/ana",
    p256dh: browser.getPublicKey("base64url"),
    auth: randomBytes(16).toString("base64url"),
  });
  const notificationId = await notify("event-moved", "/events");

  const sent = pushServiceAnswers(201);
  await run(createPushHandler(), { notificationId });
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    hostname: "fcm.googleapis.com",
    method: "POST",
    headers: {
      Urgency: "normal",
      "Content-Encoding": "aes128gcm",
      Authorization: expect.stringMatching(/^vapid t=/),
    },
  });
  const [device] = await t.db.select().from(pushSubscriptions);
  expect(device!.lastUsedAt).not.toBeNull();

  pushServiceAnswers(410);
  await run(createPushHandler(), { notificationId });
  expect(await t.db.select().from(pushSubscriptions)).toEqual([]);
});

it("offers push only once both keys are set", async () => {
  const access = await loadAccess(t.db, ana);
  vi.stubEnv("VAPID_PUBLIC_KEY", "public");
  vi.stubEnv("VAPID_PRIVATE_KEY", "");
  expect(await loadPushSetup(t.db, access)).toBeNull();
  vi.stubEnv("VAPID_PRIVATE_KEY", "private");
  expect(await loadPushSetup(t.db, access)).toEqual({
    publicKey: "public",
    endpoints: [],
    stopped: [],
  });
});
