import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  chapterSettings,
  emailSends,
  googleConnections,
  outbox,
  scheduledJob,
} from "@/server/db/schema.ts";
import { emailLimit, holdEmails, releaseEmails } from "@/server/email/limit.ts";
import {
  RESET_EMAIL_KIND,
  resetEmailKey,
  sendPasswordResetEmail,
} from "@/server/email/password-reset.ts";
import { sendEmails } from "@/server/email/send.ts";
import { saveGoogleConnection } from "@/server/google/tokens.ts";
import { processOutbox, type Handlers } from "@/server/jobs/outbox.ts";
import { askAgain } from "@/server/google/ask-again.ts";
import { loadGoogleStatus } from "@/server/google/status.ts";
import { googleWarning } from "@/server/google/warning.ts";
import { stopsOf } from "@/server/stopped.ts";
import { createFakeGoogle, type Reply } from "../acceptance/fake-google.ts";
import { createTestDb } from "../support/db.ts";

// What HQ does with each answer Gmail's own error page lists for a send. The
// bodies are that page's examples, except a 429's: it gives those messages but
// no body, so theirs is made from the shape of the rest.

const SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
// Gmail's own example, kept as a file beside what's written about Gmail.
const GMAIL_TURNED_OFF: unknown = JSON.parse(
  readFileSync(
    "docs/services/examples/gmail/error-403-gmail-turned-off.json",
    "utf8",
  ),
);
const OK: Reply = { status: 200, json: { id: "m" } };
const START = new Date("2027-02-10T20:00:00Z");
const MINUTE = 60_000;

const refusal = (
  code: number,
  message: string,
  reason?: string,
  more: object = {},
): Reply => ({
  status: code,
  json: {
    error: {
      code,
      message,
      ...(reason && { errors: [{ domain: "global", reason, message }] }),
      ...more,
    },
  },
});
const SENDING = "Too many requests: User-rate limit exceeded (Mail sending)";
const SPEED = "Too many requests: User-rate limit exceeded";
const OVER = refusal(429, SENDING);

const env = {
  GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  GOOGLE_INTERNAL_CLIENT_ID: "id",
  GOOGLE_INTERNAL_CLIENT_SECRET: "secret",
};

let t: Awaited<ReturnType<typeof createTestDb>>;
let google: ReturnType<typeof createFakeGoogle>;
let sleeps: number[];
/** A header on every refusal, which the shared fake has no place for. */
let retryAfter: string | undefined;
const reported = vi.fn();

beforeEach(async () => {
  t = await createTestDb();
  pinClock(START);
  google = createFakeGoogle();
  sleeps = [];
  retryAfter = undefined;
  reported.mockReset();
  await t.db
    .insert(chapterSettings)
    .values({ name: "sendingEmail", value: "notifications@example.test" });
  await saveGoogleConnection(
    t.db,
    {
      account: "sending",
      email: "notifications@example.test",
      refreshToken: "r",
      scopes: [],
    },
    env,
  );
});
afterEach(async () => {
  unpinClock();
  await t.close();
});

const deps = () => ({
  env,
  errors: { captureException: reported },
  sleep: async (ms: number) => void sleeps.push(ms),
  fetch: (async (url: string, init?: RequestInit) => {
    const answer = await google.fetch(url, init);
    if (url !== SEND || answer.ok || !retryAfter) return answer;
    const headers = new Headers(answer.headers);
    headers.set("retry-after", retryAfter);
    return new Response(answer.body, { status: answer.status, headers });
  }) as typeof fetch,
});

const calls = () => google.calls.filter((c) => c.url === SEND);
const asked = () => calls().length;
const after = (minutes: number) => new Date(START.getTime() + minutes * MINUTE);
/** HQ paces its emails a little over a second apart, by a clock tests hold. */
const later = (minutes: number) => pinClock(after(minutes));

const send = (kind: string, key = kind) =>
  sendEmails(
    {
      db: t.db,
      jobKey: key,
      emails: [
        {
          kind,
          to: { address: `${key}@example.test` },
          subject: "s",
          text: "t",
          html: "<p>h</p>",
        },
      ],
    },
    deps(),
  );

const KINDS = ["password-reset-email", "invite-email", "group-email"];
/** Queues an email of this kind, for `deliver` to send. */
const queue = (kind: string, key = kind) =>
  t.db.insert(outbox).values({ key, kind, payload: { key } });
