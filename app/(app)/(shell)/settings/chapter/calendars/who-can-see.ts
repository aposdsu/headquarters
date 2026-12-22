import { and, eq, inArray, isNull } from "drizzle-orm";
import { stillInHq, type AudienceRow } from "@/server/audience";
import type { CalendarAudience } from "@/server/calendars";
import type { Database } from "@/server/db";
import { accountTypes, groups, positions } from "@/server/db/schema";
import { loadMemberNames } from "@/server/members/name";

// Who can see a calendar, in words: "Everyone in the chapter", "Executive
// board", or the names of what its audience chooses. Anything deleted since is
// left out, and with nothing left it's for some people with nobody chosen.

// Placeholder copy, not yet worded by the designer.
export const NOBODY_CHOSEN = "Nobody chosen";

/** "Potential New Members, PNM Educator", "and 2 more" after three names. */
function names(list: string[]) {
  return list.length > 3
    ? `${list.slice(0, 3).join(", ")} and ${list.length - 3} more`
    : list.join(", ");
}

const idOf = (r: AudienceRow) =>
  (r.accountTypeId ?? r.groupId ?? r.positionId ?? r.memberId)!;

/** The names of everything the calendars' audience rows choose, by id. */
async function audienceNames(db: Database, rows: AudienceRow[]) {
  const ids = (k: keyof AudienceRow) => rows.flatMap((r) => r[k] ?? []);
  const named = new Map<string, string>();
  const typeIds = ids("accountTypeId");
  const groupIds = ids("groupId");
  const positionIds = ids("positionId");
  // One after another: inside a transaction they share one connection.
  if (typeIds.length) {
    for (const t of await db
      .select({
        id: accountTypes.id,
        name: accountTypes.name,
        plural: accountTypes.pluralName,
      })
      .from(accountTypes)
      .where(inArray(accountTypes.id, typeIds)))
      named.set(t.id, t.plural || t.name);
  }
  if (groupIds.length) {
    for (const g of await db
      .select({ id: groups.id, name: groups.name })
      .from(groups)
      .where(inArray(groups.id, groupIds)))
      named.set(g.id, g.name);
  }
  if (positionIds.length) {
    for (const p of await db
      .select({ id: positions.id, name: positions.name })
      .from(positions)
      .where(inArray(positions.id, positionIds)))
      named.set(p.id, p.name);
  }
  for (const [id, m] of await loadMemberNames(db, ids("memberId")))
    named.set(id, m.name);
  return named;
}

/** Each calendar's who can see it, in words, read once for all of them. */
export async function audienceWords(
  db: Database,
  calendars: { audience: CalendarAudience }[],
): Promise<(c: { audience: CalendarAudience }) => string> {
  const chosen = calendars.flatMap((c) =>
    c.audience === "everyone" ? [] : c.audience,
  );
  const live = await stillInHq(db, chosen);
  const rows = chosen.filter((r) => live.has(idOf(r)));
  const named = await audienceNames(db, rows);
  const [board] = await db
    .select({ id: groups.id })
    .from(groups)
    .where(and(eq(groups.isExecutiveBoard, true), isNull(groups.deletedAt)));
  return (c) => {
    if (c.audience === "everyone") return "Everyone in the chapter";
    if (c.audience.length === 1 && c.audience[0]!.groupId === board?.id)
      return "Executive board";
    const left = c.audience.flatMap((r) => named.get(idOf(r)) ?? []);
    return left.length ? names(left) : NOBODY_CHOSEN;
  };
}
