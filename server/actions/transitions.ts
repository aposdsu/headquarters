import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { positionTransitionSteps } from "../db/schema.ts";
import { loadAccess } from "../permissions/check.ts";
import { stepsFirst } from "../../lib/hand-over.ts";
import { taskToday } from "../tasks.ts";
import {
  ACCOUNT_STEPS,
  accountSteps,
  finishTransition,
  JOINING_STEP,
  lockTransition,
  sideOf,
  stepsLeft,
} from "../transitions.ts";
import {
  Closed,
  defineAction,
  Forbidden,
  InvalidInput,
  NotFound,
} from "./define.ts";

// Transitions between terms: the incoming holders do the position account's
// steps, then one outgoing and one incoming holder each tick it off, which
// finishes it. Admins and the executive board can finish it for them. Every
// rule is checked against the transition in `run`, since who may act depends
// on who holds the position. Finishing moves permissions, so the ones that
// can finish it keep someone able to change permissions.

const FEATURE = "transitions" as const;

const transitionInput = z.object({ transitionId: z.uuid() }).strict();

/** The transition for changing, refusing one that's gone or whose term has ended. */
async function openTransition(
  tx: Parameters<typeof lockTransition>[0],
  transitionId: string,
) {
  const transition = await lockTransition(tx, transitionId);
  if (!transition) throw new NotFound("That transition");
  if (!transition.completedAt && (await taskToday(tx)) > transition.endsOn) {
    throw new Closed("That transition");
  }
  return transition;
}

/** What an action returns and audits: the position the transition is for. */
const named = (h: { positionId: string; positionName: string }) => ({
  positionId: h.positionId,
  positionName: h.positionName,
});

const audit = (
  summary: string,
  r: { positionId: string; positionName: string },
) => ({
  summary,
  recordType: "position",
  recordId: r.positionId,
  recordName: r.positionName,
});

/**
 * An incoming holder ticks or unticks one of the position account's steps.
 * Once the incoming side has ticked the transition off, the steps stay.
 */
export const markTransitionStep = defineAction({
  name: "transitions.mark-step",
  input: transitionInput.extend({
    step: z.enum([...ACCOUNT_STEPS, JOINING_STEP]),
    done: z.boolean(),
  }),
  // An incoming holder; checked against the transition in `run`.
  permission: "any-member",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const h = await openTransition(tx, input.transitionId);
    if (!h.accountEmail || !accountSteps(h.people).includes(input.step)) {
      throw new NotFound("That step");
    }
    if (!h.people.incoming.includes(actor.memberId)) throw new Forbidden();
    if (h.completedAt || h.done.has("incoming")) {
      throw new Closed("That transition");
    }
    const changed = input.done
      ? await tx
          .insert(positionTransitionSteps)
          .values({
            transitionId: h.id,
            step: input.step,
            doneByMemberId: actor.memberId,
          })
          .onConflictDoNothing()
          .returning({ step: positionTransitionSteps.step })
      : await tx
          .delete(positionTransitionSteps)
          .where(
            and(
              eq(positionTransitionSteps.transitionId, h.id),
              eq(positionTransitionSteps.step, input.step),
            ),
          )
          .returning({ step: positionTransitionSteps.step });
    return { ...named(h), changed: changed.length > 0 };
  },
  audit: (input, r) =>
    r.changed
      ? audit(
          input.done
            ? "Did a hand-over account step"
            : "Undid a hand-over account step",
          r,
        )
      : null,
});

/**
 * An outgoing or incoming holder ticks off their side; an incoming holder
 * only once the account steps are done. The second side's tick finishes it.
 * Ticking again, or after it finished, changes nothing.
 */
export const tickOffTransition = defineAction({
  name: "transitions.tick-off",
  input: transitionInput,
  // A holder on either side; checked against the transition in `run`.
  permission: "any-member",
  feature: FEATURE,
  lastAdminCheck: true,
  run: async ({ tx, actor, input }) => {
    const h = await openTransition(tx, input.transitionId);
    const side = sideOf(h.people, actor.memberId);
    if (!side) throw new Forbidden();
    if (h.completedAt || h.done.has(side)) {
      return { ...named(h), ticked: false, finished: false };
    }
    if (
      side === "incoming" &&
      stepsLeft(h, (step) => h.done.has(step) || undefined)
    ) {
      throw new InvalidInput("", stepsFirst(h.people));
    }
    await tx.insert(positionTransitionSteps).values({
      transitionId: h.id,
      step: side,
      doneByMemberId: actor.memberId,
    });
    // With nobody leaving, the incoming side's tick is all it needs.
    const otherDone =
      side === "incoming"
        ? h.done.has("outgoing") || h.people.outgoing.length === 0
        : h.done.has("incoming");
    const finished =
      otherDone && (await finishTransition(tx, h, actor.memberId));
    return { ...named(h), ticked: true, finished };
  },
  audit: (_input, r) =>
    r.ticked
      ? audit(r.finished ? "Finished a hand-over" : "Ticked off a hand-over", r)
      : null,
});

/**
 * Finishes a transition without waiting for its holders, when an outgoing
 * holder isn't available. Only admins and the executive board may.
 */
export const completeTransition = defineAction({
  name: "transitions.complete",
  input: transitionInput,
  // Admins and the executive board; checked in `run`, since it's who they
  // are rather than a permission.
  permission: "any-member",
  feature: FEATURE,
  lastAdminCheck: true,
  run: async ({ tx, actor, input }) => {
    const access = await loadAccess(tx, actor.memberId);
    if (!access.isAdmin && !access.onExecutiveBoard) throw new Forbidden();
    const h = await openTransition(tx, input.transitionId);
    const finished = await finishTransition(tx, h, actor.memberId);
    return { ...named(h), finished };
  },
  audit: (_input, r) =>
    r.finished ? audit("Finished a hand-over for its holders", r) : null,
});
