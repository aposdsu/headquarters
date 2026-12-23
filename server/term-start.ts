import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { addDays } from "../lib/term-dates.ts";
import { InvalidInput, lockLastAdminCheck } from "./actions/define.ts";
import { HQ } from "./audit-kinds.ts";
import { recordAudit } from "./audit-record.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterTimeOnDay, chapterToday } from "./chapter-time.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  accountTypes,
  featureSwitches,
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
  terms,
  termStartChoices,
  termStarts,
} from "./db/schema.ts";
import { followAccountTypes } from "./dues-tasks.ts";
import { defaultState, forcedSwitch } from "./features/check.ts";
import { getGraduationOrder } from "./graduation.ts";
import type { DailyTask } from "./jobs/handlers.ts";
import type { Handlers } from "./jobs/outbox.ts";
import { getQStash } from "./jobs/qstash.ts";
import { timeJob } from "./jobs/schedule.ts";
import { lockMembers } from "./members/lock.ts";
import { memberName, memberNameColumns } from "./members/name.ts";
import { termIncludingToday } from "./terms.ts";

// Starting a term. Statuses, positions, given roles and requirements are kept
// a term at a time, so a new term is empty and nobody could work on its first
// day. HQ carries them over from the term before it, once, just before
// midnight the night before.
//
// It only ever touches a term it decided to carry: one created while the
// switch is on for everyone, or one that was still empty and ahead when the
// switch went on, which whoever turned it on was told and said yes to. That's
// what a row in term_starts says. A term officers set up by hand is recorded
// as left alone, for good, whatever its dates, mark or holders become.

const FEATURE = "start-a-term";
const KIND = "term-start";

type Term = typeof terms.$inferSelect;
export type Because = NonNullable<
  (typeof termStarts.$inferSelect)["carriedBecause"]
>;

/**
 * Whether HQ starts terms by itself. It has to be on for everyone, because a
 * job has no member to check. Read each time, not from the list each server
 * keeps for a minute, so turning it off stops it at once.
 */
async function switchedOn(db: Database): Promise<boolean> {
  const forced = forcedSwitch(FEATURE);
  if (forced !== null) return forced;
  const [row] = await db
    .select({ state: featureSwitches.state })
    .from(featureSwitches)
    .where(eq(featureSwitches.name, FEATURE));
  return (row?.state ?? defaultState()) === "everyone";
}

/** Not started yet, and not a term HQ leaves alone. */
const waitingToStart = and(
  isNull(termStarts.carriedAt),
  isNull(termStarts.leftAloneAt),
);

/** 11:45 pm on the day before its first day, in the chapter's time zone. */
const nightBefore = (term: Pick<Term, "startsOn">, timeZone: string) =>
  new Date(
    chapterTimeOnDay(term.startsOn, timeZone, 23, -1).getTime() + 45 * 60_000,
  );

const inChapter = and(isNull(members.removedAt), isNull(members.deletedAt));

/** How close a term is when turning the switch on says so first. */
const DAYS_SOON = 7;

export type SwitchOnTerms = {
  /** The terms HQ would carry over, soonest first. */
  carry: { id: string; name: string; startsOn: string; soon: boolean }[];
  /** The ones it leaves as they are, that aren't over. */
  leave: { id: string; name: string }[];
};

/**
 * What turning the switch on for everyone does with the terms there already.
 * HQ leaves alone any that has begun, is current, or has anyone given a
 * status, position or role in it, since officers are setting it up. One it
 * had left alone before stays that way.
 */
async function decideTerms(db: Database) {
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const all = await db
    .select({
      term: terms,
      start: termStarts,
      setUp: sql<boolean>`
        exists (select 1 from ${memberAccountTypes} where ${memberAccountTypes.termId} = ${terms.id})
        or exists (select 1 from ${positionHolders} where ${positionHolders.termId} = ${terms.id})
        or exists (select 1 from ${grants} where ${grants.termId} = ${terms.id})`,
    })
    .from(terms)
    .leftJoin(termStarts, eq(termStarts.termId, terms.id))
    .orderBy(asc(terms.startsOn));
  return all
    .filter(({ start }) => !start?.carriedAt)
    .map(({ term, start, setUp }) => {
      const begun = term.startsOn <= today;
      const byHand = start
        ? // HQ was to carry this one, but it began while the switch was off.
          start.leftAloneAt !== null || begun
        : // The first of all has nothing before it to carry.
          begun || term.isCurrent || setUp || term.id === all[0].term.id;
      return { term, byHand, over: term.endsOn < today, today };
    });
}

