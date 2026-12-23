import { randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { maxDuration as deliverLimit } from "@/app/api/jobs/deliver/route.ts";
import { maxDuration as sweepLimit } from "@/app/api/jobs/sweep/route.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  chapterSettings,
  emailSends,
  events,
  eventSignUps,
  featureSwitches,
  groupEmails,
  members,
  outbox,
} from "@/server/db/schema.ts";
import { EMAIL_BATCH_SIZE, queueInBatches } from "@/server/email/batches.ts";
import {
  EVENT_CANCELLED_KIND,
  sendEventCancelledEmails,
} from "@/server/email/event-cancelled.ts";
import {
  GROUP_EMAIL_KIND,
  groupEmailHandlers,
} from "@/server/email/group-email.ts";
import { sendEmails } from "@/server/email/send.ts";
import {
  WEEKLY_EVENTS_KIND,
  weeklyEventsHandlers,
} from "@/server/email/weekly-events.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { GoogleUnavailable, type GoogleDeps } from "@/server/google/client.ts";
import { saveGoogleConnection } from "@/server/google/tokens.ts";
import { groupEmailKey } from "@/server/group-email.ts";
import { handlers as realHandlers } from "@/server/jobs/handlers.ts";
import {
  DELIVERY_MAX_ATTEMPTS,
  processOutbox,
  queueSideEffect,
  ROUTE_LIMIT_MS,
  type Handlers,
} from "@/server/jobs/outbox.ts";
import { inOrder, PRIORITY_KINDS } from "@/server/jobs/priority.ts";
import { handleDeliver, handleSweep } from "@/server/jobs/routes.ts";
import { createNotificationEmailHandler } from "@/server/notifications/email.ts";
import { sendNotification } from "@/server/notifications/send.ts";
import { createFakeQstash, qstashRequest } from "../acceptance/fake-qstash.ts";
import { createTestDb } from "../support/db.ts";

// Emails to many people: sent at a pace Gmail allows, in deliveries that end
// before Vercel stops them, and all of them sent once even when one is cut off.

const START = new Date("2027-01-04T02:00:00Z"); // Sunday, 6:00 PM in Los Angeles
const SEND = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
const DELIVER = "/api/jobs/deliver";
const SECOND = 1000;

let t: Awaited<ReturnType<typeof createTestDb>>;
let env: Record<string, string>;
/** Every email Gmail took, and when. */
let sent: { to: string; at: number }[];
/** What Gmail does with the next email instead of taking it. */
let gmail: null | (() => Response | Promise<Response>);

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  t = await createTestDb();
  pinClock(START);
  env = {
    GOOGLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    GOOGLE_INTERNAL_CLIENT_ID: "id",
    GOOGLE_INTERNAL_CLIENT_SECRET: "secret",
  };
  sent = [];
  gmail = null;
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
  await t.db.insert(chapterSettings).values([
    { name: "sendingEmail", value: "notifications@example.test" },
    { name: "timeZone", value: "America/Los_Angeles" },
  ]);
  await t.db.insert(featureSwitches).values([
    { name: "events", state: "everyone" },
    { name: "notifications", state: "everyone" },
  ]);
  clearSwitchCache();
});
afterEach(async () => {
  unpinClock();
  clearSwitchCache();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await t.close();
});

const pass = (ms: number) => pinClock(new Date(now().getTime() + ms));

/** Gmail with its own time to answer, and the pace kept as in production. */
function google(): GoogleDeps {
  return {
    env,
    paced: true,
    sleep: async (ms) => pass(ms),
    errors: { captureException: () => {} } as unknown as GoogleDeps["errors"],
    fetch: (async (url: string, init?: RequestInit) => {
      if (url !== SEND) {
        return Response.json({ access_token: "a", expires_in: 3599 });
      }
      pass(700);
      if (gmail) return gmail();
      const { raw } = JSON.parse(init!.body as string) as { raw: string };
      const message = Buffer.from(raw, "base64url").toString("utf8");
      sent.push({
        to: /^To: .*?<?([^\s<>]+@[^\s<>]+?)>?\r?$/m.exec(message)![1]!,
        at: now().getTime(),
      });
      return Response.json({ id: randomUUID() });
    }) as typeof fetch,
  };
}

