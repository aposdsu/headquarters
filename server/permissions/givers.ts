import { and, eq, inArray, notExists, sql } from "drizzle-orm";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import {
  accountTypes,
  admins,
  grants,
  memberAccountTypes,
  members,
  positionHolders,
  positionOverrides,
  positions,
  rolePermissions,
  terms,
} from "../db/schema.ts";
import { loadMemberNames } from "../members/name.ts";
import { can, type Access } from "./check.ts";
import type { Permission } from "./list.ts";

// Who can change permissions, and through what: an admin, a grant of their
// own, or a position or status that has it in a term that hasn't ended.
// Actions that could change this compare it before and after their work
// (`permissionGiversCheck` in actions/define.ts).

const GIVES: Permission = "change-permissions";

/**
 * The grants, positions and statuses that have the permission. A position has
 * it from any term that hasn't ended, because a finished hand-over gives next
 * term's holders what it has this term. An override that takes it away counts
 * too. A status has it from any it builds on.
 */
const carriers = (today: string) => sql`
  open_terms as (
    select ${terms.id} as id from ${terms} where ${terms.endsOn} >= ${today}
  ),
  giving as (
    select ${grants.id} as id, ${grants.memberId} as member_id,
      ${grants.positionId} as position_id, ${grants.groupId} as group_id,
      ${grants.accountTypeId} as account_type_id
    from ${grants}
    join ${rolePermissions} on ${rolePermissions.roleId} = ${grants.roleId}
      and ${rolePermissions.permission} = ${GIVES}
    where ${grants.termId} in (select id from open_terms)
      and not ${grants.needsApproval}
  ),
  giving_positions as (
    select ${positions.id} as id from ${positions}
    where ${positions.deletedAt} is null and (
      ${positions.id} in (select position_id from giving)
      or ${positions.groupId} in (select group_id from giving)
      or ${positions.id} in (
        select ${positionOverrides.positionId} from ${positionOverrides}
        where ${positionOverrides.permission} = ${GIVES}
      )
    )
  ),
  giving_types as (
    select account_type_id as id from giving where account_type_id is not null
    union
    select ${accountTypes.id} from ${accountTypes}
    join giving_types on ${accountTypes.buildsOnId} = giving_types.id
  )`;

const today = async (db: Database) =>
  chapterToday((await getChapterSettings(db)).timeZone);

/**
 * Everything that lets someone change permissions, one line each: their id,
 * then through what, such as a position held in a term. Someone removed from the chapter keeps theirs, on
 * lines of their own, since restoring them brings it back.
 */
export async function permissionGivings(db: Database): Promise<Set<string>> {
  const { rows } = (await db.execute(sql`
    with recursive ${carriers(await today(db))},
    held as (
      select ${admins.memberId} as member_id, 'admin' as by from ${admins}
      union all
      select member_id, 'grant ' || id from giving where member_id is not null
      union all
      select ${positionHolders.memberId},
        'position ' || ${positionHolders.positionId} || ' ' || ${positionHolders.termId}
      from ${positionHolders}
      where ${positionHolders.positionId} in (select id from giving_positions)
        and ${positionHolders.termId} in (select id from open_terms)
      union all
      select ${memberAccountTypes.memberId},
        'status ' || ${memberAccountTypes.accountTypeId} || ' ' || ${memberAccountTypes.termId}
      from ${memberAccountTypes}
      where ${memberAccountTypes.accountTypeId} in (select id from giving_types)
        and ${memberAccountTypes.termId} in (select id from open_terms)
    )
    select held.member_id || ' ' || held.by ||
      case when ${members.removedAt} is null then '' else ' removed' end as line
    from held join ${members} on ${members.id} = held.member_id`)) as {
    rows: { line: string }[];
  };
  return new Set(rows.map((r) => r.line));
}

