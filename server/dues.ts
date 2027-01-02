import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday, formatChapterTime } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import {
  accountTypes,
  chapterSettings,
  duesAmounts,
  duesPayments,
  duesTerms,
  fees,
  memberAccountTypes,
  memberDues,
  memberFees,
  members,
  lateFees,
  positionHolders,
  terms,
} from "./db/schema.ts";
import { isOn } from "./features/check.ts";
import {
  loadMemberNames,
  memberInitials,
  memberName,
  memberNameSql,
  shownFirstName,
} from "./members/name.ts";
import { can, holdsOn, type Access } from "./permissions/check.ts";
import { TREASURER_ROW } from "./setup.ts";
import { unpaidOrderTotals } from "./store.ts";
import { dayThatCounts, termForToday } from "./terms.ts";
import { chargeLabel, dueDay } from "../lib/due-label.ts";
import { resolveTargets, type TargetRow } from "../lib/targets.ts";
import { dayDate } from "../lib/term-dates.ts";
import { allIn } from "./in-turn.ts";

export { addLateFees, getLateFees } from "./late-fees.ts";

// A member's money account: what they've been charged (dues for each term
// their account type pays, one-off fees and late fees), what they've paid,
// and what's left. Each payment is for one charge and counts toward it alone.
// "What's paid" on each charge is worked out here, the one place every screen
// and action reads it from.

export type Charge = {
  kind: "dues" | "fee" | "late-fee";
  /** The term's id for dues and a late fee, the fee's id for a fee. */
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
  /**
   * A late fee's line saying why: "Spring 2027 dues not paid by Fri, Mar 26",
   * the last day of the grace period. Null for dues and fees.
   */
  detail: string | null;
  /**
   * Dues: what the member's account type pays, which `amountCents` differs
   * from when a money officer changed this member's dues. Null for a fee.
   */
  usualCents: number | null;
  /** A late fee's dues ("Spring 2027 dues"); null for dues and fees. */
  forDues: string | null;
  /** How much of it payments have covered. */
  paidCents: number;
};

/** Which charge a payment is for: a term's dues, one fee or one late fee. */
export type ChargeRef = { kind: Charge["kind"]; id: string };

export type Payment = {
  id: string;
  amountCents: number;
  paidOn: string;
  note: string | null;
  recordedBy: string | null;
  recordedAt: Date;
  /** The charge it's for; null only for an old payment by a member who was never charged anything. */
  charge: (ChargeRef & { name: string }) | null;
};

/**
 * A member's dues for a term changed by a money officer: from what their
 * account type pays to their own amount. Gone once they're put back.
 */
export type DuesChange = {
  termId: string;
  termName: string;
  /** "Spring 2027 dues". */
  name: string;
  fromCents: number;
  toCents: number;
  /** The day it was changed ("YYYY-MM-DD"). */
  changedOn: string;
  /** Who changed it, for money officers; null in everyone else's reads. */
  by: string | null;
  /**
   * Why: only in money officers' reads. Everyone else's leave the key out,
   * so it's never sent to them, the member included.
   */
  note?: string;
};

export type Account = {
  memberId: string;
  charges: Charge[];
  changes: DuesChange[];
  payments: Payment[];
  /**
   * What's left on every charge: what Record payment can take. Paying more
   * than one charge comes to never covers another.
   */
  owedCents: number;
};

/** "dues:<term id>": one charge, the same way for charges and payments. */
export const chargeKey = (c: ChargeRef) => `${c.kind}:${c.id}`;

/** The charge a `dues_payments` row is for, from whichever column is set. */
export function chargeOf(row: {
  duesTermId: string | null;
  feeId: string | null;
  lateFeeTermId: string | null;
}): ChargeRef | null {
  if (row.duesTermId) return { kind: "dues", id: row.duesTermId };
  if (row.feeId) return { kind: "fee", id: row.feeId };
  if (row.lateFeeTermId) return { kind: "late-fee", id: row.lateFeeTermId };
  return null;
}

function byDue(a: Charge, b: Charge): number {
  return (
    dueDay(a).localeCompare(dueDay(b)) ||
    (a.kind === b.kind ? 0 : a.kind === "dues" ? -1 : 1) ||
    a.addedOn.localeCompare(b.addedOn) ||
    a.name.localeCompare(b.name)
  );
}

/** The charges, oldest due first, each with the payments made toward it. */
function applyPayments(charges: Charge[], payments: Payment[]): Charge[] {
  const paid = new Map<string, number>();
  for (const { charge, amountCents } of payments) {
    if (!charge) continue;
    const key = chargeKey(charge);
    paid.set(key, (paid.get(key) ?? 0) + amountCents);
  }
  return [...charges]
    .sort(byDue)
    .map((c) => ({ ...c, paidCents: paid.get(chargeKey(c)) ?? 0 }));
}

/** An account type as if it built on another type, or on nothing. */
export type Rebased = { id: string; buildsOnId: string | null };

/**
 * Each term's usual dues by account type: the amount set on the type, else on
 * the nearest type it builds on. A term with no amounts isn't listed.
 * `rebased` works them out as if that change were saved.
 */
