import { TZDate } from "@date-fns/tz";
import { addDays, addHours, startOfDay } from "date-fns";
import {
  CHAPTER_SETTING_DEFAULTS,
  getChapterSettings,
} from "./chapter-settings.ts";
import { formatChapterTime } from "./chapter-time.ts";
import { now } from "./clock.ts";
import {
  FREE_CU_HOURS,
  FREE_TRANSFER_BYTES,
  TIMEOUT_MS,
  paidCost,
  periodEnd,
  projectMonth,
  readUsage,
  type Usage,
} from "./database-hours.ts";
import { lastNeonUsage, neonUsage } from "./services/readings.ts";
import { newestBackupAt, nextBackupAt, OVERDUE_MS } from "./backups.ts";
import type { Database } from "./db/index.ts";
import { failedJobs } from "./jobs/failed-jobs.ts";
import { countJobsWaiting } from "./jobs/stopped-jobs.ts";
import { stopsOf } from "./stopped.ts";
import { emailLimit } from "./email/limit.ts";
import { emailsSentToday } from "./email/send.ts";
import { errorsRefusedAt } from "./error-quota.ts";
import type { GoogleAccount } from "./google/accounts.ts";
import { tryNewAccess } from "./google/ask-again.ts";
import {
  loadGoogleStatus,
  oldestWaiting,
  type AccountStatus,
} from "./google/status.ts";
import { cannotWork } from "./google/warning.ts";
import { jobCallsToday } from "./jobs/routes.ts";
import { logError } from "./log.ts";
import { EMAILS_A_DAY, JOBS_A_DAY, STORAGE_BYTES } from "./meter-alerts.ts";
import { messageUsage } from "./messages/usage.ts";
import { outsideFetch } from "./mocks/outside.ts";
import { loadPushStatus } from "./notifications/push-refusals.ts";
import { getStorageUsed, getUnrecordedFiles } from "./storage/check.ts";

// What the System page shows, read when it opens and never in the background.

const HOUR_MS = 60 * 60 * 1000;
const STORAGE_NEAR = 0.8;
// The first hours of a day say too little about its pace.
const MIN_DAY_PACE_HOURS = 3;
// PostHog's month has started again by then, whatever day it starts on.
const REFUSED_LOOK_MS = 31 * 24 * HOUR_MS;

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
    logError("The System page couldn't read a count", error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const dayStatus = (used: number, limit: number, runsOutAt: Date | null) =>
  used >= limit
    ? ("limit-reached" as const)
    : runsOutAt
      ? ("runs-out-early" as const)
      : ("within-limit" as const);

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
  return { used, limit, status: dayStatus(used, limit, runsOutAt), runsOutAt };
}

export { storageFigures } from "./meter-alerts.ts";

/** What needs a look about one of HQ's Google accounts, if anything does. */
function accountTrouble<A extends GoogleAccount>(
  account: A,
  {
    state,
    cantSend,
    waiting,
  }: Pick<AccountStatus, "state" | "cantSend" | "waiting">,
) {
  // Only once something needs it: a new chapter isn't asked to before.
  if (state === "never")
    return waiting > 0 && (`${account}-not-set-up` as const);
  if (state === "broken") return `${account}-disconnected` as const;
  if (state === "refused") return `${account}-not-working` as const;
  return cantSend === true && ("sending-cant-send" as const);
}

/**
 * The jobs that keep failing, or null when they can't be read. Not one of the
 * page's other readings: only the system admin may see it.
 */
export const readFailedJobs = (db: Database) => attempt(() => failedJobs(db));

type Deps = { db: Database; fetch?: typeof fetch; env?: Env };

/**
 * Starts every reading at once and hands back each one's own promise, so the
 * page can show a meter as soon as its service has answered. `all` settles
 * when they all have, with what needs a look.
 */
