import { Client, Receiver } from "@upstash/qstash";
import { createErrorClient } from "../errors.ts";
import { loadMocks } from "../mocks/load.ts";
import { mocksAreOn } from "../mocks/on.ts";
import { outsideFetch } from "../mocks/outside.ts";
import type { QStashSchedules } from "./sweep-schedule.ts";

// QStash calls HQ back to carry out background work. This is
// the only file that talks to it; tests pass a fake with the same shape.

export type QStashClient = {
  /** Ask QStash to POST `body` to `url`, after `delaySeconds` if given. */
  publish(message: {
    url: string;
    body: unknown;
    delaySeconds?: number;
    deduplicationId?: string;
  }): Promise<void>;
  /** True when the request really came from QStash. Leaves the body unread. */
  verify(request: Request): Promise<boolean>;
};

/** Every message will be refused until someone changes the token. */
export class QStashRefusedToken extends Error {
  constructor() {
    super(
      "QStash refused the app's token (401). QSTASH_TOKEN is missing or wrong: copy it again from Upstash.",
    );
    this.name = "QStashRefusedToken";
  }
}

let tokenReported = false;

/** HQ's address followed by `path`, the way QStash is told to call it. */
export function appUrl(path: string): string {
  // BETTER_AUTH_URL is the app's own public address.
  // getQStash needs it set, so the fallback only reaches a test's fake.
  return new URL(
    path,
    process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
  ).toString();
}

/**
 * The real QStash, from QSTASH_URL, QSTASH_TOKEN and the two signing keys.
 * Null where they aren't set (previews, tests): nothing is sent, the routes
 * refuse every call, and queued work waits in the outbox.
 */
export function getQStash(): QStashClient | null {
  const {
    QSTASH_URL,
    QSTASH_TOKEN,
    QSTASH_CURRENT_SIGNING_KEY,
    QSTASH_NEXT_SIGNING_KEY,
    BETTER_AUTH_URL,
  } = process.env;
  if (
    !QSTASH_URL ||
    !QSTASH_TOKEN ||
    !QSTASH_CURRENT_SIGNING_KEY ||
    !QSTASH_NEXT_SIGNING_KEY ||
    !BETTER_AUTH_URL
  ) {
    return null;
  }

  const receiver = new Receiver({
    currentSigningKey: QSTASH_CURRENT_SIGNING_KEY,
    nextSigningKey: QSTASH_NEXT_SIGNING_KEY,
    // The local QStash server is set up through these same variables.
    devMode: false,
  });

  return {
    async publish({ url, body, delaySeconds, deduplicationId }) {
      // Whole seconds, rounded up so QStash never calls before the slot.
      // One try with a timeout: if QStash is slow or down, HQ delivers the
      // work itself (deliverSoon).
      const response = await outsideFetch(`${QSTASH_URL}/v2/publish/${url}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${QSTASH_TOKEN}`,
          "Content-Type": "application/json",
          ...(delaySeconds
            ? { "Upstash-Delay": `${Math.max(0, Math.ceil(delaySeconds))}s` }
            : {}),
          ...(deduplicationId
            ? { "Upstash-Deduplication-Id": deduplicationId }
            : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5_000),
      });
      if (response.status === 401) {
        const error = new QStashRefusedToken();
        // Once, however much work is handed over before it's put right.
        if (!tokenReported)
          createErrorClient(process.env).captureException(error);
        tokenReported = true;
        throw error;
      }
      tokenReported = false;
      if (!response.ok) {
        throw new Error(`QStash refused the message (${response.status}).`);
      }
    },
    async verify(request) {
      const signature = request.headers.get("upstash-signature");
      if (!signature) return false;
      try {
        return await receiver.verify({
          signature,
          body: await request.clone().text(),
          // Checks the signature was made for this route, not another one.
          url: appUrl(new URL(request.url).pathname),
        });
      } catch {
        // verify throws for a bad signature instead of returning false.
        return false;
      }
    },
  };
}

/**
 * Whether QStash takes HQ's token, by asking for the list of its schedules,
 * which sends nothing. Throws when it answers neither way.
 */
export async function qstashTakesToken(): Promise<boolean> {
  const { QSTASH_URL, QSTASH_TOKEN } = process.env;
  const response = await outsideFetch(`${QSTASH_URL}/v2/schedules`, {
    headers: { Authorization: `Bearer ${QSTASH_TOKEN}` },
    signal: AbortSignal.timeout(5_000),
  });
  if (response.status === 401) return false;
  if (!response.ok) throw new Error(`QStash answered ${response.status}.`);
  return true;
}

/** QStash's schedules, or null where QStash isn't set up (previews, tests). */
export function getQStashSchedules(): QStashSchedules | null {
  const { QSTASH_URL, QSTASH_TOKEN } = process.env;
  if (!QSTASH_URL || !QSTASH_TOKEN) return null;
  // Upstash's library makes its calls itself, so the mock takes its place.
  if (mocksAreOn()) return mockSchedules;
  const { schedules } = new Client({
    baseUrl: QSTASH_URL,
    token: QSTASH_TOKEN,
  });
  return {
    list: () => schedules.list(),
    async create(schedule) {
      await schedules.create(schedule);
    },
    delete: (scheduleId) => schedules.delete(scheduleId),
  };
}

const mockSchedules: QStashSchedules = {
  list: async () => (await theMock()).list(),
  create: async (schedule) => (await theMock()).create(schedule),
  delete: async (scheduleId) => (await theMock()).delete(scheduleId),
};

async function theMock(): Promise<QStashSchedules> {
  const mocks = await loadMocks();
  if (!mocks) throw new Error("The mocks aren't in this build.");
  return mocks.qstash.schedules;
}

/** Whether the app has QStash's token, which the Services pages read with. */
export const qstashIsSetUp = () =>
  Boolean(process.env.QSTASH_URL && process.env.QSTASH_TOKEN);

export type Delivery = {
  url: string;
  state: string;
  at: Date;
  failed: boolean;
};

/**
 * What QStash did lately, newest first, and how many messages wait in its
 * list of undelivered ones. Read only: these calls send nothing, and QStash
 * keeps 3 days of them on the free plan.
 */
export async function readDeliveries(count: number): Promise<{
  deliveries: Delivery[];
  undelivered: number;
}> {
  const { QSTASH_URL, QSTASH_TOKEN } = process.env;
  const call = async (path: string) => {
    const response = await outsideFetch(`${QSTASH_URL}${path}`, {
      headers: { Authorization: `Bearer ${QSTASH_TOKEN}` },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) throw new Error(`QStash answered ${response.status}.`);
    return response.json();
  };
  // Only what reached an end: a message is logged at each step it takes.
  const [logs, dlq] = (await Promise.all([
    call(`/v2/logs?count=${count * 3}`),
    call("/v2/dlq"),
  ])) as [
    { logs?: { url?: string; state: string; time: number }[] },
    { messages?: unknown[]; cursor?: string },
  ];
  const deliveries = (logs.logs ?? [])
    .filter(
      (l) =>
        l.state === "DELIVERED" || l.state === "FAILED" || l.state === "ERROR",
    )
    .slice(0, count)
    .map((l) => ({
      url: l.url ?? "",
      state: l.state,
      at: new Date(l.time),
      failed: l.state !== "DELIVERED",
    }));
  return { deliveries, undelivered: dlq.messages?.length ?? 0 };
}
