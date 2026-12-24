// Acceptance tests for HQ while the messages service is paused for its daily
// limit: what HQ has to tell it waits, members still get a token so their
// browser can be told, and a chat started meanwhile isn't lost. There is no
// screen, so these are Vitest tests with PGlite. The service is the stand-in,
// behind a wrapper that answers as a paused service does.
import { randomUUID } from "node:crypto";
import { and, asc, eq, isNull, like } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STATUS_PATH } from "@/lib/messages/contract.ts";
import { checkToken } from "@/lib/messages/sign.ts";
import { createStandIn, STAND_IN_SECRETS } from "@/lib/messages/stand-in.ts";
import { createAccount } from "@/server/accounts.ts";
import { saveSwitchAsSystemAdmin } from "@/server/actions/feature-switches.ts";
import { deleteAccount } from "@/server/actions/members.ts";
import { startChat } from "@/server/actions/messages.ts";
import { createAuth } from "@/server/auth.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import {
  accounts,
  admins,
  chats,
  featureSwitches,
  members,
  outbox,
  scheduledJob,
  signInMethods,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { handlers } from "@/server/jobs/handlers.ts";
import { DELIVERY_MAX_ATTEMPTS, processOutbox } from "@/server/jobs/outbox.ts";
import { POST as postToken } from "@/app/api/messages/token/route";
import { createTestDb } from "../support/db.ts";

// The route finds the database and the sign-in the way the app does; both are
// this test's own.
const app = vi.hoisted(() => ({
  db: undefined as unknown,
  auth: undefined as unknown,
}));
vi.mock("@/server/db/index.ts", () => ({ getDb: () => app.db }));
vi.mock("@/server/session.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/server/session.ts")>();
  return {
    ...real,
    getSignedInTwoStep: (
      headers: Headers,
      auth = app.auth as Parameters<typeof real.getSignedInTwoStep>[1],
    ) => real.getSignedInTwoStep(headers, auth),
  };
});

// What HQ does after it has answered, such as trying a call to the service at
// once. A test waits for all of it to finish.
const background = vi.hoisted(() => [] as Promise<unknown>[]);
vi.mock("@vercel/functions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@vercel/functions")>()),
  waitUntil: (work: Promise<unknown>) => void background.push(work),
}));
const settled = async () => {
  while (background.length) await Promise.all(background.splice(0));
};

vi.setConfig({ testTimeout: 120_000 });

const ORIGIN = "http://localhost:3000";
const SERVICE = "https://messages.test";
const PASSWORD = "a-long-made-up-password-for-tests";
const START = new Date("2027-02-10T14:00:00Z");
const RESET = Date.parse("2027-02-11T00:00:00Z");
const HOUR = 60 * 60_000;
const QUARTER = HOUR / 4;
const QSTASH = "https://qstash.test";

beforeEach(() => {
  // A run with every switch forced on would hide what these tests set.
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-0123456789-abcdefghijklmnop");
  vi.stubEnv("BETTER_AUTH_URL", ORIGIN);
  vi.stubEnv("MESSAGES_URL", SERVICE);
  vi.stubEnv("MESSAGES_SECRET", STAND_IN_SECRETS.current);
  vi.stubEnv("MESSAGES_SECRET_NEXT", undefined);
});

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await settled();
  unpinClock();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  clearSwitchCache();
  await close?.();
  close = undefined;
});

// ---- The world ----

