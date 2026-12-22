import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
} from "drizzle-orm";
import { APIError } from "better-auth/api";
import { MEMBER_REMOVED } from "../../lib/sign-in.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  members,
  positionHolders,
  positions,
  pushSubscriptions,
  sessions,
  terms,
} from "../db/schema.ts";
import { syncTransitions } from "../transitions.ts";
import { loadMemberNames, memberNameColumns, toMemberName } from "./name.ts";
import { loadPhotoUrls } from "./photos.ts";

// Removing a member from the chapter: they're signed out, can't sign in and
// leave the roster, while their name and history (past terms' positions,
// credit, statuses) stay for reports. Restoring lets them sign in again; what
// removing ended doesn't come back. Deleting an account removes the member
// first, so it shares removeFromChapter.

/** The ids of terms that haven't ended yet: today's and any later ones. */
export async function unendedTermIds(db: Database): Promise<string[]> {
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const rows = await db
    .select({ id: terms.id })
    .from(terms)
    .where(gte(terms.endsOn, today));
  return rows.map((r) => r.id);
}

export type RemovalImpact = {
  /** The positions they leave, with the term's name, soonest term first. */
  positions: { name: string; term: string }[];
};

/**
 * What removing a member changes, for the confirmation: the positions they
 * hold in terms that haven't ended. Upcoming sign-ups and open tasks join
 * this once HQ has events and tasks.
 */
export async function removalImpact(
  db: Database,
  memberId: string,
): Promise<RemovalImpact> {
  const termIds = await unendedTermIds(db);
  if (termIds.length === 0) return { positions: [] };
  const rows = await db
    .select({ name: positions.name, term: terms.name })
    .from(positionHolders)
    .innerJoin(positions, eq(positions.id, positionHolders.positionId))
    .innerJoin(terms, eq(terms.id, positionHolders.termId))
    .where(
      and(
        eq(positionHolders.memberId, memberId),
        inArray(positionHolders.termId, termIds),
        isNull(positions.deletedAt),
      ),
    )
    .orderBy(asc(terms.startsOn), asc(positions.name));
  return { positions: rows };
}

/**
 * Takes a member out of the chapter inside the caller's transaction: they
 * leave their positions in terms that haven't ended, every session of theirs
 * ends, and they're marked removed, so they can't sign in again. Push stops
 * too: signed out, they couldn't turn it off themselves.
 */
export async function removeFromChapter(
  tx: Database,
  member: { id: string; accountId: string | null },
  byMemberId: string | null,
) {
  const termIds = await unendedTermIds(tx);
  if (termIds.length > 0) {
    const gone = await tx
      .delete(positionHolders)
      .where(
        and(
          eq(positionHolders.memberId, member.id),
          inArray(positionHolders.termId, termIds),
        ),
      )
      .returning({
        positionId: positionHolders.positionId,
        termId: positionHolders.termId,
      });
    if (byMemberId) await syncTransitions(tx, gone, byMemberId);
  }
  await tx
    .update(members)
    .set({ removedAt: now(), removedByMemberId: byMemberId })
    .where(eq(members.id, member.id));
  await tx
    .delete(pushSubscriptions)
    .where(eq(pushSubscriptions.memberId, member.id));
  if (member.accountId) {
    await tx.delete(sessions).where(eq(sessions.userId, member.accountId));
  }
}

export type RemovedMember = {
  id: string;
  name: string;
  initials: string;
  photoUrl: string | null;
  removedAt: Date;
  /** Who removed them, or null for an officer since deleted. */
  removedBy: string | null;
  /** Set once their account is deleted: when, and by whom (null for an officer since deleted). */
  deleted: { at: Date; by: string | null } | null;
};

/** Everyone removed from the chapter, the most recently removed first. */
export async function listRemoved(db: Database): Promise<RemovedMember[]> {
  const rows = await db
    .select({
      ...memberNameColumns,
      removedAt: members.removedAt,
      removedBy: members.removedByMemberId,
      deletedAt: members.deletedAt,
      deletedBy: members.deletedByMemberId,
    })
    .from(members)
    .where(isNotNull(members.removedAt))
    .orderBy(desc(members.removedAt), asc(members.id));
  const [names, photos] = await Promise.all([
    loadMemberNames(
      db,
      rows.flatMap((r) => [r.removedBy ?? [], r.deletedBy ?? []].flat()),
    ),
    loadPhotoUrls(
      db,
      rows.map((r) => r.id),
      "small",
    ),
  ]);
  return rows.map((r) => {
    const name = toMemberName(r);
    return {
      id: r.id,
      name: name.name,
      initials: name.initials,
      photoUrl: photos.get(r.id) ?? null,
      removedAt: r.removedAt!,
      removedBy: r.removedBy ? (names.get(r.removedBy)?.name ?? null) : null,
      deleted: r.deletedAt
        ? {
            at: r.deletedAt,
            by: r.deletedBy ? (names.get(r.deletedBy)?.name ?? null) : null,
          }
        : null,
    };
  });
}

/** How many members are removed from the chapter, for the Removed tab's count. */
export const countRemoved = (db: Database) =>
  db.$count(members, isNotNull(members.removedAt));

/** How many members aren't removed, for the Members tab's count. */
export const countMembers = (db: Database) =>
  db.$count(members, isNull(members.removedAt));

/**
 * Better Auth's hook before it makes a session: an account whose member was
 * removed from the chapter gets none, however it signed in. It runs only once
 * the password or Google sign-in has succeeded, so it never tells someone who
 * doesn't know the password that the account exists.
 */
export async function refuseRemovedMember(db: Database, accountId: string) {
  const [removed] = await db
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.accountId, accountId), isNotNull(members.removedAt)));
  if (!removed) return;
  throw new APIError("FORBIDDEN", {
    message: "This account was removed from the chapter.",
    code: MEMBER_REMOVED,
  });
}
