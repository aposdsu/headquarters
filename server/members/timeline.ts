import { and, asc, desc, eq } from "drizzle-orm";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday, formatChapterTime } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import {
  accountTypes,
  groups,
  memberAccountTypeChanges,
  memberAccountTypes,
  memberNotes,
  members,
  positionHolders,
  positions,
  terms,
} from "../db/schema.ts";
import { endedHoldingsOf } from "../position-holdings.ts";
import { positionsThen } from "../position-terms.ts";
import { termForToday } from "../terms.ts";
import { loadMemberNames } from "./name.ts";
import { givenPnmClasses } from "./pnm-class.ts";
import { buildTimeline, type TimelineTerm } from "./timeline-order.ts";
import { allIn } from "../in-turn.ts";

/**
 * A member's timeline as this viewer sees it, newest first. Notes are read
 * only for someone who manages the roster. Null when there's no such member.
 */
export async function loadTimeline(
  db: Database,
  memberId: string,
  viewer: { memberId: string; managesRoster: boolean },
): Promise<TimelineTerm[] | null> {
  const [member] = await db
    .select({ createdAt: members.createdAt })
    .from(members)
    .where(eq(members.id, memberId));
  if (!member) return null;
  const [{ timeZone }, allTerms, current, types, held, ended, notes, given] =
    await allIn(db, [
      async () => getChapterSettings(db),
      async () => db.select().from(terms).orderBy(asc(terms.startsOn)),
      async () => termForToday(db),
      async () =>
        db
          .select({
            termId: memberAccountTypes.termId,
            changedOn: memberAccountTypeChanges.changedOn,
            name: accountTypes.name,
          })
          .from(memberAccountTypes)
          .innerJoin(
            accountTypes,
            eq(accountTypes.id, memberAccountTypes.accountTypeId),
          )
          .leftJoin(
            memberAccountTypeChanges,
            and(
              eq(
                memberAccountTypeChanges.memberId,
                memberAccountTypes.memberId,
              ),
              eq(memberAccountTypeChanges.termId, memberAccountTypes.termId),
            ),
          )
          .where(eq(memberAccountTypes.memberId, memberId)),
      // Positions and groups since deleted still show: they were held.
      async () =>
        db
          .select({
            termId: positionHolders.termId,
            positionId: positionHolders.positionId,
          })
          .from(positionHolders)
          .innerJoin(positions, eq(positions.id, positionHolders.positionId))
          .innerJoin(groups, eq(groups.id, positions.groupId))
          .where(eq(positionHolders.memberId, memberId))
          .orderBy(asc(groups.name), asc(positions.name)),
      async () => endedHoldingsOf(db, memberId),
      async () =>
        viewer.managesRoster
          ? db
              .select()
              .from(memberNotes)
              .where(eq(memberNotes.memberId, memberId))
              .orderBy(desc(memberNotes.createdAt))
          : [],
      async () => givenPnmClasses(db, [memberId]),
    ]);
  const then = await positionsThen(db);
  const authors = await loadMemberNames(
    db,
    notes.flatMap((n) => (n.authorId ? [n.authorId] : [])),
  );
  return buildTimeline({
    today: chapterToday(timeZone),
    joinedOn: formatChapterTime(member.createdAt, timeZone, "yyyy-MM-dd"),
    terms: allTerms,
    currentTermId: current?.id ?? null,
    accountTypes: types,
    positions: [
      ...held.map(({ termId, positionId }) => {
        const { name, groupName } = then(positionId, termId);
        return { termId, name, group: groupName };
      }),
      ...ended,
    ],
    givenPnmClass: given.get(memberId),
    notes: notes.map((n) => ({
      id: n.id,
      date: n.notedOn,
      body: n.body,
      author: (n.authorId && authors.get(n.authorId)?.name) || null,
      mine: n.authorId === viewer.memberId,
    })),
  });
}
