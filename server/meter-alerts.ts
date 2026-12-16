import { TZDate } from "@date-fns/tz";
import { addDays, format, startOfDay, subDays } from "date-fns";
import { and, count, eq, gte, inArray, isNull, lt, sum } from "drizzle-orm";
import { z } from "zod";
import {
  ALERT_DEFAULTS,
  METER_LABELS,
  METERS,
  type Alert,
  type Meter,
} from "../lib/alerts.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  accounts,
  chapterSettings,
  emailSends,
  jobCalls,
  members,
  outbox,
  storedFiles,
} from "./db/schema.ts";
import { sendEmails, type Email } from "./email/send.ts";
import type { GoogleDeps } from "./google/client.ts";
import type { DailyTask } from "./jobs/handlers.ts";
import { deliverSoon, queueSideEffect, type Handlers } from "./jobs/outbox.ts";

// The usage alerts: the system admin's choices for each meter, who gets one,
// and the daily sweep's check of the meters that count emails, background jobs
// and stored files. Database hours are checked in database-hours.ts.

const rowName = (meter: Meter) => `alert:${meter}`;

export async function getAlertSettings(
  db: Database,
): Promise<Record<Meter, Alert>> {
  const rows = await db
    .select()
    .from(chapterSettings)
    .where(inArray(chapterSettings.name, METERS.map(rowName)));
  const saved = new Map(rows.map((r) => [r.name, r.value]));
  return Object.fromEntries(
    METERS.map((meter) => [
      meter,
      {
        ...ALERT_DEFAULTS[meter],
        ...JSON.parse(saved.get(rowName(meter)) ?? "{}"),
      },
    ]),
  ) as Record<Meter, Alert>;
}

export async function storeAlert(db: Database, meter: Meter, alert: Alert) {
  const value = JSON.stringify(alert);
  await db
    .insert(chapterSettings)
    .values({ name: rowName(meter), value })
    .onConflictDoUpdate({ target: chapterSettings.name, set: { value } });
}

/** The addresses the system admin and the advisor get email at. */
export async function ownerAddresses(db: Database) {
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
  return {
    me: admins.map((a) => a.email),
    advisor: advisor.map((a) => a.value),
  };
}

/** Where an alert's email goes, each address once. */
export async function alertAddresses(
  db: Database,
  alert: Alert,
): Promise<string[]> {
  const owners = await ownerAddresses(db);
  const chosen = alert.memberIds.length
    ? await db
        .select({ email: members.email })
        .from(members)
        .where(inArray(members.id, alert.memberIds))
    : [];
  return [
    ...new Set(
      [
        ...(alert.me ? owners.me : []),
        ...(alert.advisor ? owners.advisor : []),
        ...chosen.map((m) => m.email ?? ""),
      ]
        .map((a) => a.trim())
        .filter(Boolean),
    ),
  ];
}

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

