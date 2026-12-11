// Fails when this branch's database migrations (drizzle/) clash with main's:
// two migration files with one number, a number main already uses for another
// migration, or a new migration dated before main's newest. Drizzle applies
// only migrations dated after the last one a database ran, so such a migration
// would be skipped, or applied out of order, on the development database every
// preview migrates (scripts/migrate.ts).
//
// Usage: node scripts/check-migrations.ts [ref]
// Reads main's journal at ref (default origin/main) with git. Where git can't
// (Vercel's build has no other branches), it reads main's from GitHub instead.
// CI runs it, and so does Vercel's preview build before it migrates.

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

const JOURNAL = "drizzle/meta/_journal.json";

export type Entry = { idx: number; tag: string; when: number };

export function migrationClashes(
  main: Entry[],
  branch: Entry[],
  files: string[],
): string[] {
  const problems: string[] = [];

  const byNumber = new Map<string, string>();
  for (const file of files) {
    const n = /^(\d+)_.*\.sql$/.exec(file)?.[1];
    if (!n) continue;
    const other = byNumber.get(n);
    if (other) problems.push(`${other} and ${file} share the number ${n}.`);
    else byNumber.set(n, file);
  }

  // A branch that's behind main has fewer migrations; only the shared ones
  // must match.
  const shared = Math.min(main.length, branch.length);
  for (let i = 0; i < shared; i++) {
    if (branch[i].tag !== main[i].tag || branch[i].when !== main[i].when) {
      problems.push(
        `Migration ${i} is ${branch[i].tag} here but ${main[i].tag} on main.`,
      );
    }
  }

  const newest = Math.max(0, ...main.map((e) => e.when));
  for (const e of branch.slice(main.length)) {
    if (e.when <= newest) {
      problems.push(`${e.tag} is dated before main's newest migration.`);
    }
  }
  return problems;
}

async function mainJournal(ref: string): Promise<string> {
  try {
    return execFileSync("git", ["show", `${ref}:${JOURNAL}`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    const repo =
      process.env.GITHUB_REPOSITORY ??
      `${process.env.VERCEL_GIT_REPO_OWNER}/${process.env.VERCEL_GIT_REPO_SLUG}`;
    const url = `https://raw.githubusercontent.com/${repo}/main/${JOURNAL}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Couldn't read main's journal from ${url}.`);
    return res.text();
  }
}

async function main() {
  // Production deploys main itself, which CI and the merge queue checked.
  if (process.env.VERCEL_ENV === "production") return;
  const entries = (text: string) =>
    (JSON.parse(text) as { entries: Entry[] }).entries;
  const problems = migrationClashes(
    entries(await mainJournal(process.argv[2] ?? "origin/main")),
    entries(readFileSync(JOURNAL, "utf8")),
    readdirSync("drizzle"),
  );
  if (problems.length > 0) {
    for (const p of problems) console.error(p);
    console.error(
      "This branch's migrations clash with main's. Update the branch from main, delete its own new migration (the .sql file, its snapshot and its journal entry) and run `pnpm db:generate` again.",
    );
    process.exit(1);
  }
  console.log("Migrations follow main's.");
}

if (import.meta.main) await main();
