import { asc, desc, eq, inArray } from "drizzle-orm";
import type { RequirementColor } from "../lib/requirement-colors.ts";
import type { Database } from "./db/index.ts";
import {
  requirementParts,
  requirements,
  requirementTerms,
  terms,
} from "./db/schema.ts";

// Reading requirements (#87). Changes go through server/actions/requirements.ts.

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