export async function loadUsualDues(
  db: Database,
  rebased?: Rebased,
): Promise<Map<string, Map<string, TargetRow>>> {
  const [saved, amounts] = await allIn(db, [
    async () =>
      db
        .select({ id: accountTypes.id, buildsOnId: accountTypes.buildsOnId })
        .from(accountTypes),
    async () => db.select().from(duesAmounts),
  ]);
  const types = saved.map((t) => (t.id === rebased?.id ? rebased : t));
  const own = new Map<string, Map<string, number>>();
  for (const a of amounts) {
    let term = own.get(a.termId);
    if (!term) own.set(a.termId, (term = new Map()));
    term.set(a.accountTypeId, a.cents);
  }
  return new Map(
    [...own].map(([termId, set]) => [
      termId,
      new Map(resolveTargets(types, set).map((r) => [r.accountTypeId, r])),
    ]),
  );
}

/**
 * The accounts of these members (every member who isn't removed, when left
 * out), each with its charges in the order payments go toward them.
 */
export async function loadAccounts(
  db: Database,
  memberIds?: readonly string[],
  {
    notes = false,
    rebased,
  }: {
    /** Money officers' reads only: include each dues change's note. */
    notes?: boolean;
    /** Work the dues out as if this change were saved. */
    rebased?: Rebased;
  } = {},
): Promise<Map<string, Account>> {
  if (memberIds && !memberIds.length) return new Map();
  const forMembers = memberIds
    ? inArray(members.id, [...memberIds])
    : isNull(members.removedAt);

  const [settings, usual, dues, feeRows, payments, late] = await allIn(db, [
    async () => getChapterSettings(db),
    async () => loadUsualDues(db, rebased),
    async () =>
      db
        .select({
          memberId: memberAccountTypes.memberId,
          accountTypeId: memberAccountTypes.accountTypeId,
          termId: terms.id,
          termName: terms.name,
          ownCents: memberDues.cents,
          // Read only for money officers, so it never leaves the database for
          // anyone else.
          note: notes ? memberDues.note : sql<null>`null`,
          changedAt: memberDues.changedAt,
          changedBy: notes
            ? sql<
                string | null
              >`(select ${memberNameSql} from ${members} where ${members.id} = ${memberDues.changedByMemberId})`
            : sql<null>`null`,
          dueOn: duesTerms.dueOn,
          setAt: duesTerms.setAt,
          accountType: accountTypes.pluralName,
          accountTypeName: accountTypes.name,
          deletedAt: members.deletedAt,
          changedById: memberDues.changedByMemberId,
        })
        .from(memberAccountTypes)
        .innerJoin(members, eq(members.id, memberAccountTypes.memberId))
        .innerJoin(duesTerms, eq(duesTerms.termId, memberAccountTypes.termId))
        .innerJoin(terms, eq(terms.id, duesTerms.termId))
        .innerJoin(
          accountTypes,
          eq(accountTypes.id, memberAccountTypes.accountTypeId),
        )
        .leftJoin(
          memberDues,
          and(
            eq(memberDues.memberId, memberAccountTypes.memberId),
            eq(memberDues.termId, memberAccountTypes.termId),
          ),
        )
        .where(forMembers),
    async () =>
      db
        .select({
          memberId: memberFees.memberId,
          feeId: fees.id,
          name: fees.name,
          cents: memberFees.cents,
          dueOn: fees.dueOn,
          createdAt: fees.createdAt,
          termId: fees.termId,
        })
        .from(memberFees)
        .innerJoin(fees, eq(fees.id, memberFees.feeId))
        .innerJoin(members, eq(members.id, memberFees.memberId))
        .where(forMembers),
    async () =>
      db
        .select({
          memberId: duesPayments.memberId,
          id: duesPayments.id,
          amountCents: duesPayments.cents,
          paidOn: duesPayments.paidOn,
          note: duesPayments.note,
          recordedAt: duesPayments.recordedAt,
          recordedBy: sql<
            string | null
          >`(select ${memberNameSql} from ${members} where ${members.id} = ${duesPayments.recordedByMemberId})`,
          duesTermId: duesPayments.duesTermId,
          feeId: duesPayments.feeId,
          lateFeeTermId: duesPayments.lateFeeTermId,
          // The charge's name, read here so a payment still names it when the
          // charge no longer applies to the member.
          chargeName: sql<string | null>`case
          when ${duesPayments.duesTermId} is not null then (select ${terms.name} || ' dues' from ${terms} where ${terms.id} = ${duesPayments.duesTermId})
          when ${duesPayments.feeId} is not null then (select ${fees.name} from ${fees} where ${fees.id} = ${duesPayments.feeId})
          when ${duesPayments.lateFeeTermId} is not null then 'Late fee'
        end`,
        })
        .from(duesPayments)
        .innerJoin(members, eq(members.id, duesPayments.memberId))
        .where(forMembers),
    async () =>
      db
        .select({
          memberId: lateFees.memberId,
          termId: lateFees.termId,
          termName: terms.name,
          cents: lateFees.cents,
          dueOn: lateFees.dueOn,
          unpaidBy: lateFees.unpaidBy,
          addedAt: lateFees.addedAt,
        })
        .from(lateFees)
        .innerJoin(members, eq(members.id, lateFees.memberId))
        .innerJoin(terms, eq(terms.id, lateFees.termId))
        .where(forMembers),
  ]);

  const accounts = new Map<
    string,
    { charges: Charge[]; payments: Payment[]; changes: DuesChange[] }
  >();
  const of = (memberId: string) => {
    let a = accounts.get(memberId);
    if (!a) {
      accounts.set(memberId, (a = { charges: [], payments: [], changes: [] }));
    }
    return a;
  };
  for (const memberId of memberIds ?? []) of(memberId);
  // The day it was charged, in the chapter's time zone.
  const day = (at: Date) =>
    formatChapterTime(at, settings.timeZone, "yyyy-MM-dd");
  for (const d of dues) {
    const typeCents = usual.get(d.termId)?.get(d.accountTypeId)?.amount;
    // No amount anywhere up the type's chain: it doesn't pay dues.
    if (typeCents === null || typeCents === undefined) continue;
    // Dues first set since their account was deleted never charge them.
    if (d.deletedAt && d.ownCents === null && d.setAt >= d.deletedAt) continue;
    // What deleting their account held them at is what they were charged, and
    // no officer's change. Held at nothing, there was no charge.
    const held = d.deletedAt && !d.changedById ? d.ownCents : null;
    if (held === 0) continue;
    const usualCents = Math.min(held ?? typeCents, typeCents);
    of(d.memberId).charges.push({
      kind: "dues",
      id: d.termId,
      name: `${d.termName} dues`,
      // Changed dues never cost more than the account type pays, even when
      // the member moves to a cheaper type after they were changed.
      amountCents: Math.min(d.ownCents ?? usualCents, usualCents),
      dueOn: d.dueOn,
      addedOn: day(d.setAt),
      termId: d.termId,
      accountType: d.accountType || d.accountTypeName,
      detail: null,
      usualCents,
      forDues: null,
      paidCents: 0,
    });
    if (d.ownCents !== null && d.ownCents < usualCents && d.changedAt) {
      of(d.memberId).changes.push({
        termId: d.termId,
        termName: d.termName,
        name: `${d.termName} dues`,
        fromCents: usualCents,
        toCents: d.ownCents,
        changedOn: day(d.changedAt),
        by: d.changedBy,
        ...(d.note === null ? {} : { note: d.note }),
      });
    }
  }
  for (const f of feeRows) {
    of(f.memberId).charges.push({
      kind: "fee",
      id: f.feeId,
      name: f.name,
      amountCents: f.cents,
      dueOn: f.dueOn,
      addedOn: day(f.createdAt),
      termId: f.termId,
      accountType: null,
      detail: null,
      usualCents: null,
      forDues: null,
      paidCents: 0,
    });
  }
  for (const l of late) {
    of(l.memberId).charges.push({
      kind: "late-fee",
      id: l.termId,
      name: "Late fee",
      amountCents: l.cents,
      dueOn: l.dueOn,
      addedOn: day(l.addedAt),
      termId: l.termId,
      accountType: null,
      detail: `${l.termName} dues not paid by ${dayDate(l.unpaidBy)}`,
      usualCents: null,
      forDues: `${l.termName} dues`,
      paidCents: 0,
    });
  }
  for (const {
    memberId,
    duesTermId,
    feeId,
    lateFeeTermId,
    chargeName,
    ...p
  } of payments) {
    const ref = chargeOf({ duesTermId, feeId, lateFeeTermId });
    of(memberId).payments.push({
      ...p,
      charge: ref && { ...ref, name: chargeName ?? "" },
    });
  }

  return new Map(
    [...accounts].map(([memberId, a]) => {
      const payments = a.payments.sort(
        (x, y) =>
          y.paidOn.localeCompare(x.paidOn) ||
          y.recordedAt.getTime() - x.recordedAt.getTime(),
      );
      const charges = applyPayments(a.charges, payments);
      const left = charges.reduce((s, c) => s + leftOn(c), 0);
      // Payments from before payments had a charge count toward all of them.
      const unassigned = payments
        .filter((p) => !p.charge)
        .reduce((s, p) => s + p.amountCents, 0);
      return [
        memberId,
        {
          memberId,
          charges,
          payments,
          changes: a.changes.sort((x, y) =>
            y.changedOn.localeCompare(x.changedOn),
          ),
          owedCents: left - unassigned,
        },
      ];
    }),
  );
}

