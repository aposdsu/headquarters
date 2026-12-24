import { differenceInCalendarDays, parseISO } from "date-fns";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  like,
  lt,
  lte,
  ne,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { InvalidInput, lockLastAdminCheck } from "./actions/define.ts";
import { HQ } from "./audit-kinds.ts";
import { recordAudit } from "./audit-record.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import {
  chapterTimeOnDay,
  chapterToday,
  formatChapterTime,
} from "./chapter-time.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  accountTypes,
  grants,
  groups,
  memberAccountTypes,
  members,
  positionHolders,
  positions,
  positionTransitions,
  requirementTargets,
  requirementTerms,
  roles,
  scheduledJob,
  terms,
  termStartChoices,
  termStarts,
} from "./db/schema.ts";
import { followAccountTypes } from "./dues-tasks.ts";
import { getGraduationOrder } from "./graduation.ts";
import type { DailyTask } from "./jobs/handlers.ts";
import type { Carrying } from "./permissions/check.ts";
import { deliverSoon, queuedWorkIn, type Handlers } from "./jobs/outbox.ts";
import { getQStash } from "./jobs/qstash.ts";
import { timeJob } from "./jobs/schedule.ts";
import { lockMembers } from "./members/lock.ts";
import { memberName, memberNameColumns } from "./members/name.ts";
import { keepingAccessInStep } from "./messages/access.ts";
import { tellStartedUnreviewed } from "./notifications/new-term.ts";
import { loadPositionNames } from "./position-names.ts";
import {
  rememberTerm,
  switchedOn,
  termToCopy,
  waitingToStart,
} from "./term-source.ts";
import { termIncludingToday } from "./terms.ts";
import { getWaitlistSettings } from "./waitlist.ts";

// Starting a term. Statuses, positions, given roles and requirements are kept
// a term at a time, so a new term is empty and nobody could work on its first
// day. HQ carries them over from the term before it, once, just before
// midnight the night before.
//
// It only ever touches a term that was settled for it: one created while the
// switch is on for everyone, or one ahead when the switch went on, which
// whoever turned it on chose to carry over. One that had begun or was current
// then, or that they chose to leave, is left alone for good, whatever its
// dates, mark or holders become.

const KIND = "term-start";

export type Term = typeof terms.$inferSelect;
export type Because = NonNullable<
  (typeof termStarts.$inferSelect)["carriedBecause"]
>;

/** 11:45 pm on the day before its first day, in the chapter's time zone. */
const nightBefore = (term: Pick<Term, "startsOn">, timeZone: string) =>
  new Date(
    chapterTimeOnDay(term.startsOn, timeZone, 23, -1).getTime() + 45 * 60_000,
  );

// A job may be called a moment before its slot.
const EARLY_MS = 60 * 1000;

/** Its night has come, and it isn't over. */
async function isDue(db: Database, term: Term): Promise<boolean> {
  const { timeZone } = await getChapterSettings(db);
  return (
    nightBefore(term, timeZone).getTime() <= now().getTime() + EARLY_MS &&
    term.endsOn >= chapterToday(timeZone)
  );
}

export const inChapter = and(
  isNull(members.removedAt),
  isNull(members.deletedAt),
);

/** A term this close starts unticked, unless someone has reviewed it. */
const DAYS_SOON = 7;

export type LeftAlone = NonNullable<
  (typeof termStarts.$inferSelect)["leftAloneBecause"]
>;

/** Why there's no term to copy. */
export type NothingToCopy = Extract<LeftAlone, "first" | "source-deleted">;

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

/**
 * Times the term's job, or takes it away. Each night has its own, so one that
 * has run for another night isn't touched.
 */
async function timeStart(
  tx: Database,
  termId: string,
  due: Date | null,
  qstash = getQStash(),
) {
  const key = `${KIND}:${termId}:${due?.getTime()}`;
  await tx
    .delete(scheduledJob)
    .where(
      and(
        like(scheduledJob.key, `${KIND}:${termId}:%`),
        ne(scheduledJob.key, key),
        isNull(scheduledJob.queuedAt),
      ),
    );
  if (!due) return;
  await timeJob(tx, qstash, {
    key,
    kind: KIND,
    payload: { termId },
    timing: "deadline",
    due,
  });
}

