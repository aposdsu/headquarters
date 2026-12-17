import { asc } from "drizzle-orm";
import {
  familyName,
  indexTree,
  lineName,
  type TreeData,
} from "../lib/family-tree.ts";
import type { Database } from "./db/index.ts";
import { families, familyLinks, lineFamilies, terms } from "./db/schema.ts";
import { loadMemberNames } from "./members/name.ts";
import { classStart } from "./members/pnm-class.ts";
import { loadRoster } from "./members/roster.ts";
import type { ProfileViewer } from "./profile-fields.ts";

/**
 * The whole tree for this viewer: everyone as the roster shows them to them,
 * the links, the families and each line's family. A chapter is a few hundred
 * members, so the browser gets all of it and works out each view itself.
 */
export async function loadTree(
  db: Database,
  viewer: ProfileViewer,
): Promise<TreeData> {
  const [roster, links, named, lines, termRows] = await Promise.all([
    loadRoster(db, viewer),
    db
      .select({
        bigId: familyLinks.bigId,
        littleId: familyLinks.littleId,
        official: familyLinks.official,
      })
      .from(familyLinks)
      .orderBy(familyLinks.seq),
    db
      .select({ id: families.id, name: families.name })
      .from(families)
      .orderBy(asc(families.name)),
    db.select().from(lineFamilies),
    db.select({ name: terms.name, startsOn: terms.startsOn }).from(terms),
  ]);
  const starts = new Map(termRows.map((t) => [t.name, t.startsOn]));
  return {
    people: roster.members.map((m) => ({
      id: m.id,
      name: m.name,
      firstName: m.firstName,
      initials: m.initials,
      pronouns: m.pronouns,
      photoUrl: m.photoUrl,
      status: m.status?.name ?? null,
      pnmClass: m.pnmClass,
      classStart: m.pnmClass ? classStart(m.pnmClass, starts) : null,
    })),
    links,
    families: named,
    lineFamilies: Object.fromEntries(lines.map((l) => [l.rootId, l.familyId])),
  };
}

/** A profile's family row: "Phoenix family · Ben Carter's line" and the bigs. */
export type ProfileFamily = { line: string; bigs: string[] };

export async function profileFamily(
  db: Database,
  memberId: string,
): Promise<ProfileFamily> {
  const [links, named, lines] = await Promise.all([
    db
      .select({
        bigId: familyLinks.bigId,
        littleId: familyLinks.littleId,
        official: familyLinks.official,
      })
      .from(familyLinks)
      .orderBy(familyLinks.seq),
    db.select({ id: families.id, name: families.name }).from(families),
    db.select().from(lineFamilies),
  ]);
  const ids = [memberId, ...links.flatMap((l) => [l.bigId, l.littleId])];
  const names = await loadMemberNames(db, ids);
  const index = indexTree({
    people: [...names.values()].map((m) => ({
      ...m,
      photoUrl: null,
      status: null,
      pnmClass: null,
      classStart: null,
    })),
    links,
    families: named,
    lineFamilies: Object.fromEntries(lines.map((l) => [l.rootId, l.familyId])),
  });
  return {
    line: `${familyName(index.familyOf(memberId))} · ${lineName(index.people.get(index.rootOf(memberId))!)}`,
    bigs: index.bigsOf(memberId).map((l) => names.get(l.bigId)!.name),
  };
}

/** The families, and the family each of these members is in (left out when none). */
export type MemberFamilies = {
  families: { id: string; name: string }[];
  of: Record<string, string>;
};

/** For filtering a list of members by family. */
export async function loadMemberFamilies(
  db: Database,
  memberIds: readonly string[],
): Promise<MemberFamilies> {
  const [links, named, lines] = await Promise.all([
    db
      .select({
        bigId: familyLinks.bigId,
        littleId: familyLinks.littleId,
        official: familyLinks.official,
      })
      .from(familyLinks)
      .orderBy(familyLinks.seq),
    db
      .select({ id: families.id, name: families.name })
      .from(families)
      .orderBy(asc(families.name)),
    db.select().from(lineFamilies),
  ]);
  const index = indexTree({
    people: memberIds.map((id) => ({
      id,
      name: "",
      firstName: "",
      initials: "",
      pronouns: null,
      photoUrl: null,
      status: null,
      pnmClass: null,
      classStart: null,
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
