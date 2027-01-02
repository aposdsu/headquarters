import { TZDate } from "@date-fns/tz";
import { allIn, mapIn } from "../in-turn.ts";
import { format, subDays } from "date-fns";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  STATUS_WORDS,
  type LogKind,
  type LogRow,
  type LogTab,
  type ProblemStatus,
} from "../../lib/log-columns.ts";
import { VERB_LABELS, withoutActor } from "../audit-kinds.ts";
import { fullTime, shortTime } from "../audit-rows.ts";
import { chapterToday, formatChapterTime } from "../chapter-time.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  auditLog,
  emailLog,
  errorLog,
  jobLog,
  members,
  systemAdmins,
  systemSignInLog,
} from "../db/schema.ts";

// Everything Logs shows, read on each visit. Each kind is read on its own,
// narrowed by the filters, then the kinds are put in order together: the page
// asks each for only as many entries as it will show.

export type LogQuery = {
  tab: LogTab;
  search: string;
  /** "", "problems" or one problem status. */
  status: string;
  /** A system admin's id. */
  person: string;
  dates: "any" | "today" | "7d" | "30d" | "custom";
  from: string;
  to: string;
  dir: "asc" | "desc";
};

export const DATE_WORDS = [
  { value: "any", label: "Any time" },
  { value: "today", label: "Today" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "custom", label: "Choose dates…" },
] as const;

const PROBLEMS: readonly ProblemStatus[] = [
  "open",
  "failed",
  "locked-out",
  "waiting",
];

const escapeLike = (words: string) => words.replace(/[\\%_]/g, (c) => `\\${c}`);

/** The first and last moment of the days a Dates choice covers, in the chapter's time zone. */
function between(q: LogQuery, timeZone: string) {
  const today = chapterToday(timeZone);
  const back = (days: number) =>
    format(
      subDays(new TZDate(`${today}T12:00:00`, timeZone), days),
      "yyyy-MM-dd",
    );
  const days =
    q.dates === "today"
      ? { from: today, to: today }
      : q.dates === "7d"
        ? { from: back(6), to: today }
        : q.dates === "30d"
          ? { from: back(29), to: today }
          : q.dates === "custom"
            ? { from: q.from, to: q.to }
            : { from: "", to: "" };
  const day = /^\d{4}-\d{2}-\d{2}$/;
  return {
    from: day.test(days.from)
      ? new TZDate(`${days.from}T00:00:00`, timeZone)
      : null,
    to: day.test(days.to)
      ? new TZDate(`${days.to}T23:59:59.999`, timeZone)
      : null,
  };
}

type Words = { timeZone: string; today: Date };

const base = (at: Date, w: Words) => ({
  time: shortTime(at, w.timeZone, w.today),
  timeFull: fullTime(at, w.timeZone),
  day: formatChapterTime(at, w.timeZone, "MMM d, yyyy"),
});

const blank = {
  problem: null,
  statusText: "",
  person: "",
  action: "",
  record: "",
  detail: "",
  times: 0,
  location: "",
  error: "",
  firstSeen: "",
  device: "",
  recipients: 0,
  tries: 0,
} as const;

type Timed = { at: Date; row: LogRow };

type ChangeRow = {
  id: string;
  at: Date;
  person: string;
  verb: keyof typeof VERB_LABELS | null;
  summary: string;
  record: string;
  field: string | null;
  before: string | null;
  after: string | null;
  withheld: boolean;
};

/** Giving or taking away the admin role records no field, so its detail is worded here. */
const ADMIN_ROLE_DETAIL: Record<string, string> = {
  "Gave the admin role": "Made an admin",
  "Removed the admin role": "Admin role removed",
};