/**
 * Keeps a member's dues at no more than they are now, for when their account
 * is deleted: dues are worked out from the statuses they had, which stay, so
 * without this a type's dues going up later would charge them more. Lower dues
 * still reach them, and can come back up to this. Terms with dues they weren't
 * charged are kept at nothing, whatever an officer had changed theirs to.
 * Safe to run again: nothing goes up, and an officer's amount that has come
 * down to what they owe stays lower.
 */
export async function holdDues(tx: Database, memberId: string) {
  const set = await tx.select({ termId: duesTerms.termId }).from(duesTerms);
  if (!set.length) return;
  const { charges } = (await loadAccounts(tx, [memberId])).get(memberId)!;
  const row = (termId: string, cents: number) => ({
    memberId,
    termId,
    cents,
    note: "",
  });
  const owed = charges.flatMap((c) =>
    c.kind === "dues" ? [row(c.termId, c.amountCents)] : [],
  );
  if (owed.length) {
    await tx
      .insert(memberDues)
      .values(owed)
      // An officer's amount can be more than the member's type pays now.
      .onConflictDoUpdate({
        target: [memberDues.memberId, memberDues.termId],
        set: { cents: sql`least(${memberDues.cents}, excluded.cents)` },
        setWhere: isNotNull(memberDues.changedByMemberId),
      });
  }
  const none = set.filter((t) => !owed.some((o) => o.termId === t.termId));
  if (none.length) {
    await tx
      .insert(memberDues)
      .values(none.map((t) => row(t.termId, 0)))
      // Nobody changed them to nothing, so no officer is named for it.
      .onConflictDoUpdate({
        target: [memberDues.memberId, memberDues.termId],
        set: { cents: 0, changedByMemberId: null },
        setWhere: isNotNull(memberDues.changedByMemberId),
      });
  }
}

