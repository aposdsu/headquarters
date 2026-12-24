import { createHash, createHmac, randomUUID } from "node:crypto";
import { waitUntil } from "@vercel/functions";
import { and, desc, eq, lte, sql } from "drizzle-orm";
import { now } from "../clock.ts";
import { outsideDelivery } from "../jobs/outbox.ts";
import {
  SWEEP_PATH,
  SWEEP_SCHEDULE_ID,
  type QStashSchedules,
} from "../jobs/sweep-schedule.ts";
import { logError } from "../log.ts";
import callToUs from "./answers/qstash/call-to-us.json";
import error from "./answers/qstash/error.json";
import accepted from "./answers/qstash/publish-accepted.json";
import repeated from "./answers/qstash/publish-repeat.json";
import { json, loseAnswer, neverAnswer } from "./failures.ts";
import { kept, type Store } from "./store.ts";

// The mock QStash. It calls HQ in the same process, signed as the real one
// signs, because the dev site's own address asks for a sign-in at Vercel.
//
// Nothing here runs on a timer, so nothing keeps the database awake. A message
// due within a minute is waited for by the server that took it. A later one
// stays in the database, and goes when its time has come and HQ next hands
// something to the mock or someone opens the mocks' page.
//
// QStash's own server for computers can't take its place: it needs a program
// that keeps running, which a deployed site hasn't got, and it can't be told to
// fail.

type Env = Record<string, string | undefined>;

const KIND = "qstash";
const SCHEDULE = "qstash-schedule";
const SENT_ID = "qstash-sent-id";

const MINUTE_MS = 60 * 1000;
/** The longest a server stays up waiting for a message's time. */
const WAITED_MS = MINUTE_MS;
/** How long after each failed try the next one comes. */
const AGAIN_AFTER_MS = [12_000, 148_000, 1_808_000];
/** A call with no answer for this long counts as failed. */
const LONGEST_CALL_MS = 15 * MINUTE_MS;
const SAME_ID_MS = 10 * MINUTE_MS;
const LONGEST_DELAY_S = 7 * 24 * 60 * 60;
const MOST_BYTES = 1024 * 1024;
const IN_SECONDS = { s: 1, m: 60, h: 3600, d: 86_400 };

type Saved = {
  url: string;
  body: string;
  state: "waiting" | "delivering" | "delivered" | "failed";
  retried: number;
  published: number;
  /** Kept back until another has gone first. */
  heldBack?: boolean;
  scheduleId?: string;
  /** What HQ answered last; 0 when it broke off. */
  answered?: number;
};

export type QueuedMessage = Omit<Saved, "body" | "published" | "heldBack"> & {
  id: string;
  body: string;
  due: Date;
};

/** What a call to QStash itself can meet, by the status it answers. */
const REFUSALS = {
  refused: 400,
  "access-ended": 401,
  "too-many": 429,
  down: 500,
} as const;
const CALL_FAILURES = [
  ...(Object.keys(REFUSALS) as (keyof typeof REFUSALS)[]),
  "slow",
  "answer-lost",
] as const;

const refuse = (status: number, why: string) =>
  json(status, { ...error, error: why });

