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
import {
  addressReader,
  ANY,
  parse,
  type Address,
} from "./written-addresses.ts";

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
const PROJECT_SETUP = `${SPECS}project-setup.spec.ts`;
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

/**
 * Loaded once a page has its answer, when QStash won't take a message, for HQ to
 * do the work itself. It can do any job, so every page that hands over work
 * would seem to be made of all of them: a job isn't followed past it. A change
 * to this file is.
 */
const AFTER_THE_ANSWER = "server/jobs/deliver-here.ts";

/**
 * The mocks of outside services, and every job, which the mock QStash runs.
 * Whatever calls a service would seem to be made of them, but they're loaded
 * only where mocks are on, and no browser spec picked here runs there. So nothing
 * is followed out of this file. The dev site's check turns them on, and runs
 * beside the component pictures for any change to the app.
 */
const ONLY_WITH_MOCKS = "server/mocks/here.ts";

/** How the app and its browser tests are built, set up and run. */
const SET_UP =
  /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|tsconfig\.json|playwright\.config\.ts|agency\.json|\.github\/actions\/.*|\.github\/workflows\/ci\.yml|server\/db\/.*|drizzle\/[^/]+\.sql|drizzle\/meta\/_journal\.json)$/;

/** What no page and no browser spec is made of. */
const NOT_THE_APP =
  /^(docs\/|design\/[^/]+\.md$|design-file\/|\.impeccable\/|\.claude\/|\.github\/|workers\/|drizzle\/meta\/|scripts\/|tests\/(unit|integration|rules|screenshots|dev-site)\/|(app|components|lib|server|tests)\/.*\.test\.tsx?$|[^/]+\.md$|tests\/README\.md$|(vitest\.config\.mts|eslint\.config\.mjs|playwright\.(screenshots|dev-site)\.config\.ts|drizzle\.config\.ts|vercel\.json|components\.json|\.prettierrc\.json|\.prettierignore|\.gitignore|\.worktreeinclude|\.gitattributes|\.env\.example|tests\/launch-switches\.json)$)/;

/** Files no page is made of, and the features whose specs read or run them. */
const READ_BY_A_SPEC: [RegExp, string][] = [
  [
    /^(scripts\/check-address\.ts|vitest\.config\.mts|eslint\.config\.mjs|\.prettierrc\.json|\.prettierignore)$/,
    "project-setup",
  ],
  [
    /^(playwright\.screenshots\.config\.ts|tests\/screenshots\/.*|tests\/README\.md|\.gitignore)$/,
    "component-screenshots",
  ],
];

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
function imports(file: string, text: string): string[] {
  const types = new Map<string, number>();
  for (const line of parse(file, text).statements) {
    const only =
      (ts.isImportDeclaration(line) && line.importClause?.isTypeOnly) ||
      (ts.isExportDeclaration(line) && line.isTypeOnly);
    if (!only || !line.moduleSpecifier) continue;
    const { text: name } = line.moduleSpecifier as ts.StringLiteral;
    types.set(name, (types.get(name) ?? 0) + 1);
  }
  return ts
    .preProcessFile(text, true, true)
    .importedFiles.map((i) => i.fileName)
    .filter((name) => {
      // The same module can be imported once for a type and once for real.
      const left = types.get(name) ?? 0;
      types.set(name, left - 1);
      return left <= 0;
    });
}

/** The address a page or route answers, as its parts. */
const addressOf = (page: string) =>
  posix
    .dirname(page)
    .split("/")
    .slice(1)
    .filter((part) => !/^\(.*\)$/.test(part));

const answers = (page: string) => /\/(page|route)\.tsx?$/.test(page);

/**
 * Whether an address opens a page. A part in square brackets takes anything,
 * except that when only an ending is known, a plain word isn't taken for an id:
 * "…/events" isn't every member's page.
 */
