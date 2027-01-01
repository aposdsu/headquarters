import type { Database } from "../db/index.ts";
import {
  accountTypes,
  memberAccountTypes,
  members,
  termStarts,
  terms,
} from "../db/schema.ts";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  isNotNull,
  isNull,
  lt,
  sql,
} from "drizzle-orm";
import { lockMembers } from "../members/lock.ts";
import { switchedOn } from "../term-source.ts";
import { chapterToday } from "../chapter-time.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { alias } from "drizzle-orm/pg-core";
import { type Named, inChapter } from "./carry-choices.ts";
import { type Term } from "./term-timing.ts";

/** How many people in the chapter have each status in a term, in its order. */
export async function countStatuses(db: Database, term: Named) {
  return db
    .select({
      id: accountTypes.id,
      name: accountTypes.name,
      count: count(),
    })
    .from(memberAccountTypes)
    .innerJoin(members, eq(members.id, memberAccountTypes.memberId))
    .innerJoin(
      accountTypes,
      eq(accountTypes.id, memberAccountTypes.accountTypeId),
    )
    .where(and(eq(memberAccountTypes.termId, term.id), inChapter))
    .groupBy(accountTypes.id)
    .orderBy(asc(accountTypes.sortOrder), asc(accountTypes.name));
}

/** Everyone still in the chapter keeps their status. Answers who got one. */
export async function carryStatuses(
  tx: Database,
  term: Term,
  from: Named,
): Promise<string[]> {
  const everyone = await tx
    .select({ id: members.id })
    .from(members)
    .where(inChapter);
  // Before their statuses are read, so one changed meanwhile is seen.
  await lockMembers(
    tx,
    everyone.map((m) => m.id),
  );
  const had = await tx
    .select({
      memberId: memberAccountTypes.memberId,
      accountTypeId: memberAccountTypes.accountTypeId,
    })
    .from(memberAccountTypes)
    .innerJoin(members, eq(members.id, memberAccountTypes.memberId))
    .innerJoin(
      accountTypes,
      eq(accountTypes.id, memberAccountTypes.accountTypeId),
    )
    .where(
      and(
        eq(memberAccountTypes.termId, from.id),
        inChapter,
        isNull(accountTypes.deletedAt),
      ),
    );
  if (!had.length) return [];
  const carried = await tx
    .insert(memberAccountTypes)
    .values(had.map((h) => ({ ...h, termId: term.id })))
    .onConflictDoNothing()
    .returning({ memberId: memberAccountTypes.memberId });
  return carried.map((c) => c.memberId);
}

type StatusChange = {
  memberId: string;
  /** Their status before, or undefined when they had none. */
  from: string | undefined;
  to: string;
};

/**
 * Call after statuses changed in a term. When the next one has been started
 * from it but hasn't begun, they change there too, except for someone whose
 * status there had been set to something else.
 */
export async function carryStatusChanges(
  tx: Database,
  termId: string,
  changes: readonly StatusChange[],
): Promise<void> {
  if (!changes.length || !(await switchedOn(tx))) return;
  const today = chapterToday((await getChapterSettings(tx)).timeZone);
  const [next] = await tx
    .select({ id: terms.id })
    .from(termStarts)
    .innerJoin(terms, eq(terms.id, termStarts.termId))
    .where(
      and(
        eq(termStarts.fromTermId, termId),
        isNotNull(termStarts.carriedAt),
        gt(terms.startsOn, today),
      ),
    );
  if (!next) return;
  for (const { memberId, from, to } of changes) {
    await tx
      .insert(memberAccountTypes)
      .values({ memberId, termId: next.id, accountTypeId: to })
      .onConflictDoUpdate({
        target: [memberAccountTypes.memberId, memberAccountTypes.termId],
        set: { accountTypeId: to },
        setWhere: from
          ? eq(memberAccountTypes.accountTypeId, from)
          : sql`false`,
      });
  }
}

/**
 * The terms HQ started, and that haven't ended, in which someone has no
 * status, with the last one they had before it: they were out of the chapter
 * when it started, so nothing was carried for them.
 */
export async function statusesNotCarried(
  db: Database,
  who: { memberId: string } | "everyone-removed",
): Promise<{ memberId: string; termId: string; accountTypeId: string }[]> {
  if (!(await switchedOn(db))) return [];
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const earlier = alias(terms, "earlier");
  const had = alias(memberAccountTypes, "had");
  const has = alias(memberAccountTypes, "has");
  return db
    .selectDistinctOn([had.memberId, terms.id], {
      memberId: had.memberId,
      termId: terms.id,
      accountTypeId: had.accountTypeId,
    })
    .from(termStarts)
    .innerJoin(terms, eq(terms.id, termStarts.termId))
    .innerJoin(earlier, lt(earlier.startsOn, terms.startsOn))
    .innerJoin(had, eq(had.termId, earlier.id))
    .innerJoin(members, eq(members.id, had.memberId))
    .leftJoin(
      has,
      and(eq(has.memberId, had.memberId), eq(has.termId, terms.id)),
    )
    .where(
      and(
        isNotNull(termStarts.carriedAt),
        gte(terms.endsOn, today),
        isNull(has.memberId),
        who === "everyone-removed"
          ? isNotNull(members.removedAt)
          : eq(members.id, who.memberId),
      ),
    )
    .orderBy(had.memberId, terms.id, desc(earlier.startsOn));
}
