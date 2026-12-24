import { randomBytes, randomUUID } from "node:crypto";
import { eq, isNotNull, isNull } from "drizzle-orm";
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
  googleConnections,
  groupEmails,
  invitations,
  members,
  outbox,
  rateLimits,
  scheduledJob,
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
import { openInvitations, sendInvitationBatch } from "@/server/email/invite.ts";
import { takesTurns } from "@/server/email/pace.ts";
import { OverDailyLimit, sendEmails } from "@/server/email/send.ts";
import {
  WEEKLY_EVENTS_KIND,
  weeklyEventsHandlers,
} from "@/server/email/weekly-events.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { GoogleStopped, type GoogleDeps } from "@/server/google/client.ts";
import { saveGoogleConnection } from "@/server/google/tokens.ts";
import { groupEmailKey } from "@/server/group-email.ts";
import {
  bookHeldInvitations,
  INVITATIONS_OPEN_KIND,
  INVITE_BATCH_KIND,
  INVITE_BATCH_SIZE,
  invitationExpiry,
  listInvitations,
  moveHeldInvitations,
  newInvitationToken,
} from "@/server/invitations.ts";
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
import invitationWork from "@/server/jobs/work/invitations.ts";
import { createNotificationEmailHandler } from "@/server/notifications/email.ts";
import {
  EVENT_CHANGED_KIND,
  sendEventChangedNotices,
} from "@/server/notifications/event-changed.ts";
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
  await connect();
  await saveAddress();
  await t.db
    .insert(chapterSettings)
    .values({ name: "timeZone", value: "America/Los_Angeles" });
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

const connect = () =>
  saveGoogleConnection(
    t.db,
    {
      account: "sending",
      email: "notifications@example.test",
      refreshToken: "r",
      scopes: [],
    },
    env,
  );

const saveAddress = () =>
  t.db
    .insert(chapterSettings)
    .values({ name: "sendingEmail", value: "notifications@example.test" });

/** As a chapter that hasn't set the sending account up yet. */
async function neverSetUp() {
  await t.db.delete(googleConnections);
  await t.db
    .delete(chapterSettings)
    .where(eq(chapterSettings.name, "sendingEmail"));
}

const pass = (ms: number) => pinClock(new Date(now().getTime() + ms));

/** Gmail with its own time to answer. A wait moves the clock and takes no time. */
function google(): GoogleDeps {
  return {
    env,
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

/** A group email's own work, and the look at the mailbox each email books. */
const groupEmailWork = (deps = google()): Handlers => ({
  ...groupEmailHandlers({ google: deps }),
  "bounce-check": async () => {},
});

/** Whether QStash was asked for a delivery itself, not for a job at its slot. */
const isDelivery = ({ body }: { body: unknown }) =>
  !(body as { job?: string }).job;

/** Plays QStash: makes the calls HQ asked for, soonest first, until none is left. */
async function playQstash(
  handlers: Handlers,
  qstash: ReturnType<typeof createFakeQstash>,
) {
  const runs: number[] = [];
  const seen = new Set<string>();
  const waiting: number[] = [];
  let read = 0;
  for (;;) {
    for (const call of qstash.published.slice(read)) {
      const id = call.deduplicationId;
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      waiting.push(now().getTime() + call.delaySeconds * SECOND);
    }
    read = qstash.published.length;
    const next = waiting.sort((a, b) => a - b).shift();
    if (next === undefined) break;
    const from = Math.max(now().getTime(), next);
    pinClock(new Date(from));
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
      const runs = await playQstash(groupEmailWork(), qstash);

      everyoneOnce(320);
      // The last one is only for the look at the mailbox.
      expect(runs.length).toBeGreaterThan(2);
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
      handlers: groupEmailWork(),
      tasks: [async () => void (tasksAt = now().getTime() - START.getTime())],
    });
    expect(answer.status).toBe(200);
    expect(tasksAt).toBeGreaterThan(0);
    expect(tasksAt).toBeLessThan(ROUTE_LIMIT_MS / 2);
    expect(qstash.published).toHaveLength(1);

    await playQstash(groupEmailWork(), qstash);
    everyoneOnce(200);
  }, 60_000);
});

