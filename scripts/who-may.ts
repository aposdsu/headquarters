// Builds the table of who may do what in HQ: every action, read, Server Action
// and route, read from the source, so it can't say one thing while the code does
// another. What the code can't say (only the event's chairs, only the member it
// was sent to) has a line in tests/who-may/areas/, with the people it's tested as.
//
// Usage:
//   pnpm who-may                  build the table
//   pnpm who-may --check          fail if it's out of date or something has no line
//   ... --root <dir>              work on another copy of the tree

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

export const TABLE = "tests/who-may/who-may-do-what.md";
const AREAS = "tests/who-may/areas";

/** Something that can be asked for, and what its code says about who may. */
export type Asked = {
  /** `groups.renameGroup`, `GET /api/search` or `/events/actions.freeTime`. */
  key: string;
  kind: "action" | "read" | "system" | "server-action" | "route";
  /** Its file, from the root, and the name it has there. */
  file: string;
  name: string;
  exported: boolean;
  permission: string | null;
  /** The member the input is about doesn't need the permission. */
  orOwnRecord: boolean;
  /** Its own work can refuse someone who has the permission. */
  refusesInWork: boolean;
  /** For a Server Action, the system admin's actions it runs. */
  runs: string[];
};

const KINDS: Record<string, "action" | "read" | "system"> = {
  defineAction: "action",
  defineRead: "read",
  defineSystemAction: "system",
};
const METHOD = /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/;

/** A name at the top of a file, and the code it stands for. */
type Top = { node: ts.Node; file: string; exported: boolean };
type File = {
  tops: Map<string, Top>;
  imports: Map<string, { from: string; name: string }>;
  serverActions: boolean;
  /** What `export { … }` sends out of it. */
  sentOut: string[];
  /** Its functions that are Server Actions by their own "use server". */
  inline: { name: string; node: ts.Node }[];
};

const saysUseServer = (s: ts.Statement | undefined) =>
  s !== undefined &&
  ts.isExpressionStatement(s) &&
  ts.isStringLiteral(s.expression) &&
  s.expression.text === "use server";

function inlineActions(source: ts.SourceFile): File["inline"] {
  const found: File["inline"] = [];
  const look = (n: ts.Node): void => {
    if (
      ts.isFunctionLike(n) &&
      "body" in n &&
      n.body &&
      ts.isBlock(n.body as ts.Node) &&
      saysUseServer((n.body as ts.Block).statements[0])
    ) {
      const holder = n.name ? n : (n.parent as ts.NamedDeclaration);
      found.push({ name: holder.name?.getText() ?? "inline", node: n });
    }
    ts.forEachChild(n, look);
  };
  look(source);
  return found;
}

const slashes = (path: string) => path.replaceAll("\\", "/");

function filesIn(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(
      (e) =>
        e.isFile() && /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name),
    )
    .map((e) => join(e.parentPath, e.name))
    .sort();
}

