// Acceptance tests for the mock of web push. These are Vitest integration tests
// (PGlite). HQ's own code talks to the mock the way it does on the dev site, and
// any call that gets past it fails.
import { randomUUID } from "node:crypto";
import https from "node:https";
import { addSeconds } from "date-fns";
import { afterEach, describe, expect, it, vi } from "vitest";
import { generateVAPIDKeys } from "web-push";
import {
  appName,
  getChapterSettings,
} from "../../server/chapter-settings.ts";
import { now, pinClock, unpinClock } from "../../server/clock.ts";
import type { Database } from "../../server/db/index.ts";
import {
  featureSwitches,
  members,
  pushSubscriptions,
} from "../../server/db/schema.ts";
import { clearSwitchCache } from "../../server/features/check.ts";
import { createMocks, type Mocks } from "../../server/mocks/index.ts";
import { mockSettings } from "../../server/mocks/settings.ts";
import {
  createPushHandler,
  sendWebPush,
} from "../../server/notifications/push.ts";
import { sendNotification } from "../../server/notifications/send.ts";
import { createTestDb } from "../support/db.ts";
import { acceptInvitation } from "./accept-invitation.ts";

// This server's mocks, on the test's database in place of the app's.
const onHand = vi.hoisted(() => ({ mocks: null as unknown }));
vi.mock("../../server/mocks/here.ts", () => ({
  hqMocks: () => onHand.mocks,
}));

const HQ = "http://localhost:3000";
const EMAIL = "riley@example.test";

const open: { close: () => Promise<void> }[] = [];
const network: ReturnType<typeof vi.fn>[] = [];
afterEach(async () => {
  unpinClock();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  clearSwitchCache();
  while (open.length) await open.pop()!.close();
  // Nothing HQ or the mock did may have reached the network.
  for (const call of network.splice(0)) expect(call).not.toHaveBeenCalled();
});

/** HQ with one member who can be sent pushes. */
async function world() {
  pinClock(new Date());
  const t = await createTestDb();
  open.push(t);
  const db: Database = t.db;
  vi.stubEnv("APP_STAND_IN", "1");
  vi.stubEnv("APP_MOCKS", "1");
  vi.stubEnv("BETTER_AUTH_URL", HQ);
  vi.stubEnv("BETTER_AUTH_SECRET", "made-up-better-auth-secret-for-tests");
  vi.stubEnv("CHAPTER_CONTACT_EMAIL", "contact@example.test");
  for (const [name, value] of Object.entries(
    mockSettings({ APP_MOCKS: "1", BETTER_AUTH_URL: HQ }),
  )) {
    vi.stubEnv(name, value);
  }
  // No job queue: the test runs the push itself.
  vi.stubEnv("QSTASH_TOKEN", "");
  const mocks: Mocks = createMocks({
    db: () => db,
    callHQ: async () => new Response(null, { status: 200 }),
    pause: async () => {},
  });
  open.push({ close: mocks.settled });
  onHand.mocks = mocks;
  const leave = () => {
    throw new Error("A call left HQ.");
  };
  const fetched = vi.fn(async (): Promise<Response> => leave());
  vi.stubGlobal("fetch", fetched);
  // Pushes can also go out without fetch.
  network.push(fetched, vi.spyOn(https, "request").mockImplementation(leave));

  for (const name of ["notifications", "push-notifications"] as const) {
    await db
      .insert(featureSwitches)
      .values({ name, state: "everyone" })
      .onConflictDoUpdate({
        target: featureSwitches.name,
        set: { state: "everyone" },
      });
  }
  clearSwitchCache();
  const [member] = await db
    .insert(members)
    .values({ firstName: "Riley", lastName: "Member", email: EMAIL })
    .returning();
  await acceptInvitation(db, member!);

  /** A notification for the member, and the push HQ queues for it. */
  const notify = async (event: string = randomUUID()) => {
    const { id } = await sendNotification(db, {
      key: `event-moved:${event}:${randomUUID()}`,
      memberId: member!.id,
      category: "events",
      kind: "event-moved",
      icon: "clock",
      text: [{ text: "Beach cleanup moved." }],
      href: "/events",
    });
    const handle = createPushHandler(undefined, { captureException: () => {} });
    await handle({
      db,
      payload: { notificationId: id },
      step: (_name: string, fn: () => unknown) => fn(),
    } as Parameters<typeof handle>[0]);
    return id;
  };
  const later = (seconds: number) => pinClock(addSeconds(now(), seconds));
  const send = (
    device: { endpoint: string; keys: { p256dh: string; auth: string } },
    over: { title?: string; body?: string; ttl?: number; topic?: string } = {},
  ) =>
    sendWebPush(
      { endpoint: device.endpoint, keys: device.keys },
      JSON.stringify({
        title: over.title ?? "HQ",
        body: over.body ?? "Hello",
        url: "/events",
        tag: "one",
      }),
      { urgency: "normal", ttl: over.ttl ?? 3600, topic: over.topic },
    );
  const subscriptions = async () =>
    (await db.select().from(pushSubscriptions)).map((s) => s.endpoint);

  return { db, mocks, notify, later, send, subscriptions };
}

