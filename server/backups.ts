import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { appName, getChapterSettings } from "./chapter-settings.ts";
import { chapterToday, formatChapterTime } from "./chapter-time.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { backups, chapterSettings } from "./db/schema.ts";
import { sendEmails, type Email } from "./email/send.ts";
import type { ErrorClient } from "./errors.ts";
import { isOn } from "./features/check.ts";
import type { GoogleDeps } from "./google/client.ts";
import type { DailyTask } from "./jobs/handlers.ts";
import { deliverSoon, queueSideEffect, type Handlers } from "./jobs/outbox.ts";
import { systemAdminAddresses } from "./system-admins.ts";
import { allIn } from "./in-turn.ts";

// The nightly backup runs in GitHub Actions (.github/workflows/backup.yml),
// which can skip scheduled runs, so the daily sweep checks it happened.

export const OVERDUE_MS = 48 * 60 * 60 * 1000;

/**
 * When the nightly backup is scheduled each day, in UTC. It's the schedule in
 * the backup workflow, and a test keeps the two the same.
 */
export const BACKUP_SCHEDULE_UTC = { hour: 10, minute: 17 };

/** The next scheduled backup after a moment. */
export function nextBackupAt(after: Date): Date {
  const next = new Date(after);
  next.setUTCHours(BACKUP_SCHEDULE_UTC.hour, BACKUP_SCHEDULE_UTC.minute, 0, 0);
  if (next <= after) next.setUTCDate(next.getUTCDate() + 1);
  return next;
}
const KIND = "backup-overdue-email";

/** When the newest backup reached the bucket, or null if none has. */
export async function newestBackupAt(db: Database): Promise<Date | null> {
  const [row] = await db
    .select({ finishedAt: backups.finishedAt })
    .from(backups)
    .orderBy(desc(backups.finishedAt))
    .limit(1);
  return row?.finishedAt ?? null;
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

// Placeholder copy, not yet worded by the designer.
export function composeMessage(
  app: string,
  newest: Date | null,
  timeZone: string,
) {
  const text = newest
    ? `${app}'s newest database backup finished on ${formatChapterTime(newest, timeZone, "MMMM d, yyyy")}, more than 48 hours ago. The nightly backup may be failing.`
    : `There is no backup of ${app}'s database yet. The nightly backup may be failing.`;
  return {
    subject: `${app}'s nightly database backup is overdue`,
    text,
    html: `<p>${text.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</p>`,
  };
}

/** The system admins and the advisor, each address once. */
async function recipients(db: Database): Promise<string[]> {
  const [admins, advisor] = await allIn(db, [
    async () => systemAdminAddresses(db),
    async () =>
      db
        .select({ value: chapterSettings.value })
        .from(chapterSettings)
        .where(eq(chapterSettings.name, "advisorEmail")),
  ]);
  return [
    ...new Set(
      [...admins, ...advisor.map((a) => a.value)]
        .map((a) => a.trim())
        .filter(Boolean),
    ),
  ];
}

/**
 * Reports a missing or overdue backup to error tracking, and, once its
 * feature switch is on, queues an email to the system admins and the advisor,
 * one a day while it stays overdue. It reports rather than
 * throwing: a failed task makes QStash repeat the whole sweep, which wouldn't
 * bring a backup. A database error still throws, so that retry can help.
 */
export function checkBackupAge(errors: ErrorClient): DailyTask {
  return async ({ db, qstash }) => {
    const newest = await newestBackupAt(db);
    if (newest && now().getTime() - newest.getTime() <= OVERDUE_MS) return;
    errors.captureException(
      new Error(
        newest
          ? `The newest database backup is more than 48 hours old (finished ${newest.toISOString()})`
          : "There's no database backup yet",
      ),
      { properties: { source: "daily-sweep", check: "backup-age" } },
    );
    if (!(await isOn(db, "backup-overdue-email", null))) return;
    const settings = await getChapterSettings(db);
    const { timeZone } = settings;
    const key = `${KIND}:${chapterToday(timeZone)}`;
    const message = composeMessage(appName(settings), newest, timeZone);
    await queueSideEffect(db, {
      key,
      kind: KIND,
      payload: {
        jobKey: key,
        emails: (await recipients(db)).map((address) => ({
          address,
          ...message,
        })),
      },
    });
    // The sweep delivers the outbox before its tasks run, so ask for a
    // delivery now rather than leave the email for the next sweep.
    await deliverSoon(qstash);
  };
}

/** Sends the overdue email; a retried row skips whoever already got one. */
export function backupOverdueHandlers(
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
