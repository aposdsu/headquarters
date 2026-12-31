import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { z } from "zod";
import { appName, getChapterSettings } from "./chapter-settings.ts";
import { now } from "./clock.ts";
import type { ErrorClient } from "./errors.ts";
import type { GoogleDeps } from "./google/client.ts";
import type { DailyTask } from "./jobs/handlers.ts";
import { outsideFetch } from "./mocks/outside.ts";
import { deliverSoon, type Handlers } from "./jobs/outbox.ts";
import {
  alertEmailHandlers,
  alertMessage,
  getAlertSettings,
  gigabytes,
  levelsReached,
  queueAlertOnce,
} from "./meter-alerts.ts";

// The database-hours alert: Neon's free plan stops the database when the
// month's hours run out, or the data it may send out does, so the daily sweep
// reads both from Neon's project details endpoint, the only usage Neon's free
// plan reports. It emails the people the system admin chose at the chosen levels
// of each, or once the month is on pace to run out, one email about each.

const KIND = "database-hours-alert";
export const FREE_CU_HOURS = 100;
export const FREE_TRANSFER_BYTES = 5_000_000_000;
const PAID_DOLLARS_PER_CU_HOUR = 0.106;
export const TIMEOUT_MS = 10_000;
// The first days of a month say too little about its pace.
const MIN_PACE_MS = 3 * 24 * 60 * 60 * 1000;

const NeonProject = z.object({
  project: z.object({
    compute_time_seconds: z.number().nonnegative(),
    data_transfer_bytes: z.number().nonnegative(),
    consumption_period_start: z.string().datetime(),
    // The project's storage, every branch's together.
    synthetic_storage_size: z.number().nonnegative().optional(),
  }),
});

export type Usage = {
  /** Compute-hours (CU-hours) used since the period started. */
  hours: number;
  transferBytes: number;
  periodStart: Date;
  storageBytes?: number;
};