const changeRow = (e: ChangeRow, w: Words): LogRow => ({
  ...blank,
  ...base(e.at, w),
  key: `change:${e.id}`,
  kind: "change",
  person: e.person,
  action: e.verb ? VERB_LABELS[e.verb] : withoutActor(e.summary),
  record: e.record,
  detail:
    e.field && !e.withheld
      ? [e.field, [e.before, e.after].filter(Boolean).join(" → ")]
          .filter(Boolean)
          .join(": ")
      : (e.field ?? ADMIN_ROLE_DETAIL[withoutActor(e.summary)] ?? ""),
});

const errorRow = (e: typeof errorLog.$inferSelect, w: Words): LogRow => ({
  ...blank,
  ...base(e.lastSeenAt, w),
  key: `error:${e.id}`,
  kind: "error",
  problem: e.status === "open" ? "open" : null,
  statusText: e.status === "open" ? "" : "Fixed",
  action: "Error",
  record: e.location,
  detail: e.message,
  times: e.times,
  location: e.location,
  error: e.message,
  firstSeen: shortTime(e.firstSeenAt, w.timeZone, w.today),
});

const signInRow = (
  e: {
    id: string;
    at: Date;
    status: string;
    person: string;
    action: string;
    device: string;
  },
  w: Words,
): LogRow => {
  const problem: ProblemStatus | null =
    e.status === "locked-out"
      ? "locked-out"
      : e.status === "signed-in"
        ? null
        : "failed";
  return {
    ...blank,
    ...base(e.at, w),
    key: `sign-in:${e.id}`,
    kind: "sign-in",
    problem,
    statusText: problem ? "" : "Signed in",
    person: e.person,
    action: e.action,
    detail: e.device,
    device: e.device,
  };
};

const emailRow = (e: typeof emailLog.$inferSelect, w: Words): LogRow => {
  const problem = e.status === "sent" ? null : e.status;
  return {
    ...blank,
    ...base(e.at, w),
    key: `email:${e.id}`,
    kind: "email",
    problem,
    statusText: problem ? "" : "Sent",
    action: "Sent an email",
    record: e.kind,
    detail: e.detail,
    recipients: e.recipients,
  };
};

const jobRow = (e: typeof jobLog.$inferSelect, w: Words): LogRow => {
  const problem = e.status === "done" ? null : e.status;
  return {
    ...blank,
    ...base(e.at, w),
    key: `job:${e.id}`,
    kind: "job",
    problem,
    statusText: problem ? "" : "Done",
    action: "Ran a job",
    record: e.job,
    detail: e.detail,
    tries: e.tries,
  };
};

/** Narrows one kind by the filters it has: a status filter keeps only the kinds that have that status. */
function narrow(
  q: LogQuery,
  range: ReturnType<typeof between>,
  at: SQL | undefined,
  statuses: (p: readonly ProblemStatus[]) => SQL | null,
  words: SQL | undefined,
): SQL | null {
  const wanted: readonly ProblemStatus[] =
    q.status === "problems"
      ? PROBLEMS.filter((p) => p !== "waiting")
      : PROBLEMS.filter((p) => p === q.status);
  const status = q.status ? statuses(wanted) : undefined;
  if (status === null) return null;
  return (
    and(
      status,
      words,
      range.from && at ? gte(at, range.from) : undefined,
      range.to && at ? lte(at, range.to) : undefined,
    ) ?? sql`true`
  );
}

const search = (q: LogQuery, ...columns: SQL[]): SQL | undefined =>
  q.search.trim()
    ? or(
        ...columns.map(
          (c) => sql`${c} ilike ${`%${escapeLike(q.search.trim())}%`}`,
        ),
      )
    : undefined;

const order = (q: LogQuery) => (q.dir === "asc" ? asc : desc);

type Reader = (
  db: Database,
  q: LogQuery,
  range: ReturnType<typeof between>,
  w: Words,
  take: number,
) => Promise<{ total: number; rows: Timed[] }>;

const none = { total: 0, rows: [] };

const actorMember = alias(members, "actor_member");

