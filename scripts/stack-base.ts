// Finds what a stacked pull request changes itself, so it's tested for that
// and not for everything in the pull requests below it.
//
// A pull request that builds on another says so on a line of its text, "Builds
// on #12". Compared with main, it would pick the specs of the whole stack.
//
// Usage: node scripts/stack-base.ts <main>
// Prints the commit to compare HEAD with. Without a parent, or when anything
// about it can't be read, that's <main>, as for any other pull request. In CI,
// HEAD is the pull request merged into main.

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** On a pull request that lands several others, which were each tested already. */
const GROUP = "landing group";

const COMMIT = /^[0-9a-f]{40}$/;

/**
 * The number of the pull request this text says it builds on. The text is
 * anyone's to write, so only a plain number is ever taken from it.
 */
export function parentOf(body: string | null, labels: string[]): number | null {
  if (labels.includes(GROUP)) return null;
  const named = new Set(
    [
      ...(body ?? "").matchAll(/^[ \t*_#-]*Builds on #(\d{1,9})(?![\w$])/gim),
    ].map(([, number]) => Number(number)),
  );
  const [parent] = named;
  return named.size === 1 && parent > 0 ? parent : null;
}

/**
 * A commit that differs from HEAD only in what the pull request changes itself:
 * the files that differ from `main`, less those that are only different because
 * of the pull requests below it.
 *
 * `head` is the pull request's latest commit and `left` where it left its
 * parent. What changed between those two can also have come in with main, which
 * is why neither comparison is enough on its own.
 */
export function ownBase({
  main,
  head,
  left,
  cwd = process.cwd(),
}: {
  main: string;
  head: string;
  left: string;
  cwd?: string;
}): string {
  const folder = mkdtempSync(join(tmpdir(), "stack-base-"));
  const git = (args: string[], input?: string) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      input,
      maxBuffer: 64 * 1024 * 1024,
      // An index of its own, so the checkout stays as it is.
      env: {
        ...process.env,
        GIT_INDEX_FILE: join(folder, "index"),
        GIT_AUTHOR_NAME: "ci",
        GIT_AUTHOR_EMAIL: "ci@localhost",
        GIT_COMMITTER_NAME: "ci",
        GIT_COMMITTER_EMAIL: "ci@localhost",
      },
    });
  const changed = (from: string, to: string) =>
    git(["diff", "--name-only", "--no-renames", "-z", from, to])
      .split("\0")
      .filter(Boolean);
  try {
    const since = new Set(changed(left, head));
    const own = changed(main, "HEAD").filter((file) => since.has(file));
    git(["read-tree", "HEAD"]);
    if (own.length) {
      // As main has them: gone for a file that's new here.
      const before = git(["ls-tree", "-r", "-z", main])
        .split("\0")
        .filter((entry) => own.includes(entry.slice(entry.indexOf("\t") + 1)));
      const removed = own.map((file) => `0 ${"0".repeat(40)}\t${file}`);
      git(
        ["update-index", "-z", "--index-info"],
        [...removed, ...before].map((entry) => `${entry}\0`).join(""),
      );
    }
    const tree = git(["write-tree"]).trim();
    return git(["commit-tree", tree, "-m", "Without this pull request"]).trim();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

type PullRequest = {
  body: string | null;
  state: string;
  head: { sha: string };
  labels: { name: string }[];
};

function main(base: string) {
  const { GITHUB_REPOSITORY: repo, PR_NUMBER, GITHUB_SHA: sha } = process.env;
  const read = <T>(path: string): T =>
    JSON.parse(
      execFileSync("gh", ["api", `repos/${repo}/${path}`], {
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      }),
    );
  // A run started by hand has no pull request of its own, only a commit.
  const pr = PR_NUMBER
    ? read<PullRequest>(`pulls/${Number(PR_NUMBER)}`)
    : read<PullRequest[]>(`commits/${sha}/pulls`).find(
        (p) => p.state === "open" && p.head.sha === sha,
      );
  const number =
    pr &&
    parentOf(
      pr.body,
      pr.labels.map((label) => label.name),
    );
  if (!pr || !number) return base;
  const parent = read<PullRequest>(`pulls/${number}`);
  // Landed: what it changed is on main, so main leaves it out by itself.
  if (parent.state !== "open") return base;
  // The pull request may have been pushed again since this run began.
  const head = PR_NUMBER
    ? execFileSync("git", ["rev-parse", "HEAD^2"], { encoding: "utf8" }).trim()
    : pr.head.sha;
  const { merge_base_commit } = read<{ merge_base_commit: { sha: string } }>(
    `compare/${parent.head.sha}...${head}`,
  );
  const left = merge_base_commit.sha;
  if (![head, left].every((commit) => COMMIT.test(commit)))
    throw new Error("GitHub answered with something other than a commit.");
  // Only in a clone that's cut short already, as CI's is: fetched this way into a
  // whole one, git would forget everything before these commits.
  const short =
    execFileSync("git", ["rev-parse", "--is-shallow-repository"], {
      encoding: "utf8",
    }).trim() === "true";
  execFileSync("git", [
    "fetch",
    "--no-tags",
    ...(short ? ["--depth=1"] : []),
    "origin",
    left,
    head,
  ]);
  console.error(`Compared with #${number}, which this pull request builds on.`);
  return ownBase({ main: base, head, left });
}

if (import.meta.main) {
  const base = process.argv[2];
  let answer = base;
  try {
    answer = main(base);
  } catch (error) {
    console.error(
      `::warning::Couldn't tell what this pull request changes on top of the one it builds on, so it's compared with main: ${String(error).split("\n")[0]}`,
    );
  }
  console.log(answer);
}