async function people(count: number, joined = true) {
  const made: string[] = [];
  for (let i = 0; i < count; i++) {
    const email = `${joined ? "m" : "waiting"}${i}@example.test`;
    const accountId = joined ? `${email}-account` : null;
    if (accountId) {
      await t.db.insert(accounts).values({ id: accountId, name: "M", email });
    }
    const [m] = await t.db
      .insert(members)
      .values({ firstName: "Mia", lastName: `Lee${i}`, email, accountId })
      .returning({ id: members.id });
    made.push(m!.id);
  }
  return made;
}

async function groupEmail(memberIds: string[]) {
  const id = randomUUID();
  await t.db.insert(groupEmails).values({
    id,
    sentByMemberId: memberIds[0]!,
    subject: "Hello",
    body: "<p>Hi</p>",
    recipientCount: memberIds.length,
    skippedBounced: 0,
  });
  return {
    id,
    batches: () =>
      queueInBatches(
        t.db,
        { key: groupEmailKey(id), kind: GROUP_EMAIL_KIND, payload: { id } },
        memberIds,
      ),
    /** One row for everyone, as they were queued before batches. */
    oneRow: () =>
      queueSideEffect(t.db, {
        key: groupEmailKey(id),
        kind: GROUP_EMAIL_KIND,
        payload: { id, memberIds },
      }),
  };
}

/** Plays QStash: makes each call HQ asked for, at its time, until none is left. */
async function playQstash(
  handlers: Handlers,
  qstash: ReturnType<typeof createFakeQstash>,
) {
  const runs: number[] = [];
  const seen = new Set<string>();
  let next = 0;
  while (next < qstash.published.length) {
    const call = qstash.published[next++]!;
    if (call.deduplicationId && seen.has(call.deduplicationId)) continue;
    if (call.deduplicationId) seen.add(call.deduplicationId);
    pass(call.delaySeconds * SECOND);
    const from = now().getTime();
    const answer = await handleDeliver(qstashRequest(DELIVER), {
      db: t.db,
      qstash,
      handlers,
    });
    expect(answer.status).toBe(200);
    runs.push(now().getTime() - from);
    expect(runs.length).toBeLessThan(30);
  }
  return runs;
}

const pendingRows = () => t.db.$count(outbox, eq(outbox.attempts, 0));

const everyoneOnce = (count: number) => {
  expect(sent).toHaveLength(count);
  expect(new Set(sent.map((s) => s.to)).size).toBe(count);
};

const mostInAMinute = () =>
  Math.max(
    ...sent.map(
      ({ at }) => sent.filter((s) => s.at >= at && s.at < at + 60_000).length,
    ),
  );