describe("a delivery that's cut off", () => {
  it.each(["batches", "oneRow"] as const)(
    "is finished by the retry and one more after its hold ends (%s)",
    async (queued) => {
      const email = await groupEmail(await people(60));
      await email[queued]();
      const handlers = groupEmailWork();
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
        handlers: groupEmailWork(cutOff),
      });
      await died;
      gmail = take;
      expect(sent).toHaveLength(10);

      // QStash calls again 12 seconds after the function's limit.
      pinClock(new Date(START.getTime() + ROUTE_LIMIT_MS + 12 * SECOND));
      const retry = await handleDeliver(qstashRequest(DELIVER), deps);
      expect(retry.status).toBe(200);
      const later = qstash.published.filter(isDelivery).at(-1)!;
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
      .values(memberIds.map((memberId) => ({ eventId: event!.id, memberId })));
  }
  return event!.id;
}

/** An import's invitations for `count` people, due at `due`. */
async function invited(count: number, due: Date) {
  const ids = await people(count, false);
  const links = ids.map((memberId) => ({ memberId, ...newInvitationToken() }));
  const made = await t.db
    .insert(invitations)
    .values(
      links.map(({ memberId, tokenHash }) => ({
        memberId,
        tokenHash,
        sentAt: due,
        expiresAt: invitationExpiry(due),
      })),
    )
    .returning({ id: invitations.id });
  for (let n = 0; n * INVITE_BATCH_SIZE < count; n++) {
    const from = n * INVITE_BATCH_SIZE;
    await queueSideEffect(t.db, {
      key: `${INVITE_BATCH_KIND}:import:${n}`,
      kind: INVITE_BATCH_KIND,
      payload: {
        batchId: `import:${n}`,
        invitations: made
          .slice(from, from + INVITE_BATCH_SIZE)
          .map(({ id }, i) => ({
            invitationId: id,
            sendId: randomUUID(),
            token: links[from + i]!.token,
          })),
      },
    });
  }
}

const inviting = (): Handlers => {
  const deps = google();
  return {
    [INVITE_BATCH_KIND]: sendInvitationBatch((input) =>
      sendEmails(input, deps),
    ),
    [INVITATIONS_OPEN_KIND]: openInvitations(async (ms) => pass(ms)),
    "bounce-check": async () => {},
  };
};

