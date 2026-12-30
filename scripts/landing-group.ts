// Says whether a pull request only lands others that each passed their own
// checks, so its tests can be left to the merge queue, which runs them all.
//
// The label only says to look. The answer comes from git and GitHub's record of
// what ran, and anything missing or unclear in either means no.
//
// Usage: node scripts/landing-group.ts <main>
// Prints true or false. In CI, HEAD is the pull request merged into main.

import { execFileSync } from "node:child_process";
import { GROUP, parentOf } from "./stack-base.ts";

/** The name of the job that shows a run skipped its tests for this reason. */
export const LEFT_TO_QUEUE =
  "landing (tests left to the merge queue: each pull request here passed its own)";

type Pull = {
  number: number;
  body: string | null;
  state: string;
  merged_at: string | null;
  base: { ref: string };
  head: { sha: string; repo: { full_name: string } | null };
};

type CheckRun = {
  name: string;
  status: string;
  conclusion: string | null;
  app: { slug: string } | null;
  check_suite: { id: number };
};

type GitHub = {
  repo: string;
  /** Every open pull request. */
  open: () => Pull[];
  pull: (number: number) => Pull;
  /** The latest check runs on a commit. */
  checks: (sha: string) => CheckRun[];
};

const passed = (run: CheckRun) =>
  run.status === "completed" && run.conclusion === "success";

/**
 * Whether every commit from `main` to `head` was tested in a pull request of its
 * own, or is a merge that git makes the same way by itself. `number` is the
 * pull request asking, which can't vouch for itself.
 */
export function testedAlready({
  main,
  head,
  number,
  github,
  cwd = process.cwd(),
  trunk = process.env.DEFAULT_BRANCH || "main",
}: {
  main: string;
  head: string;
  number: number;
  github: GitHub;
  cwd?: string;
  /** The branch pull requests are opened against. */
  trunk?: string;
}): { tested: boolean; why: string } {
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
  const commits = (...range: string[]) =>
    git("rev-list", "--parents", ...range, `^${main}`)
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split(" "));
  const no = (why: string) => ({ tested: false, why });

  const landing = new Set(commits(head).map(([commit]) => commit));
  const held = github
    .open()
    .filter((pull) => pull.number !== number && landing.has(pull.head.sha));
  const proven: string[] = [];
  for (const pull of held) {
    if (pull.head.repo?.full_name !== github.repo)
      return no(`#${pull.number} comes from a fork`);
    // Its checks compared it with that branch, and never looked at what's on it.
    if (pull.base.ref !== trunk)
      return no(
        `#${pull.number} was opened against ${pull.base.ref}, not ${trunk}`,
      );
    const runs = github
      .checks(pull.head.sha)
      .filter((run) => run.app?.slug === "github-actions");
    const required = runs.filter((run) => run.name === "ci");
    if (required.length === 0 || !required.every(passed))
      return no(`ci hasn't passed on #${pull.number}'s latest commit`);
    // Its own run compared it with this one, so it says nothing about what's below.
    const parent = parentOf(pull.body, []);
    if (parent && !held.some((other) => other.number === parent)) {
      const below = github.pull(parent);
      if (!below.merged_at || below.base.ref !== trunk)
        return no(
          `#${pull.number} builds on #${parent}, whose latest commit isn't here`,
        );
    }
    // A landing pull request that skipped its tests too shows nothing about the
    // commits in it.
    const skipped = new Set(
      runs
        .filter((run) => run.name === LEFT_TO_QUEUE && passed(run))
        .map((run) => run.check_suite.id),
    );
    if (required.some((run) => !skipped.has(run.check_suite.id)))
      proven.push(pull.head.sha);
  }
  if (proven.length === 0)
    return no("it holds no open pull request that ran its own tests");

  for (const [commit, ...parents] of commits(
    head,
    ...proven.map((sha) => `^${sha}`),
  )) {
    if (parents.length !== 2)
      return no(`${commit} is in no pull request that passed`);
    // Empty only when git makes the same merge with no conflict.
    if (git("show", "--remerge-diff", "--format=", commit).trim())
      return no(`${commit} is a merge with lines settled by hand`);
  }
  return {
    tested: true,
    why: `every commit was tested in one of ${held.map((pull) => `#${pull.number}`).join(", ")}`,
  };
}

function main(base: string): boolean {
  const { GITHUB_REPOSITORY: repo = "", PR_NUMBER } = process.env;
  const number = Number(PR_NUMBER);
  const api = (path: string, ...args: string[]) =>
    execFileSync("gh", ["api", `repos/${repo}/${path}`, ...args], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
  // One item a line, over all the pages.
  const list = <T>(path: string, items: string): T[] =>
    api(path, "--paginate", "--jq", `${items} | @json`)
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as T);
  const pull = (n: number) =>
    JSON.parse(api(`pulls/${n}`)) as Pull & { labels: { name: string }[] };

  if (!pull(number).labels.some((label) => label.name === GROUP)) return false;
  const git = (...args: string[]) =>
    execFileSync("git", args, { encoding: "utf8" }).trim();
  // Not GitHub's latest: the pull request may have been pushed again since.
  const head = git("rev-parse", "HEAD^2");
  // CI's checkout is cut short. Files are left out until a merge needs them.
  if (git("rev-parse", "--is-shallow-repository") === "true")
    git(
      "fetch",
      "--quiet",
      "--no-tags",
      "--unshallow",
      "--filter=blob:none",
      "origin",
      base,
      head,
    );
  const { tested, why } = testedAlready({
    main: base,
    head,
    number,
    github: {
      repo,
      pull,
      open: () => list("pulls?state=open&per_page=100", ".[]"),
      checks: (sha) =>
        list(`commits/${sha}/check-runs?per_page=100`, ".check_runs[]"),
    },
  });
  console.error(
    tested
      ? `The tests are left to the merge queue: ${why}.`
      : `Everything runs: ${why}.`,
  );
  return tested;
}

if (import.meta.main) {
  let answer = false;
  try {
    answer = main(process.argv[2]);
  } catch (error) {
    console.error(
      `::warning::Couldn't tell whether this pull request only lands tested ones, so everything runs: ${String(error).split("\n")[0]}`,
    );
  }
  console.log(answer);
}
