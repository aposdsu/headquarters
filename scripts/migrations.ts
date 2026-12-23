// The database migrations in drizzle/: which there are, how to apply the ones a
// database hasn't run, and the schema they add up to.
//
// The numbered migrations (0000_…) are listed in drizzle/meta/_journal.json,
// which never changes again. Every later one is named after the UTC moment it
// was generated (YYYYMMDDHHMMSS_name.sql), so pull requests made side by side
// never pick the same name or edit the same file, and land in any order.

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { sql, type SQL } from "drizzle-orm";

export const TIMESTAMPED =
  /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})_[^.]+\.sql$/;

export type Migration = {
  tag: string;
  // The id recorded in drizzle.__drizzle_migrations.created_at, the column
  // drizzle-orm's own migrator used, so databases it migrated keep their
  // record: the journal's `when` for the journal's migrations, the name's
  // moment in milliseconds for the rest.
  createdAt: number;
  hash: string;
  statements: string[];
};

export type JournalEntry = { idx: number; tag: string; when: number };

export function readJournal(folder: string): JournalEntry[] {
  return JSON.parse(readFileSync(join(folder, "meta/_journal.json"), "utf8"))
    .entries;
}

function read(folder: string, tag: string, createdAt: number): Migration {
  const text = readFileSync(join(folder, `${tag}.sql`), "utf8");
  return {
    tag,
    createdAt,
    hash: createHash("sha256").update(text).digest("hex"),
    statements: text.split("--> statement-breakpoint"),
  };
}

/** Every migration in drizzle/, in the order they're applied. */
export function readMigrations(folder: string): Migration[] {
  const journal = readJournal(folder).map((e) => read(folder, e.tag, e.when));
  const timestamped = readdirSync(folder)
    .filter((f) => TIMESTAMPED.test(f))
    .sort()
    .map((f) => {
      const [, y, mo, d, h, mi, s] = TIMESTAMPED.exec(f)!.map(Number);
      return read(folder, f.slice(0, -4), Date.UTC(y, mo - 1, d, h, mi, s));
    });
  return [...journal, ...timestamped];
}

type Db = {
  transaction<T>(
    run: (tx: { execute(query: SQL): Promise<unknown> }) => Promise<T>,
  ): Promise<T>;
};

/**
 * Applies, in one transaction and in file order, every migration the database
 * hasn't recorded, whatever its date, and records it. Returns their tags.
 */
export async function applyMigrations(
  db: Db,
  folder: string,
): Promise<string[]> {
  const migrations = readMigrations(folder);
  return db.transaction(async (tx) => {
    // Two builds migrating one database wait for each other.
    await tx.execute(sql`select pg_advisory_xact_lock(4091409)`);
    await tx.execute(sql`create schema if not exists drizzle`);
    await tx.execute(
      sql`create table if not exists drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint)`,
    );
    const result = (await tx.execute(
      sql`select created_at from drizzle.__drizzle_migrations`,
    )) as { rows: { created_at: string | number }[] };
    const done = new Set(result.rows.map((r) => Number(r.created_at)));
    const applied: string[] = [];
    for (const m of migrations) {
      if (done.has(m.createdAt)) continue;
      for (const statement of m.statements)
        await tx.execute(sql.raw(statement));
      await tx.execute(
        sql`insert into drizzle.__drizzle_migrations (hash, created_at) values (${m.hash}, ${m.createdAt})`,
      );
      applied.push(m.tag);
    }
    return applied;
  });
}

// A drizzle-kit snapshot: the whole schema after one migration.
export type Snapshot = {
  id: string;
  prevId: string;
  prevIds?: string[];
  [key: string]: unknown;
};

type Change = { path: string[]; value: unknown };
const IGNORED = new Set(["id", "prevId", "prevIds", "_meta"]);

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

// A value as text, whatever order its keys are in: drizzle-kit writes an
// index's keys in one order for a schema change and in another for a migration
// written by hand (`--custom`).
const text = (value: unknown) =>
  JSON.stringify(value, (_key, v: unknown) =>
    isObject(v)
      ? Object.fromEntries(
          Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : v,
  );

// Every place where `to` differs from `from`, as deep as both are objects.
function changes(from: unknown, to: unknown, path: string[] = []): Change[] {
  if (isObject(from) && isObject(to)) {
    const keys = new Set([...Object.keys(from), ...Object.keys(to)]);
    return [...keys]
      .filter((k) => path.length > 0 || !IGNORED.has(k))
      .flatMap((k) => changes(from[k], to[k], [...path, k]));
  }
  return text(from) === text(to) ? [] : [{ path, value: to }];
}

function apply(state: Record<string, unknown>, list: Change[]) {
  for (const { path, value } of list) {
    let node = state;
    for (const key of path.slice(0, -1)) {
      if (!isObject(node[key])) node[key] = {};
      node = node[key] as Record<string, unknown>;
    }
    if (value === undefined) delete node[path.at(-1)!];
    // A copy, so a later change inside it doesn't also change this list.
    else node[path.at(-1)!] = structuredClone(value);
  }
}

const overlaps = (a: string[], b: string[]) =>
  a.slice(0, b.length).every((k, i) => k === b[i]) ||
  b.slice(0, a.length).every((k, i) => k === a[i]);

// Whether a value in a snapshot is, or holds, a foreign key to the table (and
// the column, when given).
function references(value: unknown, table: string, column?: string): boolean {
  if (typeof value !== "object" || value === null) return false;
  const { tableTo, columnsTo } = value as {
    tableTo?: string;
    columnsTo?: string[];
  };
  if (tableTo === table && (!column || columnsTo?.includes(column)))
    return true;
  return Object.values(value).some((v) => references(v, table, column));
}

// Every text in a snapshot's index, key or check, except its own name.
function texts(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, v]) =>
    key === "name" ? [] : texts(v),
  );
}