const readChanges: Reader = async (db, q, range, w, take) => {
  const who = sql<string>`coalesce(nullif(btrim(${actorMember.preferredFirstName}), ''), btrim(${actorMember.firstName})) || ' ' || btrim(${actorMember.lastName})`;
  const person = sql<string>`coalesce(${who}, ${auditLog.actorName}, case ${auditLog.actorKind} when 'hq' then 'The app' when 'developer' then 'A developer' else 'System admin' end)`;
  // A system admin's changes carry their name then, not their id.
  const admin = q.person
    ? await db
        .select({
          f: systemAdmins.firstName,
          l: systemAdmins.lastName,
          e: systemAdmins.email,
        })
        .from(systemAdmins)
        .where(eq(systemAdmins.id, q.person))
    : [];
  const name = admin[0]
    ? `${admin[0].f ?? ""} ${admin[0].l ?? ""}`.trim() || admin[0].e
    : null;
  if (q.person && !name) return none;
  const where = narrow(
    q,
    range,
    sql`${auditLog.at}`,
    // Changes have no status.
    () => null,
    search(
      q,
      sql`${auditLog.summary}`,
      sql`${auditLog.recordName}`,
      sql`${person}`,
    ),
  );
  if (!where) return none;
  const filter = and(where, name ? eq(auditLog.actorName, name) : undefined);
  const [counted, rows] = await allIn(db, [
    async () =>
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(auditLog)
        .leftJoin(actorMember, eq(actorMember.id, auditLog.actorMemberId))
        .where(filter),
    async () =>
      db
        .select({
          id: auditLog.id,
          at: auditLog.at,
          person,
          verb: auditLog.verb,
          summary: auditLog.summary,
          record: auditLog.recordName,
          field: auditLog.field,
          before: auditLog.before,
          after: auditLog.after,
          withheld: auditLog.withheld,
        })
        .from(auditLog)
        .leftJoin(actorMember, eq(actorMember.id, auditLog.actorMemberId))
        .where(filter)
        .orderBy(order(q)(auditLog.at), order(q)(auditLog.id))
        .limit(take),
  ]);
  return {
    total: counted[0]?.n ?? 0,
    rows: rows.map((e) => ({ at: e.at, row: changeRow(e, w) })),
  };
};

const readErrors: Reader = async (db, q, range, w, take) => {
  if (q.person) return none;
  const where = narrow(
    q,
    range,
    sql`${errorLog.lastSeenAt}`,
    (wanted) => (wanted.includes("open") ? eq(errorLog.status, "open") : null),
    search(
      q,
      sql`${errorLog.message}`,
      sql`${errorLog.location}`,
      sql`coalesce(${errorLog.page}, '')`,
    ),
  );
  if (!where) return none;
  const [total, rows] = await allIn(db, [
    async () => db.$count(errorLog, where),
    async () =>
      db
        .select()
        .from(errorLog)
        .where(where)
        .orderBy(order(q)(errorLog.lastSeenAt), order(q)(errorLog.id))
        .limit(take),
  ]);
  return {
    total,
    rows: rows.map((e) => ({ at: e.lastSeenAt, row: errorRow(e, w) })),
  };
};

