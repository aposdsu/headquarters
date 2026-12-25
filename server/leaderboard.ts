import { and, eq, inArray, isNull } from "drizzle-orm";
import type { BoardMember } from "../lib/leaderboard.ts";
import { countCredits } from "./credit.ts";
import type { Database } from "./db/index.ts";
import { credits, memberAccountTypes, members, terms } from "./db/schema.ts";
import { loadMemberNames } from "./members/name.ts";
import { classStart } from "./members/pnm-class.ts";
import { loadDetails } from "./members/roster.ts";
import { listRequirements, type Requirement } from "./requirements.ts";
import { allIn } from "./in-turn.ts";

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
 * Every requirement's board for the term, by requirement id: everyone still
 * in the chapter who held an account type in the term, and anyone with credit
 * in it, each with this term's credit that counts (the cap on outside credit
 * applies). In no order: ranking is the caller's. They're all read at once so
 * the page can switch tabs without another trip to the server.
 */
export async function loadLeaderboards(
  db: Database,
  termId: string,
  requirements: readonly Requirement[],
): Promise<Map<string, BoardMember[]>> {
  const boards = new Map<string, BoardMember[]>();
  if (requirements.length === 0) return boards;
  const [held, given, allTerms] = await allIn(db, [
    async () =>
      db
        .select({ memberId: memberAccountTypes.memberId })
        .from(memberAccountTypes)
        .where(eq(memberAccountTypes.termId, termId)),
    async () =>
      db
        .select({
          requirementId: credits.requirementId,
          memberId: credits.memberId,
          amount: credits.amount,
          createdAt: credits.createdAt,
          source: credits.source,
        })
        .from(credits)
        .where(
          and(
            inArray(
              credits.requirementId,
              requirements.map((r) => r.id),
            ),
            eq(credits.termId, termId),
          ),
        ),
    async () =>
      db.select({ name: terms.name, startsOn: terms.startsOn }).from(terms),
  ]);
  const wanted = [...new Set([...held, ...given].map((row) => row.memberId))];
  const inChapter = wanted.length
    ? await db
        .select({ id: members.id })
        .from(members)
        .where(and(inArray(members.id, wanted), isNull(members.removedAt)))
    : [];
  const ids = inChapter.map((m) => m.id);
  const [names, details] = await allIn(db, [
    async () => loadMemberNames(db, ids),
    async () => loadDetails(db, null, ids),
  ]);
  const starts = new Map(allTerms.map((t) => [t.name, t.startsOn]));
  const people = ids.map((id) => {
    const pnmClass = details(id).pnmClass;
    return {
      memberId: id,
      name: names.get(id)?.name ?? "",
      initials: names.get(id)?.initials ?? "",
      pnmClass,
      classStart: (pnmClass && classStart(pnmClass, starts)) || "",
    };
  });
  const heldIds = new Set(held.map((h) => h.memberId));
  for (const requirement of requirements) {
    const byMember = Map.groupBy(
      given.filter((c) => c.requirementId === requirement.id),
      (c) => c.memberId,
    );
    boards.set(
      requirement.id,
      people
        .filter((p) => heldIds.has(p.memberId) || byMember.has(p.memberId))
        .map((p) => ({
          ...p,
          credit: countCredits(
            (byMember.get(p.memberId) ?? []).map((c) => ({
              ...c,
              fromEvent: c.source !== "hand",
            })),
            requirement.cap,
          ).total,
        })),
    );
  }
  return boards;
}
