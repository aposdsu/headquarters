import {
  and,
  count,
  countDistinct,
  eq,
  gt,
  inArray,
  isNull,
  notInArray,
} from "drizzle-orm";
import { z } from "zod";
import { parseDuration } from "../../lib/duration.ts";
import {
  nextRequirementColor,
  REQUIREMENT_COLORS,
} from "../../lib/requirement-colors.ts";
import type { Database } from "../db/index.ts";
import {
  accountTypes,
  calendars,
  credits,
  eventCredits,
  events,
  memberAccountTypes,
  members,
  requirementOverrides,
  requirementParts,
  requirements,
  requirementTargets,
  requirementTerms,
} from "../db/schema.ts";
import { loadMemberNames, memberName } from "../members/name.ts";
import { loadPhotoUrls } from "../members/photos.ts";
import {
  chapterTypes,
  currentTerm,
  inChapter,
  KINDS,
  type Kind,
  listRequirements,
  ownTargets,
} from "../requirements.ts";
import { readAmount, resolveTargets } from "../../lib/targets.ts";
import { now } from "../clock.ts";
import { progressChange } from "../progress.ts";
import {
  googleDeleteNeeded,
  otherCalendarColors,
  queueRequirementCalendarDelete,
  saveRequirementCalendar,
} from "../calendars.ts";
import { checkCalendarNameFree } from "./calendars.ts";
import { defineAction, defineRead, InvalidInput, NotFound } from "./define.ts";
import { allIn } from "../in-turn.ts";

// Manage requirements. A requirement is made for the current term, and only
// a requirement set for the current term can be changed or deleted.

const PERMISSION = "set-requirements";
const FEATURE = "requirements";

const NAME_ERROR = "Give the requirement a name.";
const COUNT_ERROR = "Enter a whole number, like 6.";
const HOURS_ERROR = "Enter a length of time, like 1:30 or 1h 30m.";
const KIND_LOCKED =
  "Members already have credit for this requirement, so how it's counted can't change.";

const REASON_ERROR = 'Say why, like "Studying abroad until April".';
const NOT_A_TYPE = "Required amounts can only be set for account types.";

// The biggest count a cap can be; hours are bounded by parseDuration.
const MAX_COUNT = 100_000;

const part = z.string().trim().max(40);

/** What was typed for each account type: empty or null for none of its own. */
const targetList = z
  .array(
    z.object({
      accountTypeId: z.uuid(),
      amount: z.string().trim().max(40).nullish(),
    }),
  )
  .max(100);

type TypedTargets = z.output<typeof targetList>;

/**
 * The targets typed in the form as amounts by account type id, or refused
 * for the targets field. A counter-only requirement has none.
 */
async function readTargets(
  db: Database,
  kind: Kind,
  typed: TypedTargets,
): Promise<Map<string, number>> {
  const own = new Map<string, number>();
  if (kind === "counter") return own;
  const sent = typed.filter((t) => t.amount);
  if (!sent.length) return own;
  const types = await db
    .select({ id: accountTypes.id, name: accountTypes.name })
    .from(accountTypes)
    .where(
      and(
        inArray(
          accountTypes.id,
          sent.map((t) => t.accountTypeId),
        ),
        isNull(accountTypes.deletedAt),
      ),
    );
  const names = new Map(types.map((t) => [t.id, t.name]));
  for (const t of sent) {
    const name = names.get(t.accountTypeId);
    if (!name) throw new InvalidInput("targets", NOT_A_TYPE);
    const amount = readAmount(kind, t.amount!, name);
    if (typeof amount === "object") {
      throw new InvalidInput("targets", amount.error);
    }
    own.set(t.accountTypeId, amount);
  }
  return own;
}

/** Replaces a requirement's targets for a term with these. */
async function saveTargets(
  tx: Database,
  requirementId: string,
  termId: string,
  own: Map<string, number>,
) {
  await tx
    .delete(requirementTargets)
    .where(
      and(
        eq(requirementTargets.requirementId, requirementId),
        eq(requirementTargets.termId, termId),
      ),
    );
  if (own.size) {
    await tx.insert(requirementTargets).values(
      [...own].map(([accountTypeId, amount]) => ({
        requirementId,
        termId,
        accountTypeId,
        amount,
      })),
    );
  }
}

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

