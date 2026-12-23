import {
  and,
  eq,
  gt,
  inArray,
  isNotNull,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import { money, moneyText, readMoney } from "../../lib/money.ts";
import { filterOwes, OWES_SHOWS } from "../../lib/report-filters.ts";
import { addDays } from "../../lib/term-dates.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { now } from "../clock.ts";
import { chapterToday } from "../chapter-time.ts";
import { toCsv } from "../csv.ts";
import type { Database } from "../db/index.ts";
import {
  accountTypes,
  duesAmounts,
  duesPayments,
  duesTerms,
  fees,
  lateFeeSettings,
  memberAccountTypes,
  memberDues,
  memberFees,
  members,
  terms,
} from "../db/schema.ts";
import {
  chargeKey,
  chargeOf,
  loadAccounts,
  paidByCharge,
  termSlug,
  isEarlierTerm,
  whoOwesReport,
  type Account,
  type ChargeRef,
} from "../dues.ts";
import { scheduleDuesReminder } from "../dues-reminders.ts";
import { isOn } from "../features/check.ts";
import { keepDuesTask } from "../dues-tasks.ts";
import { lockMembers } from "../members/lock.ts";
import {
  loadMemberNames,
  memberName,
  memberNameColumns,
  type MemberName,
} from "../members/name.ts";
import { can, loadAccess } from "../permissions/check.ts";
import { syncDuesTasks } from "../tasks.ts";
import { termForToday } from "../terms.ts";
import {
  defineAction,
  defineRead,
  Forbidden,
  InvalidInput,
  NotFound,
  type Actor,
} from "./define.ts";

// Dues, recorded payments and one-off fees. The Treasurer (anyone with
// "Manage dues and fees") sets dues per account type for a term, records
// payments made outside HQ, and adds fees. HQ never records more paid than a
// member owes: anything here that would leave a member with credit, or with
// more than a change to their account type already did, is refused.

const PERMISSION = "manage-dues-and-fees";
const FEATURE = "dues";

const DUE_DATE_ERROR = "Enter a due date.";
const FUTURE_ERROR = "Enter today or an earlier date.";
// Placeholder copy, not yet worded by the designer.
const NAME_ERROR = "Say what it's for.";
// Placeholder copy, not yet worded by the designer.
const MEMBERS_ERROR = "Choose at least one member.";
// Placeholder copy, not yet worded by the designer.
const NO_TERM_ERROR = "Add a term first, in Settings › Terms.";

/** The text typed in a money field, read as whole cents. */
export const amount = z
  .string()
  .max(30)
  .transform((typed, ctx) => {
    const cents = readMoney(typed);
    if (typeof cents === "number") return cents;
    ctx.addIssue({ code: "custom", message: cents.error });
    return z.NEVER;
  });

/** A dues amount: zero counts, and left empty is null. */
const amountOrNone = z
  .string()
  .max(30)
  .transform((typed, ctx) => {
    if (!typed.trim()) return null;
    const cents = readMoney(typed, { allowZero: true });
    if (typeof cents === "number") return cents;
    ctx.addIssue({ code: "custom", message: cents.error });
    return z.NEVER;
  });

const date = (message: string) => z.iso.date(message);
const note = z.string().trim().max(200).optional();

/** Holds the member's row until the change commits, so two at once can't both pass the checks. */
async function lockMember(tx: Database, memberId: string): Promise<MemberName> {
  const [row] = await tx
    .select({ id: members.id })
    .from(members)
    .where(eq(members.id, memberId))
    .for("update");
  const name = row && (await loadMemberNames(tx, [memberId])).get(memberId);
  if (!name) throw new NotFound("That member");
  return name;
}

/**
 * Whose accounts are deleted among these: nothing new can be charged to them.
 * Their rows are held, so a deletion at the same moment waits, or is seen.
 */
async function deletedAmong(
  tx: Database,
  memberIds: readonly string[],
): Promise<{ id: string; name: string }[]> {
  await lockMembers(tx, memberIds);
  const gone = await tx
    .select({ ...memberNameColumns, id: members.id })
    .from(members)
    .where(
      and(inArray(members.id, [...memberIds]), isNotNull(members.deletedAt)),
    );
  return gone.map((m) => ({ id: m.id, name: memberName(m) }));
}

// Placeholder copy, not yet worded by the designer.
const nothingNew = (name: string) =>
  `${name}'s account was deleted, so nothing new can be charged to them.`;
const noHigher = (name: string, cents: number) =>
  `${name}'s account was deleted, so this can't go up. Enter ${money(cents)} or less.`;

/**
 * How far payments go past each charge (all of them when the member no longer
 * owes it) and, under "", past everything the member owes for payments without
 * a charge; with what was paid in all.
 */
function paidPast(
  account: Account,
): Map<string, { past: number; paid: number }> {
  const amounts = new Map(account.charges.map((c) => [chargeKey(c), c]));
  const over = new Map<string, { past: number; paid: number }>();
  for (const [key, paid] of paidByCharge(account)) {
    const past = paid - (amounts.get(key)?.amountCents ?? 0);
    if (past > 0) over.set(key, { past, paid });
  }
  if (account.owedCents < 0) {
    over.set("", {
      past: -account.owedCents,
      paid: account.payments.reduce((s, p) => s + p.amountCents, 0),
    });
  }
  return over;
}

/**
 * Call before a change to what these members owe, and what it returns after:
 * that refuses the change if it leaves any of them paid further past a charge,
 * or past what they owe, than they were. A change to a member's account type
 * can already have left them past it, and that mustn't stop other changes.
 * Their rows are held first, so a payment recorded at the same moment waits
 * and is checked against the change, or is counted here.
 */
async function creditCheck(tx: Database, memberIds: readonly string[]) {
  await lockMembers(tx, memberIds);
  const before = await loadAccounts(tx, memberIds);
  return async function refuseCredit() {
    for (const account of (await loadAccounts(tx, memberIds)).values()) {
      const was = paidPast(before.get(account.memberId)!);
      for (const [key, { past, paid }] of paidPast(account)) {
        if (past <= (was.get(key)?.past ?? 0)) continue;
        const name = (await loadMemberNames(tx, [account.memberId])).get(
          account.memberId,
        )!;
        throw new InvalidInput("", paidToward(name, paid));
      }
    }
  };
}

const paidToward = (name: MemberName, paid: number) =>
  `${name.name} has paid ${money(paid)} toward these. Remove a payment first.`;

/**
 * Refuses a payment bigger than what's left on its charge (counting its own
 * old amount, when it's being edited). Editing never has to lower one: when a
 * change to the member's account type left the charge paid past, it can stay
 * as it is or come down part of the way. A payment from before payments had a
 * charge is held to what the member owes in all, as it was recorded.
 */
async function refuseOverpaying(
  tx: Database,
  who: MemberName,
  charge: ChargeRef | null,
  cents: number,
  editing?: string,
) {
  const account = (await loadAccounts(tx, [who.id])).get(who.id)!;
  const back = account.payments.find((p) => p.id === editing)?.amountCents ?? 0;
  if (!charge) {
    const owed = account.owedCents + back;
    if (cents > owed) {
      throw new InvalidInput(
        "amount",
        `${who.firstName} owes ${money(owed)}. Enter ${money(owed)} or less.`,
      );
    }
    return;
  }
  if (editing && cents <= back) return;
  const on = account.charges.find((c) => chargeKey(c) === chargeKey(charge));
  if (!on) throw new NotFound("That charge");
  const left = Math.max(on.amountCents - on.paidCents + back, back);
  if (cents > left) {
    throw new InvalidInput(
      "amount",
      editing
        ? `${on.name} has ${money(left)} left, counting this payment. Enter ${money(left)} or less.`
        : `${on.name} has ${money(left)} left. Enter ${money(left)} or less.`,
    );
  }
}

async function refuseFutureDate(tx: Database, paidOn: string) {
  const today = chapterToday((await getChapterSettings(tx)).timeZone);
  if (paidOn > today) throw new InvalidInput("paidOn", FUTURE_ERROR);
}

/** These account types and every type that builds on one of them. */
function buildingOn(
  types: { id: string; buildsOnId: string | null }[],
  ids: readonly string[],
): string[] {
  const found = new Set(ids);
  for (let size = -1; size !== found.size;) {
    size = found.size;
    for (const t of types) {
      if (t.buildsOnId && found.has(t.buildsOnId)) found.add(t.id);
    }
  }
  return [...found];
}

/**
 * Dues per account type for a term, with the term's due date. Only the types
 * listed change; an empty amount means that type takes the amount of the type
 * it builds on, and pays no dues when none up that chain has one.
 */
export const setDues = defineAction({
  name: "dues.set",
  input: z.object({
    termId: z.uuid(),
    dueOn: date(DUE_DATE_ERROR),
    amounts: z
      .array(z.object({ accountTypeId: z.uuid(), amount: amountOrNone }))
      .max(100),
  }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    const [term] = await tx
      .select({ id: terms.id, name: terms.name })
      .from(terms)
      .where(eq(terms.id, input.termId));
    if (!term) throw new NotFound("That term");
    const typeIds = input.amounts.map((a) => a.accountTypeId);
    const types = await tx
      .select({ id: accountTypes.id, buildsOnId: accountTypes.buildsOnId })
      .from(accountTypes);
    if (typeIds.some((id) => !types.some((t) => t.id === id))) {
      throw new NotFound("That account type");
    }
    // Lowering dues can't leave anyone who already paid with credit, on the
    // types changed or on those that build on them.
    const reached = buildingOn(types, typeIds);
    const affected = await tx
      .select({ id: memberAccountTypes.memberId })
      .from(memberAccountTypes)
      .where(
        and(
          eq(memberAccountTypes.termId, term.id),
          inArray(memberAccountTypes.accountTypeId, reached),
        ),
      );
    const refuseCredit = await creditCheck(
      tx,
      affected.map((m) => m.id),
    );
    await tx
      .insert(duesTerms)
      .values({ termId: term.id, dueOn: input.dueOn })
      .onConflictDoUpdate({
        target: duesTerms.termId,
        set: { dueOn: input.dueOn },
      });
    for (const { accountTypeId, amount: cents } of input.amounts) {
      const row = and(
        eq(duesAmounts.termId, term.id),
        eq(duesAmounts.accountTypeId, accountTypeId),
      );
      if (cents === null) {
        await tx.delete(duesAmounts).where(row);
      } else {
        await tx
          .insert(duesAmounts)
          .values({ termId: term.id, accountTypeId, cents })
          .onConflictDoUpdate({
            target: [duesAmounts.termId, duesAmounts.accountTypeId],
            set: { cents },
          });
      }
    }
    await refuseCredit();
    await keepDuesTask(tx, term, input.dueOn);
    await scheduleDuesReminder(tx, { id: term.id, dueOn: input.dueOn });
    return term;
  },
  audit: (_input, term) => ({
    summary: "Set dues",
    recordType: "dues",
    recordId: term.id,
    recordName: `${term.name} dues`,
  }),
});

/**
 * Brings a member's dues tasks in step with a change to one term's dues, and
 * answers what it did to that term's task, for the screen to say.
 */
async function syncDuesTask(
  tx: Database,
  actor: Actor,
  memberId: string,
  termId: string | null,
): Promise<"done" | "open" | null> {
  const changes = await syncDuesTasks(tx, [memberId]);
  const change = changes.find((c) => c.termId === termId);
  if (!change) return null;
  // Nobody can open the task while tasks are off, so there's nothing to say.
  const access = await loadAccess(tx, actor.memberId);
  return (await isOn(tx, "tasks", access)) ? change.now : null;
}

const CHARGE_ERROR = "Choose what this payment is for.";

/** The one charge a payment is for: a term's dues, a fee or a late fee. */
const charge = z.discriminatedUnion(
  "kind",
  [
    z.object({ kind: z.literal("dues"), termId: z.uuid() }),
    z.object({ kind: z.literal("fee"), feeId: z.uuid() }),
    z.object({ kind: z.literal("late-fee"), termId: z.uuid() }),
  ],
  { error: CHARGE_ERROR },
);

/** A payment for one charge, toward one of the member's dues or fees. */
export const recordPayment = defineAction({
  name: "dues.record-payment",
  input: z.object({
    // The form's idempotency key, so a double submit records one payment.
    id: z.uuid().optional(),
    memberId: z.uuid(),
    charge,
    amount,
    paidOn: date(FUTURE_ERROR),
    note,
  }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const who = await lockMember(tx, input.memberId);
    const id = input.id ?? crypto.randomUUID();
    const [done] = await tx
      .select({ id: duesPayments.id })
      .from(duesPayments)
      .where(eq(duesPayments.id, id));
    if (done) return { id, name: who.name, created: false, duesTask: null };
    const c = input.charge;
    const ref: ChargeRef =
      c.kind === "fee"
        ? { kind: c.kind, id: c.feeId }
        : { kind: c.kind, id: c.termId };
    await refuseFutureDate(tx, input.paidOn);
    await refuseOverpaying(tx, who, ref, input.amount);
    await tx.insert(duesPayments).values({
      id,
      memberId: who.id,
      cents: input.amount,
      paidOn: input.paidOn,
      note: input.note || null,
      recordedByMemberId: actor.memberId,
      duesTermId: c.kind === "dues" ? c.termId : null,
      feeId: c.kind === "fee" ? c.feeId : null,
      lateFeeTermId: c.kind === "late-fee" ? c.termId : null,
    });
    const duesTask = await syncDuesTask(
      tx,
      actor,
      who.id,
      c.kind === "dues" ? c.termId : null,
    );
    return { id, name: who.name, created: true, duesTask };
  },
  audit: (_input, r) =>
    r.created
      ? {
          summary: "Recorded a payment",
          recordType: "payment",
          recordId: r.id,
          recordName: r.name,
        }
      : null,
});

/** Changes a recorded payment's amount, date or note; it keeps its charge. */
export const editPayment = defineAction({
  name: "dues.edit-payment",
  input: z.object({
    paymentId: z.uuid(),
    amount,
    paidOn: date(FUTURE_ERROR),
    note,
  }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const [payment] = await tx
      .select({
        memberId: duesPayments.memberId,
        duesTermId: duesPayments.duesTermId,
        feeId: duesPayments.feeId,
        lateFeeTermId: duesPayments.lateFeeTermId,
      })
      .from(duesPayments)
      .where(eq(duesPayments.id, input.paymentId));
    if (!payment) throw new NotFound("That payment");
    const who = await lockMember(tx, payment.memberId);
    await refuseFutureDate(tx, input.paidOn);
    await refuseOverpaying(
      tx,
      who,
      chargeOf(payment),
      input.amount,
      input.paymentId,
    );
    await tx
      .update(duesPayments)
      .set({
        cents: input.amount,
        paidOn: input.paidOn,
        note: input.note || null,
      })
      .where(eq(duesPayments.id, input.paymentId));
    const duesTask = await syncDuesTask(tx, actor, who.id, payment.duesTermId);
    return { id: input.paymentId, name: who.name, duesTask };
  },
  audit: (_input, r) => ({
    summary: "Changed a payment",
    recordType: "payment",
    recordId: r.id,
    recordName: r.name,
  }),
});

/** Takes a recorded payment off; the member owes that much more. */
export const removePayment = defineAction({
  name: "dues.remove-payment",
  input: z.object({ paymentId: z.uuid() }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const mine = eq(duesPayments.id, input.paymentId);
    const [payment] = await tx
      .select({
        memberId: duesPayments.memberId,
        duesTermId: duesPayments.duesTermId,
      })
      .from(duesPayments)
      .where(mine);
    if (!payment) throw new NotFound("That payment");
    // Held first, so a change to their status can't count it while it goes.
    await lockMembers(tx, [payment.memberId]);
    const gone = await tx
      .delete(duesPayments)
      .where(mine)
      .returning({ id: duesPayments.id });
    if (!gone.length) throw new NotFound("That payment");
    const who = (await loadMemberNames(tx, [payment.memberId])).get(
      payment.memberId,
    );
    const duesTask = await syncDuesTask(
      tx,
      actor,
      payment.memberId,
      payment.duesTermId,
    );
    return { id: input.paymentId, name: who?.name ?? "", duesTask };
  },
  audit: (_input, r) => ({
    summary: "Removed a payment",
    recordType: "payment",
    recordId: r.id,
    recordName: r.name,
  }),
});

/** A one-off fee for one or more members, in the term it's added in. */
export const addFee = defineAction({
  name: "dues.add-fee",
  input: z.object({
    // The form's idempotency key, so a double submit adds one fee.
    id: z.uuid().optional(),
    name: z.string().trim().min(1, NAME_ERROR).max(80),
    amount,
    dueOn: date(DUE_DATE_ERROR).optional(),
    memberIds: z.array(z.uuid()).min(1, MEMBERS_ERROR).max(1000),
  }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    const id = input.id ?? crypto.randomUUID();
    const [done] = await tx
      .select({ id: fees.id })
      .from(fees)
      .where(eq(fees.id, id));
    if (done) return { id, name: input.name, created: false };
    const term = await termForToday(tx);
    if (!term) throw new InvalidInput("", NO_TERM_ERROR);
    const memberIds = [...new Set(input.memberIds)];
    const found = await tx
      .select({ id: members.id })
      .from(members)
      .where(inArray(members.id, memberIds));
    if (found.length !== memberIds.length) throw new NotFound("That member");
    const [gone] = await deletedAmong(tx, memberIds);
    if (gone) throw new InvalidInput("", nothingNew(gone.name));
    await tx.insert(fees).values({
      id,
      termId: term.id,
      name: input.name,
      dueOn: input.dueOn ?? null,
    });
    await tx.insert(memberFees).values(
      memberIds.map((memberId) => ({
        feeId: id,
        memberId,
        cents: input.amount,
      })),
    );
    await syncDuesTasks(tx, memberIds);
    return { id, name: input.name, created: true };
  },
  audit: (_input, r) =>
    r.created
      ? {
          summary: "Added a fee",
          recordType: "fee",
          recordId: r.id,
          recordName: r.name,
        }
      : null,
});

/**
 * Changes a fee: for one member, only what they owe; for everyone who has it,
 * its name, amount and due date.
 */
export const editFee = defineAction({
  name: "dues.edit-fee",
  input: z.object({
    feeId: z.uuid(),
    memberId: z.uuid().optional(),
    name: z.string().trim().min(1, NAME_ERROR).max(80),
    amount,
    dueOn: date(DUE_DATE_ERROR).optional(),
  }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    const [fee] = await tx
      .select({ id: fees.id, name: fees.name })
      .from(fees)
      .where(eq(fees.id, input.feeId))
      .for("update");
    if (!fee) throw new NotFound("That fee");
    const cents = input.amount;
    if (input.memberId) {
      const refuseCredit = await creditCheck(tx, [input.memberId]);
      const [gone] = await deletedAmong(tx, [input.memberId]);
      if (gone) {
        const [owed] = await tx
          .select({ cents: memberFees.cents })
          .from(memberFees)
          .where(
            and(
              eq(memberFees.feeId, fee.id),
              eq(memberFees.memberId, input.memberId),
            ),
          );
        if (owed && cents > owed.cents) {
          throw new InvalidInput("amount", noHigher(gone.name, owed.cents));
        }
      }
      const [row] = await tx
        .update(memberFees)
        .set({ cents })
        .where(
          and(
            eq(memberFees.feeId, fee.id),
            eq(memberFees.memberId, input.memberId),
          ),
        )
        .returning({ memberId: memberFees.memberId });
      if (!row) throw new NotFound("That fee");
      await refuseCredit();
      await syncDuesTasks(tx, [input.memberId]);
      return fee;
    }
    const owing = await feeMembers(tx, fee.id);
    const refuseCredit = await creditCheck(tx, owing);
    await tx
      .update(fees)
      .set({ name: input.name, dueOn: input.dueOn ?? null })
      .where(eq(fees.id, fee.id));
    // It goes down for everyone who has it, and up for all but those whose
    // account is deleted.
    const gone = (await deletedAmong(tx, owing)).map((m) => m.id);
    await tx
      .update(memberFees)
      .set({ cents })
      .where(
        and(
          eq(memberFees.feeId, fee.id),
          or(
            gt(memberFees.cents, cents),
            notInArray(memberFees.memberId, gone),
          ),
        ),
      );
    await refuseCredit();
    await syncDuesTasks(tx, owing);
    return { id: fee.id, name: input.name };
  },
  audit: (_input, fee) => ({
    summary: "Changed a fee",
    recordType: "fee",
    recordId: fee.id,
    recordName: fee.name,
  }),
});

/** Everyone who has a fee. */
async function feeMembers(tx: Database, feeId: string): Promise<string[]> {
  const rows = await tx
    .select({ memberId: memberFees.memberId })
    .from(memberFees)
    .where(eq(memberFees.feeId, feeId));
  return rows.map((r) => r.memberId);
}

/** Takes a fee off one member, or off everyone who has it. */
export const removeFee = defineAction({
  name: "dues.remove-fee",
  input: z.object({ feeId: z.uuid(), memberId: z.uuid().optional() }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    const [fee] = await tx
      .select({ id: fees.id, name: fees.name })
      .from(fees)
      .where(eq(fees.id, input.feeId))
      .for("update");
    if (!fee) throw new NotFound("That fee");
    const refuseCredit = await creditCheck(
      tx,
      input.memberId ? [input.memberId] : await feeMembers(tx, fee.id),
    );
    // Payments for the fee hold it, so it isn't taken off under them.
    const [paid] = await tx
      .select({
        memberId: duesPayments.memberId,
        cents: sql<number>`sum(${duesPayments.cents})::int`,
      })
      .from(duesPayments)
      .where(
        and(
          eq(duesPayments.feeId, fee.id),
          input.memberId
            ? eq(duesPayments.memberId, input.memberId)
            : undefined,
        ),
      )
      .groupBy(duesPayments.memberId)
      .orderBy(duesPayments.memberId)
      .limit(1);
    if (paid) {
      const name = (await loadMemberNames(tx, [paid.memberId])).get(
        paid.memberId,
      )!;
      throw new InvalidInput("", paidToward(name, paid.cents));
    }
    const removed = await tx
      .delete(memberFees)
      .where(
        and(
          eq(memberFees.feeId, fee.id),
          input.memberId ? eq(memberFees.memberId, input.memberId) : undefined,
        ),
      )
      .returning({ memberId: memberFees.memberId });
    if (input.memberId && !removed.length) throw new NotFound("That fee");
    await refuseCredit();
    await syncDuesTasks(
      tx,
      removed.map((m) => m.memberId),
    );
    // A fee nobody owes any more is gone from the Dues and fees tab too.
    const [left] = await tx
      .select({ memberId: memberFees.memberId })
      .from(memberFees)
      .where(eq(memberFees.feeId, fee.id))
      .limit(1);
    if (!left) await tx.delete(fees).where(eq(fees.id, fee.id));
    return fee;
  },
  audit: (_input, fee) => ({
    summary: "Removed a fee",
    recordType: "fee",
    recordId: fee.id,
    recordName: fee.name,
  }),
});

const NOTE_ERROR = "Add a note saying why.";

/** A money field where 0.00 is allowed: dues changed to nothing. */
const amountOrZero = z
  .string()
  .max(30)
  .transform((typed, ctx) => {
    const cents = readMoney(typed, { allowZero: true });
    if (typeof cents === "number") return cents;
    ctx.addIssue({ code: "custom", message: cents.error });
    return z.NEVER;
  });

/** The member's dues charge for a term, or not found when they have none. */
async function duesFor(tx: Database, memberId: string, termId: string) {
  const account = (await loadAccounts(tx, [memberId])).get(memberId)!;
  const dues = account.charges.find(
    (c) => c.kind === "dues" && c.termId === termId,
  );
  if (!dues || dues.usualCents === null) throw new NotFound("Those dues");
  return { ...dues, usualCents: dues.usualCents };
}

/**
 * Lowers one member's dues for a term, with a note only money officers see:
 * no more than their account type pays, and no less than they've paid toward
 * them. Their own amount stays when the account type's dues change later.
 */
export const changeDues = defineAction({
  name: "dues.change",
  input: z.object({
    memberId: z.uuid(),
    termId: z.uuid(),
    amount: amountOrZero,
    note: z.string().trim().min(1, NOTE_ERROR).max(500),
  }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const who = await lockMember(tx, input.memberId);
    const dues = await duesFor(tx, who.id, input.termId);
    const [gone] = await deletedAmong(tx, [who.id]);
    if (gone && input.amount > dues.amountCents) {
      throw new InvalidInput("amount", noHigher(gone.name, dues.amountCents));
    }
    if (input.amount > dues.usualCents) {
      throw new InvalidInput(
        "amount",
        `Enter up to ${money(dues.usualCents)}, what ${dues.accountType} pay.`,
      );
    }
    if (input.amount < dues.paidCents) {
      throw new InvalidInput(
        "amount",
        `${who.firstName} has paid ${money(dues.paidCents)} toward these dues. Enter ${money(dues.paidCents)} or more.`,
      );
    }
    // The account type's own amount is no change: it puts the dues back,
    // rather than keeping a change that would never show.
    if (input.amount === dues.usualCents) {
      // What holds a deleted account's dues where they are stays.
      if (gone) return { who, result: "unchanged", duesTask: null } as const;
      const removed = await tx
        .delete(memberDues)
        .where(
          and(
            eq(memberDues.memberId, who.id),
            eq(memberDues.termId, input.termId),
          ),
        )
        .returning({ cents: memberDues.cents });
      const duesTask = await syncDuesTask(tx, actor, who.id, input.termId);
      return {
        who,
        result: removed.length ? "put-back" : "unchanged",
        duesTask,
      } as const;
    }
    const change = {
      cents: input.amount,
      note: input.note,
      changedByMemberId: actor.memberId,
      changedAt: now(),
    };
    const refuseCredit = await creditCheck(tx, [who.id]);
    await tx
      .insert(memberDues)
      .values({ memberId: who.id, termId: input.termId, ...change })
      .onConflictDoUpdate({
        target: [memberDues.memberId, memberDues.termId],
        set: change,
      });
    await refuseCredit();
    const duesTask = await syncDuesTask(tx, actor, who.id, input.termId);
    return { who, result: "changed", duesTask } as const;
  },
  audit: (_input, { who, result }) =>
    result === "unchanged"
      ? null
      : {
          summary:
            result === "put-back"
              ? "Put a member's dues back"
              : "Changed a member's dues",
          recordType: "member",
          recordId: who.id,
          recordName: who.name,
        },
});

/** Puts a member's changed dues back to what their account type pays. */
export const putBackDues = defineAction({
  name: "dues.put-back",
  input: z.object({ memberId: z.uuid(), termId: z.uuid() }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const who = await lockMember(tx, input.memberId);
    const [gone] = await deletedAmong(tx, [who.id]);
    if (gone) throw new InvalidInput("", nothingNew(gone.name));
    const [removed] = await tx
      .delete(memberDues)
      .where(
        and(
          eq(memberDues.memberId, who.id),
          eq(memberDues.termId, input.termId),
        ),
      )
      .returning({ cents: memberDues.cents });
    if (!removed) throw new NotFound("Those changed dues");
    const duesTask = await syncDuesTask(tx, actor, who.id, input.termId);
    return { ...who, duesTask };
  },
  audit: (_input, who) => ({
    summary: "Put a member's dues back",
    recordType: "member",
    recordId: who.id,
    recordName: who.name,
  }),
});

// Placeholder copy, not yet worded by the designer.
const GRACE_ERROR = "Enter a number of days from 0 to 365, like 7.";

/**
 * Turns automatic late fees on or off, with their amount and grace period.
 * Turning them on starts the clock for "never back in time": a term whose
 * grace period has already ended gets no late fees. Turned off, the late fees
 * already added stay.
 */
export const setLateFees = defineAction({
  name: "dues.set-late-fees",
  input: z.object({
    enabled: z.boolean(),
    amount: z.string().max(30).optional(),
    graceDays: z.number().optional(),
  }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }) => {
    const [saved] = await tx.select().from(lateFeeSettings).for("update");
    if (!input.enabled) {
      if (!saved?.enabled) return { changed: false, enabled: false };
      await tx.update(lateFeeSettings).set({ enabled: false });
      return { changed: true, enabled: false };
    }
    const cents = readMoney(input.amount ?? "");
    if (typeof cents === "object")
      throw new InvalidInput("amount", cents.error);
    const grace = input.graceDays;
    if (
      grace === undefined ||
      !Number.isInteger(grace) ||
      grace < 0 ||
      grace > 365
    ) {
      throw new InvalidInput("graceDays", GRACE_ERROR);
    }
    // Turning them on (again) sets which dues they cover; changing the
    // amount or grace while they're on doesn't.
    const today = chapterToday((await getChapterSettings(tx)).timeZone);
    const values = {
      enabled: true,
      cents,
      graceDays: grace,
      firstDueOn:
        saved?.enabled && saved.firstDueOn
          ? saved.firstDueOn
          : addDays(today, -grace),
    };
    await tx
      .insert(lateFeeSettings)
      .values({ id: true, ...values })
      .onConflictDoUpdate({ target: lateFeeSettings.id, set: values });
    return { changed: true, enabled: true };
  },
  audit: (_input, r) =>
    r.changed
      ? {
          summary: r.enabled
            ? "Turned on or changed late fees"
            : "Turned off late fees",
          recordType: "late-fees",
          recordId: "late-fees",
          recordName: "Late fees",
        }
      : null,
});

