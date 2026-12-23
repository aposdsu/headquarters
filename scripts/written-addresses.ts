// Reads the addresses a spec opens or expects out of its code, for
// scripts/change-reach.ts. Constants are filled in, imported ones too. What can't
// be worked out counts as anything at all, so an address is matched too often
// rather than not at all.

import ts from "typescript";

/** An address as its parts, `ANY` where one can't be worked out. */
export type Address = {
  parts: string[];
  /** What comes before it can't be worked out, so it's only how it ends. */
  ending: boolean;
};
export const ANY = "*";

const UNKNOWN = "\0";
/** More ways to read one expression than this is a list, not an address. */
const MOST_READINGS = 40;

type Module = {
  source: ts.SourceFile;
  /** What each constant is set to, wherever in the file it's made. */
  constants: Map<string, ts.Expression[]>;
  /** Where each imported name comes from. */
  imported: Map<string, { from: string; name: string }>;
};

export const parse = (file: string, text: string) =>
  ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    false,
    file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

export function addressReader(
  read: (file: string) => string,
  find: (from: string, name: string) => string[],
) {
  const modules = new Map<string, Module>();
  const open = (file: string): Module => {
    const known = modules.get(file);
    if (known) return known;
    const source = parse(file, read(file));
    const module: Module = {
      source,
      constants: new Map(),
      imported: new Map(),
    };
    modules.set(file, module);
    const add = (name: string, value: ts.Expression) =>
      module.constants.set(name, [
        ...(module.constants.get(name) ?? []),
        value,
      ]);
    const visit = (node: ts.Node) => {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.initializer
      )
        add(node.name.text, node.initializer);
      // `for (const path of ["/a", "/b"])`
      if (
        ts.isForOfStatement(node) &&
        ts.isVariableDeclarationList(node.initializer)
      ) {
        const [each] = node.initializer.declarations;
        if (each && ts.isIdentifier(each.name)) {
          const list = bare(node.expression);
          if (ts.isArrayLiteralExpression(list))
            for (const item of list.elements) add(each.name.text, item);
        }
      }
      if (
        ts.isImportDeclaration(node) &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        const [from] = find(file, node.moduleSpecifier.text);
        const names = node.importClause?.namedBindings;
        if (from && names && ts.isNamedImports(names))
          for (const item of names.elements)
            module.imported.set(item.name.text, {
              from,
              name: (item.propertyName ?? item.name).text,
            });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    return module;
  };

  /** Everything an expression can come to, with what isn't known marked. */
  const readings = (
    node: ts.Expression,
    file: string,
    asked: ReadonlySet<string>,
  ): string[] => {
    node = bare(node);
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
      return [node.text];
    if (ts.isTemplateExpression(node))
      return node.templateSpans.reduce(
        (all, span) =>
          join(all, readings(span.expression, file, asked), span.literal.text),
        [node.head.text],
      );
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.PlusToken
    )
      return join(
        readings(node.left, file, asked),
        readings(node.right, file, asked),
      );
    if (ts.isConditionalExpression(node))
      return [
        ...readings(node.whenTrue, file, asked),
        ...readings(node.whenFalse, file, asked),
      ];
    if (ts.isIdentifier(node)) return named(node.text, file, asked);
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression))
      return named(node.expression.text, file, asked, node.name.text);
    return [UNKNOWN];
  };

  /** What a name, or a property of it, is set to. */
  const named = (
    name: string,
    file: string,
    asked: ReadonlySet<string>,
    property?: string,
  ): string[] => {
    const key = `${file}|${name}|${property ?? ""}`;
    // It's set from itself, or it's a parameter: either way, not known here.
    if (asked.has(key)) return [UNKNOWN];
    const deeper = new Set([...asked, key]);
    const module = open(file);
    const imported = module.imported.get(name);
    if (imported) return named(imported.name, imported.from, deeper, property);
    const set = module.constants.get(name);
    if (!set) return [UNKNOWN];
    const found = set.flatMap((value) => {
      const plain = bare(value);
      if (property === undefined) return readings(plain, file, deeper);
      if (!ts.isObjectLiteralExpression(plain)) return [UNKNOWN];
      const member = plain.properties.find(
        (p) =>
          p.name &&
          (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) &&
          p.name.text === property,
      );
      return member && ts.isPropertyAssignment(member)
        ? readings(member.initializer, file, deeper)
        : [UNKNOWN];
    });
    return found.length > MOST_READINGS ? [UNKNOWN] : found;
  };

  /** Every address written in a file. */
  return (file: string): Address[] => {
    const found = new Map<string, Address>();
    const keep = (text: string) => {
      for (const address of addressesIn(text))
        found.set(JSON.stringify(address), address);
    };
    const visit = (node: ts.Node) => {
      // Home, opened outright: `/` by itself is too common a word anywhere else.
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "goto" &&
        node.arguments[0] &&
        readings(node.arguments[0], file, new Set()).some(
          (text) =>
            /^\0?\/?([?#]|$)/.test(text) && text !== UNKNOWN && text !== "",
        )
      )
        found.set("home", { parts: [], ending: false });
      if (
        ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isTemplateExpression(node) ||
        (ts.isBinaryExpression(node) &&
          node.operatorToken.kind === ts.SyntaxKind.PlusToken)
      )
        for (const text of readings(node, file, new Set())) keep(text);
      // `toHaveURL(/\/events\/new$/)`: where a click leads.
      if (ts.isRegularExpressionLiteral(node))
        for (const [path] of node.text.matchAll(/(?:\\\/(?:[\w-]|\\\.)+)+/g))
          keep(UNKNOWN + path.replaceAll("\\", ""));
      ts.forEachChild(node, visit);
    };
    visit(open(file).source);
    return [...found.values()];
  };
}

/** An expression without the brackets and types around it. */
function bare(node: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node)
  )
    node = node.expression;
  return node;
}

/** Each of these followed by each of those. */
function join(before: string[], after: string[], end = ""): string[] {
  const all = before.flatMap((b) => after.map((a) => b + a + end));
  return all.length > MOST_READINGS
    ? [...new Set(before.map((b) => b + UNKNOWN + end))].slice(0, MOST_READINGS)
    : all;
}

/** The addresses in a piece of text, such as a link's `href` in a selector. */
function addressesIn(text: string): Address[] {
  return [
    // eslint-disable-next-line no-control-regex
    ...text.matchAll(/(^|[^\w./\0-])?(\0?)((?:\/(?:[\w\-.[\]%]|\0)+)+)/g),
  ].flatMap(([, , unknown, path]) => {
    const parts = path!
      .split("/")
      .filter(Boolean)
      .map((part) => (part.includes(UNKNOWN) ? ANY : part));
    const ending = unknown !== "";
    // "…/{anything}" says nothing: a storage key reads like that too.
    return ending && parts.every((part) => part === ANY)
      ? []
      : [{ parts, ending }];
  });
}
