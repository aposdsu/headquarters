import { attendanceNoticeHandlers } from "../attendance-notices.ts";
import { backupOverdueHandlers, checkBackupAge } from "../backups.ts";
import {
  checkDatabaseHours,
  databaseHoursHandlers,
} from "../database-hours.ts";
import { checkMeterAlerts, meterAlertHandlers } from "../meter-alerts.ts";
import type { Database } from "../db/index.ts";
import {
  createBounceCheckHandler,
  createBounceCheckTask,
} from "../email/bounces.ts";
import {
  EVENT_CANCELLED_KIND,
  sendEventCancelledEmails,
} from "../email/event-cancelled.ts";
import { sendInvitationBatch, sendInvitationEmail } from "../email/invite.ts";
import {
  createWeeklyEventsTask,
  weeklyEventsHandlers,
} from "../email/weekly-events.ts";
import {
  RESET_EMAIL_KIND,
  sendPasswordResetEmail,
} from "../email/password-reset.ts";
import {
  sendTwoStepCodeEmail,
  TWO_STEP_CODE_KIND,
} from "../email/two-step-code.ts";
import { groupEmailHandlers } from "../email/group-email.ts";
import { INVITE_BATCH_KIND, INVITE_EMAIL_KIND } from "../invitations.ts";
import {
  CHANGED_KIND,
  CONFIRM_KIND,
  NOTICE_KIND,
  sendChangedEmail,
  sendConfirmEmail,
  sendNoticeEmail,
} from "../email-change.ts";
import { POST_KIND, postScheduled } from "../actions/announcements.ts";
import { createBehindNoticesTask } from "../behind-notices.ts";
import { duesReminderHandlers } from "../dues-reminders.ts";
import { eventReminderHandlers } from "../event-reminders.ts";
import { taskReminderHandlers } from "../task-reminders.ts";
import { createErrorClient } from "../errors.ts";
import { refreshAllBusyTimes } from "../google/busy-times.ts";
import {
  checkGoogleCalendarsDaily,
  googleCalendarHandlers,
} from "../google/calendar-sync.ts";
import { memberCopyHandlers } from "../google/member-copies.ts";
import { revokeGoogleCalendar } from "../google/revoke.ts";
import { createCloseReminderTask } from "../notifications/close-reminders.ts";
import { createNotificationEmailHandler } from "../notifications/email.ts";
import {
  EVENT_CHANGED_KIND,
  sendEventChangedNotices,
} from "../notifications/event-changed.ts";
import { deleteOldNotifications } from "../notifications/retention.ts";
import {
  FILE_THUMBNAIL_KIND,
  makeFileThumbnail,
} from "../shared-files/thumbnail.ts";
import { runDailyStorageCheck } from "../storage/check.ts";
import { DELETE_OBJECT_KIND, deleteStoredObject } from "../storage/files.ts";
import { sweepUnconfirmedUploads } from "../storage/sweep.ts";
import type { Handlers } from "./outbox.ts";
import { getQStashSchedules, type QStashClient } from "./qstash.ts";
import { createSweepScheduleHandler } from "./sweep-schedule.ts";
import {
  readSubscribedCalendar,
  readSubscribedCalendarsDaily,
  SUBSCRIBED_READ_KIND,
} from "../subscribed-calendars.ts";
import { addLateFees } from "../late-fees.ts";
import { HOLD_KIND, passOnHold } from "../waitlist.ts";

// What HQ's background work does. New work is added to these two lists; how
// is in .claude/skills/side-effects/SKILL.md.