const readSignIns: Reader = async (db, q, range, w, take) => {
  const person = sql<string>`coalesce(nullif(btrim(coalesce(${systemAdmins.firstName}, '') || ' ' || coalesce(${systemAdmins.lastName}, '')), ''), ${systemAdmins.email}, 'Nobody with that address')`;
  const where = narrow(
    q,
    range,
    sql`${systemSignInLog.at}`,
    (wanted) => {
      const bad = [
        wanted.includes("failed") &&
          inArray(systemSignInLog.status, ["wrong-password", "wrong-code"]),
        wanted.includes("locked-out") &&
          eq(systemSignInLog.status, "locked-out"),
      ].filter((c): c is SQL => Boolean(c));
      return bad.length ? (or(...bad) ?? null) : null;
    },
    search(
      q,
      sql`${person}`,
      sql`${systemSignInLog.action}`,
      sql`${systemSignInLog.device}`,
    ),
  );
  if (!where) return none;
  const filter = and(
    where,
    q.person ? eq(systemSignInLog.systemAdminId, q.person) : undefined,
  );
  const joined = () =>
    db
      .select({
        id: systemSignInLog.id,
        at: systemSignInLog.at,
        status: systemSignInLog.status,
        person,
        action: systemSignInLog.action,
        device: systemSignInLog.device,
      })
      .from(systemSignInLog)
      .leftJoin(
        systemAdmins,
        eq(systemAdmins.id, systemSignInLog.systemAdminId),
      );
  const [counted, rows] = await allIn(db, [
    async () =>
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(systemSignInLog)
        .leftJoin(
          systemAdmins,
          eq(systemAdmins.id, systemSignInLog.systemAdminId),
        )
        .where(filter),
    async () =>
      joined()
        .where(filter)
        .orderBy(order(q)(systemSignInLog.at), order(q)(systemSignInLog.id))
        .limit(take),
  ]);
  return {
    total: counted[0]?.n ?? 0,
    rows: rows.map((e) => ({ at: e.at, row: signInRow(e, w) })),
  };
};

/** The statuses of an email or a job that need a look: failed, and waiting. */
function workStatus(
  failed: SQL,
  waiting: SQL,
  wanted: readonly ProblemStatus[],
): SQL | null {
  const bad = [
    wanted.includes("failed") && failed,
    wanted.includes("waiting") && waiting,
  ].filter((c): c is SQL => Boolean(c));
  return bad.length ? (or(...bad) ?? null) : null;
}

const readEmails: Reader = async (db, q, range, w, take) => {
  if (q.person) return none;
  const where = narrow(
    q,
    range,
    sql`${emailLog.at}`,
    (wanted) =>
      workStatus(
        sql`${emailLog.status} = 'failed'`,
        sql`${emailLog.status} = 'waiting'`,
        wanted,
      ),
    search(q, sql`${emailLog.kind}`, sql`${emailLog.detail}`),
  );
  if (!where) return none;
  const [total, rows] = await allIn(db, [
    async () => db.$count(emailLog, where),
    async () =>
      db
        .select()
        .from(emailLog)
        .where(where)
        .orderBy(order(q)(emailLog.at), order(q)(emailLog.id))
        .limit(take),
  ]);
  return {
    total,
    rows: rows.map((e) => ({ at: e.at, row: emailRow(e, w) })),
  };
};

const readJobs: Reader = async (db, q, range, w, take) => {
  if (q.person) return none;
  const where = narrow(
    q,
    range,
    sql`${jobLog.at}`,
    (wanted) =>
      workStatus(
        sql`${jobLog.status} = 'failed'`,
        sql`${jobLog.status} = 'waiting'`,
        wanted,
      ),
    search(q, sql`${jobLog.job}`, sql`${jobLog.detail}`),
  );
  if (!where) return none;
  const [total, rows] = await allIn(db, [
    async () => db.$count(jobLog, where),
    async () =>
      db
        .select()
        .from(jobLog)
        .where(where)
        .orderBy(order(q)(jobLog.at), order(q)(jobLog.id))
        .limit(take),
  ]);
  return { total, rows: rows.map((e) => ({ at: e.at, row: jobRow(e, w) })) };
};

const READERS: Record<LogKind, Reader> = {
  change: readChanges,
  error: readErrors,
  "sign-in": readSignIns,
  email: readEmails,
  job: readJobs,
};

const KINDS_OF: Record<LogTab, readonly LogKind[]> = {
  all: ["change", "error", "sign-in", "email", "job"],
  changes: ["change"],
  errors: ["error"],
  "sign-ins": ["sign-in"],
  emails: ["email"],
  jobs: ["job"],
};

export type LogPage = { rows: LogRow[]; total: number };

