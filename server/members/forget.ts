import {
  and,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  isNull,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { alias, type AnyPgColumn } from "drizzle-orm/pg-core";
import {
  CALENDAR_SHARE_KIND,
  CALENDAR_UNSHARE_KIND,
  stopSharingWith,
} from "../calendar-sharing.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  announcementDismissals,
  announcementReached,
  announcements,
  budgetAudiences,
  calendarAudiences,
  calendarEditors,
  chapterSettings,
  emailSends,
  eventAttendance,
  eventCarRiders,
  eventCars,
  eventChairs,
  events,
  eventSignUps,
  eventWaitlist,
  featureSwitchAudience,
  grants,
  groupEmailAudiences,
  groupEmails,
  hiddenChapterCalendars,
  invitations,
  linkReads,
  memberCalendarViews,
  memberDues,
  memberNotes,
  memberPreferences,
  members,
  messageBlocks,
  notificationChoices,
  notifications,
  notificationSeen,
  officerTableViews,
  positionUndos,
  outbox,
  pnmClassCorrections,
  requirementOverrides,
  savedFilters,
  savedReports,
  scheduledJob,
  sharedFileStars,
  taskAudiences,
  tasks,
  taskSubmissions,
  termStartChoices,
  termStarts,
  verifications,
} from "../db/schema.ts";
import { discardDraftsOf } from "../event-drafts.ts";
import { GROUP_EMAIL_KIND } from "../email/group-email.ts";
import { WEEKLY_EVENTS_KIND } from "../email/weekly-events.ts";
import { dropFromAlerts } from "../meter-alerts.ts";
import { deleteUploadsBy } from "../task-uploads.ts";
import { addressesOf, addressesToStopSharing } from "./addresses.ts";
import { deletedApoonlineId, isDeletedApoonlineId } from "./apoonline-id.ts";
import { memberName, type NameParts } from "./name.ts";

// What deleting an account takes out of the rest of HQ, inside the caller's
// transaction: what the person wrote and set up, what officers wrote about
// them, their email address wherever it was used, and every setting that
// picked them by name. Their name stays on what they did: events, credit,
// positions, money and the record of changes.

type Leaving = NameParts & {
  id: string;
  accountId: string | null;
  apoonlineId: string | null;
};

export async function forgetMember(
  tx: Database,
  member: Leaving,
  by: string | null,
  /** When the account was deleted. */
  at: Date = now(),
): Promise<void> {
  // First, while what says which addresses are theirs is still there.
  const addresses = await addressesOf(tx, member);
  const stopped = await addressesToStopSharing(tx, member);
  await stopSharingWith(tx, stopped);
  await forgetEmail(tx, member, addresses);
  await forgetSharing(tx, stopped);
  await forgetFormAnswers(tx, member.id, by);
  await discardDraftsOf(tx, member.id, by, "Its maker's account was deleted");
  await forgetEventsToCome(tx, member.id, at);
  await forgetWords(tx, member.id);
  await forgetPicks(tx, member.id);
  await forgetOwnThings(tx, member);
}

/**
 * Answers to forms and the files sent with them. For approved ones the row
 * stays, empty, to say that it was approved and by whom; the rest go.
 */
async function forgetFormAnswers(
  tx: Database,
  memberId: string,
  by: string | null,
) {
  await deleteUploadsBy(tx, memberId, by);
  const theirs = eq(taskSubmissions.memberId, memberId);
  await tx
    .delete(taskSubmissions)
    .where(and(theirs, ne(taskSubmissions.state, "approved")));
  await tx
    .update(taskSubmissions)
    .set({ answers: {}, note: null })
    .where(theirs);
}

/**
 * Their places at events that hadn't started when the account was deleted, a
 * cancelled one included, and as an event chair, so they're never listed at an
 * event they didn't reach. The organiser stays on the event, without the name
 * (organiserOf), so whoever edits it sees it needs someone. The caller has
 * given the places on already (leaveUpcomingEvents).
 */
async function forgetEventsToCome(tx: Database, memberId: string, at: Date) {
  const toCome = tx
    .select({ id: events.id })
    .from(events)
    .where(gt(events.startsAt, at));
  await tx
    .delete(eventSignUps)
    .where(
      and(
        eq(eventSignUps.memberId, memberId),
        inArray(eventSignUps.eventId, toCome),
      ),
    );
  await tx
    .delete(eventCars)
    .where(
      and(eq(eventCars.driverId, memberId), inArray(eventCars.eventId, toCome)),
    );
  await tx
    .delete(eventChairs)
    .where(
      and(
        eq(eventChairs.memberId, memberId),
        inArray(eventChairs.eventId, toCome),
      ),
    );
}

/**
 * What they wrote on events, and what officers wrote about them. Amounts and
 * times stay, and so do the notes on credit and payments, which say what the
 * credit was for and how the payment was made.
 */
