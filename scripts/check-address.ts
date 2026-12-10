// Fails when the chapter's domain word appears in code. The app's name and
// address aren't final and other chapters run their own copy, so they come only
// from settings, never from the code (docs/accounts.md, docs/adr/0002-stack.md).
//
// Usage: node scripts/check-address.ts [dir]
// Without a directory it checks the repository's files that git doesn't ignore,
// new ones included. Prints `path:line: text` for each hit and exits 1, or
// exits 0 when there are none.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const WORD = /aposdsu/i;
const SELF = "scripts/check-address.ts";

// Docs, the design file and page content may name the chapter; so may test data
// and agency.json, which records the live address for the agents, not the app.
export function isAllowed(file: string): boolean {
  const p = file.replaceAll("\\", "/");
  return (
    p === SELF ||
    p.endsWith(".md") ||
    path.posix.basename(p) === ".env.example" ||
    p === "agency.json" ||
    /^(docs|design-file|content)\//.test(p) ||
    /(^|\/)tests\/(.*\/)?fixtures\//.test(p)
  );
}

export function findHits(file: string, text: string): string[] {
  if (text.includes("\0")) return []; // binary
  const hits: string[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (WORD.test(line)) hits.push(`${file}:${i + 1}: ${line.trim()}`);
  });
  return hits;
}

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  ".next",
  "test-results",
  "playwright-report",
]);

function walk(root: string, dir = ""): string[] {
  return readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(
    (entry) => {
      const rel = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory())
        return SKIP_DIRS.has(entry.name) ? [] : walk(root, rel);
      return entry.isFile() ? [rel] : [];
    },
  );
}

function repoFiles(root: string): string[] {
  return execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    {
      cwd: root,
      encoding: "utf8",
    },
  )
    .split("\0")
    .filter((f) => f && existsSync(path.join(root, f)));
}

function main() {
  const dir = process.argv[2];
  const root = path.resolve(dir ?? ".");
  const files = dir ? walk(root) : repoFiles(root);
  const hits = files
    .filter((f) => !isAllowed(f))
    .flatMap((f) => findHits(f, readFileSync(path.join(root, f), "utf8")));
  if (hits.length > 0) {
    console.error(
      "The chapter's domain is written into the code. Read the app's address and name from settings instead (docs/accounts.md):",
    );
    for (const hit of hits) console.error(hit);
    process.exit(1);
  }
}

if (import.meta.main) main();
