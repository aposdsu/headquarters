import { format, parseISO } from "date-fns";
import { and, asc, eq, inArray, isNotNull, isNull, min } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import {
  accountTypes,
  groups,
  memberAccountTypes,
  members,
  positionHolders,
  positions,
  profileAnswers,
  terms,
} from "../db/schema.ts";
import {
  canSee,
  listProfileFields,
  loadShownFields,
  type ProfileViewer,
  type ShownField,
  type Visibility,
} from "../profile-fields.ts";
import { isOn } from "../features/check.ts";
import { can, loadAccess } from "../permissions/check.ts";
import { loadPhotoUrls } from "./photos.ts";
import { listTerms, termForToday, type Term } from "../terms.ts";
import {
  loadMemberNames,
  memberNameColumns,
  shownFirstNameSql,
  toMemberName,
  type MemberName,
} from "./name.ts";

// What the Members page and profiles read. Reading isn't an action:
// nothing changes and nothing goes in the audit log. Pronouns, phone and email
// follow their profile fields' settings: what the viewer may not see is null,
// so it never reaches their browser.

export type RosterMember = MemberName & {
  /** Their account type this term; null when none is recorded. */
  status: { id: string; name: string } | null;
  /** The positions they hold this term, by group and then name. */
  positions: string[];
  /** Holds a position in the executive board this term: an officer. */
  isOfficer: boolean;
  /**
   * Their PNM class by its term ("Fall 2025"): the one imported for them, or
   * else the first term HQ has a status for them in.
   */
  pnmClass: string | null;
  phone: string | null;
  email: string | null;
  /** A link to their photo for this screen (128 pixels on the roster, 512 on a profile), or null. */
  photoUrl: string | null;
};

export type Roster = {
  term: Term | null;
  /** The chapter's account types, in the order Chapter settings lists them. */
  statuses: Status[];
  /** Everyone not removed from the chapter, by shown first name and then last name. */
  members: RosterMember[];
};

/** Everyone on the chapter's records, with what the roster shows them of each. */
export async function loadRoster(
  db: Database,
  viewer: ProfileViewer,
): Promise<Roster> {
  const term = await termForToday(db);
  const [statuses, rows] = await Promise.all([
    loadStatuses(db),
    db
      .select({
        ...memberNameColumns,
        phone: members.phone,
        email: members.email,
      })
      .from(members)
      // Members removed from the chapter leave the roster (and every picker
      // built from it); their names stay on what they did.
      .where(isNull(members.removedAt))
      .orderBy(asc(shownFirstNameSql), asc(members.lastName), asc(members.id)),
  ]);
  const [details, sees, photos] = await Promise.all([
    loadDetails(
      db,
      term,
      rows.map((r) => r.id),
    ),
    rosterVisibility(db, viewer),
    loadPhotoUrls(
      db,
      rows.map((r) => r.id),
      "small",
    ),
  ]);
  return {
    term,
    statuses,
    members: rows.map((r) => {
      const m = toMemberName(r);
      return {
        ...m,
        pronouns: sees("pronouns", r.id) ? m.pronouns : null,
        ...details(r.id),
        phone: sees("phone", r.id) ? r.phone : null,
        email: sees("email", r.id) ? r.email : null,
        photoUrl: photos.get(r.id) ?? null,
      };
    }),
  };
}

/** Whether the viewer may see a member's pronouns, phone or email: two queries for everyone. */
export async function rosterVisibility(db: Database, viewer: ProfileViewer) {
  const fields = (await listProfileFields(db)).filter(
    (f) => f.key === "pronouns" || f.key === "phone" || f.key === "email",
  );
  const choices = await db
    .select({
      memberId: profileAnswers.memberId,
      fieldId: profileAnswers.fieldId,
      visibility: profileAnswers.visibility,
    })
    .from(profileAnswers)
    .where(
      inArray(
        profileAnswers.fieldId,
        fields.map((f) => f.id),
      ),
    );
  const choice = new Map(
    choices.map((c) => [`${c.fieldId}/${c.memberId}`, c.visibility]),
  );
  const byKey = new Map(fields.map((f) => [f.key, f]));
  return (key: "pronouns" | "phone" | "email", memberId: string) => {
    const f = byKey.get(key)!;
    const chosen = (choice.get(`${f.id}/${memberId}`) ??
      null) as Visibility | null;
    return canSee(f, chosen, memberId, viewer);
  };
}

