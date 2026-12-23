import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { generateVAPIDKeys } from "web-push";
import { subscribePush } from "@/server/actions/push.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import * as s from "@/server/db/schema.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { handleDeliver } from "@/server/jobs/routes.ts";
import {
  createPushHandler,
  PUSH_WAIT_KIND,
  sendWaitingPushes,
} from "@/server/notifications/push.ts";
import { loadPushStatus } from "@/server/notifications/push-refusals.ts";
import { loadPushSetup } from "@/server/notifications/push-setup.ts";
import { sendNotification } from "@/server/notifications/send.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { readSystemPage } from "@/server/system-page.ts";
import { acceptInvitation } from "../acceptance/accept-invitation.ts";
import { createFakeQstash, qstashRequest } from "../acceptance/fake-qstash.ts";
import { createTestDb } from "../support/db.ts";
import {
  ANSWERS,
  APPLE,
  deviceKeys,
  fakePushServices,
  GOOGLE,
  MOZILLA,
} from "../support/fake-push-services.ts";

// What the app does with the push services' own rules and refusals.

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const NOW = new Date("2027-02-10T20:00:00Z");
/** Sets the app's clock, and the computer's, which web-push checks tokens by. */
function setTime(time: Date) {
  pinClock(time);
  vi.setSystemTime(time);
}
const later = (ms: number) => setTime(new Date(NOW.getTime() + ms));

let t: Awaited<ReturnType<typeof createTestDb>>;
let services: ReturnType<typeof fakePushServices>;
let member: string;
let keys: ReturnType<typeof generateVAPIDKeys>;
const reported: { message: string; properties: unknown }[] = [];
const errors = {
  captureException: (
    error: unknown,
    options?: { properties?: Record<string, string> },
  ) =>
    void reported.push({
      message: (error as Error).message,
      properties: options?.properties,
    }),
};

function signWith(pair: { publicKey: string; privateKey: string }) {
  vi.stubEnv("VAPID_PUBLIC_KEY", pair.publicKey);
  vi.stubEnv("VAPID_PRIVATE_KEY", pair.privateKey);
}

beforeEach(async () => {
  t = await createTestDb();
  vi.useFakeTimers({ toFake: ["Date"] });
  setTime(NOW);
  // A new pair each time, so no test finds another's token.
  keys = generateVAPIDKeys();
  signWith(keys);
  vi.stubEnv("CHAPTER_CONTACT_EMAIL", "contact@example.org");
  services = fakePushServices();
  reported.length = 0;
  const [made] = await t.db
    .insert(s.members)
    .values({ firstName: "Ana", lastName: "T" })
    .returning();
  await acceptInvitation(t.db, made!);
  member = made!.id;
});
afterEach(async () => {
  unpinClock();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await t.close();
});

/** Turns push on for a device as its browser does, with the key in use. */
async function device(name: string, service = APPLE, replaces?: string) {
  const publicKey = process.env.VAPID_PUBLIC_KEY!;
  services.subscribedWith.set(`/${name}`, publicKey);
  const endpoint = `https://${service}/${name}`;
  const r = await subscribePush(
    t.db,
    { memberId: member },
    { endpoint, keys: deviceKeys(), publicKey, replaces },
  );
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return endpoint;
}
const devices = async () =>
  (await t.db.select().from(s.pushSubscriptions)).map((d) => d.endpoint).sort();

let made = 0;
/** Pushes a new notification to every device of the member's. */
async function push(payload: Record<string, unknown> = {}) {
  const { id } = await sendNotification(t.db, {
    key: `k${made++}`,
    memberId: member,
    category: "events",
    kind: "event-moved",
    icon: "clock",
    text: [{ text: "Beach cleanup moved." }],
    href: "/events",
  });
  const handle = createPushHandler(undefined, errors);
  await handle({
    db: t.db,
    payload: { notificationId: id, ...payload },
    step: (_name: string, fn: () => unknown) => fn(),
  } as Parameters<typeof handle>[0]);
}
/** The devices Settings says push is on for. */
const shownAsOn = async () =>
  (await loadPushSetup(t.db, await loadAccess(t.db, member)))!.endpoints.sort();
/** The devices Settings says push stopped on. */
const shownAsStopped = async () =>
  (await loadPushSetup(t.db, await loadAccess(t.db, member)))!.stopped.sort();
