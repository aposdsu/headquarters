// Checks that the plan to join every migration into one is rehearsed on a
// restored copy of a backup before the baseline is marked applied on production.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const doc = readFileSync(
  new URL("../../docs/data-model/build-plan.md", import.meta.url),
  "utf8",
);

function stage4Steps(text: string): string[] {
  const start = text.indexOf("### Stage 4: one squash before launch");
  expect(start, "build-plan.md has the Stage 4 section").toBeGreaterThanOrEqual(
    0,
  );
  const eol = text.indexOf("\n", start);
  const rest = eol < 0 ? "" : text.slice(eol + 1);
  const next = rest.search(/^#{2,3} /m);
  const section = next < 0 ? rest : rest.slice(0, next);
  return section.split("\n").filter((l) => /^\d+\.\s/.test(l));
}

function checkRehearsal(text: string): void {
  const steps = stage4Steps(text);
  const rehearsal = steps.findIndex(
    (s) =>
      s.includes("scripts/backup/restore.sh") &&
      /mark/i.test(s) &&
      s.includes("pnpm db:migrate") &&
      /applies nothing/i.test(s) &&
      /pg_dump/.test(s) &&
      /--schema-only/.test(s) &&
      s.includes("scripts/backup/row-counts.sql") &&
      s.includes("drizzle.__drizzle_migrations"),
  );
  expect(
    rehearsal,
    "a step restores a backup with scripts/backup/restore.sh, marks the baseline applied on the scratch restore, runs pnpm db:migrate and confirms it applies nothing, then compares pg_dump --schema-only and scripts/backup/row-counts.sql leaving out drizzle.__drizzle_migrations",
  ).toBeGreaterThanOrEqual(0);

  const onLive = steps.findIndex(
    (s, i) =>
      i !== rehearsal &&
      /mark the baseline applied/i.test(s) &&
      /production/i.test(s),
  );
  expect(
    onLive,
    "a step marks the baseline applied on production",
  ).toBeGreaterThanOrEqual(0);
  expect(
    rehearsal,
    "the rehearsal comes before marking production",
  ).toBeLessThan(onLive);
}

describe("Squash rehearsal", () => {
  it("Confirm the squash is rehearsed on a restored backup, with db:migrate applying nothing and schema and row counts compared, before production is marked", () => {
    checkRehearsal(doc);
  });
});
