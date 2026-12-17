import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import {
  accountTypes,
  duesAmounts,
  duesPayments,
  duesTerms,
  fees,
  memberAccountTypes,
  memberFees,
  members,
  terms,
} from "./db/schema.ts";
import { memberNameSql } from "./members/name.ts";

// A member's money account: what they've been charged (dues for each term
// their account type pays, and one-off fees), what they've paid, and what's
// left. Payments aren't tied to a charge: they go toward the charges oldest
// due first, so "what's paid" on each charge is worked out here, the one
// place every screen and action reads it from.

export type Charge = {
  kind: "dues" | "fee";
  /** The term's id for dues, the fee's id for a fee. */
  id: string;
  name: string;
  amountCents: number;
  /** Null for a fee without a due date: it's due as soon as it's added. */
  dueOn: string | null;
  /** When it was charged: dues when first set, a fee when added ("YYYY-MM-DD"). */
  addedOn: string;
  termId: string;
  /** The account type dues were set for ("Actives"); null for a fee. */
  accountType: string | null;
  /** How much of it payments have covered. */
  paidCents: number;
};

export type Payment = {
  id: string;
  amountCents: number;
  paidOn: string;
  note: string | null;
  recordedBy: string | null;
  recordedAt: Date;
};

export type Account = {
  memberId: string;
  charges: Charge[];
  payments: Payment[];
  /** Everything charged less everything paid: what Record payment can take. */
  owedCents: number;
};

/** When a charge counts as due, for paying the oldest first. */
const dueDate = (c: Pick<Charge, "dueOn" | "addedOn">) => c.dueOn ?? c.addedOn;

function byDue(a: Charge, b: Charge): number {
  return (
    dueDate(a).localeCompare(dueDate(b)) ||
    (a.kind === b.kind ? 0 : a.kind === "dues" ? -1 : 1) ||
    a.addedOn.localeCompare(b.addedOn) ||
    a.name.localeCompare(b.name)
  );
}

/** Spends the payments on the charges, oldest due first. */
function applyPayments(charges: Charge[], paidCents: number): Charge[] {
  let left = paidCents;
  return [...charges].sort(byDue).map((c) => {
    const paid = Math.min(c.amountCents, left);
    left -= paid;
    return { ...c, paidCents: paid };
  });
}

/** "YYYY-MM-DD" from a timestamp, read in the database's own date. */
const day = (column: Parameters<typeof sql>[1]) =>
  sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD')`;

/**
 * The accounts of these members (every member who isn't removed, when left
 * out), each with its charges in the order payments go toward them.
 */