/** What the System page says needs a look about push. */
async function look() {
  const page = await readSystemPage({
    db: t.db,
    fetch: async () => new Response("{}"),
    env: process.env,
  });
  return page.needsLook
    .map((n): string => n.kind)
    .filter((kind) => kind.startsWith("push"));
}
const status = () => loadPushStatus(t.db, process.env);
const tokensAt = (service: string) =>
  new Set(
    services.asked.filter((p) => p.service === service).map((p) => p.token),
  ).size;

it("uses one signed token for each push service for hours, and none that lasts 24", async () => {
  const at = (time: string) => setTime(new Date(time));
  at("2027-02-10T20:10:00Z");
  await device("one");
  await device("two");
  await device("chrome", GOOGLE);
  await push();
  at("2027-02-10T21:20:00Z");
  await push();
  expect(services.taken).toHaveLength(6);
  expect([tokensAt(APPLE), tokensAt(GOOGLE)]).toEqual([1, 1]);

  // Half a day on there's another, well before that one ends.
  at("2027-02-11T09:00:00Z");
  await push();
  expect([tokensAt(APPLE), tokensAt(GOOGLE)]).toEqual([2, 2]);
  const sentAt = [
    ...Array<string>(3).fill("2027-02-10T20:10:00Z"),
    ...Array<string>(3).fill("2027-02-10T21:20:00Z"),
    ...Array<string>(3).fill("2027-02-11T09:00:00Z"),
  ];
  for (const [i, { service, claims }] of services.asked.entries()) {
    expect(claims).toMatchObject({
      aud: `https://${service}`,
      sub: "mailto:contact@example.org",
    });
    const left = claims.exp * 1000 - Date.parse(sentAt[i]!);
    expect(left).toBeGreaterThan(HOUR);
    expect(left).toBeLessThan(24 * HOUR);
  }
});

it("never sends a time to live of zero, which Apple refuses", async () => {
  await device("one");
  await push({ push: { text: "Starting now.", until: NOW.toISOString() } });
  expect(services.asked.map((p) => p.ttl)).toEqual([1]);
  expect(services.taken).toHaveLength(1);
});

it("reports a refused key once, says so on the System page, doesn't try again, and keeps every device", async () => {
  await device("one");
  await device("two");
  await push();
  expect(await look()).toEqual([]);

  // The private key is another pair's.
  later(HOUR);
  signWith({ ...keys, privateKey: generateVAPIDKeys().privateKey });
  await push();
  later(2 * HOUR);
  await push();
  expect(await devices()).toHaveLength(2);
  expect(reported).toEqual([
    {
      message: "A push service refuses the app's push key.",
      properties: { service: APPLE, status: "403", reason: "BadJwtToken" },
    },
  ]);
  expect(await look()).toEqual(["push-refused"]);

  // Put right, the next push to go through clears it.
  later(3 * HOUR);
  signWith(keys);
  await push();
  expect(services.taken).toHaveLength(4);
  expect(await look()).toEqual([]);
  expect(await devices()).toHaveLength(2);
});

it("leaves devices made with another key alone, offers push there again, and has them back if that key is", async () => {
  const [one, two] = [await device("one"), await device("two")];
  signWith(generateVAPIDKeys());
  await push();
  expect(services.asked).toEqual([]);
  expect(reported).toEqual([]);
  expect(await shownAsOn()).toEqual([]);
  expect(await shownAsStopped()).toEqual([one, two]);
  expect(await look()).toEqual(["push-other-key"]);
  expect(await status()).toMatchObject({ devices: 0, otherKey: 2 });

  // One person turned it on again. The others still have none.
  const again = await device("one-again");
  expect(await shownAsOn()).toEqual([again]);
  expect(await shownAsStopped()).toEqual([one, two]);
  expect(await status()).toMatchObject({ devices: 1, otherKey: 2 });
  await push();
  expect(services.taken.map((p) => p.path)).toEqual(["/one-again"]);

  // It was a mistake after all.
  signWith(keys);
  expect(await shownAsOn()).toEqual([one, two]);
  await push();
  expect(
    services.taken
      .slice(1)
      .map((p) => p.path)
      .sort(),
  ).toEqual(["/one", "/two"]);
});

it("forgets the subscription a device had before it turned push on again", async () => {
  const before = await device("before");
  const other = await device("other");
  signWith(generateVAPIDKeys());
  const after = await device("after", APPLE, before);
  expect(await devices()).toEqual([after, other]);
});

