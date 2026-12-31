// Finds the landing that broke a browser spec, by running the spec on the
// landings since the last night everything passed. The nightly run starts it for
// the specs that failed, and its job summary says what it found.
//
// Usage: node scripts/nightly-cause.ts <last good commit, or ""> <spec>...
// It checks out other commits, so run it in a checkout with nothing unsaved.

import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { basename } from "node:path";
import pg from "pg";
import { changedFiles, reaches } from "./e2e-specs.ts";

const SPECS = "tests/acceptance";
// Each takes up to an hour, so when many fail at once the first ones say enough.
const MOST = 2;
// Without a good night to start from.
const LANDINGS = 32;

export type Result = "passes" | "fails" | "can't tell";
export type Cause =
  | { kind: "landing"; commit: string; between?: string[] }
  | { kind: "passes alone" }
  | { kind: "failed before" }
  | { kind: "can't tell" };

/**
 * The first of these landings, oldest first, where the spec fails. `before` is
 * the commit they follow, where it should pass. A landing that can't be built is
 * passed over, and named when it leaves more than one that could be the cause.
 */
export async function findCause(
  before: string,
  landings: string[],
  run: (commit: string) => Promise<Result>,
): Promise<Cause> {
  // Nothing may have landed since: then it's the last good night's own code.
  const last = landings.at(-1) ?? before;
  const now = await run(last);
  if (now === "passes") return { kind: "passes alone" };
  if (now === "can't tell") return { kind: "can't tell" };
  if (last === before || (await run(before)) === "fails")
    return { kind: "failed before" };

  const known = new Map<string, Result>([[last, "fails"]]);
  // It passes before `low` and fails at `high`.
  let low = 0;
  let high = landings.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high - 1) / 2);
    // The nearest to the middle that can be tried.
    const order = Array.from({ length: high - low }, (_, i) => low + i).sort(
      (a, b) => Math.abs(a - middle) - Math.abs(b - middle),
    );
    let at: number | undefined;
    for (const i of order) {
      const landing = landings[i]!;
      if (!known.has(landing)) known.set(landing, await run(landing));
      if (known.get(landing) === "can't tell") continue;
      at = i;
      break;
    }
    if (at === undefined)
      return {
        kind: "landing",
        commit: landings[high]!,
        between: landings.slice(low, high),
      };
    if (known.get(landings[at]!) === "fails") high = at;
    else low = at + 1;
  }
  return { kind: "landing", commit: landings[high]! };
}

const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8" }).trim();

let databases = 0;
/** An empty database beside the job's own, so no try sees another's rows. */
async function emptyDatabase(): Promise<string> {
  const address = new URL(process.env.DATABASE_URL ?? "");
  const name = `night_${++databases}`;
  const client = new pg.Client({ connectionString: address.href });
  await client.connect();
  await client.query(`create database ${name}`);
  await client.end();
  address.pathname = `/${name}`;
  return address.href;
}

/** Builds a commit and runs one spec on it, on a database of its own. */
async function runAt(commit: string, spec: string): Promise<Result> {
  console.log(
    `::group::${spec} on ${git("log", "-1", "--format=%h %s", commit)}`,
  );
  try {
    git("checkout", "--quiet", "--force", "--detach", commit);
    // It came later, so nothing here can have broken it.
    if (!existsSync(`${SPECS}/${spec}`)) return "passes";
    const url = await emptyDatabase();
    const env = {
      ...process.env,
      DATABASE_URL: url,
      DATABASE_URL_UNPOOLED: url,
    };
    const pnpm = (...args: string[]) =>
      spawnSync("pnpm", args, { stdio: "inherit", env }).status === 0;
    // Only the spec itself failing says anything about the spec.
    const ready =
      pnpm("install", "--frozen-lockfile") &&
      pnpm("db:migrate") &&
      pnpm("db:seed") &&
      pnpm("build");
    if (!ready) return "can't tell";
    const passed = pnpm("e2e", "--no-deps", "--workers=1", `${SPECS}/${spec}`);
    return passed ? "passes" : "fails";
  } finally {
    console.log("::endgroup::");
  }
}

/** What to say about a spec, for someone who hasn't followed the night's run. */
function said(spec: string, cause: Cause): string {
  switch (cause.kind) {
    case "passes alone":
      return `${spec} failed in the full run and passes by itself, so another test's data, the hour or a slow runner made it fail.`;
    case "failed before":
      return `${spec} fails on the last good night's code too, so no landing since broke it: look at what depends on the date or on something outside the app.`;
    case "can't tell":
      return `${spec} failed, and its cause couldn't be looked for: the newest code didn't build, or its database couldn't be set up. The log above says which.`;
  }
  const { commit, between } = cause;
  git("checkout", "--quiet", "--force", "--detach", commit);
  const found = reaches(changedFiles(`${commit}^1`, commit));
  const path = `${SPECS}/${spec}`;
  const ran = found.some((r) => r.specs === "all" || r.specs.includes(path));
  return [
    `${spec} broke with ${git("log", "-1", "--format=%s (%h)", commit)}.`,
    between?.length
      ? `Or with one of ${between.length} landings just before it, which couldn't be tried.`
      : "",
    ran
      ? "Its own checks run this spec, so it passed there and something else changed the outcome."
      : `Its own checks left this spec out, so the rules in scripts/change-reach.ts are too narrow for one of: ${found.map((r) => r.file).join(", ")}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

async function main(good: string, specs: string[]) {
  const head = git("rev-parse", "HEAD");
  const before = good || git("rev-parse", `${head}~${LANDINGS}`);
  const landings = git(
    "rev-list",
    "--first-parent",
    "--reverse",
    `${before}..${head}`,
  )
    .split("\n")
    .filter(Boolean);
  // Said as soon as it's known: the job may run out of time before the next.
  const tell = (line: string) => {
    console.log(`::error::${line}`);
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${line}\n`);
  };
  const others = specs.slice(MOST);
  if (others.length)
    tell(`Also failed, and not looked into: ${others.join(", ")}.`);
  for (const spec of specs.slice(0, MOST)) {
    const cause = await findCause(before, landings, (commit) =>
      runAt(commit, spec),
    );
    tell(said(spec, cause));
  }
  git("checkout", "--quiet", "--force", "--detach", head);
}

if (import.meta.main) {
  const [good = "", ...specs] = process.argv.slice(2);
  await main(
    good,
    specs.map((spec) => basename(spec)),
  );
}
