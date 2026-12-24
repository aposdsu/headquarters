import { and, asc, eq, gte, isNull, or } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { outbox } from "../db/schema.ts";
import { DELIVERY_MAX_ATTEMPTS } from "./outbox.ts";
import { shownError } from "./shown-error.ts";

const SHOWN = 50;

/** "invite-email" as "Invite email": one rule, so a new kind needs nothing here. */
const words = (kind: string) =>
  (kind.charAt(0).toUpperCase() + kind.slice(1)).replaceAll("-", " ");

/**
 * Work that failed so often that it's left to the daily sweep, oldest first.
 * Nothing the work holds is read, and its error only as far as it's safe to show.
 */
export async function failedJobs(db: Database) {
  const failing = and(
    isNull(outbox.doneAt),
    eq(outbox.waiting, false),
    or(
      gte(outbox.attempts, DELIVERY_MAX_ATTEMPTS),
      // A sweep that ran out of time gave it its tries back.
      gte(outbox.failures, DELIVERY_MAX_ATTEMPTS),
    ),
  );
  const [total, rows] = await Promise.all([
    db.$count(outbox, failing),
    db
      .select({
        id: outbox.id,
        kind: outbox.kind,
        queuedAt: outbox.createdAt,
        failures: outbox.failures,
        lastError: outbox.lastError,
      })
      .from(outbox)
      .where(failing)
      .orderBy(asc(outbox.createdAt), asc(outbox.id))
      .limit(SHOWN),
  ]);
  return {
    total,
    jobs: rows.map(({ kind, lastError, ...row }) => ({
      ...row,
      kind: words(kind),
      error: shownError(lastError),
    })),
  };
}
