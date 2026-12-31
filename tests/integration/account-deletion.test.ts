import { spawnSync } from "node:child_process";
import { symmetricEncrypt } from "better-auth/crypto";
import { and, eq, is, sql } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { approveSubmission, reopenSubmission } from "@/server/actions/tasks.ts";
import { previewPeopleImport } from "@/server/actions/import-people.ts";
import { addAdmin } from "@/server/actions/admins.ts";
import { addHolders, setPositionHolders } from "@/server/actions/groups.ts";
import {
  changeMemberEmail,
  deleteAccount,
  saveProfileAnswers,
  updateProfile,
} from "@/server/actions/members.ts";
import { setMemberPositions } from "@/server/actions/officer-table.ts";
import { grantRole } from "@/server/actions/roles.ts";
import { addTimelineNote } from "@/server/actions/timeline.ts";
import { now, pinClock, unpinClock } from "@/server/clock.ts";
import * as schema from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { revokeGoogleCalendar } from "@/server/google/revoke.ts";
import { processOutbox } from "@/server/jobs/outbox.ts";
import {
  countDeleted,
  finishDeletions,
} from "@/server/members/finish-deletions.ts";
import { getAccount, getMoneyMember, loadDuesAndFees } from "@/server/dues.ts";
import { getClosingList } from "@/server/closing.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { attendanceReport } from "@/server/reports.ts";
import { organiserOf } from "@/server/members/name.ts";
import { resetStorage, setStorage } from "@/server/storage/client.ts";
import { DELETE_OBJECT_KIND } from "@/server/storage/files.ts";
import { suggesterNames } from "@/server/suggestions.ts";
import { listStoredFiles } from "@/server/storage/listing.ts";
import { createFakeR2 } from "../acceptance/support/fake-r2.ts";
import { createTestDb } from "../support/db.ts";

// What deleting an account leaves in the database. Every column that points at
// a member, holds an address or phone number, or holds JSON is listed below,
// so a new one fails here until someone decides what deleting does to it.

const CLEARED = "cleared";
const did = "What they did as an officer, under the name they had.";
const event = "Part of an event's record.";
const nobody = "Names no member.";
const google = "One of HQ's own accounts.";

