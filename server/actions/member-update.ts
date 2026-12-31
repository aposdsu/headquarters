import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/index.ts";
import { invitations, members, profileAnswers } from "../db/schema.ts";
import {
  queueInvitationMoved,
  startEmailChange,
  tellsOldAddress,
} from "../email-change.ts";
import {
  heldInvitation,
  INVITE_BATCH_KIND,
  INVITE_BATCH_SIZE,
  newInvitationToken,
  newLink,
} from "../invitations.ts";
import { queueSideEffect } from "../jobs/outbox.ts";
import { followAccountTypes } from "../dues-tasks.ts";
import { correctedBy } from "../members/address-check.ts";
import { countOfficerWork, officerWorkLeft } from "../officer-limits.ts";
import { loadAccess } from "../permissions/check.ts";
import { lockMembers } from "../members/lock.ts";
import { deletedAmong } from "../members/name.ts";
import {
  NoIdColumn,
  planMemberUpdate,
  type Write,
} from "../members/update-plan.ts";
import { defineAction, defineRead, InvalidInput } from "./define.ts";
import { recordStatus } from "./officer-table.ts";

// Updating members by importing HQ's own member list back. The browser reads
// the file and sends its headings and cells; HQ never receives or keeps the
// file. It only changes members HQ already has.

/** The most rows one update takes. */
export const MAX_UPDATE_ROWS = 3000;

const file = {
  columns: z.array(z.string().max(200)).min(1).max(100),
  rows: z
    .array(z.array(z.string().max(2000)).max(100))
    .min(1)
    .max(MAX_UPDATE_ROWS),
};

async function plan(
  db: Database,
  actorId: string,
  input: { columns: string[]; rows: string[][] },
) {
  try {
    return await planMemberUpdate(db, actorId, input.columns, input.rows);
  } catch (error) {
    if (!(error instanceof NoIdColumn)) throw error;
    throw new InvalidInput("columns", error.message);
  }
}

/** Every change an update would make, for the preview: nothing is saved. */
export const previewMemberUpdate = defineRead({
  input: z.object(file),
  permission: "manage-the-roster",
  feature: "invitations",
  run: async ({ db, actor, input }) => {
    const { writes, ...shown } = await plan(db, actor.memberId, input);
    return {
      ...shown,
      // What the day's limit on sign-in emails allows of it.
      signInEmails: {
        changes: await signInEmailChanges(db, writes),
        left: await officerWorkLeft(db, "sign-in-emails", actor.memberId),
      },
    };
  },
});

/** The address an invitation to be sent again may already have gone to. */
async function movedFrom(tx: Database, w: Write) {
  if (!w.oldEmail || !w.invite?.invitationId) return null;
  const [before] = await tx
    .select({ sentAt: invitations.sentAt, expiresAt: invitations.expiresAt })
    .from(invitations)
    .where(eq(invitations.id, w.invite.invitationId));
  return (
    before && {
      invitationId: w.invite.invitationId,
      from: { ...w.oldEmail, ...before },
      newEmail: w.columns.email!,
    }
  );
}

/** How many of the changes count as changing a sign-in email. */
async function signInEmailChanges(db: Database, writes: Write[]) {
  let changes = 0;
  for (const w of writes) {
    if (w.linkEmail) changes++;
    const move = await movedFrom(db, w);
    if (move && (await tellsOldAddress(db, move))) changes++;
  }
  return changes;
}

