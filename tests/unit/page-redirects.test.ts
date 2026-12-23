import { existsSync, globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

// Once any of a page has been sent, the server can't answer with a redirect.
// Next.js then sends the reader on from inside the page, twice: its script
// opens the new address, and a refresh tag loads it again a second later,
// under whatever they've started doing.

/**
 * Lines that redirect too late: all of them under a loading screen, and
 * otherwise those outside the page's own function and what it waits for.
 */
function lateRedirects(source: string, hasLoadingScreen: boolean): number[] {
  const file = ts.createSourceFile(
    "page.tsx",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const functions = file.statements.filter(ts.isFunctionDeclaration);
  const inTime = new Set<ts.Node>(
    functions.filter((f) =>
      f.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword),
    ),
  );
  const addAwaited = (node: ts.Node) => {
    if (
      ts.isAwaitExpression(node) &&
      ts.isCallExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression)
    ) {
      const { text } = node.expression.expression;
      const awaited = functions.find((f) => f.name?.text === text);
      if (awaited) inTime.add(awaited);
    }
    ts.forEachChild(node, addAwaited);
  };
  // What's added here is read in its turn.
  if (!hasLoadingScreen) inTime.forEach(addAwaited);

  const lines: number[] = [];
  const visit = (node: ts.Node) => {
    if (!hasLoadingScreen && inTime.has(node)) return;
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

it("knows a redirect that comes too late from one in time", () => {
  const page = `export default async function Page() {
  if (await gone()) redirect("/");
  return <Suspense><Body /></Suspense>;
}`;
  const body = `${page}
async function Body() {
  permanentRedirect("/");
}`;
  const awaited = page.replace("gone()", "content()").concat(`
async function content() {
  redirect("/");
}`);
  expect(lateRedirects(page, false)).toEqual([]);
  expect(lateRedirects(page, true)).toEqual([2]);
  expect(lateRedirects(body, false)).toEqual([6]);
  expect(lateRedirects(awaited, false)).toEqual([]);
});