/** "cleared", or why it's kept. */
const COLUMNS: Record<string, string> = {
  // The person's own record: emptied, not deleted, so history has a name.
  "members.email": "Emptied on their row; the row keeps the name.",
  "members.phone": "Emptied on their row; the row keeps the name.",
  "members.account_id": "Emptied on their row; the row keeps the name.",
  "members.removed_by_member_id": did,
  "members.deleted_by_member_id": did,
  "members.email_corrected_by_member_id": did,
  // Signing in.
  "user.email": "Goes with the account's row.",
  "system_admins.email":
    "A system admin's own sign-in, apart from members': deleting a member's account leaves it, even with the same email.",
  "system_admins.pending_email":
    "A system admin's own pending new sign-in address, apart from members'. It goes with the system admin when they're removed.",
  "system_admin_preferences.value":
    "A system admin's own table setting (rows per page), with no member's data. Kept, and it goes with the system admin when they're removed.",
  "system_admin_sessions.ip_address":
    "A system admin's own session, apart from members'. It goes when they're removed.",
  "user.password_reset_forced_at": "Goes with the account's row.",
  "user.two_step_reset_at":
    "Goes with the account's row. It only holds back a change of email for a day.",
  "user.email_changed_by_officer_at":
    "Goes with the account's row. It only holds back a two-step reset for a day.",
  "user.last_signed_in_at": "Goes with the account's row.",
  "session.user_id": CLEARED,
  "session.ip_address": "Goes with the session's row.",
  "account.user_id": CLEARED,
  "two_factor.user_id": CLEARED,
  "invitations.member_id": CLEARED,
  "invitations.invited_by_member_id": did,
  // What they may do.
  "admins.member_id": CLEARED,
  "admins.added_by_member_id": did,
  "grants.member_id":
    "Roles from terms that have ended, with the positions they held then. This term's and later ones go.",
  "grants.approver_member_id": "Never set: approval of grants isn't built.",
  "position_overrides.set_by_member_id": did,
  "position_undos.by_member_id": CLEARED,
  "position_undos.removed": nobody,
  "position_holders.member_id": "Positions they held in terms that have ended.",
  "ended_position_holdings.member_id":
    "Positions they were taken off while the term ran, with the ones they held in terms that have ended.",
  "pnm_class_corrections.member_id": CLEARED,
  "position_transitions.completed_by_member_id": did,
  "position_transition_steps.done_by_member_id": did,
  "term_starts.reviewed_by_member_id": did,
  "term_starts.requirements_carried_by_member_id": did,
  "term_starts.carried_by_member_id": did,
  "term_start_choices.member_id":
    "What was carried into a term that has started, like the positions they held. What officers chose for one that hasn't goes.",
  "term_starts.statuses_at_start": nobody,
  "positions.account_email": google,
  // Their profile and history.
  "profile_answers.member_id": CLEARED,
  "profile_fields.options": nobody,
  "profile_fields.audience": nobody,
  "member_notes.member_id": CLEARED,
  "member_notes.author_id": did,
  "member_account_types.member_id": "Their account type in each term.",
  "member_account_type_changes.member_id":
    "The date their account type changed in a term.",
  "family_links.big_id": "Their place in the family tree, as Former member.",
  "family_links.little_id": "Their place in the family tree, as Former member.",
  "line_families.root_id": "Their place in the family tree, as Former member.",
  // Their choices and what HQ kept for them alone.
  "notifications.member_id": CLEARED,
  "notifications.parts":
    "Other members' notifications say the name until they're 12 months old, except the blog's and a driver's.",
  "notification_choices.member_id": CLEARED,
  "notification_seen.member_id": CLEARED,
  "push_subscriptions.member_id": CLEARED,
  "member_preferences.member_id": CLEARED,
  "member_preferences.value": "Goes with the row.",
  "officer_table_views.member_id": CLEARED,
  "officer_table_views.columns": nobody,
  "officer_table_views.widths": nobody,
  "saved_filters.member_id":
    "Only a filter a group email was sent to stays, so the email still says who it went to. The rest go.",
  "saved_filters.filter": "Other officers' own filters: no member is picked.",
  "saved_reports.member_id":
    "Only a report they shared stays, as Former member's. Private ones go.",
  "saved_reports.columns": nobody,
  "saved_reports.filters": nobody,
  "saved_reports.chart": nobody,
  "member_calendar_views.member_id": CLEARED,
  "hidden_chapter_calendars.member_id": CLEARED,
  "hidden_calendars.member_id": CLEARED,
  "member_calendar_adding.member_id": CLEARED,
  "member_event_copies.member_id": CLEARED,
  "member_busy_sync.member_id": CLEARED,
  "member_busy_times.member_id": CLEARED,
  "announcement_dismissals.member_id": CLEARED,
  "announcement_reached.member_id": CLEARED,
  "shared_file_stars.member_id": CLEARED,
  "link_reads.member_id": CLEARED,
  // Settings that chose people by name.
  "feature_switch_audience.member_id": CLEARED,
  "calendar_audiences.member_id": CLEARED,
  "calendar_editors.member_id": CLEARED,
  "task_audiences.member_id": CLEARED,
  "budget_audiences.member_id": CLEARED,
  "group_email_audiences.member_id": CLEARED,
  "group_email_skipped.member_id": CLEARED,
  "group_emails.skipped_no_email": "A count, naming nobody.",
  "announcements.audience": "Their id is taken out of it.",
  "tasks.approver_member_id": CLEARED,
  "feature_switch.changed_by_member_id": did,
  // Events.
  "event_sign_ups.member_id":
    "Past events they went to, cancelled or missed. Their note goes, and so does every place at an event still to come.",
  "event_waitlist.member_id": CLEARED,
  "event_check_ins.member_id": event,
  "event_check_ins.by_member_id": did,
  "event_attendance.member_id":
    "Only the times credit was worked out from. A summary they wrote goes.",
  "event_attendance_decisions.member_id": event,
  "event_attendance_decisions.amounts": nobody,
  "event_attendance_decisions.decided_by_member_id": did,
  "event_cars.driver_id":
    "That they drove, for driving credit. Where and when they left from goes.",
  "event_car_riders.member_id": CLEARED,
  "event_car_riders.driver_id": "Other members' seats in a car they drove.",
  "event_car_riders.dropped_by_id":
    "Why another member lost a seat; it reads Your driver.",
  "event_chairs.member_id":
    "Past events they ran. They come off every one still to come.",
  "event_chair_credits.member_id": "Credit for past events they ran.",
  "event_drafts.member_id": CLEARED,
  "event_drafts.form": "The draft is deleted with its pictures and files.",
  "event_files.added_by": "Files and photos they added to events.",
  "event_guests.email":
    "A guest is kept with the event and isn't matched to a member.",
  "event_guests.added_by_member_id": did,
  "event_links.created_by_member_id": did,
  "event_minutes.linked_by_member_id": did,
  "event_series.repeat": nobody,
  "events.locations": nobody,
  "events.who_can_see": nobody,
  "events.who_can_sign_up": nobody,
  "events.organiser_member_id":
    "Past events they ran. One still to come says Former member.",
  "events.closed_by_member_id": did,
  "events.close_approved_by_member_id": did,
  "events.created_by_member_id": did,
  "events.cancelled_by_member_id": did,
  "events.suggested_by_member_id": "Events they suggested.",
  "events.suggestion_decided_by_member_id": did,
  // Requirements, credit and tasks.
  "credits.member_id":
    "Credit they earned. An officer's note on it is kept, because it says what the credit was for.",
  "credits.added_by_member_id": did,
  "requirement_overrides.member_id":
    "The amount they owed, for past progress. The reason goes.",
  "requirement_overrides.set_by_member_id": did,
  "task_completions.member_id": "Tasks they did.",
  "task_submissions.member_id":
    "Only that an answer was approved, and by whom.",
  "task_submissions.answers": "Emptied for an approved answer.",
  "task_submissions.decided_by_member_id": did,
  "tasks.created_by_member_id": did,
  "task_questions.options": nobody,
  // Money. Officers' notes about them go.
  "dues_payments.member_id":
    "Payments they made. The note is kept, because it says how it was paid.",
  "dues_payments.recorded_by_member_id": did,
  "member_dues.member_id": "Dues changed for them. The note goes.",
  "member_dues.changed_by_member_id": did,
  "member_fees.member_id": "Fees they were charged.",
  "late_fees.member_id": "Late fees they were charged.",
  "store_orders.member_id": "Store orders they placed.",
  "ledger_entries.recorded_by_member_id": did,
  "budgets.created_by_member_id": did,
  // Announcements, group email and files.
  "announcements.posted_by": did,
  "group_emails.sent_by_member_id": did,
  "shared_files.added_by_member_id": did,
  "shared_files.starred_for_everyone_by_member_id": did,
  "shared_file_folders.created_by_member_id": did,
  "shared_file_folders.starred_for_everyone_by_member_id": did,
  "stored_files.uploaded_by":
    "Who uploaded a file. Their photo and form uploads are deleted.",
  "stored_files.deleted_by": did,
  "link_previews.preview": nobody,
  // The blog, where they read as Former member.
  "blog_posts.author_member_id": "Published posts, as Former member.",
  "blog_posts.sent_back_by_member_id": "Reads Former member.",
  "blog_posts.pending_edit": "Goes when its author's account does.",
  "blog_posts.public_images": nobody,
  "blog_post_versions.saved_by_member_id": "Reads Former member.",
  "blog_post_versions.fields": nobody,
  "blog_comments.author_member_id": "Comments, as Former member.",
  "blog_likes.member_id": CLEARED,
  "blog_comment_likes.member_id": CLEARED,
  "blog_post_views.member_id": CLEARED,
  // Records of what HQ did.
  "chats.started_by_member_id":
    "Counts the chats someone started in the last hour. No screen shows it.",
  "chats.deleted_by_member_id": did,
  "chats.permissions": nobody,
  "chats.details_set":
    "Who set a chat's name, description or photo, for a report about it. It holds only their id.",
  "chat_members.member_id":
    "Their place in their chats, as Former member, so what they wrote can be found and erased.",
  "chat_members.added_by_member_id":
    "Who added someone to a chat, as Former member.",
  "chat_members.reached_by": nobody,
  "message_reports.messages":
    "What was reported, with only ids for who wrote it. Deleted 12 months after the report was made, whoever leaves.",
  "message_reports.group_details":
    "A reported group's name and description, with only ids for who set them.",
  "message_reports.reporter_member_id":
    "Reads Former member. The report is deleted 12 months after it was made.",
  "message_reports.reported_member_id":
    "Reads Former member. The report is deleted 12 months after it was made.",
  "message_reports.message_removed_by_member_id": did,
  "message_reports.closed_by_member_id": did,
  "message_sending_off.member_id":
    "An id and a date. It goes when sending is turned back on.",
  "message_sending_off.turned_off_by_member_id": did,
  "message_blocks.blocker_member_id": CLEARED,
  "message_blocks.blocked_member_id": CLEARED,
  "audit_log.actor_member_id": "The record of changes.",
  "email_sends.address": "Their address is replaced, so totals still count it.",
  "outbox.payload":
    "Work for them goes, and their address and id come out of the rest.",
  "scheduled_job.payload": "Work for them goes.",
  "service_readings.reading":
    "Counts and statuses read from the services. Never a member's.",
  "google_connections.email": google,
  "google_connections.connected_by": did,
};

const tables = Object.values(schema)
  .filter((t) => is(t, PgTable))
  .map((t) => getTableConfig(t));

/** Every "table.column" that could hold something of a member's. */
const holding = tables.flatMap((t) => {
  const linked = new Set(
    t.foreignKeys.flatMap((f) => {
      const { columns, foreignTable } = f.reference();
      const to = getTableConfig(foreignTable).name;
      return to === "members" || to === "user"
        ? columns.map((c) => c.name)
        : [];
    }),
  );
  return t.columns
    .filter(
      (c) =>
        linked.has(c.name) ||
        c.columnType === "PgJsonb" ||
        // What was done to someone's sign-in, and when.
        (t.name === "user" && /_at$/.test(c.name) && !c.notNull) ||
        /(^|_)(member_id|driver_id|email|address|phone)$/.test(c.name),
    )
    .map((c) => `${t.name}.${c.name}`);
});

it("says what deleting an account does to every column that points at a member, holds an address or holds JSON", () => {
  const listed = Object.keys(COLUMNS);
  expect(
    holding.filter((c) => !listed.includes(c)),
    "new columns: list each as cleared, and clear it, or say why it's kept",
  ).toEqual([]);
  expect(
    listed.filter((c) => !holding.includes(c)),
    "columns that are gone",
  ).toEqual([]);
});

