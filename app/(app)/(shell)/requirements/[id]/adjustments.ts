import { and, eq, inArray, isNull } from "drizzle-orm";
import { getChapterSettings } from "@/server/chapter-settings";
import type { Database } from "@/server/db";
import { memberAccountTypes, members } from "@/server/db/schema";
import { loadMemberNames } from "@/server/members/name";
import { loadPhotoUrls } from "@/server/members/photos";
import {
  chapterTypes,
  inChapter,
  listOverrides,
  listTargets,
  type Requirement,
} from "@/server/requirements";
import { dayFigure } from "../figures";

// What the Required amounts tab and a member's page need to adjust members:
// who can be picked, what each owes without an adjustment, and the
// adjustments with who set them and why.

/** A member as the adjustment dialog shows them. */
export type AdjustMember = {
  id: string;
  name: string;
  initials: string;
  photoUrl: string | null;
  firstName: string;
  /** Their account type this term, for the picker's second line. */
  detail: string;
  /** What they owe without an adjustment, in the kind's unit; null when they don't owe it. */
  base: number | null;
  /** The account type that amount comes from. */
  baseFrom: string | null;
};

export type Adjustment = {
  member: AdjustMember;
  amount: number;
  reason: string;
  setBy: string | null;
  /** "Mar 2". */
  setOn: string;
};

/**
 * Members with an account type this term, or only those asked for (who may
 * have none), with what each owes without an adjustment.
 */
export async function loadAdjustable(
  db: Database,
  r: Requirement,
  memberIds?: string[],
): Promise<AdjustMember[]> {
  const [types, targets, held] = await Promise.all([
    chapterTypes(db),
    listTargets(db, r.id, r.termId),
    db
      .select({
        memberId: memberAccountTypes.memberId,
        accountTypeId: memberAccountTypes.accountTypeId,
      })
      .from(memberAccountTypes)
      .where(
        and(
          eq(memberAccountTypes.termId, r.termId),
          memberIds
            ? inArray(memberAccountTypes.memberId, memberIds)
            : inChapter(db, memberAccountTypes.memberId),
        ),
      ),
  ]);
  const typeNames = new Map(types.map((t) => [t.id, t.name]));
  const byType = new Map(targets.map((t) => [t.accountTypeId, t]));
  const typeOf = new Map(held.map((h) => [h.memberId, h.accountTypeId]));
  // Members asked for by id may have been removed from the chapter since.
  const ids = memberIds
    ? (
        await db
          .select({ id: members.id })
          .from(members)
          .where(and(inArray(members.id, memberIds), isNull(members.removedAt)))
      ).map((m) => m.id)
    : [...typeOf.keys()];
  const [names, photos] = await Promise.all([
    loadMemberNames(db, ids),
    loadPhotoUrls(db, ids, "small"),
  ]);
  return [...names.values()]
    .map((m) => {
      const typeId = typeOf.get(m.id);
      const target = typeId ? byType.get(typeId) : undefined;
      const from = target?.fromAccountTypeId ?? typeId;
      return {
        id: m.id,
        name: m.name,
        initials: m.initials,
        photoUrl: photos.get(m.id) ?? null,
        firstName: m.firstName,
        detail: (typeId && typeNames.get(typeId)) ?? "",
        base: target?.amount ?? null,
        baseFrom:
          target?.amount != null && from ? (typeNames.get(from) ?? null) : null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** A requirement's adjustments this term, newest first, for an officer who can set requirements. */
export async function loadAdjustments(
  db: Database,
  viewer: { memberId: string },
  r: Requirement,
  memberId?: string,
): Promise<Adjustment[]> {
  const [overrides, { timeZone }] = await Promise.all([
    listOverrides(db, viewer, r.id, r.termId, memberId),
    getChapterSettings(db),
  ]);
  if (!overrides.length) return [];
  const [people, setters] = await Promise.all([
    loadAdjustable(
      db,
      r,
      overrides.map((o) => o.memberId),
    ),
    loadMemberNames(
      db,
      overrides.flatMap((o) => (o.setBy ? [o.setBy] : [])),
    ),
  ]);
  const byId = new Map(people.map((p) => [p.id, p]));
  return overrides.flatMap((o) => {
    const member = byId.get(o.memberId);
    if (!member) return [];
    return [
      {
        member,
        amount: o.amount,
        reason: o.reason ?? "",
        setBy: (o.setBy && setters.get(o.setBy)?.name) ?? null,
        setOn: o.setAt ? dayFigure(o.setAt, timeZone) : "",
      },
    ];
  });
}