/** One page of a tab's entries, newest first unless the query says otherwise. */
export async function readLogs(
  db: Database,
  q: LogQuery,
  timeZone: string,
  page: { offset: number; limit: number },
): Promise<LogPage> {
  const range = between(q, timeZone);
  const w: Words = { timeZone, today: now() };
  const read = await mapIn(db, KINDS_OF[q.tab], (k) =>
    READERS[k](db, q, range, w, page.offset + page.limit),
  );
  const merged = read
    .flatMap((r) => r.rows)
    .sort((a, b) => {
      const by = a.at.getTime() - b.at.getTime();
      return q.dir === "asc" ? by : -by;
    });
  return {
    total: read.reduce((n, r) => n + r.total, 0),
    rows: merged.slice(page.offset, page.offset + page.limit).map((t) => t.row),
  };
}

/** The three changes just before something started, newest first. New versions are among them. */
export async function changesBefore(
  db: Database,
  started: Date,
  timeZone: string,
) {
  const w: Words = { timeZone, today: now() };
  const rows = await db
    .select({
      id: auditLog.id,
      at: auditLog.at,
      summary: auditLog.summary,
    })
    .from(auditLog)
    .where(lt(auditLog.at, started))
    .orderBy(desc(auditLog.at), desc(auditLog.id))
    .limit(3);
  return rows.map((r) => ({
    key: r.id,
    words: withoutActor(r.summary),
    time: shortTime(r.at, w.timeZone, w.today),
  }));
}

/** A system admin's name for the Person filter. */
export async function adminsForFilter(db: Database) {
  const rows = await db
    .select({
      id: systemAdmins.id,
      f: systemAdmins.firstName,
      l: systemAdmins.lastName,
      e: systemAdmins.email,
    })
    .from(systemAdmins)
    .orderBy(asc(systemAdmins.email));
  return rows.map((a) => ({
    value: a.id,
    label: `${a.f ?? ""} ${a.l ?? ""}`.trim() || a.e,
  }));
}

export type OpenedEntry = {
  row: LogRow;
  /** Labelled facts the panel lists. */
  facts: { label: string; value: string }[];
  /** "Changes before it started": the three just before it, when it has them. */
  before: { key: string; words: string; time: string }[] | null;
  /** The id to mark fixed, while an error is open. */
  fixable: string | null;
  /** For a failed or waiting email or job, whether it will be tried again. */
  retry: boolean | null;
  /** The error's own words, for finding it in the error tracker. */
  trackerSearch: string | null;
};

const when = (at: Date, timeZone: string) => fullTime(at, timeZone);