/** The cap typed, in the kind's unit, or an error for the cap field. */
function readCap(i: Fields): number | null | { error: string } {
  if (i.kind === "percentage" || i.blockHandCredit || !i.cap) return null;
  if (i.kind === "hours") return parseDuration(i.cap) ?? { error: HOURS_ERROR };
  if (!/^\d+$/.test(i.cap) || Number(i.cap) > MAX_COUNT) {
    return { error: COUNT_ERROR };
  }
  return Number(i.cap);
}

/**
 * The cap a save leaves, given the one typed. The form hides the field while
 * hand entry is blocked: the saved cap stays then, since credit already added
 * by hand still counts up to it. A new kind has another unit, so the old cap
 * can't stay.
 */
const capToSave = <C>(
  was: { kind: string; cap: number | null },
  to: { kind: string; blockHandCredit: boolean },
  typed: C,
) => (to.blockHandCredit && was.kind === to.kind ? was.cap : typed);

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
    .select({
      id: requirements.id,
      kind: requirements.kind,
      cap: requirements.outsideCap,
    })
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

const audit = (summary: string) => (_input: unknown, r: Saved) =>
  r.repeat
    ? null
    : {
        summary,
        recordType: "requirement",
        recordId: r.id,
        recordName: r.name,
      };

/** `repeat` when the first try had made it already. */
type Saved = { id: string; name: string; repeat?: true };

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
      targets: targetList.optional(),
    })
    .transform(withCap),
  permission: PERMISSION,
  feature: FEATURE,
  once: (input) => input,
  run: async ({ tx, actor, input }): Promise<Saved> => {
    const termId = await termNow(tx);
    if (input.id) {
      const [made] = await tx
        .select({ id: requirements.id, name: requirements.name })
        .from(requirements)
        .where(eq(requirements.id, input.id));
      if (made) return { ...made, repeat: true };
    }
    // Its calendar takes its name, and no two calendars share one.
    await checkCalendarNameFree(tx, input.name);
    const color =
      input.color ??
      nextRequirementColor([
        ...(await listRequirements(tx, termId)).map((r) => r.color),
        ...(await otherCalendarColors(tx)),
      ]);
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
    if (input.targets) {
      const own = await readTargets(tx, input.kind, input.targets);
      await saveTargets(tx, saved.id, termId, own);
    }
    await saveRequirementCalendar(tx, saved.id, actor.memberId);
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
      targets: targetList.optional(),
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
    const [calendar] = await tx
      .select({ id: calendars.id })
      .from(calendars)
      .where(eq(calendars.requirementId, input.id));
    await checkCalendarNameFree(tx, input.name, calendar?.id);

    const [saved] = await tx
      .update(requirements)
      .set({
        name: input.name,
        ...(input.color ? { color: input.color } : {}),
        kind: input.kind,
        handCreditBlocked: input.blockHandCredit,
        outsideCap: capToSave(was, input, input.cap),
      })
      .where(eq(requirements.id, input.id))
      .returning({ id: requirements.id, name: requirements.name });

    await saveParts(tx, input.id, input.parts);
    // Amounts and adjustments are in the kind's unit, so a new kind drops
    // them in every term (it can only change before anyone has credit).
    if (was.kind !== input.kind) {
      await tx
        .delete(requirementTargets)
        .where(eq(requirementTargets.requirementId, input.id));
      await tx
        .delete(requirementOverrides)
        .where(eq(requirementOverrides.requirementId, input.id));
    }
    if (input.targets || was.kind !== input.kind) {
      const own = await readTargets(tx, input.kind, input.targets ?? []);
      await saveTargets(tx, input.id, termId, own);
    }
    await saveRequirementCalendar(tx, input.id);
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
      throw new InvalidInput(
        "",
        "Upcoming events have this requirement as their main one. Give them another main requirement first.",
      );
    }
    await queueRequirementCalendarDelete(tx, input.id);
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
  const [[all], [upcoming]] = await allIn(db, [
    async () =>
      db
        .select({ n: countDistinct(eventCredits.eventId) })
        .from(eventCredits)
        .where(eq(eventCredits.requirementId, requirementId)),
    async () =>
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
    // Its calendar goes too: every calendar of a requirement is for
    // everyone in the chapter, so everyone loses it.
    const [calendar] = await db
      .select({
        name: calendars.name,
        googleCalendarId: calendars.googleCalendarId,
      })
      .from(calendars)
      .where(eq(calendars.requirementId, input.id));
    return {
      credits: n,
      members,
      ...(await eventCounts(db, input.id)),
      calendar: calendar
        ? {
            name: calendar.name,
            whoLosesIt: "everyone" as const,
            // Google never had it, so nothing goes from there.
            ...(!(await googleDeleteNeeded(db, calendar)) && {
              onlyInHq: true,
            }),
          }
        : null,
    };
  },
});

