import { Client, Receiver } from "@upstash/qstash";
import type { QStashSchedules } from "./sweep-schedule.ts";

// QStash calls HQ back to carry out background work (docs/adr/0005). This is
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

/** HQ's address followed by `path`, the way QStash is told to call it. */
export function appUrl(path: string): string {
  // BETTER_AUTH_URL is the app's own public address (docs/setup-accounts.md).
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
      // One try with a timeout: if QStash is slow or down, the work stays in
      // the outbox for the next delivery or the daily sweep.
      const response = await fetch(`${QSTASH_URL}/v2/publish/${url}`, {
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

/** QStash's schedules, or null where QStash isn't set up (previews, tests). */
export function getQStashSchedules(): QStashSchedules | null {
  const { QSTASH_URL, QSTASH_TOKEN } = process.env;
  if (!QSTASH_URL || !QSTASH_TOKEN) return null;
  const { schedules } = new Client({
    baseUrl: QSTASH_URL,
    token: QSTASH_TOKEN,
  });
  return {
    list: () => schedules.list(),
    async create({ scheduleId, destination, cron }) {
      await schedules.create({ scheduleId, destination, cron });
    },
    delete: (scheduleId) => schedules.delete(scheduleId),
  };
}
