import { and, eq, sql, type SQL } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { auditLog, invitations, members } from "../db/schema.ts";

// Whether a member's record holds anything beyond the invitation it was made
// for, so cancelling the invitation can delete it. It asks the database which
// tables and columns can name a member, so one added later counts by itself.
// What's listed below is only what may go with the record.

/** Where a member is named by their invitation, or by a mark the app made without anyone. */
const GOES_WITH_IT = new Map<string, SQL | null>([
  ["invitations.member_id", null],
  // Their status, and their profile as an import or an officer filled it in.
  ["member_account_types.member_id", null],
  ["member_account_type_changes.member_id", null],
  ["profile_answers.member_id", null],
  // Everyone an announcement is for has these, whether they've joined or not.
  ["announcement_reached.member_id", null],
  ["notifications.member_id", null],
  // Left out of an email to a group, for having no address that works.
  ["group_email_skipped.member_id", null],
  // A dues task ticks itself off for a status that pays none. Any other is theirs.
  [
    "task_completions.member_id",
    sql`exists (select 1 from tasks t where t.id = c.task_id and t.how = 'dues')`,
  ],
]);

const TABLES = [...GOES_WITH_IT.keys()].map((name) => name.split(".")[0]!);

/** Columns that name a member without being part of their record. */
const NOT_A_RECORD = [
  // The record of changes outlives whoever it's about.
  "audit_log.record_id",
  "audit_log.request_id",
  // The app's own work to do, which finds nobody and does nothing.
  "outbox.payload",
  "scheduled_job.payload",
];

/** An import makes hundreds of records before their invitations, all in one go. */
const MADE_TOGETHER = sql`interval '5 minutes'`;

/**
 * Whether anything but their invitation is kept about this member. The caller
 * holds the member's row, so nothing new can name them until it's done.
 */
export async function hasOtherRecords(
  tx: Database,
  memberId: string,
): Promise<boolean> {
  if (!(await madeWithInvitation(tx, memberId))) return true;
  const checks = [
    ...(await linked(tx, memberId)),
    ...(await unlinked(tx, memberId)),
  ];
  const { rows } = (await tx.execute(
    sql`select ${sql.join(checks, sql` or `)} as found`,
  )) as { rows: { found: boolean }[] };
  return rows[0]!.found;
}

/** Someone added by hand can be invited later, and was in the chapter before. */
async function madeWithInvitation(tx: Database, memberId: string) {
  const [made] = await tx
    .select({ id: members.id })
    .from(members)
    .innerJoin(invitations, eq(invitations.memberId, members.id))
    .where(
      and(
        eq(members.id, memberId),
        sql`${invitations.createdAt} - ${members.createdAt} < ${MADE_TOGETHER}`,
        sql`not exists (select 1 from ${auditLog} where ${auditLog.action} = 'members.add' and ${auditLog.recordId} = ${memberId})`,
      ),
    );
  return made !== undefined;
}

/** Rows a foreign key ties to the member, or to a row that goes with them. */
async function linked(tx: Database, memberId: string): Promise<SQL[]> {
  // Names come quoted from the database's own list of tables.
  const { rows } = (await tx.execute(sql`
    select con.conrelid::regclass::text as child,
      con.confrelid::regclass::text as parent,
      min(ca.attname) as first,
      string_agg(format('c.%I = p.%I', ca.attname, pa.attname), ' and ') as matches
    from pg_constraint con
    cross join lateral unnest(con.conkey, con.confkey) as k(child, parent)
    join pg_attribute ca on ca.attrelid = con.conrelid and ca.attnum = k.child
    join pg_attribute pa on pa.attrelid = con.confrelid and pa.attnum = k.parent
    where con.contype = 'f'
      and con.confrelid in (${sql.join(
        ["members", ...TABLES].map((t) => sql`${t}::regclass`),
        sql`, `,
      )})
    group by con.oid, con.conrelid, con.confrelid`)) as {
    rows: {
      child: string;
      parent: string;
      first: string;
      matches: string;
    }[];
  };
  return rows.flatMap(({ child, parent, first, matches }) => {
    const goes =
      parent === "members" ? GOES_WITH_IT.get(`${child}.${first}`) : undefined;
    if (goes === null) return [];
    const whose = sql.raw(parent === "members" ? "p.id" : "p.member_id");
    return sql`exists (select 1 from ${sql.raw(child)} c join ${sql.raw(parent)} p on ${sql.raw(matches)} where ${whose} = ${memberId}::uuid${goes ? sql` and not ${goes}` : sql``})`;
  });
}

/** Rows that name the member with no foreign key: an id, or inside a list. */
async function unlinked(tx: Database, memberId: string): Promise<SQL[]> {
  const { rows } = (await tx.execute(sql`
    select c.relname || '.' || a.attname as place,
      c.oid::regclass::text as child,
      quote_ident(a.attname) as column,
      a.atttypid::regtype::text as type
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid and c.relkind in ('r', 'p')
    where c.relnamespace = (select relnamespace from pg_class where oid = 'members'::regclass)
      and a.attnum > 0
      and not a.attisdropped
      and (
        a.atttypid in ('uuid'::regtype, 'uuid[]'::regtype, 'jsonb'::regtype)
        or (a.atttypid = 'text'::regtype and a.attname like '%\\_id')
      )
      and not exists (
        select 1 from pg_constraint k
        where k.conrelid = c.oid and a.attnum = any (k.conkey)
          and (k.contype = 'f' or (k.contype = 'p' and cardinality(k.conkey) = 1))
      )`)) as {
    rows: {
      place: string;
      child: string;
      column: string;
      type: string;
    }[];
  };
  return rows.flatMap(({ place, child, column, type }) => {
    if (NOT_A_RECORD.includes(place) || TABLES.includes(place.split(".")[0]!))
      return [];
    const name = sql.raw(`c.${column}`);
    const names =
      type === "uuid"
        ? sql`${name} = ${memberId}::uuid`
        : type === "text"
          ? sql`${name} = ${memberId}`
          : sql`position(${memberId} in ${name}::text) > 0`;
    return sql`exists (select 1 from ${sql.raw(child)} c where ${names})`;
  });
}
