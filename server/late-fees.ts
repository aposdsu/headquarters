import { and, eq, isNull } from "drizzle-orm";
import { money } from "../lib/money.ts";
import { addDays } from "../lib/term-dates.ts";
import { recordAudit } from "./audit-record.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import {
  duesTerms,
  lateFees,
  lateFeeSettings,
  memberAccountTypes,
  members,
  terms,
} from "./db/schema.ts";
import { loadAccounts } from "./dues.ts";
import { syncDuesTasks } from "./tasks.ts";
import { deliverSoon, queuedWorkIn } from "./jobs/outbox.ts";
import { loadMemberNames } from "./members/name.ts";
import { sendNotifications } from "./notifications/send.ts";

// Automatic late fees: off to start. Once a money officer turns them on, the
// daily sweep adds one late fee to each member who still owes a term's dues
// on the day after the grace period ends. Never more than one per member per
// term's dues, never for one-off fees or store orders, and never back in
// time: a term whose grace period had already ended when they were turned on
// gets none.

export type LateFeeSettings = {
  enabled: boolean;
  cents: number;
  graceDays: number;
  /** The first due date they cover; null while they were never turned on. */
  firstDueOn: string | null;
};

/** The settings, or the starting ones (off, a 7-day grace) while none are saved. */
export async function getLateFeeSettings(
  db: Database,
): Promise<LateFeeSettings & { saved: boolean }> {
  const [row] = await db.select().from(lateFeeSettings);
  if (!row) {
    return {
      enabled: false,
      cents: 0,
      graceDays: 7,
      firstDueOn: null,
      saved: false,
    };
  }
  return { ...row, saved: true };
}

/** The settings as screens and tests read them: off, or the amount and grace. */
export async function getLateFees(db: Database): Promise<{
  enabled: boolean;
  amountCents: number | null;
  graceDays: number | null;
}> {
  const s = await getLateFeeSettings(db);
  return {
    enabled: s.enabled,
    amountCents: s.saved ? s.cents : null,
    graceDays: s.saved ? s.graceDays : null,
  };
}

/** The last day of the grace period, and the day the fee is added (the day after). */
export function lateFeeDays(dueOn: string, graceDays: number) {
  const graceEnds = addDays(dueOn, graceDays);
  return { graceEnds, feeOn: addDays(graceEnds, 1) };
}

/**
 * Adds the late fees due today: for each term whose fee day has come, one
 * to every member who still owes its dues. Safe to run again: a member who
 * already has the term's late fee gets no second one. Returns how many it added.
 */
export async function addLateFees(db: Database): Promise<number> {
  const settings = await getLateFeeSettings(db);
  const { enabled, firstDueOn } = settings;
  if (!enabled || !firstDueOn) return 0;
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const due = await db
    .select({
      termId: duesTerms.termId,
      dueOn: duesTerms.dueOn,
      name: terms.name,
    })
    .from(duesTerms)
    .innerJoin(terms, eq(terms.id, duesTerms.termId));

  let added = 0;
  let queued = false;
  for (const term of due) {
    const { graceEnds, feeOn } = lateFeeDays(term.dueOn, settings.graceDays);
    if (feeOn > today || term.dueOn < firstDueOn) continue;
    added += await db.transaction(async (tx) => {
      // Members removed from the chapter keep their account types for
      // reports, but get no late fees.
      const holders = await tx
        .select({ memberId: memberAccountTypes.memberId })
        .from(memberAccountTypes)
        .innerJoin(members, eq(members.id, memberAccountTypes.memberId))
        .where(
          and(
            eq(memberAccountTypes.termId, term.termId),
            isNull(members.removedAt),
          ),
        );
      const accounts = await loadAccounts(
        tx,
        holders.map((h) => h.memberId),
      );
      const owing = [...accounts.values()].filter((a) =>
        a.charges.some(
          (c) =>
            c.kind === "dues" &&
            c.termId === term.termId &&
            c.paidCents < c.amountCents,
        ),
      );
      if (!owing.length) return 0;
      const rows = await tx
        .insert(lateFees)
        .values(
          owing.map((a) => ({
            memberId: a.memberId,
            termId: term.termId,
            cents: settings.cents,
            // Due the day it's added: never already overdue, even when the
            // grace period was shortened after it ended.
            dueOn: today,
            unpaidBy: graceEnds,
          })),
        )
        .onConflictDoNothing()
        .returning({ memberId: lateFees.memberId });
      // A new charge can take money paid without one, so the dues task follows.
      await syncDuesTasks(
        tx,
        rows.map((r) => r.memberId),
      );
      const names = await loadMemberNames(
        tx,
        rows.map((r) => r.memberId),
      );
      for (const { memberId } of rows) {
        await recordAudit(tx, "hq", {
          action: "dues.add-late-fee",
          summary: "Added a late fee",
          recordType: "member",
          recordId: memberId,
          recordName: names.get(memberId)?.name ?? "",
        });
      }
      await sendNotifications(
        tx,
        rows.map(({ memberId }) => ({
          key: `late-fee:${memberId}:${term.termId}`,
          memberId,
          category: "money",
          kind: "late-fee",
          icon: "wallet",
          text: [
            { text: "A " },
            { text: `${money(settings.cents)} late fee`, bold: true },
            { text: ` was added to ${term.name} dues.` },
          ],
          href: "/owe",
          email: { subject: "A late fee was added" },
        })),
      );
      queued ||= queuedWorkIn(tx);
      return rows.length;
    });
  }
  if (queued) await deliverSoon();
  return added;
}