// The table or column that `drops` removes and `other` relies on: through a
// foreign key to it, or an index, key or check on the column.
function droppedInUse(drops: Change[], other: Change[]): string[] | undefined {
  return drops.find(({ path, value }) => {
    const [kind, key, part, column] = path;
    if (value !== undefined || kind !== "tables") return false;
    const table = key.slice(key.indexOf(".") + 1);
    if (path.length === 2) return other.some((o) => references(o.value, table));
    if (path.length !== 4 || part !== "columns") return false;
    const named = new RegExp(`\\b${column}\\b`);
    return other.some(
      (o) =>
        references(o.value, table, column) ||
        (o.path[1] === key &&
          o.path[2] !== "columns" &&
          texts(o.value).some((text) => named.test(text))),
    );
  })?.path;
}

/**
 * The schema the migrations add up to: the journal's last snapshot plus each
 * timestamped snapshot's own change, the difference from the schema it was
 * generated on (`prevIds`). Throws, naming both files, when two migrations
 * that didn't know about each other change the same part of the schema, or one
 * drops what the other relies on.
 * `leaves` are the snapshots no other one was generated on: the next
 * migration's `prevIds`.
 */
export function schemaState(folder: string): {
  state: Snapshot;
  leaves: string[];
} {
  const meta = join(folder, "meta");
  const lastTag = readJournal(folder).at(-1)!.tag;
  const root = JSON.parse(
    readFileSync(join(meta, `${lastTag.slice(0, 4)}_snapshot.json`), "utf8"),
  ) as Snapshot;

  type Node = {
    file: string;
    id: string;
    parents: string[];
    ancestors: Set<string>;
    delta: Change[];
  };
  const nodes = new Map<string, Node>();
  const state = structuredClone(root);

  for (const file of readdirSync(folder)
    .filter((f) => TIMESTAMPED.test(f))
    .sort()) {
    const snapshotFile = join(meta, `${file.slice(0, 14)}_snapshot.json`);
    if (!existsSync(snapshotFile))
      throw new Error(
        `${file} has no snapshot (meta/${file.slice(0, 14)}_snapshot.json).`,
      );
    const snapshot = JSON.parse(readFileSync(snapshotFile, "utf8")) as Snapshot;
    const parents = snapshot.prevIds ?? [snapshot.prevId];

    const ancestors = new Set<string>();
    for (const p of parents) {
      if (p === root.id) continue;
      const parent = nodes.get(p);
      if (!parent)
        throw new Error(
          `${file}'s snapshot was generated on snapshot ${p}, which isn't an earlier migration here.`,
        );
      ancestors.add(p);
      for (const a of parent.ancestors) ancestors.add(a);
    }

    // The schema it was generated on: the root plus its ancestors' changes.
    const base = structuredClone(root);
    for (const n of nodes.values())
      if (ancestors.has(n.id)) apply(base, n.delta);
    const delta = changes(base, snapshot);

    for (const other of nodes.values()) {
      if (ancestors.has(other.id)) continue;
      const clash = delta.find((c) =>
        other.delta.some((o) => overlaps(c.path, o.path)),
      );
      if (clash)
        throw new Error(
          `${other.file} and ${file} both change ${clash.path.join(" › ")}, without either knowing about the other.`,
        );
      for (const [drops, uses] of [
        [other, { file, delta }],
        [{ file, delta }, other],
      ]) {
        const dropped = droppedInUse(drops.delta, uses.delta);
        if (dropped)
          throw new Error(
            `${drops.file} drops ${dropped.join(" › ")}, which ${uses.file} relies on, without either knowing about the other.`,
          );
      }
    }

    apply(state, delta);
    nodes.set(snapshot.id, {
      file,
      id: snapshot.id,
      parents,
      ancestors,
      delta,
    });
  }

  const used = new Set([...nodes.values()].flatMap((n) => n.parents));
  const leaves = [...nodes.keys()].filter((id) => !used.has(id));
  return { state, leaves: leaves.length > 0 ? leaves : [root.id] };
}
