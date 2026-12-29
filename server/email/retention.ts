import {
  and,
  inArray,
  isNotNull,
  isNull,
  like,
  lt,
  notLike,
  or,
  sql,
} from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { emailSends, outbox } from "../db/schema.ts";
import {
  CHANGED_KIND,
  CONFIRM_KIND,
  INVITATION_MOVED_KIND,
  NOTICE_KIND,
} from "../email-change.ts";
import { GROUP_EMAIL_KEY } from "../group-email.ts";
import { INVITE_BATCH_KIND, INVITE_EMAIL_KIND } from "../invitations.ts";
import { EVENT_CHANGED_KIND } from "../notifications/event-changed.ts";
import { oldestKept } from "../notifications/retention.ts";
import { EVENT_CANCELLED_KIND } from "./event-cancelled.ts";
import { GROUP_EMAIL_KIND } from "./group-email.ts";
import { GOOGLE_SIGN_IN_KIND } from "./google-sign-in.ts";
import { PASSWORD_CHANGED_KIND } from "./password-changed.ts";
import { RESET_EMAIL_KIND } from "./password-reset.ts";
import { SYSTEM_ADMIN_LINK_KIND } from "./system-admin-link.ts";
import { SYSTEM_ADMIN_SIGN_IN_KIND } from "./system-admin-sign-in.ts";
import { TWO_STEP_CODE_KIND } from "./two-step-code.ts";
import { TWO_STEP_RESET_KIND } from "./two-step-reset.ts";
import { WEEKLY_EVENTS_KIND } from "./weekly-events.ts";

// Finished work whose row says who an email was to, or quotes its subject. A
// group email's and the Sunday email's hold the ids of everyone they went to;
// a group email's page only asks whether it's still sending, and one with no
// row isn't.
const EMAIL_WORK = [
  "notification-email",
  "backup-overdue-email",
  "database-hours-alert",
  "usage-alert",
  "message-unread",
  GROUP_EMAIL_KIND,
  WEEKLY_EVENTS_KIND,
  INVITE_EMAIL_KIND,
  INVITE_BATCH_KIND,
  RESET_EMAIL_KIND,
  PASSWORD_CHANGED_KIND,
  TWO_STEP_CODE_KIND,
  TWO_STEP_RESET_KIND,
  SYSTEM_ADMIN_SIGN_IN_KIND,
  SYSTEM_ADMIN_LINK_KIND,
  GOOGLE_SIGN_IN_KIND,
  INVITATION_MOVED_KIND,
  CONFIRM_KIND,
  NOTICE_KIND,
  CHANGED_KIND,
];

/**
 * Work that sends emails and holds nobody's details, so it's kept once it's
 * done, but never sent a year late.
 */
const SENDS_EMAIL = [...EMAIL_WORK, EVENT_CANCELLED_KIND, EVENT_CHANGED_KIND];

const NO_ADDRESS = "old:";

/**
 * Deletes the records of email older than 12 months, as notifications are:
 * who each was sent to, and the work that sent it. Work still waiting after
 * that long is given up first: the records are what stop a retry from emailing
 * the same people twice. A group email's page counts its copies from them, so
 * for those only the address goes. Safe to run twice.
 */
export async function deleteOldEmailRecords(db: Database): Promise<void> {
  const before = oldestKept();
  const unfinished = and(
    isNull(outbox.doneAt),
    lt(outbox.createdAt, before),
    inArray(outbox.kind, SENDS_EMAIL),
  );
  await db.transaction(async (tx) => {
    await tx
      .delete(outbox)
      .where(
        and(
          unfinished,
          or(isNull(outbox.claimedUntil), lt(outbox.claimedUntil, now())),
        ),
      );
    // One is being sent this moment, so its records wait for tomorrow.
    if (await tx.$count(outbox, unfinished)) return;
    const old = lt(emailSends.createdAt, before);
    const groupCopy = and(
      like(emailSends.jobKey, `${GROUP_EMAIL_KEY}%`),
      isNotNull(emailSends.sentAt),
    )!;
    await tx
      .update(emailSends)
      .set({ address: sql`${NO_ADDRESS}::text || ${emailSends.id}::text` })
      .where(
        and(old, groupCopy, notLike(emailSends.address, `${NO_ADDRESS}%`)),
      );
    await tx.delete(emailSends).where(and(old, sql`not (${groupCopy})`));
    await tx
      .delete(outbox)
      .where(and(lt(outbox.doneAt, before), inArray(outbox.kind, EMAIL_WORK)));
  });
}
