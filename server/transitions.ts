import { addDays, format, parseISO } from "date-fns";
import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { recordAudit } from "./audit-record.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  positionHolders,
  positions,
  positionTransitions,
  positionTransitionSteps,
  taskAudiences,
  taskCompletions,
  tasks,
  terms,
} from "./db/schema.ts";
import { isOn, switchState } from "./features/check.ts";
import { loadMemberNames, type MemberName } from "./members/name.ts";
import { loadAccess } from "./permissions/check.ts";
import { loadPositionNames } from "./position-names.ts";
import { taskAudience, taskToday } from "./tasks.ts";
import { termIncludingToday } from "./terms.ts";
import { allIn } from "./in-turn.ts";

// Transitions: a position passing from one term's holders to the next.
// Giving next term's holders a position that has holders now starts one, as a
// task on both terms' holders' lists. Once one outgoing and one incoming
// holder have ticked it off, or an admin or the executive board completes it
// for them, the permission check gives the position to the incoming holders
// and takes it from the outgoing ones. A position with its own Google account
// has four account steps the incoming holders do first.

/** The position account steps, in the order the transition task lists them. */
export const ACCOUNT_STEPS = [
  "backup-phone",
  "backup-email",
  "two-step",
  "password",
] as const;
/**
 * The only one when nobody leaves: whoever joins gets the password from the
 * holders who stay. The steps above would lock those out.
 */
export const JOINING_STEP = "get-password";
export type AccountStep = (typeof ACCOUNT_STEPS)[number] | typeof JOINING_STEP;
export type Side = "outgoing" | "incoming";
type Step = AccountStep | Side;

type TermDates = { id: string; name: string; startsOn: string; endsOn: string };

/** The term whose dates include today and the one after it, when both exist. */
async function transitionTerms(
  db: Database,
): Promise<{ from: TermDates; to: TermDates } | null> {
  const [today, all] = await allIn(db, [
    async () => taskToday(db),
    async () =>
      db
        .select({
          id: terms.id,
          name: terms.name,
          startsOn: terms.startsOn,
          endsOn: terms.endsOn,
        })
        .from(terms)
        .orderBy(asc(terms.startsOn)),
  ]);
  // Terms never overlap, so the next one in date order is next term.
  const i = all.findIndex((t) => t.startsOn <= today && t.endsOn >= today);
  return i === -1 || i === all.length - 1
    ? null
    : { from: all[i], to: all[i + 1] };
}

/**
 * Who's in a transition: outgoing holders hold the position only in its first
 * term, incoming only in the next, and staying in both.
 */
type People = {
  outgoing: string[];
  incoming: string[];
  staying: string[];
};

async function peopleIn(
  db: Database,
  positionId: string,
  fromTermId: string,
  toTermId: string,
): Promise<People> {
  const rows = await db
    .select({
      memberId: positionHolders.memberId,
      termId: positionHolders.termId,
    })
    .from(positionHolders)
    .where(
      and(
        eq(positionHolders.positionId, positionId),
        inArray(positionHolders.termId, [fromTermId, toTermId]),
      ),
    );
  const ids = (termId: string) =>
    new Set(rows.filter((r) => r.termId === termId).map((r) => r.memberId));
  const from = ids(fromTermId);
  const to = ids(toTermId);
  return {
    outgoing: [...from].filter((id) => !to.has(id)),
    incoming: [...to].filter((id) => !from.has(id)),
    staying: [...from].filter((id) => to.has(id)),
  };
}

/**
 * Which side of a transition this member ticks off, if either. Someone
 * holding the position in both terms keeps it and ticks off neither.
 */
export function sideOf(people: People, memberId: string): Side | null {
  if (people.incoming.includes(memberId)) return "incoming";
  return people.outgoing.includes(memberId) ? "outgoing" : null;
}