const targetsInput = z.object({ id: z.uuid(), targets: targetList });

/**
 * Sets what each account type owes for a requirement this term, replacing
 * the term's whole set: a type left out, or sent empty, takes the amount of
 * the type it builds on. Only account types can owe: groups and positions
 * never add requirements.
 */
export const setRequirementTargets = defineAction({
  name: "requirements.set-targets",
  input: targetsInput,
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }): Promise<Saved> => {
    const termId = await termNow(tx);
    const was = await lockCurrent(tx, input.id, termId);
    const own = await readTargets(tx, was.kind as Kind, input.targets);
    await saveTargets(tx, input.id, termId, own);
    const [saved] = await tx
      .select({ id: requirements.id, name: requirements.name })
      .from(requirements)
      .where(eq(requirements.id, input.id));
    return saved;
  },
  audit: audit("Changed required amounts"),
});

type Named = {
  id: string;
  name: string;
  initials: string;
  photoUrl: string | null;
};

export type TargetChange = {
  /** How many members would owe a different amount. */
  members: number;
  /**
   * How many more members would be behind, below 0 for fewer: the count over
   * the requirement's progress table. Left out when nothing changes.
   */
  moreBehind?: number;
  /** A new cap that changes how much credit counts, and for how many members. */
  cap?: { from: number | null; to: number | null; members: number };
  /** How it was counted, when the change counts it another way; `from` amounts are in its unit. */
  wasKind?: Kind;
  /**
   * How many adjusted members keep their own amount while their account type's
   * changes. Left out when there are none.
   */
  keepOwn?: number;
  /** Members whose adjustment is removed because how it's counted changes. */
  unadjusted?: Named[];
  /** One row per account type whose own amount changes. */
  changes: {
    accountTypeId: string;
    name: string;
    /** Its own amount before and after, in the kind's unit; null for none. */
    from: number | null;
    to: number | null;
    /** What its members owe before and after, from up its chain when it has none. */
    owedFrom: number | null;
    owedTo: number | null;
    /** Its members this term who'd owe a different amount. */
    members: Named[];
    /** Members of types that take their amount from this one, who'd owe a different amount too. */
    following: Named[];
  }[];
};

/**
 * Who saving these targets and this cap would change what they owe or what
 * counts for them, and how many more would be behind, for "Save new required
 * amounts?" and "Save the new cap?". Members with an override owe the same either way, so
 * they're left out of the rows; when how it's counted changes too, every
 * override is dropped, so they're listed apart. Saves nothing.
 */