/** The statuses that let the people who have them change permissions, id to name. */
export async function givingStatuses(
  db: Database,
): Promise<Map<string, string>> {
  const { rows } = (await db.execute(
    sql`with recursive ${carriers(await today(db))} select ${accountTypes.id} as id, ${accountTypes.name} as name from ${accountTypes} where ${accountTypes.id} in (select id from giving_types)`,
  )) as { rows: { id: string; name: string }[] };
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** The people `after` has a line for that `before` doesn't. */
export const newlyGiving = (before: Set<string>, after: Set<string>) => [
  ...new Set(
    [...after]
      .filter((line) => !before.has(line))
      .map((line) => line.split(" ")[0]!),
  ),
];

/** What a change to `permissionGivings` came from. */
export type GivingCauses = {
  /** Who was removed or deleted, or restored (`back`). */
  people: string[];
  back: boolean;
  positions: string[];
  statuses: string[];
};

/**
 * What made two readings differ, or null when they don't. Removing, restoring
 * or deleting someone is about them, whatever let them change permissions.
 */
export async function givingCauses(
  db: Database,
  before: Set<string>,
  after: Set<string>,
): Promise<GivingCauses | null> {
  const gone = [...before].filter((line) => !after.has(line));
  const added = [...after].filter((line) => !before.has(line));
  const lines = [...gone, ...added].map((line) => {
    const [memberId, by, id] = line.split(" ") as [string, string, string?];
    return { memberId, by, id, removed: line.endsWith(" removed") };
  });
  if (lines.length === 0) return null;
  const rows = await db
    .select({
      id: members.id,
      removedAt: members.removedAt,
      deletedAt: members.deletedAt,
    })
    .from(members)
    .where(inArray(members.id, [...new Set(lines.map((l) => l.memberId))]));
  const were = lines.slice(0, gone.length);
  const moved = rows.filter((r) =>
    were.some(
      (l) =>
        l.memberId === r.id &&
        (l.removed ? !r.removedAt || r.deletedAt : r.removedAt),
    ),
  );
  const from = (by: string) => [
    ...new Set(lines.filter((l) => l.by === by).map((l) => l.id!)),
  ];
  return {
    people: moved.map((r) => r.id),
    back: moved.every((r) => !r.removedAt),
    positions: from("position"),
    statuses: from("status"),
  };
}

/** "President", "President and Secretary", or "President, Secretary and 2 more". */
const listed = (names: string[]) =>
  names.length > 2
    ? `${names[0]}, ${names[1]} and ${names.length - 2} more`
    : names.join(" and ");

/** Who sees the names of positions, statuses and people it could be about. */
const KNOWS: Record<"people" | "positions" | "statuses", Permission[]> = {
  people: ["remove-members", "delete-an-account"],
  positions: ["manage-groups-and-positions"],
  statuses: [
    "change-a-members-status",
    "change-chapter-settings",
    "invite-and-import-members",
    "manage-the-roster",
  ],
};

/**
 * Where a refusal is read: after most saves; in Assign positions, which saves
 * many at once; on importing new people; or on one row of the Membership
 * table, which names the person itself.
 */
export type RefusalPlace = "save" | "assign-positions" | "import" | "row";

const only = (what: string, why: string) =>
  `Only someone who can change permissions can ${what}, because ${why}.`;

/** Why statuses such as "Active" can't be given or taken away. */
export const statusRefusal = (names: string[]) =>
  only(
    `give or take away ${listed(names)}`,
    `${names.length === 1 ? "it lets" : "they let"} members change them`,
  );

/**
 * Why someone who can't change permissions is refused, naming what it's about
 * when they may see that name.
 */
export async function giversOnly(
  db: Database,
  access: Access,
  causes: GivingCauses,
  place: RefusalPlace,
): Promise<string> {
  const say = (why: string, ask = "Ask an admin to do it.") =>
    `${only("do this", why)}${place === "row" ? "" : `\n${ask}`}`;
  const knows = (what: keyof typeof KNOWS) =>
    causes[what].length > 0 && KNOWS[what].some((p) => can(access, p));

  if (causes.people.length > 0) {
    if (!knows("people")) return say("it changes who else can");
    const names = await loadMemberNames(db, causes.people);
    const who = listed([...names.values()].map((m) => m.name).sort());
    return say(
      `${who} ${causes.back ? "could change them again" : "can change them"}`,
    );
  }
  if (knows("positions")) {
    const names = await lettingPositions(db, causes.positions);
    const one = names.length === 1;
    if (names.length > 0 && place === "row") {
      return only(
        `change who holds ${listed(names)}`,
        `${one ? "it lets its" : "they let their"} holders change them`,
      );
    }
    if (names.length > 0) {
      return say(
        `${listed(names)} ${one ? "lets its" : "let their"} holders change them`,
        place === "assign-positions"
          ? `Leave ${listed(names)} as ${one ? "it was" : "they were"} to save the rest, or ask an admin.`
          : undefined,
      );
    }
  }
  if (knows("statuses")) {
    const rows = await db
      .select({ name: accountTypes.name })
      .from(accountTypes)
      .where(inArray(accountTypes.id, causes.statuses));
    const names = rows.map((r) => r.name).sort();
    if (names.length > 0 && place === "row") return statusRefusal(names);
    if (names.length > 0) {
      return say(
        `${listed(names)} ${names.length === 1 ? "lets" : "let"} members change them`,
        place === "import"
          ? "Give those people another status, or ask an admin to import them."
          : undefined,
      );
    }
  }
  return say("it changes who else can");
}

/** Their names, leaving out any that take the permission away: they don't let anyone. */
async function lettingPositions(db: Database, ids: string[]) {
  const rows = await db
    .select({ name: positions.name })
    .from(positions)
    .where(
      and(
        inArray(positions.id, ids),
        notExists(
          db
            .select({ id: positionOverrides.id })
            .from(positionOverrides)
            .where(
              and(
                eq(positionOverrides.positionId, positions.id),
                eq(positionOverrides.permission, GIVES),
                eq(positionOverrides.effect, "take-away"),
              ),
            ),
        ),
      ),
    );
  return [...new Set(rows.map((r) => r.name))].sort();
}
