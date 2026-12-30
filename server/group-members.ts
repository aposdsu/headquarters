import { and, eq, isNull, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import { groupLeaders, groups, positionTerms } from "./db/schema.ts";

// Who is in a group: the holders of its positions, and whoever holds the
// position that leads it. This is the one place that says so. Anything that
// asks who is in a group reads it from here; anything that asks who holds a
// group's positions, or who is an officer, reads `positions.group_id` alone.
//
// Who leads a group is dated, so it's read "now", or as it was at the end of a
// term: then the query has to join `terms`.

/** "now", "term" for the joined term's last day, or a day of the query's own. */
export type AsOf = "now" | "term" | SQL;

const lastDay = (asOf: AsOf): SQL =>
  asOf === "now"
    ? sql`'infinity'::date`
    : asOf === "term"
      ? sql`"terms"."ends_on"`
      : asOf;

/**
 * The live groups the position in the query leads, as an array of ids. The
 * query has to have `positions` in it, under that name.
 */
export function groupsLed(asOf: AsOf): SQL<string[]> {
  const day = lastDay(asOf);
  return sql<string[]>`array(
    select led.group_id::text from ${groupLeaders} led
    join ${groups} led_group
      on led_group.id = led.group_id and led_group.deleted_at is null
    where led.position_id = "positions"."id" and led.from_day <= ${day}
      and not exists (
        select 1 from ${groupLeaders} later
        where later.group_id = led.group_id
          and later.from_day > led.from_day and later.from_day <= ${day}
      )
  )`;
}

/**
 * The group the position in the query was in during a term: the one the term
 * kept once it was over, or the one it's in now.
 */
export const groupIn = (termId: SQLWrapper): SQL<string> =>
  sql<string>`coalesce((
    select kept.group_id from ${positionTerms} kept
    where kept.position_id = "positions"."id" and kept.term_id = ${termId}
  ), "positions"."group_id")`;

/**
 * The groups that holding the position in the query puts someone in: its own,
 * and those it leads.
 */
export const groupsOf = (asOf: AsOf): SQL<string[]> =>
  sql<string[]>`array_prepend(${
    asOf === "term" ? groupIn(sql`"terms"."id"`) : sql`"positions"."group_id"`
  }::text, ${groupsLed(asOf)})`;

/** Holding the position in the query puts someone in one of these groups. */
export const inGroups = (groupIds: readonly string[], asOf: AsOf): SQL =>
  sql`${groupsOf(asOf)} && array[${sql.join(
    groupIds.map((id) => sql`${id}`),
    sql`, `,
  )}]::text[]`;

/**
 * The position leading each live group that has a leader: today, or at the end
 * of the day given.
 */
export async function loadLeaders(
  db: Database,
  day?: string,
): Promise<Map<string, string>> {
  const rows = await db
    .select({
      groupId: groupLeaders.groupId,
      positionId: groupLeaders.positionId,
      fromDay: groupLeaders.fromDay,
    })
    .from(groupLeaders)
    .innerJoin(
      groups,
      and(eq(groups.id, groupLeaders.groupId), isNull(groups.deletedAt)),
    )
    .orderBy(groupLeaders.fromDay);
  const leaders = new Map<string, string>();
  for (const r of rows) {
    if (day && r.fromDay > day) continue;
    if (r.positionId) leaders.set(r.groupId, r.positionId);
    else leaders.delete(r.groupId);
  }
  return leaders;
}

/** Records who leads a group from today: a position, or nobody. */
export async function saveLeader(
  tx: Database,
  groupId: string,
  positionId: string | null,
) {
  const fromDay = chapterToday((await getChapterSettings(tx)).timeZone);
  await tx
    .insert(groupLeaders)
    .values({ groupId, fromDay, positionId })
    .onConflictDoUpdate({
      target: [groupLeaders.groupId, groupLeaders.fromDay],
      set: { positionId },
    });
}
