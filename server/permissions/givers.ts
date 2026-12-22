import { sql } from "drizzle-orm";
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
import type { Permission } from "./list.ts";

// Who can change permissions, and through what: an admin, a grant of their
// own, or a position or status that has it in a term that hasn't ended.
// Actions that could change this compare it before and after their work
// (`permissionGiversCheck` in actions/define.ts).

const GIVES: Permission = "change-permissions";

// Placeholder copy, not yet worded by the designer.
export const GIVERS_ONLY =
  "Only someone who can change permissions can do this, because it changes who else can.";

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

/** The statuses that let the people who have them change permissions. */
export async function givingStatuses(db: Database): Promise<Set<string>> {
  const { rows } = (await db.execute(
    sql`with recursive ${carriers(await today(db))} select id from giving_types`,
  )) as { rows: { id: string }[] };
  return new Set(rows.map((r) => r.id));
}

/** The people `after` has a line for that `before` doesn't. */
export const newlyGiving = (before: Set<string>, after: Set<string>) => [
  ...new Set(
    [...after]
      .filter((line) => !before.has(line))
      .map((line) => line.split(" ")[0]!),
  ),
];

/** Whether two readings of `permissionGivings` differ. */
export const givingsDiffer = (a: Set<string>, b: Set<string>) =>
  a.size !== b.size || [...a].some((line) => !b.has(line));
