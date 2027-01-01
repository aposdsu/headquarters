import { TZDate } from "@date-fns/tz";
import { format, startOfDay, subDays } from "date-fns";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  ALERT_DEFAULTS,
  METER_LABELS,
  METERS,
  type Alert,
  type Meter,
} from "../lib/alerts.ts";
import { appName, getChapterSettings } from "./chapter-settings.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  accounts,
  chapterSettings,
  jobCalls,
  members,
  outbox,
} from "./db/schema.ts";
import {
  emailsSentOn,
  escapeHtml,
  sendEmails,
  type Email,
} from "./email/send.ts";
import { isOnForAnyone } from "./features/check.ts";
import type { GoogleDeps } from "./google/client.ts";
import type { DailyTask } from "./jobs/handlers.ts";
import { systemAdminAddresses } from "./system-admins.ts";
import { deliverSoon, queueSideEffect, type Handlers } from "./jobs/outbox.ts";
import { appUrl } from "./jobs/qstash.ts";
import {
  lastUsage,
  MESSAGE_LIMITS,
  type MessageLimit,
} from "./messages/usage.ts";
import { getStorageUsed } from "./storage/check.ts";
import { allIn, mapIn } from "./in-turn.ts";

// The usage alerts: the system admin's choices for each meter, who gets one,
// and the daily sweep's check of the meters that count emails, background jobs,
// stored files and what Messages used. Database hours are checked in
// database-hours.ts.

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

/** The meters there are now: Messages has one only while it's on for anyone. */
export async function shownMeters(db: Database): Promise<Meter[]> {
  const messages = await isOnForAnyone(db, "messages");
  return METERS.filter((meter) => meter !== "messages" || messages);
}

export async function storeAlert(db: Database, meter: Meter, alert: Alert) {
  const value = JSON.stringify(alert);
  await db
    .insert(chapterSettings)
    .values({ name: rowName(meter), value })
    .onConflictDoUpdate({ target: chapterSettings.name, set: { value } });
}

/**
 * Takes a member off every alert that chose them. One left with nobody goes to
 * the system admin, since an alert that's on always reaches someone.
 */
export async function dropFromAlerts(tx: Database, memberId: string) {
  for (const [meter, alert] of Object.entries(await getAlertSettings(tx))) {
    if (!alert.memberIds.includes(memberId)) continue;
    const memberIds = alert.memberIds.filter((id) => id !== memberId);
    const left = { ...alert, memberIds };
    // An advisor ticked with no address saved, or a member with no email,
    // gets nothing either.
    const reaches = (await alertAddresses(tx, left)).length > 0;
    await storeAlert(tx, meter as Meter, {
      ...left,
      me: alert.me || !reaches,
    });
  }
}

/** The addresses the system admin and the advisor get email at. */
export async function ownerAddresses(db: Database) {
  const [admins, advisor] = await allIn(db, [
    async () => systemAdminAddresses(db),
    async () =>
      db
        .select({ value: chapterSettings.value })
        .from(chapterSettings)
        .where(eq(chapterSettings.name, "advisorEmail")),
  ]);
  return {
    me: admins,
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
      action: z.object({ label: z.string(), url: z.string() }).optional(),
      footer: z.string().optional(),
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
          action: e.action,
          footer: e.footer,
        }));
        await sendEmails({ db, jobKey, emails: list }, deps.google);
      });
    },
  };
}

const KIND = "usage-alert";

export const meterAlertHandlers = (deps: { google?: GoogleDeps } = {}) =>
  alertEmailHandlers(KIND, deps);

// The free plans' limits, which the System page shows too.
export const EMAILS_A_DAY = 2_000;
export const JOBS_A_DAY = 1_000;
export const STORAGE_BYTES = 10_000_000_000;

export const gigabytes = (bytes: number) => Math.round(bytes / 1e8) / 10;

/** The storage figures, never "0.0 GB" for something small. */
export function storageFigures(
  usedBytes: number,
  limitBytes: number = STORAGE_BYTES,
): string {
  const used =
    usedBytes >= 1e9
      ? `${gigabytes(usedBytes)}`
      : usedBytes >= 1e6
        ? `${Math.round(usedBytes / 1e6)} MB`
        : `${Math.ceil(usedBytes / 1e3)} KB`;
  return `${used} of ${gigabytes(limitBytes)} GB`;
}

/** One of the messages service's limits in words, as the System page and the alert say it. */
export function messageFigures(name: MessageLimit, used: number): string {
  const { limit } = MESSAGE_LIMITS[name];
  if (name === "stored") return storageFigures(used, limit);
  const n = (value: number) => Math.round(value).toLocaleString("en-US");
  const unit = name === "runTime" ? " GB-seconds" : "";
  return `${n(used)} of ${n(limit)}${unit}`;
}

/**
 * An alert's email: the figures and any further lines, a link to the System
 * page, and why this person gets it.
 */
