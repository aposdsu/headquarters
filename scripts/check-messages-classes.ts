// Fails when a change adds, renames, deletes or moves one of the messages
// service's object classes (`exports` in workers/messages/wrangler.jsonc)
// together with other changes to the service. Cloudflare can't go back to a
// version from before such a change, so whatever goes out with it can't be
// undone either. CI runs this, the merge queue too, so that a group of pull
// requests landing at once is checked as the one deploy it becomes.
//
// Usage: node scripts/check-messages-classes.ts [ref]
// Compares with the commit where the branch left ref (default origin/main).

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import ts from "typescript";
import { branchPoint } from "./check-migrations.ts";

export const CONFIG = "workers/messages/wrangler.jsonc";
const ENTRY = "workers/messages/src/index.ts";

type ClassExport = { type?: string; state?: string };
export type CopySettings = {
  exports?: Record<string, ClassExport>;
  durable_objects?: unknown;
  r2_buckets?: { binding: string; bucket_name: string }[];
};
export type Config = CopySettings & {
  name: string;
  env?: Record<string, CopySettings>;
};

export function parseConfig(text: string): Config {
  const { config, error } = ts.parseConfigFileTextToJson(CONFIG, text);
  if (error) {
    throw new Error(
      `${CONFIG} can't be read: ${ts.flattenDiagnosticMessageText(error.messageText, "\n")}`,
    );
  }
  return config;
}

/** One copy's classes. A copy without a list of its own has the main one. */
function classesOf(config: Config, copy: string) {
  const list = config.env?.[copy]?.exports ?? config.exports ?? {};
  return new Map(
    Object.entries(list).filter(([, { type }]) => type === "durable-object"),
  );
}

const isLive = (entry: ClassExport | undefined) =>
  entry !== undefined && (entry.state ?? "created") === "created";

/** The classes that aren't what they were, and the ones left out with no word. */
export function classChanges(before: Config, after: Config) {
  const changed = new Set<string>();
  const leftOut = new Set<string>();
  const copies = ["", ...Object.keys(before.env ?? {})].concat(
    Object.keys(after.env ?? {}),
  );
  for (const copy of copies) {
    const was = classesOf(before, copy);
    const is = classesOf(after, copy);
    for (const name of new Set([...was.keys(), ...is.keys()])) {
      if (isDeepStrictEqual(was.get(name), is.get(name))) continue;
      if (is.has(name)) changed.add(name);
      // A line that says a class is gone comes out later, and changes nothing.
      else if (isLive(was.get(name))) leftOut.add(name);
    }
  }
  return { changed: [...changed], leftOut: [...leftOut] };
}

/** The settings with nothing about classes in them. */
function otherSettings({ env, ...top }: Config) {
  const strip = (settings: object) => ({
    ...settings,
    exports: undefined,
    durable_objects: undefined,
  });
  return {
    ...strip(top),
    env: Object.fromEntries(
      Object.entries(env ?? {}).map(([copy, own]) => [copy, strip(own)]),
    ),
  };
}

export type ChangedFile = { status: string; path: string };

// What the service is built from.
const BUILT_FROM =
  /^(workers\/messages\/(src\/|package\.json$|pnpm-lock\.yaml$|pnpm-workspace\.yaml$|tsconfig\.json$)|lib\/(messages|links)\/|scripts\/lists\.ts$|pnpm-lock\.yaml$)/;
// Every file in src/parts/ joins the service by being there.
const PART = /^workers\/messages\/src\/parts\//;
const SOURCE = /^workers\/messages\/src\//;
const CLASS_LINE = /^[+-]\s*(export \{[^}]*\} from "\.\/[^"]+";)?\s*$/;

/**
 * What changes the service besides a class itself. A class brings or takes its
 * own files and its line in index.ts: Cloudflare refuses one that's listed and
 * not in the code, or deleted and still there.
 */
export function otherChanges(
  files: ChangedFile[],
  entryLines: string[],
): string[] {
  return files
    .filter(({ status, path }) => {
      if (!BUILT_FROM.test(path)) return false;
      if (path === ENTRY)
        return !entryLines.every((line) => CLASS_LINE.test(line));
      return !(
        SOURCE.test(path) &&
        !PART.test(path) &&
        (status === "A" || status === "D")
      );
    })
    .map(({ path }) => path);
}

export function classProblems(
  before: Config,
  after: Config,
  files: ChangedFile[],
  entryLines: string[],
): string[] {
  const { changed, leftOut } = classChanges(before, after);
  const problems = leftOut.map(
    (name) =>
      `${name} is gone from "exports" in ${CONFIG}, and Cloudflare refuses to deploy that. Keep its line with "state": "deleted", which also deletes everything it stored, or "state": "renamed" and "renamed_to".`,
  );
  if (changed.length === 0) return problems;
  const others = otherChanges(files, entryLines);
  if (!isDeepStrictEqual(otherSettings(before), otherSettings(after)))
    others.unshift(`${CONFIG} (settings that aren't about classes)`);
  if (others.length > 0) {
    problems.push(
      [
        `This changes an object class (${changed.join(", ")}) and other parts of the messages service at once. Split it: put the class in a pull request of its own, and land and deploy that one before the rest. Cloudflare can't go back to a version from before a class was added, renamed or deleted, so nothing else can go out with it.`,
        "Move these to another pull request:",
        ...others.map((other) => `  ${other}`),
        `With the class may go: its lines in ${CONFIG}, its own new or deleted files in workers/messages/src/, and its "export { … } from" line in ${ENTRY}.`,
      ].join("\n"),
    );
  }
  return problems;
}

function main() {
  const base = branchPoint(process.argv[2] ?? "origin/main");
  const git = (...args: string[]) =>
    execFileSync("git", args, { encoding: "utf8" });
  const files = git("diff", "--name-status", "--no-renames", base, "HEAD")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [status, path] = line.split("\t");
      return { status, path };
    });
  const entryLines = git("diff", "-U0", base, "HEAD", "--", ENTRY)
    .split("\n")
    .filter((line) => /^[+-](?![+-]{2} )/.test(line));
  const problems = classProblems(
    parseConfig(git("show", `${base}:${CONFIG}`)),
    parseConfig(readFileSync(CONFIG, "utf8")),
    files,
    entryLines,
  );
  if (problems.length > 0) {
    for (const problem of problems) console.error(problem);
    process.exit(1);
  }
  console.log("No object class changes together with the rest of the service.");
}

if (import.meta.main) main();