/** For the question asked before the switch goes on for everyone. */
export async function termsAtSwitchOn(db: Database): Promise<SwitchOnTerms> {
  const decided = await decideTerms(db);
  return {
    carry: decided
      .filter((d) => !d.byHand)
      .map(({ term, today }) => ({
        id: term.id,
        name: term.name,
        startsOn: term.startsOn,
        soon: term.startsOn <= addDays(today, DAYS_SOON),
      })),
    leave: decided
      .filter((d) => d.byHand && !d.over)
      .map(({ term }) => ({ id: term.id, name: term.name })),
  };
}

/**
 * Records, once and for good, which terms HQ carries over and which it leaves
 * alone, as the switch goes on for everyone. `agreed` is what whoever turned
 * it on was shown: refuses when that has changed since, so nothing is carried
 * into a term they weren't asked about. Answers what it recorded.
 */
export async function recordTermsAtSwitchOn(
  tx: Database,
  agreed: { carry: string[]; leave: string[] } | undefined,
): Promise<SwitchOnTerms> {
  await lockLastAdminCheck(tx);
  const shown = await termsAtSwitchOn(tx);
  const same = (now: { id: string }[], then: string[] = []) =>
    now.map((t) => t.id).join() === then.join();
  if (!same(shown.carry, agreed?.carry) || !same(shown.leave, agreed?.leave)) {
    // Placeholder copy, not yet worded by the designer.
    throw new InvalidInput(
      "terms",
      "The terms have changed since you opened this. Check them again.",
    );
  }
  const { timeZone } = await getChapterSettings(tx);
  for (const { term, byHand } of await decideTerms(tx)) {
    if (!byHand) {
      await tx
        .insert(termStarts)
        .values({ termId: term.id })
        .onConflictDoNothing();
      await timeStart(tx, term.id, nightBefore(term, timeZone));
      continue;
    }
    await tx
      .insert(termStarts)
      .values({ termId: term.id, leftAloneAt: now() })
      .onConflictDoUpdate({
        target: termStarts.termId,
        set: { leftAloneAt: now() },
        setWhere: isNull(termStarts.leftAloneAt),
      });
    await timeStart(tx, term.id, null);
  }
  return shown;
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
    if (!earlier || term.endsOn < today) return;
    await tx.insert(termStarts).values({ termId });
  }
  const [start] = await tx
    .select()
    .from(termStarts)
    .where(and(eq(termStarts.termId, termId), waitingToStart));
  if (!start || term.endsOn < today) return;
  if (because === "made-current") {
    const running = await termIncludingToday(tx);
    // Requirements follow the mark. The rest follows the dates, so it waits.
    return running && running.id !== termId
      ? carryRequirementsEarly(tx, term, byMemberId)
      : startTerm(tx, termId, because, byMemberId);
  }
  const at = nightBefore(term, timeZone);
  await timeStart(tx, termId, at);
  if (at <= now()) await startTerm(tx, termId, because, byMemberId);
}

const timeStart = (tx: Database, termId: string, due: Date | null) =>
  timeJob(tx, getQStash(), {
    key: `${KIND}:${termId}`,
    kind: KIND,
    payload: { termId },
    timing: "deadline",
    due,
  });

/**
 * Starts this term if it's due, or with none named, any that includes today
 * and hasn't started.
 */
async function startDue(db: Database, termId?: string): Promise<void> {
  if (!(await switchedOn(db))) return;
  const { timeZone } = await getChapterSettings(db);
  const today = chapterToday(timeZone);
  const waiting = await db
    .select({ id: terms.id, startsOn: terms.startsOn })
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
  for (const term of waiting) {
    if (nightBefore(term, timeZone) > now()) continue;
    await db.transaction((tx) => startTerm(tx, term.id, "night-before", null));
  }
}

/** The job the night before. It checks everything again, since plans change. */
export const termStartHandlers = (): Handlers => ({
  [KIND]: ({ payload, db }) =>
    startDue(db, z.object({ termId: z.uuid() }).parse(payload).termId),
});

/** The daily check: starts a term that has begun and was missed. */
export const startDueTerms: DailyTask = ({ db }) => startDue(db);

/**
 * What carries over to a term unless an officer chose otherwise. It's the same
 * when nobody has reviewed the term, so last term's officers carry on: a
 * chapter whose officers can't work on the first day is worse off than one
 * where somebody keeps a position a few days too long.
 */
const startsTicked = {
  /** Someone who has graduated out of the chapter doesn't keep a position. */
  holder: (status: string | null, lastInOrder: string | undefined) =>
    status === null || status !== lastInOrder,
  /** A role given to one person was for something they did last term. */
  grant: (grant: { memberId: string | null }) => grant.memberId === null,
  requirement: () => true,
};

type Named = { id: string; name: string };

