import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { changeSwitch } from "@/server/features/command.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import { eq } from "drizzle-orm";
import {
  accounts,
  chapterSettings,
  featureSwitches,
  members,
  notificationChoices,
  outbox,
} from "@/server/db/schema.ts";
import {
  createEmailJob,
  EMAIL_KIND,
  queueUnreadEmails,
} from "@/server/email/message-unread.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { saveGoogleConnection } from "@/server/google/tokens.ts";
import { handlers } from "@/server/jobs/handlers.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import { sendMessagePushes } from "@/server/messages/push.ts";
import { loadMemberState } from "@/server/messages/state.ts";
import { callPath } from "@/lib/messages/contract.ts";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import { createFakeGoogle } from "../acceptance/fake-google.ts";
import { readMessage } from "../acceptance/mail-reading.ts";
import { createTestDb } from "../support/db.ts";

// Message pushes and the morning email when something is off or stops halfway.

const SERVICE = "https://messages.example.test";
const SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const MORNING = new Date("2027-02-10T14:00:00Z");
const DAY = 24 * 60 * 60_000;

let t: Awaited<ReturnType<typeof createTestDb>>;
let google: ReturnType<typeof createFakeGoogle>;
let standIn: ReturnType<typeof createStandIn>;
let mails: ReturnType<typeof readMessage>[];
let unread: { memberId: string; from: string[]; upTo: number }[];
let told: Map<string, number>;
let asked: number;
let deaf: boolean;

beforeEach(async () => {
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-0123456789-abcdefghijklmnop");
  vi.stubEnv("MESSAGES_URL", SERVICE);
  vi.stubEnv("MESSAGES_SECRET", STAND_IN_SECRETS.current);
  vi.stubEnv(
    "GOOGLE_TOKEN_ENCRYPTION_KEY",
    Buffer.alloc(32, 7).toString("base64"),
  );
  vi.stubEnv("GOOGLE_INTERNAL_CLIENT_ID", "internal-client-id");
  vi.stubEnv("GOOGLE_INTERNAL_CLIENT_SECRET", "internal-client-secret");
  clearSwitchCache();
  pinClock(MORNING);
  t = await createTestDb();
  [mails, unread, told, asked, deaf] = [[], [], new Map(), 0, false];
  google = createFakeGoogle();
  google.respond(SEND, { status: 200, json: { id: "m", threadId: "t" } });
  standIn = createStandIn({ start: null, now: () => now().getTime() });
  vi.stubGlobal("fetch", (async (input, init) => {
    const url = String(input);
    if (url === SEND) mails.push(readMessage(init!.body as string));
    if (new URL(url).origin !== SERVICE) return google.fetch(url, init);
    const path = new URL(url).pathname;
    const body = JSON.parse(String(init?.body ?? "null"));
    if (path === callPath("unread")) {
      asked += 1;
      return Response.json({
        members: unread
          .filter(
            (one) =>
              body.memberIds.includes(one.memberId) &&
              one.upTo > (told.get(one.memberId) ?? 0),
          )
          .map((one) => ({ ...one, chats: 1 })),
      });
    }
    if (path === callPath("unread-emailed")) {
      if (deaf) return new Response(null, { status: 500 });
      for (const one of body.members)
        told.set(one.memberId, Math.max(told.get(one.memberId) ?? 0, one.upTo));
      return Response.json({ ok: true });
    }
    return standIn.fetch(input, init);
  }) as typeof fetch);
  await t.db.insert(chapterSettings).values([
    { name: "sendingEmail", value: "notifications@example.test" },
    { name: "contactEmail", value: "contact@example.test" },
    { name: "timeZone", value: "America/Los_Angeles" },
  ]);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  unpinClock();
  clearSwitchCache();
  await t.close();
});

const connectGmail = () =>
  saveGoogleConnection(t.db, {
    account: "sending",
    email: "notifications@example.test",
    refreshToken: "1//0g-refresh-token",
    scopes: ["https://www.googleapis.com/auth/gmail.send"],
  });

async function person(firstName: string, wantsEmail = false) {
  const accountId = randomUUID();
  const email = `${firstName.toLowerCase()}@example.test`;
  await t.db.insert(accounts).values({ id: accountId, name: firstName, email });
  const [member] = await t.db
    .insert(members)
    .values({ firstName, lastName: "Stone", email, accountId })
    .returning({ id: members.id });
  const { id } = member!;
  if (wantsEmail)
    await t.db.insert(notificationChoices).values({
      memberId: id,
      kind: "message",
      channel: "email",
      enabled: true,
    });
  return id;
}
const deliver = () =>
  processOutbox(t.db, { ...handlers, [EMAIL_KIND]: createEmailJob() });
