// Picks the Playwright specs a pull request runs before the merge queue, and
// how many runners to split them over:
// - the specs it adds or changes;
// - the specs of every app folder it changes, and of shared files such as the
//   Button, from .github/e2e-map.json;
// - the specs that import a file it changes.
// What doesn't fit on the runners is left to the merge queue, the specs least
// related to the change first.
//
// Usage: node scripts/e2e-specs.ts [base]
// Compares HEAD with base (default HEAD~1, the base of a pull request's merge
// commit; scripts/stack-base.ts finds the one for a stacked pull request). In CI
// it writes `specs`, `shards` and how many were `left` to the step's outputs.

import { execFileSync } from "node:child_process";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

const MAP = ".github/e2e-map.json";
const SPECS = "tests/acceptance";

// A runner gets through about 29 tests a minute in the slowest specs, so 300
// take about 10 minutes at most, on top of the 3 to set up and build: well
// inside the job's time limit.
const TESTS_PER_SHARD = 300;
// The account runs 20 jobs at once, shared by every pull request and the queue.
const MAX_SHARDS = 4;

const sorted = (files: Iterable<string>) => [...new Set(files)].sort();

/** The part of a spec's file name that says which feature it tests. */
const feature = (spec: string) =>
  spec
    .slice(spec.lastIndexOf("/") + 1)
    .replace(/(\.alone)?(\.switches-off)?\.spec\.ts$/, "");

/**
 * The specs of the app folders these files are in, the closest to the change
 * first: a folder with few features says more about each of them, so every file
 * gives its folder's features an equal share of one. The longest folder in the
 * map wins. One ending in `/.` covers only the files directly in that folder,
 * so a new folder beside them is reported instead of borrowing their specs.
 * The map can also name one file, for one shared by pages all over the app.
 */
export function mappedSpecs(
  changed: string[],
  map: Record<string, string[]>,
  specs: string[],
): { specs: string[]; unmapped: string[] } {
  const closeness = new Map<string, number>();
  const pick = (names: string[]) => {
    for (const name of names)
      closeness.set(name, (closeness.get(name) ?? 0) + 1 / names.length);
  };
  const unmapped: string[] = [];
  for (const file of changed) {
    if (Object.hasOwn(map, file)) {
      pick(map[file]);
      continue;
    }
    if (!file.startsWith("app/")) continue;
    let folder = dirname(file);
    if (Object.hasOwn(map, `${folder}/.`)) folder += "/.";
    while (folder !== "." && !Object.hasOwn(map, folder))
      folder = dirname(folder);
    if (folder === ".") unmapped.push(dirname(file));
    else pick(map[folder]);
  }
  const score = (spec: string) => closeness.get(feature(spec)) ?? 0;
  return {
    specs: sorted(specs.filter((spec) => closeness.has(feature(spec)))).sort(
      (a, b) => score(b) - score(a),
    ),
    unmapped: sorted(unmapped),
  };
}

/**
 * Runs as much as fits on MAX_SHARDS runners, and leaves the rest to the merge
 * queue. When they don't all fit, the specs the change edits go first, then the
 * other mapped ones, both in the order of `mapped`, the closest first.
 */
export function planSpecs({
  own,
  mapped,
  importers,
  tests,
}: {
  own: string[];
  mapped: string[];
  importers: string[];
  tests: Record<string, number>;
}): { specs: string[]; shards: number; left: string[] } {
  // Specs that run alone run one test at a time, so each test counts as two of
  // the others, which run several at a time.
  const shardsFor = (specs: string[]) =>
    Math.ceil(
      specs.reduce(
        (sum, spec) =>
          sum + (tests[spec] ?? 0) * (spec.includes(".alone.") ? 2 : 1),
        0,
      ) / TESTS_PER_SHARD,
    );
  const fits = (specs: string[]) => shardsFor(specs) <= MAX_SHARDS;

  const all = sorted([...own, ...mapped, ...importers]);
  let specs = all;
  if (!fits(all)) {
    specs = [];
    const closest = mapped.filter((spec) => own.includes(spec));
    for (const spec of new Set([...closest, ...sorted(own), ...mapped])) {
      const more = sorted([...specs, spec]);
      if (fits(more)) specs = more;
    }
  }
  return {
    specs,
    shards: shardsFor(specs),
    left: all.filter((spec) => !specs.includes(spec)),
  };
}