/** An account type, which the roster calls a status. */
export type Status = {
  id: string;
  /** "Active": a member's status label. */
  name: string;
  /** "Actives": the Members page's tab. */
  pluralName: string;
};

/** The chapter's account types in Chapter settings' order, deleted ones left out. */
export async function loadStatuses(db: Database): Promise<Status[]> {
  const rows = await db
    .select({
      id: accountTypes.id,
      name: accountTypes.name,
      pluralName: accountTypes.pluralName,
    })
    .from(accountTypes)
    .where(isNull(accountTypes.deletedAt))
    .orderBy(asc(accountTypes.sortOrder), asc(accountTypes.name));
  // A type saved before plural names existed falls back to its name.
  return rows.map((r) => ({ ...r, pluralName: r.pluralName || r.name }));
}

export type Profile = RosterMember & {
  /** The full first name: only for the member and officers who manage the roster. */
  fullFirstName: string;
  /** Only for the same people; null when they have none. */
  middleName: string | null;
  preferredFirstName: string | null;
  birthday: { month: number; day: number } | null;
  /**
   * Every position this term, then next term's, each with its group and its
   * term ("Spring 2027", or "Fall 2027, from Aug 24" for next term).
   */
  positionsHeld: {
    name: string;
    group: string;
    term: string;
    /** The position's page, when this viewer's row links to it. */
    href: string | null;
  }[];
  /**
   * Every profile field the viewer may see, answered or not, in profile
   * order. The pronouns, phone, email and birthday above are null when the
   * viewer may not see them.
   */
  fields: ShownField[];
  /** Set once they're removed from the chapter: when, and by whom (null for someone since deleted). */
  removed: { at: Date; by: string | null } | null;
  /** When the account was deleted: only the name is left. */
  deletedAt: Date | null;
};

/** One member's profile as the viewer may see it, or null when there's no such member. */
export async function loadProfile(
  db: Database,
  memberId: string,
  viewer: ProfileViewer,
): Promise<Profile | null> {
  const [row] = await db
    .select({
      ...memberNameColumns,
      middleName: members.middleName,
      phone: members.phone,
      email: members.email,
      birthdayMonth: members.birthdayMonth,
      birthdayDay: members.birthdayDay,
      removedAt: members.removedAt,
      removedBy: members.removedByMemberId,
      deletedAt: members.deletedAt,
    })
    .from(members)
    .where(eq(members.id, memberId));
  if (!row) return null;
  const removedBy = row.removedBy
    ? (await loadMemberNames(db, [row.removedBy])).get(row.removedBy)
    : undefined;
  const term = await termForToday(db);
  // Holders read their own positions' pages; anyone else's need the permission.
  const access = await loadAccess(db, viewer.memberId);
  const linked =
    (viewer.memberId === row.id ||
      can(access, "manage-groups-and-positions")) &&
    (await isOn(db, "groups-and-positions", access));
  const [details, held, fields, photos] = await Promise.all([
    loadDetails(db, term, [row.id]),
    term ? positionsThisAndNext(db, term, row.id, linked) : [],
    loadShownFields(db, viewer, row.id).then((f) => f ?? []),
    loadPhotoUrls(db, [row.id], "large"),
  ]);
  const shown = new Set(fields.map((f) => f.key));
  const name = toMemberName(row);
  const seesPrivate = viewer.memberId === row.id || viewer.managesRoster;
  return {
    ...name,
    pronouns: shown.has("pronouns") ? name.pronouns : null,
    ...details(row.id),
    phone: shown.has("phone") ? row.phone : null,
    email: shown.has("email") ? row.email : null,
    photoUrl: photos.get(row.id) ?? null,
    fullFirstName: seesPrivate ? row.firstName : "",
    middleName: seesPrivate ? row.middleName : null,
    preferredFirstName: row.preferredFirstName,
    birthday:
      shown.has("birthday") && row.birthdayMonth && row.birthdayDay
        ? { month: row.birthdayMonth, day: row.birthdayDay }
        : null,
    positionsHeld: held,
    fields,
    removed: row.removedAt
      ? { at: row.removedAt, by: removedBy?.name ?? null }
      : null,
    deletedAt: row.deletedAt,
  };
}