describe("a delivery's time", () => {
  it("is what both routes ask Vercel for", () => {
    expect(deliverLimit * SECOND).toBe(ROUTE_LIMIT_MS);
    expect(sweepLimit * SECOND).toBe(ROUTE_LIMIT_MS);
  });

  it.each(["batches", "oneRow"] as const)(
    "emails 320 people once each across deliveries that all end in time (%s)",
    async (queued) => {
      const email = await groupEmail(await people(320));
      await email[queued]();
      const qstash = createFakeQstash();
      await qstash.publish({ url: DELIVER, body: {} });
      const runs = await playQstash(
        groupEmailHandlers({ google: google() }),
        qstash,
      );

      everyoneOnce(320);
      expect(runs.length).toBeGreaterThan(1);
      expect(Math.max(...runs)).toBeLessThan(ROUTE_LIMIT_MS);
      expect(mostInAMinute()).toBeLessThanOrEqual(55);
      const left = await t.db.select().from(outbox);
      expect(left.every((r) => r.doneAt && r.attempts === 0)).toBe(true);
    },
    60_000,
  );

  it("records nobody as emailed whose turn didn't come before the time ran out", async () => {
    const email = await groupEmail(await people(200));
    await email.batches();
    await processOutbox(t.db, groupEmailHandlers({ google: google() }), {
      limitMs: 60 * SECOND,
    });
    expect(sent.length).toBeGreaterThan(0);
    expect(await t.db.$count(emailSends)).toBe(sent.length);
  }, 60_000);

  it("leaves the sweep time for its daily tasks, and asks for the rest", async () => {
    const email = await groupEmail(await people(200));
    await email.batches();
    const qstash = createFakeQstash();
    let tasksAt = 0;
    const answer = await handleSweep(qstashRequest("/api/jobs/sweep"), {
      db: t.db,
      qstash,
      handlers: groupEmailHandlers({ google: google() }),
      tasks: [async () => void (tasksAt = now().getTime() - START.getTime())],
    });
    expect(answer.status).toBe(200);
    expect(tasksAt).toBeGreaterThan(0);
    expect(tasksAt).toBeLessThan(ROUTE_LIMIT_MS / 2);
    expect(qstash.published).toHaveLength(1);

    await playQstash(groupEmailHandlers({ google: google() }), qstash);
    everyoneOnce(200);
  }, 60_000);
});

describe("a delivery that's cut off", () => {
  it.each(["batches", "oneRow"] as const)(
    "is finished by the retry and one more after its hold ends (%s)",
    async (queued) => {
      const email = await groupEmail(await people(60));
      await email[queued]();
      const handlers = groupEmailHandlers({ google: google() });
      const qstash = createFakeQstash();
      const deps = { db: t.db, qstash, handlers };

      // Vercel stops it while Gmail has the 11th email: nothing after runs.
      let stopped!: () => void;
      const died = new Promise<void>((resolve) => (stopped = resolve));
      const take = gmail;
      const count = google();
      const cutOff: GoogleDeps = {
        ...count,
        fetch: ((url: string, init?: RequestInit) => {
          if (url === SEND && sent.length === 10) {
            stopped();
            return new Promise<Response>(() => {});
          }
          return count.fetch!(url, init);
        }) as typeof fetch,
      };
      void handleDeliver(qstashRequest(DELIVER), {
        ...deps,
        handlers: groupEmailHandlers({ google: cutOff }),
      });
      await died;
      gmail = take;
      expect(sent).toHaveLength(10);

      // QStash calls again 12 seconds after the function's limit.
      pinClock(new Date(START.getTime() + ROUTE_LIMIT_MS + 12 * SECOND));
      const retry = await handleDeliver(qstashRequest(DELIVER), deps);
      expect(retry.status).toBe(200);
      const later = qstash.published.at(-1)!;
      expect(later.delaySeconds).toBeGreaterThan(0);
      const [held] = await t.db
        .select({ until: outbox.claimedUntil })
        .from(outbox)
        .where(eq(outbox.key, groupEmailKey(email.id)));

      const before = now().getTime() + later.delaySeconds * SECOND;
      expect(before).toBeGreaterThan(held!.until!.getTime());
      await playQstash(handlers, qstash);
      everyoneOnce(60);
      const [row] = await t.db
        .select()
        .from(outbox)
        .where(eq(outbox.key, groupEmailKey(email.id)));
      expect(row!.doneAt).not.toBeNull();
      // The one that died counts as a try.
      expect(row!.attempts).toBe(1);
    },
    60_000,
  );

  it("answers 500 when QStash can't be asked to come back, so it calls again", async () => {
    await queueSideEffect(t.db, { key: "k", kind: "slow", payload: {} });
    await t.db
      .update(outbox)
      .set({ claimedUntil: new Date(START.getTime() + 60 * SECOND) });
    const answer = await handleDeliver(qstashRequest(DELIVER), {
      db: t.db,
      qstash: {
        ...createFakeQstash(),
        publish: async () => {
          throw new Error("QStash is down");
        },
      },
      handlers: {},
    });
    expect(answer.status).toBe(500);
  });

  it("asks for one more before QStash's last try, and not before the others", async () => {
    const qstash = createFakeQstash();
    const deps = { db: t.db, qstash, handlers: {} };
    const tried = (times: number) => {
      const request = qstashRequest(DELIVER);
      request.headers.set("upstash-retried", String(times));
      return request;
    };
    await handleDeliver(tried(0), deps);
    await handleDeliver(tried(2), deps);
    expect(qstash.published).toEqual([]);
    await handleDeliver(tried(3), deps);
    expect(qstash.published).toHaveLength(1);
    expect(qstash.published[0]!.delaySeconds * SECOND).toBeGreaterThan(
      2 * ROUTE_LIMIT_MS,
    );
  });

  it("leaves a row that stops every delivery to the daily sweep", async () => {
    await queueSideEffect(t.db, { key: "k", kind: "hangs", payload: {} });
    let tries = 0;
    for (let i = 0; i < DELIVERY_MAX_ATTEMPTS + 2; i++) {
      const started = new Promise<void>((resolve) => {
        void processOutbox(
          t.db,
          {
            hangs: () => {
              tries++;
              resolve();
              return new Promise(() => {});
            },
          },
          { maxAttempts: DELIVERY_MAX_ATTEMPTS },
        ).then(() => resolve());
      });
      await started;
      pass(2 * ROUTE_LIMIT_MS);
    }
    // The first try isn't a repeat of one that died.
    expect(tries).toBe(DELIVERY_MAX_ATTEMPTS + 1);
  });
});