// The person, with words no other row uses.
const ADDRESS = "Jordan.Quillfeather@example.test";
const OLD_ADDRESS = "jordy.before@example.test";
const NEW_ADDRESS = "jordan.pending@example.test";
const GOOGLE_ADDRESS = "jordan.calendar@example.test";
const PHONE = "619-555-0177";
const SECRET = "zxsecret";
const APP_SECRET = "a-test-secret";
const secret = (what: string) => `${SECRET} ${what}`;

let t: Awaited<ReturnType<typeof createTestDb>>;
let r2: ReturnType<typeof createFakeR2>;
let saved: string | undefined;
let maya: string;
let jordan: string;
let sam: string;
let ids: Record<
  "past" | "term" | "event" | "calendar" | "task" | "post",
  string
>;

const s = schema;
const AT = new Date("2027-02-10T20:00:00Z");

/** Inserts one row and gives it back. */
async function add<T extends PgTable>(
  table: T,
  values: T["$inferInsert"],
): Promise<T["$inferSelect"]> {
  const [row] = (await t.db
    .insert(table)
    .values(values as never)
    .returning()) as T["$inferSelect"][];
  return row!;
}

const remove = async () => {
  const r = await deleteAccount(t.db, { memberId: maya }, { memberId: jordan });
  expect(r.ok, JSON.stringify(r)).toBe(true);
};

