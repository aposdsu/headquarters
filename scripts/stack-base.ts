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
export const GROUP = "landing group";

const COMMIT = /^[0-9a-f]{40}$/;

/** What a reader of the pull request doesn't see as text: comments and code. */
const HIDDEN =
  /<!--[\s\S]*?(?:-->|(?![\s\S]))|^[ \t]*(```+(?=[^`\n]*$)|~~~+)[\s\S]*?(?:^[ \t]*\1[`~]*[ \t]*$|(?![\s\S]))|(`+)(?!`)[^\n]*?[^`\n]\2(?!`)/gm;

/**
 * The number of the pull request this text says it builds on, or null when it
 * names none, or more than one. The text is anyone's to write, so only a plain
 * number is ever taken from it.
 */
export function parentOf(body: string | null, labels: string[]): number | null {
  if (labels.includes(GROUP)) return null;
  const named = new Set<number>();
  // Code inside a line leaves a mark, so what follows it isn't read as the start
  // of one.
  const text = (body ?? "").replace(HIDDEN, (_, _fence, code) =>
    code ? "`" : "",
  );
  const line =
    /^[ \t*_#-]*Builds on (#\d{1,9}(?![\w$])(?:(?:,? and |, ?| ?& ?)#\d{1,9}(?![\w$]))*)/gim;
  for (const [, list] of text.matchAll(line))
    for (const [number] of list.matchAll(/\d+/g)) named.add(Number(number));
  const [parent] = named;
  return named.size === 1 && parent > 0 ? parent : null;
}

/**
 * A commit that differs from HEAD only in what the pull request changes itself:
 * HEAD, with every file changed since it left its parent put back as main has
 * it. Files that came in with main since then are as main has them already.
 *
 * `head` is the pull request's latest commit and `left` where it left its
 * parent. When they're the same, the parent holds all of it already, as when a
 * landing group took it in, or it names itself. That says nothing about what it
 * changes, so it's compared with main.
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
  if (left === head) return main;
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
  try {
    const changed = new Set(
      git(["diff", "--name-only", "--no-renames", "-z", left, head])
        .split("\0")
        .filter(Boolean),
    );
    git(["read-tree", "HEAD"]);
    // Taken out first: a file that's new here isn't on main at all.
    const removed = [...changed].map((file) => `0 ${"0".repeat(40)}\t${file}`);
    const before = git(["ls-tree", "-r", "-z", main])
      .split("\0")
      .filter((entry) => changed.has(entry.slice(entry.indexOf("\t") + 1)));
    git(
      ["update-index", "-z", "--index-info"],
      [...removed, ...before].map((entry) => `${entry}\0`).join(""),
    );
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
  console.error(
    left === head
      ? `#${number}, which this pull request says it builds on, holds all of it, so it's compared with main.`
      : `Compared with #${number}, which this pull request builds on.`,
  );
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
