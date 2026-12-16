import { and, count, countDistinct, eq, gt, notInArray } from "drizzle-orm";
import { z } from "zod";
import { parseDuration } from "../../lib/duration.ts";
import {
  nextRequirementColor,
  REQUIREMENT_COLORS,
} from "../../lib/requirement-colors.ts";
import type { Database } from "../db/index.ts";
import { now } from "../clock.ts";
import {
  credits,
  eventCredits,
  events,
  requirementParts,
  requirements,
  requirementTerms,
} from "../db/schema.ts";
import { currentTerm, KINDS, listRequirements } from "../requirements.ts";
import { defineAction, defineRead, InvalidInput, NotFound } from "./define.ts";

// Manage requirements. A requirement is made for the current term, and only
// a requirement set for the current term can be changed or deleted.

const PERMISSION = "set-requirements";
const FEATURE = "requirements";

const NAME_ERROR = "Give the requirement a name.";
const COUNT_ERROR = "Enter a whole number, like 6.";
const HOURS_ERROR = "Enter a length of time, like 1:30 or 1h 30m.";
// Placeholder copy, not yet worded by the designer.
const KIND_LOCKED =
  "Members already have credit for it, so how it's counted can't change.";

// The biggest count a cap can be; hours are bounded by parseDuration.
const MAX_COUNT = 100_000;

const part = z.string().trim().max(40);

const fields = {
  name: z.string().trim().min(1, NAME_ERROR).max(80),
  color: z.enum(REQUIREMENT_COLORS).optional(),
  kind: z.enum(KINDS),
  blockHandCredit: z.boolean().default(false),
  // What was typed in the cap field: a duration for hours, a whole number for
  // a count. Empty for no cap.
  cap: z.string().trim().max(40).nullish(),
};

type Fields = {
  kind: (typeof KINDS)[number];
  blockHandCredit: boolean;
  cap?: string | null;
};

/** The cap in the kind's unit, or an error for the cap field. */
function readCap(i: Fields): number | null | { error: string } {
  if (i.kind === "percentage" || i.blockHandCredit || !i.cap) return null;
  if (i.kind === "hours") return parseDuration(i.cap) ?? { error: HOURS_ERROR };
  if (!/^\d+$/.test(i.cap) || Number(i.cap) > MAX_COUNT) {
    return { error: COUNT_ERROR };
  }
  return Number(i.cap);
}

/** Checks the cap against the kind and swaps the typed text for its value. */
function withCap<T extends Fields>(i: T, ctx: z.RefinementCtx) {
  const cap = readCap(i);
  if (cap !== null && typeof cap === "object") {
    ctx.addIssue({ code: "custom", path: ["cap"], message: cap.error });
    return z.NEVER;
  }
  return { ...i, cap };
}

/** Part names in order, blanks dropped and repeats (in any letter case) kept once. */
function uniqueNames(names: string[]): string[] {
  const seen = new Set<string>();
  return names.filter((n) => {
    const key = n.toLowerCase();
    if (!n || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The current term's id; making or changing requirements needs one. */
async function termNow(tx: Database): Promise<string> {
  const term = await currentTerm(tx);
  if (!term) throw new NotFound("The current term");
  return term.id;
}

/** Refuses a requirement that isn't set for the current term. */
async function lockCurrent(tx: Database, id: string, termId: string) {
  const [row] = await tx
    .select({ id: requirements.id, kind: requirements.kind })
    .from(requirements)
    .innerJoin(
      requirementTerms,
      and(
        eq(requirementTerms.requirementId, requirements.id),
        eq(requirementTerms.termId, termId),
      ),
    )
    .where(eq(requirements.id, id))
    .for("update", { of: requirements });
  if (!row) throw new NotFound("That requirement in the current term");
  return row;
}

const audit = (summary: string) => (_input: unknown, r: Saved) => ({
  summary,
  recordType: "requirement",
  recordId: r.id,
  recordName: r.name,
});

type Saved = { id: string; name: string };

/**
 * Makes a requirement for the current term. The form sends a new id each
 * time it opens, so sending it twice makes one requirement. A color left out
 * is the first one none of the term's requirements uses.
 */
export const createRequirement = defineAction({
  name: "requirements.create",
  input: z
    .object({
      id: z.uuid().optional(),
      ...fields,
      parts: z.array(part).max(20).default([]),
    })
    .transform(withCap),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }): Promise<Saved> => {
    const termId = await termNow(tx);
    if (input.id) {
      const [made] = await tx
        .select({ id: requirements.id, name: requirements.name })
        .from(requirements)
        .where(eq(requirements.id, input.id));
      if (made) return made;
    }
    const color =
      input.color ??
      nextRequirementColor(
        (await listRequirements(tx, termId)).map((r) => r.color),
      );
    const [saved] = await tx
      .insert(requirements)
      .values({
        ...(input.id ? { id: input.id } : {}),
        name: input.name,
        color,
        kind: input.kind,
        handCreditBlocked: input.blockHandCredit,
        outsideCap: input.cap,
      })
      .returning({ id: requirements.id, name: requirements.name });
    await tx
      .insert(requirementTerms)
      .values({ requirementId: saved.id, termId });
    const names = uniqueNames(input.parts);
    if (names.length) {
      await tx.insert(requirementParts).values(
        names.map((name, position) => ({
          requirementId: saved.id,
          name,
          position,
        })),
      );
    }
    return saved;
  },
  audit: audit("Created a requirement"),
});

/**
 * Changes a requirement of the current term. A part sent with its id keeps
 * its credit when it's renamed; one sent as a name keeps the part of that
 * name, or is new. Parts left out are removed, and their credit stays with
 * the requirement.
 */
export const updateRequirement = defineAction({
  name: "requirements.update",
  input: z
    .object({
      id: z.uuid(),
      ...fields,
      parts: z
        .array(z.union([part, z.object({ id: z.uuid(), name: part })]))
        .max(20)
        .default([]),
    })
    .transform(withCap),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }): Promise<Saved> => {
    const termId = await termNow(tx);
    const was = await lockCurrent(tx, input.id, termId);

    if (was.kind !== input.kind) {
      const [{ n }] = await tx
        .select({ n: count() })
        .from(credits)
        .where(eq(credits.requirementId, input.id));
      if (n > 0) throw new InvalidInput("kind", KIND_LOCKED);
    }

    const [saved] = await tx
      .update(requirements)
      .set({
        name: input.name,
        ...(input.color ? { color: input.color } : {}),
        kind: input.kind,
        handCreditBlocked: input.blockHandCredit,
        outsideCap: input.cap,
      })
      .where(eq(requirements.id, input.id))
      .returning({ id: requirements.id, name: requirements.name });

    await saveParts(tx, input.id, input.parts);
    return saved;
  },
  audit: audit("Changed a requirement"),
});

