import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { RequirementColor } from "../lib/requirement-colors.ts";
import type { Database } from "./db/index.ts";
import {
  accountTypes,
  memberAccountTypes,
  members,
  requirementOverrides,
  requirementParts,
  requirements,
  requirementTargets,
  requirementTerms,
  terms,
} from "./db/schema.ts";
import { can } from "./permissions/check.ts";
import { loadAccessForRender } from "./permissions/render-access.ts";
import { resolveTargets, type TargetRow } from "../lib/targets.ts";
import { allIn } from "./in-turn.ts";

// Reading requirements. Changes go through server/actions/requirements.ts.

export const KINDS = ["hours", "count", "percentage", "counter"] as const;
export type Kind = (typeof KINDS)[number];

export type Requirement = {
  id: string;
  name: string;
  color: RequirementColor;
  kind: Kind;
  /** Part names, in the form's order. */
  parts: string[];
  partIds: string[];
  blockHandCredit: boolean;
  /** In the kind's unit: minutes for hours, a number for a count. */
  cap: number | null;
  /** The term it was read for. */
  termId: string;
};

export type Term = {
  id: string;
  name: string;
  isCurrent: boolean;
};

/** The current term, or null while the chapter has none. */
export async function currentTerm(db: Database): Promise<Term | null> {
  const [term] = await db
    .select({ id: terms.id, name: terms.name, isCurrent: terms.isCurrent })
    .from(terms)
    .where(eq(terms.isCurrent, true));
  return term ?? null;
}

/** Every term, newest first, for the Term select. */
export async function listTerms(db: Database): Promise<Term[]> {
  return db
    .select({ id: terms.id, name: terms.name, isCurrent: terms.isCurrent })
    .from(terms)
    .orderBy(desc(terms.startsOn));
}

