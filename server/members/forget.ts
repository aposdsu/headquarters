import {
  and,
  eq,
  exists,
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
} from "../calendar-sharing.ts";
import type { Database } from "../db/index.ts";
import {
  accounts,
  announcementDismissals,
  announcements,
  budgetAudiences,
  calendarAudiences,
  calendarEditors,
  chapterSettings,
  credits,
  duesPayments,
  emailSends,
  eventAttendance,
  eventCarRiders,
  eventCars,
  eventSignUps,
  eventWaitlist,
  featureSwitchAudience,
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
  notificationChoices,
  notifications,
  notificationSeen,
  officerTableViews,
  outbox,
  requirementOverrides,
  savedFilters,
  savedReports,
  scheduledJob,
  sharedFileStars,
  signInMethods,
  taskAudiences,
  tasks,
  taskSubmissions,
  verifications,
} from "../db/schema.ts";
import { pendingEmailOf } from "../email-change.ts";
import { GROUP_EMAIL_KIND } from "../email/group-email.ts";
import { dropFromAlerts } from "../meter-alerts.ts";
import { deleteUploadsBy } from "../task-uploads.ts";
import { deletedApoonlineId } from "./apoonline-id.ts";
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
  by: string,
): Promise<void> {
  // First, while what says which addresses are theirs is still there.
  await forgetEmail(tx, member);
  await forgetFormAnswers(tx, member.id, by);
  await forgetWords(tx, member.id);
  await forgetPicks(tx, member.id);
  await forgetOwnThings(tx, member);
}

/**
 * Answers to forms and the files sent with them. For approved ones the row
 * stays, empty, to say that it was approved and by whom; the rest go.
 */
async function forgetFormAnswers(tx: Database, memberId: string, by: string) {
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

/** What they wrote on events, and what officers wrote about them. Amounts and times stay. */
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
  await tx
    .update(duesPayments)
    .set({ note: null })
    .where(eq(duesPayments.memberId, memberId));
  await tx
    .update(credits)
    .set({ note: null })
    .where(eq(credits.memberId, memberId));
}

/**
 * Every setting that chose them by name. A list left with nobody reaches
 * nobody, except a calendar's: with no rows, everyone sees it. So when they
 * were the only one a calendar was for, their row stays to keep it private,
 * shown as "Former member".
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
    linkReads,
    // Seats they took in others' cars, and lines they waited in: neither says
    // what they went to.
    eventCarRiders,
    eventWaitlist,
  ]) {
    await tx.delete(table).where(eq(table.memberId, member.id));
  }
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
    .update(members)
    .set({
      progressSort: null,
      importedPnmClass: null,
      apoonlineId: member.apoonlineId && deletedApoonlineId(member.apoonlineId),
    })
    .where(eq(members.id, member.id));
}

/**
 * Their address in the records of email, and work queued to reach them, which
 * has nobody to go to now. What was sent still counts, under no address.
 */
async function forgetEmail(tx: Database, member: Leaving) {
  const addresses = await addressesOf(tx, member);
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
        eq(outbox.kind, GROUP_EMAIL_KIND),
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

async function forgetInOutbox(tx: Database, addresses: string[]) {
  const list = sql`array[${sql.join(
    addresses.map((a) => sql`${a}::text`),
    sql`, `,
  )}]`;
  // Asking Google to share a calendar with them, or that it was done. Asking
  // it to stop still goes out.
  await tx
    .delete(outbox)
    .where(
      and(
        sql`lower(${outbox.payload}->>'email') = any(${list})`,
        or(
          eq(outbox.kind, CALENDAR_SHARE_KIND),
          and(eq(outbox.kind, CALENDAR_UNSHARE_KIND), isNotNull(outbox.doneAt)),
        ),
      ),
    );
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

/**
 * Every address HQ has known them by, in lower case: their own, their
 * account's, the Google calendar they connected, and the ones a change of
 * email was from or to. One somebody else uses now is that person's.
 */
async function addressesOf(tx: Database, member: Leaving): Promise<string[]> {
  const found = new Set<string>();
  const add = (address: string | null | undefined) => {
    if (address?.includes("@")) found.add(address.trim().toLowerCase());
  };
  const [own] = await tx
    .select({ email: members.email })
    .from(members)
    .where(eq(members.id, member.id));
  add(own?.email);
  add(await pendingEmailOf(tx, member.id));
  if (member.accountId) {
    for (const { email } of await tx
      .select({ email: accounts.email })
      .from(accounts)
      .where(eq(accounts.id, member.accountId))) {
      add(email);
    }
    for (const { id } of await tx
      .select({ id: signInMethods.accountId })
      .from(signInMethods)
      .where(eq(signInMethods.userId, member.accountId))) {
      add(id);
    }
  }
  for (const { payload } of await tx
    .select({ payload: outbox.payload })
    .from(outbox)
    .where(sql`${outbox.payload}->>'memberId' = ${member.id}`)) {
    const { email, oldEmail, newEmail } = payload as Record<string, unknown>;
    for (const a of [email, oldEmail, newEmail]) {
      if (typeof a === "string") add(a);
    }
  }
  if (!found.size) return [];
  const list = [...found];
  const others = [
    ...(await tx
      .select({ address: sql<string>`lower(${members.email})` })
      .from(members)
      .where(
        and(
          ne(members.id, member.id),
          inArray(sql`lower(${members.email})`, list),
        ),
      )),
    ...(await tx
      .select({ address: sql<string>`lower(${accounts.email})` })
      .from(accounts)
      .where(
        and(
          member.accountId ? ne(accounts.id, member.accountId) : undefined,
          inArray(sql`lower(${accounts.email})`, list),
        ),
      )),
  ].map((o) => o.address);
  return list.filter((a) => !others.includes(a));
}