async function saveParts(
  tx: Database,
  requirementId: string,
  sent: (string | { id: string; name: string })[],
) {
  const existing = await tx
    .select({ id: requirementParts.id, name: requirementParts.name })
    .from(requirementParts)
    .where(eq(requirementParts.requirementId, requirementId));
  const byId = new Map(existing.map((p) => [p.id, p]));
  const byName = new Map(existing.map((p) => [p.name.toLowerCase(), p]));

  const seen = new Set<string>();
  const wanted: { id?: string; name: string }[] = [];
  for (const p of sent) {
    const name = typeof p === "string" ? p : p.name;
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const id =
      typeof p === "string"
        ? byName.get(name.toLowerCase())?.id
        : byId.has(p.id)
          ? p.id
          : undefined;
    wanted.push({ id, name });
  }
  // A part is kept once even if it's sent twice.
  const kept = new Set<string>();
  const rows = wanted.map((w) => {
    if (w.id && kept.has(w.id)) return { name: w.name };
    if (w.id) kept.add(w.id);
    return w;
  });

  const keep = [...kept];
  await tx
    .delete(requirementParts)
    .where(
      and(
        eq(requirementParts.requirementId, requirementId),
        keep.length ? notInArray(requirementParts.id, keep) : undefined,
      ),
    );
  for (const [position, row] of rows.entries()) {
    if (row.id) {
      await tx
        .update(requirementParts)
        .set({ name: row.name, position })
        .where(eq(requirementParts.id, row.id));
    } else {
      await tx
        .insert(requirementParts)
        .values({ requirementId, name: row.name, position });
    }
  }
}

/** Deletes a requirement of the current term, with its credit for every term. */
export const deleteRequirement = defineAction({
  name: "requirements.delete",
  input: z.object({ id: z.uuid() }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }): Promise<Saved> => {
    await lockCurrent(tx, input.id, await termNow(tx));
    if ((await eventCounts(tx, input.id)).upcomingMainEvents > 0) {
      // Placeholder copy, not yet worded by the designer.
      throw new InvalidInput(
        "",
        "Upcoming events have it as their main requirement. Give them another main requirement first.",
      );
    }
    const [deleted] = await tx
      .delete(requirements)
      .where(eq(requirements.id, input.id))
      .returning({ id: requirements.id, name: requirements.name });
    return deleted;
  },
  audit: audit("Deleted a requirement"),
});

/**
 * The events that give the requirement credit, and the upcoming ones it's
 * the main requirement of, which block deleting it: an event always has one.
 */
async function eventCounts(db: Database, requirementId: string) {
  const [[all], [upcoming]] = await Promise.all([
    db
      .select({ n: countDistinct(eventCredits.eventId) })
      .from(eventCredits)
      .where(eq(eventCredits.requirementId, requirementId)),
    db
      .select({ n: count() })
      .from(eventCredits)
      .innerJoin(events, eq(events.id, eventCredits.eventId))
      .where(
        and(
          eq(eventCredits.requirementId, requirementId),
          eq(eventCredits.kind, "attending"),
          eq(eventCredits.position, 0),
          gt(events.endsAt, now()),
        ),
      ),
  ]);
  return { events: all!.n, upcomingMainEvents: upcoming!.n };
}

/**
 * What deleting a requirement would change, for the "Delete Service?"
 * confirmation: its credits and the members who have them, in every term,
 * the events that give it, and the upcoming ones it's the main requirement
 * of, which block deleting.
 */
export const describeRequirementDelete = defineRead({
  input: z.object({ id: z.uuid() }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ db, input }) => {
    const [found] = await db
      .select({ id: requirements.id })
      .from(requirements)
      .where(eq(requirements.id, input.id));
    if (!found) throw new NotFound("That requirement");
    const [{ n, members }] = await db
      .select({ n: count(), members: countDistinct(credits.memberId) })
      .from(credits)
      .where(eq(credits.requirementId, input.id));
    return { credits: n, members, ...(await eventCounts(db, input.id)) };
  },
});
