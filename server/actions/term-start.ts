import { and, eq, inArray, or } from "drizzle-orm";
import { z } from "zod";
import { getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import { now } from "../clock.ts";
import { termStartChoices, termStarts, terms } from "../db/schema.ts";
import type { Database } from "../db/index.ts";
import { can, loadAccess, type Access } from "../permissions/check.ts";
import { giversOnly, givesPermissions } from "../permissions/givers.ts";
import type { Permission } from "../permissions/list.ts";
import { loadTermReview } from "../term-review.ts";
import { startingTicks } from "../term-start.ts";
import {
  Closed,
  defineAction,
  Forbidden,
  InvalidInput,
  lockLastAdminCheck,
  NotFound,
} from "./define.ts";

// Reviewing what carries over to a term before HQ starts it. Saving changes
// nothing in either term: the choices wait for the start.

const choice = z.union([
  z
    .object({ positionId: z.uuid(), memberId: z.uuid(), carry: z.boolean() })
    .strict(),
  z.object({ grantId: z.uuid(), carry: z.boolean() }).strict(),
  z.object({ requirementId: z.uuid(), carry: z.boolean() }).strict(),
]);
export type ReviewChoice = z.output<typeof choice>;

const NEEDS = {
  position: "manage-groups-and-positions",
  grant: "change-permissions",
  requirement: "set-requirements",
} as const satisfies Record<string, Permission>;

const kindOf = (c: ReviewChoice) =>
  "positionId" in c ? "position" : "grantId" in c ? "grant" : "requirement";
const keyOf = (c: ReviewChoice) =>
  "positionId" in c
    ? `${c.positionId} ${c.memberId}`
    : "grantId" in c
      ? c.grantId
      : c.requirementId;

/** Saves which of last term's holders, roles and requirements carry over. */
export const reviewStart = defineAction({
  name: "terms.review-start",
  input: z.object({
    termId: z.uuid(),
    /** When the page they're saving from was last saved, or null for never. */
    seenReviewedAt: z.iso.datetime().nullable(),
    /** The term the page listed, which can change as terms come and go. */
    fromTermId: z.uuid().optional(),
    choices: z.array(choice).max(2000),
  }),
  permission: "change-chapter-settings",
  feature: "start-a-term",
  run: async ({ tx, actor, input }) => {
    // The order starting a term takes them in, so it either sees these
    // choices or has started before they're read.
    await lockLastAdminCheck(tx);
    // What they may do can have changed while this waited.
    const access = await loadAccess(tx, actor.memberId);
    if (!can(access, "change-chapter-settings")) throw new Forbidden();
    const [term] = await tx
      .select({ id: terms.id, name: terms.name })
      .from(terms)
      .where(eq(terms.id, input.termId))
      .for("update");
    if (!term) throw new NotFound("That term");
    const review = await loadTermReview(tx, term.id);
    if (review.state === "left-alone" && review.because === "source-deleted") {
      // Placeholder copy, not yet worded by the designer.
      throw new InvalidInput(
        "fromTermId",
        `The term ${term.name} would carry over was deleted. Your choices weren't saved.`,
      );
    }
    if (review.state !== "carries" || review.carryOver.started) {
      throw new Closed("That term");
    }
    const { reviewed, requirementsMoved } = review.carryOver;
    if ((reviewed?.at.toISOString() ?? null) !== input.seenReviewedAt) {
      const { timeZone } = await getChapterSettings(tx);
      throw new InvalidInput(
        "seenReviewedAt",
        `${reviewed?.by ?? "Someone"} saved this at ${reviewed && formatChapterTime(reviewed.at, timeZone, "h:mm a")}, after you opened it. Your choices weren't saved.`,
      );
    }

    const { from } = review.carryOver;
    if (input.fromTermId && input.fromTermId !== from.id) {
      // Placeholder copy, not yet worded by the designer.
      throw new InvalidInput(
        "fromTermId",
        `${term.name} now carries over from ${from.name}. Your choices weren't saved.`,
      );
    }

    // One that's no longer there, such as a holder taken off since the page
    // opened, has nothing to save.
    const ticks = await startingTicks(tx, term.id, from);
    const sent = input.choices.flatMap((c) => {
      const tick = ticks.get(keyOf(c));
      if (!tick) return [];
      // Already carried over, so there's nothing left to choose.
      if (kindOf(c) === "requirement" && requirementsMoved) return [];
      return { choice: c, ...tick };
    });
    const theirs = sent.filter(({ choice: c }) =>
      can(access, NEEDS[kindOf(c)]),
    );
    if (sent.some((s) => s.choice.carry !== s.carry && !theirs.includes(s))) {
      throw new Forbidden();
    }

    await checkGivers(
      tx,
      access,
      [from.id, term.id],
      theirs.flatMap(({ choice: c, carry }) =>
        "positionId" in c && c.carry !== carry ? c.positionId : [],
      ),
    );

    // What the page didn't send, a part they can't change say, stays.
    const ids = (kind: ReturnType<typeof kindOf>) =>
      theirs.flatMap(({ choice: c }) => (kindOf(c) === kind ? keyOf(c) : []));
    const people = theirs.flatMap(({ choice: c }) =>
      "positionId" in c
        ? and(
            eq(termStartChoices.positionId, c.positionId),
            eq(termStartChoices.memberId, c.memberId),
          )
        : [],
    );
    await tx
      .delete(termStartChoices)
      .where(
        and(
          eq(termStartChoices.termId, term.id),
          or(
            ...people,
            inArray(termStartChoices.grantId, ids("grant")),
            inArray(termStartChoices.requirementId, ids("requirement")),
          ),
        ),
      );
    const saved = {
      reviewedAt: now(),
      reviewedByMemberId: actor.memberId,
      reviewedFromTermId: from.id,
    };
    // Someone testing the feature can be the first to touch the term. HQ
    // doesn't start it until it's settled.
    await tx
      .insert(termStarts)
      .values({ termId: term.id, ...saved })
      .onConflictDoUpdate({ target: termStarts.termId, set: saved });
    // Every one, as they saw it, so a status that changes later doesn't bring
    // back someone they left out.
    if (theirs.length) {
      await tx.insert(termStartChoices).values(
        theirs.map(({ choice: c, starts }) => ({
          termId: term.id,
          ...c,
          startedTicked: starts,
        })),
      );
    }
    return term;
  },
  audit: (_input, term) => ({
    summary: `Reviewed what carries over to ${term.name}`,
    recordType: "term",
    recordId: term.id,
    recordName: term.name,
  }),
});

/**
 * Refuses to change whether someone keeps a position that lets its holders
 * change permissions, for someone who can't change them: only those who can
 * decide who else does.
 */
async function checkGivers(
  tx: Database,
  access: Access,
  termIds: string[],
  positionIds: string[],
): Promise<void> {
  if (can(access, "change-permissions")) return;
  const giving = await givesPermissions(tx, positionIds, termIds);
  if (!giving.length) return;
  const causes = { people: [], back: false, positions: giving, statuses: [] };
  throw new InvalidInput(
    "",
    await giversOnly(tx, access, causes, "assign-positions"),
  );
}
