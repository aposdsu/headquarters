import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  changesDatabase,
  JOURNEYS,
  journeysCommands,
  DESKTOP_ONLY,
  LIVE_VERSION_FAILED,
} from "../../scripts/live-on-changed.ts";

describe("trying the version live today on a changed database", () => {
  it.each([
    ["a new migration", ["app/page.tsx", "drizzle/20270101000000_x.sql"], true],
    ["a snapshot", ["drizzle/meta/20270101000000_snapshot.json"], true],
    ["the tables' code alone", ["server/db/schema.ts"], false],
    ["a file named like the folder", ["docs/drizzle/x.sql"], false],
    ["nothing", [""], false],
  ])("counts %s: %s is %s", (_what, files, changed) => {
    expect(changesDatabase(files)).toBe(changed);
  });

  it("runs only specs that exist, none that needs the database to itself", () => {
    expect(JOURNEYS.filter((spec) => !existsSync(spec))).toEqual([]);
    expect(JOURNEYS.filter((spec) => spec.includes(".alone."))).toEqual([]);
  });

  it("leaves out a spec main doesn't have, and stops when it has none", () => {
    const [renamed, ...rest] = JOURNEYS;
    const [phone] = journeysCommands("pnpm e2e", (spec) => spec !== renamed);
    expect(phone).toContain(`pnpm e2e ${rest.join(" ")} --project=`);
    expect(() => journeysCommands("pnpm e2e", () => false)).toThrow(
      "Update the list",
    );
  });

  it("runs the tests marked for desktop alone too, and no test twice", () => {
    const [phone, desktop] = journeysCommands("pnpm e2e", () => true);
    expect(phone).toContain("--project=phone");
    expect(phone).not.toContain("--grep");
    expect(desktop).toContain("--project=desktop");
    expect(desktop).toContain(`--grep "${DESKTOP_ONLY}"`);
    expect(desktop).toContain("--pass-with-no-tests");
    expect("a test @desktop").toMatch(new RegExp(DESKTOP_ONLY));
    expect("a test @both").not.toMatch(new RegExp(DESKTOP_ONLY));
    expect("a test @desktop-other").not.toMatch(new RegExp(DESKTOP_ONLY));
  });

  it("says to split the change in two, on the one line GitHub shows", () => {
    expect(LIVE_VERSION_FAILED).toMatch(
      /two steps.*First add.*nothing live uses the old one, remove it/,
    );
    expect(LIVE_VERSION_FAILED).not.toContain("\n");
  });
});

describe("its job in ci.yml", () => {
  const text = readFileSync(".github/workflows/ci.yml", "utf8");
  const jobs = new Map(
    text
      .replaceAll("\r\n", "\n")
      .split(/^(?= {2}[\w-]+:$)/m)
      .map((block) => [block.match(/^ {2}([\w-]+):/)?.[1], block]),
  );
  const job = jobs.get("live-on-changed")!;

  it("takes one runner, and only when the database changed and the screenshots' is free", () => {
    expect(job).toMatch(/^ {4}needs: \[changes, screenshots\]$/m);
    expect(job).toMatch(
      /^ {4}if: \$\{\{ !cancelled\(\) && needs\.changes\.outputs\.database == 'true' && needs\.changes\.outputs\.landing != 'true' \}\}$/m,
    );
    expect(job).not.toContain("matrix:");
  });

  it("sets up and builds the live version before it puts the change's migrations in place", () => {
    const order = [
      "ref: ${{ needs.changes.outputs.live }}",
      "uses: ./.github/actions/setup",
      "for key in install build;",
      'git restore --source="$GITHUB_SHA" -- drizzle scripts/live-on-changed.ts',
      "scripts/live-on-changed.ts try",
    ].map((line) => job.indexOf(line));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("holds up the required check, which passes it skipped only when the database is known to be unchanged", () => {
    const ci = jobs.get("ci")!;
    expect(ci).toMatch(/^ {8}live-on-changed,$/m);
    expect(ci).toContain("DATABASE: ${{ needs.changes.outputs.database }}");
    expect(ci.match(/.*"\$job" = live-on-changed \].*/g)).toEqual([
      expect.stringContaining(
        '[ "$result" = skipped ] && [ "$job" = live-on-changed ] && [ "$CHANGES" = success ] && [ "${DATABASE:-}" = false ]',
      ),
    ]);
  });
});