export async function loadAccounts(
  db: Database,
  memberIds?: readonly string[],
): Promise<Map<string, Account>> {
  if (memberIds && !memberIds.length) return new Map();
  const forMembers = memberIds
    ? inArray(members.id, [...memberIds])
    : isNull(members.removedAt);

  const [dues, feeRows, payments] = await Promise.all([
    db
      .select({
        memberId: memberAccountTypes.memberId,
        termId: terms.id,
        termName: terms.name,
        cents: duesAmounts.cents,
        dueOn: duesTerms.dueOn,
        addedOn: day(duesTerms.setAt),
        accountType: accountTypes.pluralName,
        accountTypeName: accountTypes.name,
      })
      .from(memberAccountTypes)
      .innerJoin(members, eq(members.id, memberAccountTypes.memberId))
      .innerJoin(
        duesAmounts,
        and(
          eq(duesAmounts.termId, memberAccountTypes.termId),
          eq(duesAmounts.accountTypeId, memberAccountTypes.accountTypeId),
        ),
      )
      .innerJoin(duesTerms, eq(duesTerms.termId, duesAmounts.termId))
      .innerJoin(terms, eq(terms.id, duesTerms.termId))
      .innerJoin(accountTypes, eq(accountTypes.id, duesAmounts.accountTypeId))
      .where(forMembers),
    db
      .select({
        memberId: memberFees.memberId,
        feeId: fees.id,
        name: fees.name,
        cents: memberFees.cents,
        dueOn: fees.dueOn,
        addedOn: day(fees.createdAt),
        termId: fees.termId,
      })
      .from(memberFees)
      .innerJoin(fees, eq(fees.id, memberFees.feeId))
      .innerJoin(members, eq(members.id, memberFees.memberId))
      .where(forMembers),
    db
      .select({
        memberId: duesPayments.memberId,
        id: duesPayments.id,
        amountCents: duesPayments.cents,
        paidOn: duesPayments.paidOn,
        note: duesPayments.note,
        recordedAt: duesPayments.recordedAt,
        recordedBy: sql<string | null>`(select ${memberNameSql} from ${members} where ${members.id} = ${duesPayments.recordedByMemberId})`,
      })
      .from(duesPayments)
      .innerJoin(members, eq(members.id, duesPayments.memberId))
      .where(forMembers),
  ]);

  const accounts = new Map<
    string,
    { charges: Charge[]; payments: Payment[] }
  >();
  const of = (memberId: string) => {
    let a = accounts.get(memberId);
    if (!a) accounts.set(memberId, (a = { charges: [], payments: [] }));
    return a;
  };
  for (const memberId of memberIds ?? []) of(memberId);
  for (const d of dues) {
    of(d.memberId).charges.push({
      kind: "dues",
      id: d.termId,
      name: `${d.termName} dues`,
      amountCents: d.cents,
      dueOn: d.dueOn,
      addedOn: d.addedOn,
      termId: d.termId,
      accountType: d.accountType || d.accountTypeName,
      paidCents: 0,
    });
  }
  for (const f of feeRows) {
    of(f.memberId).charges.push({
      kind: "fee",
      id: f.feeId,
      name: f.name,
      amountCents: f.cents,
      dueOn: f.dueOn,
      addedOn: f.addedOn,
      termId: f.termId,
      accountType: null,
      paidCents: 0,
    });
  }
  for (const { memberId, ...p } of payments) of(memberId).payments.push(p);

  return new Map(
    [...accounts].map(([memberId, a]) => {
      const charged = a.charges.reduce((s, c) => s + c.amountCents, 0);
      const paid = a.payments.reduce((s, p) => s + p.amountCents, 0);
      const payments = a.payments.sort(
        (x, y) =>
          y.paidOn.localeCompare(x.paidOn) ||
          y.recordedAt.getTime() - x.recordedAt.getTime(),
      );
      return [
        memberId,
        {
          memberId,
          charges: applyPayments(a.charges, paid),
          payments,
          owedCents: charged - paid,
        },
      ];
    }),
  );
}

/** One member's account; an empty one when they have nothing. */
export async function getAccount(
  db: Database,
  memberId: string,
): Promise<Account> {
  return (await loadAccounts(db, [memberId])).get(memberId)!;
}

/** What the signed-in member owes: their own account, never anyone else's. */
export const getWhatIOwe = (db: Database, actor: { memberId: string }) =>
  getAccount(db, actor.memberId);

/** Members who owe anything, and how much, largest first. */
export async function listWhoOwes(
  db: Database,
): Promise<{ memberId: string; owedCents: number }[]> {
  return [...(await loadAccounts(db)).values()]
    .filter((a) => a.owedCents > 0)
    .map(({ memberId, owedCents }) => ({ memberId, owedCents }))
    .sort((a, b) => b.owedCents - a.owedCents);
}

/** Charges with something still to pay, oldest due first. */
export const unpaid = (a: Account) =>
  a.charges.filter((c) => c.paidCents < c.amountCents);

/** The earliest due date among what's still owed, or null. */
export function nextDue(a: Account): string | null {
  const first = unpaid(a)[0];
  return first ? dueDate(first) : null;
}

/** "Overdue", "Due soon" (7 days or fewer) or nothing, for a due date. */
export function dueLabel(
  dueOn: string | null,
  today: string,
): "Overdue" | "Due soon" | null {
  if (!dueOn) return null;
  if (dueOn < today) return "Overdue";
  const days =
    (Date.parse(`${dueOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) /
    86_400_000;
  return days <= 7 ? "Due soon" : null;
}