/** Sends an alert's queued emails; a retried row skips whoever already got one. */
export function alertEmailHandlers(
  kind: string,
  deps: { google?: GoogleDeps } = {},
): Handlers {
  return {
    [kind]: async ({ payload, step, db }) => {
      const { jobKey, emails } = Payload.parse(payload);
      await step("send", async () => {
        const list: Email[] = emails.map((e) => ({
          kind,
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

const KIND = "usage-alert";

export const meterAlertHandlers = (deps: { google?: GoogleDeps } = {}) =>
  alertEmailHandlers(KIND, deps);

// The free plans' limits.
const EMAILS_A_DAY = 2_000;
const JOBS_A_DAY = 1_000;
const STORAGE_BYTES = 10_000_000_000;

/** One count against its limit, for the day or month it's counted over. */
type Reading = { period: string; used: number; limit: number };

// The sweep runs once a day, early, so a daily count passed after it would
// never be seen: each sweep reads the day so far and the day before.
const READINGS: Record<
  Exclude<Meter, "database-hours">,
  (db: Database, at: Date, timeZone: string) => Promise<Reading[]>
> = {
  // QStash's day, and its daily limit, run on UTC.
  jobs: async (db, at) => {
    const days = [subDays(at, 1), at].map((d) => d.toISOString().slice(0, 10));
    const rows = await db
      .select()
      .from(jobCalls)
      .where(inArray(jobCalls.day, days));
    return rows.map((r) => ({
      period: r.day,
      used: r.calls,
      limit: JOBS_A_DAY,
    }));
  },
  emails: async (db, at, timeZone) => {
    const today = startOfDay(new TZDate(at, timeZone));
    return Promise.all(
      [subDays(today, 1), today].map(async (start) => {
        const [row] = await db
          .select({ sent: count() })
          .from(emailSends)
          .where(
            and(
              gte(emailSends.sentAt, new Date(start.getTime())),
              lt(emailSends.sentAt, new Date(addDays(start, 1).getTime())),
            ),
          );
        return {
          period: format(start, "yyyy-MM-dd"),
          used: row.sent,
          limit: EMAILS_A_DAY,
        };
      }),
    );
  },
  // Storage never resets, so it reminds once a month while it's over a level.
  storage: async (db, at, timeZone) => {
    const [row] = await db
      .select({ bytes: sum(storedFiles.size) })
      .from(storedFiles)
      .where(isNull(storedFiles.deletedAt));
    return [
      {
        period: format(new TZDate(at, timeZone), "yyyy-MM"),
        used: Number(row.bytes ?? 0),
        limit: STORAGE_BYTES,
      },
    ];
  },
};

// Placeholder copy, not yet worded by the designer.
function composeMessage(meter: Meter, { used, limit }: Reading) {
  const n = (value: number) =>
    meter === "storage"
      ? `${(value / 1e9).toFixed(1)} GB`
      : value.toLocaleString("en-US");
  const percent = Math.floor((used / limit) * 100);
  const text = `${METER_LABELS[meter]}: ${n(used)} of ${n(limit)} (${percent}%).`;
  return {
    subject: `HQ alert: ${METER_LABELS[meter].toLowerCase()} at ${percent}%`,
    text,
    html: `<p>${text}</p>`,
  };
}

/** The levels of an alert that this much of the limit has reached. */
export function levelsReached(alert: Alert, percent: number): string[] {
  return [alert.first, alert.second]
    .filter((level): level is number => level !== null && percent >= level)
    .map(String);
}

/**
 * The daily check of the meters that are turned on. Each level sends once for
 * the day or month counted; what was sent is the outbox rows queued for it.
 */
export function checkMeterAlerts(): DailyTask {
  return async ({ db, qstash }) => {
    const [settings, { timeZone }] = await Promise.all([
      getAlertSettings(db),
      getChapterSettings(db),
    ]);
    let queued = false;
    for (const meter of ["emails", "jobs", "storage"] as const) {
      const alert = settings[meter];
      if (!alert.on) continue;
      for (const reading of await READINGS[meter](db, now(), timeZone)) {
        const prefix = `${KIND}:${meter}:${reading.period}:`;
        const keys = levelsReached(
          alert,
          (reading.used / reading.limit) * 100,
        ).map((level) => prefix + level);
        if (keys.length === 0) continue;
        const sent = new Set(
          (
            await db
              .select({ key: outbox.key })
              .from(outbox)
              .where(inArray(outbox.key, keys))
          ).map((row) => row.key),
        );
        const fresh = keys.filter((key) => !sent.has(key));
        if (fresh.length === 0) continue;
        const message = composeMessage(meter, reading);
        const addresses = await alertAddresses(db, alert);
        // One email however many levels were passed at once: the first key
        // carries it and the others only record that theirs was handled.
        await db.transaction(async (tx) => {
          for (const [i, key] of fresh.entries()) {
            await queueSideEffect(tx, {
              key,
              kind: KIND,
              payload: {
                jobKey: fresh[0],
                emails:
                  i === 0
                    ? addresses.map((address) => ({ address, ...message }))
                    : [],
              },
            });
          }
        });
        queued = true;
      }
    }
    // The sweep delivers the outbox before it runs its tasks, so ask for
    // a delivery now rather than leave the email for the next one.
    if (queued) await deliverSoon(qstash);
  };
}
