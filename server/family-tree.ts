import { and, asc, inArray, isNotNull, or } from "drizzle-orm";
import {
  familyName,
  indexTree,
  lineName,
  type TreeData,
  type TreePerson,
} from "../lib/family-tree.ts";
import type { Database } from "./db/index.ts";
import {
  families,
  familyLinks,
  lineFamilies,
  members,
  terms,
} from "./db/schema.ts";
import { familySight } from "./family-sight.ts";
import {
  formerMember,
  loadNamesOrFormer,
  memberNameColumns,
  toMemberName,
  type MemberName,
} from "./members/name.ts";
import { classStart } from "./members/pnm-class.ts";
import { mayOpenRemoved } from "./members/removal.ts";
import { loadDetails, loadRoster } from "./members/roster.ts";
import { loadAccess } from "./permissions/check.ts";
import type { ProfileViewer } from "./profile-fields.ts";
import { allIn } from "./in-turn.ts";

/**
 * The whole tree for this viewer: everyone as the roster shows them to them,
 * those who left the chapter but are still linked, the links, the families and
 * each line's family. A chapter is a few hundred members, so the browser gets
 * all of it and works out each view itself. Null for someone lines are hidden
 * from; without family names for someone only those are hidden from.
 */
export async function loadTree(
  db: Database,
  viewer: ProfileViewer,
): Promise<TreeData | null> {
  const sight = await familySight(db, viewer.memberId);
  if (!sight.lines) return null;
  const [roster, links, gone, named, lines, termRows] = await allIn(db, [
    async () => loadRoster(db, viewer),
    async () =>
      db
        .select({
          bigId: familyLinks.bigId,
          littleId: familyLinks.littleId,
          official: familyLinks.official,
        })
        .from(familyLinks)
        .orderBy(familyLinks.seq),
    async () => linkedButGone(db),
    async () =>
      db
        .select({ id: families.id, name: families.name })
        .from(families)
        .orderBy(asc(families.name)),
    async () => db.select().from(lineFamilies),
    async () =>
      db.select({ name: terms.name, startsOn: terms.startsOn }).from(terms),
  ]);
  const starts = new Map(termRows.map((t) => [t.name, t.startsOn]));
  const startOf = (pnmClass: string | null) =>
    pnmClass ? classStart(pnmClass, starts) : null;
  const [classOf, mayOpen] = gone.length
    ? await allIn(db, [
        async () =>
          loadDetails(
            db,
            null,
            gone.map((m) => m.id),
          ),
        async () =>
          loadAccess(db, viewer.memberId).then((a) => mayOpenRemoved(db, a)),
      ])
    : [];
  const here: Unplaced[] = roster.members.map((m) => ({
    id: m.id,
    name: m.name,
    firstName: m.firstName,
    initials: m.initials,
    pronouns: m.pronouns,
    photoUrl: m.photoUrl,
    status: m.status?.name ?? null,
    pnmClass: m.pnmClass,
    classStart: startOf(m.pnmClass),
  }));
  const left: Unplaced[] = gone.map((m) => ({
    id: m.id,
    name: m.name,
    firstName: m.firstName,
    initials: m.initials,
    pronouns: null,
    photoUrl: null,
    status: null,
    pnmClass: null,
    // For their place among the others, worked out below and never sent.
    classStart: startOf(classOf!(m.id).pnmClass),
    gone: { deleted: m.deleted, profile: mayOpen! && !m.deleted },
  }));
  // Ordered here by who everyone is, so the browser needs neither the class of
  // someone who's gone nor the name of a deleted account to keep them in place.
  const people = [...here, ...left].sort(byClassThenName).map((p, order) => ({
    ...p,
    ...(p.gone && { classStart: null }),
    ...(p.gone?.deleted && formerMember(p.id)),
    order,
  }));
  if (!sight.families) {
    return { people, links, families: [], lineFamilies: {}, linesOnly: true };
  }
  return {
    people,
    links,
    families: named,
    lineFamilies: Object.fromEntries(lines.map((l) => [l.rootId, l.familyId])),
  };
}

type Unplaced = Omit<TreePerson, "order">;

/** Oldest PNM class first, then by first name. */
function byClassThenName(a: Unplaced, b: Unplaced): number {
  return (
    (a.classStart ?? "9999").localeCompare(b.classStart ?? "9999") ||
    a.firstName.localeCompare(b.firstName) ||
    a.name.localeCompare(b.name) ||
    a.id.localeCompare(b.id)
  );
}