describe("a sending account that isn't ready", () => {
  it("keeps 600 invitations without using their tries, then sends them all the day it's connected", async () => {
    await neverSetUp();
    await invited(600, START);
    const qstash = createFakeQstash();
    const handlers = inviting();
    const deps = { db: t.db, qstash, handlers };
    const deliver = () => handleDeliver(qstashRequest(DELIVER), deps);
    const sweep = () =>
      handleSweep(qstashRequest("/api/jobs/sweep"), { ...deps, tasks: [] });

    // Without an address, then with one and still no connection.
    for (let i = 0; i < DELIVERY_MAX_ATTEMPTS + 1; i++) {
      expect((await deliver()).status).toBe(200);
    }
    await saveAddress();
    for (let i = 0; i < DELIVERY_MAX_ATTEMPTS + 1; i++) {
      expect((await deliver()).status).toBe(200);
    }
    expect((await sweep()).status).toBe(200);
    expect(sent).toEqual([]);
    expect(await t.db.$count(emailSends)).toBe(0);
    expect(qstash.published).toEqual([]);
    expect((await t.db.select().from(outbox)).every((r) => !r.attempts)).toBe(
      true,
    );

    await connect();
    const connectedAt = now().getTime();
    await qstash.publish({ url: DELIVER, body: {} });
    await playQstash(handlers, qstash);
    everyoneOnce(600);
    expect(sent.at(-1)!.at - connectedAt).toBeLessThan(20 * 60 * SECOND);
  }, 120_000);

  it("does nothing, quickly and once, with 200 rows waiting for a connection", async () => {
    await t.db.delete(googleConnections);
    const ids = await people(200);
    for (const [i, memberId] of ids.entries()) {
      const email = await groupEmail([memberId]);
      await queueSideEffect(t.db, {
        key: `one:${i}`,
        kind: GROUP_EMAIL_KIND,
        payload: { id: email.id, memberIds: [memberId] },
      });
    }
    const qstash = createFakeQstash();
    const answer = await handleDeliver(qstashRequest(DELIVER), {
      db: t.db,
      qstash,
      handlers: groupEmailHandlers({ google: google() }),
    });
    expect(answer.status).toBe(200);
    // No turn waited for, nobody recorded and no other delivery asked for.
    expect(now()).toEqual(START);
    expect(await t.db.$count(emailSends)).toBe(0);
    expect(qstash.published).toEqual([]);
    const rows = await t.db.select().from(outbox);
    expect(rows.every((r) => r.attempts === 0 && !r.claimedUntil)).toBe(true);
  }, 60_000);

  it("records nobody when Google ends the connection at their email", async () => {
    const deps = google();
    const ended: GoogleDeps = {
      ...deps,
      fetch: (async () =>
        Response.json(
          { error: "invalid_grant" },
          { status: 400 },
        )) as typeof fetch,
    };
    const email = await groupEmail(await people(1));
    await email.batches();
    expect(
      await processOutbox(t.db, groupEmailHandlers({ google: ended })),
    ).toMatchObject({ processed: 0, failed: 0 });
    expect(await t.db.$count(emailSends)).toBe(0);
  });

  it("sends the rest the same day when the sweep picks up what an outage left to it", async () => {
    await invited(600, START);
    await t.db.update(outbox).set({ attempts: DELIVERY_MAX_ATTEMPTS });
    const qstash = createFakeQstash();
    const handlers = inviting();
    await handleSweep(qstashRequest("/api/jobs/sweep"), {
      db: t.db,
      qstash,
      handlers,
      tasks: [],
    });
    expect(sent.length).toBeLessThan(600);
    await playQstash(handlers, qstash);
    everyoneOnce(600);
    expect(sent.at(-1)!.at - START.getTime()).toBeLessThan(20 * 60 * SECOND);
  }, 120_000);

  it("doesn't ask for another delivery when a whole one got nothing done", async () => {
    for (let i = 0; i < 30; i++) {
      await queueSideEffect(t.db, { key: `k${i}`, kind: "slow", payload: {} });
    }
    const qstash = createFakeQstash();
    const answer = await handleDeliver(qstashRequest(DELIVER), {
      db: t.db,
      qstash,
      handlers: {
        slow: async () => {
          pass(15 * SECOND);
          throw new Error("Google is down");
        },
      },
    });
    // QStash's own retries still come, further and further apart.
    expect(answer.status).toBe(500);
    expect(qstash.published).toEqual([]);
  });
});