it("learns the key of a device from before keys were kept, once a push reaches it", async () => {
  const one = await device("one");
  await t.db.update(s.pushSubscriptions).set({ publicKey: null });
  expect(await shownAsOn()).toEqual([one]);
  await push();
  const [row] = await t.db.select().from(s.pushSubscriptions);
  expect(row!.publicKey).toBe(keys.publicKey);
});

it("counts a service's refusals against the key only from a second device, or its only one", async () => {
  const [, two] = [await device("one"), await device("two")];
  await push();
  services.answers.set("/one", ANSWERS.badToken);
  later(MINUTE);
  await push();
  expect(await look()).toEqual([]);
  expect(reported).toEqual([]);

  services.answers.set("/two", ANSWERS.badToken);
  later(2 * MINUTE);
  await push();
  expect(reported).toHaveLength(1);
  // Since the first refusal with nothing accepted after it.
  const since = new Date(NOW.getTime() + 2 * MINUTE);
  expect((await status()).refused).toEqual([{ maker: "Apple", since }]);

  await t.db
    .delete(s.pushSubscriptions)
    .where(eq(s.pushSubscriptions.endpoint, two));
  expect((await status()).refused).toHaveLength(1);
});

it("keeps devices whose key is known through a key that's wrong, right and wrong again within the hour", async () => {
  const all = [await device("one"), await device("two")];
  await push();
  const wrong = { ...keys, privateKey: generateVAPIDKeys().privateKey };
  for (const [minute, pair] of [wrong, keys, wrong, keys, wrong].entries()) {
    later((minute + 1) * MINUTE);
    signWith(pair);
    // One of the two at a time, so the other's success can't speak for it.
    services.answers.set(minute % 2 ? "/one" : "/two", { status: 503 });
    await push().catch(() => {});
    services.answers.clear();
  }
  later(10 * MINUTE);
  signWith(keys);
  expect(await devices()).toEqual(all);
  expect(await shownAsOn()).toEqual(all);
});

it("takes a device whose key nobody kept for one with another key, once its service takes this one from others, and never deletes it", async () => {
  const works = await device("works");
  const odd = await device("odd");
  const older = generateVAPIDKeys();
  services.subscribedWith.set("/odd", older.publicKey);
  await t.db
    .update(s.pushSubscriptions)
    .set({ publicKey: null })
    .where(eq(s.pushSubscriptions.endpoint, odd));
  await push();
  expect(await shownAsOn()).toEqual([odd, works]);
  for (const minutes of [1, 2]) {
    later(minutes * MINUTE);
    await push();
  }
  expect(await shownAsOn()).toEqual([works]);
  expect(await devices()).toEqual([odd, works]);
  expect(await status()).toMatchObject({ otherKey: 1, refused: [] });
  expect(reported).toEqual([]);

  // The key it was made with is back.
  signWith(older);
  expect(await shownAsOn()).toEqual([odd]);
  await push();
  expect(services.taken.at(-1)!.path).toBe("/odd");
});

it.each([
  ["badly formed", () => ({ ...keys, privateKey: "not a key" })],
  [
    "of two pairs",
    () => ({ ...keys, privateKey: generateVAPIDKeys().privateKey }),
  ],
])(
  "says on the System page that the keys are wrong before anything is sent, when they're %s",
  async (_how, pair) => {
    expect(await look()).toEqual([]);
    signWith(pair());
    expect(await look()).toEqual(["push-refused"]);
  },
);

it("forgets a device its service says is gone, by Mozilla's answer too", async () => {
  await device("firefox", MOZILLA);
  services.answers.set("/firefox", ANSWERS.mozillaRanOut);
  await push();
  expect(await devices()).toEqual([]);
  expect(reported).toEqual([]);
});

it.each([
  ["a wrong header", ANSWERS.badTtl, "BadTtl"],
  ["a message that's too long", ANSWERS.tooLarge, "PayloadTooLarge"],
])("reports %s and doesn't repeat it", async (_what, answer, reason) => {
  await device("one");
  await device("two");
  services.answers.set(APPLE, answer);
  // Once for both devices and both pushes, until one goes through again.
  await push();
  await push();
  expect(services.asked).toHaveLength(4);
  expect(reported).toEqual([
    {
      message: "A push service refused a push.",
      properties: { service: APPLE, status: String(answer.status), reason },
    },
  ]);
  expect(await devices()).toHaveLength(2);
  expect(await look()).toEqual([]);
});

