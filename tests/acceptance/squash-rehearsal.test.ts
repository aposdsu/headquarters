// Acceptance test for #828 criterion 3: the plan to join every migration into
// one is rehearsed on a restored copy of a backup before it touches production.
// Reads docs/data-model/build-plan.md, "Stage 4: one squash before launch".
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const doc = readFileSync(
  new URL("../../docs/data-model/build-plan.md", import.meta.url),
  "utf8",
);

function stage4Steps(): string[] {
  const start = doc.indexOf("### Stage 4: one squash before launch");
  expect(start, "build-plan.md has the Stage 4 section").toBeGreaterThanOrEqual(
    0,
  );
  const eol = doc.indexOf("\n", start);
  const rest = eol < 0 ? "" : doc.slice(eol + 1);
  const next = rest.search(/^#{2,3} /m);
  const section = next < 0 ? rest : rest.slice(0, next);
  return section.split("\n").filter((l) => /^\d+\.\s/.test(l));
}

describe("Squash rehearsal (Stage 4)", () => {
  it("Confirm the squash is rehearsed on a restored backup, compared by schema dump and row counts, before the baseline is marked applied on production", () => {
    const steps = stage4Steps();
    const rehearsal = steps.findIndex(
      (s) =>
        s.includes("scripts/backup/restore.sh") &&
        s.includes("scripts/backup/row-counts.sql") &&
        /scratch/i.test(s) &&
        /pg_dump/.test(s) &&
        /mark/i.test(s),
    );
    expect(
      rehearsal,
      "a step restores a backup into a scratch database with scripts/backup/restore.sh, runs the squash and marks the baseline applied there, then compares pg_dump --schema-only and scripts/backup/row-counts.sql",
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
  });
});
