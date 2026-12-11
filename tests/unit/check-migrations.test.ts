import { describe, expect, it } from "vitest";
import {
  migrationClashes,
  type Entry,
} from "../../scripts/check-migrations.ts";

const main: Entry[] = [
  { idx: 0, tag: "0000_members", when: 100 },
  { idx: 1, tag: "0001_auth", when: 200 },
];
const files = (entries: Entry[]) => entries.map((e) => `${e.tag}.sql`);

describe("migrationClashes", () => {
  it("passes main itself, a branch behind it, and a new migration after it", () => {
    expect(migrationClashes(main, main, files(main))).toEqual([]);
    expect(
      migrationClashes(main, main.slice(0, 1), ["0000_members.sql"]),
    ).toEqual([]);
    const ahead = [...main, { idx: 2, tag: "0002_events", when: 300 }];
    expect(migrationClashes(main, ahead, files(ahead))).toEqual([]);
  });

  it("fails two files with one number", () => {
    const fs = [...files(main), "0001_events.sql"];
    expect(migrationClashes(main, main, fs)).toEqual([
      "0001_auth.sql and 0001_events.sql share the number 0001.",
    ]);
  });

  it("fails a number main already uses for another migration", () => {
    const branch = [main[0], { idx: 1, tag: "0001_events", when: 150 }];
    expect(migrationClashes(main, branch, files(branch))).toEqual([
      "Migration 1 is 0001_events here but 0001_auth on main.",
    ]);
  });

  it("fails a new migration dated before main's newest", () => {
    const branch = [...main, { idx: 2, tag: "0002_events", when: 150 }];
    expect(migrationClashes(main, branch, files(branch))).toEqual([
      "0002_events is dated before main's newest migration.",
    ]);
  });
});
