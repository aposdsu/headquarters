import { existsSync, globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

// Once any of a page has been sent, the server can't answer with a redirect.
// Next.js then sends the reader on from inside the page, twice: its script
// opens the new address, and a refresh tag loads it again a second later,
// under whatever they've started doing.

/** The functions a page's file names at its top level, by name. */
function namedFunctions(file: ts.SourceFile) {
  const named = new Map<string, ts.Node>();
  for (const statement of file.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      named.set(statement.name.text, statement);
    }
    if (!ts.isVariableStatement(statement)) continue;
    for (const { name, initializer } of statement.declarationList
      .declarations) {
      if (ts.isIdentifier(name) && initializer && isFunction(initializer)) {
        named.set(name.text, initializer);
      }
    }
  }
  return named;
}

const isFunction = (node: ts.Node) =>
  ts.isFunctionDeclaration(node) ||
  ts.isFunctionExpression(node) ||
  ts.isArrowFunction(node);

/** A server action runs when a form is sent, not while the page shows. */
function isAction(node: ts.Node): boolean {
  if (!isFunction(node) || !node.body || !ts.isBlock(node.body)) return false;
  const first = node.body.statements[0];
  return (
    !!first &&
    ts.isExpressionStatement(first) &&
    ts.isStringLiteral(first.expression) &&
    first.expression.text === "use server"
  );
}

/**
 * Lines that redirect too late: all of them under a loading screen, and
 * otherwise those outside the page's own function and what it waits for. A
 * function that's also drawn, as <Name />, runs while the page shows, so
 * waiting for it as well doesn't put it in time.
 */
function lateRedirects(source: string, hasLoadingScreen: boolean): number[] {
  const file = ts.createSourceFile(
    "page.tsx",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const named = namedFunctions(file);
  const drawn = new Set<ts.Node | undefined>();
  const addDrawn = (node: ts.Node) => {
    if (
      (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) &&
      ts.isIdentifier(node.tagName)
    ) {
      drawn.add(named.get(node.tagName.text));
    }
    ts.forEachChild(node, addDrawn);
  };
  addDrawn(file);

  const inTime = new Set<ts.Node>(
    file.statements.filter(
      (s) =>
        ts.isFunctionDeclaration(s) &&
        s.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword),
    ),
  );
  const addAwaited = (node: ts.Node) => {
    if (
      ts.isAwaitExpression(node) &&
      ts.isCallExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression)
    ) {
      const awaited = named.get(node.expression.expression.text);
      if (awaited && !drawn.has(awaited)) inTime.add(awaited);
    }
    ts.forEachChild(node, addAwaited);
  };
  // What's added here is read in its turn.
  inTime.forEach(addAwaited);

  const lines: number[] = [];
  const visit = (node: ts.Node) => {
    if (isAction(node) || (!hasLoadingScreen && inTime.has(node))) return;
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      /^(?:permanentR|r)edirect$/.test(node.expression.text)
    ) {
      lines.push(file.getLineAndCharacterOfPosition(node.getStart()).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return lines;
}

/** Whether this folder, or one it's in, has a loading screen. */
function hasLoading(folder: string): boolean {
  if (existsSync(join(folder, "loading.tsx"))) return true;
  return dirname(folder) !== folder && hasLoading(dirname(folder));
}

// Redirects late on purpose, to test what a browser without scripts shows.
const ON_PURPOSE = join("app", "test", "components", "late", "page.tsx");

it("never redirects from a page that has begun to show", () => {
  const pages = globSync("app/**/page.tsx");
  expect(pages.length).toBeGreaterThan(0);
  expect(
    pages
      .filter((page) => page !== ON_PURPOSE)
      .flatMap((page) =>
        lateRedirects(
          readFileSync(page, "utf8"),
          hasLoading(dirname(page)),
        ).map((line) => `${page}:${line}`),
      ),
    "These redirect after the page may have begun to show, so it loads twice. Show the right thing in place, or redirect in the page's own function or one it awaits, before it returns anything, in a folder with no loading.tsx in it or above it. If neither fits, send the reader on once from a client component with router.replace.",
  ).toEqual([]);
});

const PAGE = `export default async function Page() {
  if (await gone()) redirect("/");
  return <Suspense><Body /></Suspense>;
}`;

it.each([
  { where: "in the page's own function", source: PAGE, late: [] },
  {
    where: "in the page's own function, under a loading screen",
    source: PAGE,
    loading: true,
    late: [2],
  },
  {
    where: "in a part the page draws",
    source: `${PAGE}
async function Body() {
  permanentRedirect("/");
}`,
    late: [6],
  },
  {
    where: "in a function the page waits for",
    source: `${PAGE}
async function gone() {
  redirect("/");
}`,
    late: [],
  },
  {
    where: "in a const function the page waits for",
    source: `${PAGE}
const gone = async () => {
  redirect("/");
};`,
    late: [],
  },
  {
    where: "in a function the page waits for and also draws",
    source: `export default async function Page() {
  await Body();
  return <Suspense><Body /></Suspense>;
}
async function Body() {
  redirect("/");
}`,
    late: [6],
  },
  {
    where: "in a server action",
    source: `${PAGE}
async function save() {
  "use server";
  redirect("/");
}`,
    loading: true,
    late: [2],
  },
])("knows if a redirect is too late $where", ({ source, loading, late }) => {
  expect(lateRedirects(source, loading ?? false)).toEqual(late);
});