async function world() {
  const t = await createTestDb();
  close = t.close;
  const { db } = t;
  const service = createStandIn({ start: null, now: () => now().getTime() });
  /** While set, how the service answers everything instead. */
  let failing: (() => Response) | undefined;
  /** The signed calls the service took, by method and path. */
  const taken: string[] = [];
  /** The deliveries QStash was asked to make later, and when each arrives. */
  const booked: { job: string; arrives: number }[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const { origin, pathname } = new URL(url);
    if (origin === QSTASH) {
      const { job } = JSON.parse(String(init?.body)) as { job?: string };
      const headers = new Headers(init?.headers);
      const delay = parseInt(headers.get("Upstash-Delay") ?? "0", 10);
      // One with no job asks for a delivery now.
      if (job) booked.push({ job, arrives: now().getTime() + delay * 1000 });
      return Response.json({ messageId: "made-up" });
    }
    // Anything else, such as an email that's queued too, goes nowhere.
    if (origin !== SERVICE) throw new TypeError("offline");
    if (failing) return failing();
    const response = await service.fetch(url, init);
    if (response.ok && pathname !== STATUS_PATH)
      taken.push(`${init?.method} ${pathname}`);
    return response;
  });
  const auth = createAuth(db);
  app.db = db;
  app.auth = auth;
  for (const name of ["messages", "remove-members"]) {
    await db.insert(featureSwitches).values({ name, state: "everyone" });
  }
  clearSwitchCache();

  let n = 0;
  /** A member with an account. Only `signsIn` gives it a password that works. */
  async function person(firstName = "Pat", { signsIn = false } = {}) {
    const email = `member${++n}@example.test`;
    const name = `${firstName} Stone`;
    let accountId: string;
    if (signsIn) {
      accountId = (await createAccount(db, { email, password: PASSWORD, name }))
        .id;
    } else {
      accountId = randomUUID();
      await db.insert(accounts).values({ id: accountId, name, email });
      await db.insert(signInMethods).values({
        id: randomUUID(),
        accountId,
        providerId: "credential",
        userId: accountId,
        password: "never-signs-in",
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }
    const [row] = await db
      .insert(members)
      .values({ firstName, lastName: "Stone", email, accountId })
      .returning({ id: members.id });
    return { id: row!.id, name, email, actor: { memberId: row!.id } };
  }

  /** Signs in and answers with what asks the token route as that browser. */
  async function browser(email: string) {
    const signIn = await auth.handler(
      new Request(`${ORIGIN}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN },
        body: JSON.stringify({ email, password: PASSWORD }),
      }),
    );
    expect(signIn.status).toBe(200);
    const cookie = signIn.headers
      .getSetCookie()
      .map((one) => one.split(";")[0])
      .join("; ");
    return () =>
      postToken(
        new Request(`${ORIGIN}/api/messages/token`, {
          method: "POST",
          headers: {
            origin: ORIGIN,
            "x-forwarded-host": new URL(ORIGIN).host,
            cookie,
          },
        }),
      );
  }

  return {
    db,
    service,
    taken,
    booked,
    person,
    browser,
    /** The service is at its daily limit until then. */
    pause(until: number) {
      failing = () =>
        Response.json({ ok: false, pausedUntil: until }, { status: 503 });
    },
    fail(how: (() => Response) | undefined) {
      failing = how;
    },
  };
}

/** The messages jobs still to be done, oldest first. */
const waiting = (db: Awaited<ReturnType<typeof world>>["db"]) =>
  db
    .select()
    .from(outbox)
    .where(and(like(outbox.kind, "messages-%"), isNull(outbox.doneAt)))
    .orderBy(asc(outbox.createdAt));

type World = Awaited<ReturnType<typeof world>>;

/** A copy of HQ that has QStash, which the tests answer for. */
function useQStash() {
  vi.stubEnv("QSTASH_URL", QSTASH);
  vi.stubEnv("QSTASH_TOKEN", "made-up-token");
  vi.stubEnv("QSTASH_CURRENT_SIGNING_KEY", "made-up-current-key");
  vi.stubEnv("QSTASH_NEXT_SIGNING_KEY", "made-up-next-key");
}

/** The jobs saved for later, soonest first. */
const scheduled = (db: World["db"]) =>
  db.select().from(scheduledJob).orderBy(asc(scheduledJob.runAt));

/** What a delivery does, with whatever HQ does after answering. */
async function delivery(db: World["db"], forJob?: string) {
  await settled();
  await processOutbox(db, handlers, { forJob });
  await settled();
}

/** Starts a chat between two new members, and answers with its id. */
async function newChat(w: World) {
  const pat = await w.person("Pat");
  const ana = await w.person("Ana");
  const id = randomUUID();
  const started = await startChat(w.db, pat.actor, {
    id,
    memberIds: [ana.id],
  });
  expect(started.ok, JSON.stringify(started)).toBe(true);
  await settled();
  return id;
}

describe("The reset after a pause", () => {
  it("Confirm a pause books one delivery for the reset and one 15 minutes later, once each, and waiting work goes out when QStash calls", async () => {
    pinClock(START);
    useQStash();
    const w = await world();
    w.pause(RESET);
    const first = await newChat(w);
    pinClock(new Date(START.getTime() + HOUR));
    const second = await newChat(w);
    for (let i = 0; i < 3; i += 1) {
      await delivery(w.db);
      pinClock(new Date(now().getTime() + HOUR));
    }

    const jobs = await scheduled(w.db);
    expect(jobs.map((job) => job.runAt.getTime())).toEqual([
      RESET,
      RESET + QUARTER,
    ]);
    expect([...w.booked].sort((a, b) => a.arrives - b.arrives)).toEqual(
      jobs.map((job) => ({ job: job.key, arrives: job.runAt.getTime() })),
    );

    w.fail(undefined);
    pinClock(new Date(RESET));
    await delivery(w.db, jobs[0]!.key);

    expect(await waiting(w.db)).toEqual([]);
    expect(w.service.held.chat(first)).not.toBeNull();
    expect(w.service.held.chat(second)).not.toBeNull();
  });

  it("Confirm work still refused at the reset goes out with the delivery 15 minutes later", async () => {
    pinClock(START);
    useQStash();
    const w = await world();
    w.pause(RESET);
    const chatId = await newChat(w);
    await delivery(w.db);
    const jobs = await scheduled(w.db);
    expect(jobs).toHaveLength(2);

    // The service hasn't started its new day yet.
    pinClock(new Date(RESET));
    w.pause(RESET + 24 * HOUR);
    await delivery(w.db, jobs[0]!.key);
    expect(w.service.held.chat(chatId)).toBeNull();

    w.fail(undefined);
    pinClock(new Date(RESET + QUARTER));
    await delivery(w.db, jobs[1]!.key);

    expect(await waiting(w.db)).toEqual([]);
    expect(w.service.held.chat(chatId)).not.toBeNull();
  });

  it("Confirm nothing is booked when no call was refused for a pause", async () => {
    pinClock(START);
    useQStash();
    const w = await world();
    const failures = [
      () => new Response(null, { status: 500 }),
      () => new Response(null, { status: 503 }),
      () => Response.json({ ok: false, pausedUntil: null }, { status: 503 }),
    ];
    for (const failure of failures) {
      w.fail(failure);
      await newChat(w);
      await delivery(w.db);
    }
    w.fail(undefined);
    await newChat(w);
    await delivery(w.db);

    expect(await scheduled(w.db)).toEqual([]);
    expect(w.booked).toEqual([]);
  });
});

describe("While the messages service is paused", () => {
  it("Confirm work for the service waits through any number of deliveries without counting as tried, a chat started meanwhile included, and goes out after the pause", async () => {
    pinClock(START);
    const w = await world();
    const officer = await w.person("Olive");
    await w.db.insert(admins).values({ memberId: officer.id });
    const pat = await w.person("Pat");
    const ana = await w.person("Ana");
    const gone = await w.person("Quentin");
    const deliver = async () => {
      await settled();
      await processOutbox(w.db, handlers);
      await settled();
    };
    w.pause(RESET);

    const chatId = randomUUID();
    const started = await startChat(w.db, pat.actor, {
      id: chatId,
      memberIds: [ana.id],
    });
    expect(started.ok, JSON.stringify(started)).toBe(true);
    const deleted = await deleteAccount(w.db, officer.actor, {
      memberId: gone.id,
    });
    expect(deleted.ok, JSON.stringify(deleted)).toBe(true);
    expect(
      await w.db.select().from(chats).where(eq(chats.id, chatId)),
      "the chat is saved in HQ",
    ).toHaveLength(1);

    for (let i = 0; i < DELIVERY_MAX_ATTEMPTS + 2; i += 1) {
      await deliver();
      pinClock(new Date(now().getTime() + HOUR));
    }

    const jobs = await waiting(w.db);
    expect(jobs.map((job) => job.kind)).toEqual(
      expect.arrayContaining(["messages-chat", "messages-account-deleted"]),
    );
    expect(jobs.map((job) => [job.kind, job.attempts])).toEqual(
      jobs.map((job) => [job.kind, 0]),
    );
    expect(w.service.held.chat(chatId)).toBeNull();

    w.fail(undefined);
    pinClock(new Date(RESET + 60_000));
    await deliver();

    expect(await waiting(w.db)).toEqual([]);
    expect(w.service.held.chat(chatId)).not.toBeNull();
    expect(w.taken).toContain(`DELETE /v1/members/${gone.id}`);
  });

  it("Confirm a member who may use Messages still gets a token, so their browser is told about the pause, and someone who may not gets none", async () => {
    const w = await world();
    const ana = await w.person("Ana", { signsIn: true });
    const ben = await w.person("Ben", { signsIn: true });
    const saved = await saveSwitchAsSystemAdmin(w.db, {
      name: "messages",
      state: "some",
      memberIds: [ana.id],
    });
    expect(saved.ok, JSON.stringify(saved)).toBe(true);
    await settled();
    const anas = await w.browser(ana.email);
    const bens = await w.browser(ben.email);
    w.pause(Date.now() + HOUR);

    const given = await anas();
    expect(given.status).toBe(200);
    const { address, token } = (await given.json()) as {
      address: string;
      token: string;
    };
    expect(address).toBe(SERVICE);
    expect(await checkToken(STAND_IN_SECRETS, token, Date.now())).toMatchObject(
      { memberId: ana.id, name: ana.name, origin: ORIGIN },
    );

    const refused = await bens();
    expect(refused.status).toBe(404);
    expect(await refused.json()).not.toHaveProperty("token");

    // Any other failure of the service still gives no token.
    const failures: [string, () => Response][] = [
      ["an error", () => new Response(null, { status: 500 })],
      ["a 503 that says nothing", () => new Response(null, { status: 503 })],
      [
        "a 503 with no pause in it",
        () => Response.json({ ok: false, pausedUntil: null }, { status: 503 }),
      ],
      [
        "no answer",
        () => {
          throw new TypeError("offline");
        },
      ],
    ];
    for (const [what, how] of failures) {
      w.fail(how);
      const response = await anas();
      expect(response.status, what).toBe(503);
      expect(await response.json(), what).not.toHaveProperty("token");
    }
  });
});