async function forgetWords(tx: Database, memberId: string) {
  await tx
    .update(eventSignUps)
    .set({ note: null, noteForEveryone: false })
    .where(
      and(eq(eventSignUps.memberId, memberId), isNotNull(eventSignUps.note)),
    );
  // A row is a summary or the times credit is worked out from, never both.
  await tx
    .delete(eventAttendance)
    .where(
      and(
        eq(eventAttendance.memberId, memberId),
        isNotNull(eventAttendance.summary),
      ),
    );
  await tx
    .update(eventCars)
    .set({ leavingFrom: null, leavingAt: null })
    .where(eq(eventCars.driverId, memberId));
  await tx.delete(memberNotes).where(eq(memberNotes.memberId, memberId));
  await tx
    .update(requirementOverrides)
    .set({ reason: "" })
    .where(eq(requirementOverrides.memberId, memberId));
  await tx
    .update(memberDues)
    .set({ note: "" })
    .where(eq(memberDues.memberId, memberId));
}

/**
 * Every setting that chose them by name. A list left with nobody reaches
 * nobody, except a calendar's: with no rows, everyone sees it. So when they
 * were the only one a calendar was for, their row stays to keep it private,
 * and it's listed as having nobody chosen.
 */
async function forgetPicks(tx: Database, memberId: string) {
  for (const table of [
    featureSwitchAudience,
    calendarEditors,
    taskAudiences,
    budgetAudiences,
    groupEmailAudiences,
  ]) {
    await tx.delete(table).where(eq(table.memberId, memberId));
  }
  const other = alias(calendarAudiences, "other");
  await tx.delete(calendarAudiences).where(
    and(
      eq(calendarAudiences.memberId, memberId),
      exists(
        tx
          .select({ id: other.id })
          .from(other)
          .where(
            and(
              eq(other.calendarId, calendarAudiences.calendarId),
              sql`${other.memberId} is distinct from ${memberId}`,
            ),
          ),
      ),
    ),
  );
  await tx
    .update(announcements)
    .set({
      audience: without(announcements.audience, "memberIds", memberId),
    })
    .where(holds(announcements.audience, "memberIds", memberId));
  await tx
    .update(tasks)
    .set({ approverMemberId: null })
    .where(eq(tasks.approverMemberId, memberId));
  // What officers chose about them for a term that hasn't started. One that
  // has is a record of what was carried over.
  const theirGrants = tx
    .select({ id: grants.id })
    .from(grants)
    .where(eq(grants.memberId, memberId));
  await tx
    .delete(termStartChoices)
    .where(
      and(
        or(
          eq(termStartChoices.memberId, memberId),
          inArray(termStartChoices.grantId, theirGrants),
        ),
        inArray(
          termStartChoices.termId,
          tx
            .select({ id: termStarts.termId })
            .from(termStarts)
            .where(isNull(termStarts.carriedAt)),
        ),
      ),
    );
  await dropFromAlerts(tx, memberId);
}

/** A jsonb column with one text value taken out of an array it holds. */
const without = (column: AnyPgColumn, key: string, value: string) =>
  sql`jsonb_set(${column}, array[${key}::text], (${column}->${key}::text) - ${value}::text)`;

const holds = (column: AnyPgColumn, key: string, value: string) =>
  sql`${column}->${key}::text @> to_jsonb(${value}::text)`;

/** What HQ kept for them alone: their notifications, choices and saved things. */
async function forgetOwnThings(tx: Database, member: Leaving) {
  for (const table of [
    notifications,
    notificationChoices,
    notificationSeen,
    memberPreferences,
    officerTableViews,
    memberCalendarViews,
    hiddenChapterCalendars,
    sharedFileStars,
    announcementDismissals,
    announcementReached,
    linkReads,
    // Seats they took in others' cars, and lines they waited in: neither says
    // what they went to.
    eventCarRiders,
    eventWaitlist,
  ]) {
    await tx.delete(table).where(eq(table.memberId, member.id));
  }
  await tx.delete(positionUndos).where(eq(positionUndos.byMemberId, member.id));
  // Whom they blocked in Messages, and who blocked them.
  await tx
    .delete(messageBlocks)
    .where(
      or(
        eq(messageBlocks.blockerMemberId, member.id),
        eq(messageBlocks.blockedMemberId, member.id),
      ),
    );
  // A filter an email was sent to stays with that email, which shows it as who
  // the email went to. Nobody else is ever shown whose filter it was.
  await tx
    .delete(savedFilters)
    .where(
      and(
        eq(savedFilters.memberId, member.id),
        notExists(
          tx
            .select({ id: groupEmails.id })
            .from(groupEmails)
            .where(eq(groupEmails.savedFilterId, savedFilters.id)),
        ),
      ),
    );
  // A report shared with the officers is theirs too, so it stays, unnamed.
  await tx
    .delete(savedReports)
    .where(
      and(eq(savedReports.memberId, member.id), eq(savedReports.shared, false)),
    );
  await tx
    .delete(pnmClassCorrections)
    .where(eq(pnmClassCorrections.memberId, member.id));
  await tx
    .update(members)
    .set({
      progressSort: null,
      importedPnmClass: null,
      ...(member.apoonlineId && !isDeletedApoonlineId(member.apoonlineId)
        ? { apoonlineId: deletedApoonlineId(member.apoonlineId) }
        : {}),
    })
    .where(eq(members.id, member.id));
}