export const describeTargetChange = defineRead({
  // `kind` is the form's, when it changes how the requirement is counted too.
  // The cap is what was typed; left out, it stays as it is.
  input: targetsInput.extend({
    kind: z.enum(KINDS).optional(),
    cap: fields.cap,
    blockHandCredit: fields.blockHandCredit,
  }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ db, input }): Promise<TargetChange> => {
    const term = await currentTerm(db);
    const [found] = term
      ? await db
          .select({ kind: requirements.kind, cap: requirements.outsideCap })
          .from(requirements)
          .innerJoin(
            requirementTerms,
            and(
              eq(requirementTerms.requirementId, requirements.id),
              eq(requirementTerms.termId, term.id),
            ),
          )
          .where(eq(requirements.id, input.id))
      : [];
    if (!term || !found)
      throw new NotFound("That requirement in the current term");
    const wasKind = found.kind as Kind;
    const kind = input.kind ?? wasKind;
    const kindChanges = kind !== wasKind;
    const cap = capToSave(
      { kind: wasKind, cap: found.cap },
      { kind, blockHandCredit: input.blockHandCredit },
      input.cap === undefined ? found.cap : readCap({ ...input, kind }),
    );
    // The form checks the cap before asking; an unreadable one changes nothing.
    if (typeof cap === "object" && cap) return { members: 0, changes: [] };
    // A new kind has no credit yet, so its cap changes what counts for nobody.
    const capChanges = !kindChanges && cap !== found.cap;
    let after: Map<string, number>;
    try {
      after = await readTargets(db, kind, input.targets);
    } catch (error) {
      // The form checks amounts before asking; an unreadable one changes nothing.
      if (error instanceof InvalidInput) return { members: 0, changes: [] };
      throw error;
    }
    const [types, before] = await allIn(db, [
      async () => chapterTypes(db),
      async () => ownTargets(db, input.id, term.id),
    ]);
    const changed = types.filter((t) =>
      kindChanges
        ? before.has(t.id) || after.has(t.id)
        : before.get(t.id) !== after.get(t.id),
    );
    const adjusted = kindChanges
      ? await db
          .select({ memberId: requirementOverrides.memberId })
          .from(requirementOverrides)
          .where(
            and(
              eq(requirementOverrides.requirementId, input.id),
              eq(requirementOverrides.termId, term.id),
            ),
          )
      : [];
    if (!changed.length && !adjusted.length && !capChanges) {
      return { members: 0, changes: [] };
    }
    const { moreBehind, recounted } = await progressChange(
      db,
      { requirementId: input.id, termId: term.id },
      { kind, cap, own: after, adjusted: !kindChanges },
    );

    const was = resolveTargets(types, before);
    const will = resolveTargets(types, after);
    const byId = new Map(types.map((t) => [t.id, t]));
    const isChanged = new Set(changed.map((t) => t.id));
    // The nearest changed type up a type's chain, itself included: the row its
    // members are counted under.
    const rowOf = (id: string): string | null => {
      const seen = new Set<string>();
      for (let at: string | null = id; at && !seen.has(at);) {
        if (isChanged.has(at)) return at;
        seen.add(at);
        at = byId.get(at)?.buildsOnId ?? null;
      }
      return null;
    };

    const held = await db
      .select({
        memberId: memberAccountTypes.memberId,
        accountTypeId: memberAccountTypes.accountTypeId,
        adjustedId: requirementOverrides.memberId,
      })
      .from(memberAccountTypes)
      .leftJoin(
        requirementOverrides,
        and(
          eq(requirementOverrides.memberId, memberAccountTypes.memberId),
          eq(requirementOverrides.termId, memberAccountTypes.termId),
          eq(requirementOverrides.requirementId, input.id),
        ),
      )
      .where(
        and(
          eq(memberAccountTypes.termId, term.id),
          inChapter(db, memberAccountTypes.memberId),
        ),
      );
    const listed = [
      ...held.map((h) => h.memberId),
      ...adjusted.map((a) => a.memberId),
    ];
    const [names, photos] = await allIn(db, [
      async () => loadMemberNames(db, listed),
      async () => loadPhotoUrls(db, listed, "small"),
    ]);
    const rows = new Map(
      changed.map((t) => {
        const i = types.indexOf(t);
        return [
          t.id,
          {
            accountTypeId: t.id,
            name: t.name,
            from: before.get(t.id) ?? null,
            to: after.get(t.id) ?? null,
            owedFrom: was[i]!.amount,
            owedTo: will[i]!.amount,
            members: [] as Named[],
            following: [] as Named[],
          },
        ];
      }),
    );
    const owed = (list: typeof was, typeId: string) =>
      list.find((r) => r.accountTypeId === typeId)?.amount ?? null;
    let keepOwn = 0;
    for (const h of held) {
      const from = owed(was, h.accountTypeId);
      const to = owed(will, h.accountTypeId);
      if (kindChanges ? from === null && to === null : from === to) continue;
      if (h.adjustedId) {
        // A new kind drops their adjustment, so they're listed apart instead.
        if (!kindChanges) keepOwn += 1;
        continue;
      }
      const row = rows.get(rowOf(h.accountTypeId) ?? "");
      const name = names.get(h.memberId);
      if (!row || !name) continue;
      const m = {
        id: name.id,
        name: name.name,
        initials: name.initials,
        photoUrl: photos.get(name.id) ?? null,
      };
      if (row.accountTypeId === h.accountTypeId) row.members.push(m);
      else row.following.push(m);
    }
    const byName = (a: Named, b: Named) => a.name.localeCompare(b.name);
    const unadjusted = adjusted
      .flatMap((a) => {
        const m = names.get(a.memberId);
        return m
          ? [
              {
                id: m.id,
                name: m.name,
                initials: m.initials,
                photoUrl: photos.get(m.id) ?? null,
              },
            ]
          : [];
      })
      .sort(byName);
    const changes = [...rows.values()].map((r) => ({
      ...r,
      members: r.members.sort(byName),
      following: r.following.sort(byName),
    }));
    return {
      members: changes.reduce(
        (n, r) => n + r.members.length + r.following.length,
        unadjusted.length,
      ),
      moreBehind,
      cap:
        capChanges && recounted > 0
          ? { from: found.cap, to: cap, members: recounted }
          : undefined,
      changes,
      ...(keepOwn ? { keepOwn } : {}),
      wasKind: kindChanges ? wasKind : undefined,
      unadjusted: kindChanges ? unadjusted : undefined,
    };
  },
});