export function createQStash(
  store: Store,
  env: Env,
  callHQ: (request: Request) => Promise<Response>,
  pause: (ms: number) => Promise<void>,
) {
  const underWay = new Set<Promise<void>>();

  /** Goes on after HQ has its answer, as part of no delivery already running. */
  function inBackground(work: () => Promise<void>) {
    const done = outsideDelivery(work)
      .catch((e: unknown) => logError("The mock QStash failed", e))
      .finally(() => underWay.delete(done));
    underWay.add(done);
    waitUntil(done);
  }

  async function answer(request: Request): Promise<Response> {
    const failure = await store.takeFailure(KIND, CALL_FAILURES);
    if (failure === "slow") return neverAnswer(request);
    if (failure && failure !== "answer-lost")
      return json(REFUSALS[failure], error);
    if (request.headers.get("authorization") !== `Bearer ${env.QSTASH_TOKEN}`)
      return json(401, error);
    const path = request.url.slice(env.QSTASH_URL!.length);
    if (request.method === "GET" && path === "/v2/schedules")
      return json(200, await listSchedules());
    const [, url] = /^\/v2\/publish\/(.+)$/.exec(path) ?? [];
    if (request.method !== "POST" || !url)
      throw new Error(
        `The mock QStash doesn't know ${request.method} ${path}. Teach it what Upstash's documentation says.`,
      );
    const response = await publish(url, request);
    return failure === "answer-lost" ? loseAnswer() : response;
  }

  async function publish(url: string, request: Request): Promise<Response> {
    if (!/^https?:\/\//.test(url) || !URL.canParse(url))
      return refuse(400, "invalid destination url");
    const wait = request.headers.get("upstash-delay") ?? "0s";
    const [, amount, unit] = /^(\d+)([smhd])$/.exec(wait) ?? [];
    const delay =
      Number(amount) * IN_SECONDS[(unit ?? "s") as keyof typeof IN_SECONDS];
    if (!(delay <= LONGEST_DELAY_S)) return refuse(400, "invalid delay");
    const body = await request.text();
    if (Buffer.byteLength(body) > MOST_BYTES)
      return refuse(412, "message too large");

    const id = `msg_${randomUUID()}`;
    const sameId = request.headers.get("upstash-deduplication-id");
    const first = sameId && (await sentBefore(sameId, id));
    if (first) return json(202, { ...repeated, messageId: first });
    await add(id, { url, body }, new Date(now().getTime() + delay * 1000));
    return json(200, { ...accepted, messageId: id });
  }

  /** The message that had this ID in the last 10 minutes; `id` has it from now on if none did. */
  async function sentBefore(sameId: string, id: string) {
    const db = await store.tables();
    const at = now();
    const [taken] = await db
      .insert(kept)
      .values({ kind: SENT_ID, id: sameId, at, data: id })
      .onConflictDoUpdate({
        target: [kept.kind, kept.id],
        set: { at, data: id },
        setWhere: lte(kept.at, new Date(at.getTime() - SAME_ID_MS)),
      })
      .returning({ id: kept.id });
    if (taken) return null;
    const [row] = await db
      .select({ first: kept.data })
      .from(kept)
      .where(and(eq(kept.kind, SENT_ID), eq(kept.id, sameId)));
    return row!.first as string;
  }

  async function add(
    id: string,
    message: { url: string; body: string; scheduleId?: string },
    due: Date,
  ) {
    await deliverDue();
    const outOfOrder = await store.takeFailure(KIND, ["out-of-order"]);
    const before = await heldBack();
    const data: Saved = {
      ...message,
      state: "waiting",
      retried: 0,
      published: now().getTime(),
      ...(outOfOrder && before.length === 0 && { heldBack: true }),
    };
    await store.keep(KIND, id, due, data);
    if (data.heldBack) return;
    inBackground(async () => {
      await carry(id);
      for (const earlier of before) await carry(earlier, { atOnce: true });
    });
  }

  async function heldBack(): Promise<string[]> {
    const db = await store.tables();
    const rows = await db
      .select({ id: kept.id })
      .from(kept)
      .where(
        and(
          eq(kept.kind, KIND),
          sql`${kept.data}->>'state' = 'waiting' and ${kept.data} ? 'heldBack'`,
        ),
      )
      .orderBy(desc(kept.at));
    return rows.map(({ id }) => id);
  }

  async function find(id: string) {
    const db = await store.tables();
    const [row] = await db
      .select({ at: kept.at, data: kept.data })
      .from(kept)
      .where(and(eq(kept.kind, KIND), eq(kept.id, id)));
    return row && { at: row.at, data: row.data as Saved };
  }

  /** Writes what became of a message, unless another server got to it first. */
  async function change(
    id: string,
    from: { at: Date; data: Saved },
    at: Date,
    data: Saved,
  ): Promise<{ at: Date; data: Saved } | null> {
    const db = await store.tables();
    const changed = await db
      .update(kept)
      .set({ at, data })
      .where(
        and(
          eq(kept.kind, KIND),
          eq(kept.id, id),
          eq(kept.at, from.at),
          sql`${kept.data}->>'state' = ${from.data.state}`,
          sql`${kept.data}->>'retried' = ${String(from.data.retried)}`,
        ),
      )
      .returning({ id: kept.id });
    return changed.length > 0 ? { at, data } : null;
  }

  /** Delivers a message, and again after each failure, as long as each wait is short. */
  async function carry(id: string, { atOnce = false } = {}): Promise<void> {
    for (;;) {
      const message = await find(id);
      if (!message) return;
      const { state, retried } = message.data;
      if (state === "delivered" || state === "failed") return;
      const wait = atOnce ? 0 : message.at.getTime() - now().getTime();
      if (wait > WAITED_MS || (wait > 0 && state === "delivering")) return;
      if (wait > 0) await pause(wait);
      atOnce = false;
      const { heldBack: _, ...rest } = message.data;
      // One whose server died goes to another once its time to answer is over.
      const mine = await change(
        id,
        message,
        new Date(now().getTime() + LONGEST_CALL_MS),
        { ...rest, state: "delivering" },
      );
      if (!mine) return;
      const answered = await call(id, rest);
      const isDone = answered >= 200 && answered < 300;
      const again = isDone ? undefined : AGAIN_AFTER_MS[retried];
      await change(id, mine, new Date(now().getTime() + (again ?? 0)), {
        ...rest,
        answered,
        ...(again === undefined
          ? { state: isDone ? "delivered" : "failed" }
          : { state: "waiting", retried: retried + 1 }),
      });
    }
  }

  /** Calls HQ, and answers its status. */
  async function call(id: string, message: Saved): Promise<number> {
    const failure = await store.takeFailure(KIND, ["twice", "bad-signature"]);
    const ask = async () => {
      const { url, body, retried, scheduleId } = message;
      try {
        const response = await callHQ(
          new Request(url, {
            method: "POST",
            body,
            headers: {
              ...callToUs.headers,
              "Upstash-Signature": sign(
                url,
                body,
                failure === "bad-signature"
                  ? "another-key"
                  : env.QSTASH_CURRENT_SIGNING_KEY!,
              ),
              "Upstash-Retried": String(retried),
              "Upstash-Message-Id": id,
              ...(scheduleId && { "Upstash-Schedule-Id": scheduleId }),
            },
          }),
        );
        return response.status;
      } catch (e) {
        logError("HQ broke off a call from the mock QStash", e);
        return 0;
      }
    };
    const status = await ask();
    if (failure === "twice") await ask();
    return status;
  }

  /** Starts every message whose time has come and that nobody is waiting for. */
  async function deliverDue(): Promise<void> {
    const db = await store.tables();
    const due = await db
      .select({ id: kept.id })
      .from(kept)
      .where(
        and(
          eq(kept.kind, KIND),
          lte(kept.at, now()),
          sql`${kept.data}->>'state' in ('waiting', 'delivering') and not ${kept.data} ? 'heldBack'`,
        ),
      )
      .orderBy(kept.at);
    if (due.length === 0) return;
    inBackground(async () => {
      for (const { id } of due) await carry(id);
    });
  }

  const listSchedules: QStashSchedules["list"] = async () => {
    const db = await store.tables();
    const rows = await db
      .select({ data: kept.data })
      .from(kept)
      .where(eq(kept.kind, SCHEDULE));
    return rows.map(
      ({ data }) => data as Parameters<QStashSchedules["create"]>[0],
    );
  };

  /** A call made through Upstash's library, which throws every answer that isn't a yes. */
  async function throughLibrary<T>(work: () => Promise<T>): Promise<T> {
    const failure = await store.takeFailure(KIND, CALL_FAILURES);
    // The library sets no time limit, so one never answered ends as a broken
    // connection here, before anything is done.
    if (failure === "slow") loseAnswer();
    if (failure && failure !== "answer-lost")
      throw new Error(
        `The mock QStash answered ${REFUSALS[failure]}: ${error.error}`,
      );
    const done = await work();
    return failure === "answer-lost" ? loseAnswer() : done;
  }

  /** What HQ asks of the daily schedule through Upstash's library. */
  const schedules: QStashSchedules = {
    list: () => throughLibrary(listSchedules),
    create: (schedule) =>
      throughLibrary(() =>
        store.keep(SCHEDULE, schedule.scheduleId, now(), schedule),
      ),
    delete: (scheduleId) =>
      throughLibrary(async () => {
        const db = await store.tables();
        await db
          .delete(kept)
          .where(and(eq(kept.kind, SCHEDULE), eq(kept.id, scheduleId)));
      }),
  };

  return {
    answer,
    schedules,
    deliverDue,

    /** Delivers a waiting message now. HQ leaves a job alone until its own time. */
    async deliverNow(id: string): Promise<void> {
      inBackground(() => carry(id, { atOnce: true }));
    },

    /** Calls the daily job, which nothing here does by itself. */
    runDaily: () =>
      add(
        `msg_${randomUUID()}`,
        {
          url: new URL(SWEEP_PATH, env.BETTER_AUTH_URL).toString(),
          body: "",
          scheduleId: SWEEP_SCHEDULE_ID,
        },
        now(),
      ),

    /** The last messages, the newest first. */
    async messages(): Promise<QueuedMessage[]> {
      const db = await store.tables();
      const rows = await db
        .select()
        .from(kept)
        .where(eq(kept.kind, KIND))
        .orderBy(sql`(${kept.data}->>'published')::bigint desc`, desc(kept.id))
        .limit(100);
      return rows.map(({ id, at, data }) => {
        const { published: _p, heldBack: _h, ...message } = data as Saved;
        return { ...message, id, due: at };
      });
    },

    /** Resolves when no delivery is under way. */
    async settled(): Promise<void> {
      while (underWay.size > 0) await Promise.all(underWay);
    },
  };
}

/** QStash's proof that a call is its own: a token signed with HS256. */
function sign(url: string, body: string, key: string): string {
  // Upstash's library checks it against the computer's own clock, so not HQ's,
  // which a test can hold still.
  const at = Math.floor((performance.timeOrigin + performance.now()) / 1000);
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const content = [
    encode({ alg: "HS256", typ: "JWT" }),
    encode({
      ...callToUs.signed,
      sub: url,
      iat: at,
      nbf: at,
      exp: at + 300,
      jti: `jwt_${randomUUID()}`,
      body: createHash("sha256").update(body).digest("base64url"),
    }),
  ].join(".");
  return `${content}.${createHmac("sha256", key).update(content).digest("base64url")}`;
}