describe("the pace", () => {
  const one = (kind: string, address = `${randomUUID()}@example.test`) =>
    sendEmails(
      {
        db: t.db,
        jobKey: randomUUID(),
        emails: [{ kind, to: { address }, subject: "S", text: "t", html: "h" }],
      },
      google(),
    );
  const waited = async (kind: string) => {
    const from = now().getTime();
    await one(kind);
    return now().getTime() - from - 700;
  };

  it("lets a password reset and an invitation go ahead of emails to everyone", async () => {
    for (let i = 0; i < 5; i++) await one("group-email");
    // Behind others, one waits; someone waiting at a screen doesn't.
    expect(await waited("group-email")).toBeGreaterThan(0);
    expect(await waited("password-reset-email")).toBe(0);
    expect(await waited("invite-email")).toBe(0);
  });

  it("keeps other emails back while invitations go out, and a password reset ahead of both", async () => {
    for (let i = 0; i < 30; i++) await one("invite-email");
    expect(await waited("password-reset-email")).toBe(0);
    expect(await waited("group-email")).toBeGreaterThan(2000);
  });

  it("stays under 60 a minute with every kind at once", async () => {
    for (let i = 0; i < 120; i++) {
      await one(
        ["password-reset-email", "invite-email", "group-email"][i % 3]!,
      );
    }
    expect(mostInAMinute()).toBeLessThanOrEqual(55);
  });

  it.each([
    [429, undefined],
    [403, "rateLimitExceeded"],
    [403, "userRateLimitExceeded"],
  ])(
    "waits and tries again when Gmail says too fast (%i %s)",
    async (status, reason) => {
      let refusals = 0;
      gmail = () => {
        refusals++;
        if (refusals === 2) gmail = null;
        return Response.json(
          { error: { message: "Slow down", errors: [{ reason }] } },
          { status },
        );
      };
      await one("group-email", "pat@example.test");
      expect(refusals).toBe(2);
      expect(sent.map((s) => s.to)).toEqual(["pat@example.test"]);

      gmail = () =>
        Response.json({ error: { errors: [{ reason }] } }, { status });
      await expect(one("group-email")).rejects.toBeInstanceOf(
        GoogleUnavailable,
      );
    },
  );

  it("still gives up at once on a 403 about anything else", async () => {
    let asked = 0;
    gmail = () => {
      asked++;
      return Response.json(
        { error: { errors: [{ reason: "insufficientPermissions" }] } },
        { status: 403 },
      );
    };
    await expect(one("group-email")).rejects.toThrow("Google answered 403.");
    expect(asked).toBe(1);
  });
});

