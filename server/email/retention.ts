import { and, inArray, isNotNull, like, lt, notLike, sql } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { emailSends, outbox } from "../db/schema.ts";
import { CHANGED_KIND, CONFIRM_KIND, NOTICE_KIND } from "../email-change.ts";
import { GROUP_EMAIL_KEY } from "../group-email.ts";
import { INVITE_BATCH_KIND, INVITE_EMAIL_KIND } from "../invitations.ts";
import { oldestKept } from "../notifications/retention.ts";
import { GROUP_EMAIL_KIND } from "./group-email.ts";
import { RESET_EMAIL_KIND } from "./password-reset.ts";
import { TWO_STEP_CODE_KIND } from "./two-step-code.ts";

// Finished work whose row says who an email was to, or quotes its subject. A
// group email's holds the ids of everyone it went to; its page only asks
// whether it's still sending, and one with no row isn't.
const EMAIL_WORK = [
  "notification-email",
  "backup-overdue-email",
  "database-hours-alert",
  "usage-alert",
  GROUP_EMAIL_KIND,
  INVITE_EMAIL_KIND,
  INVITE_BATCH_KIND,
  RESET_EMAIL_KIND,
  TWO_STEP_CODE_KIND,
  CONFIRM_KIND,
  NOTICE_KIND,
  CHANGED_KIND,
];

const NO_ADDRESS = "old:";

/**
 * Deletes the records of email older than 12 months, as notifications are:
 * who each was sent to, and the finished work that sent it. A group email's
 * page counts its copies from these, so for those only the address goes. Safe
 * to run twice.
 */
export async function deleteOldEmailRecords(db: Database): Promise<void> {
  const before = oldestKept();
  const old = lt(emailSends.createdAt, before);
  const groupCopy = and(
    like(emailSends.jobKey, `${GROUP_EMAIL_KEY}%`),
    isNotNull(emailSends.sentAt),
  )!;
  await db
    .update(emailSends)
    .set({ address: sql`${NO_ADDRESS}::text || ${emailSends.id}::text` })
    .where(and(old, groupCopy, notLike(emailSends.address, `${NO_ADDRESS}%`)));
  await db.delete(emailSends).where(and(old, sql`not (${groupCopy})`));
  await db
    .delete(outbox)
    .where(and(lt(outbox.doneAt, before), inArray(outbox.kind, EMAIL_WORK)));
}
