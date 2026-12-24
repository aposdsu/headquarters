import { eq } from "drizzle-orm";
import { now } from "../clock.ts";
import error from "./answers/neon/error.json";
import nearlyUsed from "./answers/neon/project-transfer-nearly-used.json";
import project from "./answers/neon/project.json";
import { json, loseAnswer, neverAnswer } from "./failures.ts";
import { kept, type Store } from "./store.ts";

// The mock Neon's usage call: how much of the month a project has used, as
// Neon's project details say. A test sets what it reports.

type Env = Record<string, string | undefined>;

export const NEON_URL = "https://console.neon.tech/api/v2/";

const KIND = "neon";
const USAGE = "neon-usage";
const READS = "neon-reads";
const HOUR_S = 3600;

/** What a call can meet, by the status Neon answers. */
const REFUSALS = {
  "key-refused": [401, "unauthorized"],
  "not-found": [404, "project not found"],
  "too-many": [429, "rate limit exceeded"],
  down: [500, "internal server error"],
} as const;
const CALL_FAILURES = [
  ...(Object.keys(REFUSALS) as (keyof typeof REFUSALS)[]),
  "slow",
  "answer-lost",
  "broken-answer",
  "hours-nearly-used",
  "transfer-nearly-used",
] as const;

export type NeonUsage = {
  hours: number;
  transferBytes: number;
  /** Defaults to the start of this month. */
  periodStart?: Date;
};

const refuse = (status: number, message: string) =>
  json(status, { ...error, message });

export function createNeon(store: Store, env: Env) {
  const monthStart = () => {
    const at = now();
    return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));
  };

  async function usage(): Promise<NeonUsage> {
    const db = await store.tables();
    const [row] = await db
      .select({ data: kept.data })
      .from(kept)
      .where(eq(kept.kind, USAGE));
    const set = row?.data as
      (Omit<NeonUsage, "periodStart"> & { periodStart?: string }) | undefined;
    return set
      ? {
          ...set,
          periodStart: set.periodStart ? new Date(set.periodStart) : undefined,
        }
      : {
          hours: project.project.compute_time_seconds / HOUR_S,
          transferBytes: project.project.data_transfer_bytes,
        };
  }

  async function answer(request: Request): Promise<Response> {
    await store.alone(async (tx) => {
      const [row] = await tx
        .select({ data: kept.data })
        .from(kept)
        .where(eq(kept.kind, READS));
      const reads =
        ((row?.data as { reads: number } | undefined)?.reads ?? 0) + 1;
      await tx
        .insert(kept)
        .values({ kind: READS, id: READS, at: now(), data: { reads } })
        .onConflictDoUpdate({
          target: [kept.kind, kept.id],
          set: { at: now(), data: { reads } },
        });
    });
    const failure = await store.takeFailure(KIND, CALL_FAILURES);
    if (failure === "slow") return neverAnswer(request);
    if (failure && failure in REFUSALS) {
      const [status, message] = REFUSALS[failure as keyof typeof REFUSALS];
      return refuse(status, message);
    }
    if (request.method !== "GET")
      throw new Error(
        `The mock Neon doesn't know ${request.method} ${request.url}. Teach it what Neon's documentation says.`,
      );
    const prefix = `${NEON_URL}projects/`;
    if (!request.url.startsWith(prefix))
      throw new Error(
        `The mock Neon doesn't know GET ${request.url}. Teach it what Neon's documentation says.`,
      );
    if (request.headers.get("authorization") !== `Bearer ${env.NEON_API_KEY}`)
      return refuse(401, "unauthorized");
    if (
      decodeURIComponent(request.url.slice(prefix.length)) !==
      env.NEON_PROJECT_ID
    )
      return refuse(404, "project not found");
    if (failure === "broken-answer")
      return new Response("<html>oops</html>", { status: 200 });

    const set = await usage();
    const used =
      failure === "hours-nearly-used"
        ? { hours: 95, transferBytes: set.transferBytes }
        : failure === "transfer-nearly-used"
          ? {
              hours: nearlyUsed.project.compute_time_seconds / HOUR_S,
              transferBytes: nearlyUsed.project.data_transfer_bytes,
            }
          : set;
    const start = set.periodStart ?? monthStart();
    const end = new Date(start);
    end.setUTCMonth(end.getUTCMonth() + 1);
    const response = json(200, {
      project: {
        ...project.project,
        id: env.NEON_PROJECT_ID,
        compute_time_seconds: Math.round(used.hours * HOUR_S),
        data_transfer_bytes: used.transferBytes,
        consumption_period_start: start.toISOString(),
        consumption_period_end: end.toISOString(),
      },
    });
    return failure === "answer-lost" ? loseAnswer() : response;
  }

  return {
    answer,
    has: (url: string) => url.startsWith(NEON_URL),
    /** What the project reports from now on, or null for the example's. */
    async setUsage(next: NeonUsage | null): Promise<void> {
      const db = await store.tables();
      if (next === null) {
        await db.delete(kept).where(eq(kept.kind, USAGE));
        return;
      }
      await store.keep(USAGE, USAGE, now(), {
        ...next,
        periodStart: next.periodStart?.toISOString(),
      });
    },
    /** How many times the project has been read. */
    async reads(): Promise<number> {
      const db = await store.tables();
      const [row] = await db
        .select({ data: kept.data })
        .from(kept)
        .where(eq(kept.kind, READS));
      return (row?.data as { reads: number } | undefined)?.reads ?? 0;
    },
  };
}