beforeEach(async () => {
  saved = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
  r2 = createFakeR2({ now });
  setStorage(r2.storage);
  pinClock(AT);
  vi.stubEnv("BETTER_AUTH_SECRET", APP_SECRET);
  for (const name of [
    "remove-members",
    "roster",
    "events",
    "tasks",
    "form-builder",
    "waiting-list",
  ]) {
    await add(s.featureSwitches, { name, state: "everyone" });
  }
  clearSwitchCache();
  const past = await add(s.terms, {
    name: "Fall 2026",
    startsOn: "2026-08-24",
    endsOn: "2026-12-11",
  });
  const term = await add(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  maya = (await add(s.members, { firstName: "Maya", lastName: "Chen" })).id;
  sam = (await add(s.members, { firstName: "Sam", lastName: "Ortiz" })).id;
  await add(s.admins, { memberId: maya });
  await add(s.accounts, {
    id: "jordan-account",
    name: "Jordan Quillfeather",
    email: ADDRESS,
  });
  jordan = (
    await add(s.members, {
      firstName: "Jordana",
      preferredFirstName: "Jordan",
      lastName: "Quillfeather",
      email: ADDRESS,
      phone: PHONE,
      accountId: "jordan-account",
      apoonlineId: secret("apo id"),
      importedPnmClass: secret("Fall 1987"),
      progressSort: "name",
    })
  ).id;
  const calendar = await add(s.calendars, { name: "Meetings", color: "blue" });
  const task = await add(s.tasks, {
    title: "Paperwork",
    termId: term.id,
    dueOn: "2027-03-01",
    how: "form",
    approverMemberId: jordan,
  });
  const past1 = await add(s.events, {
    title: "Beach cleanup",
    startsAt: new Date("2027-02-03T18:00:00Z"),
    endsAt: new Date("2027-02-03T20:00:00Z"),
  });
  const post = await add(s.blogPosts, {
    authorMemberId: jordan,
    title: "Our retreat",
    slug: "our-retreat",
    state: "published",
    publishedAt: AT,
  });
  ids = {
    past: past.id,
    term: term.id,
    event: past1.id,
    calendar: calendar.id,
    task: task.id,
    post: post.id,
  };
});

afterEach(async () => {
  vi.unstubAllEnvs();
  resetStorage();
  unpinClock();
  clearSwitchCache();
  if (saved === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = saved;
  await t.close();
});

/** A row for Jordan in every column that's cleared, and their words in the rest. */
async function fillEverything() {
  const memberId = jordan;
  const eventId = ids.event;
  const later = new Date("2027-03-01T00:00:00Z");
  // Signing in, and what they may do.
  await add(s.admins, { memberId });
  await add(s.sessions, {
    id: "session",
    userId: "jordan-account",
    token: "token",
    expiresAt: later,
    createdAt: AT,
    updatedAt: AT,
    ipAddress: secret("ip"),
  });
  await add(s.signInMethods, {
    id: "google-calendar",
    accountId: GOOGLE_ADDRESS,
    providerId: "google-calendar",
    userId: "jordan-account",
    refreshToken: await symmetricEncrypt({
      key: APP_SECRET,
      data: "token-now",
    }),
    createdAt: AT,
    updatedAt: AT,
  });
  await add(s.twoFactors, {
    id: "two-factor",
    // Stored as the app stores it, which finishing a deletion checks.
    secret: await symmetricEncrypt({
      key: APP_SECRET,
      data: secret("two-step"),
    }),
    backupCodes: secret("codes"),
    userId: "jordan-account",
  });
  await add(s.verifications, {
    id: "reset",
    identifier: "reset-password:token",
    value: "jordan-account",
    expiresAt: later,
  });
  await add(s.verifications, {
    id: "change",
    identifier: `email-change:${memberId}`,
    value: JSON.stringify({
      email: NEW_ADDRESS,
      tokenHash: "hash",
      requestedByMemberId: maya,
      sentAt: AT.toISOString(),
    }),
    expiresAt: later,
  });
  const invitation = await add(s.invitations, {
    memberId,
    tokenHash: "hash",
    sentAt: AT,
    expiresAt: later,
  });
  // Profile, notes and choices.
  const [field] = await t.db.select().from(s.profileFields).limit(1);
  await add(s.profileAnswers, {
    memberId,
    fieldId: field!.id,
    value: secret("answer"),
  });
  await add(s.memberNotes, {
    id: crypto.randomUUID(),
    memberId,
    authorId: maya,
    notedOn: "2027-02-01",
    body: secret("officer's note"),
  });
  const notice = await add(s.notifications, {
    key: "their-notification",
    memberId,
    category: "events",
    kind: "credit-added",
    icon: "circle-check",
    parts: [{ text: secret("their notification") }],
  });
  await add(s.notificationChoices, {
    memberId,
    kind: "credit",
    channel: "push",
    enabled: false,
  });
  await add(s.notificationSeen, { memberId, seenAt: AT });
  await add(s.pnmClassCorrections, { memberId, termId: ids.term });
  await add(s.pushSubscriptions, {
    memberId,
    endpoint: secret("endpoint"),
    p256dh: "k",
    auth: "a",
  });
  await add(s.memberPreferences, {
    memberId,
    name: "home",
    value: secret("preference"),
  });
  const undone = await add(s.groups, { name: "Undone" });
  await add(s.positionUndos, {
    positionId: (await add(s.positions, { groupId: undone.id, name: "Clerk" }))
      .id,
    byMemberId: memberId,
    until: AT,
    removed: {},
  });
  await add(s.messageBlocks, {
    blockerMemberId: memberId,
    blockedMemberId: maya,
  });
  await add(s.messageBlocks, {
    blockerMemberId: sam,
    blockedMemberId: memberId,
  });
  await add(s.officerTableViews, { memberId, columns: [secret("column")] });
  await add(s.savedFilters, {
    memberId,
    name: secret("filter"),
    filter: {},
  });
  for (const shared of [true, false]) {
    await add(s.savedReports, {
      memberId,
      name: shared ? "Shared report" : secret("private report"),
      subject: "members",
      columns: [],
      filters: {},
      shared,
    });
  }
  // Calendars.
  await add(s.memberCalendarViews, { memberId, screen: "phone", view: "day" });
  await add(s.eventDrafts, {
    id: "30000000-0000-4000-8000-000000000001",
    memberId,
    form: { values: { title: "A draft" } },
  });
  await add(s.hiddenChapterCalendars, { memberId, calendarId: ids.calendar });
  await add(s.hiddenGoogleCalendars, { memberId, calendarId: secret("cal") });
  await add(s.memberCalendarAdding, {
    memberId,
    googleCalendarId: GOOGLE_ADDRESS,
  });
  await add(s.memberEventCopies, {
    memberId,
    eventId,
    googleCalendarId: GOOGLE_ADDRESS,
  });
  await add(s.memberBusySync, { memberId });
  await add(s.memberBusyTimes, {
    memberId,
    calendarId: GOOGLE_ADDRESS,
    startsAt: AT,
    endsAt: later,
  });
  // Settings that chose them.
  const group = await add(s.groups, { name: "Service" });
  await add(s.featureSwitches, { name: "store", state: "some" });
  await add(s.featureSwitchAudience, { switchName: "store", memberId });
  await add(s.calendarAudiences, { calendarId: ids.calendar, memberId });
  await add(s.calendarAudiences, {
    calendarId: ids.calendar,
    groupId: group.id,
  });
  await add(s.calendarEditors, { calendarId: ids.calendar, memberId });
  await add(s.taskAudiences, { taskId: ids.task, memberId });
  const budget = await add(s.budgets, {
    termId: ids.term,
    groupId: group.id,
    name: "Service",
    cents: 1000,
  });
  await add(s.budgetAudiences, { budgetId: budget.id, memberId });
  const groupEmail = await add(s.groupEmails, {
    id: crypto.randomUUID(),
    sentByMemberId: maya,
    subject: "Hello",
    body: "<p>Hi</p>",
    recipientCount: 2,
    skippedBounced: 0,
  });
  await add(s.groupEmailAudiences, { groupEmailId: groupEmail.id, memberId });
  await add(s.groupEmailSkipped, {
    groupEmailId: groupEmail.id,
    memberId,
    reason: "bounces",
  });
  const announcement = await add(s.announcements, {
    postedBy: maya,
    text: "News",
    postedAt: AT,
    audience: {
      kind: "custom",
      accountTypeIds: [],
      groupIds: [],
      positionIds: [],
      memberIds: [memberId, sam],
    },
  });
  await add(s.announcementDismissals, {
    announcementId: announcement.id,
    memberId,
  });
  await add(s.announcementReached, {
    announcementId: announcement.id,
    memberId,
  });
  // Events: their words, their car, a seat and a place in line.
  await add(s.eventSignUps, {
    eventId,
    memberId,
    note: secret("sign-up note"),
    noteForEveryone: true,
  });
  await add(s.eventAttendance, {
    eventId,
    memberId,
    summary: secret("what they did"),
  });
  await add(s.eventCars, {
    eventId,
    driverId: memberId,
    seats: 3,
    leavingFrom: secret("their street"),
    leavingAt: 600,
  });
  const other = await add(s.events, {
    title: "Retreat",
    startsAt: new Date("2027-02-05T18:00:00Z"),
    endsAt: new Date("2027-02-05T20:00:00Z"),
  });
  await add(s.eventCars, { eventId: other.id, driverId: sam, seats: 3 });
  await add(s.eventCarRiders, { eventId: other.id, memberId, driverId: sam });
  await add(s.eventWaitlist, { eventId: other.id, memberId });
  await add(s.eventAttendance, {
    eventId: other.id,
    memberId,
    arrived: "18:00",
    left: "20:00",
  });
  // What officers wrote beside amounts.
  const requirement = await add(s.requirements, {
    name: "Service",
    color: "blue",
    kind: "hours",
  });
  const inTerm = { requirementId: requirement.id, termId: ids.term, memberId };
  await add(s.requirementTerms, {
    requirementId: requirement.id,
    termId: ids.term,
  });
  await add(s.requirementOverrides, {
    ...inTerm,
    amount: 60,
    reason: secret("reason"),
  });
  await add(s.credits, { ...inTerm, amount: 30, note: "Beach cleanup" });
  await add(s.duesTerms, { termId: ids.term, dueOn: "2027-03-19" });
  await add(s.memberDues, {
    memberId,
    termId: ids.term,
    cents: 4000,
    note: secret("dues note"),
  });
  await add(s.duesPayments, {
    id: crypto.randomUUID(),
    memberId,
    cents: 1000,
    paidOn: "2027-02-01",
    duesTermId: ids.term,
    note: "Check 1042",
  });
  await add(s.taskSubmissions, {
    taskId: ids.task,
    memberId,
    answers: { question: secret("form answer") },
    state: "approved",
    decidedByMemberId: maya,
    decidedAt: AT,
  });
  // The blog and files.
  await add(s.blogLikes, { postId: ids.post, memberId });
  await add(s.blogPostViews, { postId: ids.post, memberId });
  const comment = await add(s.blogComments, {
    postId: ids.post,
    authorMemberId: sam,
    text: "Nice",
  });
  await add(s.blogCommentLikes, { commentId: comment.id, memberId });
  const folder = await add(s.sharedFileFolders, {
    name: "Forms",
    slug: "forms",
  });
  await add(s.sharedFileStars, { memberId, folderId: folder.id });
  await add(s.linkReads, { memberId });
  // Email: the records, and work done and waiting.
  for (const [i, address] of [
    ADDRESS.toLowerCase(),
    OLD_ADDRESS,
    NEW_ADDRESS,
  ].entries()) {
    await add(s.emailSends, {
      jobKey: `group-email:${i}`,
      address,
      kind: "group-email",
      sentAt: AT,
    });
  }
  const work = (
    key: string,
    kind: string,
    payload: unknown,
    more: Partial<typeof s.outbox.$inferInsert> = { doneAt: AT },
  ) => add(s.outbox, { key, kind, payload, ...more });
  await work("changed", "email-changed", {
    memberId,
    confirmId: crypto.randomUUID(),
    oldEmail: OLD_ADDRESS,
    newEmail: ADDRESS,
  });
  await work(
    "code",
    "two-step-code-email",
    { requestId: "r", accountId: "jordan-account", to: ADDRESS, code: "1" },
    {},
  );
  await work(
    "notice",
    "notification-email",
    { notificationId: notice.id, subject: secret("subject") },
    {},
  );
  await work("invite", "invite-email", {
    invitationId: invitation.id,
    sendId: "s",
  });
  await work("group", "group-email", {
    id: groupEmail.id,
    memberIds: [memberId, sam],
  });
  await work("alert", "usage-alert", {
    jobKey: "alert",
    emails: [
      { address: ADDRESS, subject: "s", text: "t", html: "h" },
      { address: "maya@example.test", subject: "s", text: "t", html: "h" },
    ],
  });
  await work("share", "calendar-share", {
    calendarId: ids.calendar,
    email: ADDRESS,
    number: 1,
  });
  // They disconnected this Google account before, and Google wasn't told yet.
  await work(
    "google-calendar-revoke:before",
    "google-calendar-revoke",
    {
      connectionId: "before",
      token: await symmetricEncrypt({ key: APP_SECRET, data: "token-before" }),
      googleAccountId: GOOGLE_ADDRESS,
      disconnectedBy: memberId,
    },
    {},
  );
  await work("theirs", "notification-email", {
    notificationId: crypto.randomUUID(),
    subject: "Jordan Quillfeather paid more than they owe",
  });
  await work(
    "failed",
    "backup-overdue-email",
    { jobKey: "k", emails: [] },
    { lastError: `Couldn't send to ${ADDRESS}`, attempts: 1 },
  );
  await add(s.scheduledJob, {
    key: "hold",
    kind: "spot-opened",
    payload: { eventId, memberId, offeredAt: AT.toISOString() },
    runAt: later,
  });
}

/** Every table's rows as text. */
async function everything(): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for (const { name } of tables) {
    const { rows } = (await t.db.execute(
      sql`select coalesce(string_agg(r::text, ' | '), '') as text from ${sql.identifier(name)} r`,
    )) as unknown as { rows: { text: string }[] };
    found.set(name, rows[0]!.text);
  }
  return found;
}

const rowsOf = async (column: string) => {
  const [table, name] = column.split(".") as [string, string];
  const id = name === "user_id" ? "jordan-account" : jordan;
  const { rows } = (await t.db.execute(
    sql`select count(*)::int as n from ${sql.identifier(table)} where ${sql.identifier(name)}::text = ${id}`,
  )) as unknown as { rows: { n: number }[] };
  return rows[0]!.n;
};

describe("deleting an account", () => {
  it("empties every column listed as cleared, and leaves no address, phone number or free text of theirs anywhere", async () => {
    await fillEverything();
    const cleared = Object.keys(COLUMNS).filter((c) => COLUMNS[c] === CLEARED);
    for (const column of cleared) {
      expect(await rowsOf(column), `${column} has a row to clear`).not.toBe(0);
    }

    await remove();

    for (const column of cleared) {
      expect(await rowsOf(column), column).toBe(0);
    }
    const tellsOnThem = new RegExp(
      [
        SECRET,
        ...[ADDRESS, OLD_ADDRESS, NEW_ADDRESS, GOOGLE_ADDRESS, PHONE],
      ].join("|"),
      "i",
    );
    const left = await everything();
    for (const [table, text] of left) {
      expect(tellsOnThem.exec(text)?.[0], table).toBeUndefined();
    }
    // The name is only on their own row and in the record of changes.
    expect(
      [...left].flatMap(([table, text]) =>
        /Quillfeather/.test(text) ? [table] : [],
      ),
    ).toEqual(["members", "audit_log"]);
  });

  it("keeps the amounts, times and approvals that the words were beside", async () => {
    await fillEverything();
    await remove();
    const theirs = async <T extends PgTable>(table: T) =>
      (await t.db
        .select()
        .from(table as PgTable)
        .where(sql`member_id = ${jordan}`)) as T["$inferSelect"][];
    expect(await theirs(s.credits)).toMatchObject([
      { amount: 30, note: "Beach cleanup" },
    ]);
    expect(await theirs(s.duesPayments)).toMatchObject([
      { cents: 1000, note: "Check 1042" },
    ]);
    expect(await theirs(s.memberDues)).toMatchObject([
      { cents: 4000, note: "" },
    ]);
    expect(await theirs(s.requirementOverrides)).toMatchObject([
      { amount: 60, reason: "" },
    ]);
    expect(await theirs(s.eventAttendance)).toMatchObject([
      { summary: null, arrived: "18:00", left: "20:00" },
    ]);
    expect(await theirs(s.eventSignUps)).toHaveLength(1);
    expect(await theirs(s.taskSubmissions)).toMatchObject([
      { state: "approved", decidedByMemberId: maya, answers: {} },
    ]);
    expect(await theirs(s.savedReports)).toMatchObject([
      { name: "Shared report", shared: true },
    ]);
    expect(
      await t.db
        .select()
        .from(s.eventCars)
        .where(eq(s.eventCars.driverId, jordan)),
    ).toMatchObject([{ seats: 3, leavingFrom: null, leavingAt: null }]);
    // The totals of what was sent still count.
    const sends = await t.db.select().from(s.emailSends);
    expect(sends).toHaveLength(3);
    expect(sends.every((e) => e.sentAt)).toBe(true);
  });

  it("keeps work and lists for other people", async () => {
    await fillEverything();
    await remove();
    const [announcement] = await t.db.select().from(s.announcements);
    expect(announcement!.audience).toMatchObject({ memberIds: [sam] });
    const work = new Map(
      (await t.db.select().from(s.outbox)).map((o) => [o.key, o.payload]),
    );
    expect(work.get("group")).toMatchObject({ memberIds: [sam] });
    expect(work.get("alert")).toMatchObject({
      emails: [{ address: "maya@example.test" }],
    });
  });

  it("still tells Google about every calendar they connected, an earlier disconnect's included, with no address or id of theirs in the work", async () => {
    await fillEverything();
    await remove();
    const waiting = await t.db
      .select()
      .from(s.outbox)
      .where(eq(s.outbox.kind, "google-calendar-revoke"));
    expect(waiting.map((r) => [r.key, r.doneAt]).sort()).toEqual([
      ["google-calendar-revoke:before", null],
      ["google-calendar-revoke:google-calendar", null],
    ]);
    for (const row of waiting) {
      expect(JSON.stringify(row)).not.toContain(GOOGLE_ADDRESS);
      expect(JSON.stringify(row)).not.toContain(jordan);
    }

    const revoked: (string | null)[] = [];
    await processOutbox(t.db, {
      "google-calendar-revoke": revokeGoogleCalendar({
        fetch: async (_url, init) => {
          revoked.push(new URLSearchParams(String(init?.body)).get("token"));
          return Response.json({});
        },
      }),
    });
    expect(revoked.sort()).toEqual(["token-before", "token-now"]);
  });

  it("keeps who a group email went to when that was one of their saved filters, and deletes their other filters", async () => {
    const filter = (name: string) =>
      add(s.savedFilters, {
        memberId: jordan,
        name,
        filter: { status: ["Active"] },
      });
    const used = await filter("Actives behind");
    await filter("Never used");
    await add(s.groupEmails, {
      id: crypto.randomUUID(),
      sentByMemberId: jordan,
      subject: "Hello",
      body: "<p>Hi</p>",
      savedFilterId: used.id,
      recipientCount: 2,
      skippedBounced: 0,
    });
    await remove();
    // The email's page reads the filter's name through this.
    expect(await t.db.select().from(s.groupEmails)).toMatchObject([
      { savedFilterId: used.id },
    ]);
    expect(await t.db.select().from(s.savedFilters)).toMatchObject([
      {
        id: used.id,
        name: "Actives behind",
        filter: { status: ["Active"] },
      },
    ]);
  });

  it("deletes answers that weren't approved, and every file sent with a form through the queue", async () => {
    await add(s.taskSubmissions, {
      taskId: ids.task,
      memberId: jordan,
      answers: {},
      state: "submitted",
    });
    r2.put("upload", "pdf");
    await add(s.storedFiles, {
      key: "upload",
      bucket: r2.storage.bucket,
      kind: "task-upload",
      size: 3,
      contentType: "application/pdf",
      uploadedBy: jordan,
      belongsToType: "task-submission",
      belongsToId: `${ids.task}:${jordan}`,
      confirmedAt: AT,
    });
    await remove();
    const { files } = await listStoredFiles(t.db, { deleted: true });
    expect(files[0]!.belongsTo!.label).toBe("Paperwork, Former member");
    expect(await t.db.select().from(s.taskSubmissions)).toEqual([]);
    const [file] = await t.db.select().from(s.storedFiles);
    expect(file).toMatchObject({ deleteReason: "Account deleted" });
    expect(r2.keys()).toEqual(["upload"]);
    expect((await t.db.select().from(s.outbox)).map((o) => o.kind)).toEqual([
      DELETE_OBJECT_KIND,
    ]);
  });

  it("refuses to reopen or approve an answer once its account is deleted", async () => {
    await add(s.taskSubmissions, {
      taskId: ids.task,
      memberId: jordan,
      answers: {},
      state: "approved",
      decidedByMemberId: maya,
      decidedAt: AT,
    });
    await remove();
    const input = { taskId: ids.task, memberId: jordan };
    for (const action of [reopenSubmission, approveSubmission]) {
      expect((await action(t.db, { memberId: maya }, input)).ok).toBe(false);
    }
  });

  it("keeps a calendar private when they were the only one it was for", async () => {
    await add(s.calendarAudiences, {
      calendarId: ids.calendar,
      memberId: jordan,
    });
    await remove();
    expect(await t.db.select().from(s.calendarAudiences)).toMatchObject([
      { calendarId: ids.calendar, memberId: jordan },
    ]);
  });

  it("sends a usage alert that was for them alone to the system admin", async () => {
    const alert = (more: object) => ({
      on: true,
      first: 80,
      second: null,
      pace: false,
      me: false,
      advisor: false,
      memberIds: [jordan],
      ...more,
    });
    await add(s.chapterSettings, {
      name: "alert:emails",
      value: JSON.stringify(alert({})),
    });
    await add(s.chapterSettings, {
      name: "alert:jobs",
      value: JSON.stringify(alert({ memberIds: [jordan, sam] })),
    });
    await add(s.chapterSettings, {
      name: "alert:storage",
      value: JSON.stringify(alert({ advisor: true })),
    });
    await t.db
      .update(s.members)
      .set({ email: "sam@example.test" })
      .where(eq(s.members.id, sam));
    await remove();
    const { getAlertSettings } = await import("@/server/meter-alerts.ts");
    const settings = await getAlertSettings(t.db);
    expect(settings.emails).toMatchObject({ me: true, memberIds: [] });
    expect(settings.jobs).toMatchObject({ me: false, memberIds: [sam] });
    // The advisor is ticked, but no address is saved for them.
    expect(settings.storage).toMatchObject({ me: true, advisor: true });
  });

  it("clears an address that was changed outside HQ's own steps, found through an email to them alone", async () => {
    const notice = await add(s.notifications, {
      key: "n",
      memberId: jordan,
      category: "events",
      kind: "event-reminder",
      icon: "calendar",
      parts: [{ text: "Tomorrow" }],
    });
    for (const jobKey of [
      `notification-email:${notice.id}`,
      "group-email:some",
    ]) {
      await add(s.emailSends, {
        jobKey,
        address: OLD_ADDRESS,
        kind: "k",
        sentAt: AT,
      });
    }
    await remove();
    const sends = await t.db.select().from(s.emailSends);
    expect(sends.map((e) => e.address)).toEqual(
      sends.map((e) => `deleted:${e.id}`),
    );
  });

  it("takes them off the list of every event still to come, a cancelled place included, and keeps past ones", async () => {
    const event = (title: string, startsAt: string, more: object = {}) =>
      add(s.events, {
        title,
        startsAt: new Date(startsAt),
        endsAt: new Date(new Date(startsAt).getTime() + 3_600_000),
        ...more,
      });
    const next = await event("Next month", "2027-04-10T18:00:00Z");
    const left = await event("Left already", "2027-04-11T18:00:00Z");
    const calledOff = await event("Called off", "2027-04-12T18:00:00Z", {
      cancelledAt: AT,
    });
    for (const [eventId, cancelledAt] of [
      [ids.event!, null],
      [next.id, null],
      [left.id, AT],
      [calledOff.id, null],
    ] as const) {
      await add(s.eventSignUps, { eventId, memberId: jordan, cancelledAt });
    }
    await add(s.eventSignUps, { eventId: next.id, memberId: sam });
    await add(s.eventCars, { eventId: next.id, driverId: jordan, seats: 2 });
    await remove();
    const rows = await t.db.select().from(s.eventSignUps);
    expect(
      rows.map((r) => [r.eventId, r.memberId, r.cancelledAt]).sort(),
    ).toEqual(
      [
        [ids.event, jordan, null],
        [next.id, sam, null],
      ].sort(),
    );
    expect(await t.db.$count(s.eventCars)).toBe(0);
  });

  it("drops what officers chose about them for a term that hasn't started, and keeps the record of one that has", async () => {
    const term = async (name: string, startsOn: string, endsOn: string) => {
      const { id } = await add(s.terms, { name, startsOn, endsOn });
      return id;
    };
    const summer = await term("Summer 2027", "2027-06-01", "2027-08-01");
    const fall = await term("Fall 2027", "2027-08-23", "2027-12-17");
    await add(s.termStarts, { termId: summer, settledAt: AT, carriedAt: AT });
    await add(s.termStarts, { termId: fall, settledAt: AT, reviewedAt: AT });
    const group = await add(s.groups, { name: "Choir" });
    const position = await add(s.positions, {
      groupId: group.id,
      name: "Singer",
    });
    const role = await add(s.roles, { name: "Sings" });
    const grant = await add(s.grants, {
      roleId: role.id,
      termId: ids.term!,
      memberId: jordan,
    });
    for (const termId of [summer, fall]) {
      for (const memberId of [jordan, sam]) {
        await add(s.termStartChoices, {
          termId,
          positionId: position.id,
          memberId,
          carry: true,
        });
      }
    }
    await add(s.termStartChoices, {
      termId: fall,
      grantId: grant.id,
      carry: true,
    });
    await remove();
    const kept = await t.db.select().from(s.termStartChoices);
    expect(kept.map((c) => [c.termId, c.memberId]).sort()).toEqual(
      [
        [summer, jordan],
        [summer, sam],
        [fall, sam],
      ].sort(),
    );
  });

  it("takes them off as chair of events still to come, and names them as organiser only on past ones", async () => {
    const next = await add(s.events, {
      title: "Next month",
      startsAt: new Date("2027-04-10T18:00:00Z"),
      endsAt: new Date("2027-04-10T20:00:00Z"),
      organiserMemberId: jordan,
    });
    await t.db
      .update(s.events)
      .set({ organiserMemberId: jordan })
      .where(eq(s.events.id, ids.event!));
    for (const eventId of [ids.event!, next.id]) {
      await add(s.eventChairs, { eventId, memberId: jordan });
    }
    await add(s.eventChairs, { eventId: next.id, memberId: sam });
    const past = await t.db
      .select()
      .from(s.events)
      .where(eq(s.events.id, ids.event!));
    await remove();
    const chairs = await t.db.select().from(s.eventChairs);
    expect(chairs.map((c) => [c.eventId, c.memberId]).sort()).toEqual(
      [
        [ids.event, jordan],
        [next.id, sam],
      ].sort(),
    );
    const organiser = (starts: Date, organiserId = jordan) =>
      organiserOf(t.db, { organiserId, starts });
    expect(await organiser(next.startsAt)).toEqual({
      name: "Former member",
      inChapter: false,
    });
    expect(await organiser(past[0]!.startsAt)).toEqual({
      name: "Jordan Quillfeather",
      inChapter: false,
    });

    // Someone removed from the chapter keeps their name, and has left it too.
    const named = { name: "Sam Ortiz" };
    expect(await organiser(next.startsAt, sam)).toEqual({
      ...named,
      inChapter: true,
    });
    await t.db
      .update(s.members)
      .set({ removedAt: AT })
      .where(eq(s.members.id, sam));
    expect(await organiser(next.startsAt, sam)).toEqual({
      ...named,
      inChapter: false,
    });
  });

  it("keeps the name in the chapter's records with no profile to open", async () => {
    await add(s.eventSignUps, { eventId: ids.event!, memberId: jordan });
    await add(s.eventSignUps, { eventId: ids.event!, memberId: sam });
    await t.db
      .update(s.events)
      .set({ closedAt: AT, closeApprovedAt: AT })
      .where(eq(s.events.id, ids.event!));
    await remove();
    const access = await loadAccess(t.db, maya);
    const period = { from: "2027-02-01", to: "2027-02-28" };
    const { rows } = await attendanceReport(t.db, access, period);
    const closing = await getClosingList(t.db, access, ids.event!);
    if (!closing || closing === "forbidden") throw new Error("No list");
    for (const list of [rows, closing.rows]) {
      expect(list.map((r) => [r.name, r.hasProfile]).sort()).toEqual([
        ["Jordan Quillfeather", false],
        ["Sam Ortiz", true],
      ]);
    }
    expect(await getMoneyMember(t.db, jordan, ids.term!)).toMatchObject({
      name: "Jordan Quillfeather",
      hasProfile: false,
    });
  });

  it("refuses a note about them, and names them Former member as who suggested an event", async () => {
    await add(s.featureSwitches, {
      name: "member-timeline",
      state: "everyone",
    });
    clearSwitchCache();
    await remove();
    const note = await addTimelineNote(
      t.db,
      { memberId: maya },
      { memberId: jordan, date: "2027-02-01", note: "Late" },
    );
    expect(note).toMatchObject({ ok: false, error: "not-found" });
    const suggester = await suggesterNames(t.db, [jordan, sam]);
    expect([suggester(jordan), suggester(sam)]).toEqual([
      "A former member",
      "Sam Ortiz",
    ]);
  });

  it("gives a deleted account nothing back from a page left open since", async () => {
    for (const name of ["groups-and-positions", "roles-and-grants"]) {
      await add(s.featureSwitches, { name, state: "everyone" });
    }
    clearSwitchCache();
    const group = await add(s.groups, { name: "Service" });
    const [chair, other] = [
      await add(s.positions, { name: "Chair", groupId: group.id }),
      await add(s.positions, { name: "Vice chair", groupId: group.id }),
    ];
    const role = await add(s.roles, { name: "Helper" });
    const [past] = await t.db
      .select()
      .from(s.terms)
      .where(eq(s.terms.name, "Fall 2026"));
    const held = { positionId: chair.id, memberId: jordan, termId: past!.id };
    await add(s.positionHolders, held);
    const [phone] = await t.db
      .select()
      .from(s.profileFields)
      .where(eq(s.profileFields.key, "phone"));
    const termId = ids.term!;
    const by = { memberId: maya };
    /** What an officer's open page can save about someone. */
    const saves = async (memberId: string, email: string) => ({
      profile: await updateProfile(t.db, by, {
        memberId,
        phone: "(619) 555-0134",
      }),
      answers: await saveProfileAnswers(t.db, by, {
        memberId,
        preferredFirstName: "Jo",
        answers: { [phone!.id]: "(619) 555-0134" },
      }),
      email: await changeMemberEmail(t.db, by, { memberId, email }),
      admin: await addAdmin(t.db, by, { memberId }),
      role: await grantRole(t.db, by, { memberId, roleId: role.id, termId }),
      tablePosition: await setMemberPositions(t.db, by, {
        memberId,
        positionIds: [chair.id],
      }),
      position: await addHolders(t.db, by, {
        positionId: chair.id,
        termId,
        memberIds: [memberId],
      }),
      pastPosition: await setPositionHolders(t.db, by, {
        termId: past!.id,
        positions: [{ positionId: other.id, memberIds: [memberId] }],
      }),
    });
    for (const [what, r] of Object.entries(
      await saves(sam, "sam@example.test"),
    )) {
      expect(r, what).toMatchObject({ ok: true });
    }

    await remove();
    const row = async () =>
      (await t.db.select().from(s.members).where(eq(s.members.id, jordan)))[0];
    const before = await row();
    for (const [what, r] of Object.entries(await saves(jordan, ADDRESS))) {
      expect(r, what).toMatchObject({ ok: false, error: "not-found" });
    }
    expect(await row()).toEqual(before);
    for (const table of [s.admins, s.grants, s.profileAnswers, s.invitations]) {
      expect(await t.db.$count(table, eq(table.memberId, jordan))).toBe(0);
    }

    // The position they held in a term that has ended is still saved with it.
    expect(
      await setPositionHolders(t.db, by, {
        termId: past!.id,
        positions: [{ positionId: chair.id, memberIds: [jordan, sam] }],
      }),
    ).toMatchObject({ ok: true });
    expect(
      await t.db.$count(
        s.positionHolders,
        eq(s.positionHolders.memberId, jordan),
      ),
    ).toBe(1);
  });

  it("asks an officer to check an import's row with the name of a deleted account", async () => {
    await add(s.featureSwitches, { name: "invitations", state: "everyone" });
    clearSwitchCache();
    await remove();
    const preview = await previewPeopleImport(
      t.db,
      { memberId: maya },
      { rows: [{ name: "Jordan Quillfeather", email: "" }] },
    );
    expect(preview).toMatchObject({
      ok: true,
      data: {
        rows: [
          {
            toCheck: true,
            nameInHq: true,
            warnings: [
              "Same name as someone whose account was deleted. Check they aren't the same person.",
            ],
          },
        ],
      },
    });
  });

  it("finishes the clean-up for an account that was already deleted, and running it again changes nothing", async () => {
    await fillEverything();
    // Deleted, with only its own row emptied.
    await t.db
      .update(s.members)
      .set({
        deletedAt: AT,
        removedAt: AT,
        deletedByMemberId: maya,
        email: null,
        accountId: null,
      })
      .where(eq(s.members.id, jordan));
    expect(await countDeleted(t.db)).toBe(1);
    expect(await finishDeletions(t.db)).toBe(1);
    const own = async () =>
      (await t.db.select().from(s.members).where(eq(s.members.id, jordan)))[0]!;
    const { apoonlineId } = await own();
    expect(apoonlineId).toMatch(/^deleted:[0-9a-f]{8}:[0-9a-f]{64}$/);
    for (const table of [s.memberNotes, s.blogLikes, s.notifications]) {
      expect(await t.db.$count(table, eq(table.memberId, jordan))).toBe(0);
    }
    expect(await finishDeletions(t.db)).toBe(1);
    expect((await own()).apoonlineId).toBe(apoonlineId);
  });

  it("says how many of a fee's members have a deleted account, since a raise leaves theirs", async () => {
    const termId = ids.term!;
    const fee = await add(s.fees, {
      id: crypto.randomUUID(),
      termId,
      name: "Formal",
    });
    for (const memberId of [jordan, sam]) {
      await add(s.memberFees, { feeId: fee.id, memberId, cents: 4000 });
    }
    await remove();
    const { fees } = await loadDuesAndFees(t.db, termId);
    expect(fees).toMatchObject([{ name: "Formal", members: 2, deleted: 1 }]);
  });

  it("holds the dues of an account deleted before dues were kept, at what it owes when the clean-up runs", async () => {
    const actives = await add(s.accountTypes, { name: "Active" });
    const termId = ids.term!;
    await add(s.memberAccountTypes, {
      memberId: jordan,
      termId,
      accountTypeId: actives.id,
    });
    await add(s.duesTerms, { termId, dueOn: "2027-03-19" });
    await add(s.duesAmounts, {
      termId,
      accountTypeId: actives.id,
      cents: 8500,
    });
    await t.db
      .update(s.members)
      // After the dues were set.
      .set({ deletedAt: new Date(AT.getTime() + 60_000), removedAt: AT })
      .where(eq(s.members.id, jordan));
    const typePays = (cents: number) =>
      t.db.update(s.duesAmounts).set({ cents });
    const owes = async () => (await getAccount(t.db, jordan)).owedCents;

    await finishDeletions(t.db);
    await typePays(9500);
    expect(await owes()).toBe(8500);
    // Running it again while they owe less doesn't lower what's kept.
    await typePays(7000);
    expect(await owes()).toBe(7000);
    await finishDeletions(t.db);
    await typePays(9500);
    expect(await owes()).toBe(8500);
  });

  it("never charges dues an officer had lowered when their type had none at the deletion", async () => {
    const alumni = await add(s.accountTypes, { name: "Alumnus" });
    const termId = ids.term!;
    for (const memberId of [jordan, sam]) {
      await add(s.memberAccountTypes, {
        memberId,
        termId,
        accountTypeId: alumni.id,
      });
      await add(s.memberDues, {
        memberId,
        termId,
        cents: 4500,
        note: "Request form",
        changedByMemberId: maya,
      });
    }
    await add(s.duesTerms, { termId, dueOn: "2027-03-19" });
    const account = (memberId: string) => getAccount(t.db, memberId);
    expect((await account(jordan)).owedCents).toBe(0);
    await remove();

    await add(s.duesAmounts, {
      termId,
      accountTypeId: alumni.id,
      cents: 9500,
    });
    expect(await account(jordan)).toMatchObject({
      owedCents: 0,
      charges: [],
      changes: [],
    });
    // Someone still in the chapter owes what the officer set.
    expect((await account(sam)).owedCents).toBe(4500);
  });

  it("won't finish a deletion with a secret the app doesn't use, or one it can't check on a hosted database", async () => {
    await t.db
      .update(s.members)
      .set({ deletedAt: AT, removedAt: AT })
      .where(eq(s.members.id, jordan));
    const id = async () =>
      (await t.db.select().from(s.members).where(eq(s.members.id, jordan)))[0]!
        .apoonlineId;
    const before = await id();

    vi.stubEnv("BETTER_AUTH_SECRET", "");
    await expect(finishDeletions(t.db)).rejects.toThrow(
      "Set BETTER_AUTH_SECRET",
    );
    vi.stubEnv("BETTER_AUTH_SECRET", "one-of-this-computers-own");
    await expect(finishDeletions(t.db, { hosted: true })).rejects.toThrow(
      "Couldn't check",
    );
    // Two-step sign-in was set up with the app's own secret.
    await add(s.twoFactors, {
      id: "two",
      userId: "jordan-account",
      secret: await symmetricEncrypt({ key: "the-apps-own", data: "otp" }),
      backupCodes: "",
    });
    await expect(finishDeletions(t.db)).rejects.toThrow("isn't the one");
    expect(await id()).toBe(before);

    // Someone set theirs up since the app's secret changed.
    await add(s.accounts, {
      id: "maya",
      name: "Maya",
      email: "m@example.test",
    });
    await add(s.twoFactors, {
      id: "older",
      userId: "maya",
      secret: await symmetricEncrypt({ key: "the-one-before", data: "otp" }),
      backupCodes: "",
      setUpAt: new Date("2026-01-05T20:00:00Z"),
    });
    vi.stubEnv("BETTER_AUTH_SECRET", "the-one-before");
    await expect(finishDeletions(t.db)).rejects.toThrow("isn't the one");
    expect(await id()).toBe(before);

    vi.stubEnv("BETTER_AUTH_SECRET", "the-apps-own");
    expect(await finishDeletions(t.db, { hosted: true })).toBe(1);
    expect(await id()).toMatch(/^deleted:/);
    // The marks alone show another secret too.
    await t.db.delete(s.twoFactors);
    vi.stubEnv("BETTER_AUTH_SECRET", "another");
    await expect(finishDeletions(t.db)).rejects.toThrow("isn't the one");
  });

  it("starts as a command", () => {
    const run = spawnSync(
      process.execPath,
      ["scripts/finish-deletions.ts", "--go-ahead"],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          // Nothing listens there, so it gets as far as connecting.
          DATABASE_URL: "postgres://nobody@127.0.0.1:1/none",
          BETTER_AUTH_SECRET: "x",
          CHAPTER_CONTACT_EMAIL: "contact@example.test",
        },
      },
    );
    expect(run.stderr).toContain("ECONNREFUSED");
    expect(run.stderr).not.toContain("ERR_MODULE_NOT_FOUND");
  });

  // Without it, the command could take the calendars from the chapter's own
  // contact address, when someone who left used it too.
  it.each([undefined, " ", "contact"])(
    "stops before connecting when the contact address is %j",
    (contact) => {
      const run = spawnSync(
        process.execPath,
        ["scripts/finish-deletions.ts", "--go-ahead"],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            DATABASE_URL: "postgres://nobody@127.0.0.1:1/none",
            BETTER_AUTH_SECRET: "x",
            CHAPTER_CONTACT_EMAIL: contact,
          },
        },
      );
      expect(run.status).toBe(1);
      expect(run.stderr).toContain("Set CHAPTER_CONTACT_EMAIL");
      expect(run.stderr).toContain("Nothing was changed.");
      expect(run.stderr).not.toContain("ECONNREFUSED");
    },
  );

  it("leaves alone an address someone else has, and an alert still to go to the chapter's advisor", async () => {
    await add(s.chapterSettings, { name: "advisorEmail", value: ADDRESS });
    await add(s.outbox, {
      key: "waiting",
      kind: "backup-overdue-email",
      payload: {
        jobKey: "waiting",
        emails: [{ address: ADDRESS, subject: "s", text: "t", html: "h" }],
      },
    });
    // The change they were asked about was to Sam's address, by mistake.
    await t.db
      .update(s.members)
      .set({ email: NEW_ADDRESS })
      .where(eq(s.members.id, sam));
    await add(s.outbox, {
      key: "typo",
      kind: "email-change-confirm",
      payload: { memberId: jordan, sendId: "s", email: NEW_ADDRESS },
      doneAt: AT,
    });
    await add(s.emailSends, {
      jobKey: "to-sam",
      address: NEW_ADDRESS,
      kind: "invite",
      sentAt: AT,
    });
    await remove();
    const [waiting] = await t.db
      .select()
      .from(s.outbox)
      .where(eq(s.outbox.key, "waiting"));
    expect(waiting!.payload).toMatchObject({ emails: [{ address: ADDRESS }] });
    expect(await t.db.select().from(s.emailSends)).toMatchObject([
      { address: NEW_ADDRESS },
    ]);
  });

  it("names them Former member in the notifications others have about their posts", async () => {
    const tell = (key: string, kind: string, parts: { text: string }[]) =>
      add(s.notifications, {
        key,
        memberId: sam,
        category: "blog",
        kind,
        icon: "newspaper",
        parts,
      });
    await tell(`blog-published:${ids.post}:${sam}`, "blog-post-published", [
      { text: "New blog post: " },
      { text: "Our retreat" },
      { text: " by Jordan Quillfeather." },
    ]);
    await tell(
      `blog-submitted:${ids.post}:${crypto.randomUUID()}`,
      "blog-post-to-approve",
      [
        { text: "Jordan Quillfeather" },
        { text: " submitted " },
        { text: "Our retreat" },
        { text: " for approval." },
      ],
    );
    await remove();
    const said = (
      await t.db
        .select()
        .from(s.notifications)
        .where(and(eq(s.notifications.memberId, sam)))
        .orderBy(s.notifications.key)
    ).map((n) => (n.parts as { text: string }[]).map((p) => p.text).join(""));
    expect(said).toEqual([
      "New blog post: Our retreat by Former member.",
      "Former member submitted Our retreat for approval.",
    ]);
  });
});
