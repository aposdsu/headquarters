import { eq, isNotNull } from "drizzle-orm";
import { money } from "../lib/money.ts";
import type { Database } from "./db/index.ts";
import { duesTerms, memberAccountTypes, tasks, terms } from "./db/schema.ts";
import { duesOverpaid, loadAccounts } from "./dues.ts";
import { isOn } from "./features/check.ts";
import { lockMembers } from "./members/lock.ts";
import { loadMemberNames } from "./members/name.ts";
import { sendNotificationToMembers } from "./notifications/send.ts";
import { loadAccess } from "./permissions/check.ts";
import { holdersOf } from "./permissions/last-admin.ts";
import { timeTaskReminders } from "./task-reminders.ts";
import { closesOn, saveDuesTask, syncDuesTasks, taskToday } from "./tasks.ts";

// Keeping each term's dues task in step with what members owe when something
// outside Money changes it: a member's account type, or what a type builds on.

/** Saves a term's dues task and times its reminder. */
export async function keepDuesTask(
  tx: Database,
  term: { id: string; name: string },
  dueOn: string,
): Promise<void> {
  const id = await saveDuesTask(tx, term, dueOn);
  if (id) await timeTaskReminders(tx, { id, dueOn, how: "dues" });
}

/**
 * Brings these members' dues tasks in step after their account type changed,
 * and tells money officers who it leaves having paid more than they owe. The
 * caller holds the members' rows from before its change, so a payment recorded
 * at the same moment is either counted here or checked against the change.
 */
export async function followAccountTypes(
  tx: Database,
  memberIds: readonly string[],
): Promise<void> {
  await syncDuesTasks(tx, memberIds);
  await tellOverpaid(tx, memberIds);
}

/**
 * Makes a change to what an account type builds on, then brings the dues tasks
 * in step with it. Who each task is for can change too: a type starts or stops
 * paying dues with the type it builds on. A closed task stays as it is.
 */
export async function followBuildsOn<T>(
  tx: Database,
  change: () => Promise<T>,
): Promise<T> {
  const memberIds = await holdDuesMembers(tx);
  const result = await change();
  const today = await taskToday(tx);
  for (const term of await termsWithDues(tx)) {
    if (today > closesOn(term.dueOn, term.endsOn)) continue;
    await keepDuesTask(tx, term, term.dueOn);
  }
  await tellOverpaid(tx, memberIds);
  return result;
}

/**
 * Adds the dues task to each term whose dues were set before HQ added one by
 * itself, past terms included, and brings the open ones in step with what
 * members have paid. Safe to run again: it changes only what's out of step.
 */
export async function catchUpDuesTasks(db: Database): Promise<void> {
  await db.transaction(async (tx) => {
    const memberIds = await holdDuesMembers(tx);
    const made = await tx
      .select({ termId: tasks.duesTermId })
      .from(tasks)
      .where(isNotNull(tasks.duesTermId));
    const have = new Set(made.map((t) => t.termId));
    for (const term of await termsWithDues(tx)) {
      if (!have.has(term.id)) await keepDuesTask(tx, term, term.dueOn);
    }
    await syncDuesTasks(tx, memberIds);
  });
}

const termsWithDues = (db: Database) =>
  db
    .select({
      id: terms.id,
      name: terms.name,
      endsOn: terms.endsOn,
      dueOn: duesTerms.dueOn,
    })
    .from(duesTerms)
    .innerJoin(terms, eq(terms.id, duesTerms.termId));

/** Holds the row of every member with an account type in a term with dues. */
async function holdDuesMembers(tx: Database): Promise<string[]> {
  const holders = await tx
    .selectDistinct({ memberId: memberAccountTypes.memberId })
    .from(memberAccountTypes)
    .innerJoin(duesTerms, eq(duesTerms.termId, memberAccountTypes.termId));
  const memberIds = holders.map((h) => h.memberId);
  await lockMembers(tx, memberIds);
  return memberIds;
}

/** Tells money officers, once per member and term, who has paid more than they owe. */
async function tellOverpaid(tx: Database, memberIds: readonly string[]) {
  const accounts = await loadAccounts(tx, memberIds);
  const over = [...accounts.values()].flatMap((a) =>
    duesOverpaid(a).map((o) => ({ ...o, memberId: a.memberId })),
  );
  if (!over.length) return;
  const officers: string[] = [];
  for (const id of await holdersOf(tx, "manage-dues-and-fees")) {
    if (await isOn(tx, "dues", await loadAccess(tx, id))) officers.push(id);
  }
  const names = await loadMemberNames(
    tx,
    over.map((o) => o.memberId),
  );
  for (const o of over) {
    const { name } = names.get(o.memberId)!;
    await sendNotificationToMembers(tx, officers, {
      key: `paid-more-than-owed:${o.memberId}:${o.termId}`,
      category: "money",
      kind: "paid-more-than-owed",
      icon: "wallet",
      text: [
        { text: name, bold: true },
        {
          text: ` has paid ${money(o.cents)} more toward ${o.name} than they owe.`,
        },
      ],
      href: `/money/members/${o.memberId}`,
      email: { subject: `${name} paid more than they owe` },
    });
  }
}