/**
 * Who has each position's permissions today, for those a term's own holders
 * don't decide: this term's holders have them until the position's hand-over is
 * finished, and next term's from then on. In a break nobody does. A position
 * left out is one whose holders in this term have them now.
 */
export async function heldElsewhere(
  db: Database,
  termId: string,
  positionIds: string[],
): Promise<Record<string, string[]>> {
  const running = await termIncludingToday(db);
  const done = running
    ? await db
        .select({
          positionId: positionTransitions.positionId,
          termId: positionTransitions.toTermId,
        })
        .from(positionTransitions)
        .where(
          and(
            eq(positionTransitions.fromTermId, running.id),
            isNotNull(positionTransitions.completedAt),
          ),
        )
    : [];
  const handedTo = new Map(done.map((d) => [d.positionId, d.termId]));
  const deciding = (id: string) => handedTo.get(id) ?? running?.id;
  const elsewhere = positionIds.filter((id) => deciding(id) !== termId);
  const held =
    running && elsewhere.length
      ? await db
          .select()
          .from(positionHolders)
          .where(
            and(
              inArray(positionHolders.positionId, elsewhere),
              inArray(positionHolders.termId, [
                running.id,
                ...handedTo.values(),
              ]),
            ),
          )
      : [];
  return Object.fromEntries(
    elsewhere.map((id) => [
      id,
      held
        .filter((h) => h.positionId === id && h.termId === deciding(id))
        .map((h) => h.memberId),
    ]),
  );
}

/**
 * Whether transitions are on for this member. The member's access is read only
 * when the switch is on for some people.
 */
export async function transitionsOn(
  db: Database,
  memberId: string,
): Promise<boolean> {
  const some = (await switchState(db, "transitions")) === "some";
  return isOn(db, "transitions", some ? await loadAccess(db, memberId) : null);
}

/**
 * Keeps a position's transition in step with its holders after they change
 * this term or next. It starts once next term has holders who don't hold the
 * position now and it has holders now, and its task is on both terms'
 * holders' lists. One that hasn't finished goes when nobody is named for next
 * term, and stays when nobody holds the position any more: whoever comes in
 * still has its account to take over. A finished one stays as it is. When the last one leaving goes after
 * the incoming side ticked it off, that tick was all it waited for, so it
 * finishes. True while an unfinished one exists.
 */
