import { subDays } from "date-fns";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { chapterSettings } from "../db/schema.ts";
import type { ErrorClient } from "../errors.ts";
import { isOnForAnyone } from "../features/check.ts";
import type { DailyTask } from "../jobs/handlers.ts";

// What the messages service used of Cloudflare's free plan. The daily sweep
// asks Cloudflare about the day before, in UTC as its limits run, and saves
// the answer. The System page and the usage alert read what was saved.

/** The free plan's limits, for the whole Cloudflare account. */
export const MESSAGE_LIMITS = {
  requests: { label: "Requests", limit: 100_000 },
  rowsWritten: { label: "Rows written", limit: 100_000 },
  rowsRead: { label: "Rows read", limit: 5_000_000 },
  /** In GB-seconds: time awake, at the 128 MB every object is counted as. */
  runTime: { label: "Run time", limit: 13_000 },
  /** In bytes. The only one that doesn't start again each day. */
  stored: { label: "Stored", limit: 5_000_000_000 },
} as const;
export type MessageLimit = keyof typeof MESSAGE_LIMITS;
const NAMES = Object.keys(MESSAGE_LIMITS) as MessageLimit[];

// Each number is asked for by itself: Cloudflare refuses a whole query for one
// field it doesn't know, and its documentation names only `requests` and
// `storedBytes`. The other names are a guess until its own schema is read.
const FIELDS: Record<
  MessageLimit,
  { dataset: string; of: "sum" | "max"; field: string }
> = {
  requests: {
    dataset: "durableObjectsInvocationsAdaptiveGroups",
    of: "sum",
    field: "requests",
  },
  rowsWritten: {
    dataset: "durableObjectsPeriodicGroups",
    of: "sum",
    field: "rowsWritten",
  },
  rowsRead: {
    dataset: "durableObjectsPeriodicGroups",
    of: "sum",
    field: "rowsRead",
  },
  runTime: {
    dataset: "durableObjectsPeriodicGroups",
    of: "sum",
    field: "duration",
  },
  stored: {
    dataset: "durableObjectsStorageGroups",
    of: "max",
    field: "storedBytes",
  },
};

const NAME = "usage:messages";
const ENDPOINT = "https://api.cloudflare.com/client/v4/graphql";
const TIMEOUT_MS = 10_000;
const NEAR = 0.8;

const Answer = z.object({
  data: z
    .object({
      viewer: z.object({
        accounts: z.array(z.record(z.string(), z.array(z.unknown()))).length(1),
      }),
    })
    .nullable(),
  errors: z.array(z.object({ message: z.string() })).nullish(),
});

const number = z.number().nonnegative().nullable();
const Saved = z.object({
  /** The UTC day counted, yyyy-MM-dd. */
  day: z.string(),
  used: z.object({
    requests: number,
    rowsWritten: number,
    rowsRead: number,
    runTime: number,
    stored: number,
  }),
});
type Used = z.infer<typeof Saved>["used"];

type Env = Record<string, string | undefined>;

const utcDay = (at: Date) => at.toISOString().slice(0, 10);