/**
 * Moves the starts already booked, after the chapter's time zone changed. One
 * whose night has come there keeps its old time, and the daily check starts it
 * if that comes first.
 */
export async function moveTermStarts(tx: Database): Promise<void> {
  const { timeZone } = await getChapterSettings(tx);
  const booked = await tx
    .select({
      id: terms.id,
      startsOn: terms.startsOn,
      runAt: scheduledJob.runAt,
    })
    .from(terms)
    .innerJoin(
      scheduledJob,
      and(
        sql`${scheduledJob.key} like ${`${KIND}:`}::text || ${terms.id}::text || ':%'`,
        isNull(scheduledJob.queuedAt),
      ),
    );
  for (const term of booked) {
    const due = nightBefore(term, timeZone);
    if (due <= now() || due.getTime() === term.runAt.getTime()) continue;
    // Handed over once the change is committed (sweep-schedule.ts).
    await timeStart(tx, term.id, due, null);
  }
}

/**
 * Starts this term, or with none named, any that includes today and hasn't
 * started. Each one is checked again as it starts.
 */
async function startDue(db: Database, termId?: string): Promise<void> {
  if (!(await switchedOn(db))) return;
  const { timeZone } = await getChapterSettings(db);
  const today = chapterToday(timeZone);
  const waiting = await db
    .select({ id: terms.id })
    .from(termStarts)
    .innerJoin(terms, eq(terms.id, termStarts.termId))
    .where(
      and(
        waitingToStart,
        gte(terms.endsOn, today),
        termId ? eq(terms.id, termId) : lte(terms.startsOn, today),
      ),
    )
    .orderBy(asc(terms.startsOn));
  for (const { id } of waiting) {
    const queued = await db.transaction(async (tx) => {
      await keepingAccessInStep(tx, () =>
        startTerm(tx, id, "night-before", null),
      );
      return queuedWorkIn(tx);
    });
    if (queued) await deliverSoon();
  }
}

/** The job the night before. It checks everything again, since plans change. */
export const termStartHandlers = (): Handlers => ({
  [KIND]: ({ payload, db }) =>
    startDue(db, z.object({ termId: z.uuid() }).parse(payload).termId),
});

/** The daily check: remembers the term today is in, and starts one that has begun and was missed. */
export const startDueTerms: DailyTask = async ({ db }) => {
  await db.transaction(async (tx) => {
    await lockLastAdminCheck(tx);
    await rememberTerm(tx);
  });
  await startDue(db);
};

/**
 * What carries over to a term unless an officer chose otherwise. It's the same
 * when nobody has reviewed the term, so last term's officers carry on: a
 * chapter whose officers can't work on the first day is worse off than one
 * where somebody keeps a position a few days too long.
 */
export const startsTicked = {
  /** Someone who has graduated out of the chapter doesn't keep a position. */
  holder: (status: string | null, lastInOrder: string | undefined) =>
    status === null || status !== lastInOrder,
  /** A role given to one person was for something they did last term. */
  grant: (grant: { memberId: string | null }) => grant.memberId === null,
  requirement: () => true,
};

export type Named = { id: string; name: string };

/** One thing that can be carried or left out; the others are null. */
type Target = {
  positionId?: string | null;
  memberId?: string | null;
  grantId?: string | null;
  requirementId?: string | null;
};

const keyOf = (t: Target) =>
  t.positionId
    ? `${t.positionId} ${t.memberId}`
    : (t.grantId ?? t.requirementId);

/**
 * What an officer chose for this term, where they chose something. `starts` is
 * how its checkbox would start out now: someone ticked who has graduated since
 * they saved is left out after all.
 */