const handlers: Handlers = {
  ...Object.fromEntries(
    KINDS.map((kind) => [
      kind,
      ({ payload }: { payload: unknown }) =>
        send(kind, (payload as { key: string }).key),
    ]),
  ),
  "email-limit-retry": async () => {},
  "bounce-check": async () => {},
};
const deliver = () => processOutbox(t.db, handlers);
/** The small read booked for when it's time to ask a refused account again. */
const readAgain = async () => {
  google.respond(`${SEND.replace("/send", "")}?maxResults=1`, {
    status: 200,
    json: {},
  });
  await askAgain(t.db, "sending", deps());
};
const waiting = async () =>
  (await t.db.select().from(outbox))
    .filter((r) => !r.doneAt && KINDS.includes(r.kind))
    .map((r) => r.key);
/** The waits the client itself took between tries, without the pacing. */
const retryWaits = () => sleeps.filter((ms) => ms % 1000 === 0);

describe("each answer Gmail documents", () => {
  /** Neither a limit nor a refused account, so the next email goes as ever. */
  async function nothingStopped() {
    expect(await emailLimit(t.db)).toBeNull();
    expect(await stopsOf(t.db, ["client", "sending"])).toEqual([]);
  }

  it.each([
    ["the account's sending limit", OVER, "sending", 1],
    [
      "the project's daily cap",
      refusal(403, "Daily Limit Exceeded", "dailyLimitExceeded"),
      "project",
      1,
    ],
    // These get the short waits first, since most pass within seconds.
    ["too much data moved", refusal(429, SPEED), "speed", 5],
    [
      "too many calls at once, for longer than a few seconds",
      refusal(429, "Too many requests: Too many concurrent requests for user"),
      "speed",
      5,
    ],
    [
      "too fast, for longer than a few seconds",
      refusal(403, "User Rate Limit Exceeded", "userRateLimitExceeded"),
      "speed",
      5,
    ],
  ])(
    "holds emails for %s, without counting a failure",
    async (_, answer, kind, tries) => {
      google.respond(SEND, answer);
      await queue("group-email");
      expect(await deliver()).toMatchObject({ failed: 0 });
      expect(asked()).toBe(tries);
      expect(retryWaits()).toEqual(
        [1000, 2000, 4000, 8000].slice(0, tries - 1),
      );
      expect(await emailLimit(t.db)).toEqual({ kind, nextTry: after(15) });
      expect(await stopsOf(t.db, ["client", "sending"])).toEqual([
        { service: "sending", reason: "limit", since: START },
      ]);
      const [row] = await t.db.select().from(outbox);
      expect(row).toMatchObject({ doneAt: null, attempts: 0 });
    },
  );

  it.each<[string, Reply]>([
    [
      "rateLimitExceeded",
      refusal(403, "Rate Limit Exceeded", "rateLimitExceeded"),
    ],
    [
      "userRateLimitExceeded",
      refusal(403, "User Rate Limit Exceeded", "userRateLimitExceeded"),
    ],
    ["a 429", refusal(429, SPEED)],
    ["a 500", refusal(500, "Backend Error", "backendError")],
    ["a 503", { status: 503 }],
  ])("sends after a moment's wait when %s passes", async (_, answer) => {
    google.respond(SEND, answer, answer, OK);
    await send("group-email");
    expect(retryWaits()).toEqual([1000, 2000]);
    await nothingStopped();
    const [record] = await t.db.select().from(emailSends);
    expect(record!.sentAt).toEqual(START);
  });

  it.each([500, 502, 503, 504])(
    "counts a %s that lasts as a failure and holds nobody else",
    async (status) => {
      google.respond(SEND, { status });
      await queue("group-email");
      expect(await deliver()).toMatchObject({ failed: 1 });
      expect(asked()).toBe(5);
      await nothingStopped();
    },
  );

  it("counts a 400 badRequest as a failure of that one email, and holds nobody else", async () => {
    google.respond(SEND, refusal(400, "...", "badRequest"));
    await queue("group-email");
    expect(await deliver()).toMatchObject({ failed: 1 });
    expect(asked()).toBe(1);
    await nothingStopped();
  });

  // Gmail is turned off for the account, so every email would be refused.
  it("waits on a 403 domainPolicy without using a try, says who can fix it, and goes once it works", async () => {
    google.respond(SEND, { status: 403, json: GMAIL_TURNED_OFF });
    await queue("group-email");
    expect(await deliver()).toMatchObject({ processed: 0, failed: 0 });
    expect(asked()).toBe(1);
    const [row] = await t.db.select().from(outbox);
    expect(row).toMatchObject({ doneAt: null, attempts: 0 });
    expect(await emailLimit(t.db)).toBeNull();
    expect(await stopsOf(t.db, ["sending"])).toEqual([
      { service: "sending", reason: "gmail-off", since: START },
    ]);
    expect(googleWarning(await loadGoogleStatus(t.db, env))?.text).toBe(
      "Google Workspace has Gmail turned off for the sending account. 1 email is waiting. Ask whoever manages the chapter's Google Workspace to turn it on.",
    );

    google.respond(SEND, OK);
    later(15);
    await readAgain();
    await deliver();
    expect(await waiting()).toEqual([]);
    await nothingStopped();
  });

  it.each([
    ["Gmail's 401", refusal(401, "Invalid Credentials", "authError")],
    [
      "the 403 seen from other Google services",
      refusal(403, "Insufficient Permission", "insufficientPermissions"),
    ],
    [
      "the 403 in Google's shared list",
      refusal(403, "Request had insufficient scopes.", undefined, {
        status: "PERMISSION_DENIED",
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.ErrorInfo",
            reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT",
            domain: "googleapis.com",
          },
        ],
      }),
    ],
  ])(
    "asks for the account to be connected again on %s, and waits",
    async (_, answer) => {
      google.respond(SEND, answer);
      await queue("group-email");
      expect(await deliver()).toMatchObject({ failed: 0 });
      const [connection] = await t.db
        .select()
        .from(googleConnections)
        .where(eq(googleConnections.account, "sending"));
      const isSignIn = (answer as { status: number }).status === 401;
      expect(connection!.refusedAt).toEqual(isSignIn ? null : START);
      expect(await stopsOf(t.db, ["sending"])).toEqual([
        {
          service: "sending",
          reason: isSignIn ? "sign-in" : "permission",
          since: START,
        },
      ]);
      expect(await waiting()).toEqual(["group-email"]);
      // Said once, however often it's refused.
      await deliver();
      expect(reported).toHaveBeenCalledTimes(1);

      // An email that goes through answers a refused sign-in. It says nothing
      // of a permission that reading the mailbox may still lack.
      google.respond(SEND, OK);
      later(15);
      await readAgain();
      await deliver();
      expect(await waiting()).toEqual([]);
      expect(await stopsOf(t.db, ["sending"])).toEqual([]);
      const [connected] = await t.db.select().from(googleConnections);
      expect(connected!.refusedAt).toEqual(isSignIn ? null : START);
    },
  );
});

