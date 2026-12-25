import { asc, eq, inArray, isNull } from "drizzle-orm";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import {
  accountTypes,
  chapterSettings,
  memberAccountTypes,
  terms,
} from "./db/schema.ts";
import { isOn } from "./features/check.ts";
import { can, loadAccess, type Access } from "./permissions/check.ts";
import { termForToday } from "./terms.ts";
import { allIn } from "./in-turn.ts";

// Who may see families, and lines with every big and little. The one place
// that decides it: whatever shows any of them asks here, on the server, and
// leaves out what the member may not see. Chapters keep both from PNMs until a
// reveal, so both start hidden from them.

export type FamilySight = {
  /** Family names. */
  families: boolean;
  /** The family tree, and who is whose big and little. */
  lines: boolean;
};

const EVERYTHING: FamilySight = { families: true, lines: true };

/** The `chapter_settings` key each choice is kept under; no row means hidden. */
export const SIGHT_SETTING = {
  families: "pnmsSeeFamilies",
  lines: "pnmsSeeLines",
} as const satisfies Record<keyof FamilySight, string>;

/** What the chapter lets PNMs see. */
export async function whatPnmsSee(db: Database): Promise<FamilySight> {
  const rows = await db
    .select()
    .from(chapterSettings)
    .where(inArray(chapterSettings.name, Object.values(SIGHT_SETTING)));
  const on = (name: string) =>
    rows.some((r) => r.name === name && r.value === "true");
  return {
    families: on(SIGHT_SETTING.families),
    lines: on(SIGHT_SETTING.lines),
  };
}

export type PnmSight = FamilySight & {
  /** The status that makes someone a PNM, by name; none when HQ can't tell. */
  statuses: string[];
};

/** What PNMs see, for someone who may change it while the tree is on; null for anyone else. */
export async function pnmSightFor(
  db: Database,
  access: Access,
): Promise<PnmSight | null> {
  if (
    !can(access, "manage-families") ||
    !(await isOn(db, "family-tree", access))
  ) {
    return null;
  }
  const [shown, types] = await allIn(db, [
    async () => whatPnmsSee(db),
    async () => pnmTypes(db),
  ]);
  return { ...shown, statuses: types.map((t) => t.name) };
}

/** What this member sees: everything, unless they're a PNM who doesn't run the tree. */
export async function familySight(
  db: Database,
  memberId: string,
): Promise<FamilySight> {
  if (!(await isPnm(db, memberId))) return EVERYTHING;
  const shown = await whatPnmsSee(db);
  if (shown.families && shown.lines) return EVERYTHING;
  const access = await loadAccess(db, memberId);
  return can(access, "manage-families") || can(access, "edit-the-family-tree")
    ? EVERYTHING
    : shown;
}

const CALLED_PNM = /^(potential new members?|pnms?)$/i;
const calledPnm = (type: { name: string; pluralName: string }) =>
  CALLED_PNM.test(type.name.trim()) || CALLED_PNM.test(type.pluralName.trim());

/**
 * The chapter's account types for PNMs: the ones called that, or else the
 * first step of its graduation order, for a chapter with its own word.
 */
async function pnmTypes(db: Database): Promise<{ id: string; name: string }[]> {
  const types = await db
    .select({
      id: accountTypes.id,
      name: accountTypes.name,
      pluralName: accountTypes.pluralName,
      place: accountTypes.graduationPlace,
    })
    .from(accountTypes)
    .where(isNull(accountTypes.deletedAt))
    .orderBy(asc(accountTypes.graduationPlace));
  const called = types.filter(calledPnm);
  if (called.length) return called;
  const order = types.filter((t) => t.place !== null);
  return order.length > 1 ? order.slice(0, 1) : [];
}

/**
 * Whether the member's status this term is Potential New Member. Someone with
 * no status this term counts by the next one they have, or else their last, so
 * a new term nobody has a status in yet doesn't show PNMs everything.
 */
async function isPnm(db: Database, memberId: string): Promise<boolean> {
  const statuses = await db
    .select({
      termId: terms.id,
      startsOn: terms.startsOn,
      typeId: accountTypes.id,
      name: accountTypes.name,
      pluralName: accountTypes.pluralName,
    })
    .from(memberAccountTypes)
    .innerJoin(terms, eq(terms.id, memberAccountTypes.termId))
    .innerJoin(
      accountTypes,
      eq(accountTypes.id, memberAccountTypes.accountTypeId),
    )
    .where(eq(memberAccountTypes.memberId, memberId))
    .orderBy(asc(terms.startsOn));
  if (statuses.length === 0) return false;
  const [term, { timeZone }] = await allIn(db, [
    async () => termForToday(db),
    async () => getChapterSettings(db),
  ]);
  const today = chapterToday(timeZone);
  const status =
    statuses.find((s) => s.termId === term?.id) ??
    statuses.find((s) => s.startsOn > today) ??
    statuses.at(-1)!;
  return (
    // A deleted type still counts for whoever has it.
    calledPnm(status) ||
    (await pnmTypes(db)).some((t) => t.id === status.typeId)
  );
}