export function opens({ parts, ending }: Address, page: string): boolean {
  const own = addressOf(page);
  const fits = (at: string[], given: string[]) =>
    at.every(
      (part, i) =>
        given[i] === ANY ||
        (part.startsWith("[")
          ? !ending || /\d/.test(given[i]!)
          : part === given[i]),
    );
  const rest = own.findIndex((part) => /^\[\[?\.\.\./.test(part));
  if (own.length === 0 || parts.length === 0)
    return own.length === parts.length && !ending;
  if (rest >= 0) {
    const fixed = own.slice(0, rest);
    return parts.length >= rest && fits(fixed, parts);
  }
  if (ending)
    return parts.length <= own.length && fits(own.slice(-parts.length), parts);
  return parts.length === own.length && fits(own, parts);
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
  // Who uses each folder whose files are gathered into such a list.
  const gatherers = new Map<string, Set<string>>();
  const texts = new Map<string, string>();
  for (const file of code) {
    const text = tree.read(file);
    texts.set(file, text);
    for (const name of imports(file, text)) {
      for (const to of find(file, name))
        if (to !== ONLY_WITH_MOCKS) link(file, to);
      if (!/(^|\/)index\.generated(\.ts)?$/.test(name)) continue;
      const folder = posix.dirname(
        name.startsWith("@/")
          ? name.slice(2)
          : posix.join(posix.dirname(file), name),
      );
      gatherers.set(folder, (gatherers.get(folder) ?? new Set()).add(file));
    }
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
      // One taken out of a gathered folder leaves the list, and nothing that
      // imports it by name changes with it.
      const gathered = files.has(at) ? null : gatherers.get(posix.dirname(at));
      for (const from of gathered ?? importers.get(at) ?? [])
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
  const addresses = addressReader((file) => texts.get(file) ?? "", find);
  const written = new Map(
    [...new Set([...uses.values()].flat())].map((f) => [f, addresses(f)]),
  );
  /** Whether a file's addresses open a page, or one that a layout is around. */
  const openedBy = (file: string, page: string) => {
    const under = `${posix.dirname(page)}/`;
    const at = answers(page)
      ? [page]
      : pages.filter((p) => answers(p) && p.startsWith(under));
    return written.get(file)!.some((a) => at.some((p) => opens(a, p)));
  };

  const byPage = new Map<string, Set<string> | null>();
  /** The specs of one page, or null when the map has nothing for its folder. */
  const specsOf = (page: string) => {
    if (byPage.has(page)) return byPage.get(page)!;
    const entry = mapEntry(page, map);
    const found =
      entry === null
        ? null
        : new Set(
            specs.filter(
              (spec) =>
                map[entry].includes(featureOf(spec)) ||
                uses.get(spec)!.some((f) => openedBy(f, page)),
            ),
          );
    byPage.set(page, found);
    return found;
  };

  return (file: string): Reach => {
    const all = (why: string): Reach => ({ file, specs: "all", why });
    if (isSpec(file))
      return files.has(file)
        ? {
            file,
            // Only project-setup checks a spec's size marks, and PR CI would
            // otherwise leave it to the merge queue.
            specs: [...new Set([file, PROJECT_SETUP])]
              .filter((s) => files.has(s))
              .sort(),
            why: "it's a browser spec, and project-setup checks its size marks",
          }
        : { file, specs: [], why: "it's a browser spec that's gone" };
    if (EVERY_REQUEST.has(file)) return all("every page goes through it");
    if (EVERY_PAGE.test(file)) return all("it's part of every page");
    if (SET_UP.test(file))
      return all("the app or its browser tests are set up with it");

    const from = back(
      file,
      (f) =>
        EVERY_REQUEST.has(f) || EVERY_PAGE.test(f) || f === AFTER_THE_ANSWER,
    );
    // Not the app's own code, which the set-up only borrows from.
    if (/^(tests|scripts)\//.test(file) && from.includes(HARNESS))
      return all("the browser tests are set up with it");
    if (file.startsWith("tests/support/") && from.some(isSpec))
      return all("browser specs share it");
    const readers = READ_BY_A_SPEC.filter(([files]) => files.test(file));
    const testing = [
      ...from.filter(isSpec),
      ...specs.filter((s) => readers.some(([, name]) => featureOf(s) === name)),
    ];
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
            ? "browser specs import or read it"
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
    if (file.startsWith("server/mocks/"))
      return {
        file,
        specs: [],
        why: "only the mocks use it, and the dev site's check tries those",
      };
    // Only a script, or a test without a browser, uses it.
    if (CODE.test(file) && /^(server|lib|components|tests)\//.test(file))
      return { file, specs: [], why: "no page uses it" };
    return { ...all("nothing says what it's for"), unplaced: true };
  };
}