type Adjusted = { id: string; name: string; memberName: string };

/**
 * Sets what one member owes for a requirement this term in place of their
 * account type's amount, with the reason, who set it and when. A second one
 * replaces the first.
 */
export const setOverride = defineAction({
  name: "requirements.set-override",
  input: z.object({
    requirementId: z.uuid(),
    memberId: z.uuid(),
    amount: z.string().trim().max(40),
    reason: z.string().trim().min(1, REASON_ERROR).max(500),
  }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, actor, input }): Promise<Adjusted> => {
    const termId = await termNow(tx);
    const was = await lockCurrent(tx, input.requirementId, termId);
    const amount = readAmount(was.kind as Kind, input.amount);
    if (typeof amount === "object") {
      throw new InvalidInput("amount", amount.error);
    }
    const who = await adjusted(tx, input.requirementId, input.memberId);
    const values = {
      amount,
      reason: input.reason,
      setByMemberId: actor.memberId,
      setAt: now(),
    };
    await tx
      .insert(requirementOverrides)
      .values({
        requirementId: input.requirementId,
        termId,
        memberId: input.memberId,
        ...values,
      })
      .onConflictDoUpdate({
        target: [
          requirementOverrides.requirementId,
          requirementOverrides.termId,
          requirementOverrides.memberId,
        ],
        set: values,
      });
    return who;
  },
  // The reason stays out of the audit log: it's for officers who can set
  // requirements, and the log is read more widely.
  audit: (_input, r) => ({
    summary: `Adjusted ${r.memberName}'s required amount`,
    recordType: "requirement",
    recordId: r.id,
    recordName: r.name,
  }),
});

/** Puts a member back on their account type's amount this term. */
export const removeOverride = defineAction({
  name: "requirements.remove-override",
  input: z.object({ requirementId: z.uuid(), memberId: z.uuid() }),
  permission: PERMISSION,
  feature: FEATURE,
  run: async ({ tx, input }): Promise<Adjusted> => {
    const termId = await termNow(tx);
    await lockCurrent(tx, input.requirementId, termId);
    const who = await adjusted(tx, input.requirementId, input.memberId);
    const removed = await tx
      .delete(requirementOverrides)
      .where(
        and(
          eq(requirementOverrides.requirementId, input.requirementId),
          eq(requirementOverrides.termId, termId),
          eq(requirementOverrides.memberId, input.memberId),
        ),
      )
      .returning({ memberId: requirementOverrides.memberId });
    if (!removed.length) throw new NotFound("That adjustment");
    return who;
  },
  audit: (_input, r) => ({
    summary: `Removed the adjustment to ${r.memberName}'s required amount`,
    recordType: "requirement",
    recordId: r.id,
    recordName: r.name,
  }),
});

/** The requirement's name and the member's, for an override's audit entry. */
async function adjusted(
  tx: Database,
  requirementId: string,
  memberId: string,
): Promise<Adjusted> {
  const [[r], [m]] = await allIn(tx, [
    async () =>
      tx
        .select({ id: requirements.id, name: requirements.name })
        .from(requirements)
        .where(eq(requirements.id, requirementId)),
    async () =>
      tx
        .select({
          firstName: members.firstName,
          preferredFirstName: members.preferredFirstName,
          lastName: members.lastName,
        })
        .from(members)
        .where(and(eq(members.id, memberId), isNull(members.removedAt)))
        .for("share"),
  ]);
  if (!m) throw new NotFound("That member");
  return { id: r!.id, name: r!.name, memberName: memberName(m) };
}
