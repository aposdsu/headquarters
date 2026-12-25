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
import { stopSharingWith } from "../calendar-sharing.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  accountTypes,
  memberAccountTypes,
  members,
  positionHolders,
  pushSubscriptions,
  terms,
} from "../db/schema.ts";
import { isOn } from "../features/check.ts";
import { leaveChats } from "../messages/chats.ts";
import { can, type Access } from "../permissions/check.ts";
import { keepEnded } from "../position-holdings.ts";
import { endSessions } from "../sessions.ts";
import { statusesNotCarried } from "../term-start.ts";
import { syncTransitions } from "../transitions.ts";
import { addressesToStopSharing } from "./addresses.ts";
import { loadMemberNames, memberNameColumns, toMemberName } from "./name.ts";
import { loadPhotoUrls } from "./photos.ts";
import { loadStatuses } from "./roster.ts";
import { allIn } from "../in-turn.ts";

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

/**
 * Whether the viewer may open a removed member's profile: officers who manage
 * the roster, remove members or delete accounts. To everyone else it doesn't
 * exist.
 */
export async function mayOpenRemoved(
  db: Database,
  access: Access,
): Promise<boolean> {
  if (can(access, "manage-the-roster")) return true;
  return (
    (can(access, "remove-members") || can(access, "delete-an-account")) &&
    (await isOn(db, "remove-members", access))
  );
}

/**
 * Takes a member out of the chapter inside the caller's transaction: they
 * leave their positions in terms that haven't ended (HQ keeps when they held
 * the running one's), every session of theirs
 * ends, and they're marked removed, so they can't sign in again. Push stops
 * too: signed out, they couldn't turn it off themselves. Google stops sharing
 * the chapter's calendars with them. They leave their chats, but for their
 * one-to-ones, which take no more messages.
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
      .returning();
    await keepEnded(tx, gone);
    if (byMemberId) await syncTransitions(tx, gone, byMemberId);
  }
  await tx
    .update(members)
    .set({ removedAt: now(), removedByMemberId: byMemberId })
    .where(eq(members.id, member.id));
  // By member, so push stops for someone with no account too.
  await tx
    .delete(pushSubscriptions)
    .where(eq(pushSubscriptions.memberId, member.id));
  if (member.accountId) await endSessions(tx, member.accountId);
  await leaveChats(tx, member.id);
  await stopSharingWith(tx, await addressesToStopSharing(tx, member));
}

export type RemovedMember = {
  id: string;
  name: string;
  initials: string;
  photoUrl: string | null;
  removedAt: Date;
  /** Who removed them, or null for an officer since deleted. */
  removedBy: string | null;
};

/**
 * Removed from the chapter and able to come back. Someone whose account was
 * deleted isn't: there's nothing left to restore.
 */
const restorable = and(isNotNull(members.removedAt), isNull(members.deletedAt));

/** Everyone who can be restored, the most recently removed first. */
export async function listRemoved(db: Database): Promise<RemovedMember[]> {
  const rows = await db
    .select({
      ...memberNameColumns,
      removedAt: members.removedAt,
      removedBy: members.removedByMemberId,
    })
    .from(members)
    .where(restorable)
    .orderBy(desc(members.removedAt), asc(members.id));
  const [names, photos] = await allIn(db, [
    async () =>
      loadMemberNames(
        db,
        rows.flatMap((r) => r.removedBy ?? []),
      ),
    async () =>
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
    };
  });
}

/** The status someone removed from the chapter had, which has been deleted since. */
export type LostStatus = {
  name: string;
  /** What they can be given in its place; null for someone who can't choose. */
  choices: { id: string; name: string }[] | null;
};

/**
 * Who among the removed has a status that no longer exists, in a term that
 * hasn't ended, so restoring them needs another one. By member id.
 */
export async function lostStatuses(
  db: Database,
  access: Access | null,
): Promise<Map<string, LostStatus>> {
  const rows = await db
    .select({ memberId: members.id, name: accountTypes.name })
    .from(members)
    .innerJoin(memberAccountTypes, eq(memberAccountTypes.memberId, members.id))
    .innerJoin(
      accountTypes,
      eq(accountTypes.id, memberAccountTypes.accountTypeId),
    )
    .innerJoin(terms, eq(terms.id, memberAccountTypes.termId))
    .where(
      and(
        restorable,
        isNotNull(accountTypes.deletedAt),
        inArray(terms.id, await unendedTermIds(db)),
      ),
    )
    // Latest first, so the soonest term's is the one kept.
    .orderBy(desc(terms.startsOn));
  // A term that started without them gives them the last status they had.
  const missed = await statusesNotCarried(db, "everyone-removed");
  if (missed.length) {
    const deleted = await db
      .select({ id: accountTypes.id, name: accountTypes.name })
      .from(accountTypes)
      .where(isNotNull(accountTypes.deletedAt));
    const nameOf = new Map(deleted.map((t) => [t.id, t.name]));
    for (const { memberId, accountTypeId } of missed) {
      const name = nameOf.get(accountTypeId);
      if (name) rows.push({ memberId, name });
    }
  }
  if (!rows.length) return new Map();
  const choices =
    access && can(access, "change-a-members-status")
      ? (await loadStatuses(db)).map(({ id, name }) => ({ id, name }))
      : null;
  return new Map(rows.map((r) => [r.memberId, { name: r.name, choices }]));
}

/** How many members can be restored, for the Removed tab's count. */
export const countRemoved = (db: Database) => db.$count(members, restorable);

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
