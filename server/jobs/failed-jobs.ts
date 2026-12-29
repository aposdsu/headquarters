import { and, asc, eq, gte, isNull, or } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { outbox } from "../db/schema.ts";
import { DELIVERY_MAX_ATTEMPTS } from "./outbox.ts";
import { shownError } from "./shown-error.ts";
import { allIn } from "../in-turn.ts";

const SHOWN = 50;

/** Plain names for the kinds whose own name doesn't say what the work is. */
const NAMES: Partial<Record<string, string>> = {
  push: "Push notification",
  "event-changed-notice": "Notices that an event changed",
  "event-cancelled-email": "Emails that an event is cancelled",
  "google-sign-in-email": "Email about Google sign-in",
  "google-calendar-email": "Email about Google Calendar",
  "two-step-code-email": "Two-step sign-in code email",
  "two-step-reset-email": "Email that two-step sign-in was reset",
  "system-admin-sign-in-email": "Email about a system admin's sign-in",
  "system-admin-link-email": "Email with a link for a system admin",
  "email-change-confirm": "Email to confirm a new address",
  "email-change-notice": "Email that an address is being changed",
  "email-changed": "Email that an address changed",
  "invitation-moved": "Email that an invitation moved to a new address",
  "invite-email-batch": "Invite emails for imported people",
  "google-calendar": "Making a chapter calendar in Google",
  "google-private-calendar": "Making a private calendar in Google",
  "google-calendar-name": "Renaming a calendar in Google",
  "google-calendar-sharing": "Changing who sees a calendar in Google",
  "google-calendar-delete": "Deleting a calendar in Google",
  "google-event": "Updating an event in Google Calendar",
  "google-event-attendees": "Updating an event's guests in Google Calendar",
  "google-guest-lists": "Hiding guests from each other in Google Calendar",
  "google-calendar-revoke": "Disconnecting a member's Google Calendar",
  "calendar-share": "Sharing a calendar by email",
  "calendar-unshare": "Ending a calendar's sharing by email",
  "member-event-copy": "Updating an event in a member's own calendar",
  "member-event-copies": "Updating an event in members' own calendars",
  "subscribed-calendar-read": "Reading a subscribed calendar",
  "blog-rebuild": "Updating the public blog feed",
  "shared-file-thumbnail": "Making a shared file's picture",
  "stored-file-delete": "Deleting a stored file",
  "sweep-schedule": "Setting the time of the daily work",
  "messages-chat": "Updating who's in a chat",
  "messages-member": "Updating a member in Messages",
  "messages-resend": "Updating a member's chats",
  "messages-access": "Ending someone's access to Messages",
  "messages-settings": "Updating the app's name in Messages",
  "messages-follow": "Turning Messages on or off",
  "messages-report-gone": "Erasing an old message report",
  "messages-account-deleted": "Erasing a deleted account's messages",
  "messages-chat-deleted": "Erasing a deleted chat",
  "messages-check": "The daily check of every chat",
};

/** Any other kind by its own name, "invite-email" as "Invite email", so a new one needs nothing here. */
export const words = (kind: string) =>
  NAMES[kind] ??
  (kind.charAt(0).toUpperCase() + kind.slice(1)).replaceAll("-", " ");

/**
 * Work that failed so often that it's left to the daily sweep, oldest first.
 * Nothing the work holds is read, and its error only as far as it's safe to show.
 */
export async function failedJobs(db: Database) {
  const failing = and(
    isNull(outbox.doneAt),
    eq(outbox.waiting, false),
    or(
      gte(outbox.attempts, DELIVERY_MAX_ATTEMPTS),
      // A sweep that ran out of time gave it its tries back.
      gte(outbox.failures, DELIVERY_MAX_ATTEMPTS),
    ),
  );
  const [total, rows] = await allIn(db, [
    async () => db.$count(outbox, failing),
    async () =>
      db
        .select({
          id: outbox.id,
          kind: outbox.kind,
          queuedAt: outbox.createdAt,
          failures: outbox.failures,
          lastError: outbox.lastError,
        })
        .from(outbox)
        .where(failing)
        .orderBy(asc(outbox.createdAt), asc(outbox.id))
        .limit(SHOWN),
  ]);
  return {
    total,
    jobs: rows.map(({ kind, lastError, ...row }) => ({
      ...row,
      kind: words(kind),
      error: shownError(lastError),
    })),
  };
}