export function startSystemPage(deps: Deps) {
  const { db } = deps;
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetch ?? (env.NEON_API_URL ? fetch : outsideFetch);
  const readAt = now();
  const chapterZone = getChapterSettings(db).then((s) => s.timeZone);
  const zoneRead = attempt(() => chapterZone);
  // The page shows its times in this one when the chapter's can't be read.
  const timeZone = zoneRead.then((z) => z ?? CHAPTER_SETTING_DEFAULTS.timeZone);

  // Neon is read through the kept answer, so a visit within 30 seconds of
  // another page's reading doesn't ask Neon again. A caller that brings its
  // own fetch reads directly.
  const readNeon = () =>
    deps.fetch ? readUsage(fetchImpl, env) : neonUsage(db, env);
  const database = readDatabase(readNeon, readAt, timeZone);

  const google = attempt(async () => {
    await tryNewAccess(db, { env, fetch: deps.fetch });
    const accounts = await loadGoogleStatus(db, env);
    const held = (["sending", "calendar"] as const).filter(
      (a) => accounts[a].waiting > 0,
    );
    return {
      read: true as const,
      accounts,
      waiting: {
        emails: accounts.sending.waiting,
        calendarChanges: accounts.calendar.waiting,
        oldestAt: await oldestWaiting(db, held),
      },
    };
  }).then((r) => r ?? { read: false as const });

  const emails = attempt(async () => {
    // The chapter's own: another zone's midnight would count another day.
    const zone = await chapterZone;
    const day = startOfDay(new TZDate(readAt, zone));
    // What Gmail itself says, which counts whatever HQ's own count is.
    const connection = await google;
    const held =
      connection.read && cannotWork(connection.accounts.sending)
        ? null
        : await emailLimit(db);
    return {
      ...dayPace(
        await emailsSentToday(db),
        EMAILS_A_DAY,
        day,
        addDays(day, 1),
        readAt,
      ),
      ...(held && { held }),
    };
  }).then((r) =>
    r ? { read: true as const, ...r } : { read: false as const },
  );

  const jobs = attempt(async () => {
    const since = new Date(readAt);
    since.setUTCHours(0, 0, 0, 0);
    const resetsAt = addHours(since, 24);
    const [stop] = await stopsOf(db, ["jobs"]);
    return {
      ...dayPace(await jobCallsToday(db), JOBS_A_DAY, since, resetsAt, readAt),
      resetsAt,
      // QStash refuses HQ's token.
      ...(stop && {
        stopped: { since: stop.since, waiting: await countJobsWaiting(db) },
      }),
    };
  }).then((r) =>
    r ? { read: true as const, ...r } : { read: false as const },
  );

  const storage = attempt(async () => {
    const usedBytes = await getStorageUsed(db);
    return {
      read: true as const,
      usedBytes,
      limitBytes: STORAGE_BYTES,
      status:
        usedBytes > STORAGE_BYTES
          ? ("over-limit" as const)
          : usedBytes >= STORAGE_BYTES * STORAGE_NEAR
            ? ("near-limit" as const)
            : ("within-limit" as const),
    };
  }).then((r) => r ?? { read: false as const });

  const unrecordedFiles = attempt(
    async () => (await getUnrecordedFiles(db)).length,
  );

  const backups = attempt(async () => {
    const newest = await newestBackupAt(db);
    const age = newest ? readAt.getTime() - newest.getTime() : null;
    return {
      read: true as const,
      newestAt: newest,
      hoursAgo: age === null ? null : Math.floor(age / HOUR_MS),
      // Overdue counts from the first backup: a new copy's first day isn't late.
      overdue: age !== null && age > OVERDUE_MS,
      firstAt: newest ? null : nextBackupAt(readAt),
    };
  }).then((r) => r ?? { read: false as const });

  // Saved by the daily sweep, so nothing is asked of Cloudflare here. Null
  // while Messages is off for everyone.
  const messages = attempt(async () => ({
    usage: await messageUsage(db, env),
  })).then((r) =>
    r ? r.usage : { read: false as const, why: "no-answer" as const },
  );

  const push = attempt(async () => ({
    read: true as const,
    ...(await loadPushStatus(db, env)),
  })).then((r) => r ?? { read: false as const });

  const errors = attempt(async () => ({
    read: true as const,
    refusedAt: await errorsRefusedAt(db),
  })).then((r) => r ?? { read: false as const });

  // The page's whole reading, with the database's as given: the fresh one, or
  // the last kept one to show while the fresh one is still being asked for.
  const combine = (databaseReading: typeof database) =>
    Promise.all([
      zoneRead,
      timeZone,
      databaseReading,
      emails,
      jobs,
      storage,
      unrecordedFiles,
      google,
      backups,
      messages,
      push,
      errors,
    ]).then((readings) => {
      const [
        zoneRead,
        timeZone,
        database,
        emails,
        jobs,
        storage,
        unrecordedFiles,
        google,
        backups,
        messages,
        push,
        errors,
      ] = readings;
      // In the boxes' order, after what the whole page rests on.
      const kinds = [
        !zoneRead && "time-zone-unreadable",
        !database.read
          ? "database-unreadable"
          : database.hours.status !== "within-limit" && "compute-runs-out",
        database.read &&
          (database.transfer.status === "limit-reached"
            ? "transfer-used-up"
            : database.transfer.status === "runs-out-early" &&
              "transfer-runs-out"),
        !emails.read
          ? "emails-unreadable"
          : emails.held
            ? "emails-held"
            : emails.runsOutAt && "emails-run-out",
        !jobs.read
          ? "jobs-unreadable"
          : jobs.stopped
            ? "jobs-not-working"
            : jobs.runsOutAt && "jobs-run-out",
        !storage.read
          ? "storage-unreadable"
          : storage.status === "over-limit"
            ? "storage-over-limit"
            : storage.status === "near-limit" && "storage-near-limit",
        // One for all of them, since the same setting stops every account.
        google.read &&
          Object.values(google.accounts).some(
            (a) => a.state === "not-working",
          ) &&
          "google-not-working",
        google.read && accountTrouble("sending", google.accounts.sending),
        google.read && accountTrouble("calendar", google.accounts.calendar),
        google.read && accountTrouble("files", google.accounts.files),
        google.read &&
          google.accounts.calendar.state === "paused" &&
          "calendar-paused",
        !google.read && "google-unreadable",
        !backups.read
          ? "backups-unreadable"
          : backups.overdue && "backup-overdue",
        messages &&
          (messages.read
            ? messages.limits.some((l) => l.status !== "within-limit") &&
              "messages-near-limit"
            : messages.why === "no-answer" && "messages-unreadable"),
        push.read &&
          (push.keysWrong || push.refused.length > 0) &&
          "push-refused",
        push.read && push.otherKey > 0 && "push-other-key",
        !errors.read
          ? "errors-unreadable"
          : errors.refusedAt &&
            readAt.getTime() - errors.refusedAt.getTime() <= REFUSED_LOOK_MS &&
            "errors-refused",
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
        unrecordedFiles,
        google,
        backups,
        messages,
        push,
        errors,
        needsLook,
      };
    });

  const all = combine(database);
  // What the page showed last time, for while `all` waits on Neon. Null when
  // Neon was never read, or when the caller brings its own fetch.
  const last = deps.fetch
    ? Promise.resolve(null)
    : attempt(() => lastNeonUsage(db)).then((usage) =>
        usage
          ? combine(
              readDatabase(() => Promise.resolve(usage), readAt, timeZone),
            )
          : null,
      );

  return {
    readAt,
    timeZone,
    database,
    emails,
    jobs,
    storage,
    unrecordedFiles,
    google,
    backups,
    messages,
    push,
    errors,
    all,
    last,
  };
}