export async function loadChoices(tx: Database, termId: string) {
  const rows = await tx
    .select()
    .from(termStartChoices)
    .where(eq(termStartChoices.termId, termId));
  const chosen = new Map(rows.map((r) => [keyOf(r), r]));
  return (target: Target, starts = true): boolean | undefined => {
    const row = chosen.get(keyOf(target));
    return row && row.carry && (starts || !row.startedTicked);
  };
}
export type Choices = Awaited<ReturnType<typeof loadChoices>>;

/**
 * Every tick someone can change for a term, by what it's for: how it starts,
 * and how it stands with the choices saved so far.
 */
export async function startingTicks(
  db: Database,
  termId: string,
  from: Named,
): Promise<Map<string, { starts: boolean; carry: boolean }>> {
  const [term] = await db.select().from(terms).where(eq(terms.id, termId));
  const choices = await loadChoices(db, termId);
  const holders = await decideHolders(db, term, from, choices);
  const given = (await decideGrants(db, term, from, choices)).filter(
    (g) => !g.already,
  );
  const had = await db
    .select({ requirementId: requirementTerms.requirementId })
    .from(requirementTerms)
    .where(eq(requirementTerms.termId, from.id));
  return new Map(
    [
      ...holders.map((h) => ({ ...h, key: keyOf(h) })),
      ...given.map((g) => ({ ...g, key: keyOf({ grantId: g.grant.id }) })),
      ...had.map((r) => {
        const starts = startsTicked.requirement();
        return { key: keyOf(r), starts, carry: choices(r) ?? starts };
      }),
    ].map(({ key, starts, carry }) => [key!, { starts, carry }]),
  );
}

const KIND_COLUMN = {
  holders: termStartChoices.positionId,
  grants: termStartChoices.grantId,
  requirements: termStartChoices.requirementId,
};

/**
 * Keeps what was carried and what wasn't, for the term's own page, in place of
 * what was chosen: that can name someone who has left since, or a position
 * someone else was named for.
 */
async function keepDecided(
  tx: Database,
  termId: string,
  kind: keyof typeof KIND_COLUMN,
  decided: (Target & { carry: boolean })[],
) {
  await tx
    .delete(termStartChoices)
    .where(
      and(eq(termStartChoices.termId, termId), isNotNull(KIND_COLUMN[kind])),
    );
  if (!decided.length) return;
  await tx
    .insert(termStartChoices)
    .values(decided.map((d) => ({ termId, ...d })));
}

/**
 * What will carry over to each of these terms that HQ is still to start, with
 * the choices saved so far: nothing for the rest, or while it isn't starting
 * terms by itself.
 */
export async function whatWillCarry(
  db: Database,
  termIds: readonly string[],
): Promise<Carrying[]> {
  if (!termIds.length || !(await switchedOn(db))) return [];
  const waiting = await db
    .select({ term: terms })
    .from(termStarts)
    .innerJoin(terms, eq(terms.id, termStarts.termId))
    .where(and(waitingToStart, inArray(terms.id, [...termIds])));
  const from = await termToCopy(db);
  const carrying: Carrying[] = [];
  for (const { term } of waiting) {
    if (!canCopy(term.id, from)) continue;
    const choices = await loadChoices(db, term.id);
    const holders = await decideHolders(db, term, from, choices);
    const given = await decideGrants(db, term, from, choices);
    carrying.push({
      to: term.id,
      from: from.id,
      holders: new Set(
        holders.flatMap((h) =>
          h.carry ? `${h.positionId} ${h.memberId}` : [],
        ),
      ),
      grantIds: new Set(
        given.flatMap((g) => (g.carry && !g.already ? g.grant.id : [])),
      ),
    });
  }
  return carrying;
}

/**
 * Who carries on in each position nobody has been named for in a term HQ is
 * still to start: their names, or none when everyone was unticked. A position
 * nobody held, or one that's been handed over, is left out.
 */