export function alertMessage(app: string, about: string, lines: string[]) {
  const url = appUrl("/system");
  return {
    subject: `${app} alert: ${about}`,
    text: [...lines, `Open the System page: ${url}`].join("\n\n"),
    html: [...lines.map((line) => `<p>${escapeHtml(line)}</p>`)].join("\n"),
    action: { label: "Open the System page", url },
    footer: `You get this because the system admin chose you for this alert in ${app}'s settings.`,
  };
}

/** One count against its limit, for the day or month it's counted over. */
type Reading = {
  period: string;
  used: number;
  limit: number;
  /** Which of the messages service's limits it is. */
  of?: MessageLimit;
};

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
    return mapIn(db, [subDays(today, 1), today], async (start) => ({
      period: format(start, "yyyy-MM-dd"),
      used: await emailsSentOn(db, start),
      limit: EMAILS_A_DAY,
    }));
  },
  // Storage never resets, so it reminds once a month while it's over a level.
  storage: async (db, at, timeZone) => [
    {
      period: format(new TZDate(at, timeZone), "yyyy-MM"),
      used: await getStorageUsed(db),
      limit: STORAGE_BYTES,
    },
  ],
  // Each limit has its own levels: any one of them stops Messages. What's
  // stored never resets, so it reminds once a month as files do.
  messages: async (db, at, timeZone) => {
    if (!(await isOnForAnyone(db, "messages"))) return [];
    const usage = await lastUsage(db);
    if (!usage.read) return [];
    const month = format(new TZDate(at, timeZone), "yyyy-MM");
    return usage.limits.flatMap(({ name, used, limit }) =>
      used === null
        ? []
        : {
            period: `${name}:${name === "stored" ? month : usage.day}`,
            used,
            limit,
            of: name,
          },
    );
  },
};

function composeMessage(
  app: string,
  meter: Meter,
  { used, limit, of }: Reading,
) {
  const percent = Math.floor((used / limit) * 100);
  const n = (value: number) => value.toLocaleString("en-US");
  const figures = of
    ? messageFigures(of, used)
    : meter === "storage"
      ? storageFigures(used)
      : `${n(used)} of ${n(limit)}`;
  // "Messages" is the feature's name, so it keeps its capital in the subject.
  const name = of
    ? `${METER_LABELS[meter]} ${MESSAGE_LIMITS[of].label.toLowerCase()}`
    : METER_LABELS[meter];
  return alertMessage(app, `${of ? name : name.toLowerCase()} at ${percent}%`, [
    `${name}: ${figures} (${percent}%).`,
  ]);
}

/** The levels of an alert that this much of the limit has reached. */
export function levelsReached(alert: Alert, percent: number): string[] {
  return [alert.first, alert.second]
    .filter((level): level is number => level !== null && percent >= level)
    .map(String);
}

/**
 * Queues an alert's email for the levels in `keys` that haven't been handled
 * yet, and says whether it queued one. What was handled is the outbox rows
 * under those keys. One email however many were passed at once: the first new
 * key carries it, and the others only record that theirs was handled.
 */
export async function queueAlertOnce(
  db: Database,
  {
    kind,
    keys,
    alert,
    message,
  }: {
    kind: string;
    keys: string[];
    alert: Alert;
    message: () => ReturnType<typeof alertMessage>;
  },
): Promise<boolean> {
  if (keys.length === 0) return false;
  const sent = new Set(
    (
      await db
        .select({ key: outbox.key })
        .from(outbox)
        .where(inArray(outbox.key, keys))
    ).map((row) => row.key),
  );
  const fresh = keys.filter((key) => !sent.has(key));
  if (fresh.length === 0) return false;
  const words = message();
  const addresses = await alertAddresses(db, alert);
  await db.transaction(async (tx) => {
    for (const [i, key] of fresh.entries()) {
      await queueSideEffect(tx, {
        key,
        kind,
        payload: {
          jobKey: fresh[0],
          emails:
            i === 0 ? addresses.map((address) => ({ address, ...words })) : [],
        },
      });
    }
  });
  return true;
}

/**
 * The daily check of the meters that are turned on. Each level sends once for
 * the day or month counted.
 */
export function checkMeterAlerts(): DailyTask {
  return async ({ db, qstash }) => {
    const [settings, chapter] = await allIn(db, [
      async () => getAlertSettings(db),
      async () => getChapterSettings(db),
    ]);
    let queued = false;
    for (const meter of ["emails", "jobs", "storage", "messages"] as const) {
      const alert = settings[meter];
      if (!alert.on) continue;
      for (const reading of await READINGS[meter](
        db,
        now(),
        chapter.timeZone,
      )) {
        const prefix = `${KIND}:${meter}:${reading.period}:`;
        const keys = levelsReached(
          alert,
          (reading.used / reading.limit) * 100,
        ).map((level) => prefix + level);
        const sending = await queueAlertOnce(db, {
          kind: KIND,
          keys,
          alert,
          message: () => composeMessage(appName(chapter), meter, reading),
        });
        queued ||= sending;
      }
    }
    // The sweep delivers the outbox before it runs its tasks, so ask for
    // a delivery now rather than leave the email for the next one.
    if (queued) await deliverSoon(qstash);
  };
}