describe("what goes first", () => {
  it("is what someone waits for, then quick work, invitations and emails to many", () => {
    const row = (kind: string, leftToSweep = false) => ({ kind, leftToSweep });
    expect(
      inOrder([
        row("group-email"),
        row("notification-email"),
        row("invite-email-batch"),
        row("push"),
        row("password-reset-email"),
        row("weekly-events", true),
      ]).map((r) => r.kind),
    ).toEqual([
      "weekly-events",
      "password-reset-email",
      "push",
      "invite-email-batch",
      "group-email",
      "notification-email",
    ]);
  });

  it("names only kinds HQ has", () => {
    expect(PRIORITY_KINDS.filter((k) => !(k in realHandlers))).toEqual([]);
  });
});

describe("someone who hasn't accepted their invitation", () => {
  async function eventWith(memberIds: string[], cancelled = false) {
    const startsAt = new Date(START.getTime() + 2 * 24 * 3600 * SECOND);
    const [event] = await t.db
      .insert(events)
      .values({
        title: "Trivia night",
        startsAt,
        endsAt: new Date(startsAt.getTime() + 3600 * SECOND),
        cancelledAt: cancelled ? START : null,
      })
      .returning();
    if (memberIds.length) {
      await t.db
        .insert(eventSignUps)
        .values(
          memberIds.map((memberId) => ({ eventId: event!.id, memberId })),
        );
    }
    return event!.id;
  }

  it("gets no Sunday email, and the others each get one across batches", async () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "s".repeat(32));
    await people(EMAIL_BATCH_SIZE * 2 + 5);
    await people(3, false);
    await eventWith([]);
    await queueSideEffect(t.db, {
      key: "job:weekly",
      kind: WEEKLY_EVENTS_KIND,
      payload: { sendAt: START.toISOString() },
    });
    const handlers = weeklyEventsHandlers({ google: google() });
    await processOutbox(t.db, handlers);
    // The Sunday's own job makes the batches and emails nobody.
    expect(sent).toEqual([]);
    expect(await pendingRows()).toBe(4);
    await processOutbox(t.db, handlers);
    everyoneOnce(EMAIL_BATCH_SIZE * 2 + 5);
    expect(sent.some((s) => s.to.startsWith("waiting"))).toBe(false);
  }, 60_000);

  it("gets no notice by email, and finds it in HQ later", async () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "s".repeat(32));
    const [joined] = await people(1);
    const [waiting] = await people(1, false);
    for (const memberId of [joined!, waiting!]) {
      const made = await sendNotification(t.db, {
        key: `dues:${memberId}`,
        memberId,
        category: "money",
        kind: "dues",
        icon: "wallet",
        text: [{ text: "Dues are due Friday." }],
        href: "/owe",
        email: { subject: "Dues are due Friday" },
      });
      expect(made.created).toBe(true);
    }
    await processOutbox(t.db, {
      "notification-email": createNotificationEmailHandler(google()),
    });
    expect(sent.map((s) => s.to)).toEqual(["m0@example.test"]);
  });

  it("isn't emailed when an event they're signed up for is cancelled", async () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "s".repeat(32));
    const ids = [...(await people(1)), ...(await people(1, false))];
    const eventId = await eventWith(ids, true);
    await queueSideEffect(t.db, {
      key: "cancelled",
      kind: EVENT_CANCELLED_KIND,
      payload: { eventIds: [eventId] },
    });
    const deps = google();
    await processOutbox(t.db, {
      [EVENT_CANCELLED_KIND]: sendEventCancelledEmails((input) =>
        sendEmails(input, deps),
      ),
    });
    expect(sent.map((s) => s.to)).toEqual(["m0@example.test"]);
  });

  it("still gets an email an officer chose to send them", async () => {
    const email = await groupEmail(await people(2, false));
    await email.batches();
    await processOutbox(t.db, groupEmailHandlers({ google: google() }));
    everyoneOnce(2);
  });
});