/**
 * One member's account as money officers see it, with the notes on changed
 * dues; an empty one when they have nothing.
 */
export async function getAccount(
  db: Database,
  memberId: string,
): Promise<Account> {
  return (await loadAccounts(db, [memberId], { notes: true })).get(memberId)!;
}

/** What the signed-in member owes: their own account, never anyone else's. */
export async function getWhatIOwe(
  db: Database,
  actor: { memberId: string },
): Promise<Account> {
  return (await loadAccounts(db, [actor.memberId])).get(actor.memberId)!;
}

/** Members who owe anything, and how much, largest first. */
export async function listWhoOwes(
  db: Database,
): Promise<{ memberId: string; owedCents: number }[]> {
  return [...(await loadAccounts(db)).values()]
    .filter((a) => a.owedCents > 0)
    .map(({ memberId, owedCents }) => ({ memberId, owedCents }))
    .sort((a, b) => b.owedCents - a.owedCents);
}

/** What's been paid toward each charge, whether or not the member still has it. */
export function paidByCharge(account: Account): Map<string, number> {
  const paid = new Map<string, number>();
  for (const { charge, amountCents } of account.payments) {
    if (!charge) continue;
    const key = chargeKey(charge);
    paid.set(key, (paid.get(key) ?? 0) + amountCents);
  }
  return paid;
}

/**
 * The terms' dues a member has paid more toward than they owe, after their
 * account type, or what it builds on, changed: how much more, in the order
 * they first paid toward them. Dues their type no longer pays count as none
 * owed.
 */
export function duesOverpaid(
  account: Account,
): { termId: string; name: string; cents: number }[] {
  const owed = new Map(account.charges.map((c) => [chargeKey(c), c]));
  const names = new Map(
    [...account.payments]
      .reverse()
      .flatMap((p) =>
        p.charge?.kind === "dues" ? [[p.charge.id, p.charge.name]] : [],
      ),
  );
  const paid = paidByCharge(account);
  return [...names].flatMap(([termId, name]) => {
    const key = chargeKey({ kind: "dues", id: termId });
    const cents = paid.get(key)! - (owed.get(key)?.amountCents ?? 0);
    return cents > 0 ? [{ termId, name, cents }] : [];
  });
}

/** What's still to pay on a charge: never below zero when it's overpaid. */
export const leftOn = (c: Pick<Charge, "amountCents" | "paidCents">) =>
  Math.max(0, c.amountCents - c.paidCents);

/** Charges with something still to pay, oldest due first. */
export const unpaid = (a: Account) =>
  a.charges.filter((c) => c.paidCents < c.amountCents);

/** A charge Record payment can be for: one with something left on it. */
export type PayableCharge = Pick<
  Charge,
  "kind" | "id" | "name" | "amountCents" | "paidCents" | "dueOn" | "forDues"
>;

/** What Record payment offers for a member: their charges with something left, oldest due first. */
export const payableCharges = (a: Account): PayableCharge[] =>
  unpaid(a).map(
    ({ kind, id, name, amountCents, paidCents, dueOn, forDues }) => ({
      kind,
      id,
      name,
      amountCents,
      paidCents,
      dueOn,
      forDues,
    }),
  );

/** "spring-2027": a term's name in an address. */
export const termSlug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Every term, oldest first, with its address slug. */
export async function listMoneyTerms(db: Database) {
  const rows = await db
    .select({
      id: terms.id,
      name: terms.name,
      slug: terms.slug,
      startsOn: terms.startsOn,
      endsOn: terms.endsOn,
    })
    .from(terms)
    .orderBy(terms.startsOn);
  return withUniqueSlugs(rows);
}

/**
 * Each term with its address. A term's address is given once, when it is made,
 * and stored, so renaming or deleting another term never moves it and saved
 * links keep opening it. A term with none stored yet (rows made outside the
 * app) gets the plain slug of its name, or with the start of its id added when
 * another term has that one.
 */
export function withUniqueSlugs<
  T extends { id: string; name: string; slug?: string | null },
>(oldestFirst: readonly T[]): (T & { slug: string })[] {
  const taken = new Set(oldestFirst.flatMap((t) => (t.slug ? [t.slug] : [])));
  return oldestFirst.map((t) => {
    if (t.slug) return { ...t, slug: t.slug };
    const slug = freeSlug(termSlug(t.name), t.id, taken);
    taken.add(slug);
    return { ...t, slug };
  });
}

/** The plain slug, or with the start of the id added until nobody has it. */
export function freeSlug(
  plain: string,
  id: string,
  taken: ReadonlySet<string>,
): string {
  let slug = plain;
  for (let length = 8; taken.has(slug); length += 4) {
    slug = `${plain}-${id.replaceAll("-", "").slice(0, length)}`;
  }
  return slug;
}