describe("an email Gmail won't take", () => {
  /** Refuses the emails to these addresses, with this answer. */
  const refusing = (
    to: string[],
    status: number,
    error: object,
  ): GoogleDeps => {
    const deps = google();
    return {
      ...deps,
      fetch: (async (url: string, init?: RequestInit) => {
        if (url === SEND) {
          const { raw } = JSON.parse(init!.body as string) as { raw: string };
          const message = Buffer.from(raw, "base64url").toString("utf8");
          if (to.some((address) => message.includes(address))) {
            return Response.json({ error }, { status });
          }
        }
        return deps.fetch!(url, init);
      }) as typeof fetch,
    };
  };
  // Gmail's words when it can't use an address, and when HQ built the email
  // wrong: they're the same, so neither says anything about the address.
  const refusal = {
    message: "Recipient address required",
    errors: [{ reason: "invalidArgument" }],
  };
  const EVERYONE = [""];
  const ONE = "waiting3@example.test";
  const batches = (deps: GoogleDeps): Handlers => ({
    [INVITE_BATCH_KIND]: sendInvitationBatch((input) =>
      sendEmails(input, deps),
    ),
    "bounce-check": async () => {},
  });
  const nobodyMarked = async () =>
    expect(await t.db.$count(members, isNotNull(members.emailBouncedAt))).toBe(
      0,
    );
  /** An email of this kind that Gmail took this many minutes ago. */
  const taken = (kind: string, minutes: number) =>
    t.db.insert(emailSends).values({
      jobKey: "earlier",
      address: "earlier@example.test",
      kind,
      sentAt: new Date(now().getTime() - minutes * 60 * SECOND),
    });
  const states = async () => {
    const list = await listInvitations(t.db);
    return (state: string) => list.filter((i) => i.state === state);
  };

  it("goes to nobody and marks nobody when every email is at fault, and all 600 go once it's fixed", async () => {
    await invited(600, START);
    const broken = batches(refusing(EVERYONE, 400, refusal));
    const qstash = createFakeQstash();
    const deps = { db: t.db, qstash };
    for (let i = 0; i < DELIVERY_MAX_ATTEMPTS + 1; i++) {
      await handleDeliver(qstashRequest(DELIVER), {
        ...deps,
        handlers: broken,
      });
    }
    const sweep = (handlers: Handlers) =>
      handleSweep(qstashRequest("/api/jobs/sweep"), {
        ...deps,
        handlers,
        tasks: [],
      });
    await sweep(broken);
    expect(sent).toEqual([]);
    await nobodyMarked();
    expect((await states())("going-out")).toHaveLength(600);
    expect(await t.db.$count(emailSends)).toBe(0);

    const fixedAt = now().getTime();
    const working = inviting();
    await sweep(working);
    await playQstash(working, qstash);
    everyoneOnce(600);
    expect(sent.at(-1)!.at - fixedAt).toBeLessThan(20 * 60 * SECOND);
  }, 180_000);

  it("stops a batch after three refusals when none has gone out", async () => {
    let asked = 0;
    const deps = refusing(EVERYONE, 400, refusal);
    const counting: GoogleDeps = {
      ...deps,
      fetch: (async (url: string, init?: RequestInit) => {
        if (url === SEND) asked++;
        return deps.fetch!(url, init);
      }) as typeof fetch,
    };
    await invited(25, START);
    await processOutbox(t.db, batches(counting));
    expect(asked).toBe(3);

    asked = 0;
    await t.db.delete(outbox);
    await (await groupEmail(await people(25))).batches();
    await processOutbox(t.db, groupEmailHandlers({ google: counting }));
    expect(asked).toBe(3);
  });

  it("leaves the other 24 sent and nobody marked, then shows as not sent when its tries are used up", async () => {
    await invited(25, START);
    const handlers = batches(refusing([ONE], 400, refusal));
    for (let tries = 1; tries < DELIVERY_MAX_ATTEMPTS; tries++) {
      expect(await processOutbox(t.db, handlers)).toMatchObject({ failed: 1 });
      everyoneOnce(24);
      expect((await states())("not-sent")).toEqual([]);
    }
    expect(await processOutbox(t.db, handlers)).toMatchObject({
      processed: 1,
      failed: 0,
    });
    everyoneOnce(24);
    await nobodyMarked();
    expect((await states())("not-sent").map((i) => i.email)).toEqual([ONE]);
    // It reached nobody, so correcting the address tells the old one nothing.
    expect(await t.db.$count(emailSends, eq(emailSends.address, ONE))).toBe(0);
  });

  it("isn't held up by three people Gmail always refuses at the start of a batch", async () => {
    const first = ["waiting0@", "waiting1@", "waiting2@"];
    await invited(25, START);
    const handlers = batches(refusing(first, 400, refusal));
    // Another batch's invitation just went out.
    await taken("invite-email", 5);
    await processOutbox(t.db, handlers);
    everyoneOnce(22);
    for (let tries = 1; tries < DELIVERY_MAX_ATTEMPTS; tries++) {
      await processOutbox(t.db, handlers);
    }
    everyoneOnce(22);
    // Three could be a fault of HQ's, so none of them is given up on.
    expect((await states())("waiting")).toHaveLength(22);
    expect((await states())("going-out")).toHaveLength(3);
    await nobodyMarked();
  });

  it.each([
    ["another kind just went out", "password-reset-email", 1],
    ["the last invitation went out a while ago", "invite-email", 11],
  ])("stops the batch and marks nobody when %s", async (_what, kind, ago) => {
    await invited(25, START);
    await taken(kind, ago);
    const broken = batches(refusing(EVERYONE, 400, refusal));
    for (let tries = 0; tries <= DELIVERY_MAX_ATTEMPTS; tries++) {
      expect(await processOutbox(t.db, broken)).toMatchObject({ failed: 1 });
    }
    expect((await states())("going-out")).toHaveLength(25);
    await processOutbox(t.db, batches(google()));
    everyoneOnce(25);
  });

  it("ends a day later for one person whose batch reached the rest", async () => {
    await invited(25, START);
    const handlers = batches(refusing([ONE], 400, refusal));
    for (let tries = 1; tries < DELIVERY_MAX_ATTEMPTS; tries++) {
      await processOutbox(t.db, handlers);
    }
    pass(24 * 3600 * SECOND);
    // The batch ends, and so does the bounce check due since.
    expect(await processOutbox(t.db, handlers)).toMatchObject({ failed: 0 });
    expect(await t.db.$count(outbox, isNull(outbox.doneAt))).toBe(0);
    expect((await states())("not-sent").map((i) => i.email)).toEqual([ONE]);
  });

  it("keeps the rest of a batch when the fault began partway through it", async () => {
    await invited(25, START);
    const deps = google();
    const breaks: GoogleDeps = {
      ...deps,
      fetch: (async (url: string, init?: RequestInit) =>
        url === SEND && sent.length >= 10
          ? Response.json({ error: refusal }, { status: 400 })
          : deps.fetch!(url, init)) as typeof fetch,
    };
    await processOutbox(t.db, batches(breaks));
    pass(3600 * SECOND);
    for (let tries = 0; tries <= DELIVERY_MAX_ATTEMPTS; tries++) {
      await processOutbox(t.db, batches(breaks));
    }
    expect((await states())("not-sent")).toEqual([]);
    await processOutbox(t.db, batches(google()));
    everyoneOnce(25);
  });

  it.each([
    [EVENT_CHANGED_KIND, 0],
    [EVENT_CHANGED_KIND, 15],
    [EVENT_CANCELLED_KIND, 0],
    [EVENT_CANCELLED_KIND, 15],
  ])(
    "keeps the other 80 when a fault begins after 20 were told about an event (%s, %i minutes between tries)",
    async (kind, minutes) => {
      vi.stubEnv("BETTER_AUTH_SECRET", "s".repeat(32));
      const cancelled = kind === EVENT_CANCELLED_KIND;
      const eventId = await eventWith(await people(100), cancelled);
      await queueSideEffect(t.db, {
        key: "event",
        kind,
        payload: cancelled
          ? { eventIds: [eventId] }
          : {
              at: START.toISOString(),
              changes: [{ eventId, time: true, place: false }],
            },
      });
      let asked = 0;
      const deps = google();
      const breaks: GoogleDeps = {
        ...deps,
        fetch: (async (url: string, init?: RequestInit) => {
          if (url !== SEND || sent.length < 20) return deps.fetch!(url, init);
          asked++;
          return Response.json({ error: refusal }, { status: 400 });
        }) as typeof fetch,
      };
      const telling = (google: GoogleDeps): Handlers => {
        const send: typeof sendEmails = (input) => sendEmails(input, google);
        return {
          [EVENT_CANCELLED_KIND]: sendEventCancelledEmails(send),
          [EVENT_CHANGED_KIND]: sendEventChangedNotices(send),
          push: async () => {},
          "bounce-check": async () => {},
        };
      };
      for (let tries = 0; tries <= DELIVERY_MAX_ATTEMPTS; tries++) {
        asked = 0;
        expect(await processOutbox(t.db, telling(breaks))).toMatchObject({
          failed: 1,
        });
        everyoneOnce(20);
        // Once none has gone out for a while, it stops at three.
        if (minutes > 0 && tries > 0) expect(asked).toBe(3);
        pass(minutes * 60 * SECOND);
      }
      await processOutbox(t.db, telling(deps));
      everyoneOnce(100);
    },
    60_000,
  );

  it("isn't given up on at the last try when Gmail has taken nothing lately", async () => {
    await invited(2, START);
    const broken = batches(refusing(EVERYONE, 400, refusal));
    for (let tries = 0; tries <= DELIVERY_MAX_ATTEMPTS; tries++) {
      expect(await processOutbox(t.db, broken)).toMatchObject({ failed: 1 });
    }
    expect((await states())("going-out")).toHaveLength(2);
    await processOutbox(t.db, batches(google()));
    everyoneOnce(2);
  });

  it("goes at a later try when it was only refused for a while", async () => {
    await invited(25, START);
    await processOutbox(t.db, batches(refusing([ONE], 400, refusal)));
    await processOutbox(t.db, batches(google()));
    everyoneOnce(25);
  });

  it("doesn't stop a group email", async () => {
    await (await groupEmail(await people(25, false))).batches();
    expect(
      await processOutbox(
        t.db,
        groupEmailHandlers({ google: refusing([ONE], 400, refusal) }),
      ),
    ).toMatchObject({ failed: 1 });
    everyoneOnce(24);
    await nobodyMarked();
  });

  it("lets a group email and a notice end after the last try", async () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "s".repeat(32));
    await (await groupEmail(await people(25, false))).batches();
    const [memberId] = await people(1);
    await sendNotification(t.db, {
      key: "dues",
      memberId: memberId!,
      category: "money",
      kind: "dues",
      icon: "wallet",
      text: [{ text: "Dues are due Friday." }],
      href: "/owe",
      email: { subject: "Dues are due Friday" },
    });
    const deps = refusing([ONE, "m0@example.test"], 400, refusal);
    const handlers = {
      ...groupEmailHandlers({ google: deps }),
      "notification-email": createNotificationEmailHandler(deps),
    };
    for (let tries = 1; tries < DELIVERY_MAX_ATTEMPTS; tries++) {
      expect(await processOutbox(t.db, handlers)).toMatchObject({ failed: 2 });
    }
    // Someone else's notice goes out as usual.
    await taken("notification", 0);
    expect(await processOutbox(t.db, handlers)).toMatchObject({
      processed: 2,
      failed: 0,
    });
    everyoneOnce(24);
    await nobodyMarked();
  });

  it.each([EVENT_CANCELLED_KIND, EVENT_CHANGED_KIND])(
    "doesn't stop the others hearing about an event (%s)",
    async (kind) => {
      vi.stubEnv("BETTER_AUTH_SECRET", "s".repeat(32));
      const cancelled = kind === EVENT_CANCELLED_KIND;
      const eventId = await eventWith(await people(6), cancelled);
      await queueSideEffect(t.db, {
        key: "event",
        kind,
        payload: cancelled
          ? { eventIds: [eventId] }
          : {
              at: START.toISOString(),
              changes: [{ eventId, time: true, place: false }],
            },
      });
      const deps = refusing(["m3@example.test"], 400, refusal);
      const send: typeof sendEmails = (input) => sendEmails(input, deps);
      expect(
        await processOutbox(t.db, {
          [EVENT_CANCELLED_KIND]: sendEventCancelledEmails(send),
          [EVENT_CHANGED_KIND]: sendEventChangedNotices(send),
          push: async () => {},
        }),
      ).toMatchObject({ failed: 1 });
      everyoneOnce(5);
    },
  );

  it.each([
    // It waits for an admin to connect the account again, so it's no failure.
    ["a permission", 403, "insufficientPermissions", 0],
    ["the sign-in", 401, "authError", 0],
    ["the account", 400, "failedPrecondition", 1],
  ])(
    "stops the batch when it's about %s",
    async (_what, status, reason, failed) => {
      await invited(25, START);
      const deps = refusing([ONE], status, { errors: [{ reason }] });
      expect(await processOutbox(t.db, batches(deps))).toMatchObject({
        failed,
      });
      expect(sent).toHaveLength(3);
      await nobodyMarked();
    },
  );
});