export async function whoCarriesOn(
  db: Database,
  termId: string,
): Promise<Record<string, string[]>> {
  if (!(await switchedOn(db))) return {};
  const [row] = await db
    .select({ term: terms })
    .from(termStarts)
    .innerJoin(terms, eq(terms.id, termStarts.termId))
    .where(and(waitingToStart, eq(terms.id, termId)));
  const from = await termToCopy(db);
  if (!row || !canCopy(termId, from)) return {};
  // Who has it by then depends on the term still to come first.
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const [sooner] = await db
    .select({ id: terms.id })
    .from(terms)
    .where(
      and(gt(terms.startsOn, today), lt(terms.startsOn, row.term.startsOn)),
    )
    .limit(1);
  if (sooner) return {};
  const names: Record<string, string[]> = {};
  const decided = await decideHolders(
    db,
    row.term,
    from,
    await loadChoices(db, termId),
  );
  for (const h of decided) {
    names[h.positionId] ??= [];
    if (h.carry) names[h.positionId]!.push(memberName(h.member));
  }
  return names;
}

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

type Copied = Awaited<ReturnType<typeof termToCopy>>;

/** Why there's nothing to carry over to a term, or null when there is. */
export function whyAlone(termId: string, from: Copied): LeftAlone | null {
  if (!from) return "first";
  if (from === "deleted") return "source-deleted";
  // It ran already, filled in by hand, and was then moved ahead.
  return from.id === termId ? "began-while-off" : null;
}

export const canCopy = (
  termId: string,
  from: Copied,
): from is Exclude<Copied, "deleted" | undefined> =>
  whyAlone(termId, from) === null;

/**
 * Starts a term, once, if its night has come or someone made it current:
 * carries last term's records over and marks it current. Its dates are read
 * once its row is held, since they can move while this waits.
 * Run it in a transaction, so a failure leaves nothing behind. Its row is held
 * from the start, so a second start at the same moment waits, then finds it
 * done. Locks go in the usual order: the change of terms, the term's rows, then
 * members.
 */
