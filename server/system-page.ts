import { TZDate } from "@date-fns/tz";
import { addDays, addHours, startOfDay } from "date-fns";
import { and, isNotNull, isNull, sum } from "drizzle-orm";
import { z } from "zod";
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
import { storedFiles } from "./db/schema.ts";
import { emailsSentToday } from "./email/send.ts";
import { loadGoogleStatus, oldestWaiting } from "./google/status.ts";

// What the System page shows, read when it opens and never in the background.

const TRANSFER_LIMIT_BYTES = 5_000_000_000;
const HOUR_MS = 60 * 60 * 1000;
const EMAILS_PER_DAY = 2000;
const JOBS_PER_DAY = 1000;
const STORAGE_LIMIT_BYTES = 10_000_000_000;
const STORAGE_NEAR = 0.8;
// The first hours of a day say too little about its pace.
const MIN_DAY_PACE_HOURS = 3;

export type SystemPage = Awaited<ReturnType<typeof readSystemPage>>;
type Env = Record<string, string | undefined>;

/**
 * A reading, or null when it can't be had: the rest of the page still shows.
 * A service that ignores the abort signal mustn't hold the page either.
 */
async function attempt<T>(reading: () => Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      reading(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("No answer in time.")),
          TIMEOUT_MS,
        );
      }),
    ]);
  } catch (error) {
    console.error("The System page couldn't read a count", error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** When a daily limit runs out, if that's before the day does. */
function dayPace(
  used: number,
  limit: number,
  start: Date,
  end: Date,
  at: Date,
) {
  let runsOutAt: Date | null = null;
  const elapsed = at.getTime() - start.getTime();
  if (used >= limit) {
    runsOutAt = at;
  } else if (used > 0 && at >= addHours(start, MIN_DAY_PACE_HOURS)) {
    const full = new Date(start.getTime() + (limit / used) * elapsed);
    if (full < end) runsOutAt = full;
  }
  return {
    used,
    limit,
    status: runsOutAt ? ("runs-out-early" as const) : ("within-limit" as const),
    runsOutAt,
  };
}

const QStashLogs = z.object({
  cursor: z.string().optional(),
  logs: z.array(z.unknown()),
});

/**
 * Today's delivery attempts, which QStash counts against its daily limit
 * (each retry too), from its logs. QStash's day starts at midnight UTC.
 */
async function countJobs(fetchImpl: typeof fetch, env: Env, since: Date) {
  const { QSTASH_URL: base, QSTASH_TOKEN: token } = env;
  if (!base || !token) {
    throw new Error("QSTASH_URL and QSTASH_TOKEN aren't both set.");
  }
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let count = 0;
  let cursor: string | undefined;
  do {
    const url = new URL(`${base}/v2/logs`);
    url.searchParams.set("state", "ACTIVE");
    url.searchParams.set("fromDate", String(since.getTime()));
    url.searchParams.set("count", "100");
    if (cursor) url.searchParams.set("cursor", cursor);
    const response = await fetchImpl(url.toString(), {
      headers: { Authorization: `Bearer ${token}` },
      signal,
    });
    if (!response.ok) throw new Error(`QStash answered ${response.status}.`);
    const page = QStashLogs.parse(await response.json());
    count += page.logs.length;
    cursor = page.cursor;
  } while (cursor);
  return count;
}

/** The storage meter's figures, never "0.0 GB" for something small. */
export function storageFigures(usedBytes: number): string {
  const used =
    usedBytes >= 1e9
      ? `${gigabytes(usedBytes)}`
      : usedBytes >= 1e6
        ? `${Math.round(usedBytes / 1e6)} MB`
        : `${Math.ceil(usedBytes / 1e3)} KB`;
  return `${used} of ${gigabytes(STORAGE_LIMIT_BYTES)} GB`;
}

export const gigabytes = (bytes: number) => Math.round(bytes / 1e8) / 10;

type Deps = { db: Database; fetch?: typeof fetch; env?: Env };

/**
 * Starts every reading at once and hands back each one's own promise, so the
 * page can show a meter as soon as its service has answered. `all` settles
 * when they all have, with what needs a look.
 */
export function startSystemPage(deps: Deps) {
  const { db } = deps;
  const fetchImpl = deps.fetch ?? fetch;
  const env = deps.env ?? process.env;
  const readAt = now();
  const timeZone = getChapterSettings(db).then((s) => s.timeZone);

  const database = readDatabase(fetchImpl, env, readAt, timeZone);

  const emails = attempt(async () => {
    const zone = await timeZone;
    const day = startOfDay(new TZDate(readAt, zone));
    return dayPace(
      await emailsSentToday(db),
      EMAILS_PER_DAY,
      day,
      addDays(day, 1),
      readAt,
    );
  }).then((r) =>
    r ? { read: true as const, ...r } : { read: false as const },
  );

  const jobs = attempt(async () => {
    const since = new Date(readAt);
    since.setUTCHours(0, 0, 0, 0);
    const resetsAt = addHours(since, 24);
    const used = await countJobs(fetchImpl, env, since);
    return {
      ...dayPace(used, JOBS_PER_DAY, since, resetsAt, readAt),
      resetsAt,
    };
  }).then((r) =>
    r ? { read: true as const, ...r } : { read: false as const },
  );

  const storage = attempt(async () => {
    const [row] = await db
      .select({ bytes: sum(storedFiles.size) })
      .from(storedFiles)
      .where(
        and(isNull(storedFiles.deletedAt), isNotNull(storedFiles.confirmedAt)),
      );
    const usedBytes = Number(row.bytes ?? 0);
    return {
      read: true as const,
      usedBytes,
      limitBytes: STORAGE_LIMIT_BYTES,
      status:
        usedBytes >= STORAGE_LIMIT_BYTES * STORAGE_NEAR
          ? ("near-limit" as const)
          : ("within-limit" as const),
    };
  }).then((r) => r ?? { read: false as const });

  const google = attempt(async () => {
    const accounts = await loadGoogleStatus(db);
    const broken = (["sending", "calendar"] as const).filter(
      (a) => accounts[a].state === "broken",
    );
    return {
      read: true as const,
      accounts,
      waiting: {
        emails: accounts.sending.waiting,
        calendarChanges: accounts.calendar.waiting,
        oldestAt: await oldestWaiting(db, broken),
      },
    };
  }).then((r) => r ?? { read: false as const });

  const backups = newestBackupAt(db).then((newest) => {
    const age = newest ? readAt.getTime() - newest.getTime() : null;
    return {
      newestAt: newest,
      hoursAgo: age === null ? null : Math.floor(age / HOUR_MS),
      overdue: age === null || age > OVERDUE_MS,
    };
  });

  const all = Promise.all([
    timeZone,
    database,
    emails,
    jobs,
    storage,
    google,
    backups,
  ]).then(([timeZone, database, emails, jobs, storage, google, backups]) => {
    // In the boxes' order.
    const kinds = [
      !database.read
        ? "database-unreadable"
        : database.hours.runsOutAt && "compute-runs-out",
      !emails.read ? "emails-unreadable" : emails.runsOutAt && "emails-run-out",
      !jobs.read ? "jobs-unreadable" : jobs.runsOutAt && "jobs-run-out",
      !storage.read
        ? "storage-unreadable"
        : storage.status === "near-limit" && "storage-near-limit",
      google.read &&
        google.accounts.sending.state === "broken" &&
        "sending-disconnected",
      google.read &&
        google.accounts.calendar.state === "broken" &&
        "calendar-disconnected",
      !google.read && "google-unreadable",
      backups.overdue && "backup-overdue",
    ] as const;
    const needsLook = kinds.flatMap((k) =>
      typeof k === "string" ? [{ kind: k }] : [],
    );
    return {
      readAt,
      timeZone,
      database,
      emails,
      jobs,
      storage,
      google,
      backups,
      needsLook,
    };
  });

  return {
    readAt,
    timeZone,
    database,
    emails,
    jobs,
    storage,
    google,
    backups,
    all,
  };
}

export function readSystemPage(deps: Deps) {
  return startSystemPage(deps).all;
}

async function readDatabase(
  fetchImpl: typeof fetch,
  env: Env,
  readAt: Date,
  timeZone: Promise<string>,
) {
  const usage = await attempt(() => readUsage(fetchImpl, env));
  if (!usage) return { read: false as const };
  const zone = await timeZone;
  const { monthEndHours, runsOutAt } = projectUsage(usage, readAt);
  return {
    read: true as const,
    hours: {
      used: usage.hours,
      limit: FREE_CU_HOURS,
      status: runsOutAt
        ? ("runs-out-early" as const)
        : ("within-limit" as const),
      runsOutAt,
      runsOutOn: runsOutAt
        ? formatChapterTime(runsOutAt, zone, "yyyy-MM-dd")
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
}
