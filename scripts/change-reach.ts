// Works out which pages a change can reach, and so which browser specs can
// notice it, from who imports what.
//
// A changed file is followed back through the files that import it to the pages,
// layouts and routes at the end. The specs of those are the features
// .github/e2e-map.json lists for their folders, and the specs that name their
// address. A few files are shared by every page: a change to one runs everything.
// So does a file this can't place, because a test too many costs minutes and a
// test too few lets a fault through.

import { posix } from "node:path";
import ts from "typescript";

/** One version of the repository: its files, and what's in them. */
export type Tree = { files: string[]; read: (file: string) => string };

/** What a change to one file can reach, and why, for the run to print. */
export type Reach = {
  file: string;
  specs: "all" | string[];
  why: string;
  /** Set when nothing here says what the file is. */
  unplaced?: true;
  /** An app folder the map has no features for. */
  unmapped?: string;
};

const SPECS = "tests/acceptance/";
const isSpec = (file: string) =>
  file.startsWith(SPECS) && file.endsWith(".spec.ts");

/** Part of every page, whatever imports them. */
const EVERY_PAGE =
  /^(app\/(\(app\)\/(\(shell\)\/)?)?(layout|template|loading|error|not-found|global-error|global-not-found)\.tsx|app\/\(app\)\/_shell\/.*|app\/globals\.css|public\/sw\.js|(proxy|instrumentation|instrumentation-client|next\.config)\.ts)$/;

/**
 * The proxy, sign-in, the session, permissions, the feature switches and what
 * the shell loads: every page goes through them, and between them they import
 * most of the server (sign-in can delete an account, which takes the member out
 * of everything). So a change to one runs everything, but a server file one of
 * them uses is judged by its own pages, and by the specs the map lists for the
 * one that uses it.
 */
export const EVERY_REQUEST = new Set([
  "app/(app)/_shell/load.ts",
  "proxy.ts",
  "server/actions/define.ts",
  "server/auth.ts",
  "server/features/check.ts",
  "server/features/page.ts",
  "server/permissions/check.ts",
  "server/recording.ts",
  "server/request.ts",
  "server/sessions.ts",
  "server/system-gate.ts",
]);

/** How the app and its browser tests are built, set up and run. */
const SET_UP =
  /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|tsconfig\.json|playwright\.config\.ts|agency\.json|\.github\/actions\/.*|\.github\/workflows\/ci\.yml|server\/db\/.*|drizzle\/[^/]+\.sql|drizzle\/meta\/_journal\.json)$/;

/** What no page and no browser spec is made of. */
const NOT_THE_APP =
  /^(docs\/|design-file\/|\.impeccable\/|\.claude\/|\.github\/|workers\/|drizzle\/meta\/|scripts\/|tests\/(unit|integration|rules|screenshots)\/|tests\/.*\.test\.tsx?$|[^/]+\.md$|tests\/README\.md$|(vitest\.config\.mts|eslint\.config\.mjs|playwright\.screenshots\.config\.ts|drizzle\.config\.ts|vercel\.json|components\.json|\.prettierrc\.json|\.prettierignore|\.gitignore|\.worktreeinclude|\.gitattributes|\.env\.example|tests\/launch-switches\.json)$)/;

const CODE = /\.[cm]?[jt]sx?$/;
const PAGE =
  /^app\/(?:.*\/)?(page|layout|template|loading|error|global-error|not-found|global-not-found|default|route|manifest|sitemap|robots|icon|apple-icon|opengraph-image|twitter-image)\.(tsx?|png|svg|ico)$/;

/** A page more than this part of the pages use is as shared as a layout. */
const MOST = 0.5;

const ENDINGS = ["", ".ts", ".tsx", ".mts", ".mjs", ".js", ".json"].concat([
  "/index.ts",
  "/index.tsx",
]);

/** The modules a file imports when it runs: a type's import is gone by then. */
function imports(text: string): string[] {
  const running = text.replace(
    /^\s*(import|export)\s+type\s+[^;]*?\sfrom\s*["'][^"']+["']/gm,
    "",
  );
  return ts
    .preProcessFile(running, true, true)
    .importedFiles.map((i) => i.fileName);
}