/** The address a new term gets: its name's slug, unless another term has it. */
export async function newTermSlug(db: Database, name: string, id: string) {
  const rows = await db.select({ slug: terms.slug }).from(terms);
  return freeSlug(
    termSlug(name),
    id,
    new Set(rows.flatMap((r) => (r.slug ? [r.slug] : []))),
  );
}

export type MoneyTerm = Awaited<ReturnType<typeof listMoneyTerms>>[number];

/**
 * Whether the term starts before this one (the newest, when the chapter has no
 * current term). Who owes what for one shows only what's owed from it.
 */
export async function isEarlierTerm(
  db: Database,
  termId: string,
): Promise<boolean> {
  const [all, now] = await allIn(db, [
    async () => listMoneyTerms(db),
    async () => termForToday(db),
  ]);
  const at = (id: string | undefined) => all.findIndex((t) => t.id === id);
  return at(termId) < (now ? at(now.id) : all.length - 1);
}

/** A row of Who owes what: one member's balance, split as the table shows it. */
export type OwesRow = {
  memberId: string;
  name: string;
  firstName: string;
  initials: string;
  /** Their account type in the term shown ("Active"); null without one. */
  status: string | null;
  accountTypeId: string | null;
  /** Whether they were charged dues or a fee in the term shown. */
  charged: boolean;
  owedCents: number;
  duesCents: number;
  feesCents: number;
  nextDue: string | null;
  /** Whether any of it is past due. */
  overdue: boolean;
  /** All they owe in dues and fees, whichever term the row counts. */
  accountOwedCents: number;
  /** What Record payment can be for. */
  charges: PayableCharge[];
  /** What they still owe for, by name, with what's left on each. */
  items: OweItem[];
};

/** One thing a row owes for, named as Who owes what's Description says it. */
export type OweItem = { name: string; cents: number };

/** "Spring 2027 dues", a fee's own name, "Late fee for Spring 2027 dues". */
const itemName = (c: Charge) =>
  c.kind === "late-fee" && c.forDues ? `Late fee for ${c.forDues}` : c.name;

/**
 * Whether a member was charged dues ($0.00 ones included), a fee or a late fee
 * in a term. Someone who paid the term's dues and then moved to an account
 * type without any was charged too.
 */
const chargedIn = (a: Account | undefined, termId: string) =>
  Boolean(
    a?.charges.some((c) => c.termId === termId) ||
    a?.payments.some(
      ({ charge }) => charge?.kind === "dues" && charge.id === termId,
    ),
  );

/** Every member still in the chapter, with their account type in the term. */
export async function loadTermPeople(db: Database, termId: string) {
  return db
    .select({
      id: members.id,
      firstName: members.firstName,
      preferredFirstName: members.preferredFirstName,
      lastName: members.lastName,
      status: accountTypes.name,
      accountTypeId: memberAccountTypes.accountTypeId,
    })
    .from(members)
    .leftJoin(
      memberAccountTypes,
      and(
        eq(memberAccountTypes.memberId, members.id),
        eq(memberAccountTypes.termId, termId),
      ),
    )
    .leftJoin(
      accountTypes,
      eq(accountTypes.id, memberAccountTypes.accountTypeId),
    )
    .where(isNull(members.removedAt));
}

/** What's left of each kind of charge, the earliest due day, and whether any is past due. */
function splitOwed(charges: Charge[], today: string) {
  const left = (kind: Charge["kind"]) =>
    charges.filter((c) => c.kind === kind).reduce((s, c) => s + leftOn(c), 0);
  const due = charges.filter((c) => leftOn(c) > 0);
  return {
    duesCents: left("dues"),
    feesCents: left("fee"),
    lateFeesCents: left("late-fee"),
    nextDue: due[0] ? dueDay(due[0]) : null,
    overdue: due.some((c) => chargeLabel(c, today) === "Overdue"),
  };
}

/** A row for each of these people; with `onlyTerm`, of what's owed from that term alone. */
export function owesRows(
  people: Awaited<ReturnType<typeof loadTermPeople>>,
  accounts: Map<string, Account>,
  {
    termId,
    onlyTerm,
    today,
  }: { termId: string; onlyTerm: boolean; today: string },
): OwesRow[] {
  return people.map((p) => {
    const a = accounts.get(p.id);
    const { lateFeesCents, ...owed } = splitOwed(
      (a?.charges ?? []).filter((c) => !onlyTerm || c.termId === termId),
      today,
    );
    const feesCents = owed.feesCents + lateFeesCents;
    const accountOwedCents = a?.owedCents ?? 0;
    return {
      memberId: p.id,
      name: memberName(p),
      firstName: shownFirstName(p),
      initials: memberInitials(p),
      status: p.status,
      accountTypeId: p.accountTypeId,
      charged: chargedIn(a, termId),
      ...owed,
      feesCents,
      owedCents: onlyTerm ? owed.duesCents + feesCents : accountOwedCents,
      accountOwedCents,
      charges: a ? payableCharges(a) : [],
      items: (a?.charges ?? [])
        .filter((c) => (!onlyTerm || c.termId === termId) && leftOn(c) > 0)
        .map((c) => ({ name: itemName(c), cents: leftOn(c) })),
    };
  });
}

