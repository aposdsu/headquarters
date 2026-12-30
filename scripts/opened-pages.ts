// Checks the rules in scripts/change-reach.ts against what really happened: a
// change to a page has to run every spec that opens it. The nightly run writes
// down which pages each spec opened (tests/support/opened-pages.ts).
//
// Usage: node scripts/opened-pages.ts <folder of what was written down>

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import { opens, type Reach } from "./change-reach.ts";
import { reaches } from "./e2e-specs.ts";

export type Opened = { spec: string; path: string; size?: string };

/** The page an address opens: the one that names most of it outright. */
export function pageAt(path: string, pages: string[]): string | null {
  const address = { parts: path.split("/").filter(Boolean), ending: false };
  const brackets = (page: string) => page.split("/[").length;
  return (
    pages
      .filter((page) => opens(address, page))
      .sort((a, b) => brackets(a) - brackets(b))[0] ?? null
  );
}

/**
 * The specs that open a page a change to wouldn't run them for, by page. Home
 * is left out, since every signed-in test goes through it: the specs that open
 * it outright are read from their code, so a change to it always runs those.
 */
export function missed(
  opened: Opened[],
  pages: string[],
  reach: (page: string) => Pick<Reach, "specs">,
): Map<string, string[]> {
  const found = new Map<string, Set<string>>();
  for (const { spec, path } of opened) {
    const page = path === "/" ? null : pageAt(path, pages);
    if (!page) continue;
    const { specs } = reach(page);
    if (specs === "all" || specs.includes(`tests/acceptance/${spec}`)) continue;
    found.set(page, (found.get(page) ?? new Set()).add(spec));
  }
  return new Map([...found].map(([page, specs]) => [page, [...specs].sort()]));
}

function filesIn(folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    return statSync(path).isDirectory() ? filesIn(path) : [path];
  });
}

function main(folder: string) {
  const opened = filesIn(folder)
    .flatMap((file) => readFileSync(file, "utf8").split("\n"))
    .filter(Boolean)
    .map((line): Opened => {
      const [spec, path, size] = line.split("\t") as [
        string,
        string,
        string | undefined,
      ];
      return { spec, path, size };
    });
  if (opened.length === 0)
    throw new Error(
      "Nothing says which pages the specs opened, so this can't check them. Look at `Keep which pages each spec opened` in the e2e jobs.",
    );
  const pages = execFileSync("git", ["ls-files", "app"], { encoding: "utf8" })
    .split("\n")
    .filter((file) => /\/page\.tsx$/.test(file));
  const known = new Map(reaches(pages).map((r) => [r.file, r]));
  const wrong = missed(opened, pages, (page) => known.get(page)!);
  for (const [page, specs] of wrong)
    console.log(
      `::error file=.github/e2e-map.json::A change to ${page} doesn't run ${specs.join(", ")}, which open it. Add them to ${posix.dirname(page)} in .github/e2e-map.json.`,
    );
  if (wrong.size) process.exitCode = 1;
  else console.log("A change to any page runs every spec that opened it.");
}

if (import.meta.main) main(process.argv[2] ?? "opened-pages");
