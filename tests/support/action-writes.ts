import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";

// Reads the source of HQ's actions to tell which tables each one can write,
// through any function it uses. A nested action answers for itself.

export type ActionWrites = {
  /** The action's name, such as "groups.rename". */
  name: string;
  /** The tables it can write, by their name in the schema. */
  tables: string[];
  /** Whether it sets `permissionGiversCheck`, to anything but false. */
  checked: boolean;
  /** The comment beside `permissionGiversCheck: false`, or "" without one. */
  unchecked?: string;
};

const SCHEMA = "server/db/schema.ts";
const WRITES = new Set(["insert", "update", "delete"]);

/**
 * Every member's action in a folder of the repo, with the tables it writes.
 * `columns` narrows a table to updates that set one of the columns named.
 */
export function actionWrites(
  columns: Record<string, readonly string[]>,
  folder = "server/actions",
): ActionWrites[] {
  const root = resolve(import.meta.dirname, "../..");
  const { config } = ts.readConfigFile(
    join(root, "tsconfig.json"),
    ts.sys.readFile,
  );
  const { options } = ts.parseJsonConfigFileContent(config, ts.sys, root);
  // A folder beside an action file holds the parts that file re-exports.
  const files = readdirSync(join(root, folder), { recursive: true })
    .map(String)
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .map((f) => join(root, folder, f));
  const program = ts.createProgram(files, { ...options, noEmit: true });
  const checker = program.getTypeChecker();

  /** What a name stands for, past any import. */
  function declarationOf(node: ts.Node): ts.Declaration | undefined {
    let symbol = checker.getSymbolAtLocation(node);
    // `{ save }` names the property; the value is what's written.
    if (node.parent && ts.isShorthandPropertyAssignment(node.parent)) {
      symbol = checker.getShorthandAssignmentValueSymbol(node.parent);
    }
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) {
      symbol = checker.getAliasedSymbol(symbol);
    }
    return symbol?.valueDeclaration;
  }
  const inFile = (d: ts.Declaration, path: string) =>
    d.getSourceFile().fileName.replaceAll("\\", "/").endsWith(`/${path}`);

  /** The function a name stands for, when it's one of HQ's own. */
  function functionBehind(d: ts.Declaration | undefined): ts.Node | undefined {
    if (!d || d.getSourceFile().fileName.includes("/node_modules/")) return;
    if (ts.isFunctionDeclaration(d) || ts.isMethodDeclaration(d)) return d.body;
    if (!ts.isVariableDeclaration(d) || !d.initializer) return;
    const value = d.initializer;
    return ts.isArrowFunction(value) || ts.isFunctionExpression(value)
      ? value.body
      : undefined;
  }

  /** The table a call writes, if it's a write to one of the schema's. */
  function tableWritten(call: ts.CallExpression): string | undefined {
    const { expression, arguments: args } = call;
    if (!ts.isPropertyAccessExpression(expression)) return;
    const verb = expression.name.text;
    if (!WRITES.has(verb) || !args[0]) return;
    const table = declarationOf(args[0]);
    if (!table || !ts.isVariableDeclaration(table) || !inFile(table, SCHEMA)) {
      return;
    }
    const name = table.name.getText();
    const only = columns[name];
    if (!only || verb === "delete") return name;
    // The columns are in the `.set({ … })` or `.values({ … })` that follows.
    const next = call.parent;
    const values =
      ts.isPropertyAccessExpression(next) && ts.isCallExpression(next.parent)
        ? next.parent.arguments[0]
        : undefined;
    const set = values && checker.getTypeAtLocation(values);
    return set && only.some((c) => set.getProperty(c)) ? name : undefined;
  }

  function writes(start: ts.Node): string[] {
    const tables = new Set<string>();
    const seen = new Set<ts.Node>();
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node)) {
        const table = tableWritten(node);
        if (table) tables.add(table);
      }
      if (ts.isIdentifier(node)) {
        const body = functionBehind(declarationOf(node));
        if (body && !seen.has(body)) {
          seen.add(body);
          visit(body);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(start);
    return [...tables].sort();
  }

  /** The words of the comment just above a property. */
  function commentBefore(node: ts.Node): string {
    const text = node.getSourceFile().text;
    return (ts.getLeadingCommentRanges(text, node.getFullStart()) ?? [])
      .map((c) => text.slice(c.pos, c.end))
      .join(" ")
      .replace(/\/\/|\/\*+|\*+\/|\n\s*\*/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  const found: ActionWrites[] = [];
  for (const file of files) {
    const look = (node: ts.Node): void => {
      if (
        ts.isCallExpression(node) &&
        node.expression.getText() === "defineAction" &&
        node.arguments[0] &&
        ts.isObjectLiteralExpression(node.arguments[0])
      ) {
        const property = (name: string) =>
          (node.arguments[0] as ts.ObjectLiteralExpression).properties.find(
            (p) => p.name?.getText() === name,
          );
        const name = property("name");
        const run = property("run");
        const rule = property("permissionGiversCheck");
        const off =
          rule &&
          ts.isPropertyAssignment(rule) &&
          rule.initializer.kind === ts.SyntaxKind.FalseKeyword;
        found.push({
          name:
            name && ts.isPropertyAssignment(name)
              ? name.initializer.getText().slice(1, -1)
              : file,
          tables: run ? writes(run) : [],
          checked: rule !== undefined && !off,
          ...(off && { unchecked: commentBefore(rule) }),
        });
      }
      ts.forEachChild(node, look);
    };
    look(program.getSourceFile(file)!);
  }
  return found;
}
