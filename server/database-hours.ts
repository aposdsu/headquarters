import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { z } from "zod";
import { getChapterSettings } from "./chapter-settings.ts";
import { now } from "./clock.ts";
import type { ErrorClient } from "./errors.ts";
import type { GoogleDeps } from "./google/client.ts";
import type { DailyTask } from "./jobs/handlers.ts";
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
export const PAID_DOLLARS_PER_CU_HOUR = 0.106;
export const TIMEOUT_MS = 10_000;
// The first days of a month say too little about its pace.
const MIN_PACE_MS = 3 * 24 * 60 * 60 * 1000;

const NeonProject = z.object({
  project: z.object({
    compute_time_seconds: z.number().nonnegative(),
    data_transfer_bytes: z.number().nonnegative(),
    consumption_period_start: z.string().datetime(),
  }),
});

export type Usage = {
  /** Compute-hours (CU-hours) used since the period started. */
  hours: number;
  transferBytes: number;
  periodStart: Date;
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
  };
}

export function periodEnd(start: Date): Date {
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1);
  return end;
}

/**
 * Where the month is heading from what's used so far: how much by its end, and
 * when the free amount runs out if that's before the month does.
 */
function projectMonth(used: number, free: number, periodStart: Date, at: Date) {
  const start = periodStart.getTime();
  const length = periodEnd(periodStart).getTime() - start;
  const elapsed = at.getTime() - start;
  if (elapsed < MIN_PACE_MS || used <= 0) {
    return { monthEnd: used, runsOutAt: null };
  }
  const monthEnd = (used / elapsed) * length;
  return {
    monthEnd,
    runsOutAt:
      monthEnd > free ? new Date(start + (free / used) * elapsed) : null,
  };
}

/** The hours the month ends on, and when the free ones run out if it's before. */
export function projectUsage({ hours, periodStart }: Usage, at: Date) {
  const { monthEnd, runsOutAt } = projectMonth(
    hours,
    FREE_CU_HOURS,
    periodStart,
    at,
  );
  return { monthEndHours: monthEnd, runsOutAt };
}

const oneDecimal = (n: number) => (Math.round(n * 10) / 10).toString();

const dayIn = (d: Date, timeZone: string) =>
  format(new TZDate(d, timeZone), "MMMM d, yyyy");

// The run-out and cost lines are placeholder copy, not yet worded by the
// designer.
function hoursMessage(usage: Usage, at: Date, timeZone: string) {
  const { monthEndHours, runsOutAt } = projectUsage(usage, at);
  const percent = Math.round((usage.hours / FREE_CU_HOURS) * 100);
  const cost = (
    Math.max(monthEndHours - usage.hours, 0) * PAID_DOLLARS_PER_CU_HOUR
  ).toFixed(2);
  const lines = [
    `Database hours: ${oneDecimal(usage.hours)} of ${FREE_CU_HOURS} hours used this month (${percent}%).`,
    runsOutAt
      ? `At this pace the free hours run out on ${dayIn(runsOutAt, timeZone)}, before the month ends, and the database stops until the month starts again.`
      : `At this pace it will use ${oneDecimal(monthEndHours)} hours by the end of the month.`,
    `Switching to Neon's paid plan for the rest of the month would cost about $${cost}. It bills every hour used after the switch, at $${PAID_DOLLARS_PER_CU_HOUR} an hour.`,
    `Data transferred this month: ${oneDecimal(usage.transferBytes / 1e9)} GB.`,
  ];
  return alertMessage(`HQ alert: database hours at ${percent}%`, lines);
}

// Placeholder copy, not yet worded by the designer.
function transferMessage(usage: Usage, at: Date, timeZone: string) {
  const used = usage.transferBytes;
  const { monthEnd, runsOutAt } = projectMonth(
    used,
    FREE_TRANSFER_BYTES,
    usage.periodStart,
    at,
  );
  const percent = Math.round((used / FREE_TRANSFER_BYTES) * 100);
  return alertMessage(`HQ alert: data transfer at ${percent}%`, [
    `Data transfer: ${gigabytes(used)} of ${gigabytes(FREE_TRANSFER_BYTES)} GB used this month (${percent}%).`,
    runsOutAt
      ? `At this pace the free data runs out on ${dayIn(runsOutAt, timeZone)}, before the month ends, and the database stops until the month starts again.`
      : `At this pace it will use ${gigabytes(monthEnd)} GB by the end of the month.`,
  ]);
}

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
      usage = await readUsage(deps.fetch ?? fetch, deps.env ?? process.env);
    } catch (error) {
      deps.errors.captureException(error, {
        properties: { source: "daily-sweep", check: "database-hours" },
      });
      return;
    }
    const at = now();
    const { timeZone } = await getChapterSettings(db);
    const period = `${KIND}:${usage.periodStart.toISOString()}:`;
    // Either one stops the database, so each has its own levels and email.
    const limits = [
      {
        prefix: period,
        used: usage.hours,
        free: FREE_CU_HOURS,
        message: hoursMessage,
      },
      {
        prefix: `${period}transfer:`,
        used: usage.transferBytes,
        free: FREE_TRANSFER_BYTES,
        message: transferMessage,
      },
    ];
    let queued = false;
    for (const { prefix, used, free, message } of limits) {
      const reached = levelsReached(alert, (used / free) * 100);
      const { runsOutAt } = projectMonth(used, free, usage.periodStart, at);
      if (alert.pace && runsOutAt) reached.push("pace");
      const sending = await queueAlertOnce(db, {
        kind: KIND,
        keys: reached.map((level) => prefix + level),
        alert,
        message: () => message(usage, at, timeZone),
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