/**
 * Their address in the records of email, and work queued to reach them, which
 * has nobody to go to now. What was sent still counts, under no address.
 */
async function forgetEmail(tx: Database, member: Leaving, addresses: string[]) {
  if (addresses.length) {
    const theirs = inArray(emailSends.address, addresses);
    await tx.delete(emailSends).where(and(theirs, isNull(emailSends.sentAt)));
    await tx
      .update(emailSends)
      .set({ address: sql`'deleted:'::text || ${emailSends.id}::text` })
      .where(theirs);
  }

  const mine = (table: typeof outbox | typeof scheduledJob) =>
    or(
      sql`${table.payload}->>'memberId' = ${member.id}`,
      member.accountId
        ? sql`${table.payload}->>'accountId' = ${member.accountId}`
        : undefined,
      sql`${table.payload}->>'notificationId' in (select ${notifications.id}::text from ${notifications} where ${notifications.memberId} = ${member.id})`,
      sql`${table.payload}->>'invitationId' in (select ${invitations.id}::text from ${invitations} where ${invitations.memberId} = ${member.id})`,
    );
  await tx.delete(outbox).where(mine(outbox));
  await tx.delete(scheduledJob).where(mine(scheduledJob));
  await tx
    .update(outbox)
    .set({ payload: without(outbox.payload, "memberIds", member.id) })
    .where(
      and(
        inArray(outbox.kind, [GROUP_EMAIL_KIND, WEEKLY_EVENTS_KIND]),
        holds(outbox.payload, "memberIds", member.id),
      ),
    );
  // Emails to others, already sent, whose subject has the name. The sentence
  // itself is the other person's notification.
  const names = [
    ...new Set([
      memberName(member),
      `${member.firstName} ${member.lastName}`.trim(),
    ]),
  ];
  const says = sql`concat(${outbox.payload}->>'subject', ' ', ${outbox.payload}->>'details')`;
  await tx
    .update(outbox)
    .set({
      payload: sql`jsonb_build_object('notificationId', ${outbox.payload}->'notificationId')`,
    })
    .where(
      and(
        eq(outbox.kind, "notification-email"),
        isNotNull(outbox.doneAt),
        or(...names.map((name) => sql`position(${name}::text in ${says}) > 0`)),
      ),
    );
  if (member.accountId) {
    await tx
      .delete(verifications)
      .where(eq(verifications.value, member.accountId));
  }
  if (addresses.length) await forgetInOutbox(tx, addresses);
}

const textArray = (values: string[]) =>
  sql`array[${sql.join(
    values.map((v) => sql`${v}::text`),
    sql`, `,
  )}]`;

/**
 * Asking Google to share a calendar with an address it has stopped sharing
 * with, or that it was done. Asking it to stop still goes out, and the daily
 * sweep deletes it once it has.
 */
async function forgetSharing(tx: Database, stopped: string[]) {
  if (!stopped.length) return;
  await tx
    .delete(outbox)
    .where(
      and(
        sql`lower(${outbox.payload}->>'email') = any(${textArray(stopped)})`,
        or(
          eq(outbox.kind, CALENDAR_SHARE_KIND),
          and(eq(outbox.kind, CALENDAR_UNSHARE_KIND), isNotNull(outbox.doneAt)),
        ),
      ),
    );
}

async function forgetInOutbox(tx: Database, addresses: string[]) {
  const list = textArray(addresses);
  // HQ's alerts name each address they go to. One still to go keeps an
  // address the chapter set as its advisor's, which isn't the member's record.
  const address = sql`lower(e->>'address')`;
  const advisor = tx
    .select({ value: sql`lower(${chapterSettings.value})` })
    .from(chapterSettings)
    .where(eq(chapterSettings.name, "advisorEmail"));
  const drop = sql`(${address} = any(${list}) and (${outbox.doneAt} is not null or ${address} not in ${advisor}))`;
  const emails = sql`jsonb_array_elements(${outbox.payload}->'emails') e`;
  await tx
    .update(outbox)
    .set({
      payload: sql`jsonb_set(${outbox.payload}, '{emails}', coalesce((select jsonb_agg(e) from ${emails} where not ${drop}), '[]'::jsonb))`,
    })
    .where(
      sql`case when jsonb_typeof(${outbox.payload}->'emails') = 'array' then exists (select 1 from ${emails} where ${drop}) else false end`,
    );
  // A failed try can quote the address it was for.
  await tx
    .update(outbox)
    .set({ lastError: null })
    .where(
      sql`exists (select 1 from unnest(${list}) a where position(a in lower(${outbox.lastError})) > 0)`,
    );
}