/** Every member still in the chapter, with what they owe now, whatever term it's from. */
export async function loadOwesTable(
  db: Database,
  termId: string,
): Promise<OwesRow[]> {
  const [people, accounts, { timeZone }] = await allIn(db, [
    async () => loadTermPeople(db, termId),
    async () => loadAccounts(db),
    async () => getChapterSettings(db),
  ]);
  return owesRows(people, accounts, {
    termId,
    onlyTerm: false,
    today: chapterToday(timeZone),
  });
}

/**
 * What each member owes on store orders not paid, which Who owes what counts
 * in Owes; null while the store is off for the viewer.
 */
export async function storeOrdersOwed(
  db: Database,
  access: Access,
): Promise<Map<string, number> | null> {
  return (await isOn(db, "store", access))
    ? unpaidOrderTotals(db, { memberId: access.memberId })
    : null;
}

/** Rows with Owes counting store orders not paid, and what those come to. */
export function withStoreOrders<
  R extends { memberId: string; owedCents: number },
>(rows: R[], orders: Map<string, number> | null) {
  return rows.map((r) => {
    const storeCents = orders?.get(r.memberId) ?? 0;
    return { ...r, storeCents, owedCents: r.owedCents + storeCents };
  });
}

/** A charge in the Who owes what report, with the payments that went toward it. */
export type WhoOwesCharge = {
  kind: Charge["kind"];
  name: string;
  amountCents: number;
  paidCents: number;
  leftCents: number;
  dueOn: string | null;
  payments: { paymentId: string; amountCents: number; paidOn: string }[];
};

/** A member's row in the Who owes what report. */
export type WhoOwesRow = {
  memberId: string;
  name: string;
  accountType: string | null;
  accountTypeId: string | null;
  /** Whether they were charged dues or a fee in the term. */
  charged: boolean;
  owedCents: number;
  /** What is still owed under each kind of charge; they add up to `owedCents`. */
  duesCents: number;
  feesCents: number;
  lateFeesCents: number;
  /** Store orders not paid, counted in `owedCents`; 0 while the store is off. */
  storeCents: number;
  nextDue: string | null;
  /** Whether any of it is past due. */
  overdue: boolean;
  charges: WhoOwesCharge[];
  /** Dues a money officer changed; `by` and `note` only in a money officer's read. */
  changes: DuesChange[];
};

/**
 * The payments made toward each charge, in the order `charges` are listed,
 * oldest first. What's listed under a charge adds up to its `paidCents`.
 */
function paymentsByCharge(a: Account): WhoOwesCharge["payments"][] {
  const oldestFirst = [...a.payments].sort(
    (x, y) =>
      x.paidOn.localeCompare(y.paidOn) ||
      x.recordedAt.getTime() - y.recordedAt.getTime(),
  );
  return a.charges.map((c) =>
    oldestFirst
      .filter((p) => p.charge && chargeKey(p.charge) === chargeKey(c))
      .map((p) => ({
        paymentId: p.id,
        amountCents: p.amountCents,
        paidOn: p.paidOn,
      })),
  );
}

/**
 * Who owes what for a term: every member still in the chapter who owes more
 * than $0, largest balance first (the members `listWhoOwes` lists), with each
 * charge and the payments toward it, and the dues a money officer changed.
 * Owes counts store orders not paid, as the screen does. For an earlier term it
 * counts only what's still owed from that term, as the screen does too.
 * `paidUp` adds the members who owe nothing, for the "Paid up" and "Everyone"
 * views. Checks no permission; `access` only decides whether the notes on
 * changed dues, and who made the change, are in the rows.
 */
export async function whoOwesReport(
  db: Database,
  access: Access,
  termId: string,
  { paidUp = false }: { paidUp?: boolean } = {},
): Promise<WhoOwesRow[]> {
  const [people, accounts, orders, onlyTerm, { timeZone }] = await allIn(db, [
    async () => loadTermPeople(db, termId),
    async () =>
      loadAccounts(db, undefined, {
        notes: can(access, "manage-dues-and-fees"),
      }),
    async () => storeOrdersOwed(db, access),
    async () => isEarlierTerm(db, termId),
    async () => getChapterSettings(db),
  ]);
  const today = chapterToday(timeZone);
  const counts = (c: { termId: string }) => !onlyTerm || c.termId === termId;
  return people
    .flatMap((p): WhoOwesRow[] => {
      const a = accounts.get(p.id);
      const storeCents = onlyTerm ? 0 : (orders?.get(p.id) ?? 0);
      const toward = a ? paymentsByCharge(a) : [];
      const charges = (a?.charges ?? [])
        .map((c, i) => ({ ...c, toward: toward[i]! }))
        .filter(counts);
      const owed = splitOwed(charges, today);
      const owedCents =
        storeCents +
        (onlyTerm
          ? owed.duesCents + owed.feesCents + owed.lateFeesCents
          : (a?.owedCents ?? 0));
      if (owedCents <= 0 && !paidUp) return [];
      return [
        {
          memberId: p.id,
          name: memberName(p),
          accountType: p.status,
          accountTypeId: p.accountTypeId,
          charged: chargedIn(a, termId),
          owedCents,
          ...owed,
          storeCents,
          charges: charges.map((c) => ({
            kind: c.kind,
            name: c.name,
            amountCents: c.amountCents,
            paidCents: c.paidCents,
            leftCents: leftOn(c),
            dueOn: c.dueOn,
            payments: c.toward,
          })),
          changes: (a?.changes ?? []).filter(counts),
        },
      ];
    })
    .sort((a, b) => b.owedCents - a.owedCents || a.name.localeCompare(b.name));
}