async function startTerm(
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

/** How many people in the chapter have each status in a term, in its order. */
export async function countStatuses(db: Database, term: Named) {
  return db
    .select({
      id: accountTypes.id,
      name: accountTypes.name,
      count: count(),
    })
    .from(memberAccountTypes)
    .innerJoin(members, eq(members.id, memberAccountTypes.memberId))
    .innerJoin(
      accountTypes,
      eq(accountTypes.id, memberAccountTypes.accountTypeId),
    )
    .where(and(eq(memberAccountTypes.termId, term.id), inChapter))
    .groupBy(accountTypes.id)
    .orderBy(asc(accountTypes.sortOrder), asc(accountTypes.name));
}

/** The requirements alone, when a term is made current before its first day. */
async function carryRequirementsEarly(
  tx: Database,
  term: Term,
  byMemberId: string,
): Promise<void> {
  const [start] = await tx
    .select()
    .from(termStarts)
    .where(eq(termStarts.termId, term.id))
    .for("update");
  const from = await termToCopy(tx);
  if (start.requirementsCarriedAt || !canCopy(term.id, from)) return;
  const at = now();
  const audit = await carryRequirements(
    tx,
    term,
    from,
    await loadChoices(tx, term.id),
  );
  await tx
    .update(termStarts)
    .set({
      requirementsCarriedAt: at,
      requirementsCarriedByMemberId: byMemberId,
    })
    .where(eq(termStarts.termId, term.id));
  for (const entry of audit) await recordAudit(tx, HQ, entry, at);
}

/** Everyone still in the chapter keeps their status. Answers who got one. */
async function carryStatuses(
  tx: Database,
  term: Term,
  from: Named,
): Promise<string[]> {
  const everyone = await tx
    .select({ id: members.id })
    .from(members)
    .where(inChapter);
  // Before their statuses are read, so one changed meanwhile is seen.
  await lockMembers(
    tx,
    everyone.map((m) => m.id),
  );
  const had = await tx
    .select({
      memberId: memberAccountTypes.memberId,
      accountTypeId: memberAccountTypes.accountTypeId,
    })
    .from(memberAccountTypes)
    .innerJoin(members, eq(members.id, memberAccountTypes.memberId))
    .innerJoin(
      accountTypes,
      eq(accountTypes.id, memberAccountTypes.accountTypeId),
    )
    .where(
      and(
        eq(memberAccountTypes.termId, from.id),
        inChapter,
        isNull(accountTypes.deletedAt),
      ),
    );
  if (!had.length) return [];
  const carried = await tx
    .insert(memberAccountTypes)
    .values(had.map((h) => ({ ...h, termId: term.id })))
    .onConflictDoNothing()
    .returning({ memberId: memberAccountTypes.memberId });
  return carried.map((c) => c.memberId);
}

/** Each requirement with its required amounts, but nobody's adjustment. */
async function carryRequirements(
  tx: Database,
  term: Term,
  from: Named,
  choices: Choices,
) {
  const had = await tx
    .select({ requirementId: requirementTerms.requirementId })
    .from(requirementTerms)
    .where(eq(requirementTerms.termId, from.id));
  const decided = had.map((r) => ({
    ...r,
    carry: choices(r) ?? startsTicked.requirement(),
  }));
  await keepDecided(tx, term.id, "requirements", decided);
  const wanted = decided.filter((d) => d.carry);
  if (!wanted.length) return [];
  // One already set for the new term keeps the amounts it was given.
  const carried = await tx
    .insert(requirementTerms)
    .values(
      wanted.map(({ requirementId }) => ({ requirementId, termId: term.id })),
    )
    .onConflictDoNothing()
    .returning({ id: requirementTerms.requirementId });
  if (!carried.length) return [];
  const amounts = await tx
    .select({
      requirementId: requirementTargets.requirementId,
      accountTypeId: requirementTargets.accountTypeId,
      amount: requirementTargets.amount,
    })
    .from(requirementTargets)
    .innerJoin(
      accountTypes,
      eq(accountTypes.id, requirementTargets.accountTypeId),
    )
    .where(
      and(
        eq(requirementTargets.termId, from.id),
        inArray(
          requirementTargets.requirementId,
          carried.map((c) => c.id),
        ),
        isNull(accountTypes.deletedAt),
      ),
    );
  if (amounts.length) {
    await tx
      .insert(requirementTargets)
      .values(amounts.map((a) => ({ ...a, termId: term.id })));
  }
  return [
    {
      action: "requirements.carry-over",
      summary: `Carried ${plural(carried.length, "requirement", "requirements")} over to ${term.name}`,
      recordType: "term",
      recordId: term.id,
      recordName: term.name,
    },
  ];
}

/** Members' statuses last term, beside the ones in the new term. */
const statusBefore = alias(memberAccountTypes, "status_before");

/**
 * Who carries on. Last term's holders do, in the positions nobody has been
 * named for. One whose hand-over is finished stays empty: its holders have
 * handed it over.
 */
export async function decideHolders(
  db: Database,
  term: Term,
  from: Named,
  choices: Choices,
) {
  const held = await db
    .select({
      positionId: positions.id,
      memberId: positionHolders.memberId,
      member: memberNameColumns,
      // The one set for the new term, or the one they'd bring into it.
      status: sql<
        string | null
      >`coalesce(${memberAccountTypes.accountTypeId}, ${statusBefore.accountTypeId})`,
    })
    .from(positionHolders)
    .innerJoin(positions, eq(positions.id, positionHolders.positionId))
    .innerJoin(members, eq(members.id, positionHolders.memberId))
    .leftJoin(
      statusBefore,
      and(
        eq(statusBefore.memberId, positionHolders.memberId),
        eq(statusBefore.termId, from.id),
      ),
    )
    .leftJoin(
      memberAccountTypes,
      and(
        eq(memberAccountTypes.memberId, positionHolders.memberId),
        eq(memberAccountTypes.termId, term.id),
      ),
    )
    .where(
      and(
        eq(positionHolders.termId, from.id),
        isNull(positions.deletedAt),
        inChapter,
      ),
    )
    .orderBy(asc(positions.name), asc(members.lastName), asc(members.id));
  const named = await db
    .selectDistinct({ id: positionHolders.positionId })
    .from(positionHolders)
    .where(eq(positionHolders.termId, term.id));
  const handedOver = await db
    .select({ id: positionTransitions.positionId })
    .from(positionTransitions)
    .where(
      and(
        eq(positionTransitions.toTermId, term.id),
        isNotNull(positionTransitions.completedAt),
      ),
    );
  const settled = new Set([...named, ...handedOver].map((p) => p.id));
  const last = (await getGraduationOrder(db)).accountTypeIds.at(-1);
  return held
    .filter((h) => !settled.has(h.positionId))
    .map((h) => {
      const starts = startsTicked.holder(h.status, last);
      return {
        ...h,
        starts,
        carry:
          choices({ positionId: h.positionId, memberId: h.memberId }, starts) ??
          starts,
      };
    });
}

async function carryHolders(
  tx: Database,
  term: Term,
  from: Named,
  choices: Choices,
) {
  const decided = await decideHolders(tx, term, from, choices);
  await keepDecided(
    tx,
    term.id,
    "holders",
    decided.map(({ positionId, memberId, carry }) => ({
      positionId,
      memberId,
      carry,
    })),
  );
  const carried = decided.filter((d) => d.carry);
  if (carried.length) {
    await tx.insert(positionHolders).values(
      carried.map(({ positionId, memberId }) => ({
        positionId,
        memberId,
        termId: term.id,
        // However late HQ gets to it, they carried on from the first day.
        heldFrom: term.startsOn,
      })),
    );
  }
  const called = await loadPositionNames(tx);
  return carried.map((c) => ({
    action: "positions.carry-over",
    summary: `Carried ${memberName(c.member)} over as ${called.get(c.positionId)} for ${term.name}`,
    recordType: "position",
    recordId: c.positionId,
    recordName: called.get(c.positionId)!,
  }));
}

const holderOf = (g: typeof grants.$inferSelect) =>
  [g.roleId, g.groupId, g.positionId, g.accountTypeId, g.memberId].join(" ");

/**
 * The roles given last term, to whoever still exists. One the same holder
 * already has for the new term is `already` there, so there's nothing to
 * decide.
 */
export async function decideGrants(
  db: Database,
  term: Named,
  from: Named,
  choices: Choices,
) {
  const there = new Set(
    (await db.select().from(grants).where(eq(grants.termId, term.id))).map(
      holderOf,
    ),
  );
  const given = await db
    .select({
      grant: grants,
      role: roles.name,
      group: groups.name,
      positionId: positions.id,
      accountType: accountTypes.name,
      member: memberNameColumns,
    })
    .from(grants)
    .innerJoin(roles, eq(roles.id, grants.roleId))
    .leftJoin(
      groups,
      and(eq(groups.id, grants.groupId), isNull(groups.deletedAt)),
    )
    .leftJoin(
      positions,
      and(eq(positions.id, grants.positionId), isNull(positions.deletedAt)),
    )
    .leftJoin(
      accountTypes,
      and(
        eq(accountTypes.id, grants.accountTypeId),
        isNull(accountTypes.deletedAt),
      ),
    )
    .leftJoin(members, and(eq(members.id, grants.memberId), inChapter))
    .where(eq(grants.termId, from.id))
    .orderBy(asc(roles.name), asc(grants.id));
  const called = await loadPositionNames(db);
  return given.flatMap(
    ({ grant, role, group, positionId, accountType, member }) => {
      const to =
        group ??
        called.get(positionId ?? "") ??
        accountType ??
        (member && memberName(member));
      if (!to) return [];
      const starts = startsTicked.grant(grant);
      const carry = choices({ grantId: grant.id }) ?? starts;
      return {
        grant,
        role,
        to,
        starts,
        carry,
        already: there.has(holderOf(grant)),
      };
    },
  );
}

async function carryGrants(
  tx: Database,
  term: Term,
  from: Named,
  choices: Choices,
) {
  const decided = (await decideGrants(tx, term, from, choices)).filter(
    (d) => !d.already,
  );
  await keepDecided(
    tx,
    term.id,
    "grants",
    decided.map(({ grant, carry }) => ({ grantId: grant.id, carry })),
  );
  const audit = [];
  for (const { grant, role, to } of decided.filter((d) => d.carry)) {
    const [carried] = await tx
      .insert(grants)
      .values({
        roleId: grant.roleId,
        termId: term.id,
        groupId: grant.groupId,
        positionId: grant.positionId,
        accountTypeId: grant.accountTypeId,
        memberId: grant.memberId,
        needsApproval: grant.needsApproval,
        approverMemberId: grant.approverMemberId,
      })
      .onConflictDoNothing()
      .returning({ id: grants.id });
    // Given for the new term already, so there was nothing to carry.
    if (!carried) continue;
    audit.push({
      action: "grants.carry-over",
      summary: `Carried ${role} for ${to} over to ${term.name}`,
      recordType: "grant",
      recordId: carried.id,
      recordName: role,
    });
  }
  return audit;
}

type StatusChange = {
  memberId: string;
  /** Their status before, or undefined when they had none. */
  from: string | undefined;
  to: string;
};

/**
 * Call after statuses changed in a term. When the next one has been started
 * from it but hasn't begun, they change there too, except for someone whose
 * status there had been set to something else.
 */
export async function carryStatusChanges(
  tx: Database,
  termId: string,
  changes: readonly StatusChange[],
): Promise<void> {
  if (!changes.length || !(await switchedOn(tx))) return;
  const today = chapterToday((await getChapterSettings(tx)).timeZone);
  const [next] = await tx
    .select({ id: terms.id })
    .from(termStarts)
    .innerJoin(terms, eq(terms.id, termStarts.termId))
    .where(
      and(
        eq(termStarts.fromTermId, termId),
        isNotNull(termStarts.carriedAt),
        gt(terms.startsOn, today),
      ),
    );
  if (!next) return;
  for (const { memberId, from, to } of changes) {
    await tx
      .insert(memberAccountTypes)
      .values({ memberId, termId: next.id, accountTypeId: to })
      .onConflictDoUpdate({
        target: [memberAccountTypes.memberId, memberAccountTypes.termId],
        set: { accountTypeId: to },
        setWhere: from
          ? eq(memberAccountTypes.accountTypeId, from)
          : sql`false`,
      });
  }
}

/**
 * The terms HQ started, and that haven't ended, in which someone has no
 * status, with the last one they had before it: they were out of the chapter
 * when it started, so nothing was carried for them.
 */
export async function statusesNotCarried(
  db: Database,
  who: { memberId: string } | "everyone-removed",
): Promise<{ memberId: string; termId: string; accountTypeId: string }[]> {
  if (!(await switchedOn(db))) return [];
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const earlier = alias(terms, "earlier");
  const had = alias(memberAccountTypes, "had");
  const has = alias(memberAccountTypes, "has");
  return db
    .selectDistinctOn([had.memberId, terms.id], {
      memberId: had.memberId,
      termId: terms.id,
      accountTypeId: had.accountTypeId,
    })
    .from(termStarts)
    .innerJoin(terms, eq(terms.id, termStarts.termId))
    .innerJoin(earlier, lt(earlier.startsOn, terms.startsOn))
    .innerJoin(had, eq(had.termId, earlier.id))
    .innerJoin(members, eq(members.id, had.memberId))
    .leftJoin(
      has,
      and(eq(has.memberId, had.memberId), eq(has.termId, terms.id)),
    )
    .where(
      and(
        isNotNull(termStarts.carriedAt),
        gte(terms.endsOn, today),
        isNull(has.memberId),
        who === "everyone-removed"
          ? isNotNull(members.removedAt)
          : eq(members.id, who.memberId),
      ),
    )
    .orderBy(had.memberId, terms.id, desc(earlier.startsOn));
}
