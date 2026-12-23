// Picks the Playwright specs that can notice a change, and how many runners to
// split them over. scripts/change-reach.ts says which those are: none for a
// change no page is made of, all of them for one that every page shares.
//
// A pull request runs what fits on a few runners, and what doesn't is left to
// the merge queue, the specs least related to the change first. The queue runs
// all that were picked. When that's most of them, it runs every spec on the
// runners the workflow balances them over instead.
//
// Usage: node scripts/e2e-specs.ts [base] [--queue | --everything]
// Compares HEAD with base (default HEAD~1, the base of a pull request's merge
// commit; scripts/stack-base.ts finds the one for a stacked pull request). In CI
// it writes `specs`, `shards`, how many were `left` and whether to run every
// spec (`full`) to the step's outputs.

import { execFileSync } from "node:child_process";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { featureOf, mapEntry, reachIn, type Reach } from "./change-reach.ts";

const MAP = ".github/e2e-map.json";
const SPECS = "tests/acceptance";

// A runner gets through about 29 tests a minute in the slowest specs, so 300
// take about 10 minutes at most, on top of the 3 to set up and build: well
// inside the job's time limit.
const TESTS_PER_SHARD = 300;
// The account runs 20 jobs at once, shared by every pull request and the queue.
const MAX_SHARDS = 4;
// Past this the queue gains nothing by picking: every spec takes 14 runners.
const MAX_QUEUE_SHARDS = 10;

