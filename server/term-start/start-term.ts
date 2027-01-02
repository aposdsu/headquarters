import { termStarts, terms } from "../db/schema.ts";
import type { Database } from "../db/index.ts";
import { lockLastAdminCheck } from "../actions/define.ts";
import {
  rememberTerm,
  switchedOn,
  termToCopy,
  waitingToStart,
} from "../term-source.ts";
import { and, eq, ne } from "drizzle-orm";
import { now } from "../clock.ts";
import { followAccountTypes } from "../dues-tasks.ts";
import { recordAudit } from "../audit-record.ts";
import { HQ } from "../audit-kinds.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { getWaitlistSettings } from "../waitlist.ts";
import { tellStartedUnreviewed } from "../notifications/new-term.ts";
import { type Because, isDue, timeStart } from "./term-timing.ts";
import { canCopy, whyAlone } from "./copy-eligibility.ts";
import { loadChoices } from "./carry-choices.ts";
import { carryStatuses, countStatuses } from "./carry-statuses.ts";
import { plural } from "../../lib/counted-words.ts";
import { carryRequirements } from "./carry-requirements.ts";
import { carryGrants, carryHolders } from "./carry-holders.ts";

/**
 * Whether someone reviewed what carries over from this term. A review saved
 * while another was the one to copy listed other officers, so it doesn't count,
 * even once that term is deleted and this column is blank.
 */
export const isReviewed = (
  start: Pick<
    typeof termStarts.$inferSelect,
    "reviewedAt" | "reviewedFromTermId"
  >,
  fromId: string | null | undefined,
): boolean =>
  start.reviewedAt !== null && start.reviewedFromTermId === (fromId ?? null);

/**
 * Starts a term, once, if its night has come or someone made it current:
 * carries last term's records over and marks it current. Its dates are read
 * once its row is held, since they can move while this waits.
 * Run it in a transaction, so a failure leaves nothing behind. Its row is held
 * from the start, so a second start at the same moment waits, then finds it
 * done. Locks go in the usual order: the change of terms, the term's rows, then
 * members.
 */
export async function startTerm(
  tx: Database,
  termId: string,
  because: Because,
  byMemberId: string | null,
): Promise<void> {
  await lockLastAdminCheck(tx);
  // Turned off, or a term settled, since this was found to be due.
  if (!(await switchedOn(tx))) return;
  const [term] = await tx
    .select()
    .from(terms)
    .where(eq(terms.id, termId))
    .for("update");
  const [start] = await tx
    .select()
    .from(termStarts)
    .where(and(eq(termStarts.termId, termId), waitingToStart))
    .for("update");
  if (!term || !start) return;
  if (because !== "made-current" && !(await isDue(tx, term))) return;
  await rememberTerm(tx);
  const from = await termToCopy(tx);
  if (!canCopy(termId, from)) {
    // Until its night comes, another term can still run before it.
    if (!(await isDue(tx, term))) return;
    await tx
      .update(termStarts)
      .set({ leftAloneBecause: whyAlone(termId, from) })
      .where(eq(termStarts.termId, termId));
    return timeStart(tx, termId, null);
  }

  const choices = await loadChoices(tx, termId);
  const gotStatus = await carryStatuses(tx, term, from);
  const audit = [
    {
      action: "terms.start",
      summary: `Started ${term.name} with ${plural(gotStatus.length, "member's status", "members' statuses")} from ${from.name}`,
      recordType: "term",
      recordId: term.id,
      recordName: term.name,
    },
    ...(start.requirementsCarriedAt
      ? []
      : await carryRequirements(tx, term, from, choices)),
    ...(await carryHolders(tx, term, from, choices)),
    ...(await carryGrants(tx, term, from, choices)),
  ];
  await tx
    .update(terms)
    .set({ isCurrent: false })
    .where(and(eq(terms.isCurrent, true), ne(terms.id, termId)));
  await tx.update(terms).set({ isCurrent: true }).where(eq(terms.id, termId));
  const at = now();
  await tx
    .update(termStarts)
    .set({
      fromTermId: from.id,
      carriedAt: at,
      carriedByMemberId: byMemberId,
      carriedBecause: because,
      statusesAtStart: await countStatuses(tx, term),
      ...(!start.requirementsCarriedAt && {
        requirementsCarriedAt: at,
        requirementsCarriedByMemberId: byMemberId,
      }),
    })
    .where(eq(termStarts.termId, termId));
  // Today may be its last day, and the next daily check too late.
  await rememberTerm(tx);
  await timeStart(tx, termId, null);
  await followAccountTypes(tx, gotStatus);
  for (const entry of audit) await recordAudit(tx, HQ, entry, at);
  if (!isReviewed(start, from.id)) {
    const { timeZone } = await getChapterSettings(tx);
    const { waking } = await getWaitlistSettings(tx);
    await tellStartedUnreviewed(tx, term, byMemberId, { waking, timeZone });
  }
}