/** Sends each new or renewed invitation, many to one queued job. */
async function invite(
  tx: Database,
  actorId: string,
  updateId: string,
  writes: Write[],
) {
  const toEmail: { invitationId: string; sendId: string; token: string }[] = [];
  for (const w of writes) {
    if (!w.invite) continue;
    let { invitationId } = w.invite;
    if (w.invite.held) {
      // Nobody is invited until an officer chooses to send the invitations.
      const { tokenHash } = newInvitationToken();
      const columns = { tokenHash, ...heldInvitation(actorId) };
      if (invitationId) {
        await tx
          .update(invitations)
          .set(columns)
          .where(eq(invitations.id, invitationId));
      } else {
        await tx
          .insert(invitations)
          .values({ memberId: w.memberId, ...columns });
      }
      continue;
    }
    const { token, columns } = newLink(actorId);
    if (invitationId) {
      const move = await movedFrom(tx, w);
      if (move) {
        await queueInvitationMoved(tx, {
          memberId: w.memberId,
          byMemberId: actorId,
          ...move,
        });
      }
      await tx
        .update(invitations)
        .set(columns)
        .where(eq(invitations.id, invitationId));
    } else {
      const [made] = await tx
        .insert(invitations)
        .values({ memberId: w.memberId, ...columns })
        .returning({ id: invitations.id });
      invitationId = made!.id;
    }
    toEmail.push({ invitationId, sendId: randomUUID(), token });
  }
  for (let n = 0; n * INVITE_BATCH_SIZE < toEmail.length; n++) {
    await queueSideEffect(tx, {
      key: `${INVITE_BATCH_KIND}:${updateId}:${n}`,
      kind: INVITE_BATCH_KIND,
      payload: {
        batchId: `${updateId}:${n}`,
        invitations: toEmail.slice(
          n * INVITE_BATCH_SIZE,
          (n + 1) * INVITE_BATCH_SIZE,
        ),
      },
    });
  }
  return toEmail.length;
}

/**
 * Applies the file in one transaction with one audit entry. What differs is
 * worked out again from what's stored now, so the same file a second time
 * changes nothing.
 */
export const updateMembers = defineAction({
  name: "members.update-from-list",
  input: z.object({
    // Made once per update by the page, so a double submit updates once.
    id: z.uuid(),
    ...file,
  }),
  permission: "manage-the-roster",
  feature: "invitations",
  // A status change can take away the last person who can change permissions.
  lastAdminCheck: true,
  permissionGiversCheck: true,
  run: async ({ tx, actor, input }) => {
    const { writes: planned } = await plan(tx, actor.memberId, input);
    // Together and in one order, so this can't deadlock with a change to dues.
    await lockMembers(
      tx,
      planned.map((w) => w.memberId),
    );
    // An account deleted just now stays empty.
    const deleted = await deletedAmong(
      tx,
      planned.map((w) => w.memberId),
    );
    const writes = planned.filter((w) => !deleted.has(w.memberId));
    // All of it or none: before anything changes.
    await countOfficerWork(
      tx,
      "sign-in-emails",
      actor.memberId,
      await signInEmailChanges(tx, writes),
    );
    const corrector = correctedBy(await loadAccess(tx, actor.memberId));
    let links = 0;
    const moved: string[] = [];
    for (const w of writes) {
      if (Object.keys(w.columns).length) {
        await tx
          .update(members)
          .set({
            ...w.columns,
            // A corrected address gets email again.
            ...(w.columns.email && {
              emailBouncedAt: null,
              emailWorkingSince: null,
              emailCorrectedByMemberId: corrector,
            }),
          })
          .where(eq(members.id, w.memberId));
      }
      for (const a of w.answers) {
        await tx
          .insert(profileAnswers)
          .values({ memberId: w.memberId, ...a })
          .onConflictDoUpdate({
            target: [profileAnswers.memberId, profileAnswers.fieldId],
            set: { value: a.value },
          });
      }
      if (
        w.accountTypeId &&
        (await recordStatus(tx, w.memberId, w.accountTypeId))
      ) {
        moved.push(w.memberId);
      }
      if (w.linkEmail) {
        await startEmailChange(tx, {
          memberId: w.memberId,
          email: w.linkEmail,
          byMemberId: actor.memberId,
        });
        links++;
      }
    }
    await followAccountTypes(tx, moved);
    const sent = await invite(tx, actor.memberId, input.id, writes);
    return {
      updated: writes.length,
      invitations: sent,
      held: writes.filter((w) => w.invite?.held).length,
      links,
    };
  },
  audit: (input, result) =>
    result.updated === 0
      ? null
      : {
          summary: "Updated members from the member list",
          recordType: "import",
          recordId: input.id,
          recordName: `${result.updated} ${result.updated === 1 ? "member" : "members"}`,
        },
});