function readSource(root: string) {
  const read = new Map<string, File>();

  function pathOf(from: string, specifier: string): string | null {
    const base = specifier.startsWith("@/")
      ? join(root, specifier.slice(2))
      : specifier.startsWith(".")
        ? resolve(dirname(from), specifier)
        : null;
    if (!base) return null;
    const tries = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")];
    return tries.find((f) => /\.tsx?$/.test(f) && existsSync(f)) ?? null;
  }

  function open(file: string): File {
    const before = read.get(file);
    if (before) return before;
    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    const tops = new Map<string, Top>();
    const imports: File["imports"] = new Map();
    const serverActions = saysUseServer(source.statements[0]);
    const sentOut: string[] = [];
    const inline = inlineActions(source);
    const opened = { tops, imports, serverActions, sentOut, inline };
    read.set(file, opened);
    const add = (name: ts.BindingName, node: ts.Node, exported: boolean) => {
      if (ts.isIdentifier(name)) tops.set(name.text, { node, file, exported });
      else
        for (const e of name.elements)
          if (!ts.isOmittedExpression(e)) add(e.name, node, exported);
    };
    for (const s of source.statements) {
      const exported =
        ts.canHaveModifiers(s) &&
        !!ts
          .getModifiers(s)
          ?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      if (ts.isVariableStatement(s)) {
        for (const d of s.declarationList.declarations)
          add(d.name, d, exported);
      } else if (
        (ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) &&
        s.name
      ) {
        add(s.name, s, exported);
      } else if (ts.isImportDeclaration(s) || ts.isExportDeclaration(s)) {
        const to = s.moduleSpecifier;
        const from = !to
          ? file
          : ts.isStringLiteral(to) && pathOf(file, to.text);
        const names = ts.isImportDeclaration(s)
          ? s.importClause?.namedBindings
          : s.exportClause;
        if (!from || !names) continue;
        if (ts.isNamedImports(names) || ts.isNamedExports(names)) {
          for (const e of names.elements) {
            const name = (e.propertyName ?? e.name).text;
            if (ts.isExportDeclaration(s)) sentOut.push(e.name.text);
            // `export { GET }` names what's already here.
            if (from !== file || name !== e.name.text)
              imports.set(e.name.text, { from, name });
          }
        } else imports.set(names.name.text, { from, name: "*" });
      }
    }
    return opened;
  }

  function find(file: string, name: string): Top | null {
    const { tops, imports } = open(file);
    const to = imports.get(name);
    return tops.get(name) ?? (to ? find(to.from, to.name) : null);
  }

  const uses = new Map<ts.Node, Top[]>();
  /** What a piece of code names from the top of its own file or another's. */
  function usedBy({ node, file }: Pick<Top, "node" | "file">): Top[] {
    const before = uses.get(node);
    if (before) return before;
    const found = new Set<Top>();
    const look = (n: ts.Node): void => {
      if (ts.isTypeNode(n)) return;
      if (ts.isIdentifier(n)) {
        const { parent } = n;
        const member =
          ts.isPropertyAccessExpression(parent) && parent.name === n;
        // `dues.setDues`, for a whole file imported under one name.
        const whole =
          member && ts.isIdentifier(parent.expression)
            ? open(file).imports.get(parent.expression.text)
            : undefined;
        const top =
          whole?.name === "*"
            ? find(whole.from, n.text)
            : member
              ? null
              : find(file, n.text);
        if (top && top.node !== node) found.add(top);
      }
      ts.forEachChild(n, look);
    };
    look(node);
    const list = [...found];
    uses.set(node, list);
    return list;
  }

  return { open, find, usedBy };
}

/** The `defineAction({ … })` in a piece of code, if it makes one. */
function definition(node: ts.Node) {
  let found: { kind: Asked["kind"]; spec: ts.ObjectLiteralExpression } | null =
    null;
  const look = (n: ts.Node): void => {
    if (found) return;
    if (ts.isCallExpression(n)) {
      const kind = KINDS[n.expression.getText()];
      const spec = n.arguments[0];
      if (kind && spec && ts.isObjectLiteralExpression(spec)) {
        found = { kind, spec };
        return;
      }
    }
    ts.forEachChild(n, look);
  };
  look(node);
  return found as {
    kind: Asked["kind"];
    spec: ts.ObjectLiteralExpression;
  } | null;
}