const sorted = (files: Iterable<string>) => [...new Set(files)].sort();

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
    const entry = mapEntry(file, map);
    if (entry !== null) pick(map[entry]);
    else if (file.startsWith("app/")) unmapped.push(dirname(file));
  }
  const score = (spec: string) => closeness.get(featureOf(spec)) ?? 0;
  return {
    specs: sorted(specs.filter((spec) => closeness.has(featureOf(spec)))).sort(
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
const shardsFor = (specs: string[], tests: Record<string, number>) =>
  // Specs that run alone run one test at a time, so each test counts as two of
  // the others, which run several at a time.
  Math.ceil(
    specs.reduce(
      (sum, spec) =>
        sum + (tests[spec] ?? 0) * (spec.includes(".alone.") ? 2 : 1),
      0,
    ) / TESTS_PER_SHARD,
  );

/** What the merge queue runs: every spec picked, or `full` for all there are. */
export function planQueue(
  picked: "all" | string[],
  tests: Record<string, number>,
): { full: boolean; specs: string[]; shards: number } {
  const shards = picked === "all" ? 0 : shardsFor(picked, tests);
  return picked === "all" || shards > MAX_QUEUE_SHARDS
    ? { full: true, specs: [], shards: 0 }
    : { full: false, specs: sorted(picked), shards };
}

/** Every spec that can notice any of these changes. */
export const picked = (reaches: Reach[]): "all" | string[] =>
  reaches.some((r) => r.specs === "all")
    ? "all"
    : sorted(reaches.flatMap((r) => r.specs));

/**
 * The specs the changed files pick by name, the closest to the change first: a
 * file that picks few says more about each of them than one that picks many.
 */
export function closest(reaches: Reach[]): string[] {
  const score = new Map<string, number>();
  for (const { specs } of reaches)
    if (specs !== "all")
      for (const spec of specs)
        score.set(spec, (score.get(spec) ?? 0) + 1 / specs.length);
  return sorted(score.keys()).sort((a, b) => score.get(b)! - score.get(a)!);
}

/** Why this change runs what it runs, for a notice on the run. */
export function pickNotice(reaches: Reach[]): string | null {
  const unplaced = reaches.filter((r) => r.unplaced).map((r) => r.file);
  if (unplaced.length)
    return `Every browser test counts for this change, because nothing says what these files are for: ${unplaced.join(", ")}. Say it in scripts/change-reach.ts or .github/e2e-map.json.`;
  const shared = reaches.filter((r) => r.specs === "all");
  if (shared.length)
    return `Every browser test counts for this change: ${shared[0].file}, because ${shared[0].why}${shared.length > 1 ? `, and ${shared.length - 1} more like it` : ""}.`;
  if (reaches.length && picked(reaches).length === 0)
    return `No browser test can notice this change, because no page is made of what it changes.`;
  return null;
}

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
  const fits = (specs: string[]) => shardsFor(specs, tests) <= MAX_SHARDS;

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
    shards: shardsFor(specs, tests),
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
function listTests(): Record<string, number> {
  const list = execFileSync(
    "pnpm",
    ["exec", "playwright", "test", "--list", "--no-deps", "--reporter=list"],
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
  if (Object.keys(tests).length === 0)
    throw new Error(
      "Playwright listed no tests, or in a form this script can't read. Run `pnpm exec playwright test --list` and compare it with listTests here.",
    );
  return tests;
}

/** The files a change touches, a renamed one under both its names. */
export const changedFiles = (base: string, head = "HEAD", ...only: string[]) =>
  execFileSync(
    "git",
    [
      "-c",
      "core.quotePath=false",
      "diff",
      "--name-only",
      "--no-renames",
      ...only,
      base,
      head,
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  )
    .split("\n")
    .filter(Boolean);

/** What each changed file can reach, with the code as it's checked out. */
export function reaches(changed: string[]): Reach[] {
  const files = execFileSync("git", ["ls-files", "-z"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\0")
    .filter(Boolean);
  const read = (file: string) => readFileSync(file, "utf8");
  return changed.map(reachIn({ files, read }, JSON.parse(read(MAP))));
}

function main(base: string, mode: "pull request" | "queue" | "everything") {
  const output = (lines: string) => {
    if (process.env.GITHUB_OUTPUT)
      appendFileSync(process.env.GITHUB_OUTPUT, lines);
  };
  if (mode === "everything") {
    console.log("Every browser spec runs.");
    output("specs=\nshards=[]\nleft=0\nfull=true\n");
    return;
  }

  const changed = changedFiles(base);
  const found = reaches(changed);
  for (const { file, specs, why } of found)
    console.log(
      `${specs === "all" ? "every spec" : `${specs.length} specs`}: ${file} (${why})`,
    );
  const notice = pickNotice(found);
  if (notice) console.log(`::notice::${notice}`);

  const specs = readdirSync(SPECS)
    .filter((file) => file.endsWith(".spec.ts"))
    .map((file) => `${SPECS}/${file}`);
  const { specs: mapped, unmapped } = mappedSpecs(
    changed,
    JSON.parse(readFileSync(MAP, "utf8")),
    specs,
  );
  for (const folder of unmapped)
    console.log(
      `::warning file=${MAP}::No specs are listed for ${folder}, so a change there runs every browser test. Add the folder to ${MAP} with the features whose specs cover it.`,
    );

  const all = picked(found);
  // Listing the tests takes a while, and only splitting them needs it.
  const tests =
    all.length === 0 || (all === "all" && mode === "queue") ? {} : listTests();
  const own = changedFiles(base, "HEAD", "--diff-filter=AM").filter((file) =>
    specs.includes(file),
  );
  const plan =
    mode === "queue"
      ? { ...planQueue(all, tests), left: [] }
      : {
          ...planSpecs({
            own,
            // What the map lists for the change itself, then what else it can
            // reach, so a change too wide for the runners still runs some.
            mapped: [...new Set([...mapped, ...closest(found)])],
            importers: all === "all" ? specs : all,
            tests,
          }),
          full: false,
        };
  console.log(
    plan.full
      ? "Every browser spec runs."
      : [
          `${plan.specs.length} spec files on ${plan.shards} runners:`,
          ...plan.specs,
        ].join("\n"),
  );
  if (plan.left.length) console.log(`::notice::${leftNotice(plan.left, own)}`);
  const shards = Array.from({ length: plan.shards }, (_, i) => i + 1);
  output(
    `specs=${plan.specs.join(" ")}\nshards=${JSON.stringify(shards)}\nleft=${plan.left.length}\nfull=${plan.full}\n`,
  );
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  main(
    args.find((arg) => !arg.startsWith("--")) ?? "HEAD~1",
    args.includes("--everything")
      ? "everything"
      : args.includes("--queue")
        ? "queue"
        : "pull request",
  );
}