/** What Who owes what's search and Filter panel hold, for the file and Copy emails. */
export const owesFilters = z.object({
  search: z
    .string()
    .max(200, "Use 200 characters or fewer in the search.")
    .optional(),
  accountTypeId: z.uuid().optional(),
  overdueOnly: z.boolean().optional(),
  show: z.enum(OWES_SHOWS).optional(),
});

/**
 * The Who owes what report: every member who owes, with each charge and the
 * payments toward it, and the dues a money officer changed with the reason.
 */
export const viewWhoOwes = defineRead({
  input: z.object({ termId: z.uuid() }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ db, actor, input }) =>
    whoOwesReport(db, await loadAccess(db, actor.memberId), input.termId),
});

/**
 * Who owes what as a CSV file: the members the screen shows, with its search
 * and filters applied. The private note on changed dues isn't in it, since a
 * file gets forwarded. Downloading is its own permission on top of managing
 * dues and fees, and every download is in the audit log (without what it
 * holds).
 */
export const downloadWhoOwes = defineAction({
  name: "money.download-who-owes",
  input: z.object({ termId: z.uuid(), filters: owesFilters.optional() }),
  permission: "download-csvs",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const access = await loadAccess(tx, actor.memberId);
    if (!can(access, PERMISSION)) throw new Forbidden();
    const [term] = await tx
      .select({ name: terms.name })
      .from(terms)
      .where(eq(terms.id, input.termId));
    if (!term) throw new NotFound("That term");
    const filters = input.filters ?? {};
    const [rows, onlyTerm, storeOn] = await Promise.all([
      whoOwesReport(tx, access, input.termId, {
        paidUp: (filters.show ?? "owe") !== "owe",
      }),
      isEarlierTerm(tx, input.termId),
      isOn(tx, "store", access),
    ]);
    // An order isn't from any term, so an earlier term's file has none.
    const store = storeOn && !onlyTerm;
    return {
      fileName: `who-owes-${termSlug(term.name)}.csv`,
      csv: toCsv([
        [
          "Member",
          "Account type",
          "Owes",
          "Next due",
          "Dues",
          "Fees",
          "Late fees",
          ...(store ? ["Store"] : []),
          "Payments",
          "Changed dues",
        ],
        ...filterOwes(rows, filters).map((r) => [
          r.name,
          r.accountType ?? "",
          moneyText(r.owedCents),
          r.nextDue ?? "",
          moneyText(r.duesCents),
          moneyText(r.feesCents),
          moneyText(r.lateFeesCents),
          ...(store ? [moneyText(r.storeCents)] : []),
          r.charges
            .flatMap((c) =>
              c.payments.map(
                (p) => `${c.name}: ${moneyText(p.amountCents)} (${p.paidOn})`,
              ),
            )
            .join("; "),
          r.changes.some((c) => c.termId === input.termId) ? "Yes" : "",
        ]),
      ]),
    };
  },
  audit: () => ({
    summary: "Downloaded the who owes what report",
    recordType: "report",
    recordId: "who-owes",
    recordName: "Who owes what",
  }),
});