/** One number for one day, or null when Cloudflare has no rows about it. */
async function readOne(
  name: MessageLimit,
  day: string,
  { account, token }: { account: string; token: string },
  fetchImpl: typeof fetch,
): Promise<number | null> {
  const { dataset, of, field } = FIELDS[name];
  const response = await fetchImpl(ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      query: `query ($account: String!) { viewer { accounts(filter: {accountTag: $account}) { ${dataset}(filter: {date_geq: "${day}", date_leq: "${day}"}, limit: 1000) { ${of} { ${field} } } } } }`,
      variables: { account },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const answer = Answer.safeParse(await response.json().catch(() => null));
  const refusal = answer.data?.errors?.[0]?.message;
  if (!response.ok || refusal || !answer.data?.data) {
    throw new Error(
      `Cloudflare answered ${response.status} about ${field}${refusal ? `: ${refusal}` : "."}`,
    );
  }
  const values = z
    .array(
      z
        .object({ [of]: z.object({ [field]: z.number().nonnegative() }) })
        .transform((row) => row[of]![field]!),
    )
    .parse(answer.data.data.viewer.accounts[0]![dataset]);
  if (values.length === 0) return null;
  return of === "max"
    ? Math.max(...values)
    : values.reduce((total, value) => total + value, 0);
}

async function readSaved(db: Database) {
  const [row] = await db
    .select({ value: chapterSettings.value })
    .from(chapterSettings)
    .where(eq(chapterSettings.name, NAME));
  return row ? Saved.parse(JSON.parse(row.value)) : null;
}

/**
 * The daily reading. A Cloudflare failure goes to error tracking, once for the
 * whole reading, and the task still resolves, so the sweep's other work runs.
 * Without a token there's nothing to ask with, which isn't a fault.
 */
export function checkMessageUsage(deps: {
  errors: ErrorClient;
  fetch?: typeof fetch;
  env?: Env;
}): DailyTask {
  return async ({ db }) => {
    const env = deps.env ?? process.env;
    const { CLOUDFLARE_ANALYTICS_TOKEN: token, R2_ACCOUNT_ID: account } = env;
    if (!token || !(await isOnForAnyone(db, "messages"))) return;
    const day = utcDay(subDays(now(), 1));
    const answers = await Promise.allSettled(
      NAMES.map(async (name) => {
        if (!account) throw new Error("R2_ACCOUNT_ID isn't set.");
        return readOne(name, day, { account, token }, deps.fetch ?? fetch);
      }),
    );
    const used = Object.fromEntries(
      NAMES.map((name, i) => {
        const answer = answers[i]!;
        return [name, answer.status === "fulfilled" ? answer.value : null];
      }),
    ) as Used;
    // No rows at all is a day nobody used Messages, unless there were
    // requests: then something is missing, and 0 would hide it.
    for (const [i, name] of NAMES.entries()) {
      if (name === "stored" || answers[i]!.status === "rejected") continue;
      if (name === "requests" || used.requests === 0) used[name] ??= 0;
    }
    // A sweep that runs again keeps what the first one could read.
    const saved = await readSaved(db);
    if (saved?.day === day) {
      for (const name of NAMES) used[name] ??= saved.used[name];
    }
    const value = JSON.stringify({ day, used } satisfies z.infer<typeof Saved>);
    await db
      .insert(chapterSettings)
      .values({ name: NAME, value })
      .onConflictDoUpdate({ target: chapterSettings.name, set: { value } });

    const failed = answers.find((answer) => answer.status === "rejected");
    if (failed) {
      deps.errors.captureException(failed.reason, {
        properties: { source: "daily-sweep", check: "message-usage" },
      });
    }
  };
}

const statusOf = (used: number | null, limit: number) =>
  used === null || used < limit * NEAR
    ? ("within-limit" as const)
    : used < limit
      ? ("near-limit" as const)
      : ("limit-reached" as const);

/** The last numbers read, against their limits, or why there are none. */
export async function lastUsage(db: Database) {
  const none = (why: "not-yet" | "no-answer") => ({
    read: false as const,
    why,
  });
  const saved = await readSaved(db);
  if (!saved) return none("not-yet");
  // Cloudflare's day ends hours before the sweep, so until then the newest
  // numbers are the day before yesterday's. Older ones say a sweep was missed.
  const stale = saved.day < utcDay(subDays(now(), 2));
  if (stale || NAMES.every((name) => saved.used[name] === null)) {
    return none("no-answer");
  }
  return {
    read: true as const,
    day: saved.day,
    limits: NAMES.map((name) => {
      const used = saved.used[name];
      const { limit } = MESSAGE_LIMITS[name];
      return { name, used, limit, status: statusOf(used, limit) };
    }),
  };
}

/** What the System page says of it: null while Messages is off for everyone. */
export async function messageUsage(db: Database, env: Env) {
  if (!(await isOnForAnyone(db, "messages"))) return null;
  if (!env.CLOUDFLARE_ANALYTICS_TOKEN) {
    return { read: false as const, why: "not-set-up" as const };
  }
  return lastUsage(db);
}
