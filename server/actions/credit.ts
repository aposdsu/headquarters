import { and, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { parseDuration } from "../../lib/duration.ts";
import { listCredits } from "../credit.ts";
import type { Database } from "../db/index.ts";
import {
  credits,
  members,
  requirementParts,
  requirements,
  requirementTerms,
} from "../db/schema.ts";
import { holdMembership } from "../members/lock.ts";
import { loadMemberNames } from "../members/name.ts";
import { currentTerm } from "../requirements.ts";
import { amountOf, tellCreditChanged } from "../notifications/credit.ts";
import { defineAction, Forbidden, InvalidInput, NotFound } from "./define.ts";

// Credit added by hand: an officer with "Add credit by hand" adds or deletes
// a member's credit on a requirement of the current term. Members never
// write their own credit, and a requirement can block hand entry so its
// credit comes only from events.

const PERMISSION = "add-credit-by-hand";
const FEATURE = "requirements";

const HOURS_ERROR = "Enter a length of time, like 1:30 or 1h 30m.";
const COUNT_ERROR = "Enter a whole number, like 6.";
const NOTE_ERROR = "Add a note.";
// The biggest count one credit can be; hours are bounded by parseDuration.
const MAX_COUNT = 100_000;

type Kind = "hours" | "count" | "percentage" | "counter";

/** The amount typed, in the kind's unit, or null when it can't be read. */
function readAmount(kind: Kind, typed: string): number | null {
  if (kind === "hours") {
    const minutes = parseDuration(typed);
    return minutes ? minutes : null;
  }
  if (!/^\d+$/.test(typed)) return null;
  const n = Number(typed);
  return n > 0 && n <= MAX_COUNT ? n : null;
}

/** The requirement, locked, as set for the current term; hand credit needs one. */
async function currentRequirement(tx: Database, id: string) {
  const term = await currentTerm(tx);
  if (!term) throw new NotFound("The current term");
  const [r] = await tx
    .select({
      id: requirements.id,
      name: requirements.name,
      kind: requirements.kind,
      blocked: requirements.handCreditBlocked,
      cap: requirements.outsideCap,
    })
    .from(requirements)
    .innerJoin(
      requirementTerms,
      and(
        eq(requirementTerms.requirementId, requirements.id),
        eq(requirementTerms.termId, term.id),
      ),
    )
    .where(eq(requirements.id, id))
    // Two officers adding credit at once each see the other's, so the
    // "only 1h counts" answer is right.
    .for("update", { of: requirements });
  if (!r) throw new NotFound("That requirement in the current term");
  return { ...r, kind: r.kind as Kind, termId: term.id };
}

type Added = {
  id: string;
  requirementName: string;
  memberName: string;
  /** What was typed, in the requirement's unit. */
  entered: number;
  /** How much of it counts, after the cap on outside credit. */
  counted: number;
  /** Sent again: it was already added, so nothing changed. */
  again: boolean;
};

/**
 * Adds credit by hand for one member on a requirement of the current term.
 * The form sends a new id each time it opens, so sending it twice adds one
 * credit. The whole amount is saved; how much counts is worked out from the
 * cap whenever progress is read.
 */
export const addCredit = defineAction({
  name: "credit.add",
  input: z.object({
    id: z.uuid().optional(),
    requirementId: z.uuid(),
    memberId: z.uuid(),
    partId: z.uuid().nullish(),
    amount: z.string().trim().max(40),
    note: z.string().trim().min(1, NOTE_ERROR).max(500),
  }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, actor, input }): Promise<Added> => {
    if (input.memberId === actor.memberId) throw new Forbidden();
    const r = await currentRequirement(tx, input.requirementId);
    const names = await loadMemberNames(tx, [input.memberId]);
    const memberName = names.get(input.memberId)?.name;
    if (!memberName) throw new NotFound("That member");
    await holdMembership(tx, [input.memberId]);
    const [gone] = await tx
      .select({ id: members.id })
      .from(members)
      .where(and(eq(members.id, input.memberId), isNotNull(members.deletedAt)));
    if (gone) {
      // Placeholder copy, not yet worded by the designer.
      throw new InvalidInput(
        "memberId",
        `${memberName}'s account was deleted, so credit can't be added for them.`,
      );
    }

    // Hand credit the member already has here. A new credit counts after
    // all of it, up to the cap.
    const mine = await listCredits(tx, {
      requirementId: r.id,
      termId: r.termId,
      memberId: input.memberId,
    });
    const added = (
      id: string,
      entered: number,
      counted: number,
      again = false,
    ): Added => ({
      id,
      requirementName: r.name,
      memberName,
      entered,
      counted,
      again,
    });

    if (input.id) {
      const [made] = await tx
        .select({ id: credits.id, amount: credits.amount })
        .from(credits)
        .where(eq(credits.id, input.id));
      if (made) {
        const again = mine.find((c) => c.id === made.id)?.counted;
        return added(made.id, made.amount, again ?? made.amount, true);
      }
    }
    if (r.blocked) {
      throw new InvalidInput(
        "requirementId",
        `Hand entry is off for ${r.name}.`,
      );
    }
    const amount = readAmount(r.kind, input.amount);
    if (amount === null) {
      throw new InvalidInput(
        "amount",
        r.kind === "hours" ? HOURS_ERROR : COUNT_ERROR,
      );
    }
    if (input.partId) {
      const [part] = await tx
        .select({ id: requirementParts.id })
        .from(requirementParts)
        .where(
          and(
            eq(requirementParts.id, input.partId),
            eq(requirementParts.requirementId, r.id),
          ),
        );
      if (!part) throw new NotFound("That part");
    }
    const [saved] = await tx
      .insert(credits)
      .values({
        ...(input.id ? { id: input.id } : {}),
        requirementId: r.id,
        termId: r.termId,
        memberId: input.memberId,
        partId: input.partId ?? null,
        amount,
        addedByMemberId: actor.memberId,
        note: input.note,
      })
      .returning({ id: credits.id });
    const handSoFar = mine
      .filter((c) => !c.fromEvent)
      .reduce((sum, c) => sum + c.amount, 0);
    const counted =
      r.cap === null
        ? amount
        : Math.min(amount, Math.max(0, r.cap - handSoFar));
    await tellCreditChanged(tx, {
      key: `credit-added:${saved.id}`,
      memberId: input.memberId,
      actorId: actor.memberId,
      verb: "added",
      amounts: [await amountOf(tx, r.id, amount)],
      why: input.note,
    });
    return added(saved.id, amount, counted);
  },
  audit: (_input, added) =>
    added.again
      ? null
      : {
          summary: "Added credit by hand",
          recordType: "credit",
          recordId: added.id,
          recordName: `${added.requirementName} for ${added.memberName}`,
        },
});

