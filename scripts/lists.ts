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

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

type Folder = {
  /** Where it is, from the repository's root. */
  path: string;
  /** Its entries may be components, in .tsx files. */
  tsx?: true;
  /** It may have no files yet: its list is then empty, and the folder is made. */
  mayBeEmpty?: true;
};

/** The folders whose files make up a list. */
const FOLDERS: readonly Folder[] = [
  { path: "server/features/entries" },
  { path: "server/menu-entries" },
  { path: "server/jobs/work" },
  { path: "server/route-rules" },
  // Each feature of Messages: what it sends, what the service does with it, and
  // what the screens show.
  { path: "lib/messages/parts", mayBeEmpty: true },
  { path: "workers/messages/src/parts", mayBeEmpty: true },
  { path: "app/(app)/(shell)/messages/_parts", tsx: true, mayBeEmpty: true },
];

const INDEX = "index.generated.ts";
const NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*\.tsx?$/;

/** The index a folder's files make: each file's default export, by file name. */
function buildIndex(folder: Folder, files: readonly string[]): string {
  const bad = files.filter(
    (f) => !NAME.test(f) || (f.endsWith(".tsx") && !folder.tsx),
  );
  if (bad.length > 0) {
    throw new Error(
      `${folder.path}: name each file in lowercase words joined by dashes, starting with a letter and ending .ts${folder.tsx ? " or .tsx" : ""}: ${bad.join(", ")}`,
    );
  }
  const names = [...files].sort();
  const stem = (file: string) => file.replace(/\.tsx?$/, "");
  const twice = names.filter(
    (f) => f.endsWith(".ts") && names.includes(`${f}x`),
  );
  if (twice.length > 0) {
    throw new Error(
      `${folder.path}: keep one of the .ts and .tsx files named ${twice.map(stem).join(", ")}, or rename one.`,
    );
  }
  // Dashes become underscores, so no two file names make the same import name.
  const id = (file: string) => `${stem(file).replaceAll("-", "_")}_entry`;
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
  return readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && f !== INDEX);
}

/** Each folder's index path and the content it should have. */
function expectedIndexes(root: string): { path: string; text: string }[] {
  return FOLDERS.map((folder) => {
    const dir = join(root, folder.path);
    const there = existsSync(dir);
    if (!there && !folder.mayBeEmpty)
      throw new Error(`${folder.path} is missing under ${root}.`);
    return {
      path: join(dir, INDEX),
      text: buildIndex(folder, there ? sourceFiles(dir) : []),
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
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }
  }
}

main(process.argv.slice(2));
