// Fails when this branch's database migrations (drizzle/) can't land beside
// the ones from other pull requests. The numbered migrations (0000_…) are listed in
// drizzle/meta/_journal.json, which never changes again; every later one is
// named after the UTC moment `pnpm db:generate` made it
// (YYYYMMDDHHMMSS_name.sql), with its snapshot in drizzle/meta. A database
// applies every migration it has not yet run, whatever its date
// (scripts/migrations.ts), so migrations merged in any order all apply.
//
// It fails a journal that differs from main's, a migration of main's that was
// edited, renamed or deleted, a .sql file that is neither in the journal nor
// timestamped, a migration without its snapshot, two migrations made in the
// same second, and two migrations that didn't know about each other changing
// the same part of the schema, or one dropping what the other relies on (it
// names both). CI
// runs it, the merge queue too, on the merged result, so such a clash never
// reaches main; so does Vercel's preview build, before it migrates.
//
// Usage: node scripts/check-migrations.ts [ref]
// Compares with the commit where the branch left ref (default origin/main), so
// a branch behind main passes. Where git can't (Vercel's build has no history),
// it compares only the journal, which it reads from GitHub.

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
// The last numbered migration. Every one after it is named after its moment.
const LAST_NUMBERED = "0068_chapter_blog";

export function migrationProblems(
  folder: string,
  main: JournalEntry[],
): string[] {
  const problems: string[] = [];
  const journal = readJournal(folder);
  const line = ({ idx, tag, when }: JournalEntry) => `${idx} ${tag} ${when}`;
  if (
    main.some((e, i) => !journal[i] || line(e) !== line(journal[i])) ||
    journal.findIndex((e) => e.tag === LAST_NUMBERED) !== journal.length - 1
  )
    problems.push(
      `${JOURNAL} differs from main's, or doesn't end at ${LAST_NUMBERED}. It never changes: restore it from main, and make new migrations with \`pnpm db:generate\`, not drizzle-kit directly.`,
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
        `${other} and ${file} were made in the same second, so they share a snapshot and an id. Delete this branch's own one and its snapshot, and run \`pnpm db:generate\` again.`,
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

// The commit where this branch left ref. A shallow checkout can't tell, so CI
// passes a commit the checkout already contains.
export function branchPoint(ref: string): string {
  try {
    return execFileSync("git", ["merge-base", ref, "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return ref;
  }
}

/** A problem for each of main's migrations or snapshots this branch changed. */
function changedMigrations(base: string): string[] {
  let changed: string;
  try {
    changed = execFileSync(
      "git",
      [
        "diff",
        "--name-only",
        "--no-renames",
        "--diff-filter=MD",
        base,
        "--",
        "drizzle/*.sql",
        "drizzle/meta/*_snapshot.json",
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
  } catch {
    if (process.env.VERCEL) return [];
    throw new Error(`git can't compare drizzle/ with ${base}. Fetch it first.`);
  }
  return changed
    .split("\n")
    .filter(Boolean)
    .map(
      (file) =>
        `${file} is on main, so a database may have run it, and this branch changes or deletes it. Restore it from main, and put the change in a new migration with \`pnpm db:generate\`.`,
    );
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
  const base = branchPoint(process.argv[2] ?? "origin/main");
  const problems = [
    ...changedMigrations(base),
    ...migrationProblems(
      "drizzle",
      JSON.parse(await mainJournal(base)).entries,
    ),
  ];
  if (problems.length > 0) {
    for (const p of problems) console.error(p);
    process.exit(1);
  }
  console.log("Migrations can land beside other pull requests'.");
}

if (import.meta.main) await main();