export function readSystemPage(deps: Deps) {
  return startSystemPage(deps).all;
}

async function readDatabase(
  readNeon: () => Promise<Usage>,
  readAt: Date,
  timeZone: Promise<string>,
) {
  const usage = await attempt(readNeon);
  if (!usage) return { read: false as const };
  const zone = await timeZone;
  const pace = (used: number, free: number) =>
    projectMonth(used, free, usage.periodStart, readAt);
  const hoursPace = pace(usage.hours, FREE_CU_HOURS);
  const runsOutAt = hoursPace?.runsOutAt ?? null;
  const transferRunsOutAt =
    pace(usage.transferBytes, FREE_TRANSFER_BYTES)?.runsOutAt ?? null;
  return {
    read: true as const,
    hours: {
      used: usage.hours,
      limit: FREE_CU_HOURS,
      status: dayStatus(usage.hours, FREE_CU_HOURS, runsOutAt),
      runsOutAt,
      runsOutOn: runsOutAt
        ? formatChapterTime(runsOutAt, zone, "yyyy-MM-dd")
        : null,
      paidCost:
        hoursPace && runsOutAt
          ? paidCost(usage.hours, hoursPace.monthEnd)
          : null,
      resetsAt: periodEnd(usage.periodStart),
    },
    transfer: {
      usedBytes: usage.transferBytes,
      limitBytes: FREE_TRANSFER_BYTES,
      status: dayStatus(
        usage.transferBytes,
        FREE_TRANSFER_BYTES,
        transferRunsOutAt,
      ),
      runsOutAt: transferRunsOutAt,
    },
  };
}