export async function readUsage(
  fetchImpl: typeof fetch,
  env: Record<string, string | undefined>,
): Promise<Usage> {
  const { NEON_API_KEY: key, NEON_PROJECT_ID: id } = env;
  // Tests point this at a fake Neon.
  const base = env.NEON_API_URL || "https://console.neon.tech/api/v2";
  if (!key || !id) {
    throw new Error("NEON_API_KEY and NEON_PROJECT_ID aren't both set.");
  }
  const response = await fetchImpl(
    `${base}/projects/${encodeURIComponent(id)}`,
    {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
  );
  if (!response.ok) throw new Error(`Neon answered ${response.status}.`);
  const { project } = NeonProject.parse(await response.json());
  return {
    hours: project.compute_time_seconds / 3600,
    transferBytes: project.data_transfer_bytes,
    periodStart: new Date(project.consumption_period_start),
    ...(project.synthetic_storage_size !== undefined && {
      storageBytes: project.synthetic_storage_size,
    }),
  };
}

const NeonOperations = z.object({
  operations: z.array(
    z.object({
      action: z.string(),
      status: z.string(),
      created_at: z.string().datetime(),
      total_duration_ms: z.number().nonnegative().optional(),
    }),
  ),
});

export type Operation = {
  action: string;
  failed: boolean;
  at: Date;
  durationMs: number | null;
};

/** The project's newest operations, such as the database waking or sleeping. */
export async function readOperations(
  fetchImpl: typeof fetch,
  env: Record<string, string | undefined>,
  count: number,
): Promise<Operation[]> {
  const { NEON_API_KEY: key, NEON_PROJECT_ID: id } = env;
  const base = env.NEON_API_URL || "https://console.neon.tech/api/v2";
  if (!key || !id) {
    throw new Error("NEON_API_KEY and NEON_PROJECT_ID aren't both set.");
  }
  const response = await fetchImpl(
    `${base}/projects/${encodeURIComponent(id)}/operations?limit=${count}`,
    {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
  );
  if (!response.ok) throw new Error(`Neon answered ${response.status}.`);
  const { operations } = NeonOperations.parse(await response.json());
  return operations.map((o) => ({
    action: o.action,
    failed: o.status === "failed" || o.status === "error",
    at: new Date(o.created_at),
    durationMs: o.total_duration_ms ?? null,
  }));
}

export function periodEnd(start: Date): Date {
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1);
  return end;
}

/**
 * Where the month is heading from what's used so far: how much by its end, and
 * when the free amount runs out if that's before the month does. Null in the
 * month's first days, which say too little about it.
 */
export function projectMonth(
  used: number,
  free: number,
  periodStart: Date,
  at: Date,
): { monthEnd: number; runsOutAt: Date | null } | null {
  const start = periodStart.getTime();
  const elapsed = at.getTime() - start;
  if (elapsed < MIN_PACE_MS) return null;
  const length = periodEnd(periodStart).getTime() - start;
  const monthEnd = (used / elapsed) * length;
  return {
    monthEnd,
    runsOutAt:
      monthEnd > free ? new Date(start + (free / used) * elapsed) : null,
  };
}

/** What the paid plan would cost for the hours still to come this month. */
export const paidCost = (hours: number, monthEnd: number) =>
  Math.max(monthEnd - hours, 0) * PAID_DOLLARS_PER_CU_HOUR;

/** One of the two things that stop the database once the month's free amount is used. */
type Limit = {
  name: string;
  used: number;
  free: number;
  /** "80 of 100 hours" */
  figures: (used: number) => string;
};

/**
 * What happens when a limit runs out, and what avoids it. Either email gives the
 * paid plan's price from the hours, which are what it bills. When Neon's month
 * starts again that same day, the plan isn't worth it for the hours between.
 */
function runOutWords(
  app: string,
  runsOutAt: Date,
  usage: Usage,
  at: Date,
  inZone: (d: Date, pattern: string) => string,
): string {
  const backAt = periodEnd(usage.periodStart);
  const on = inZone(runsOutAt, "MMMM d");
  const back = inZone(backAt, "MMMM d");
  if (on === back) {
    return `At this pace it runs out on ${on}, the same day Neon's month starts again. ${app} stops working for everyone until ${inZone(backAt, "h:mm a")} that day.`;
  }
  const hours =
    projectMonth(usage.hours, FREE_CU_HOURS, usage.periodStart, at)?.monthEnd ??
    usage.hours;
  const dollars = (from: number) => `$${paidCost(from, hours).toFixed(2)}`;
  return [
    `At this pace it runs out on ${on}, and ${app} stops working for everyone until ${back}.`,
    `Moving ${app} to Neon's paid plan before then avoids it.`,
    `That plan bills every hour the database is awake: about ${dollars(usage.hours)} for the rest of ${inZone(runsOutAt, "MMMM")}, and about ${dollars(0)} for a full month.`,
  ].join(" ");
}

function limitMessage(
  app: string,
  limit: Limit,
  usage: Usage,
  at: Date,
  timeZone: string,
) {
  const { name, used, free, figures } = limit;
  const inZone = (d: Date, pattern: string) =>
    format(new TZDate(d, timeZone), pattern);
  const percent = Math.round((used / free) * 100);
  const lines = [`${name}: ${figures(used)} used this month (${percent}%).`];
  const pace = projectMonth(used, free, usage.periodStart, at);
  if (pace?.runsOutAt) {
    lines.push(runOutWords(app, pace.runsOutAt, usage, at, inZone));
  } else if (pace) {
    lines.push(`At this pace it ends the month at ${figures(pace.monthEnd)}.`);
  }
  return alertMessage(app, `${name.toLowerCase()} at ${percent}%`, lines);
}

const oneDecimal = (n: number) => (Math.round(n * 10) / 10).toString();

/**
 * The daily check. A Neon failure goes to error tracking and the task still
 * resolves, so the sweep's other work runs and QStash doesn't repeat it. A
 * database error still throws, so a retry can help.
 */
export function checkDatabaseHours(deps: {
  errors: ErrorClient;
  fetch?: typeof fetch;
  env?: Record<string, string | undefined>;
}): DailyTask {
  return async ({ db, qstash }) => {
    const alert = (await getAlertSettings(db))["database-hours"];
    if (!alert.on) return;
    let usage: Usage;
    try {
      const env = deps.env ?? process.env;
      usage = await readUsage(
        deps.fetch ?? (env.NEON_API_URL ? fetch : outsideFetch),
        env,
      );
    } catch (error) {
      deps.errors.captureException(error, {
        properties: { source: "daily-sweep", check: "database-hours" },
      });
      return;
    }
    const at = now();
    const settings = await getChapterSettings(db);
    const { timeZone } = settings;
    const period = `${KIND}:${usage.periodStart.toISOString()}:`;
    // Either one stops the database, so each has its own levels and email.
    const limits: (Limit & { prefix: string })[] = [
      {
        prefix: period,
        name: "Database hours",
        used: usage.hours,
        free: FREE_CU_HOURS,
        figures: (hours) => `${oneDecimal(hours)} of ${FREE_CU_HOURS} hours`,
      },
      {
        prefix: `${period}transfer:`,
        name: "Data transfer",
        used: usage.transferBytes,
        free: FREE_TRANSFER_BYTES,
        figures: (bytes) =>
          `${gigabytes(bytes)} of ${gigabytes(FREE_TRANSFER_BYTES)} GB`,
      },
    ];
    let queued = false;
    for (const limit of limits) {
      const { prefix, used, free } = limit;
      const reached = levelsReached(alert, (used / free) * 100);
      const pace = projectMonth(used, free, usage.periodStart, at);
      if (alert.pace && pace?.runsOutAt) reached.push("pace");
      const sending = await queueAlertOnce(db, {
        kind: KIND,
        keys: reached.map((level) => prefix + level),
        alert,
        message: () =>
          limitMessage(appName(settings), limit, usage, at, timeZone),
      });
      queued ||= sending;
    }
    if (!queued) return;
    // The sweep delivers the outbox before it runs its tasks, so ask for
    // a delivery now rather than leave the email for the next one.
    await deliverSoon(qstash);
  };
}

/** Sends the alert's emails. */
export const databaseHoursHandlers = (
  deps: { google?: GoogleDeps } = {},
): Handlers => alertEmailHandlers(KIND, deps);