/** What carries out each kind of outbox row and scheduled job, by `kind`. */
export const handlers: Handlers = {
  "sweep-schedule": createSweepScheduleHandler(getQStashSchedules),
  // The "New task" notice when an event ends without a member's attendance.
  ...attendanceNoticeHandlers(),
  // A member disconnected Google Calendar.
  "google-calendar-revoke": revokeGoogleCalendar(),
  // The Sunday email of the coming week's events.
  ...weeklyEventsHandlers(),
  // The email that goes with a notification.
  "notification-email": createNotificationEmailHandler(),
  // The picture of a shared PDF's first page.
  [FILE_THUMBNAIL_KIND]: makeFileThumbnail,
  // A week before a term's dues are due: tell the members who still owe them.
  ...duesReminderHandlers(),
  // The evening before, or hours before, an event: tell the members signed up.
  ...eventReminderHandlers(),
  // Three days before a task is due, and the day after: tell who hasn't done it.
  ...taskReminderHandlers(),
  // A link to set a new password, from Forgot password.
  [RESET_EMAIL_KIND]: sendPasswordResetEmail(),
  // A two-step sign-in code a member asked for.
  [TWO_STEP_CODE_KIND]: sendTwoStepCodeEmail(),
  // The link that invites someone to join HQ.
  [INVITE_EMAIL_KIND]: sendInvitationEmail(),
  // The same, for the people of an imported spreadsheet, a batch at a time.
  [INVITE_BATCH_KIND]: sendInvitationBatch(),
  // Changing a sign-in email: the link to the new address, and what the old
  // address is told when an officer asks and once it's confirmed.
  [CONFIRM_KIND]: sendConfirmEmail(),
  [NOTICE_KIND]: sendNoticeEmail(),
  [CHANGED_KIND]: sendChangedEmail(),
  // An event was cancelled: one email to each member signed up.
  [EVENT_CANCELLED_KIND]: sendEventCancelledEmails(),
  // An officer's email to a chosen group: each member's own copy.
  ...groupEmailHandlers(),
  // An event's time or place changed: everyone signed up is told.
  [EVENT_CHANGED_KIND]: sendEventChangedNotices(),
  // 30 minutes after a batch of email: read Gmail's failure notices.
  "bounce-check": createBounceCheckHandler(),
  // The database-hours alert's emails.
  ...databaseHoursHandlers(),
  // The emails, jobs and storage alerts' emails.
  ...meterAlertHandlers(),
  // The email when the nightly backup is overdue.
  ...backupOverdueHandlers(),
  // The chapter's Google calendars and their events, kept in line with HQ.
  ...googleCalendarHandlers(),
  // Members' own copies of the events they sign up for.
  ...memberCopyHandlers(),
  // A deleted file's object in R2, once the deletion has committed.
  [DELETE_OBJECT_KIND]: deleteStoredObject,
  // A scheduled announcement, at its time.
  [POST_KIND]: postScheduled,
  // The end of a spot held on a waiting list: unanswered, it goes to the next.
  [HOLD_KIND]: passOnHold,
  // The events of a calendar HQ only reads.
  [SUBSCRIBED_READ_KIND]: readSubscribedCalendar(),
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
  // Uploads never confirmed after a day, then files in R2 with no record.
  async ({ db }) => void (await sweepUnconfirmedUploads(db)),
  async ({ db }) => void (await runDailyStorageCheck(db)),
  // Notifications older than the 12 months the page shows.
  async ({ db }) => void (await deleteOldNotifications(db)),
  // A missing or overdue nightly backup.
  checkBackupAge(createErrorClient(process.env)),
  // Late fees for dues still owed once their grace period has ended.
  async ({ db }) => void (await addLateFees(db)),
  // Members' busy times for the free-time heat map, read again.
  async ({ db }) => void (await refreshAllBusyTimes(db)),
  // Anything changed in the chapter's Google calendars, put back.
  checkGoogleCalendarsDaily(),

  // Every subscribed calendar, read again.
  readSubscribedCalendarsDaily(),
  // Events nobody has closed, the day after and again on day 5.
  createCloseReminderTask(),

  // The coming Sunday's email of the week's events, scheduled.
  createWeeklyEventsTask(),

  // Members behind on a requirement: a weekly summary, and one email before the term ends.
  createBehindNoticesTask(),

  // Failure notices that arrived since the last check.
  createBounceCheckTask(),
  // The month's database hours against the free plan.
  checkDatabaseHours({ errors: createErrorClient(process.env) }),
  // Emails, jobs and stored files against their limits.
  checkMeterAlerts(),
];
