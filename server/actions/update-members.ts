import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import { toCsv } from "../csv.ts";
import type { Database } from "../db/index.ts";
import { invitations, members } from "../db/schema.ts";
import { startEmailChange } from "../email-change.ts";
import {
  INVITE_BATCH_KIND,
  INVITE_BATCH_SIZE,
  newLink,
} from "../invitations.ts";
import { queueSideEffect } from "../jobs/outbox.ts";
import { memberListRows } from "../members/member-list.ts";
import {
  memberFile,
  memberFileUpdate,
  planMemberUpdate,
  type UpdatePlan,
} from "../members/member-update.ts";
import { canOpenOfficerTable, loadOfficerTable } from "../members/table.ts";
import { STARTING_COLUMNS, type OfficerTable } from "../members/table-view.ts";
import { loadAccess } from "../permissions/check.ts";
import { listProfileFields, profileViewer } from "../profile-fields.ts";
import { defineAction, defineRead, Forbidden, type Actor } from "./define.ts";
import { writeAnswers } from "./members.ts";
import { writePositions, writeStatus } from "./officer-table.ts";

// Updating members from HQ's own member list: an officer downloads it, fixes
// emails or other details in a spreadsheet, and imports it back. The browser
// reads the file and sends its cells; HQ never keeps the file. Each row finds
// its member by the HQ ID column, and only what the officer may change in
// the officer table changes.

/**
 * HQ's member list as a CSV file: HQ ID and Name, then the columns asked for
 * (the officer table's starting columns when none are), for the members
 * asked for in that order (everyone on the table when none are). Downloading
 * is its own permission on top of opening the officer table, and every
 * download is in the audit log, without what it holds.
 */
export const downloadMemberList = defineAction({
  name: "members.download-list",
  input: z.object({
    memberIds: z.array(z.uuid()).max(5000).optional(),
    columns: z.array(z.string().max(64)).max(200).optional(),
  }),
  permission: "download-csvs",
  feature: "roster",
  run: async ({ tx, actor, input }) => {
    const access = await loadAccess(tx, actor.memberId);
    if (!canOpenOfficerTable(access)) throw new Forbidden();
    const [table, { timeZone }] = await Promise.all([
      loadOfficerTable(tx, access, await profileViewer(tx, access)),
      getChapterSettings(tx),
    ]);
    const columns = (input.columns ?? STARTING_COLUMNS).flatMap(
      (id) => table.columns.find((c) => c.id === id) ?? [],
    );
    const byId = new Map(table.members.map((m) => [m.id, m]));
    const list = input.memberIds
      ? input.memberIds.flatMap((id) => byId.get(id) ?? [])
      : table.members;
    return {
      fileName: `members-${chapterToday(timeZone)}.csv`,
      csv: toCsv(memberListRows(list, columns)),
    };
  },
  audit: () => ({
    summary: "Downloaded the member list",
    recordType: "report",
    recordId: "member-list",
    recordName: "Member list",
  }),
});

/** The plan for this officer, from the officer table as they see it. */
async function planFor(
  db: Database,
  actor: Actor,
  file: { columns: string[]; rows: string[][] },
): Promise<{ plan: UpdatePlan; table: OfficerTable }> {
  const access = await loadAccess(db, actor.memberId);
  const table = await loadOfficerTable(
    db,
    access,
    await profileViewer(db, access),
  );
  return { plan: await planMemberUpdate(db, access, table, file), table };
}

/** Every change the file would make, row by row, without saving anything. */
export const previewMemberUpdate = defineRead({
  input: memberFile,
  permission: "manage-the-roster",
  feature: "invitations",
  run: async ({ db, actor, input }) => {
    const { plan } = await planFor(db, actor, input);
    return {
      ...plan,
      // What to save stays here: the page shows the details.
      changes: plan.changes.map((c) => ({
        memberId: c.memberId,
        name: c.name,
        initials: c.initials,
        photoUrl: c.photoUrl,
        details: c.details,
      })),
    };
  },
});

