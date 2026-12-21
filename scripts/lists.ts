// Builds the index of each list HQ keeps as one file per entry, so a new
// feature adds a file to a folder instead of a line to a shared list, and two
// branches that each add one don't conflict. Each folder gets an
// index.generated.ts that imports every other file in it; the indexes are
// gitignored and rebuilt on install, on typecheck and by every package script
// that loads the app (dev, build, test, db:migrate and the rest).
//
// Usage:
//   pnpm lists                    build the indexes
//   pnpm lists --check            fail if one is missing or out of date
//   ... --root <dir>              work on another copy of the tree

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The folders whose files make up a list, from the repository's root. */
const FOLDERS = [
  "server/features/entries",
  "server/menu-entries",
  "server/jobs/work",
  "server/route-rules",
] as const;

const INDEX = "index.generated.ts";
const NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*\.ts$/;

/** The index a folder's files make: each file's default export, by file name. */
function buildIndex(folder: string, files: readonly string[]): string {
  const bad = files.filter((f) => !NAME.test(f));
  if (bad.length > 0) {
    throw new Error(
      `${folder}: name each file in lowercase words joined by dashes, starting with a letter and ending .ts: ${bad.join(", ")}`,
    );
  }
  const names = [...files].sort();
  // Dashes become underscores, so no two file names make the same import name.
  const id = (file: string) =>
    `${file.slice(0, -".ts".length).replaceAll("-", "_")}_entry`;
  return [
    "// Built by `pnpm lists` from the other files in this folder, which each",
    "// hold one entry. Don't edit it: add, rename or remove a file here, then",
    "// run `pnpm lists` (install, typecheck, dev, build and test run it too).",
    "",
    ...names.map((f) => `import ${id(f)} from "./${f}";`),
    "",
    "export default [",
    ...names.map((f) => `  ${id(f)},`),
    "] as const;",
    "",
  ].join("\n");
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).filter((f) => f.endsWith(".ts") && f !== INDEX);
}

/** Each folder's index path and the content it should have. */
function expectedIndexes(root: string): { path: string; text: string }[] {
  return FOLDERS.map((folder) => {
    const dir = join(root, folder);
    if (!existsSync(dir))
      throw new Error(`${folder} is missing under ${root}.`);
    return {
      path: join(dir, INDEX),
      text: buildIndex(folder, sourceFiles(dir)),
    };
  });
}

/** The indexes that are missing or don't match their folder. */
function staleIndexes(root: string): string[] {
  return expectedIndexes(root)
    .filter(
      ({ path, text }) =>
        !existsSync(path) || readFileSync(path, "utf8") !== text,
    )
    .map(({ path }) => path);
}

function main(args: string[]) {
  const at = args.indexOf("--root");
  const root =
    at === -1
      ? resolve(dirname(fileURLToPath(import.meta.url)), "..")
      : resolve(args[at + 1] ?? ".");
  if (args.includes("--check")) {
    const stale = staleIndexes(root);
    if (stale.length > 0) {
      console.error(
        `These list indexes are missing or out of date:\n${stale
          .map((p) => `  ${p}`)
          .join("\n")}\nRun \`pnpm lists\` to build them from their folders.`,
      );
      process.exit(1);
    }
    return;
  }
  for (const { path, text } of expectedIndexes(root)) {
    if (!existsSync(path) || readFileSync(path, "utf8") !== text) {
      writeFileSync(path, text);
    }
  }
}

main(process.argv.slice(2));