/**
 * Deletes a credit added by hand on a requirement of the current term. Past
 * terms can't be changed, and nobody deletes their own credit.
 */
export const deleteCredit = defineAction({
  name: "credit.delete",
  input: z.object({ id: z.uuid() }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    const [found] = await tx
      .select({
        requirementId: credits.requirementId,
        memberId: credits.memberId,
      })
      .from(credits)
      .where(eq(credits.id, input.id));
    if (!found) throw new NotFound("That credit");
    if (found.memberId === actor.memberId) throw new Forbidden();
    const r = await currentRequirement(tx, found.requirementId);
    // Credit from an event goes only by reopening the event.
    const [deleted] = await tx
      .delete(credits)
      .where(
        and(
          eq(credits.id, input.id),
          eq(credits.termId, r.termId),
          eq(credits.source, "hand"),
        ),
      )
      .returning({
        id: credits.id,
        memberId: credits.memberId,
        amount: credits.amount,
        note: credits.note,
      });
    if (!deleted) throw new NotFound("That credit in the current term");
    await tellCreditChanged(tx, {
      key: `credit-removed:${deleted.id}`,
      memberId: deleted.memberId,
      actorId: actor.memberId,
      verb: "removed",
      amounts: [await amountOf(tx, found.requirementId, deleted.amount)],
      why: deleted.note ?? r.name,
    });
    const memberName =
      (await loadMemberNames(tx, [deleted.memberId])).get(deleted.memberId)
        ?.name ?? "";
    return { id: deleted.id, requirementName: r.name, memberName };
  },
  audit: (_input, d) => ({
    summary: "Deleted credit added by hand",
    recordType: "credit",
    recordId: d.id,
    recordName: `${d.requirementName} for ${d.memberName}`,
  }),
});
