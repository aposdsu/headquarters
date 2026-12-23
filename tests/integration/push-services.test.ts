import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { generateVAPIDKeys } from "web-push";
import { subscribePush } from "@/server/actions/push.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import * as s from "@/server/db/schema.ts";
import { createPushHandler } from "@/server/notifications/push.ts";
import { loadPushSetup } from "@/server/notifications/push-setup.ts";
import { sendNotification } from "@/server/notifications/send.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { readSystemPage } from "@/server/system-page.ts";
import { acceptInvitation } from "../acceptance/accept-invitation.ts";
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
const later = (ms: number) => pinClock(new Date(NOW.getTime() + ms));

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

function useKeys(pair: { publicKey: string; privateKey: string }) {
  vi.stubEnv("VAPID_PUBLIC_KEY", pair.publicKey);
  vi.stubEnv("VAPID_PRIVATE_KEY", pair.privateKey);
}

beforeEach(async () => {
  t = await createTestDb();
  pinClock(NOW);
  // A new pair each time, so no test finds another's token.
  keys = generateVAPIDKeys();
  useKeys(keys);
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
const tokensAt = (service: string) =>
  new Set(
    services.asked.filter((p) => p.service === service).map((p) => p.token),
  ).size;

it("uses one signed token for each push service for hours, and none that lasts 24", async () => {
  // Made by the real time, which is what the services check it against.
  const at = (time: string) => vi.setSystemTime(new Date(time));
  vi.useFakeTimers({ toFake: ["Date"] });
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
  useKeys({ ...keys, privateKey: generateVAPIDKeys().privateKey });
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
  useKeys(keys);
  await push();
  expect(services.taken).toHaveLength(4);
  expect(await look()).toEqual([]);
  expect(await devices()).toHaveLength(2);
});

it("leaves devices made with another key alone, offers push there again, and has them back if that key is", async () => {
  const [one, two] = [await device("one"), await device("two")];
  useKeys(generateVAPIDKeys());
  await push();
  expect(services.asked).toEqual([]);
  expect(reported).toEqual([]);
  expect(await shownAsOn()).toEqual([]);
  // Nobody gets push until they turn it on again.
  expect(await look()).toEqual(["push-key-changed"]);

  // Someone has, so the key was changed on purpose.
  const again = await device("one-again");
  expect(await shownAsOn()).toEqual([again]);
  expect(await look()).toEqual([]);
  await push();
  expect(services.taken.map((p) => p.path)).toEqual(["/one-again"]);

  // It was a mistake after all.
  useKeys(keys);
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
  useKeys(generateVAPIDKeys());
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

it("forgets a device refused on its own, while its service takes the same key from another", async () => {
  const works = await device("works");
  const odd = await device("odd");
  // From before keys were kept, and made with one that's gone.
  services.subscribedWith.set("/odd", generateVAPIDKeys().publicKey);
  await t.db
    .update(s.pushSubscriptions)
    .set({ publicKey: null })
    .where(eq(s.pushSubscriptions.endpoint, odd));
  await push();
  expect(await devices()).toEqual([odd, works]);
  for (const minutes of [1, 2]) {
    later(minutes * MINUTE);
    await push();
  }
  expect(await devices()).toEqual([works]);
  expect(await look()).toEqual([]);
});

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
  services.answers.set(APPLE, answer);
  await push();
  expect(reported).toEqual([
    {
      message: "A push service refused a push.",
      properties: { service: APPLE, status: String(answer.status), reason },
    },
  ]);
  expect(await devices()).toHaveLength(1);
  expect(await look()).toEqual([]);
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