/** The work a delivery does here: what's queued from now on. */
async function deliveries() {
  await t.db.delete(s.outbox);
  const handlers = {
    push: createPushHandler(undefined, errors),
    [PUSH_WAIT_KIND]: sendWaitingPushes,
    "notification-email": async () => {},
  };
  const notify = (key: string) =>
    sendNotification(t.db, {
      key,
      memberId: member,
      category: "events",
      kind: "event-moved",
      icon: "clock",
      text: [{ text: "Beach cleanup moved." }],
      href: "/events",
    });
  return { handlers, notify, deliver: () => processOutbox(t.db, handlers) };
}
const inMinutes = (n: number) => new Date(NOW.getTime() + n * MINUTE);
const refuses = (path: string, retryAfter: string) =>
  services.answers.set(path, {
    ...ANSWERS.tooMany,
    headers: { "retry-after": retryAfter },
  });
const wakeUps = async () =>
  (await t.db.select().from(s.scheduledJob))
    .filter((j) => j.kind === PUSH_WAIT_KIND)
    .map((j) => j.runAt)
    .sort((a, b) => a.getTime() - b.getTime());
const reached = () => services.taken.map((p) => p.path).sort();

it("leaves a push until the time its service asks for, without holding up the member's other devices", async () => {
  await device("one");
  await device("two");
  const { notify, deliver } = await deliveries();

  refuses("/one", "600");
  await notify("first");
  expect(await deliver()).toMatchObject({ failed: 0 });
  expect(reached()).toEqual(["/two"]);
  expect(await wakeUps()).toEqual([inMinutes(15)]);

  // A date is a way to say it too. The first is left alone.
  refuses("/one", inMinutes(30).toUTCString());
  await notify("second");
  const second = await deliver();
  expect(second.failed).toBe(0);
  expect(second.heldUntil).toBeUndefined();
  expect(services.asked).toHaveLength(4);
  expect(await wakeUps()).toEqual([inMinutes(15), inMinutes(45)]);

  // Before then nothing is asked again.
  services.answers.clear();
  later(9 * MINUTE);
  await deliver();
  expect(services.asked).toHaveLength(4);

  // Each device gets each once.
  later(15 * MINUTE);
  await deliver();
  expect(reached()).toEqual(["/one", "/two", "/two"]);
  later(45 * MINUTE);
  await deliver();
  expect(reached()).toEqual(["/one", "/one", "/two", "/two"]);
  expect(reported).toEqual([]);
});

it("still sends it after the wait when QStash didn't take the request for it", async () => {
  await device("one");
  const { notify, deliver, handlers } = await deliveries();
  for (const name of [
    "QSTASH_TOKEN",
    "QSTASH_CURRENT_SIGNING_KEY",
    "QSTASH_NEXT_SIGNING_KEY",
  ])
    vi.stubEnv(name, "test");
  vi.stubEnv("QSTASH_URL", "https://qstash.example.test");
  vi.stubEnv("BETTER_AUTH_URL", "https://app.example.test");
  const down = vi.fn(async () => new Response("{}", { status: 500 }));
  vi.stubGlobal("fetch", down);

  refuses("/one", "600");
  await notify("first");
  await deliver();
  expect(down).toHaveBeenCalled();
  expect(await wakeUps()).toEqual([inMinutes(15)]);

  // Any delivery once QStash is back asks for it.
  services.answers.clear();
  const qstash = createFakeQstash();
  const call = (body: object) =>
    handleDeliver(qstashRequest("/api/jobs/deliver", body), {
      db: t.db,
      qstash,
      handlers,
    });
  later(2 * MINUTE);
  await call({});
  const job = `${PUSH_WAIT_KIND}:${inMinutes(15).toISOString()}`;
  expect(qstash.published.map((m) => m.body)).toContainEqual({ job });
  expect(services.asked).toHaveLength(1);

  // QStash can call a moment early.
  later(14.5 * MINUTE);
  await call({ job });
  expect(reached()).toEqual(["/one"]);
});

it.each([ANSWERS.tooMany, { status: 500 }, { status: 503 }])(
  "tries again after a $status",
  async (answer) => {
    await device("one");
    services.answers.set(APPLE, answer);
    await expect(push()).rejects.toThrow();
    expect(reported).toEqual([]);
    expect(await devices()).toHaveLength(1);
    expect(await look()).toEqual([]);
  },
);