const refusesHere = (node: ts.Node) => /new Forbidden\(/.test(node.getText());

/** Everything in the app that someone can ask for, read from its source. */
export function everythingAsked(root: string): Asked[] {
  const source = readSource(root);
  const asked: Asked[] = [];
  const pathOf = (file: string) => slashes(relative(root, file));
  /** A file's area: its name, or its folder's name under server/actions. */
  const areaOf = (file: string) =>
    (/^server\/actions\/[^/]+\//.test(pathOf(file))
      ? basename(dirname(file))
      : basename(file)
    ).replace(/\.tsx?$/, "");

  /** The value behind a constant, past `as const` and the like. */
  function valueOf(
    file: string,
    value: ts.Expression,
  ): [string, ts.Expression] {
    while (ts.isAsExpression(value) || ts.isSatisfiesExpression(value))
      value = value.expression;
    const top = ts.isIdentifier(value) && source.find(file, value.text);
    return top && ts.isVariableDeclaration(top.node) && top.node.initializer
      ? valueOf(top.file, top.node.initializer)
      : [file, value];
  }

  /** A property's value, set on the object itself or spread into it. */
  function property(
    file: string,
    object: ts.ObjectLiteralExpression,
    name: string,
  ): ts.Expression | null {
    let found: ts.Expression | null = null;
    for (const p of object.properties) {
      if (ts.isSpreadAssignment(p)) {
        const [from, value] = valueOf(file, p.expression);
        if (ts.isObjectLiteralExpression(value))
          found = property(from, value, name) ?? found;
      } else if (ts.isPropertyAssignment(p) && p.name.getText() === name) {
        found = valueOf(file, p.initializer)[1];
      }
    }
    return found;
  }

  const defined = new Map<Top, { key: string; kind: Asked["kind"] }>();
  const stops = (top: Top) =>
    definition(top.node) !== null ||
    pathOf(top.file) === "server/actions/define.ts";
  /** Everything code gets to through what it uses, as far as the next action. */
  function reach(start: Top): Set<Top> {
    const seen = new Set<Top>([start]);
    for (const top of seen) {
      if (top !== start && stops(top)) continue;
      for (const used of source.usedBy(top)) seen.add(used);
    }
    seen.delete(start);
    return seen;
  }

  for (const file of filesIn(join(root, "server"))) {
    if (
      !/\bdefine(Action|Read|SystemAction)\(/.test(readFileSync(file, "utf8"))
    )
      continue;
    if (pathOf(file) === "server/actions/define.ts") continue;
    for (const [name, top] of source.open(file).tops) {
      const made = definition(top.node);
      if (!made) continue;
      const area = areaOf(file);
      const value =
        made.kind === "system" ? null : property(file, made.spec, "permission");
      const permission = value && ts.isStringLiteral(value) ? value.text : null;
      if (made.kind !== "system" && !permission)
        throw new Error(
          `${pathOf(file)}: write ${name}'s permission as a name from the permissions list, or a constant holding one, so the table can say it.`,
        );
      const key = `${area}.${name}`;
      defined.set(top, { key, kind: made.kind });
      asked.push({
        key,
        kind: made.kind,
        file: pathOf(file),
        name,
        exported: top.exported,
        permission,
        orOwnRecord: property(file, made.spec, "orOwnRecord") !== null,
        refusesInWork:
          refusesHere(top.node) ||
          [...reach(top)].some((t) => !stops(t) && refusesHere(t.node)),
        runs: [],
      });
    }
  }

  const app = join(root, "app");
  for (const file of [app, join(root, "components")].flatMap(filesIn)) {
    const from = file.startsWith(app) ? app : root;
    const route = `/${slashes(relative(from, dirname(file)))}`
      .replace(/\/\([^/]+\)/g, "")
      .replace(/^$/, "/");
    const inFile = `${route === "/" ? "" : route}/${basename(file).replace(/\.tsx?$/, "")}`;
    const isRoute = /^route\.tsx?$/.test(basename(file));
    const { tops, serverActions, sentOut, inline } = source.open(file);
    const row = {
      file: pathOf(file),
      exported: true,
      permission: null,
      orOwnRecord: false,
      refusesInWork: false,
    };
    if (!serverActions)
      for (const { name } of inline)
        asked.push({
          ...row,
          key: `${inFile}.${name}`,
          kind: "server-action",
          name,
          exported: false,
          runs: [],
        });
    if (!isRoute && !serverActions) continue;
    const out = [...tops].filter(([, t]) => t.exported).map(([name]) => name);
    for (const name of new Set([...out, ...sentOut])) {
      const top = source.find(file, name);
      if (!top || (isRoute && !METHOD.test(name))) continue;
      // One that passes on to a member's action has that action's row. The
      // system admin's actions check nobody, so whatever runs one has its own.
      const actions = isRoute
        ? []
        : [...reach(top)].flatMap((t) => defined.get(t) ?? []);
      const runs = actions.filter((a) => a.kind === "system").map((a) => a.key);
      if (actions.length > 0 && runs.length === 0) continue;
      asked.push({
        ...row,
        key: isRoute ? `${name} ${route}` : `${inFile}.${name}`,
        kind: isRoute ? "route" : "server-action",
        name,
        runs,
      });
    }
  }
  return asked.sort((a, b) => (a.key < b.key ? -1 : 1));
}

/** What an area's file says about one of them; the tests read the rest of it. */
export type Who = { who?: string };

export async function readLines(root: string): Promise<Map<string, Who>> {
  const lines = new Map<string, Who>();
  for (const file of filesIn(join(root, AREAS))) {
    const { default: area } = (await import(pathToFileURL(file).href)) as {
      default: Record<string, Who>;
    };
    for (const [key, line] of Object.entries(area)) {
      if (lines.has(key)) throw new Error(`${key} has two lines in ${AREAS}.`);
      lines.set(key, line);
    }
  }
  return lines;
}

const NAMED: Record<string, string> = {
  everyone: "Everyone signed in",
  "no sign-in": "No sign-in",
};

/** Whether the code alone doesn't say who may, so it needs a line. */
export const needsLine = (a: Asked): boolean =>
  a.kind === "route" ||
  a.kind === "server-action" ||
  a.permission === "any-member" ||
  a.refusesInWork;

/** What's wrong with the lines, and the table's text when nothing is. */
export function buildTable(
  asked: readonly Asked[],
  lines: ReadonlyMap<string, Who>,
  labels: ReadonlyMap<string, string>,
): { problems: string[]; text: string } {
  const problems: string[] = [];
  const rows: string[] = [];
  const keys = new Set<string>();
  for (const a of asked) {
    if (keys.has(a.key))
      problems.push(`${a.key} names two things. Rename one, or its file.`);
    keys.add(a.key);
    const line = lines.get(a.key);
    if (!line?.who && needsLine(a)) {
      problems.push(
        `${a.key} (${a.file}) has no line. Say who may do it in ${AREAS}.`,
      );
      continue;
    }
    const said = line?.who && (NAMED[line.who] ?? line.who);
    let who = said ?? "";
    if (a.kind === "system") who = "System admin";
    else if (a.permission && a.permission !== "any-member") {
      const label = labels.get(a.permission);
      if (!label) problems.push(`${a.key}: no permission "${a.permission}".`);
      who = `${a.orOwnRecord ? "The member themself, or " : ""}${label}`;
      if (said) who += `, ${said}`;
    }
    who = who.charAt(0).toUpperCase() + who.slice(1);
    rows.push(`| ${a.key} | ${who.replaceAll("|", "\\|")} |`);
  }
  for (const key of lines.keys())
    if (!keys.has(key))
      problems.push(`${key} has a line in ${AREAS} but isn't in the code.`);
  const text = [
    "# Who may do what",
    "",
    "Built by `pnpm who-may` from the code and from `tests/who-may/areas/`. Don't edit it. Everything here is refused for someone who isn't signed in, except where it says no sign-in or system admin. An admin has every permission.",
    "",
    "| What | Who may do it |",
    "| --- | --- |",
    ...rows,
    "",
  ].join("\n");
  return { problems, text };
}

async function main(args: string[]) {
  const at = args.indexOf("--root");
  const root =
    at === -1
      ? resolve(dirname(fileURLToPath(import.meta.url)), "..")
      : resolve(args[at + 1] ?? ".");
  const { PERMISSIONS } = (await import(
    pathToFileURL(join(root, "server/permissions/list.ts")).href
  )) as { PERMISSIONS: readonly { name: string; label: string }[] };
  const { problems, text } = buildTable(
    everythingAsked(root),
    await readLines(root),
    new Map(PERMISSIONS.map((p) => [p.name, p.label])),
  );
  const path = join(root, TABLE);
  const now = existsSync(path)
    ? readFileSync(path, "utf8").replaceAll("\r\n", "\n")
    : "";
  if (args.includes("--check") && problems.length === 0 && now !== text) {
    const rows = (of: string) =>
      of.split("\n").filter((l) => l.startsWith("| "));
    const [had, has] = [rows(now), rows(text)];
    problems.push(
      `${TABLE} is out of date. Run \`pnpm who-may\` and check these are right:`,
      ...has.filter((r) => !had.includes(r)).map((r) => `  now:  ${r}`),
      ...had.filter((r) => !has.includes(r)).map((r) => `  then: ${r}`),
    );
  }
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  if (!args.includes("--check") && now !== text) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main(process.argv.slice(2));
