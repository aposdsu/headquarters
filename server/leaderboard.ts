import { and, eq, inArray, isNull } from "drizzle-orm";
import type { BoardMember } from "../lib/leaderboard.ts";
import { countCredits } from "./credit.ts";
import type { Database } from "./db/index.ts";
import { credits, memberAccountTypes, members, terms } from "./db/schema.ts";
import { loadMemberNames } from "./members/name.ts";
import { classStart } from "./members/pnm-class.ts";
import { loadDetails } from "./members/roster.ts";
import {
  getRequirement,
  listRequirements,
  type Requirement,
} from "./requirements.ts";

// A requirement's leaderboard for one term: every member of the chapter that
// term, with the credit that counts, worked out when the page loads. Ranking
// is in lib/leaderboard.ts, since the browser re-ranks as the filter changes.

/**
 * The requirements that get a tab, oldest first: all but percentage ones,
 * which count events attended rather than credit.
 */
// ponytail: percentage requirements get no board until attendance is counted.
export async function leaderboardRequirements(
  db: Database,
  termId: string,
): Promise<Requirement[]> {
  return (await listRequirements(db, termId)).filter(
    (r) => r.kind !== "percentage",
  );
}

/**
 * Everyone still in the chapter who held an account type in the term, and
 * anyone with credit on the requirement in it, with this term's credit that
 * counts (the cap on outside credit applies). In no order: ranking is the
 * caller's.
 */
export async function loadLeaderboard(
  db: Database,
  where: { requirementId: string; termId: string },
): Promise<BoardMember[]> {
  const requirement = await getRequirement(
    db,
    where.requirementId,
    where.termId,
  );
  if (!requirement) return [];
  const [held, given, allTerms] = await Promise.all([
    db
      .select({ memberId: memberAccountTypes.memberId })
      .from(memberAccountTypes)
      .where(eq(memberAccountTypes.termId, where.termId)),
    db
      .select({
        memberId: credits.memberId,
        amount: credits.amount,
        createdAt: credits.createdAt,
      })
      .from(credits)
      .where(
        and(
          eq(credits.requirementId, where.requirementId),
          eq(credits.termId, where.termId),
        ),
      ),
    db.select({ name: terms.name, startsOn: terms.startsOn }).from(terms),
  ]);
  const wanted = [...new Set([...held, ...given].map((row) => row.memberId))];
  if (wanted.length === 0) return [];
  const inChapter = await db
    .select({ id: members.id })
    .from(members)
    .where(and(inArray(members.id, wanted), isNull(members.removedAt)));
  const ids = inChapter.map((m) => m.id);
  const [names, details] = await Promise.all([
    loadMemberNames(db, ids),
    loadDetails(db, null, ids),
  ]);
  const starts = new Map(allTerms.map((t) => [t.name, t.startsOn]));
  const byMember = Map.groupBy(given, (c) => c.memberId);
  return ids.map((id) => {
    const pnmClass = details(id).pnmClass;
    return {
      memberId: id,
      name: names.get(id)?.name ?? "",
      initials: names.get(id)?.initials ?? "",
      pnmClass,
      classStart: (pnmClass && classStart(pnmClass, starts)) || "",
      credit: countCredits(
        (byMember.get(id) ?? []).map((c) => ({ ...c, fromEvent: false })),
        requirement.cap,
      ).total,
    };
  });
}
