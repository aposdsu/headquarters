import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { schemaState } from "../../scripts/migrations.ts";

type Table = Record<string, Record<string, unknown>>;
type Tables = Record<string, Table>;

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const table = (...columns: string[]): Table => ({
  columns: Object.fromEntries(columns.map((c) => [c, { name: c }])),
  indexes: {},
  foreignKeys: {},
});
const START: Tables = {
  "public.people": table("id", "email"),
  "public.pets": table("id", "owner"),
};

/** A migrations folder whose schema starts as `start`. */
function folder(start = START) {
  const dir = mkdtempSync(join(tmpdir(), "schema-state-"));
  dirs.push(dir);
  mkdirSync(join(dir, "meta"));
  writeFileSync(
    join(dir, "meta/_journal.json"),
    JSON.stringify({ entries: [{ idx: 0, tag: "0000_start", when: 1 }] }),
  );
  writeFileSync(
    join(dir, "meta/0000_snapshot.json"),
    JSON.stringify({ id: "start", prevId: "", tables: start }),
  );
  /** Adds the migration that leaves the schema as `edit` changes it. */
  return {
    dir,
    add(day: number, on: string, from: Tables, edit: (t: Tables) => void) {
      const tables = structuredClone(from);
      edit(tables);
      const stamp = `209901${String(day).padStart(2, "0")}000000`;
      writeFileSync(join(dir, `${stamp}_m${day}.sql`), "select 1;\n");
      writeFileSync(
        join(dir, `meta/${stamp}_snapshot.json`),
        JSON.stringify({ id: `m${day}`, prevIds: [on], tables }),
      );
      return tables;
    },
  };
}

const PEOPLE = "public.people";
const index = (column: string) => ({
  name: `people_${column}_idx`,
  columns: [{ expression: column, isExpression: false }],
});
const reference = (columnTo: string) => ({
  name: "pets_owner_fk",
  tableFrom: "pets",
  tableTo: "people",
  columnsFrom: ["owner"],
  columnsTo: [columnTo],
});

describe("schemaState", () => {
  it("lets two migrations each add a column to a table an earlier one created", () => {
    const f = folder();
    const a = f.add(1, "start", START, (t) => {
      t["public.t"] = table("id");
    });
    f.add(2, "m1", a, (t) => {
      t["public.t"].columns.b = { name: "b" };
    });
    f.add(3, "m1", a, (t) => {
      t["public.t"].columns.c = { name: "c" };
    });
    const { state, leaves } = schemaState(f.dir);
    expect(
      Object.keys((state.tables as Tables)["public.t"].columns).sort(),
    ).toEqual(["b", "c", "id"]);
    expect(leaves).toEqual(["m2", "m3"]);
  });

  it("doesn't take an index whose keys are in another order for a change, so two migrations after a handwritten one don't clash", () => {
    const f = folder();
    const indexed = f.add(1, "start", START, (t) => {
      t[PEOPLE].indexes.people_email_idx = index("email");
    });
    // What drizzle-kit writes for a migration made with --custom.
    const byHand = f.add(2, "m1", indexed, (t) => {
      const [column] = index("email").columns;
      t[PEOPLE].indexes.people_email_idx = {
        columns: [
          { isExpression: column.isExpression, expression: column.expression },
        ],
        name: "people_email_idx",
      };
    });
    for (const [day, name] of [
      [3, "b"],
      [4, "c"],
    ] as const) {
      f.add(day, "m2", byHand, (t) => {
        t[PEOPLE].indexes.people_email_idx = index("email");
        t[PEOPLE].columns[name] = { name };
      });
    }
    expect(schemaState(f.dir).leaves).toEqual(["m3", "m4"]);
  });

  const dropColumn = (t: Tables) => {
    delete t[PEOPLE].columns.email;
  };
  const dropTable = (t: Tables) => {
    delete t[PEOPLE];
  };
  const addIndex = (t: Tables) => {
    t[PEOPLE].indexes.people_email_idx = index("email");
  };
  const addReference = (t: Tables) => {
    t["public.pets"].foreignKeys.pets_owner_fk = reference("email");
  };
  const addReferencingTable = (t: Tables) => {
    t["public.visits"] = {
      ...table("id", "person"),
      foreignKeys: { visits_fk: reference("id") },
    };
  };
  it.each([
    ["a column dropped and indexed", dropColumn, addIndex],
    ["a column dropped and referenced", dropColumn, addReference],
    ["a table dropped and referenced", dropTable, addReference],
    [
      "a table dropped and referenced by a new one",
      dropTable,
      addReferencingTable,
    ],
  ])("fails %s, in either order, naming both files", (_, drop, use) => {
    for (const [first, second] of [
      [drop, use],
      [use, drop],
    ]) {
      const f = folder();
      f.add(1, "start", START, first);
      f.add(2, "start", START, second);
      expect(() => schemaState(f.dir)).toThrow(
        /20990101000000_m1\.sql.*20990102000000_m2\.sql|20990102000000_m2\.sql.*20990101000000_m1\.sql/,
      );
    }
  });

  it.each(["email", "name", "columns"])(
    "lets one migration drop the column %s while another indexes a different one",
    (dropped) => {
      const start = structuredClone(START);
      start[PEOPLE].columns[dropped] = { name: dropped };
      const f = folder(start);
      f.add(1, "start", start, (t) => {
        delete t[PEOPLE].columns[dropped];
      });
      f.add(2, "start", start, (t) => {
        t[PEOPLE].indexes.people_id_idx = index("id");
      });
      expect(() => schemaState(f.dir)).not.toThrow();
    },
  );
});
