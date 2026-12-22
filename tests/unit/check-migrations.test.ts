import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { migrationProblems } from "../../scripts/check-migrations.ts";
import journalFile from "../../drizzle/meta/_journal.json" with { type: "json" };

const main = journalFile.entries;
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function copyOfDrizzle() {
  const dir = mkdtempSync(join(tmpdir(), "check-migrations-"));
  dirs.push(dir);
  cpSync(new URL("../../drizzle", import.meta.url), dir, { recursive: true });
  return dir;
}

describe("migrationProblems", () => {
  it("passes the committed migrations", () => {
    expect(migrationProblems(copyOfDrizzle(), main)).toEqual([]);
  });

  it("fails a journal that differs from main's", () => {
    const changed = main.map((e, i) =>
      i === 0 ? { ...e, when: e.when + 1 } : e,
    );
    expect(migrationProblems(copyOfDrizzle(), changed).length).toBeGreaterThan(
      0,
    );
  });

  it("passes numbered migrations main doesn't have yet, up to the last one", () => {
    expect(migrationProblems(copyOfDrizzle(), main.slice(0, -2))).toEqual([]);
  });

  it("fails a journal that goes past the last numbered migration, or stops short of it", () => {
    for (const entries of [
      [...main, { ...main[0], idx: main.length, tag: "0999_extra" }],
      main.slice(0, -1),
      [...main, main.at(-1)!],
    ]) {
      const dir = copyOfDrizzle();
      writeFileSync(
        join(dir, "meta/_journal.json"),
        JSON.stringify({ ...journalFile, entries }),
      );
      expect(migrationProblems(dir, main.slice(0, -2)).join("\n")).toContain(
        "_journal.json",
      );
    }
  });

  it("fails a new numbered migration", () => {
    const dir = copyOfDrizzle();
    writeFileSync(join(dir, "0999_extra.sql"), "select 1;\n");
    expect(migrationProblems(dir, main).join("\n")).toContain("0999_extra.sql");
  });

  it("fails a timestamped migration without its snapshot", () => {
    const dir = copyOfDrizzle();
    writeFileSync(join(dir, "20990101000000_extra.sql"), "select 1;\n");
    expect(migrationProblems(dir, main).join("\n")).toContain(
      "20990101000000_extra.sql",
    );
  });
});
