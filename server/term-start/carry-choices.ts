import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { members, termStartChoices } from "../db/schema.ts";
import type { Database } from "../db/index.ts";

export const inChapter = and(
  isNull(members.removedAt),
  isNull(members.deletedAt),
);

/**
 * What carries over to a term unless an officer chose otherwise. It's the same
 * when nobody has reviewed the term, so last term's officers carry on: a
 * chapter whose officers can't work on the first day is worse off than one
 * where somebody keeps a position a few days too long.
 */
export const startsTicked = {
  /** Someone who has become an alum doesn't keep a position. */
  holder: (status: string | null, former: string | null) =>
    status === null || status !== former,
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

export const keyOf = (t: Target) =>
  t.positionId
    ? `${t.positionId} ${t.memberId}`
    : (t.grantId ?? t.requirementId);

/**
 * What an officer chose for this term, where they chose something. `starts` is
 * how its checkbox would start out now: someone ticked who has become an alum since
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
export async function keepDecided(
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