async function morning(day: number) {
  pinClock(new Date(MORNING.getTime() + day * DAY));
  const qstash = { publish: async () => {}, verify: async () => true };
  await queueUnreadEmails({ db: t.db, qstash } as never);
  return deliver();
}
const wrote = (memberId: string, from: string[], day = 0) => ({
  memberId,
  from,
  upTo: MORNING.getTime() + day * DAY - 60_000,
});

it("sends one email after days without Gmail, naming who wrote as it is then", async () => {
  const [maya, ana, ben] = [
    await person("Maya", true),
    await person("Ana"),
    await person("Ben"),
  ];
  unread = [wrote(maya, [ana])];
  await morning(0);
  await morning(1);
  // Nothing is asked of the service for an email that can't go.
  expect([mails.length, asked]).toEqual([0, 0]);
  unread = [wrote(maya, [ben], 1)];
  await connectGmail();
  await morning(2);
  await deliver();
  expect(mails.map((mail) => mail.subject)).toEqual([
    "Ben Stone sent you a message",
  ]);
  expect(
    await t.db.select().from(outbox).where(eq(outbox.kind, EMAIL_KIND)),
  ).toSatisfy((rows: { doneAt: Date | null }[]) => rows.every((r) => r.doneAt));
});

it("doesn't email about messages opened while it waited", async () => {
  const [maya, ana] = [await person("Maya", true), await person("Ana")];
  unread = [wrote(maya, [ana])];
  await morning(0);
  unread = [];
  await connectGmail();
  await deliver();
  expect(mails).toEqual([]);
});

it("never emails twice about the same messages when the service didn't hear of the first", async () => {
  const [maya, ana, ben] = [
    await person("Maya", true),
    await person("Ana"),
    await person("Ben"),
  ];
  await connectGmail();
  unread = [wrote(maya, [ana])];
  deaf = true;
  await morning(0);
  deaf = false;
  await morning(1);
  expect(mails).toHaveLength(1);
  unread = [wrote(maya, [ben], 2)];
  await morning(2);
  expect(mails).toHaveLength(2);
});

it("tells the service of those it reached before Gmail's limit, and emails the rest the next day", async () => {
  const [maya, nia, ana] = [
    await person("Maya", true),
    await person("Nia", true),
    await person("Ana"),
  ];
  await connectGmail();
  unread = [wrote(maya, [ana]), wrote(nia, [ana])];
  google.respond(
    SEND,
    { status: 200, json: { id: "m" } },
    {
      status: 429,
      json: {
        error: {
          code: 429,
          message: "User-rate limit exceeded.",
          errors: [{ domain: "usageLimits", reason: "dailyLimitExceeded" }],
        },
      },
    },
  );
  await morning(0);
  expect(told.size).toBe(1);
  mails.length = 0;
  google.respond(SEND, { status: 200, json: { id: "m" } });
  await morning(2);
  expect(mails).toHaveLength(1);
  expect(told.size).toBe(2);
});

it("pushes messages only to people the push notifications switch is on for", async () => {
  const [ana, ben] = [await person("Ana"), await person("Ben")];
  const pushed = async (id: string) =>
    (await loadMemberState(t.db, id, 1))!.push;
  expect(await pushed(ana)).toBe(true);
  // A switch changed from the command line reaches the service too.
  await changeSwitch(t.db, "push-notifications", "some", [
    "member:ben@example.test",
  ]);
  clearSwitchCache();
  expect([await pushed(ana), await pushed(ben)]).toEqual([false, true]);
  await deliver();
  await deliver();
  expect(standIn.held.member(ana)?.push).toBe(false);
  expect(standIn.held.member(ben)?.push).toBe(true);
  expect(await t.db.select().from(featureSwitches)).toHaveLength(1);
});

it("says which devices it had no time for", async () => {
  const devices = Array.from({ length: 150 }, (_, i) => ({
    endpoint: `https://push.example.test/${i}`,
    p256dh: "k",
    auth: "a",
  }));
  vi.useFakeTimers({ toFake: ["Date"] });
  const start = Date.now();
  const errors = { captureException: vi.fn() };
  try {
    const { gone, untried } = await sendMessagePushes(
      {
        pushes: [
          { devices, title: "HQ", body: "Hello.", chatId: randomUUID() },
        ],
      },
      // The first hundred go at once, and take until it's over.
      async () => {
        await Promise.resolve();
        vi.setSystemTime(start + 21_000);
      },
      errors as never,
    );
    expect(gone).toEqual([]);
    expect(untried).toEqual(devices.slice(100).map((one) => one.endpoint));
    expect(errors.captureException).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