/** Members no longer in the chapter who are still someone's big or little. */
async function linkedButGone(
  db: Database,
): Promise<(MemberName & { deleted: boolean })[]> {
  const rows = await db
    .select({ ...memberNameColumns, deletedAt: members.deletedAt })
    .from(members)
    .where(
      and(
        isNotNull(members.removedAt),
        or(
          inArray(
            members.id,
            db.select({ id: familyLinks.bigId }).from(familyLinks),
          ),
          inArray(
            members.id,
            db.select({ id: familyLinks.littleId }).from(familyLinks),
          ),
        ),
      ),
    );
  return rows.map((r) => ({
    ...toMemberName(r),
    deleted: r.deletedAt !== null,
  }));
}

/**
 * A profile's family row: "Phoenix family · Ben Carter's line" and the bigs.
 * Only the family, with null for the bigs, for someone lines are hidden from,
 * and only the line for someone families are hidden from.
 */
export type ProfileFamily = { line: string; bigs: string[] | null };

/** The member's family row as the viewer may see it, or null when nothing of it. */
export async function profileFamily(
  db: Database,
  memberId: string,
  viewerId: string,
): Promise<ProfileFamily | null> {
  const sight = await familySight(db, viewerId);
  if (!sight.families && !sight.lines) return null;
  const [links, named, lines] = await allIn(db, [
    async () =>
      db
        .select({
          bigId: familyLinks.bigId,
          littleId: familyLinks.littleId,
          official: familyLinks.official,
        })
        .from(familyLinks)
        .orderBy(familyLinks.seq),
    async () =>
      db.select({ id: families.id, name: families.name }).from(families),
    async () => db.select().from(lineFamilies),
  ]);
  const ids = [memberId, ...links.flatMap((l) => [l.bigId, l.littleId])];
  const names = await loadNamesOrFormer(db, ids);
  const index = indexTree({
    people: [...names.values()].map((m) => ({
      ...m,
      pronouns: null,
      photoUrl: null,
      status: null,
      pnmClass: null,
      classStart: null,
      order: 0,
    })),
    links,
    families: named,
    lineFamilies: Object.fromEntries(lines.map((l) => [l.rootId, l.familyId])),
  });
  return {
    line: [
      sight.families && familyName(index.familyOf(memberId)),
      sight.lines && lineName(index.people.get(index.rootOf(memberId))!),
    ]
      .filter(Boolean)
      .join(" · "),
    bigs: sight.lines
      ? index.bigsOf(memberId).map((l) => names.get(l.bigId)!.name)
      : null,
  };
}

/** The families, and the family each of these members is in (left out when none). */
export type MemberFamilies = {
  families: { id: string; name: string }[];
  of: Record<string, string>;
};

/** For filtering a list of members by family; null for someone families are hidden from. */
export async function loadMemberFamilies(
  db: Database,
  memberIds: readonly string[],
  viewerId: string,
): Promise<MemberFamilies | null> {
  if (!(await familySight(db, viewerId)).families) return null;
  const [links, named, lines] = await allIn(db, [
    async () =>
      db
        .select({
          bigId: familyLinks.bigId,
          littleId: familyLinks.littleId,
          official: familyLinks.official,
        })
        .from(familyLinks)
        .orderBy(familyLinks.seq),
    async () =>
      db
        .select({ id: families.id, name: families.name })
        .from(families)
        .orderBy(asc(families.name)),
    async () => db.select().from(lineFamilies),
  ]);
  const index = indexTree({
    // Everyone linked, so a line stays whole through someone who isn't listed.
    people: [
      ...new Set([
        ...memberIds,
        ...links.flatMap((l) => [l.bigId, l.littleId]),
      ]),
    ].map((id) => ({
      id,
      name: "",
      firstName: "",
      initials: "",
      pronouns: null,
      photoUrl: null,
      status: null,
      pnmClass: null,
      classStart: null,
      order: 0,
    })),
    links,
    families: named,
    lineFamilies: Object.fromEntries(lines.map((l) => [l.rootId, l.familyId])),
  });
  const of: Record<string, string> = {};
  for (const id of memberIds) {
    const family = index.familyOf(id);
    if (family) of[id] = family.id;
  }
  return { families: named, of };
}
