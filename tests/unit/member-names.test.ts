import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

// Once an account is deleted, its name stays only in the chapter's own
// records. Everywhere else it's "Former member" (loadNamesOrFormer). So each
// function that turns a member into a name is sorted below, and a new one
// fails here until someone decides which it is.
// It looks at whole functions and at names only: a second name in a function
// that's already listed, and a link to a deleted person's profile, aren't noticed.

/** The chapter's own records: the name stays, as plain text. */
const RECORD = [
  "app/(app)/(shell)/admin/audit/page.tsx › AuditLogPage",
  "app/(app)/(shell)/events/[id]/check-in/page.tsx › CheckInPage",
  "app/(app)/(shell)/events/[id]/event-body.tsx › eventPage",
  "app/(app)/(shell)/events/[id]/event-body.tsx › minutesOf",
  "app/(app)/(shell)/events/[id]/suggested-event.tsx › SuggestedEvent",
  "app/(app)/(shell)/events/form-data.ts › loadFormData",
  "app/(app)/(shell)/money/(tabs)/page.tsx › MoneyPage",
  "app/(app)/(shell)/requirements/[id]/adjustments.ts › loadAdjustments",
  "app/(app)/system/recent-changes.tsx › RecentChanges",
  "server/actions/check-in.ts › checkInScreen",
  "server/actions/events.ts › describeEventCancel",
  "server/actions/ledger.ts › downloadLedger",
  "server/announcements.ts › liveBanners",
  "server/announcements.ts › toViews",
  "server/audit-log.ts › recordNameSql",
  "server/closing.ts › getClosingList",
  "server/closing.ts › listEventsToClose",
  "server/credit.ts › listCredits",
  "server/dues.ts › getMoneyMember",
  "server/dues.ts › loadAccounts",
  "server/dues.ts › paidTowardFees",
  "server/event-tasks.ts › listEventTasks",
  "server/features/command.ts › listSwitches",
  "server/features/switches.ts › changeLog",
  "server/features/switches.ts › loadSwitches",
  "server/group-email.ts › sentEmails",
  "server/groups.ts › listPositionOverrides",
  "server/position-history.ts › positionHistory",
  "server/members/roster.ts › loadProfile",
  "server/members/timeline.ts › loadTimeline",
  "server/permissions/sources.ts › loadPermissionSources",
  "server/reports.ts › attendanceReport",
  "server/roles.ts › holderOf",
  "server/setup.ts › setupProgress",
  "server/shared-files/check.ts › checkLink",
  "server/shared-files/folders.ts › loadFolderTree",
  "server/shared-files/list.ts › sharedFileAdders",
  "server/shared-files/list.ts › toRow",
  "server/shared-files/starred.ts › everyoneStar",
  "server/storage/listing.ts › listStoredFiles",
  "server/store.ts › loadOrders",
  "server/tasks.ts › readSubmissions",
  "server/tasks.ts › taskFrom",
  "server/term-review.ts › carriedOver",
  "server/term-review.ts › loadReviewRows",
  "server/term-review.ts › saves",
  "server/transitions.ts › loadTransition",
  // Who removed someone, or added an admin may be gone since.
  "server/members/removal.ts › listRemoved",
  "server/roles.ts › listAdmins",
];

