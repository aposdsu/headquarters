// Helpers for the database-structure tests (schema-*.test.ts). Every row is
// written with plain SQL, so the tests depend on table and column names only,
// never on what the Drizzle schema exports.
import type { PGliteInterface } from "@electric-sql/pglite";
import { expect } from "vitest";
import { createTestDb } from "../support/db.ts";

export type Client = PGliteInterface;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Row = Record<string, any>;

export async function freshDb(): Promise<Client> {
  return (await createTestDb()).client;
}

export const CHECK = "23514";
export const UNIQUE = "23505";
export const FOREIGN_KEY = "23503";
export const NOT_NULL = "23502";

/** Runs a statement and returns the SQLSTATE it was refused with, or null. */
export async function code(
  c: Client,
  text: string,
  params: unknown[] = [],
): Promise<string | null> {
  try {
    await c.query(text, params);
    return null;
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
}

export async function rows(
  c: Client,
  text: string,
  params: unknown[] = [],
): Promise<Row[]> {
  return (await c.query(text, params)).rows as Row[];
}

export async function one(
  c: Client,
  text: string,
  params: unknown[] = [],
): Promise<Row> {
  const found = await rows(c, text, params);
  expect(found, `expected one row from: ${text}`).toHaveLength(1);
  return found[0];
}

/** A piece of SQL to write as it is, such as now() or gen_random_uuid(). */
export class Raw {
  constructor(readonly sql: string) {}
}
export const raw = (sql: string) => new Raw(sql);

function insertSql(table: string, values: Row) {
  const columns = Object.keys(values);
  const params: unknown[] = [];
  const placeholders = columns.map((k) => {
    const v = values[k];
    if (v instanceof Raw) return v.sql;
    params.push(v);
    return `$${params.length}`;
  });
  return {
    text: `insert into ${table} (${columns.map((k) => `"${k}"`).join(", ")}) values (${placeholders.join(", ")}) returning *`,
    params,
  };
}

/** Inserts one row and returns it. */
export async function insert(
  c: Client,
  table: string,
  values: Row,
): Promise<Row> {
  const { text, params } = insertSql(table, values);
  return one(c, text, params);
}

/** Tries to insert one row and returns the SQLSTATE it was refused with. */
export async function tryInsert(
  c: Client,
  table: string,
  values: Row,
): Promise<string | null> {
  const { text, params } = insertSql(table, values);
  return code(c, text, params);
}

export async function count(
  c: Client,
  table: string,
  where = "true",
  params: unknown[] = [],
): Promise<number> {
  const r = await one(
    c,
    `select count(*)::int as n from ${table} where ${where}`,
    params,
  );
  return r.n;
}

let counter = 0;
export const unique = (prefix = "x") => `${prefix}-${++counter}`;

// The rows most tables hang off. Each returns the new row's id (or the row).
export const make = {
  async member(c: Client): Promise<string> {
    return (
      await insert(c, "members", { first_name: "Test", last_name: unique("M") })
    ).id;
  },
  async term(c: Client): Promise<string> {
    // Terms may not overlap, so each one gets its own year.
    const year = 2100 + counter++;
    return (
      await insert(c, "terms", {
        name: unique("Term"),
        starts_on: `${year}-01-01`,
        ends_on: `${year}-12-31`,
      })
    ).id;
  },
  async group(c: Client): Promise<string> {
    return (await insert(c, "groups", { name: unique("Group") })).id;
  },
  async position(c: Client, groupId?: string): Promise<string> {
    const group = groupId ?? (await make.group(c));
    return (
      await insert(c, "positions", {
        group_id: group,
        name: unique("Position"),
      })
    ).id;
  },
  async accountType(c: Client): Promise<string> {
    return (await insert(c, "account_types", { name: unique("Type") })).id;
  },
  async event(c: Client, extra: Row = {}): Promise<string> {
    return (
      await insert(c, "events", {
        title: unique("Event"),
        starts_at: "2100-01-01T10:00:00Z",
        ends_at: "2100-01-01T11:00:00Z",
        ...extra,
      })
    ).id;
  },
  async calendar(c: Client, extra: Row = {}): Promise<string> {
    return (
      await insert(c, "calendars", {
        name: unique("Calendar"),
        color: "blue",
        ...extra,
      })
    ).id;
  },
  async requirement(c: Client, termId: string): Promise<string> {
    const id = (
      await insert(c, "requirements", {
        name: unique("Requirement"),
        color: "blue",
        kind: "hours",
      })
    ).id;
    await insert(c, "requirement_terms", {
      requirement_id: id,
      term_id: termId,
    });
    return id;
  },
  async storedFile(c: Client, kind = "event-file"): Promise<string> {
    return (
      await insert(c, "stored_files", {
        key: unique("key"),
        bucket: "test",
        kind,
        size: 1,
        content_type: "image/png",
        belongs_to_type: "test",
        belongs_to_id: "test",
      })
    ).id;
  },
  async task(c: Client, termId?: string, extra: Row = {}): Promise<string> {
    const term = termId ?? (await make.term(c));
    return (
      await insert(c, "tasks", {
        title: unique("Task"),
        term_id: term,
        due_on: "2100-01-01",
        ...extra,
      })
    ).id;
  },
  async sharedFile(c: Client, extra: Row = {}): Promise<string> {
    const member = await make.member(c);
    return (
      await insert(c, "shared_files", {
        key: unique("shared"),
        url: "https://example.test/file",
        name: "File",
        title: "File",
        kind: "document",
        site: "example.test",
        added_by_member_id: member,
        ...extra,
      })
    ).id;
  },
  async budget(c: Client, extra: Row = {}): Promise<string> {
    const term = await make.term(c);
    const group = await make.group(c);
    return (
      await insert(c, "budgets", {
        term_id: term,
        group_id: group,
        name: unique("Budget"),
        cents: 1000,
        ...extra,
      })
    ).id;
  },
};

export type OnDelete = "cascade" | "set null" | "restrict";

/**
 * One foreign key's `on delete`: deleting the parent row either removes the
 * child row, empties the child's column, or is refused while a child points
 * at it. `parent` is the delete to run; `child` finds the row that points at
 * it (and, for "set null", the column that must empty).
 */
export type ForeignKeyCase = {
  parent: { table: string; where: string; params: unknown[] };
  child: { table: string; where: string; params: unknown[]; column?: string };
};

export async function expectOnDelete(
  c: Client,
  rule: OnDelete,
  fk: ForeignKeyCase,
) {
  const { parent, child } = fk;
  expect(
    await count(c, child.table, child.where, child.params),
    "the child row exists before the delete",
  ).toBe(1);
  const refused = await code(
    c,
    `delete from ${parent.table} where ${parent.where}`,
    parent.params,
  );
  const remaining = await count(c, child.table, child.where, child.params);
  if (rule === "restrict") {
    // "no action" reports 23503; an explicit "restrict" reports 23001.
    expect(
      [FOREIGN_KEY, "23001"],
      "deleting the parent while a child points at it",
    ).toContain(refused);
    expect(remaining).toBe(1);
    return;
  }
  expect(refused, "deleting the parent").toBeNull();
  if (rule === "cascade") {
    expect(remaining, "the child row goes with its parent").toBe(0);
    return;
  }
  expect(remaining, "the child row stays").toBe(1);
  const after = await one(
    c,
    `select "${child.column}" as value from ${child.table} where ${child.where}`,
    child.params,
  );
  expect(after.value, `${child.column} is emptied`).toBeNull();
}