export async function syncTransition(
  tx: Database,
  /** `called` names its task: see `loadPositionNames`. */
  position: { id: string; called: string },
  /** The terms its holders changed in. */
  ...termIds: string[]
): Promise<boolean> {
  const pair = await transitionTerms(tx);
  if (!pair || !termIds.some((t) => t === pair.from.id || t === pair.to.id)) {
    return false;
  }
  const [existing] = await tx
    .select({
      id: positionTransitions.id,
      taskId: positionTransitions.taskId,
      completedAt: positionTransitions.completedAt,
      someoneLeft: positionTransitions.someoneLeft,
    })
    .from(positionTransitions)
    .where(
      and(
        eq(positionTransitions.positionId, position.id),
        eq(positionTransitions.toTermId, pair.to.id),
      ),
    );
  if (existing?.completedAt) return false;
  /** Who ticked off the incoming side, while they're still on it. */
  let tickedBy: string | null = null;
  const people = await peopleIn(tx, position.id, pair.from.id, pair.to.id);
  const holdersNow = [...people.outgoing, ...people.staying];
  if (!people.incoming.length || (!holdersNow.length && !existing)) {
    // Its row, steps and ticks go with the task.
    if (existing) await tx.delete(tasks).where(eq(tasks.id, existing.taskId));
    return false;
  }
  if (existing) {
    // Steps and ticks by someone no longer on their side are undone, so
    // whoever took their place does their own.
    const done = await tx
      .select({
        step: positionTransitionSteps.step,
        by: positionTransitionSteps.doneByMemberId,
      })
      .from(positionTransitionSteps)
      .where(eq(positionTransitionSteps.transitionId, existing.id));
    const stale = done
      .filter(
        (d) =>
          sideOf(people, d.by ?? "") !==
          (d.step === "outgoing" ? "outgoing" : "incoming"),
      )
      .map((d) => d.step);
    // The incoming side ticks off once the account steps are done, so its tick
    // goes with them, whoever ticked.
    if (stale.some((s) => s !== "outgoing" && s !== "incoming")) {
      stale.push("incoming");
    }
    if (stale.length) {
      await tx
        .delete(positionTransitionSteps)
        .where(
          and(
            eq(positionTransitionSteps.transitionId, existing.id),
            inArray(positionTransitionSteps.step, stale),
          ),
        );
    }
    const tick = done.find((d) => d.step === "incoming");
    if (tick && !stale.includes(tick.step)) tickedBy = tick.by;
    // Whoever was in it and isn't now: a holder in its first term, or someone
    // coming in who had started on the account.
    const still = new Set([...holdersNow, ...people.incoming]);
    const gone = (
      await tx
        .select({ id: taskAudiences.memberId })
        .from(taskAudiences)
        .where(eq(taskAudiences.taskId, existing.taskId))
    ).filter(({ id }) => id && !still.has(id));
    const hadAccount = gone.some(({ id }) =>
      done.some(
        (d) => d.by === id && d.step !== "outgoing" && d.step !== "incoming",
      ),
    );
    if (
      !existing.someoneLeft &&
      gone.length &&
      (termIds.includes(pair.from.id) || hadAccount)
    ) {
      await tx
        .update(positionTransitions)
        .set({ someoneLeft: true })
        .where(eq(positionTransitions.id, existing.id));
    }
  }
  let taskId = existing?.taskId;
  if (!taskId) {
    // HQ makes it, so it's on nobody's Manage requirements list.
    const [task] = await tx
      .insert(tasks)
      .values({
        title: `Hand over ${position.called}`,
        termId: pair.from.id,
        dueOn: pair.from.endsOn,
        how: "transition",
      })
      .returning({ id: tasks.id });
    taskId = task.id;
    await tx.insert(positionTransitions).values({
      positionId: position.id,
      fromTermId: pair.from.id,
      toTermId: pair.to.id,
      taskId,
    });
  }
  await tx.delete(taskAudiences).where(eq(taskAudiences.taskId, taskId));
  await tx.insert(taskAudiences).values(
    [...holdersNow, ...people.incoming].map((memberId) => ({
      taskId,
      memberId,
    })),
  );
  if (existing && tickedBy && people.outgoing.length === 0) {
    await finishTransition(tx, existing, tickedBy);
    // Nobody pressed anything for it, so HQ did it.
    await recordAudit(tx, "hq", {
      action: "transitions.finish",
      summary: "Finished a hand-over",
      recordType: "position",
      recordId: position.id,
      recordName: position.called,
    });
    return false;
  }
  return true;
}

/**
 * Syncs the transitions of the positions whose holders changed, as each
 * change's term, while transitions are on for whoever changed them.
 */
export async function syncTransitions(
  tx: Database,
  changed: { positionId: string; termId: string }[],
  byMemberId: string,
) {
  if (changed.length === 0 || !(await transitionsOn(tx, byMemberId))) return;
  const live = await tx
    .select({ id: positions.id })
    .from(positions)
    .where(
      and(
        inArray(
          positions.id,
          changed.map((c) => c.positionId),
        ),
        isNull(positions.deletedAt),
      ),
    );
  const called = await loadPositionNames(tx);
  // Once each, with every term it changed in: someone taken off both is gone.
  for (const { id } of live) {
    await syncTransition(
      tx,
      { id, called: called.get(id)! },
      ...changed.filter((c) => c.positionId === id).map((c) => c.termId),
    );
  }
}

/** A transition row with what deciding on it needs. */
type Row = {
  id: string;
  taskId: string;
  positionId: string;
  positionName: string;
  groupId: string;
  accountEmail: string | null;
  fromTermId: string;
  toTermId: string;
  someoneLeft: boolean;
  completedAt: Date | null;
  completedByMemberId: string | null;
};

