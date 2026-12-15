import { and, asc, eq, inArray, isNull, min } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import {
  accountTypes,
  groups,
  memberAccountTypes,
  members,
  positionHolders,
  positions,
  terms,
} from "../db/schema.ts";
import { termForToday, type Term } from "../terms.ts";
import {
  memberNameColumns,
  shownFirstNameSql,
  toMemberName,
  type MemberName,
} from "./name.ts";

// What the Members page and profiles read. Reading isn't an action:
// nothing changes and nothing goes in the audit log. Contact phone and email
// show to every member to start (DESIGN.md › Members and access › Profile
// fields › Starting values); once each field has its own setting, these read
// only what the viewer may see.

export type RosterMember = MemberName & {
  /** Their account type this term; null when none is recorded. */
  status: { id: string; name: string } | null;
  /** The positions they hold this term, by group and then name. */
  positions: string[];
  /** Holds a position in the executive board this term: an officer. */
  isOfficer: boolean;
  /** Their PNM class by its term ("Fall 2025"): the first term HQ has a status for them in. */
  pnmClass: string | null;
  phone: string | null;
  email: string | null;
};

export type Roster = {
  term: Term | null;
  /** The chapter's account types, in the order Chapter settings lists them. */
  statuses: Status[];
  /** Everyone, by shown first name and then last name. */
  members: RosterMember[];
};

/** Everyone on the chapter's records, with what the roster shows of them. */
export async function loadRoster(db: Database): Promise<Roster> {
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
      .orderBy(asc(shownFirstNameSql), asc(members.lastName), asc(members.id)),
  ]);
  const details = await loadDetails(
    db,
    term,
    rows.map((r) => r.id),
  );
  return {
    term,
    statuses,
    members: rows.map((r) => ({
      ...toMemberName(r),
      ...details(r.id),
      phone: r.phone,
      email: r.email,
    })),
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
  preferredFirstName: string | null;
  birthday: { month: number; day: number } | null;
  /** Every position this term, with its group and the term's name. */
  positionsHeld: { name: string; group: string; term: string }[];
};

/** One member's profile, or null when there's no such member. */
export async function loadProfile(
  db: Database,
  memberId: string,
): Promise<Profile | null> {
  const [row] = await db
    .select({
      ...memberNameColumns,
      phone: members.phone,
      email: members.email,
      birthdayMonth: members.birthdayMonth,
      birthdayDay: members.birthdayDay,
    })
    .from(members)
    .where(eq(members.id, memberId));
  if (!row) return null;
  const term = await termForToday(db);
  const [details, held] = await Promise.all([
    loadDetails(db, term, [row.id]),
    term
      ? heldPositions(db, term.id, [row.id]).then((rows) =>
          rows.map((h) => ({
            name: h.position,
            group: h.group,
            term: term.name,
          })),
        )
      : [],
  ]);
  return {
    ...toMemberName(row),
    ...details(row.id),
    phone: row.phone,
    email: row.email,
    fullFirstName: row.firstName,
    preferredFirstName: row.preferredFirstName,
    birthday:
      row.birthdayMonth && row.birthdayDay
        ? { month: row.birthdayMonth, day: row.birthdayDay }
        : null,
    positionsHeld: held,
  };
}

type Details = Pick<
  RosterMember,
  "status" | "positions" | "isOfficer" | "pnmClass"
>;

/** Status, positions and PNM class for these members, three queries in all. */
async function loadDetails(
  db: Database,
  term: Term | null,
  ids: string[],
): Promise<(id: string) => Details> {
  if (ids.length === 0) return () => none;
  const [statusRows, held, firstTerms] = await Promise.all([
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
  ]);
  const termNames = await termNamesStarting(
    db,
    firstTerms.map((f) => f.startsOn).filter((d) => d !== null),
  );
  const status = new Map(statusRows.map((s) => [s.memberId, s]));
  const first = new Map(firstTerms.map((f) => [f.memberId, f.startsOn]));
  const holds = Map.groupBy(held, (h) => h.memberId);
  return (id) => {
    const s = status.get(id);
    const mine = holds.get(id) ?? [];
    const joined = first.get(id);
    const className = joined ? termNames.get(joined) : undefined;
    return {
      status: s ? { id: s.id, name: s.name } : null,
      positions: mine.map((h) => h.position),
      isOfficer: mine.some((h) => h.isExecutiveBoard),
      pnmClass: className ?? null,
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