/** When a term's dues ("Dues") or one of its one-off fees is due. */
export type DueDate = { key: string; name: string; on: string };

/** The day a term's dues are due, or null while they aren't set. */
export async function duesDueOn(
  db: Database,
  termId: string,
): Promise<string | null> {
  const [due] = await db
    .select({ dueOn: duesTerms.dueOn })
    .from(duesTerms)
    .innerJoin(duesAmounts, eq(duesAmounts.termId, duesTerms.termId))
    .where(eq(duesTerms.termId, termId))
    .limit(1);
  return due?.dueOn ?? null;
}

/**
 * When a term's dues and its one-off fees are due, soonest first. The dues'
 * day is the term's own, since they can be set before anyone is charged.
 */
export function dueDates(
  termId: string,
  duesOn: string | null,
  charges: Charge[],
): DueDate[] {
  const byCharge = new Map<string, DueDate>();
  if (duesOn) {
    const key = chargeKey({ kind: "dues", id: termId });
    byCharge.set(key, { key, name: "Dues", on: duesOn });
  }
  for (const c of charges) {
    if (c.kind !== "fee") continue;
    const key = chargeKey(c);
    byCharge.set(key, { key, name: c.name, on: dueDay(c) });
  }
  return [...byCharge.values()].sort(
    (a, b) => a.on.localeCompare(b.on) || a.name.localeCompare(b.name),
  );
}

/** What the boxes beside the Dues and fees tab say. */
export type DuesTotals = {
  duesCents: number;
  /** One-off and late fees. */
  feesCents: number;
  /** Of the members with dues, how many have paid them; null before they're set, and of 0 before anyone has them. */
  paidInFull: { members: number; of: number } | null;
  due: DueDate[];
};

/** Who has paid toward a fee: their name when it's only one, and the total. */
export type PaidToward = {
  members: number;
  cents: number;
  name: string | null;
};

/**
 * What's been paid toward each of these fees, by fee id, leaving out any with
 * nothing. Payments hold a fee, so it can't be removed while there are any,
 * and that counts everyone who paid, those removed from the chapter too.
 */
async function paidTowardFees(
  db: Database,
  feeIds: string[],
): Promise<Map<string, PaidToward>> {
  if (!feeIds.length) return new Map();
  const rows = await db
    .select({
      feeId: duesPayments.feeId,
      memberId: duesPayments.memberId,
      cents: sql<number>`sum(${duesPayments.cents})::int`,
    })
    .from(duesPayments)
    .where(inArray(duesPayments.feeId, feeIds))
    .groupBy(duesPayments.feeId, duesPayments.memberId);
  const names = await loadMemberNames(
    db,
    rows.map((r) => r.memberId),
  );
  return new Map(
    [...Map.groupBy(rows, (r) => r.feeId!)].map(([feeId, paid]) => [
      feeId,
      {
        members: paid.length,
        cents: paid.reduce((sum, r) => sum + r.cents, 0),
        name:
          paid.length === 1
            ? (names.get(paid[0]!.memberId)?.name ?? null)
            : null,
      },
    ]),
  );
}