describe("invitations held until HQ opens", () => {
  const OPENS = new Date("2027-01-01T08:00:00Z"); // Midnight in Los Angeles
  const booked = async () =>
    (await t.db.select().from(scheduledJob)).filter(
      (j) => j.kind === INVITATIONS_OPEN_KIND && !j.queuedAt,
    );

  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("BETTER_AUTH_URL", "https://app.example.test");
    pinClock(new Date("2026-12-29T20:00:00Z"));
  });

  it("go out at midnight on a night nothing else happens", async () => {
    await invited(60, OPENS);
    await bookHeldInvitations(t.db);
    await bookHeldInvitations(t.db);
    const [job, ...others] = await booked();
    expect(others).toEqual([]);
    expect(job!.runAt).toEqual(OPENS);

    // QStash's clock is a moment ahead of HQ's.
    pinClock(new Date(OPENS.getTime() - 400));
    const qstash = createFakeQstash();
    const deps = { db: t.db, qstash, handlers: inviting() };
    await handleDeliver(qstashRequest(DELIVER, { job: job!.key }), deps);
    everyoneOnce(60);
    expect(sent[0]!.at).toBeGreaterThanOrEqual(OPENS.getTime());
    expect(sent.at(-1)!.at - OPENS.getTime()).toBeLessThan(2 * 60 * SECOND);
  }, 60_000);

  it("are booked by the daily sweep when nothing had booked them", async () => {
    await invited(3, OPENS);
    expect(await booked()).toEqual([]);
    const { daily } = invitationWork;
    const qstash = createFakeQstash();
    for (const { task } of [...daily, ...daily])
      await task({ db: t.db, qstash });
    expect((await booked()).map((j) => j.runAt)).toEqual([OPENS]);
    // Within 7 days, so QStash has it already, and only once.
    expect(qstash.published).toHaveLength(1);
  });

  it("move with the time zone, with one delivery booked", async () => {
    await invited(3, OPENS);
    await bookHeldInvitations(t.db);
    await t.db
      .update(chapterSettings)
      .set({ value: "America/New_York" })
      .where(eq(chapterSettings.name, "timeZone"));
    await moveHeldInvitations(t.db, OPENS);
    expect((await booked()).map((j) => j.runAt)).toEqual([
      new Date("2027-01-01T05:00:00Z"),
    ]);
  });

  it("have nothing booked once none is held", async () => {
    await invited(1, OPENS);
    await bookHeldInvitations(t.db);
    await t.db.update(invitations).set({ acceptedAt: now() });
    await bookHeldInvitations(t.db);
    expect(await booked()).toEqual([]);
  });
});