/** A member's positions this term, then in the first term to start after it. */
async function positionsThisAndNext(
  db: Database,
  term: Term,
  memberId: string,
  linked: boolean,
): Promise<Profile["positionsHeld"]> {
  const all = await listTerms(db); // newest first
  const endsOn = all.find((t) => t.id === term.id)?.endsOn;
  const next = endsOn
    ? all.filter((t) => t.startsOn > endsOn).at(-1)
    : undefined;
  const held = async (termId: string, label: string) =>
    (await heldPositions(db, termId, [memberId])).map((h) => ({
      name: h.position,
      group: h.group,
      term: label,
      href: linked ? `/groups/${h.groupId}/positions/${h.positionId}` : null,
    }));
  const from = next && format(parseISO(next.startsOn), "MMM d");
  return (
    await Promise.all([
      held(term.id, term.name),
      next ? held(next.id, `${next.name}, from ${from}`) : [],
    ])
  ).flat();
}

type Details = Pick<
  RosterMember,
  "status" | "positions" | "isOfficer" | "pnmClass"
>;

/** Status, positions and PNM class for these members, three queries in all. */
export async function loadDetails(
  db: Database,
  term: Term | null,
  ids: string[],
): Promise<(id: string) => Details> {
  if (ids.length === 0) return () => none;
  const [statusRows, held, firstTerms, imported] = await Promise.all([
    term
      ? db
          .select({
            memberId: memberAccountTypes.memberId,
            id: accountTypes.id,
            name: accountTypes.name,
          })
          .from(memberAccountTypes)
          .innerJoin(
            accountTypes,
            eq(accountTypes.id, memberAccountTypes.accountTypeId),
          )
          .where(
            and(
              eq(memberAccountTypes.termId, term.id),
              inArray(memberAccountTypes.memberId, ids),
            ),
          )
      : [],
    term ? heldPositions(db, term.id, ids) : [],
    db
      .select({
        memberId: memberAccountTypes.memberId,
        startsOn: min(terms.startsOn),
      })
      .from(memberAccountTypes)
      .innerJoin(terms, eq(terms.id, memberAccountTypes.termId))
      .where(inArray(memberAccountTypes.memberId, ids))
      .groupBy(memberAccountTypes.memberId),
    db
      .select({ id: members.id, pnmClass: members.importedPnmClass })
      .from(members)
      .where(
        and(inArray(members.id, ids), isNotNull(members.importedPnmClass)),
      ),
  ]);
  const termNames = await termNamesStarting(
    db,
    firstTerms.map((f) => f.startsOn).filter((d) => d !== null),
  );
  const status = new Map(statusRows.map((s) => [s.memberId, s]));
  const first = new Map(firstTerms.map((f) => [f.memberId, f.startsOn]));
  const holds = Map.groupBy(held, (h) => h.memberId);
  const kept = new Map(imported.map((m) => [m.id, m.pnmClass]));
  return (id) => {
    const s = status.get(id);
    const mine = holds.get(id) ?? [];
    const joined = first.get(id);
    const className = joined ? termNames.get(joined) : undefined;
    return {
      status: s ? { id: s.id, name: s.name } : null,
      positions: mine.map((h) => h.position),
      isOfficer: mine.some((h) => h.isExecutiveBoard),
      pnmClass: kept.get(id) ?? className ?? null,
    };
  };
}

const none: Details = {
  status: null,
  positions: [],
  isOfficer: false,
  pnmClass: null,
};

function heldPositions(db: Database, termId: string, ids: string[]) {
  return (
    db
      .select({
        memberId: positionHolders.memberId,
        position: positions.name,
        positionId: positions.id,
        groupId: groups.id,
        group: groups.name,
        isExecutiveBoard: groups.isExecutiveBoard,
      })
      .from(positionHolders)
      .innerJoin(positions, eq(positions.id, positionHolders.positionId))
      .innerJoin(groups, eq(groups.id, positions.groupId))
      .where(
        and(
          eq(positionHolders.termId, termId),
          inArray(positionHolders.memberId, ids),
          isNull(positions.deletedAt),
        ),
      )
      // ponytail: groups and positions by name until the chapter can order them.
      .orderBy(asc(groups.name), asc(positions.name))
  );
}

async function termNamesStarting(
  db: Database,
  dates: string[],
): Promise<Map<string, string>> {
  if (dates.length === 0) return new Map();
  const rows = await db
    .select({ startsOn: terms.startsOn, name: terms.name })
    .from(terms)
    .where(inArray(terms.startsOn, [...new Set(dates)]));
  return new Map(rows.map((r) => [r.startsOn, r.name]));
}