/** The requirements set for a term (the current term when left out), oldest first. */
export async function listRequirements(
  db: Database,
  termId?: string,
): Promise<Requirement[]> {
  const term = termId ?? (await currentTerm(db))?.id;
  if (!term) return [];
  const rows = await db
    .select({
      id: requirements.id,
      name: requirements.name,
      color: requirements.color,
      kind: requirements.kind,
      handCreditBlocked: requirements.handCreditBlocked,
      outsideCap: requirements.outsideCap,
    })
    .from(requirementTerms)
    .innerJoin(
      requirements,
      eq(requirements.id, requirementTerms.requirementId),
    )
    .where(eq(requirementTerms.termId, term))
    .orderBy(asc(requirements.createdAt), asc(requirements.id));
  if (!rows.length) return [];

  const parts = await db
    .select({
      id: requirementParts.id,
      requirementId: requirementParts.requirementId,
      name: requirementParts.name,
    })
    .from(requirementParts)
    .where(
      inArray(
        requirementParts.requirementId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(asc(requirementParts.position));

  return rows.map((r) => {
    const own = parts.filter((p) => p.requirementId === r.id);
    return {
      id: r.id,
      name: r.name,
      color: r.color as RequirementColor,
      kind: r.kind as Kind,
      parts: own.map((p) => p.name),
      partIds: own.map((p) => p.id),
      blockHandCredit: r.handCreditBlocked,
      cap: r.outsideCap,
      termId: term,
    };
  });
}

/** One requirement as set for a term, or null when it isn't set for it. */
export async function getRequirement(
  db: Database,
  id: string,
  termId: string,
): Promise<Requirement | null> {
  const all = await listRequirements(db, termId);
  return all.find((r) => r.id === id) ?? null;
}

/** The terms a requirement is set for, newest first. */
export async function requirementTermIds(
  db: Database,
  id: string,
): Promise<string[]> {
  const rows = await db
    .select({ termId: requirementTerms.termId })
    .from(requirementTerms)
    .innerJoin(terms, eq(terms.id, requirementTerms.termId))
    .where(eq(requirementTerms.requirementId, id))
    .orderBy(desc(terms.startsOn));
  return rows.map((r) => r.termId);
}

// Targets and overrides: what members owe. A member owes their override when
// they have one, else their account type's target that term. A type with no
// target of its own takes the target of the type it builds on, and so on up;
// a type with none anywhere up its chain doesn't owe the requirement. Groups
// and positions never add to what anyone owes.

/** Account types in the chapter's order, deleted ones left out. */
export async function chapterTypes(db: Database) {
  return db
    .select({
      id: accountTypes.id,
      name: accountTypes.name,
      buildsOnId: accountTypes.buildsOnId,
    })
    .from(accountTypes)
    .where(isNull(accountTypes.deletedAt))
    .orderBy(asc(accountTypes.sortOrder), asc(accountTypes.name));
}

/** The targets set on each type of a requirement in a term, by account type id. */
export async function ownTargets(
  db: Database,
  requirementId: string,
  termId: string,
): Promise<Map<string, number>> {
  const rows = await db
    .select({
      accountTypeId: requirementTargets.accountTypeId,
      amount: requirementTargets.amount,
    })
    .from(requirementTargets)
    .where(
      and(
        eq(requirementTargets.requirementId, requirementId),
        eq(requirementTargets.termId, termId),
      ),
    );
  return new Map(rows.map((r) => [r.accountTypeId, r.amount]));
}

/**
 * Every requirement's own targets in a term, by requirement id, each in the
 * chapter's order of account types: "Potential New Member 10h, Active 15h".
 */
export async function termTargets(
  db: Database,
  termId: string,
): Promise<Map<string, { accountType: string; amount: number }[]>> {
  const rows = await db
    .select({
      requirementId: requirementTargets.requirementId,
      accountType: accountTypes.name,
      amount: requirementTargets.amount,
    })
    .from(requirementTargets)
    .innerJoin(
      accountTypes,
      eq(accountTypes.id, requirementTargets.accountTypeId),
    )
    .where(
      and(
        eq(requirementTargets.termId, termId),
        isNull(accountTypes.deletedAt),
      ),
    )
    .orderBy(asc(accountTypes.sortOrder), asc(accountTypes.name));
  const byRequirement = new Map<
    string,
    { accountType: string; amount: number }[]
  >();
  for (const { requirementId, ...t } of rows) {
    byRequirement.set(requirementId, [
      ...(byRequirement.get(requirementId) ?? []),
      t,
    ]);
  }
  return byRequirement;
}

/** One row per account type, in the chapter's order, with what its members owe. */
export async function listTargets(
  db: Database,
  requirementId: string,
  termId: string,
): Promise<TargetRow[]> {
  const [types, own] = await allIn(db, [
    async () => chapterTypes(db),
    async () => ownTargets(db, requirementId, termId),
  ]);
  return resolveTargets(types, own);
}

export type EffectiveTarget = {
  /** In the kind's unit; null when the member doesn't owe it. */
  amount: number | null;
  /**
   * override: set for this member. account-type: their type's own target.
   * inherited: from a type their type builds on. none: no account type that
   * term, or one that doesn't owe it.
   */
  source: "override" | "account-type" | "inherited" | "none";
};

/** Members still in the chapter: a removed member keeps their account type. */
export function inChapter(db: Database, memberId: AnyPgColumn) {
  return inArray(
    memberId,
    db
      .select({ id: members.id })
      .from(members)
      .where(isNull(members.removedAt)),
  );
}

/**
 * What each member owes for a requirement in a term, by member id: every
 * member with an account type or an override that term, or only the members
 * asked for. Never holds an override's reason, so it's safe for any screen.
 */
export async function effectiveTargets(
  db: Database,
  requirementId: string,
  termId: string,
  memberIds?: readonly string[],
): Promise<Map<string, EffectiveTarget>> {
  const all = await targetsOf(db, [requirementId], termId, memberIds);
  return all.get(requirementId)!;
}

/**
 * What one member owes for each of some requirements in a term, by
 * requirement id (see effectiveTargets), in a fixed number of queries however
 * many requirements.
 */
export async function memberTargets(
  db: Database,
  requirementIds: readonly string[],
  termId: string,
  memberId: string,
): Promise<Map<string, EffectiveTarget>> {
  const all = await targetsOf(db, requirementIds, termId, [memberId]);
  return new Map([...all].map(([id, owed]) => [id, owed.get(memberId)!]));
}

/**
 * What members owe for each of some requirements in a term (see
 * effectiveTargets), by requirement id and then member id, in a fixed number
 * of queries however many requirements.
 */
export async function targetsOf(
  db: Database,
  requirementIds: readonly string[],
  termId: string,
  memberIds?: readonly string[],
  /**
   * Account types' own amounts to go by instead of the saved ones, and
   * whether members' adjustments still count.
   */
  instead?: { own: Map<string, number>; adjusted: boolean },
): Promise<Map<string, Map<string, EffectiveTarget>>> {
  const ids = [...requirementIds];
  if (ids.length === 0 || (memberIds && memberIds.length === 0)) {
    return new Map(ids.map((id) => [id, new Map()]));
  }
  const [types, own, held, overrides] = await allIn(db, [
    async () => chapterTypes(db),
    async () =>
      db
        .select({
          requirementId: requirementTargets.requirementId,
          accountTypeId: requirementTargets.accountTypeId,
          amount: requirementTargets.amount,
        })
        .from(requirementTargets)
        .where(
          and(
            inArray(requirementTargets.requirementId, ids),
            eq(requirementTargets.termId, termId),
          ),
        ),
    async () =>
      db
        .select({
          memberId: memberAccountTypes.memberId,
          accountTypeId: memberAccountTypes.accountTypeId,
        })
        .from(memberAccountTypes)
        .where(
          and(
            eq(memberAccountTypes.termId, termId),
            memberIds
              ? inArray(memberAccountTypes.memberId, [...memberIds])
              : inChapter(db, memberAccountTypes.memberId),
          ),
        ),
    async () =>
      db
        .select({
          requirementId: requirementOverrides.requirementId,
          memberId: requirementOverrides.memberId,
          amount: requirementOverrides.amount,
        })
        .from(requirementOverrides)
        .where(
          and(
            inArray(requirementOverrides.requirementId, ids),
            eq(requirementOverrides.termId, termId),
            memberIds
              ? inArray(requirementOverrides.memberId, [...memberIds])
              : inChapter(db, requirementOverrides.memberId),
          ),
        ),
  ]);
  return new Map(
    ids.map((id) => {
      const targets = resolveTargets(
        types,
        instead?.own ??
          new Map(
            own
              .filter((o) => o.requirementId === id)
              .map((o) => [o.accountTypeId, o.amount]),
          ),
      );
      const byType = new Map(targets.map((t) => [t.accountTypeId, t]));
      const result = new Map<string, EffectiveTarget>();
      for (const memberId of memberIds ?? []) {
        result.set(memberId, { amount: null, source: "none" });
      }
      for (const h of held) {
        const t = byType.get(h.accountTypeId);
        result.set(
          h.memberId,
          t?.amount == null
            ? { amount: null, source: "none" }
            : {
                amount: t.amount,
                source: t.fromAccountTypeId ? "inherited" : "account-type",
              },
        );
      }
      for (const o of overrides) {
        if (o.requirementId !== id || instead?.adjusted === false) continue;
        result.set(o.memberId, { amount: o.amount, source: "override" });
      }
      return [id, result];
    }),
  );
}

/** What one member owes for a requirement in a term (see effectiveTargets). */
export async function effectiveTarget(
  db: Database,
  requirementId: string,
  termId: string,
  memberId: string,
): Promise<EffectiveTarget> {
  const all = await effectiveTargets(db, requirementId, termId, [memberId]);
  return all.get(memberId)!;
}

export type Override = {
  memberId: string;
  amount: number;
  /** Only for officers who can set requirements. */
  reason?: string;
  /** Who set it: a member id, null once that member is deleted. */
  setBy?: string | null;
  setAt?: Date;
};

/**
 * The overrides of a requirement in a term, newest first. The reason, who set
 * it and when are only in the result for a viewer who can set requirements;
 * everyone else, the member included, gets the amount alone.
 */
export async function listOverrides(
  db: Database,
  viewer: { memberId: string },
  requirementId: string,
  termId: string,
  memberId?: string,
): Promise<Override[]> {
  const [rows, access] = await allIn(db, [
    async () =>
      db
        .select({
          memberId: requirementOverrides.memberId,
          amount: requirementOverrides.amount,
          reason: requirementOverrides.reason,
          setByMemberId: requirementOverrides.setByMemberId,
          setAt: requirementOverrides.setAt,
        })
        .from(requirementOverrides)
        .where(
          and(
            eq(requirementOverrides.requirementId, requirementId),
            eq(requirementOverrides.termId, termId),
            memberId
              ? eq(requirementOverrides.memberId, memberId)
              : inChapter(db, requirementOverrides.memberId),
          ),
        )
        .orderBy(desc(requirementOverrides.setAt)),
    async () => loadAccessForRender(db, viewer.memberId),
  ]);
  if (!can(access, "set-requirements")) {
    return rows.map((r) => ({ memberId: r.memberId, amount: r.amount }));
  }
  return rows.map((r) => ({
    memberId: r.memberId,
    amount: r.amount,
    reason: r.reason,
    setBy: r.setByMemberId,
    setAt: r.setAt,
  }));
}

/** One member's override (see listOverrides), or null when they have none. */
export async function getOverride(
  db: Database,
  viewer: { memberId: string },
  requirementId: string,
  termId: string,
  memberId: string,
): Promise<Omit<Override, "memberId"> | null> {
  const [found] = await listOverrides(
    db,
    viewer,
    requirementId,
    termId,
    memberId,
  );
  if (!found) return null;
  const rest: Omit<Override, "memberId"> & { memberId?: string } = {
    ...found,
  };
  delete rest.memberId;
  return rest;
}