const rowColumns = {
  id: positionTransitions.id,
  taskId: positionTransitions.taskId,
  positionId: positionTransitions.positionId,
  groupId: positions.groupId,
  accountEmail: positions.accountEmail,
  fromTermId: positionTransitions.fromTermId,
  toTermId: positionTransitions.toTermId,
  someoneLeft: positionTransitions.someoneLeft,
  completedAt: positionTransitions.completedAt,
  completedByMemberId: positionTransitions.completedByMemberId,
};

/**
 * A transition for changing it, locked until the change commits so two ticks
 * at once can't both miss each other. Null when there's none.
 */
export async function lockTransition(
  tx: Database,
  transitionId: string,
): Promise<(Row & { endsOn: string; people: People; done: Set<Step> }) | null> {
  const [row] = await tx
    .select({ ...rowColumns, endsOn: terms.endsOn })
    .from(positionTransitions)
    .innerJoin(positions, eq(positions.id, positionTransitions.positionId))
    .innerJoin(terms, eq(terms.id, positionTransitions.fromTermId))
    .where(
      and(
        eq(positionTransitions.id, transitionId),
        isNull(positions.deletedAt),
      ),
    )
    .for("update", { of: positionTransitions });
  if (!row) return null;
  const [people, done, called] = await allIn(tx, [
    async () => peopleIn(tx, row.positionId, row.fromTermId, row.toTermId),
    async () => stepsDone(tx, row.id).then((s) => new Set(s.keys())),
    async () => loadPositionNames(tx),
  ]);
  return {
    ...row,
    positionName: called.get(row.positionId)!,
    people,
    done,
  };
}

/** The steps done so far, with who did each and when. */
async function stepsDone(
  db: Database,
  transitionId: string,
): Promise<Map<Step, { byId: string | null; at: Date }>> {
  const rows = await db
    .select()
    .from(positionTransitionSteps)
    .where(eq(positionTransitionSteps.transitionId, transitionId));
  return new Map(
    rows.map((r) => [r.step as Step, { byId: r.doneByMemberId, at: r.doneAt }]),
  );
}

/** What decides whether the position account changes hands or gets shared. */
type Leaving = {
  people: { outgoing: readonly unknown[] };
  someoneLeft: boolean;
};

/**
 * Whether the position account changes hands: someone is leaving, or left
 * since the hand-over began. Otherwise someone only joins the ones who have it.
 */
export const changesHands = (h: Leaving) =>
  h.people.outgoing.length > 0 || h.someoneLeft;

/** The account steps the incoming holders do. */
export const accountSteps = (h: Leaving): readonly AccountStep[] =>
  changesHands(h) ? ACCOUNT_STEPS : [JOINING_STEP];

/** Whether the incoming holders still have account steps to do. */
export const stepsLeft = (
  h: Leaving & { accountEmail: string | null },
  done: (step: AccountStep) => boolean,
) => h.accountEmail !== null && accountSteps(h).some((s) => !done(s));

/**
 * Finishes a transition now: from this moment the permission check moves the
 * position to the incoming holders, and its task is done for everyone in it.
 * False when it had already finished.
 */
export async function finishTransition(
  tx: Database,
  transition: { id: string; taskId: string },
  memberId: string,
): Promise<boolean> {
  const at = now();
  const finished = await tx
    .update(positionTransitions)
    .set({ completedAt: at, completedByMemberId: memberId })
    .where(
      and(
        eq(positionTransitions.id, transition.id),
        isNull(positionTransitions.completedAt),
      ),
    )
    .returning({ id: positionTransitions.id });
  if (finished.length === 0) return false;
  const everyone = await taskAudience(tx, transition.taskId);
  if (everyone.length) {
    await tx
      .insert(taskCompletions)
      .values(
        everyone.map((id) => ({
          taskId: transition.taskId,
          memberId: id,
          doneAt: at,
        })),
      )
      .onConflictDoNothing();
  }
  return true;
}