/**
 * What a run says about the specs it left out. The ones the change edits come
 * first: GitHub cuts a long notice short, and the landing script reads it to see
 * whether a pull request's own specs ran.
 */
export function leftNotice(left: string[], own: string[]): string {
  const edited = left.filter((spec) => own.includes(spec));
  const others = left.filter((spec) => !own.includes(spec));
  const missing = edited.length
    ? `${edited.length} of the spec files this change edits didn't fit. `
    : "";
  return `${missing}This change picks more specs than ${MAX_SHARDS} runners can finish in time, so ${left.length} spec files first run in the merge queue: ${[...edited, ...others].join(", ")}`;
}

/** How many tests each spec has, over every project, as Playwright lists them. */
function listTests(...options: string[]): Record<string, number> {
  const list = execFileSync(
    "pnpm",
    [
      "exec",
      "playwright",
      "test",
      "--list",
      "--no-deps",
      "--reporter=list",
    ].concat(options),
    {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      // Windows runs pnpm through its .cmd file, which needs a shell.
      shell: process.platform === "win32",
    },
  );
  const tests: Record<string, number> = {};
  for (const [, file] of list.matchAll(/^\s*\[[\w-]+\] › (\S+\.spec\.ts):/gm)) {
    const spec = `${SPECS}/${file}`;
    tests[spec] = (tests[spec] ?? 0) + 1;
  }
  return tests;
}

function main(base: string) {
  const diff = (...options: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "core.quotePath=false",
        "diff",
        "--name-only",
        "--no-renames",
        ...options,
        base,
        "HEAD",
      ],
      { encoding: "utf8" },
    )
      .split("\n")
      .filter(Boolean);

  const { specs: mapped, unmapped } = mappedSpecs(
    diff(),
    JSON.parse(readFileSync(MAP, "utf8")),
    readdirSync(SPECS)
      .filter((file) => file.endsWith(".spec.ts"))
      .map((file) => `${SPECS}/${file}`),
  );
  for (const folder of unmapped)
    console.log(
      `::warning file=${MAP}::No specs are listed for ${folder}, so a change there is first tested in the merge queue. Add the folder to ${MAP} with the features whose specs cover it.`,
    );

  const tests = listTests();
  if (Object.keys(tests).length === 0)
    throw new Error(
      "Playwright listed no tests, or in a form this script can't read. Run `pnpm exec playwright test --list` and compare it with listTests here.",
    );
  const own = diff("--diff-filter=AM").filter(
    (file) => file.startsWith(`${SPECS}/`) && file.endsWith(".spec.ts"),
  );
  const plan = planSpecs({
    own,
    mapped,
    importers: Object.keys(
      listTests(`--only-changed=${base}`, "--pass-with-no-tests"),
    ),
    tests,
  });
  console.log(
    [
      `${plan.specs.length} spec files on ${plan.shards} runners:`,
      ...plan.specs,
    ].join("\n"),
  );
  if (plan.left.length) console.log(`::notice::${leftNotice(plan.left, own)}`);
  if (process.env.GITHUB_OUTPUT) {
    const shards = Array.from({ length: plan.shards }, (_, i) => i + 1);
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `specs=${plan.specs.join(" ")}\nshards=${JSON.stringify(shards)}\nleft=${plan.left.length}\n`,
    );
  }
}

if (import.meta.main) main(process.argv[2] ?? "HEAD~1");