/** The Dues and fees tab: a term's dues per account type, its one-off fees and its totals. */
export async function loadDuesAndFees(db: Database, termId: string) {
  const [[due], types, usual, feeRows, accounts, settings] = await allIn(db, [
    async () => db.select().from(duesTerms).where(eq(duesTerms.termId, termId)),
    async () =>
      db
        .select({
          id: accountTypes.id,
          name: accountTypes.name,
          pluralName: accountTypes.pluralName,
          buildsOnId: accountTypes.buildsOnId,
        })
        .from(accountTypes)
        .where(isNull(accountTypes.deletedAt))
        .orderBy(accountTypes.sortOrder, accountTypes.name),
    async () => loadUsualDues(db),
    async () =>
      db
        .select({
          id: fees.id,
          name: fees.name,
          dueOn: fees.dueOn,
          createdAt: fees.createdAt,
          cents: memberFees.cents,
          deletedAt: members.deletedAt,
        })
        .from(fees)
        .innerJoin(memberFees, eq(memberFees.feeId, fees.id))
        .innerJoin(members, eq(members.id, memberFees.memberId))
        .where(eq(fees.termId, termId))
        .orderBy(fees.createdAt),
    async () => loadAccounts(db),
    async () => getChapterSettings(db),
  ]);
  const amounts = usual.get(termId);
  const plural = new Map(types.map((t) => [t.id, t.pluralName || t.name]));
  const paidInFull = new Map<string, number>();
  const typeOf = await db
    .select({
      memberId: memberAccountTypes.memberId,
      accountTypeId: memberAccountTypes.accountTypeId,
    })
    .from(memberAccountTypes)
    .innerJoin(members, eq(members.id, memberAccountTypes.memberId))
    .where(
      and(eq(memberAccountTypes.termId, termId), isNull(members.removedAt)),
    );
  const count = new Map<string, number>();
  const changed = new Map<string, number>();
  for (const t of typeOf) {
    count.set(t.accountTypeId, (count.get(t.accountTypeId) ?? 0) + 1);
    const dues = accounts
      .get(t.memberId)
      ?.charges.find((c) => c.kind === "dues" && c.termId === termId);
    if (
      dues &&
      dues.usualCents !== null &&
      dues.amountCents < dues.usualCents
    ) {
      changed.set(t.accountTypeId, (changed.get(t.accountTypeId) ?? 0) + 1);
    }
    if (dues && dues.paidCents >= dues.amountCents) {
      paidInFull.set(
        t.accountTypeId,
        (paidInFull.get(t.accountTypeId) ?? 0) + 1,
      );
    }
  }
  const byFee = new Map<
    string,
    {
      id: string;
      name: string;
      dueOn: string | null;
      createdAt: Date;
      amounts: number[];
      deleted: number;
    }
  >();
  for (const { id, name, dueOn, createdAt, cents, deletedAt } of feeRows) {
    const fee = byFee.get(id) ?? {
      ...{ id, name, dueOn, createdAt },
      amounts: [],
      deleted: 0,
    };
    fee.amounts.push(cents);
    if (deletedAt) fee.deleted++;
    byFee.set(id, fee);
  }
  const paid = await paidTowardFees(db, [...byFee.keys()]);
  const charges = [...accounts.values()].flatMap((a) =>
    a.charges.filter((c) => c.termId === termId),
  );
  const dues = charges.filter((c) => c.kind === "dues");
  const billed = (list: Charge[]) =>
    list.reduce((s, c) => s + c.amountCents, 0);
  const totals: DuesTotals = {
    duesCents: billed(dues),
    feesCents: billed(charges) - billed(dues),
    paidInFull:
      due && amounts
        ? {
            members: dues.filter((c) => leftOn(c) === 0).length,
            of: dues.length,
          }
        : null,
    due: dueDates(termId, due && amounts ? due.dueOn : null, charges),
  };
  return {
    totals,
    dueOn: due?.dueOn ?? null,
    types: types.map((t) => ({
      ...t,
      members: count.get(t.id) ?? 0,
      // What its members pay, what's set on the type itself, and the type
      // the amount comes from when it isn't its own.
      cents: amounts?.get(t.id)?.amount ?? null,
      ownCents: amounts?.get(t.id)?.own ?? null,
      from: plural.get(amounts?.get(t.id)?.fromAccountTypeId ?? "") ?? null,
      paidInFull: paidInFull.get(t.id) ?? 0,
      changed: changed.get(t.id) ?? 0,
    })),
    fees: [...byFee.values()].map(({ amounts: list, createdAt, ...f }) => ({
      ...f,
      addedOn: formatChapterTime(createdAt, settings.timeZone, "yyyy-MM-dd"),
      members: list.length,
      cents: mostCommon(list),
      paid: paid.get(f.id) ?? null,
    })),
  };
}

/** The amount most members owe of a fee, which edits can make differ. */
function mostCommon(list: number[]): number {
  const counts = new Map<number, number>();
  for (const n of list) counts.set(n, (counts.get(n) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
}

/**
 * Who holds the chapter's Treasurer position now, or between terms whoever
 * held it last in the current one, for "Pay to"; null when nobody does.
 */
export async function treasurerName(db: Database): Promise<string | null> {
  const now = await dayThatCounts(db);
  if (!now) return null;
  const [holder] = await db
    .select({ name: memberNameSql })
    .from(positionHolders)
    .innerJoin(members, eq(members.id, positionHolders.memberId))
    .innerJoin(terms, eq(terms.id, positionHolders.termId))
    .innerJoin(
      chapterSettings,
      and(
        eq(chapterSettings.name, TREASURER_ROW),
        sql`${chapterSettings.value} = ${positionHolders.positionId}::text`,
      ),
    )
    .where(holdsOn(db, now.day))
    .limit(1);
  return holder?.name ?? null;
}

/** The first day a history shows: the start of the term before this one. */
export async function historyStart(
  db: Database,
  termId: string | null,
): Promise<string> {
  const all = await listMoneyTerms(db);
  const at = all.findIndex((t) => t.id === termId);
  if (at < 0) return all.at(-1)?.startsOn ?? "0000-01-01";
  return all[Math.max(0, at - 1)].startsOn;
}

/** Every term's id and first day, oldest first. */
export async function termStarts(db: Database) {
  return (await listMoneyTerms(db)).map(({ id, startsOn }) => ({
    id,
    startsOn,
  }));
}

/** The member a money account belongs to: their name, email and this term's account type. */
export async function getMoneyMember(
  db: Database,
  memberId: string,
  termId: string | null,
) {
  const [m] = await db
    .select({
      id: members.id,
      firstName: members.firstName,
      preferredFirstName: members.preferredFirstName,
      lastName: members.lastName,
      email: members.email,
      deletedAt: members.deletedAt,
      status: accountTypes.name,
    })
    .from(members)
    .leftJoin(
      memberAccountTypes,
      and(
        eq(memberAccountTypes.memberId, members.id),
        termId ? eq(memberAccountTypes.termId, termId) : sql`false`,
      ),
    )
    .leftJoin(
      accountTypes,
      eq(accountTypes.id, memberAccountTypes.accountTypeId),
    )
    .where(eq(members.id, memberId));
  if (!m) return null;
  return {
    id: m.id,
    name: memberName(m),
    firstName: shownFirstName(m),
    initials: memberInitials(m),
    email: m.email,
    status: m.status,
    /** Not once their account is deleted, when nothing new can be charged to them either. */
    hasProfile: m.deletedAt === null,
  };
}