describe("a refusal after a 5xx in the same call, when the email may have gone", () => {
  const REFUSALS: [string, Reply][] = [
    ["400 badRequest", refusal(400, "...", "badRequest")],
    ["403 domainPolicy", refusal(403, "...", "domainPolicy")],
    ["the sending limit", OVER],
  ];
  const records = () => t.db.select().from(emailSends);

  it.each(REFUSALS)(
    "keeps the record of one that may have gone: %s",
    async (_, answer) => {
      google.respond(SEND, { status: 503 }, answer);
      await queue("group-email");
      await deliver();
      expect(await records()).toMatchObject([
        { sentAt: null, heldUntil: null },
      ]);
    },
  );

  it.each(REFUSALS)(
    "has none, or a held one, without the 5xx: %s",
    async (_, answer) => {
      google.respond(SEND, answer);
      await queue("group-email");
      await deliver();
      expect((await records()).every((r) => r.heldUntil !== null)).toBe(true);
    },
  );
});

describe("while Gmail takes no email", () => {
  it("asks again at growing intervals, one email each time, and books each", async () => {
    google.respond(SEND, OVER);
    for (const key of ["a", "b", "c"]) await queue("group-email", key);
    await deliver();
    // 15 minutes, then 30, an hour, and two hours from there on.
    let at = 0;
    for (const wait of [15, 30, 60, 120, 120]) {
      const before = asked();
      at += wait;
      expect((await emailLimit(t.db))!.nextTry).toEqual(after(at));
      later(at - 2);
      await deliver();
      expect(asked()).toBe(before);
      later(at);
      await deliver();
      expect(asked()).toBe(before + 1);
    }
    const jobs = await t.db.select().from(scheduledJob);
    expect(
      jobs
        .filter((j) => j.kind === "email-limit-retry")
        .map((j) => (j.runAt.getTime() - START.getTime()) / MINUTE)
        .sort((a, b) => a - b),
    ).toEqual([15, 45, 105, 225, 345, 465]);
  });

  it.each<[string, string | undefined, string, object, number]>([
    ["a header in seconds", "3000", SENDING, {}, 60],
    ["a header with a date", "Wed, 10 Feb 2027 21:20:00 GMT", SENDING, {}, 90],
    [
      "the message",
      undefined,
      `${SENDING}.  Retry after 2027-02-10T22:01:00.000Z`,
      {},
      135,
    ],
    [
      "the details",
      undefined,
      SENDING,
      {
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.RetryInfo",
            retryDelay: "5400s",
          },
        ],
      },
      90,
    ],
    // Not believed: past, or further off than Gmail's limit lasts.
    [
      "nothing, for a time gone by",
      "Wed, 10 Feb 2027 19:00:00 GMT",
      SENDING,
      {},
      15,
    ],
    ["nothing, for a time a week away", "604800", SENDING, {}, 15],
    ["nothing, for words", "soon", SENDING, {}, 15],
  ])(
    "goes by the time Gmail gives in %s, at the next quarter hour",
    async (_, header, message, more, minutes) => {
      retryAfter = header;
      google.respond(SEND, refusal(429, message, undefined, more));
      await queue("group-email");
      await deliver();
      expect((await emailLimit(t.db))!.nextTry).toEqual(after(minutes));
    },
  );

  it("asks when its job is called a moment before the slot, and books the next", async () => {
    google.respond(SEND, OVER);
    await queue("group-email");
    await deliver();
    pinClock(new Date(after(15).getTime() - 30_000));
    await deliver();
    expect(asked()).toBe(2);
    expect((await emailLimit(t.db))!.nextTry).toEqual(after(45));
    // The time Gmail gives now is in the very slot whose job is calling.
    pinClock(new Date(after(45).getTime() - 30_000));
    retryAfter = "25";
    await deliver();
    expect((await emailLimit(t.db))!.nextTry).toEqual(after(60));
    const jobs = await t.db.select().from(scheduledJob);
    expect(jobs.map((j) => j.runAt)).toContainEqual(after(60));

    google.respond(SEND, OK);
    later(60);
    await deliver();
    expect(await waiting()).toEqual([]);
  });

  it("waits half a minute in all at most, however often Gmail gives a time", async () => {
    retryAfter = "18";
    google.respond(SEND, OVER);
    await queue("group-email");
    await deliver();
    expect(retryWaits()).toEqual([18_000]);
    expect((await emailLimit(t.db))!.kind).toBe("sending");
  });

  it("keeps asking for a missing permission after a refused sign-in works again", async () => {
    const refusedAt = async () =>
      (await t.db.select().from(googleConnections))[0]!.refusedAt;
    await queue("group-email");
    for (const answer of [
      refusal(403, "Insufficient Permission", "insufficientPermissions"),
      refusal(401, "Invalid Credentials", "authError"),
      OK,
    ]) {
      google.respond(SEND, answer);
      await deliver();
      // A refused sign-in is asked about again at its time.
      pinClock(new Date(now().getTime() + 15 * MINUTE));
      await readAgain();
    }
    expect(await waiting()).toEqual([]);
    expect(await refusedAt()).toEqual(START);
  });

  it.each([
    ["the sending limit", SENDING],
    ["too fast", SPEED],
  ])(
    "waits out a few seconds Gmail gives for %s, and holds nobody",
    async (_, message) => {
      retryAfter = "18";
      google.respond(SEND, refusal(429, message), OK);
      await queue("group-email");
      await deliver();
      expect(retryWaits()).toEqual([18_000]);
      expect(await waiting()).toEqual([]);
      expect(await emailLimit(t.db)).toBeNull();
    },
  );

  it("starts a hold of its own when another delivery ends the limit at that moment", async () => {
    const hold = () => holdEmails(t.db, { kind: "sending", retryAt: null });
    await hold();
    later(15);
    // Both were refused; one of them then got an email through.
    await Promise.all([hold(), releaseEmails(t.db), hold()]);
    expect((await hold()).until > after(15)).toBe(true);
  });

  it("doesn't spend its short waits when Gmail says to come back later", async () => {
    retryAfter = "1800";
    google.respond(SEND, refusal(429, SPEED));
    await queue("group-email");
    await deliver();
    expect(asked()).toBe(1);
    expect((await emailLimit(t.db))!.nextTry).toEqual(after(30));
  });

  it("tries a password reset at once, and sends everything once one goes through", async () => {
    google.respond(SEND, OVER);
    await queue("group-email", "bulk-1");
    await queue("group-email", "bulk-2");
    await deliver();
    expect(asked()).toBe(1);

    // Someone asks for a reset two minutes later, and it's refused too.
    later(2);
    await queue("password-reset-email", "reset-1");
    await deliver();
    expect(asked()).toBe(2);
    // The next try stays where it was, and nothing is tried before it.
    expect((await emailLimit(t.db))!.nextTry).toEqual(after(15));
    await deliver();
    expect(asked()).toBe(2);

    // The limit is over sooner than that, and the next one asked for finds out.
    google.respond(SEND, OK);
    later(5);
    await queue("password-reset-email", "reset-2");
    await deliver();
    expect(await emailLimit(t.db)).toBeNull();
    await deliver();
    expect(await waiting()).toEqual([]);
    const sent = await t.db.select().from(emailSends);
    expect(sent).toHaveLength(4);
    expect(sent.every((s) => s.sentAt && !s.heldUntil)).toBe(true);
  });

  it.each([
    ["sends a link that still works", 59, 1],
    ["doesn't send a link that has stopped working", 60, 0],
  ])("once the limit ends, %s", async (_, minutes, sent) => {
    const requestId = crypto.randomUUID();
    await t.db.insert(accounts).values({
      id: "a",
      name: "Pat",
      email: "pat@example.test",
    });
    await t.db.insert(outbox).values({
      key: resetEmailKey(requestId),
      kind: RESET_EMAIL_KIND,
      payload: { requestId, accountId: "a", url: "https://hq.example.test/r" },
    });
    google.respond(SEND, OK);
    later(minutes);
    await processOutbox(t.db, {
      [RESET_EMAIL_KIND]: sendPasswordResetEmail((input) =>
        sendEmails(input, deps()),
      ),
    });
    expect(asked()).toBe(sent);
    const [row] = await t.db
      .select()
      .from(outbox)
      .where(eq(outbox.key, resetEmailKey(requestId)));
    expect(row!.doneAt).not.toBeNull();
    // The link isn't kept either way.
    expect(row!.payload).toEqual({ requestId, accountId: "a" });
  });

  it("when it's time, tries the most urgent first", async () => {
    google.respond(SEND, OVER);
    await queue("group-email");
    await queue("password-reset-email");
    await deliver();
    later(15);
    const before = asked();
    await deliver();
    expect(asked()).toBe(before + 1);
    const { raw } = JSON.parse(calls().at(-1)!.body!) as { raw: string };
    expect(Buffer.from(raw, "base64url").toString()).toContain(
      "password-reset-email@example.test",
    );
  });

  it("keeps what Gmail answered once for each limit, with nobody's address", async () => {
    google.respond(
      SEND,
      refusal(429, `${SENDING} for pat@example.test`, undefined, {
        status: "RESOURCE_EXHAUSTED",
      }),
    );
    await queue("group-email");
    await deliver();
    later(15);
    await deliver();
    const answers = () =>
      reported.mock.calls.filter(([, o]) => o?.properties?.answer);
    const kept = answers();
    expect(kept).toHaveLength(1);
    const { properties } = kept[0]![1];
    expect(properties.limit).toBe("sending");
    expect(properties.answer).toContain("RESOURCE_EXHAUSTED");
    expect(properties.answer).toContain("(Mail sending)");
    expect(properties.answer).not.toContain("@");

    google.respond(
      SEND,
      refusal(403, "Daily Limit Exceeded", "dailyLimitExceeded"),
    );
    later(45);
    await deliver();
    expect(answers().at(-1)![1].properties.limit).toBe("project");
    expect((await emailLimit(t.db))!.kind).toBe("project");
  });
});
