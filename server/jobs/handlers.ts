import { checkBackupAge } from "../backups.ts";
import {
  checkDatabaseHours,
  databaseHoursHandlers,
} from "../database-hours.ts";
import type { Database } from "../db/index.ts";
import {
  createBounceCheckHandler,
  createBounceCheckTask,
} from "../email/bounces.ts";
import {
  RESET_EMAIL_KIND,
  sendPasswordResetEmail,
} from "../email/password-reset.ts";
import { createErrorClient } from "../errors.ts";
import { refreshAllBusyTimes } from "../google/busy-times.ts";
import { revokeGoogleCalendar } from "../google/revoke.ts";
import { createNotificationEmailHandler } from "../notifications/email.ts";
import { deleteOldNotifications } from "../notifications/retention.ts";
import { runDailyStorageCheck } from "../storage/check.ts";
import { sweepUnconfirmedUploads } from "../storage/sweep.ts";
import type { Handlers } from "./outbox.ts";
import { getQStashSchedules, type QStashClient } from "./qstash.ts";
import { createSweepScheduleHandler } from "./sweep-schedule.ts";

// What HQ's background work does. Later tickets add to these two lists; how
// is in .claude/skills/side-effects/SKILL.md.

/** What carries out each kind of outbox row and scheduled job, by `kind`. */
export const handlers: Handlers = {
  "sweep-schedule": createSweepScheduleHandler(getQStashSchedules),
  // A member disconnected Google Calendar (#113).
  "google-calendar-revoke": revokeGoogleCalendar(),
  // The email that goes with a notification (#130).
  "notification-email": createNotificationEmailHandler(),
  // A link to set a new password, from Forgot password (#42).
  [RESET_EMAIL_KIND]: sendPasswordResetEmail(),
  // 30 minutes after a batch of email: read Gmail's failure notices (#32).
  "bounce-check": createBounceCheckHandler(),
  // The database-hours alert's emails (#34).
  ...databaseHoursHandlers(),
};

export type DailyTask = (ctx: {
  db: Database;
  qstash: QStashClient | null;
}) => Promise<void>;

/**
 * Work the daily sweep does after handing over jobs and retrying the outbox.
 * Each task must be safe to run twice: QStash repeats a sweep that fails.
 */
export const dailyTasks: DailyTask[] = [
  // Uploads never confirmed after a day, then files in R2 with no record (#36).
  async ({ db }) => void (await sweepUnconfirmedUploads(db)),
  async ({ db }) => void (await runDailyStorageCheck(db)),
  // Notifications older than the 12 months the page shows (#130).
  async ({ db }) => void (await deleteOldNotifications(db)),
  // A missing or overdue nightly backup (#58).
  checkBackupAge(createErrorClient(process.env)),
  // Members' busy times for the free-time heat map, read again (#114).
  async ({ db }) => void (await refreshAllBusyTimes(db)),

  // Failure notices that arrived since the last check (#32).
  createBounceCheckTask(),
  // The month's database hours against the free plan (#34, docs/adr/0004).
  checkDatabaseHours({ errors: createErrorClient(process.env) }),
];
