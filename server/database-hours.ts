import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { eq, like } from "drizzle-orm";
import { z } from "zod";
import { getChapterSettings } from "./chapter-settings.ts";
import { now } from "./clock.ts";
import { accounts, chapterSettings, outbox } from "./db/schema.ts";
import { sendEmails, type Email } from "./email/send.ts";
import type { ErrorClient } from "./errors.ts";
import type { GoogleDeps } from "./google/client.ts";
import type { DailyTask } from "./jobs/handlers.ts";
import { deliverSoon, queueSideEffect, type Handlers } from "./jobs/outbox.ts";

// The database-hours alert: Neon's free plan stops the database when the
// month's hours run out, so the daily sweep reads the
// month's compute hours from Neon's project details endpoint, the only usage
// Neon's free plan reports, and emails the system admin and the advisor at 50%
// and 80% of the month's hours, or once the month is on pace to run out.

const KIND = "database-hours-alert";
export const FREE_CU_HOURS = 100;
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

const Payload = z.object({
  jobKey: z.string().min(1),
  emails: z.array(
    z.object({
      address: z.string().min(1),
      subject: z.string(),
      text: z.string(),
      html: z.string(),
    }),
  ),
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
 * Where the month is heading from the hours used so far: the hours it ends
 * on, and when the free hours run out if that's before the month does.
 */
export function projectUsage(usage: Usage, at: Date) {
  const start = usage.periodStart.getTime();
  const length = periodEnd(usage.periodStart).getTime() - start;
  const elapsed = at.getTime() - start;
  if (elapsed < MIN_PACE_MS || usage.hours <= 0) {
    return { monthEndHours: usage.hours, runsOutAt: null };
  }
  const monthEndHours = (usage.hours / elapsed) * length;
  const runsOutAt =
    monthEndHours > FREE_CU_HOURS
      ? new Date(start + (FREE_CU_HOURS / usage.hours) * elapsed)
      : null;
  return { monthEndHours, runsOutAt };
}

function levelReached(hours: number): 50 | 80 | null {
  const percent = (hours / FREE_CU_HOURS) * 100;
  if (percent >= 80) return 80;
  if (percent >= 50) return 50;
  return null;
}

const oneDecimal = (n: number) => (Math.round(n * 10) / 10).toString();

// Placeholder copy, not yet worded by the designer.
function composeMessage(usage: Usage, at: Date, timeZone: string) {
  const { monthEndHours, runsOutAt } = projectUsage(usage, at);
  const day = (d: Date) => format(new TZDate(d, timeZone), "MMMM d, yyyy");
  const percent = Math.round((usage.hours / FREE_CU_HOURS) * 100);
  const cost = (
    Math.max(monthEndHours - usage.hours, 0) * PAID_DOLLARS_PER_CU_HOUR
  ).toFixed(2);
  const lines = [
    `HQ's database has used ${oneDecimal(usage.hours)} of its ${FREE_CU_HOURS} free hours this month (${percent}%).`,
    runsOutAt
      ? `At this pace the free hours run out on ${day(runsOutAt)}, before the month ends, and the database stops until the month starts again.`
      : `At this pace it will use ${oneDecimal(monthEndHours)} hours by the end of the month.`,
    `Switching to Neon's paid plan for the rest of the month would cost about $${cost}. It bills every hour used after the switch, at $${PAID_DOLLARS_PER_CU_HOUR} an hour.`,
    `Data transferred this month: ${oneDecimal(usage.transferBytes / 1e9)} GB.`,
  ];
  const escape = (s: string) =>
    s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return {
    subject: runsOutAt
      ? `HQ's database is on pace to run out of hours on ${day(runsOutAt)}`
      : `HQ's database has used ${percent}% of its hours`,
    text: lines.join("\n\n"),
    html: lines.map((l) => `<p>${escape(l)}</p>`).join("\n"),
  };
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
    const prefix = `${KIND}:${usage.periodStart.toISOString()}:`;
    const level = levelReached(usage.hours);
    const onPace = projectUsage(usage, at).runsOutAt !== null;

    // What was already sent this month is the outbox rows queued for it.
    const sent = new Set(
      (
        await db
          .select({ key: outbox.key })
          .from(outbox)
          .where(like(outbox.key, `${prefix}%`))
      ).map((row) => row.key.slice(prefix.length)),
    );
    const newKeys: string[] = [];
    if (level !== null && !sent.has(String(level))) {
      newKeys.push(String(level));
      // A jump straight past 50% to 80% sends once; 50% counts as sent too.
      if (level === 80 && !sent.has("50")) newKeys.push("50");
    }
    if (onPace && !sent.has("pace")) newKeys.push("pace");
    if (newKeys.length === 0) return;

    const { timeZone } = await getChapterSettings(db);
    const [admins, advisor] = await Promise.all([
      db
        .select({ email: accounts.email })
        .from(accounts)
        .where(eq(accounts.isSystemAdmin, true)),
      db
        .select({ value: chapterSettings.value })
        .from(chapterSettings)
        .where(eq(chapterSettings.name, "advisorEmail")),
    ]);
    const addresses = [
      ...new Set(
        [...admins.map((a) => a.email), ...advisor.map((a) => a.value)]
          .map((a) => a.trim())
          .filter(Boolean),
      ),
    ];
    const message = composeMessage(usage, at, timeZone);
    // One email per check, however many reasons apply: the first key carries
    // it and the others only record that their level or pace was handled.
    await db.transaction(async (tx) => {
      for (const [i, key] of newKeys.entries()) {
        await queueSideEffect(tx, {
          key: prefix + key,
          kind: KIND,
          payload: {
            jobKey: prefix + newKeys[0],
            emails:
              i === 0
                ? addresses.map((address) => ({ address, ...message }))
                : [],
          },
        });
      }
    });
    // The sweep delivers the outbox before it runs its tasks, so ask for
    // a delivery now rather than leave the email for the next one.
    await deliverSoon(qstash);
  };
}

/** Sends the alert's emails; a retried row skips whoever already got one. */
export function databaseHoursHandlers(
  deps: { google?: GoogleDeps } = {},
): Handlers {
  return {
    [KIND]: async ({ payload, step, db }) => {
      const { jobKey, emails } = Payload.parse(payload);
      await step("send", async () => {
        const list: Email[] = emails.map((e) => ({
          kind: KIND,
          to: { address: e.address },
          subject: e.subject,
          text: e.text,
          html: e.html,
        }));
        await sendEmails({ db, jobKey, emails: list }, deps.google);
      });
    },
  };
}