/** Only names people who are still in the chapter, or removed but not deleted. */
const HERE = [
  "server/approvals.ts › listFormAnswers",
  "app/(app)/(shell)/announcements/manage/form-data.ts › loadFormData",
  "app/(app)/(shell)/groups/data.ts › loadList",
  "app/(app)/(shell)/groups/page.tsx › GroupsPage",
  "app/(app)/(shell)/requirements/[id]/adjustments.ts › loadAdjustable",
  "server/progress-table.ts › loadProgressTable",
  "app/(app)/(shell)/settings/chapter/calendars/who-can-see.ts › audienceNames",
  "app/(app)/_shell/load.ts › loadShell",
  "app/(app)/(shell)/settings/groups.ts › loadSettingsGroups",
  "app/(app)/system/admins/page.tsx › AdminsPage",
  "server/actions/calendars.ts › named",
  "server/actions/members/change-member-email.ts › markEmailWorking",
  "server/actions/requirements.ts › describeTargetChange",
  "server/actions/tasks/view-tasks.ts › describeAudienceChange",
  "server/announcements.ts › audienceNames",
  "server/budgets.ts › budgetAccessChanges",
  "server/builds-on-change.ts › changedDues",
  "server/calendar-editors.ts › listCalendarEditors",
  "server/dues.ts › owesRows",
  "server/dues.ts › treasurerName",
  "server/dues.ts › whoOwesReport",
  "server/email/message-unread.ts › createEmailJob",
  "server/email/weekly-events.ts › weeklyEventsHandlers",
  "server/features/command.ts › candidates",
  "server/features/store.ts › loadAudience",
  "server/group-email.ts › coveredMembers",
  "server/group-email.ts › getGroupEmail",
  "server/group-email.ts › groupEmailForm",
  "server/groups.ts › deleteDetail",
  "server/position-impact.ts › deleteGroupImpact",
  "server/position-impact.ts › disableImpact",
  "server/position-impact.ts › peopleChanged",
  "server/invitations.ts › emailOwner",
  "server/invitations.ts › listInvitations",
  "server/leaderboard.ts › loadPeople",
  "server/members/details.ts › loadMemberDetails",
  "server/members/roster.ts › loadRoster",
  "server/members/update-plan.ts › planMemberUpdate",
  "server/missing-fields.ts › toFix",
  "server/profile-fields.ts › loadShownFields",
  "server/progress.ts › progressReport",
  "server/report-builder.ts › creditRows",
  "server/search.ts › findMembers",
  "server/tasks.ts › audienceNamer",
  "server/tasks.ts › whosDone",
  "server/term-review.ts › loadLayout",
  "server/term-review.ts › statusesGoingIn",
  "server/term-review.ts › willCarryOver",
  "server/term-start/carry-holders.ts › decideGrants",
  "server/term-start/carry-over-summary.ts › whoCarriesOn",
];

/** Who is doing it, or what an email, a notification or the audit log says as it happens. */
const AS_IT_HAPPENS = [
  "server/actions/groups/position-holders.ts › addHolders",
  "server/actions/position-changes.ts › disabledSummary",
  "server/actions/admins.ts › nameOf",
  "server/actions/admins.ts › inviteAdminAsSystemAdmin",
  "server/actions/announcements.ts › notify",
  "server/actions/blog.ts › sendBackBlogPost",
  "server/actions/blog.ts › tellPublishers",
  "server/actions/closing.ts › saveDecisions",
  "server/actions/closing.ts › tellApprovers",
  "server/actions/credit.ts › addCredit",
  "server/actions/credit.ts › deleteCredit",
  "server/actions/define.ts › keepingSomeoneWhoCanChangePermissions",
  "server/actions/dues.ts › creditCheck",
  "server/actions/dues.ts › deletedOf",
  "server/actions/dues.ts › lockMember",
  "server/actions/dues.ts › removeFee",
  "server/actions/dues.ts › removePayment",
  "server/actions/email-change.ts › cancelEmailChange",
  "server/actions/email-change.ts › confirm",
  "server/actions/email-change.ts › request",
  "server/actions/email-change.ts › resendEmailChange",
  "server/actions/event-suggestions.ts › tellSuggester",
  "server/actions/family-tree.ts › names",
  "server/actions/invitations.ts › cancelInvitation",
  "server/actions/invitations.ts › changeInvitationEmail",
  "server/actions/invitations.ts › inviteMember",
  "server/actions/invitations.ts › resendInvitation",
  "server/actions/members/add-member.ts › addMember",
  "server/actions/members/change-member-email.ts › changeMemberEmail",
  "server/actions/members/delete-account.ts › deleteAccount",
  "server/actions/members/follow-new-name.ts › followNewName",
  "server/actions/members/force-password-reset.ts › forceReset",
  "server/actions/members/remove-member.ts › removeMember",
  "server/actions/members/member-photo.ts › removeMemberPhoto",
  "server/actions/members/restore-member.ts › restoreMember",
  "server/actions/members/save-profile-answers.ts › saveProfileAnswers",
  "server/actions/members/member-photo.ts › setMemberPhoto",
  "server/actions/members/update-profile.ts › updateProfile",
  "server/actions/officer-table.ts › named",
  "server/actions/onboarding.ts › acceptInvitation",
  "server/actions/onboarding.ts › advance",
  "server/actions/pnm-class.ts › correctPnmClass",
  "server/actions/requirements.ts › adjusted",
  "server/actions/roles.ts › holderName",
  "server/actions/tasks/review-submissions.ts › lockSubmission",
  "server/actions/tasks/review-submissions.ts › reopenSubmission",
  "server/actions/tasks/review-submissions.ts › sendBackSubmission",
  "server/actions/tasks/submit-form.ts › submitForm",
  "server/actions/timeline.ts › named",
  "server/actions/two-step.ts › clearTwoStep",
  "server/actions/waitlist.ts › addToEventList",
  "server/actions/waitlist.ts › removeFromEventList",
  "server/blog/publish.ts › tellMembers",
  "server/dues-tasks.ts › tellOverpaid",
  "server/email-change.ts › recipient",
  "server/email/event-cancelled.ts › sendEventCancelledEmails",
  "server/email/google-calendar.ts › sendGoogleCalendarEmail",
  "server/email/google-sign-in.ts › sendGoogleSignInEmail",
  "server/email/group-email.ts › groupEmailCopies",
  "server/email/invite.ts › emailInvitation",
  "server/email/invite.ts › inviterName",
  "server/email/password-changed.ts › sendPasswordChangedEmail",
  "server/email/password-reset.ts › officerName",
  "server/email/two-step-reset.ts › sendTwoStepResetEmail",
  "server/event-edits.ts › whatChanged",
  "server/late-fees.ts › addLateFees",
  "server/members/finish-deletions.ts › finishDeletions",
  "server/notifications/admin-made.ts › tellAdminMade",
  "server/notifications/credit.ts › tellCreditChanged",
  "server/notifications/email.ts › createNotificationEmailHandler",
  "server/notifications/event-changed.ts › sendEventChangedNotices",
  "server/permissions/givers.ts › giversOnly",
  "server/recovery.ts › addFirstMember",
  "server/recovery.ts › renewFirstMemberLink",
  "server/suggestions.ts › tellEditors",
  "server/term-start/carry-holders.ts › carryHolders",
  "server/shared-files/notices.ts › sendFileNotice",
];