it("checks for bounces once a slot, however many emails were sent", async () => {
  const deps = google();
  for (const memberId of await people(20)) {
    const { id } = await groupEmail([memberId]);
    await sendEmails(
      {
        db: t.db,
        jobKey: id,
        emails: [
          {
            kind: "notification",
            to: { address: `${memberId}@example.test` },
            subject: "S",
            text: "t",
            html: "h",
          },
        ],
      },
      deps,
    );
  }
  const checks = (await t.db.select().from(scheduledJob)).filter(
    (j) => j.kind === "bounce-check",
  );
  expect(checks.map((c) => c.runAt)).toEqual([
    new Date(START.getTime() + 45 * 60 * SECOND),
  ]);
});

it("asks once for the rest when several deliveries run out of time together", async () => {
  await (await groupEmail(await people(200))).batches();
  const qstash = createFakeQstash();
  const handlers = groupEmailHandlers({ google: google() });
  await handleDeliver(qstashRequest(DELIVER), { db: t.db, qstash, handlers });
  const [first] = qstash.published;
  expect(first!.deduplicationId).toBe(
    `more-delivery-${Math.floor(now().getTime() / 60_000)}`,
  );
}, 60_000);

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

  it("sends 50 emails at 45 a minute", async () => {
    const deps = google();
    await sendEmails(
      {
        db: t.db,
        jobKey: "fifty",
        emails: Array.from({ length: 50 }, (_, i) => ({
          kind: "group-email",
          to: { address: `fifty${i}@example.test` },
          subject: "S",
          text: "t",
          html: "h",
        })),
      },
      deps,
    );
    everyoneOnce(50);
    expect(mostInAMinute()).toBe(45);
    const took = sent.at(-1)!.at - sent[0]!.at;
    expect(took).toBeGreaterThan(65 * SECOND);
    expect(took).toBeLessThan(67 * SECOND);
  });

  it("ends when a test holds the clock still, without waiting", async () => {
    const { fetch } = google();
    const still: GoogleDeps = {
      env,
      fetch: (async (url: string, init?: RequestInit) => {
        const answer = await fetch!(url, init);
        pinClock(START);
        return answer;
      }) as typeof globalThis.fetch,
    };
    await (await groupEmail(await people(200))).oneRow();
    const qstash = createFakeQstash();
    await handleDeliver(qstashRequest(DELIVER), {
      db: t.db,
      qstash,
      handlers: groupEmailWork(still),
    });
    // Time that never passes isn't taken from the delivery's own.
    everyoneOnce(200);
    expect(qstash.published.filter(isDelivery)).toEqual([]);
  }, 60_000);

  it("starts again when the stored turn is further ahead than any can be", async () => {
    await t.db.insert(rateLimits).values({
      id: "wrong",
      key: "gmail-sending",
      count: 1,
      lastRequest: START.getTime() + 24 * 3600 * SECOND,
    });
    expect(await waited("group-email")).toBe(0);
    expect(await waited("group-email")).toBeLessThan(2 * SECOND);
  });

  it("lets a password reset and an invitation go ahead of emails to everyone", async () => {
    for (let i = 0; i < 5; i++) await one("group-email");
    // Behind others, one waits; someone waiting at a screen doesn't.
    expect(await waited("group-email")).toBeGreaterThan(0);
    expect(await waited("password-reset-email")).toBe(0);
    expect(await waited("invite-email")).toBe(0);
  });

  it.each([
    ["production, with the real Google", { NODE_ENV: "production" }, true],
    [
      "a production build on the fake Google",
      {
        NODE_ENV: "production",
        APP_TEST_PAGES: "1",
        GOOGLE_TEST_URL: "http://localhost:4010",
      },
      false,
    ],
    ["tests, where a wait takes no time", { NODE_ENV: "test" }, true],
  ])("is kept in %s: %o %s", (_where, settings, paced) => {
    expect(takesTurns(settings)).toBe(paced);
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

      // Still too fast after every wait: it's held, with the others.
      gmail = () =>
        Response.json({ error: { errors: [{ reason }] } }, { status });
      await expect(one("group-email")).rejects.toBeInstanceOf(OverDailyLimit);
    },
  );

  it("still gives up at once on a 403 about anything else", async () => {
    let asked = 0;
    gmail = () => {
      asked++;
      return Response.json(
        { error: { errors: [{ reason: "domainPolicy" }] } },
        { status: 403 },
      );
    };
    await expect(one("group-email")).rejects.toBeInstanceOf(GoogleStopped);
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

  it("is the rest before what was refused itself, unless someone waits for it", () => {
    const row = (kind: string, wasRefused = false) => ({
      kind,
      leftToSweep: false,
      wasRefused,
    });
    expect(
      inOrder([
        row("push", true),
        row("group-email"),
        row("two-step-code-email", true),
        row("invite-email"),
      ]).map((r) => r.kind),
    ).toEqual(["two-step-code-email", "invite-email", "group-email", "push"]);
  });

  it("names only kinds HQ has", () => {
    expect(PRIORITY_KINDS.filter((k) => !(k in realHandlers))).toEqual([]);
  });
});

describe("someone who hasn't accepted their invitation", () => {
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
