import type { Database } from "../db/index.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday, formatChapterTime } from "../chapter-time.ts";
import {
  memberAccountTypes,
  positionHolders,
  termStarts,
  terms,
} from "../db/schema.ts";
import { and, asc, eq, isNull, lt, sql } from "drizzle-orm";
import {
  rememberTerm,
  switchedOn,
  termToCopy,
  waitingToStart,
} from "../term-source.ts";
import { differenceInCalendarDays, parseISO } from "date-fns";
import { InvalidInput, lockLastAdminCheck } from "../actions/define.ts";
import { now } from "../clock.ts";
import { termIncludingToday } from "../terms.ts";
import {
  type LeftAlone,
  type NothingToCopy,
  canCopy,
} from "./copy-eligibility.ts";
import { isReviewed, startTerm } from "./start-term.ts";
import { type Because, isDue, nightBefore, timeStart } from "./term-timing.ts";
import { carryRequirementsEarly } from "./carry-requirements.ts";

/** A term this close starts unticked, unless someone has reviewed it. */
const DAYS_SOON = 7;

/** A term that isn't over and that HQ hasn't started, as the switch goes on. */
export type SwitchOnTerm = {
  id: string;
  name: string;
  startsOn: string;
  /** The term it carries over, as the terms are now. */
  from: string | null;
  /** Whoever turns the switch on chooses, or it's settled. */
  what: "choose" | "carry" | "leave";
  /** Why it's left alone. */
  because: LeftAlone | null;
  /**
   * Why there's nothing to carry over so far. It isn't left alone for that: HQ
   * looks again the evening before it starts.
   */
  nothingYet: NothingToCopy | null;
  /** The day it was settled, or null when turning the switch on settles it. */
  settledOn: string | null;
  /** How a choice starts out. */
  ticked: boolean;
  daysAway: number;
  /** How many people are named in it already, and have a status in it. */
  people: number;
  statuses: number;
};

/**
 * What HQ does with the terms there are, soonest first, for the question asked
 * before the switch goes on for everyone. The first time, whoever turns it on
 * chooses for each one still ahead. After that a term added while it was off
 * is carried over like any other.
 */
export async function termsAtSwitchOn(db: Database): Promise<SwitchOnTerm[]> {
  const { timeZone } = await getChapterSettings(db);
  const today = chapterToday(timeZone);
  const all = await db
    .select({
      term: terms,
      start: termStarts,
      people: sql<number>`(select count(distinct ${positionHolders.memberId})::int from ${positionHolders} where ${positionHolders.termId} = ${terms.id})`,
      statuses: db.$count(
        memberAccountTypes,
        eq(memberAccountTypes.termId, terms.id),
      ),
    })
    .from(terms)
    .leftJoin(termStarts, eq(termStarts.termId, terms.id))
    .orderBy(asc(terms.startsOn));
  const settledBefore = all.some(({ start }) => start?.settledAt);
  const copied = await termToCopy(db);
  const last = copied === "deleted" ? undefined : copied;
  return all.flatMap(({ term, start, people, statuses }, i): SwitchOnTerm[] => {
    if (start?.carriedAt || term.endsOn < today) return [];
    const daysAway = differenceInCalendarDays(
      parseISO(term.startsOn),
      parseISO(today),
    );
    const settledAt = start?.settledAt ?? null;
    // One still ahead runs before this one does.
    const ahead = all[i - 1]?.term;
    const next = !ahead || ahead.startsOn <= today;
    const because = ((): LeftAlone | null => {
      if (start?.leftAloneBecause) return start.leftAloneBecause;
      const ran = last?.id === term.id;
      if (settledAt) return daysAway <= 0 || ran ? "began-while-off" : null;
      if (daysAway <= 0 || term.isCurrent) return "under-way";
      return ran ? "began-while-off" : null;
    })();
    // Another can still be set up and begin before this one's night.
    const none = copied === "deleted" && i > 0 ? "source-deleted" : "first";
    const nothingYet = because || !next || last ? null : none;
    return [
      {
        id: term.id,
        name: term.name,
        startsOn: term.startsOn,
        from:
          (ahead && ahead.startsOn > today ? ahead.name : last?.name) ?? null,
        what: because ? "leave" : settledBefore ? "carry" : "choose",
        because,
        nothingYet,
        settledOn:
          settledAt && formatChapterTime(settledAt, timeZone, "yyyy-MM-dd"),
        ticked:
          daysAway > DAYS_SOON || (!!start && isReviewed(start, last?.id)),
        daysAway,
        people,
        statuses: Number(statuses),
      },
    ];
  });
}

