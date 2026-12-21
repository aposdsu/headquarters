// Fails when this branch's database migrations (drizzle/) can't land beside
// the ones from other pull requests. The numbered migrations (0000_…) are listed in
// drizzle/meta/_journal.json, which never changes again; every later one is
// named after the UTC moment `pnpm db:generate` made it
// (YYYYMMDDHHMMSS_name.sql), with its snapshot in drizzle/meta. A database
// applies every migration it has not yet run, whatever its date
// (scripts/migrations.ts), so migrations merged in any order all apply.
//
// It fails a journal that differs from main's, a .sql file that is neither in
// the journal nor timestamped, a migration without its snapshot, two
// migrations made in the same second, and two migrations that didn't know
// about each other changing the same part of the schema (it names both). CI
// runs it, the merge queue too, on the merged result, so such a clash never
// reaches main; so does Vercel's preview build, before it migrates.
//
// Usage: node scripts/check-migrations.ts [ref]
// Reads main's journal at ref (default origin/main) with git. Where git can't
// (Vercel's build has no other branches), it reads main's from GitHub instead.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  readJournal,
  schemaState,
  TIMESTAMPED,
  type JournalEntry,
} from "./migrations.ts";

const JOURNAL = "drizzle/meta/_journal.json";

export function migrationProblems(
  folder: string,
  main: JournalEntry[],
): string[] {
  const problems: string[] = [];
  const journal = readJournal(folder);
  const same = (a: JournalEntry[]) =>
    a.map(({ idx, tag, when }) => `${idx} ${tag} ${when}`).join("\n");
  if (same(journal) !== same(main))
    problems.push(
      `${JOURNAL} differs from main's. It never changes: restore it from main, and make new migrations with \`pnpm db:generate\`, not drizzle-kit directly.`,
    );

  const listed = new Set(journal.map((e) => `${e.tag}.sql`));
  const bySecond = new Map<string, string>();
  for (const file of readdirSync(folder).filter((f) => f.endsWith(".sql"))) {
    if (listed.has(file)) continue;
    if (!TIMESTAMPED.test(file)) {
      problems.push(
        `${file} is neither one of the journal's migrations nor named after its moment (YYYYMMDDHHMMSS_name.sql). Delete it and its snapshot, and run \`pnpm db:generate\` again.`,
      );
      continue;
    }
    const second = file.slice(0, 14);
    const other = bySecond.get(second);
    if (other)
      problems.push(
        `${other} and ${file} were made in the same second, so they share a snapshot and an id. Delete one of them and its snapshot, and run \`pnpm db:generate\` again.`,
      );
    bySecond.set(second, file);
    if (!existsSync(join(folder, "meta", `${second}_snapshot.json`)))
      problems.push(
        `${file} has no snapshot (meta/${second}_snapshot.json). Delete it and run \`pnpm db:generate\` again.`,
      );
  }
  if (problems.length > 0) return problems;

  try {
    schemaState(folder);
  } catch (error) {
    problems.push(
      `${(error as Error).message} Update the branch from main, delete this branch's own migration and its snapshot, and run \`pnpm db:generate\` again. Copy any SQL written by hand into the new file.`,
    );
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
  const problems = migrationProblems(
    "drizzle",
    JSON.parse(await mainJournal(process.argv[2] ?? "origin/main")).entries,
  );
  if (problems.length > 0) {
    for (const p of problems) console.error(p);
    process.exit(1);
  }
  console.log("Migrations can land beside other pull requests'.");
}

if (import.meta.main) await main();
