import { asc, eq, isNotNull } from "drizzle-orm";
import { leaveUpcomingEvents } from "../actions/waitlist.ts";
import { recordAudit } from "../audit-record.ts";
import { forgetAuthor } from "../blog/remove.ts";
import { forgetStoppedDriver } from "../carpools.ts";
import type { Database } from "../db/index.ts";
import { members } from "../db/schema.ts";
import { forgetMember } from "./forget.ts";
import { memberName, memberNameColumns } from "./name.ts";

// The command that finishes the clean-up for deleted accounts
// (scripts/finish-deletions.ts).

/** Accounts that were deleted, by the row their name is kept on. */
export const countDeleted = (db: Database) =>
  db.$count(members, isNotNull(members.deletedAt));

/**
 * Runs the clean-up that deleting an account does for every deleted account,
 * each in its own transaction with an entry in the record of changes. Safe to
 * run again. Returns how many it went through.
 */
export async function finishDeletions(db: Database): Promise<number> {
  const deleted = await db
    .select({ id: members.id })
    .from(members)
    .where(isNotNull(members.deletedAt))
    .orderBy(asc(members.deletedAt), asc(members.id));
  for (const { id } of deleted) {
    await db.transaction(async (tx) => {
      await leaveUpcomingEvents(tx, id);
      const [member] = await tx
        .select({
          ...memberNameColumns,
          accountId: members.accountId,
          apoonlineId: members.apoonlineId,
          deletedAt: members.deletedAt,
          deletedBy: members.deletedByMemberId,
        })
        .from(members)
        .where(eq(members.id, id))
        .for("update");
      await forgetStoppedDriver(tx, id);
      await forgetMember(tx, member!, member!.deletedBy, member!.deletedAt!);
      await forgetAuthor(tx, id, member!.deletedBy);
      await recordAudit(tx, "developer", {
        action: "members.finish-deletion",
        summary: "Finished cleaning up a deleted account",
        recordType: "member",
        recordId: id,
        recordName: memberName(member!),
      });
    });
  }
  return deleted.length;
}