/** The last term before this one that has records: it has begun, or HQ started it. */
async function termBefore(
  tx: Database,
  term: Term,
): Promise<Named | undefined> {
  const today = chapterToday((await getChapterSettings(tx)).timeZone);
  const [from] = await tx
    .select({ id: terms.id, name: terms.name })
    .from(terms)
    .leftJoin(termStarts, eq(termStarts.termId, terms.id))
    .where(
      and(
        lt(terms.startsOn, term.startsOn),
        or(lte(terms.startsOn, today), isNotNull(termStarts.carriedAt)),
      ),
    )
    .orderBy(desc(terms.startsOn))
    .limit(1);
  return from;
}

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

/** What an officer chose for this term, where they chose something. */
async function loadChoices(tx: Database, termId: string) {
  const rows = await tx
    .select()
    .from(termStartChoices)
    .where(eq(termStartChoices.termId, termId));
  const carry = new Map(rows.map((r) => [keyOf(r), r.carry]));
  return (target: Target) => carry.get(keyOf(target));
}
type Choices = Awaited<ReturnType<typeof loadChoices>>;

/** Keeps what was carried and what wasn't, for the term's own page. */
async function keepDecided(
  tx: Database,
  termId: string,
  decided: (Target & { carry: boolean })[],
) {
  if (!decided.length) return;
  await tx
    .insert(termStartChoices)
    .values(decided.map((d) => ({ termId, ...d })))
    .onConflictDoUpdate({
      target: [
        termStartChoices.termId,
        termStartChoices.positionId,
        termStartChoices.memberId,
        termStartChoices.grantId,
        termStartChoices.requirementId,
      ],
      set: { carry: sql`excluded.carry` },
    });
}

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/**
 * Starts a term, once: carries last term's records over and marks it current.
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
  const from = await termBefore(tx, term);
  // The terms before it have been deleted since, so there's nothing to carry.
  if (!from) return;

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
      ...(!start.requirementsCarriedAt && {
        requirementsCarriedAt: at,
        requirementsCarriedByMemberId: byMemberId,
      }),
    })
    .where(eq(termStarts.termId, termId));
  await timeStart(tx, termId, null);
  await followAccountTypes(tx, gotStatus);
  for (const entry of audit) await recordAudit(tx, HQ, entry, at);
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
  const from = await termBefore(tx, term);
  if (start.requirementsCarriedAt || !from) return;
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
  await keepDecided(tx, term.id, decided);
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

/**
 * Last term's holders carry on in the positions nobody has been named for. One
 * whose hand-over is finished stays empty: its holders have handed it over.
 */
async function carryHolders(
  tx: Database,
  term: Term,
  from: Named,
  choices: Choices,
) {
  const held = await tx
    .select({
      positionId: positions.id,
      position: positions.name,
      memberId: positionHolders.memberId,
      member: memberNameColumns,
      status: memberAccountTypes.accountTypeId,
    })
    .from(positionHolders)
    .innerJoin(positions, eq(positions.id, positionHolders.positionId))
    .innerJoin(members, eq(members.id, positionHolders.memberId))
    // Their status going into the new term, carried over just before this.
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
  const named = await tx
    .selectDistinct({ id: positionHolders.positionId })
    .from(positionHolders)
    .where(eq(positionHolders.termId, term.id));
  const handedOver = await tx
    .select({ id: positionTransitions.positionId })
    .from(positionTransitions)
    .where(
      and(
        eq(positionTransitions.toTermId, term.id),
        isNotNull(positionTransitions.completedAt),
      ),
    );
  const settled = new Set([...named, ...handedOver].map((p) => p.id));
  const last = (await getGraduationOrder(tx)).accountTypeIds.at(-1);
  const decided = held
    .filter((h) => !settled.has(h.positionId))
    .map((h) => ({
      ...h,
      carry:
        choices({ positionId: h.positionId, memberId: h.memberId }) ??
        startsTicked.holder(h.status, last),
    }));
  await keepDecided(
    tx,
    term.id,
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
      })),
    );
  }
  return carried.map((c) => ({
    action: "positions.carry-over",
    summary: `Carried ${memberName(c.member)} over as ${c.position} for ${term.name}`,
    recordType: "position",
    recordId: c.positionId,
    recordName: c.position,
  }));
}

/** The roles given last term, to whoever still exists. */
async function carryGrants(
  tx: Database,
  term: Term,
  from: Named,
  choices: Choices,
) {
  const given = await tx
    .select({
      grant: grants,
      role: roles.name,
      group: groups.name,
      position: positions.name,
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
  const decided = given.flatMap(
    ({ grant, role, group, position, accountType, member }) => {
      const to =
        group ?? position ?? accountType ?? (member && memberName(member));
      if (!to) return [];
      const carry = choices({ grantId: grant.id }) ?? startsTicked.grant(grant);
      return { grant, role, to, carry };
    },
  );
  await keepDecided(
    tx,
    term.id,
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
