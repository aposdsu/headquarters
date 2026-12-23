import { and, asc, eq, inArray, or } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { members, messageBlocks } from "../db/schema.ts";
import { memberNameColumns, toMemberName } from "../members/name.ts";

// Who blocked whom in Messages. The one blocked is never told: wherever a block
// stops them, they're answered as for anyone who can't get messages.

/** Everyone this member blocked. */
export async function blockedBy(
  db: Database,
  memberId: string,
): Promise<string[]> {
  const rows = await db
    .select({ id: messageBlocks.blockedMemberId })
    .from(messageBlocks)
    .where(eq(messageBlocks.blockerMemberId, memberId))
    .orderBy(asc(messageBlocks.createdAt), asc(messageBlocks.blockedMemberId));
  return rows.map((r) => r.id);
}

/** Of these others, those this member blocked and those who blocked this member. */
export async function blocksBetween(
  db: Database,
  memberId: string,
  others: readonly string[],
): Promise<{ blocked: Set<string>; blockers: Set<string> }> {
  if (others.length === 0) return { blocked: new Set(), blockers: new Set() };
  const rows = await db
    .select()
    .from(messageBlocks)
    .where(
      or(
        and(
          eq(messageBlocks.blockerMemberId, memberId),
          inArray(messageBlocks.blockedMemberId, [...others]),
        ),
        and(
          eq(messageBlocks.blockedMemberId, memberId),
          inArray(messageBlocks.blockerMemberId, [...others]),
        ),
      ),
    );
  return {
    blocked: new Set(
      rows.flatMap((r) =>
        r.blockerMemberId === memberId ? r.blockedMemberId : [],
      ),
    ),
    blockers: new Set(
      rows.flatMap((r) =>
        r.blockedMemberId === memberId ? r.blockerMemberId : [],
      ),
    ),
  };
}

export type BlockedPerson = { id: string; name: string; initials: string };

/** The people this member blocked, by name, for their Privacy settings. */
export async function peopleBlockedBy(
  db: Database,
  memberId: string,
): Promise<BlockedPerson[]> {
  const rows = await db
    .select(memberNameColumns)
    .from(messageBlocks)
    .innerJoin(members, eq(members.id, messageBlocks.blockedMemberId))
    .where(eq(messageBlocks.blockerMemberId, memberId));
  return rows
    .map(toMemberName)
    .map(({ id, name, initials }) => ({ id, name, initials }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
