import { readdirSync, readFileSync, statSync } from "node:fs";
import ts from "typescript";
import { expect, test } from "vitest";

// The app is never called HQ in words people read: it is "the app", or the
// name from settings. Code names and stored values aren't words about the app.
const PARTS = [
  "app",
  "components",
  "lib",
  "server",
  "scripts",
  "workers/messages/src",
];
// Test pages and stand-ins for outside services, which members never see.
const SKIPPED = /^(app\/test|server\/mocks|workers\/messages\/load)(\/|$)/;

const ALLOWED = [
  // Names of mail headers and of a calendar file's maker.
  /^X-HQ-/,
  /^PRODID:/,
  // The test event and calendar are looked up by name.
  /invitation test \(safe to delete\)|^Test event from HQ/,
  // The heading older member lists have, the stored audit actor, and the
  // name a waiting job may have been saved with.
  /^HQ ID$/,
  /^HQ$/,
];

const files = (path: string): string[] =>
  SKIPPED.test(path)
    ? []
    : statSync(path).isDirectory()
      ? readdirSync(path).flatMap((name) => files(`${path}/${name}`))
      : /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path)
        ? [path]
        : [];

/** Text, strings and template pieces that name HQ; comments aren't nodes. */
function namesHq(path: string): string[] {
  const source = ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const found: string[] = [];
  const walk = (node: ts.Node) => {
    const text =
      ts.isStringLiteralLike(node) ||
      ts.isJsxText(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
        ? node.text.trim()
        : "";
    if (/\bHQ\b/.test(text) && !ALLOWED.some((a) => a.test(text))) {
      found.push(`${path}: ${text}`);
    }
    ts.forEachChild(node, walk);
  };
  walk(source);
  return found;
}

test("the app and its commands call the app by its own name, never HQ", () => {
  expect(PARTS.flatMap(files).flatMap(namesHq)).toEqual([]);
});
