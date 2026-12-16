import { and, desc, eq } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import { credits, requirementParts, requirements } from "./db/schema.ts";
import { loadMemberNames } from "./members/name.ts";

// How a member's credits on one requirement in one term add up to progress.
// Every credit is stored at the amount it was given; what counts is worked
// out here when a page loads, never stored. Credit from events always counts
// in full. Credit added by hand counts up to the requirement's cap on outside
// credit, in the order it was added, so deleting an earlier hand credit lets
// a later one count.

export type CountableCredit = {
  /** In the requirement's unit: minutes for hours. */
  amount: number;
  fromEvent: boolean;
  createdAt: Date;
};

/**
 * How much of each credit counts, in the order given, and their total. Pass
 * one member's credits for one requirement and term; `cap` is the
 * requirement's cap on outside credit, null for none.
 */
export function countCredits(
  credits: readonly CountableCredit[],
  cap: number | null,
): { counted: number[]; total: number } {
  const byTime = credits
    .map((c, i) => ({ c, i }))
    .sort((a, b) => a.c.createdAt.getTime() - b.c.createdAt.getTime());
  const counted = new Array<number>(credits.length).fill(0);
  let handSoFar = 0;
  for (const { c, i } of byTime) {
    if (c.fromEvent || cap === null) {
      counted[i] = c.amount;
      continue;
    }
    counted[i] = Math.min(c.amount, Math.max(0, cap - handSoFar));
    handSoFar += c.amount;
  }
  return { counted, total: counted.reduce((a, b) => a + b, 0) };
}

/** One credit as the Credit tab and a member's page show it. */
export type CreditRow = {
  id: string;
  memberId: string;
  memberName: string;
  memberInitials: string;
  /** In the requirement's unit, as it was given. */
  amount: number;
  /** How much of it counts towards progress, after the cap. */
  counted: number;
  fromEvent: boolean;
  partName: string | null;
  /** Who added it by hand; null once they're gone, or for event credit. */
  addedBy: string | null;
  note: string | null;
  createdAt: Date;
};

/**
 * A requirement's credits in a term, newest first, each with how much of it
 * counts. Leave `memberId` out for everyone's.
 */
export async function listCredits(
  db: Database,
  where: { requirementId: string; termId: string; memberId?: string },
): Promise<CreditRow[]> {
  const [req] = await db
    .select({ cap: requirements.outsideCap })
    .from(requirements)
    .where(eq(requirements.id, where.requirementId));
  if (!req) return [];
  const rows = await db
    .select({
      id: credits.id,
      memberId: credits.memberId,
      amount: credits.amount,
      partName: requirementParts.name,
      addedById: credits.addedByMemberId,
      note: credits.note,
      createdAt: credits.createdAt,
    })
    .from(credits)
    .leftJoin(requirementParts, eq(requirementParts.id, credits.partId))
    .where(
      and(
        eq(credits.requirementId, where.requirementId),
        eq(credits.termId, where.termId),
        where.memberId ? eq(credits.memberId, where.memberId) : undefined,
      ),
    )
    .orderBy(desc(credits.createdAt), desc(credits.id));

  const names = await loadMemberNames(db, [
    ...new Set(
      rows.flatMap((r) =>
        r.addedById ? [r.memberId, r.addedById] : [r.memberId],
      ),
    ),
  ]);
  // Every credit is added by hand until credit can come from events; then a
  // credit with an event is event credit.
  const shaped = rows.map((r) => ({ ...r, fromEvent: false }));
  const counted = new Map<string, number>();
  for (const memberId of new Set(rows.map((r) => r.memberId))) {
    const own = shaped.filter((r) => r.memberId === memberId);
    const c = countCredits(own, req.cap).counted;
    own.forEach((r, i) => counted.set(r.id, c[i]));
  }
  return shaped.map((r) => ({
    id: r.id,
    memberId: r.memberId,
    memberName: names.get(r.memberId)?.name ?? "",
    memberInitials: names.get(r.memberId)?.initials ?? "",
    amount: r.amount,
    counted: counted.get(r.id) ?? r.amount,
    fromEvent: r.fromEvent,
    partName: r.partName,
    addedBy: r.addedById ? (names.get(r.addedById)?.name ?? null) : null,
    note: r.note,
    createdAt: r.createdAt,
  }));
}

/** A member's progress on a requirement in a term, in its unit. */
export async function memberCredit(
  db: Database,
  where: { memberId: string; requirementId: string; termId: string },
): Promise<number> {
  const rows = await listCredits(db, where);
  return rows.reduce((sum, r) => sum + r.counted, 0);
}

/** Credit added by hand so far, by member, for the "only 1h counts" warning. */
export function handCreditByMember(rows: CreditRow[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) {
    if (!r.fromEvent) out[r.memberId] = (out[r.memberId] ?? 0) + r.amount;
  }
  return out;
}
