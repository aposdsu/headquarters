import { getChapterSettings } from "./chapter-settings.ts";
import { formatChapterTime } from "./chapter-time.ts";
import { now } from "./clock.ts";
import {
  FREE_CU_HOURS,
  PAID_DOLLARS_PER_CU_HOUR,
  TIMEOUT_MS,
  periodEnd,
  projectUsage,
  readUsage,
} from "./database-hours.ts";
import { newestBackupAt, OVERDUE_MS } from "./backups.ts";
import type { Database } from "./db/index.ts";

// What the System page shows, read when it opens and never in the background.

const TRANSFER_LIMIT_BYTES = 5_000_000_000;
const HOUR_MS = 60 * 60 * 1000;

export type SystemPage = Awaited<ReturnType<typeof readSystemPage>>;

/** Neon's reading, or null when it can't be had: the rest of the page still shows. */
async function readNeon(
  fetchImpl: typeof fetch,
  env: Record<string, string | undefined>,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // A fetch that ignores its abort signal mustn't hold the page.
    return await Promise.race([
      readUsage(fetchImpl, env),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Neon didn't answer in time.")),
          TIMEOUT_MS,
        );
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function readSystemPage(deps: {
  db: Database;
  fetch?: typeof fetch;
  env?: Record<string, string | undefined>;
}) {
  const readAt = now();
  const [usage, newest, { timeZone }] = await Promise.all([
    readNeon(deps.fetch ?? fetch, deps.env ?? process.env),
    newestBackupAt(deps.db),
    getChapterSettings(deps.db),
  ]);

  const needsLook: {
    kind: "compute-runs-out" | "backup-overdue" | "database-unreadable";
  }[] = [];

  let database:
    | { read: false }
    | {
        read: true;
        hours: {
          used: number;
          limit: number;
          status: "within-limit" | "runs-out-early";
          runsOutAt: Date | null;
          runsOutOn: string | null;
          paidCost: number | null;
          resetsAt: Date;
        };
        transfer: { usedBytes: number; limitBytes: number };
      };
  if (!usage) {
    database = { read: false };
    needsLook.push({ kind: "database-unreadable" });
  } else {
    const { monthEndHours, runsOutAt } = projectUsage(usage, readAt);
    database = {
      read: true,
      hours: {
        used: usage.hours,
        limit: FREE_CU_HOURS,
        status: runsOutAt ? "runs-out-early" : "within-limit",
        runsOutAt,
        runsOutOn: runsOutAt
          ? formatChapterTime(runsOutAt, timeZone, "yyyy-MM-dd")
          : null,
        paidCost: runsOutAt
          ? Math.max(monthEndHours - usage.hours, 0) * PAID_DOLLARS_PER_CU_HOUR
          : null,
        resetsAt: periodEnd(usage.periodStart),
      },
      transfer: {
        usedBytes: usage.transferBytes,
        limitBytes: TRANSFER_LIMIT_BYTES,
      },
    };
    if (runsOutAt) needsLook.push({ kind: "compute-runs-out" });
  }

  const age = newest ? readAt.getTime() - newest.getTime() : null;
  const overdue = age === null || age > OVERDUE_MS;
  if (overdue) needsLook.push({ kind: "backup-overdue" });

  return {
    readAt,
    timeZone,
    database,
    backups: {
      newestAt: newest,
      hoursAgo: age === null ? null : Math.floor(age / HOUR_MS),
      overdue,
    },
    needsLook,
  };
}
