// Finds the landing that broke a browser spec, by running the spec on the
// landings since the last night everything passed. The nightly run starts it for
// the specs that failed, and its job summary says what it found.
//
// Usage: node scripts/nightly-cause.ts <last good commit, or ""> <spec>...
// It checks out other commits, so run it in a checkout with nothing unsaved.

import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { basename } from "node:path";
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
export function findCause(
  before: string,
  landings: string[],
  run: (commit: string) => Result,
): Cause {
  const last = landings.at(-1);
  if (!last) return { kind: "can't tell" };
  const now = run(last);
  if (now === "passes") return { kind: "passes alone" };
  if (now === "can't tell") return { kind: "can't tell" };
  if (run(before) === "fails") return { kind: "failed before" };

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
    const at = order.find((i) => {
      if (!known.has(landings[i])) known.set(landings[i], run(landings[i]));
      return known.get(landings[i]) !== "can't tell";
    });
    if (at === undefined)
      return {
        kind: "landing",
        commit: landings[high],
        between: landings.slice(low, high),
      };
    if (known.get(landings[at]) === "fails") high = at;
    else low = at + 1;
  }
  return { kind: "landing", commit: landings[high] };
}

const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8" }).trim();

/** Builds a commit and runs one spec on it, on a database of its own. */
function runAt(commit: string, spec: string): Result {
  console.log(
    `::group::${spec} on ${git("log", "-1", "--format=%h %s", commit)}`,
  );
  try {
    git("checkout", "--quiet", "--force", "--detach", commit);
    // It came later, so nothing here can have broken it.
    if (!existsSync(`${SPECS}/${spec}`)) return "passes";
    const pnpm = (...args: string[]) =>
      spawnSync("pnpm", args, { stdio: "inherit" }).status === 0;
    if (!pnpm("install", "--frozen-lockfile") || !pnpm("build"))
      return "can't tell";
    return pnpm("e2e:local", `${SPECS}/${spec}`) ? "passes" : "fails";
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
      return `${spec} fails on the last good night's code too, so no landing since broke it: look at what depends on the date or on something outside HQ.`;
    case "can't tell":
      return `${spec} failed, and its cause couldn't be looked for because the code didn't build.`;
  }
  const { commit, between } = cause;
  git("checkout", "--quiet", "--force", "--detach", commit);
  const found = reaches(changedFiles(`${commit}^1`, commit));
  const path = `${SPECS}/${spec}`;
  const ran = found.some((r) => r.specs === "all" || r.specs.includes(path));
  return [
    `${spec} broke with ${git("log", "-1", "--format=%s (%h)", commit)}.`,
    between?.length
      ? `Or with one of ${between.length} landings just before it, which don't build.`
      : "",
    ran
      ? "Its own checks run this spec, so it passed there and something else changed the outcome."
      : `Its own checks left this spec out, so the rules in scripts/change-reach.ts are too narrow for one of: ${found.map((r) => r.file).join(", ")}.`,
  ]
    .filter(Boolean)
    .join(" ");
}

function main(good: string, specs: string[]) {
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
  const lines = specs.slice(0, MOST).map((spec) =>
    said(
      spec,
      findCause(before, landings, (commit) => runAt(commit, spec)),
    ),
  );
  if (specs.length > MOST)
    lines.push(
      `Also failed, and not looked into: ${specs.slice(MOST).join(", ")}.`,
    );
  git("checkout", "--quiet", "--force", "--detach", head);
  for (const line of lines) console.log(`::error::${line}`);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### What broke\n\n${lines.map((line) => `- ${line}`).join("\n")}\n`,
    );
}

if (import.meta.main) {
  const [good = "", ...specs] = process.argv.slice(2);
  main(
    good,
    specs.map((spec) => basename(spec)),
  );
}