/** Done in the last 7 days before the term's last day reads as due soon. */
const DUE_SOON_DAYS = 7;

export type TransitionState =
  "not-started" | "in-progress" | "due-soon" | "done" | "closed";

export type Transition = {
  id: string;
  taskId: string;
  position: {
    id: string;
    name: string;
    groupId: string;
    accountEmail: string | null;
  };
  from: TermDates;
  to: TermDates;
  people: {
    outgoing: MemberName[];
    incoming: MemberName[];
    staying: MemberName[];
  };
  /** Someone who held it when this began doesn't now. */
  someoneLeft: boolean;
  /** Each step done, with who did it and when. */
  steps: Partial<Record<Step, { by: MemberName | null; at: Date }>>;
  completedAt: Date | null;
  completedBy: MemberName | null;
  state: TransitionState;
};

/** A transition as its task and its position's page show it, or null. */
export async function loadTransition(
  db: Database,
  where: { taskId: string } | { positionId: string; toTermId: string },
  /** Read once by whoever loads several. */
  positionNames?: Map<string, string>,
): Promise<Transition | null> {
  const [row] = await db
    .select(rowColumns)
    .from(positionTransitions)
    .innerJoin(positions, eq(positions.id, positionTransitions.positionId))
    .where(
      "taskId" in where
        ? eq(positionTransitions.taskId, where.taskId)
        : and(
            eq(positionTransitions.positionId, where.positionId),
            eq(positionTransitions.toTermId, where.toTermId),
          ),
    );
  if (!row) return null;
  const [people, done, called, termRows, today] = await allIn(db, [
    async () => peopleIn(db, row.positionId, row.fromTermId, row.toTermId),
    async () => stepsDone(db, row.id),
    async () => positionNames ?? loadPositionNames(db),
    async () =>
      db
        .select({
          id: terms.id,
          name: terms.name,
          startsOn: terms.startsOn,
          endsOn: terms.endsOn,
        })
        .from(terms)
        .where(inArray(terms.id, [row.fromTermId, row.toTermId])),
    async () => taskToday(db),
  ]);
  const from = termRows.find((t) => t.id === row.fromTermId)!;
  const to = termRows.find((t) => t.id === row.toTermId)!;
  const names = await loadMemberNames(db, [
    ...people.outgoing,
    ...people.incoming,
    ...people.staying,
    ...[...done.values()].flatMap((d) => d.byId ?? []),
    ...(row.completedByMemberId ? [row.completedByMemberId] : []),
  ]);
  const named = (ids: string[]) =>
    ids
      .flatMap((id) => names.get(id) ?? [])
      .sort((a, b) => a.name.localeCompare(b.name));
  const soon = format(addDays(parseISO(today), DUE_SOON_DAYS), "yyyy-MM-dd");
  const state: TransitionState = row.completedAt
    ? "done"
    : today > from.endsOn
      ? "closed"
      : from.endsOn <= soon
        ? "due-soon"
        : done.size
          ? "in-progress"
          : "not-started";
  return {
    id: row.id,
    taskId: row.taskId,
    position: {
      id: row.positionId,
      name: called.get(row.positionId)!,
      groupId: row.groupId,
      accountEmail: row.accountEmail,
    },
    from,
    to,
    people: {
      outgoing: named(people.outgoing),
      incoming: named(people.incoming),
      staying: named(people.staying),
    },
    someoneLeft: row.someoneLeft,
    steps: Object.fromEntries(
      [...done].map(([step, d]) => [
        step,
        { by: (d.byId && names.get(d.byId)) || null, at: d.at },
      ]),
    ),
    completedAt: row.completedAt,
    completedBy:
      (row.completedByMemberId && names.get(row.completedByMemberId)) || null,
    state,
  };
}