/** One entry opened beside the list, by its key, with what the panel adds. Null when it's gone. */
export async function openEntry(
  db: Database,
  key: string,
  timeZone: string,
): Promise<OpenedEntry | null> {
  const split = key.indexOf(":");
  const kind = key.slice(0, split);
  const id = key.slice(split + 1);
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)
  )
    return null;
  const w: Words = { timeZone, today: now() };
  const entry = (
    row: LogRow,
    facts: OpenedEntry["facts"],
    extra: Partial<OpenedEntry> = {},
  ): OpenedEntry => ({
    row,
    facts,
    before: null,
    fixable: null,
    retry: null,
    trackerSearch: null,
    ...extra,
  });
  const statusWords = (r: LogRow) =>
    r.problem ? STATUS_WORDS[r.problem] : r.statusText;
  if (kind === "error") {
    const [e] = await db.select().from(errorLog).where(eq(errorLog.id, id));
    if (!e) return null;
    const row = errorRow(e, w);
    return entry(
      row,
      [
        { label: "Status", value: statusWords(row) },
        { label: "Last seen", value: when(e.lastSeenAt, timeZone) },
        { label: "First seen", value: when(e.firstSeenAt, timeZone) },
        { label: "Times", value: e.times.toLocaleString("en-US") },
        { label: "Location", value: e.location },
        { label: "Error", value: e.message },
        { label: "App version", value: e.appVersion ?? "Not known" },
        { label: "Page", value: e.page ?? "Not known" },
        { label: "Entry ID", value: e.id },
      ],
      {
        before: await changesBefore(db, e.firstSeenAt, timeZone),
        fixable: e.status === "open" ? e.id : null,
        trackerSearch: e.message,
      },
    );
  }
  if (kind === "email") {
    const [e] = await db.select().from(emailLog).where(eq(emailLog.id, id));
    if (!e) return null;
    const row = emailRow(e, w);
    return entry(
      row,
      [
        { label: "Status", value: statusWords(row) },
        { label: "Time", value: when(e.at, timeZone) },
        { label: "Email", value: e.kind },
        { label: "Recipients", value: String(e.recipients) },
        ...(e.detail ? [{ label: "Detail", value: e.detail }] : []),
      ],
      row.problem
        ? {
            before: await changesBefore(db, e.at, timeZone),
            retry: e.willRetry,
          }
        : {},
    );
  }
  if (kind === "job") {
    const [e] = await db.select().from(jobLog).where(eq(jobLog.id, id));
    if (!e) return null;
    const row = jobRow(e, w);
    return entry(
      row,
      [
        { label: "Status", value: statusWords(row) },
        { label: "Time", value: when(e.at, timeZone) },
        { label: "Job", value: e.job },
        { label: "Tries", value: String(e.tries) },
        ...(e.detail ? [{ label: "Detail", value: e.detail }] : []),
      ],
      row.problem
        ? {
            before: await changesBefore(db, e.at, timeZone),
            retry: e.willRetry,
          }
        : {},
    );
  }
  if (kind === "sign-in") {
    const [e] = await db
      .select({
        id: systemSignInLog.id,
        at: systemSignInLog.at,
        status: systemSignInLog.status,
        person: sql<string>`coalesce(nullif(btrim(coalesce(${systemAdmins.firstName}, '') || ' ' || coalesce(${systemAdmins.lastName}, '')), ''), ${systemAdmins.email}, 'Nobody with that address')`,
        action: systemSignInLog.action,
        device: systemSignInLog.device,
      })
      .from(systemSignInLog)
      .leftJoin(
        systemAdmins,
        eq(systemAdmins.id, systemSignInLog.systemAdminId),
      )
      .where(eq(systemSignInLog.id, id));
    if (!e) return null;
    const row = signInRow(e, w);
    return entry(row, [
      { label: "Status", value: statusWords(row) },
      { label: "Time", value: when(e.at, timeZone) },
      { label: "Person", value: row.person },
      { label: "Action", value: row.action },
      { label: "Device", value: row.device },
    ]);
  }
  if (kind === "change") {
    const [e] = await db
      .select({
        id: auditLog.id,
        at: auditLog.at,
        person: sql<string>`coalesce(${auditLog.actorName}, case ${auditLog.actorKind} when 'hq' then 'The app' when 'developer' then 'A developer' else 'System admin' end)`,
        verb: auditLog.verb,
        summary: auditLog.summary,
        record: auditLog.recordName,
        field: auditLog.field,
        before: auditLog.before,
        after: auditLog.after,
        withheld: auditLog.withheld,
      })
      .from(auditLog)
      .where(eq(auditLog.id, id));
    if (!e) return null;
    const row = changeRow(e, w);
    return entry(row, [
      { label: "Time", value: when(e.at, timeZone) },
      { label: "Person", value: row.person },
      { label: "Action", value: row.action },
      { label: "Record", value: row.record },
      ...(e.field ? [{ label: "Field", value: e.field }] : []),
      ...(e.withheld
        ? [{ label: "Value", value: "Not kept, to protect it" }]
        : [
            ...(e.before ? [{ label: "Before", value: e.before }] : []),
            ...(e.after ? [{ label: "After", value: e.after }] : []),
          ]),
    ]);
  }
  return null;
}