/** The addresses written in a file, as their parts: `/events/${id}` is events, *. */
function addresses(text: string): string[][] {
  return [
    ...text.matchAll(/(?:["'`]|\})(\/(?:\$\{[^}]*\}|[\w\-.[\]/])*)/g),
  ].map(([, address]) =>
    address
      .replace(/\$\{[^}]*\}/g, "*")
      .split("/")
      .filter(Boolean),
  );
}

/** The address a page, route or layout answers, as its parts. */
const addressOf = (page: string) =>
  posix
    .dirname(page)
    .split("/")
    .slice(1)
    .filter((part) => !/^\(.*\)$/.test(part));

/** Whether an address opens a page. A layout is on every address under it. */
function opens(address: string[], page: string, parts: string[]): boolean {
  const whole = /\/(page|route)\.tsx?$/.test(page);
  const rest = parts.findIndex((part) => /^\[\[?\.\.\./.test(part));
  const fixed = rest < 0 ? parts : parts.slice(0, rest);
  // The home page and the root layout are everyone's: no address says so.
  if (fixed.length === 0) return false;
  if (address.length < fixed.length) return false;
  if (whole && rest < 0 && address.length !== fixed.length) return false;
  return fixed.every((part, i) => part.startsWith("[") || part === address[i]);
}

/** The features the map lists for a file: by its path, or its longest folder. */
export function mapEntry(
  file: string,
  map: Record<string, string[]>,
): string | null {
  if (Object.hasOwn(map, file)) return file;
  if (!file.startsWith("app/")) return null;
  let folder = posix.dirname(file);
  if (Object.hasOwn(map, `${folder}/.`)) return `${folder}/.`;
  while (folder !== "." && !Object.hasOwn(map, folder))
    folder = posix.dirname(folder);
  return folder === "." ? null : folder;
}

/** The part of a spec's file name that says which feature it tests. */
export const featureOf = (spec: string) =>
  posix.basename(spec).replace(/(\.alone)?(\.switches-off)?\.spec\.ts$/, "");

/** Reads who imports what in a tree, once, and answers for any changed file. */
export function reachIn(tree: Tree, map: Record<string, string[]>) {
  const files = new Set(tree.files);
  const code = tree.files.filter(
    (f) => CODE.test(f) && !/^(workers|docs|design-file|drizzle)\//.test(f),
  );
  const importers = new Map<string, Set<string>>();
  const link = (from: string, to: string) => {
    if (!importers.has(to)) importers.set(to, new Set());
    importers.get(to)!.add(from);
  };

  const find = (from: string, name: string): string[] => {
    const path = name.startsWith("@/")
      ? name.slice(2)
      : name.startsWith(".")
        ? posix.join(posix.dirname(from), name)
        : null;
    if (path === null) return [];
    // A list built from the other files in its folder isn't in git.
    const folder = posix.dirname(path);
    if (/(^|\/)index\.generated(\.ts)?$/.test(path))
      return code.filter((f) => posix.dirname(f) === folder);
    const found = ENDINGS.map((end) => path + end).find((f) => files.has(f));
    return found ? [found] : [];
  };
  const texts = new Map<string, string>();
  for (const file of code) {
    const text = tree.read(file);
    texts.set(file, text);
    for (const name of imports(text))
      for (const to of find(file, name)) link(file, to);
  }
  // The servers the browser tests start, and the set-up's scripts, are named in
  // commands and not imported.
  const HARNESS = "playwright.config.ts";
  for (const [, script] of [
    ...(texts.get(HARNESS) ?? "").matchAll(
      /((?:tests|scripts)\/[\w/.-]+\.ts)/g,
    ),
  ])
    if (files.has(script)) link(HARNESS, script);
  for (const script of ["lists", "migrate", "seed"])
    link(HARNESS, `scripts/${script}.ts`);

  /** Everything that imports a file, however far, not looking past `stop`. */
  const back = (file: string, stop: (f: string) => boolean) => {
    const seen = new Set([file]);
    const next = [file];
    while (next.length) {
      const at = next.pop()!;
      if (at !== file && stop(at)) continue;
      for (const from of importers.get(at) ?? [])
        if (!seen.has(from)) {
          seen.add(from);
          next.push(from);
        }
    }
    return [...seen];
  };

  const specs = tree.files.filter(isSpec);
  const pages = tree.files.filter((f) => PAGE.test(f));
  // A spec opens the addresses written in it and in the helpers it imports.
  const uses = new Map(specs.map((spec) => [spec, [spec]]));
  for (const helper of code.filter(
    (f) => f.startsWith(SPECS) && !CODE.exec(f)?.[0].includes("x"),
  ))
    if (!isSpec(helper) && !helper.endsWith(".test.ts"))
      for (const user of back(helper, isSpec))
        if (isSpec(user)) uses.get(user)!.push(helper);
  const written = new Map(
    [...new Set([...uses.values()].flat())].map((f) => [
      f,
      addresses(texts.get(f) ?? ""),
    ]),
  );

  const byPage = new Map<string, Set<string> | null>();
  /** The specs of one page, or null when the map has nothing for its folder. */
  const specsOf = (page: string) => {
    if (byPage.has(page)) return byPage.get(page)!;
    const entry = mapEntry(page, map);
    const parts = addressOf(page);
    const found =
      entry === null
        ? null
        : new Set(
            specs.filter(
              (spec) =>
                map[entry].includes(featureOf(spec)) ||
                uses
                  .get(spec)!
                  .some((f) =>
                    written.get(f)!.some((a) => opens(a, page, parts)),
                  ),
            ),
          );
    byPage.set(page, found);
    return found;
  };

  return (file: string): Reach => {
    const all = (why: string): Reach => ({ file, specs: "all", why });
    if (isSpec(file))
      return files.has(file)
        ? { file, specs: [file], why: "it's a browser spec" }
        : { file, specs: [], why: "it's a browser spec that's gone" };
    if (EVERY_REQUEST.has(file)) return all("every page goes through it");
    if (EVERY_PAGE.test(file)) return all("it's part of every page");
    if (SET_UP.test(file))
      return all("the app or its browser tests are set up with it");

    const from = back(file, (f) => EVERY_REQUEST.has(f) || EVERY_PAGE.test(f));
    // Not the app's own code, which the set-up only borrows from.
    if (/^(tests|scripts)\//.test(file) && from.includes(HARNESS))
      return all("the browser tests are set up with it");
    if (file.startsWith("tests/support/") && from.some(isSpec))
      return all("browser specs share it");
    const testing = from.filter(isSpec);
    if (NOT_THE_APP.test(file) && testing.length === 0)
      return { file, specs: [], why: "no page is made of it" };
    const layout = from.find(
      (f) => EVERY_PAGE.test(f) && !EVERY_REQUEST.has(f),
    );
    if (layout) return all(`every page has it, through ${layout}`);

    const reached = from.filter((f) => PAGE.test(f));
    if (file.startsWith("app/") && !files.has(file)) reached.push(file);
    if (reached.length > pages.length * MOST)
      return all(`${reached.length} of the ${pages.length} pages use it`);
    const found = new Set(testing);
    // The file's own entry too: it can name specs that only it needs.
    const own = mapEntry(file, map);
    const through = from.filter((f) => EVERY_REQUEST.has(f));
    for (const entry of [own, ...through.map((f) => mapEntry(f, map))])
      for (const spec of entry === null ? [] : specs)
        if (map[entry!].includes(featureOf(spec))) found.add(spec);
    for (const page of reached) {
      const its = specsOf(page);
      if (its === null)
        return {
          ...all(`the map has no features for ${posix.dirname(page)}`),
          unmapped: posix.dirname(page),
        };
      for (const spec of its) found.add(spec);
    }
    if (reached.length || testing.length || own !== null)
      return {
        file,
        specs: [...found].sort(),
        why: reached.length
          ? `${reached.length} ${reached.length === 1 ? "page uses" : "pages use"} it`
          : testing.length
            ? "browser specs import it"
            : `the map lists it under ${own}`,
      };
    if (through.length)
      return all(
        `only ${through[0]} uses it, and every page goes through that`,
      );
    // Gone, so whatever imported it changed too and answers for it.
    if (
      CODE.test(file) &&
      !files.has(file) &&
      /^(server|lib|components|tests)\//.test(file)
    )
      return {
        file,
        specs: [],
        why: "it's gone, and what used it changed too",
      };
    // Only a script, or a test without a browser, uses it.
    if (CODE.test(file) && /^(server|lib|components|tests)\//.test(file))
      return { file, specs: [], why: "no page uses it" };
    return { ...all("nothing says what it's for"), unplaced: true };
  };
}
