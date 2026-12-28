import { eq, sql } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { emailLog, emailSends, jobLog } from "../db/schema.ts";
import { words } from "../jobs/failed-jobs.ts";
import { shownError } from "../jobs/shown-error.ts";
import { logError } from "../log.ts";

// What each piece of outside work came to, for Logs' Emails and Jobs. One
// entry for each piece of work, updated by every try. Emails show how many
// people they went to, never who, and a job's error only as far as it's safe
// to show.

export type Run = {
  id: string;
  key: string;
  kind: string;
  attempts: number;
};

export type RunResult = "done" | "failed" | "waiting";

const isEmail = (kind: string) => /(^|-)emails?(-|$)/.test(kind);

/**
 * Notes one try at a piece of work. Never throws: a note that can't be kept
 * is only logged, and the work goes on.
 */
export async function recordRun(
  db: Database,
  run: Run,
  result: RunResult,
  error: string | null,
  willRetry: boolean,
): Promise<void> {
  const detail = shownError(error) ?? "";
  const at = now();
  try {
    if (isEmail(run.kind)) {
      const [{ n = 0 } = {}] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(emailSends)
        .where(eq(emailSends.jobKey, run.key));
      const values = {
        at,
        status: result === "done" ? ("sent" as const) : result,
        recipients: n,
        detail,
        willRetry,
      };
      await db
        .insert(emailLog)
        .values({ outboxId: run.id, kind: words(run.kind), ...values })
        .onConflictDoUpdate({ target: emailLog.outboxId, set: values });
      return;
    }
    const values = {
      at,
      status: result,
      tries: Math.max(1, run.attempts),
      detail,
      willRetry,
    };
    await db
      .insert(jobLog)
      .values({ outboxId: run.id, job: words(run.kind), ...values })
      .onConflictDoUpdate({ target: jobLog.outboxId, set: values });
  } catch (cause) {
    logError("Couldn't keep a job in the logs", cause);
  }
}