/**
 * Applies the file's changes in one transaction with one audit entry. A
 * member who gains their first email, or a new one before accepting their
 * invitation, is sent the invitation again; a member who signs in is sent a
 * link to confirm a new sign-in email, which changes once they open it. The
 * same file a second time finds nothing to change and writes nothing.
 */
export const updateMembers = defineAction({
  name: "members.update-from-list",
  // Made once per update by the page, for the invitation emails' keys.
  input: memberFileUpdate,
  permission: "manage-the-roster",
  feature: "invitations",
  // A position or status can carry "Change permissions".
  lastAdminCheck: true,
  run: async ({ tx, actor, input }) => {
    const { plan, table } = await planFor(tx, actor, input);
    const fields = new Map((await listProfileFields(tx)).map((f) => [f.id, f]));
    // Every other column the plan changes is a profile field's answer.
    const fieldOf = (column: string) =>
      fields.get(table.columns.find((c) => c.id === column)!.fieldId!)!;
    const reinvite: string[] = [];
    let linked = 0;
    for (const change of plan.changes) {
      const answers = [];
      for (const detail of change.details) {
        const value = change.values[detail.column]!;
        switch (detail.column) {
          case "status":
            await writeStatus(tx, change.memberId, value);
            break;
          case "position":
            await writePositions(
              tx,
              change.memberId,
              value ? value.split(",") : [],
            );
            break;
          case "email":
            if (detail.sets === "sign-in-link") {
              await startEmailChange(tx, {
                memberId: change.memberId,
                email: value,
                byMemberId: actor.memberId,
              });
              linked++;
              break;
            }
            // A corrected address is used again, bouncing or not.
            await tx
              .update(members)
              .set({ email: value, emailBouncedAt: null })
              .where(eq(members.id, change.memberId));
            if (detail.sets) reinvite.push(change.memberId);
            break;
          default:
            answers.push({
              field: fieldOf(detail.column),
              value: value || null,
            });
        }
      }
      if (answers.length) await writeAnswers(tx, change.memberId, answers);
    }
    const invited = await sendInvitations(
      tx,
      actor.memberId,
      input.id,
      reinvite,
    );
    return {
      updated: plan.changes.length,
      details: plan.changes.reduce((n, c) => n + c.details.length, 0),
      invited,
      linked,
    };
  },
  audit: (input, result) =>
    result.updated === 0
      ? null
      : {
          summary: "Updated members from HQ's list",
          recordType: "import",
          recordId: input.id,
          recordName:
            result.updated === 1 ? "1 member" : `${result.updated} members`,
        },
});

/**
 * New links for these members' open invitations, so earlier ones stop
 * working, with the emails queued in batches as an import queues them.
 */
async function sendInvitations(
  tx: Database,
  actorId: string,
  updateId: string,
  memberIds: string[],
): Promise<number> {
  if (memberIds.length === 0) return 0;
  const open = await tx
    .select({ id: invitations.id })
    .from(invitations)
    .where(
      and(
        inArray(invitations.memberId, memberIds),
        isNull(invitations.acceptedAt),
      ),
    );
  const sends = [];
  for (const invitation of open) {
    const { token, columns } = newLink(actorId);
    await tx
      .update(invitations)
      .set(columns)
      .where(eq(invitations.id, invitation.id));
    sends.push({ invitationId: invitation.id, sendId: randomUUID(), token });
  }
  for (let n = 0; n * INVITE_BATCH_SIZE < sends.length; n++) {
    await queueSideEffect(tx, {
      key: `${INVITE_BATCH_KIND}:${updateId}:${n}`,
      kind: INVITE_BATCH_KIND,
      payload: {
        batchId: `${updateId}:${n}`,
        invitations: sends.slice(
          n * INVITE_BATCH_SIZE,
          (n + 1) * INVITE_BATCH_SIZE,
        ),
      },
    });
  }
  return sends.length;
}