/**
 * Settles, once and for good, which terms HQ carries over and which it leaves
 * alone, as the switch goes on for everyone. `chosen` has to answer for every
 * term with a choice and no other: if they've changed since it was asked,
 * nothing is saved. Answers the names, for the record of changes. Run it in the
 * transaction that turns the switch on, after that: a term that began while it
 * was off is then settled before anything can start it.
 */
export async function settleTermsAtSwitchOn(
  tx: Database,
  chosen: {
    carry: string[];
    leave: string[];
    firstDays?: Record<string, string>;
  } = { carry: [], leave: [] },
): Promise<{ carry: string[]; leave: string[] }> {
  await lockLastAdminCheck(tx);
  await rememberTerm(tx, { orLatest: true });
  const shown = await termsAtSwitchOn(tx);
  const choices = shown.filter((t) => t.what === "choose");
  const answered = [...chosen.carry, ...chosen.leave];
  // The question says when each one starts, and ticks them by it.
  const { firstDays } = chosen;
  const moved = firstDays && shown.some((t) => firstDays[t.id] !== t.startsOn);
  if (
    moved ||
    answered.length !== choices.length ||
    choices.some((t) => !answered.includes(t.id))
  ) {
    throw new InvalidInput(
      "terms",
      "The terms changed while you had this open, so nothing was saved.",
    );
  }
  const { timeZone } = await getChapterSettings(tx);
  const settle = async (termId: string, because: LeftAlone | null) => {
    await tx
      .insert(termStarts)
      .values({ termId, settledAt: now(), leftAloneBecause: because })
      .onConflictDoUpdate({
        target: termStarts.termId,
        set: {
          settledAt: sql`coalesce(${termStarts.settledAt}, excluded.settled_at)`,
          leftAloneBecause: because,
        },
      });
  };
  for (const term of shown) {
    const because = chosen.leave.includes(term.id) ? "chosen" : term.because;
    await settle(term.id, because);
    await timeStart(tx, term.id, because ? null : nightBefore(term, timeZone));
    // Its night may have come already, when its job found the switch off.
    if (!because) await startTerm(tx, term.id, "night-before", null);
  }
  // The ones that are over, in case new dates bring one back.
  const over = await tx
    .select({ id: terms.id })
    .from(terms)
    .leftJoin(termStarts, eq(termStarts.termId, terms.id))
    .where(
      and(
        lt(terms.endsOn, chapterToday(timeZone)),
        isNull(termStarts.carriedAt),
        isNull(termStarts.leftAloneBecause),
      ),
    );
  for (const { id } of over) await settle(id, "under-way");
  const named = (ids: string[]) =>
    choices.filter((t) => ids.includes(t.id)).map((t) => t.name);
  return { carry: named(chosen.carry), leave: named(chosen.leave) };
}

/**
 * Call after a term was added, given new dates or newly made current: times
 * its start, or starts it when it's due already.
 */
export async function afterTermChange(
  tx: Database,
  termId: string,
  because: Exclude<Because, "night-before">,
  byMemberId: string,
  /** They were told it starts as soon as it's saved, and said yes. */
  agreed = false,
): Promise<void> {
  if (!(await switchedOn(tx))) return;
  const { timeZone } = await getChapterSettings(tx);
  const today = chapterToday(timeZone);
  const [term] = await tx.select().from(terms).where(eq(terms.id, termId));
  if (because === "created") {
    const [earlier] = await tx
      .select({ id: terms.id })
      .from(terms)
      .where(lt(terms.startsOn, term.startsOn))
      .limit(1);
    // Nothing to carry over, or no use for it.
    const copied = await termToCopy(tx);
    const any = earlier || (copied && copied !== "deleted");
    if (!any || term.endsOn < today) return;
    await tx.insert(termStarts).values({ termId, settledAt: now() });
  }
  const [start] = await tx
    .select()
    .from(termStarts)
    .where(and(eq(termStarts.termId, termId), waitingToStart));
  if (!start || term.endsOn < today) return;
  if (because === "made-current") {
    const running = await termIncludingToday(tx);
    // Requirements follow the mark. The rest follows the dates, so it waits.
    if (running && running.id !== termId) {
      return carryRequirementsEarly(tx, term, byMemberId);
    }
  } else {
    await timeStart(tx, termId, nightBefore(term, timeZone));
    if (!(await isDue(tx, term))) return;
  }
  // It can't be undone, so a page that didn't ask is refused.
  if (!agreed && canCopy(termId, await termToCopy(tx))) {
    throw new InvalidInput(
      "starts",
      `${term.name} would start as soon as you save.`,
    );
  }
  await startTerm(tx, termId, because, byMemberId);
}