/** Checks for a deleted account itself. */
const FORMER = [
  "server/blog/read.ts › authorsOf",
  "server/blog/read.ts › findBlogPosts",
  "server/blog/read.ts › getAuthor",
  "server/blog/read.ts › getEditorPost",
  "server/blog/read.ts › listAuthors",
  "server/blog/read.ts › listOwnPosts",
  "server/blog/read.ts › listVersions",
  "server/blog/read.ts › matching",
  "server/blog/rebuild.ts › publicPosts",
  "server/carpools.ts › stoppedDriverName",
  "server/family-tree.ts › linkedButGone",
  "server/report-builder.ts › listSavedReports",
];

/** Puts no member's name on a screen. */
const NOT_SHOWN = [
  "app/(app)/(shell)/members/import/read-csv.ts › mappedRows",
  "server/db/seed.ts › seedAccounts",
  "server/members/forget.ts › forgetEmail",
];

const NAMES =
  /\b(loadMemberNames|toMemberName|memberName)\(|\bmemberNameSql\b|\bfirstName\} \$\{/;
const DECLARATION =
  /^(?:export )?(?:default )?(?:async )?(?:function\*? |const |let |class )(\w+)/;
const COMMENT = /^\s*(\/\/|\*|\/\*)/;

/** Every "file › function" in the app that makes a name. */
function found(): string[] {
  const uses = new Set<string>();
  for (const root of ["app", "server"]) {
    for (const entry of readdirSync(root, { recursive: true })) {
      const file = join(root, String(entry)).replaceAll("\\", "/");
      if (!/\.tsx?$/.test(file) || file === "server/members/name.ts") continue;
      let inside = "";
      // Imports aren't uses.
      const code = readFileSync(file, "utf8").replace(/^import [^;]*;$/gm, "");
      for (const line of code.split("\n")) {
        inside = DECLARATION.exec(line)?.[1] ?? inside;
        if (!COMMENT.test(line) && NAMES.test(line)) {
          uses.add(`${file} › ${inside}`);
        }
      }
    }
  }
  return [...uses].sort();
}

test("every place that names a member is sorted by what a deleted account shows there", () => {
  const sorted = [RECORD, HERE, AS_IT_HAPPENS, FORMER, NOT_SHOWN].flat();
  expect(new Set(sorted).size, "listed twice").toBe(sorted.length);
  const uses = found();
  expect(
    uses.filter((u) => !sorted.includes(u)),
    "new: use loadNamesOrFormer, or list it above if the name should stay",
  ).toEqual([]);
  expect(
    sorted.filter((u) => !uses.includes(u)),
    "no longer there: take it off the list",
  ).toEqual([]);
});
