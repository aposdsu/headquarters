import { symmetricDecrypt } from "better-auth/crypto";
import { and, asc, desc, eq, isNotNull } from "drizzle-orm";
import { leaveUpcomingEvents } from "../actions/waitlist.ts";
import { recordAudit } from "../audit-record.ts";
import { forgetAuthor } from "../blog/remove.ts";
import { forgetStoppedDriver } from "../carpools.ts";
import type { Database } from "../db/index.ts";
import { members, twoFactors } from "../db/schema.ts";
import { holdDues } from "../dues.ts";
import { isDeletedApoonlineId, madeWithThisSecret } from "./apoonline-id.ts";
import { forgetMember } from "./forget.ts";
import { memberName, memberNameColumns } from "./name.ts";

// The command that finishes the clean-up for deleted accounts
// (scripts/finish-deletions.ts).

/** Accounts that were deleted, by the row their name is kept on. */
export const countDeleted = (db: Database) =>
  db.$count(members, isNotNull(members.deletedAt));

/** Why the command stopped before changing anything. */
export class FinishDeletionsError extends Error {}

/**
 * Whether BETTER_AUTH_SECRET is the one the app uses with this database: it
 * opens the newest two-step sign-in, or made the newest mark on a deleted
 * account. Older ones may be from a secret the app used before. Null when the
 * database holds neither.
 */
async function secretFits(db: Database): Promise<boolean | null> {
  const [newest] = await db
    .select({ data: twoFactors.secret })
    .from(twoFactors)
    .where(eq(twoFactors.verified, true))
    .orderBy(desc(twoFactors.setUpAt))
    .limit(1);
  if (newest) {
    return symmetricDecrypt({
      key: process.env.BETTER_AUTH_SECRET!,
      data: newest.data,
    }).then(
      () => true,
      () => false,
    );
  }
  const marks = await db
    .select({ id: members.apoonlineId })
    .from(members)
    .where(and(isNotNull(members.deletedAt), isNotNull(members.apoonlineId)))
    .orderBy(desc(members.deletedAt));
  const mark = marks.find(({ id }) => isDeletedApoonlineId(id!));
  return mark ? madeWithThisSecret(mark.id!) : null;
}

/**
 * The mark left of an APOonline ID can't be made again, so a wrong secret
 * stops the command before it changes anything.
 */
async function checkSecret(db: Database, hosted: boolean) {
  if (!process.env.BETTER_AUTH_SECRET) {
    throw new FinishDeletionsError(
      "Set BETTER_AUTH_SECRET to the one the app uses with this database first.",
    );
  }
  const fits = await secretFits(db);
  if (fits === false) {
    throw new FinishDeletionsError(
      "BETTER_AUTH_SECRET isn't the one the app uses with this database.",
    );
  }
  if (fits === null && hosted) {
    throw new FinishDeletionsError(
      "Couldn't check that BETTER_AUTH_SECRET is the one the app uses with this database: nobody has set up two-step sign-in there.",
    );
  }
}

/**
 * Runs the clean-up that deleting an account does for every deleted account,
 * each in its own transaction with an entry in the record of changes. Safe to
 * run again. Returns how many it went through. Throws FinishDeletionsError,
 * with nothing changed, when HQ's secret isn't right for the database.
 */
export async function finishDeletions(
  db: Database,
  { hosted = false }: { hosted?: boolean } = {},
): Promise<number> {
  await checkSecret(db, hosted);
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
      await holdDues(tx, id);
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
