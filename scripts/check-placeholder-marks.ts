// Fails when a change adds a "placeholder copy" mark: a comment saying the
// words on a screen aren't written yet. Every message a member reads is worded
// in DESIGN.md before it reaches the code, so a mark is a message that was made
// up. Marks that were already there don't fail: only a file with more of them
// than it had at the branch point does. The system admin area is left out until
// it is redone.
//
// Usage: node scripts/check-placeholder-marks.ts [ref]
// Compares with the commit where the branch left ref (default origin/main).

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { branchPoint } from "./check-migrations.ts";

export const MARK =
  /placeholder(\s|\/\/|\*|\/|\{|\})+(copy|wording|text|message)|not\s+yet\s+worded|worded(\s|\/\/|\*)+by(\s|\/\/|\*)+the(\s|\/\/|\*)+designer/gi;

const LEFT_OUT =
  /^(app\/\(app\)\/system\/|app\/system\/|server\/system-admins\.ts$|server\/features\/|server\/storage\/|server\/actions\/stored-files\.ts$|server\/backups\.ts$|server\/email\/system-admin-sign-in\.ts$|components\/system-admin-|app\/\(app\)\/\(shell\)\/settings\/chapter\/menu|design-file\/|content\/)/i;

const SOURCE = /\.(ts|tsx|mts|js|jsx|mjs|css)$/;

// Not in a source file where the words are the subject: the check itself, and
// its test.
const OWN = /^(scripts\/check-placeholder-marks\.ts|tests\/)/;

export const isChecked = (path: string) =>
  SOURCE.test(path) && !LEFT_OUT.test(path) && !OWN.test(path);

export const countMarks = (text: string) => text.match(MARK)?.length ?? 0;

/** The files that have more marks now than before. */
export function addedMarks(
  files: { path: string; before: string; after: string }[],
): string[] {
  return files
    .filter(({ path }) => isChecked(path))
    .filter(({ before, after }) => countMarks(after) > countMarks(before))
    .map(({ path }) => path);
}

function main() {
  const base = branchPoint(process.argv[2] ?? "origin/main");
  const git = (...args: string[]) =>
    execFileSync("git", args, {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
  const files = git("diff", "--name-status", "--no-renames", base, "HEAD")
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t"))
    .filter(([status, path]) => status !== "D" && isChecked(path))
    .map(([status, path]) => ({
      path,
      before: status === "A" ? "" : git("show", `${base}:${path}`),
      after: readFileSync(path, "utf8"),
    }));
  const bad = addedMarks(files);
  if (bad.length > 0) {
    console.error(
      [
        "These files add a comment saying the words on a screen aren't written yet:",
        ...bad.map((path) => `  ${path}`),
        "Ask the designer for the wording, have it written in DESIGN.md, then use those words and leave the comment out.",
      ].join("\n"),
    );
    process.exit(1);
  }
  console.log("No new placeholder marks.");
}

if (import.meta.main) main();