/** What a send that's refused throws. */
async function refusal(sending: Promise<unknown>) {
  const error = await sending.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error, "The push was taken.").not.toBeNull();
  return error as {
    statusCode?: number;
    body?: string;
    headers?: Record<string, string>;
  };
}

describe("the mock of web push", () => {
  it("Confirm a notification reaches a device of each browser maker, readable as the member would see it", async () => {
    const w = await world();
    const makers = ["Apple", "Google", "Mozilla", "Microsoft"] as const;
    const endpoints: string[] = [];
    for (const maker of makers) {
      endpoints.push(
        (await w.mocks.push.turnOn({ email: EMAIL, maker })).endpoint,
      );
    }
    expect((await w.subscriptions()).sort()).toEqual([...endpoints].sort());

    const event = randomUUID();
    const id = await w.notify(event);

    const pushes = await w.mocks.push.pushes();
    expect(pushes.map((p) => p.maker).sort()).toEqual([...makers].sort());
    for (const push of pushes) {
      expect(push).toMatchObject({
        title: appName(await getChapterSettings(w.db)),
        text: "Beach cleanup moved.",
        address: `/notifications/open/${id}`,
        tag: id,
        state: "shown",
        urgency: "normal",
        ttl: 86400,
        topic: event.replaceAll("-", ""),
      });
    }
    expect(await w.mocks.push.devices()).toEqual(
      expect.arrayContaining(
        makers.map((maker) =>
          expect.objectContaining({ maker, state: "on", tokens: 1 }),
        ),
      ),
    );
  });

  it("Confirm a phone that's off gets the newest of a topic once it's back, and nothing whose time ran out", async () => {
    const w = await world();
    const device = await w.mocks.push.makeDevice("Apple");
    await w.mocks.push.change(device.endpoint, "off");

    await w.send(device, { title: "Old time", topic: "event1" });
    w.later(1);
    await w.send(device, { title: "Short", ttl: 60 });
    w.later(1);
    await w.send(device, { title: "New time", topic: "event1" });
    const states = async () =>
      (await w.mocks.push.pushes()).map((p) => [p.title, p.state]);
    expect(await states()).toEqual([
      ["New time", "waiting"],
      ["Short", "waiting"],
      ["Old time", "replaced"],
    ]);

    w.later(61);
    await w.mocks.push.change(device.endpoint, "on");
    expect(await states()).toEqual([
      ["New time", "shown"],
      ["Short", "ran-out"],
      ["Old time", "replaced"],
    ]);
  });

  it("Confirm HQ forgets a device whose owner removed push, and an address nobody has is gone too", async () => {
    const w = await world();
    const { endpoint } = await w.mocks.push.turnOn({
      email: EMAIL,
      maker: "Mozilla",
    });
    await w.mocks.push.change(endpoint, "gone");

    await w.notify();

    expect(await w.subscriptions()).toEqual([]);
    expect(await w.mocks.push.pushes()).toEqual([]);
    const device = await w.mocks.push.makeDevice("Google");
    const nobody = { ...device, endpoint: `${device.endpoint}-nobody` };
    expect([404, 410]).toContain((await refusal(w.send(nobody))).statusCode);
  });

  it("Confirm each push service refuses a zero time to live, another key and too long a message in its own way", async () => {
    const w = await world();
    const apple = await w.mocks.push.makeDevice("Apple");
    const mozilla = await w.mocks.push.makeDevice("Mozilla");
    const google = await w.mocks.push.makeDevice("Google");

    const zero = await refusal(w.send(apple, { ttl: 0 }));
    expect(zero.statusCode).toBe(400);
    expect(JSON.parse(zero.body!).reason).toBe("BadTtl");

    const other = await w.mocks.push.makeDevice(
      "Apple",
      generateVAPIDKeys().publicKey,
    );
    const mismatch = await refusal(w.send(other));
    expect(mismatch.statusCode).toBe(403);
    expect(JSON.parse(mismatch.body!).reason).toBe("VapidPkHashMismatch");

    // The largest message that fits 4,096 bytes once encrypted, and one more.
    const frame = JSON.stringify({
      title: "HQ",
      body: "",
      url: "/events",
      tag: "one",
    }).length;
    await w.send(google, { body: "x".repeat(3993 - frame) });
    const long = await refusal(
      w.send(google, { body: "x".repeat(3994 - frame) }),
    );
    expect(long.statusCode).toBe(413);

    // Signed with a private key that isn't the public one's.
    vi.stubEnv("VAPID_PRIVATE_KEY", generateVAPIDKeys().privateKey);
    const bad = await refusal(w.send(apple));
    expect(bad.statusCode).toBe(403);
    expect(JSON.parse(bad.body!).reason).toBe("BadJwtToken");
    const firefox = await refusal(w.send(mozilla));
    expect(firefox.statusCode).toBe(401);
    expect(JSON.parse(firefox.body!).errno).toBe(109);
    expect((await refusal(w.send(google))).statusCode).toBe(403);
    expect(await w.mocks.push.pushes()).toHaveLength(1);
  });

  it("Confirm each failure the push mock is told to have answers as the service would, and takes nothing", async () => {
    const w = await world();
    const device = await w.mocks.push.makeDevice("Apple");
    for (const [failure, status, reason] of [
      ["ran-out", 404],
      ["gone", 410],
      ["refused", 400],
      ["token-refused", 403, "BadJwtToken"],
      ["other-key", 403, "VapidPkHashMismatch"],
      ["too-large", 413, "PayloadTooLarge"],
      ["too-many", 429, "TooManyRequests"],
      ["down", 500],
      ["unavailable", 503],
    ] as const) {
      await w.mocks.setFailure("push", failure);
      const refused = await refusal(w.send(device));
      expect(refused.statusCode, failure).toBe(status);
      if (reason) expect(JSON.parse(refused.body!).reason).toBe(reason);
      if (status === 429 || status === 503) {
        expect(Number(refused.headers!["retry-after"])).toBeGreaterThan(0);
      }
    }
    expect(await w.mocks.push.pushes()).toEqual([]);
  });

  it("Confirm a push whose answer is lost is kept, though HQ sees it fail", async () => {
    const w = await world();
    const device = await w.mocks.push.makeDevice("Google");
    await w.mocks.setFailure("push", "answer-lost", { times: 1 });

    const lost = await refusal(w.send(device, { title: "Lost" }));

    expect(lost.statusCode).toBeUndefined();
    expect(await w.mocks.push.pushes()).toEqual([
      expect.objectContaining({ title: "Lost", state: "shown" }),
    ]);
  });
});
