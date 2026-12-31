// The weekly check of the mocks and their example answers against what each
// service publishes about itself. For every request, permission and field HQ
// relies on (scripts/mock-drift/relied-on.json), it reads the service's own
// machine-readable description and reports what is no longer there. A
// difference in something HQ doesn't list is never reported. Services with no
// such description are listed with a time after which their page is due for a
// reread. It only reads public description files: it never calls a service
// with a key.
//
// Usage: node scripts/mock-drift.ts [--manifest file] [--descriptions dir]
//   [--root dir] [--today YYYY-MM-DD] [--existing file] [--out file]
// --descriptions reads <dir>/<service>.json instead of fetching.
// --existing is a JSON array of the titles of tickets that are already open.
// Exits 0 whenever the check ran, even with differences: they are in the
// report. It exits 1 only when it can't run at all.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { parse } from "yaml";

// A service's description has whatever shape that service publishes.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

export type Reliance = {
  what: string;
  method?: string;
  path?: string;
  scopes?: string[];
  sends?: string[];
  reads?: string[];
  /** Statuses HQ handles, for descriptions that list errors. */
  errors?: string[];
  example?: string;
  exampleAt?: string;
};
export type Kind = "discovery" | "openapi" | "botocore" | "fields";
export type Service = {
  name: string;
  page: string;
  description: { url: string; kind: Kind };
  relies: Reliance[];
};
export type Manifest = {
  services: Service[];
  rereads: { name: string; page: string; everyDays: number }[];
};
export type Report = {
  findings: { service: string; page: string; what: string }[];
  rereads: {
    service: string;
    page: string;
    lastChecked: string | null;
    dueSince: string;
  }[];
  unreachable: { service: string; page: string }[];
  tickets: { title: string; body: string }[];
};

const strip = (p: string) => p.replace(/^\/+/, "");

function deref(doc: Json, node: Json, kind: Kind): Json {
  let seen = 0;
  while (node && typeof node === "object" && node.$ref && seen++ < 20) {
    const ref: string = node.$ref;
    if (ref.startsWith("#/")) {
      node = ref
        .slice(2)
        .split("/")
        .reduce(
          (at: Json, part) =>
            at?.[part.replaceAll("~1", "/").replaceAll("~0", "~")],
          doc,
        );
    } else if (kind === "discovery") {
      node = doc.schemas?.[ref];
    } else {
      return undefined;
    }
  }
  return node;
}

/** The named fields a schema holds, through arrays and combinations of schemas. */
function fieldsOf(doc: Json, schema: Json, kind: Kind, depth = 0): Json {
  const out: Record<string, Json> = {};
  const node = deref(doc, schema, kind);
  if (!node || typeof node !== "object" || depth > 8) return out;
  Object.assign(out, node.properties ?? {});
  if (node.items)
    Object.assign(out, fieldsOf(doc, node.items, kind, depth + 1));
  for (const key of ["allOf", "oneOf", "anyOf"] as const)
    for (const part of node[key] ?? [])
      Object.assign(out, fieldsOf(doc, part, kind, depth + 1));
  return out;
}

function openEnded(doc: Json, schema: Json, kind: Kind): boolean {
  const node = deref(doc, schema, kind);
  return Boolean(node && node.additionalProperties);
}

/** Whether a dotted name is a field of the schema. Free-form maps accept any. */
function hasField(doc: Json, schema: Json, dotted: string, kind: Kind) {
  let at = schema;
  for (const part of dotted.split(".")) {
    if (openEnded(doc, at, kind)) return true;
    const next = fieldsOf(doc, at, kind)[part];
    if (next === undefined) return false;
    at = next;
  }
  return true;
}

type Found = {
  scopes: string[] | null;
  sends: (name: string) => boolean;
  /** Whether the answer has this field; true when the description is silent. */
  reads: (name: string) => boolean;
  /** Whether the description lists this status; null when it lists none. */
  hasError: ((status: string) => boolean) | null;
};

function* discoveryMethods(node: Json): Generator<Json> {
  for (const method of Object.values<Json>(node?.methods ?? {})) yield method;
  for (const resource of Object.values<Json>(node?.resources ?? {}))
    yield* discoveryMethods(resource);
}

function findRequest(
  doc: Json,
  kind: Kind,
  method: string,
  at: string,
): Found | null {
  const verb = method.toUpperCase();
  if (kind === "discovery") {
    for (const m of discoveryMethods(doc)) {
      const uploads = Object.values<Json>(m.mediaUpload?.protocols ?? {}).map(
        (p) => strip(p.path ?? ""),
      );
      const ok =
        m.httpMethod === verb &&
        (strip(m.path ?? "") === strip(at) ||
          strip(m.flatPath ?? "") === strip(at) ||
          uploads.includes(strip(at)));
      if (!ok) continue;
      const body = m.request?.$ref
        ? fieldsOf(doc, { $ref: m.request.$ref }, kind)
        : {};
      const response = m.response?.$ref ? { $ref: m.response.$ref } : null;
      return {
        scopes: m.scopes ?? [],
        sends: (name) =>
          name in (m.parameters ?? {}) ||
          name in (doc.parameters ?? {}) ||
          name in body,
        reads: (name) => !response || hasField(doc, response, name, kind),
        hasError: null,
      };
    }
    return null;
  }
  if (kind === "openapi") {
    const item = doc.paths?.[at] ?? doc.paths?.[`/${strip(at)}`];
    const op = item?.[method.toLowerCase()];
    if (!op) return null;
    const params = [...(item.parameters ?? []), ...(op.parameters ?? [])].map(
      (p: Json) => deref(doc, p, kind)?.name,
    );
    const requestSchema = Object.entries<Json>(
      deref(doc, op.requestBody, kind)?.content ?? {},
    ).find(([type]) => type.includes("json"))?.[1]?.schema;
    const body = requestSchema ? fieldsOf(doc, requestSchema, kind) : {};
    const ok = Object.entries<Json>(op.responses ?? {}).find(([code]) =>
      /^2/.test(code),
    )?.[1];
    const response = Object.entries<Json>(
      deref(doc, ok, kind)?.content ?? {},
    ).find(([type]) => type.includes("json"))?.[1]?.schema;
    return {
      scopes: null,
      sends: (name) => params.includes(name) || name in body,
      reads: (name) => !response || hasField(doc, response, name, kind),
      hasError: (status) =>
        status in (op.responses ?? {}) || "default" in (op.responses ?? {}),
    };
  }
  for (const op of Object.values<Json>(doc.operations ?? {})) {
    if (op.http?.method !== verb || op.http?.requestUri !== at) continue;
    const members = (shape?: { shape: string }) =>
      (shape && doc.shapes?.[shape.shape]?.members) ?? {};
    const input = members(op.input);
    const output = members(op.output);
    return {
      scopes: null,
      sends: (name) => name in input,
      reads: (name) => hasMember(doc, output, name.split(".")),
      // Named errors, such as NoSuchKey, not statuses.
      hasError: (name) =>
        (op.errors ?? []).some((e: { shape: string }) => e.shape === name),
    };
  }
  return null;
}

/** Whether a dotted name is a member of a botocore structure, through lists. Maps accept any name. */
function hasMember(doc: Json, members: Json, parts: string[]): boolean {
  const next = members?.[parts[0]];
  if (next === undefined) return false;
  if (parts.length === 1) return true;
  let shape = doc.shapes?.[next.shape];
  while (shape?.type === "list") shape = doc.shapes?.[shape.member?.shape];
  if (shape?.type === "map") return true;
  return hasMember(doc, shape?.members, parts.slice(1));
}

/** Every key of an example as a dotted name, objects inside lists included. */
function keyPaths(value: Json, prefix = ""): string[] {
  if (Array.isArray(value))
    return [...new Set(value.flatMap((item) => keyPaths(item, prefix)))];
  if (!value || typeof value !== "object") return [];
  return Object.entries<Json>(value).flatMap(([key, child]) => {
    const name = prefix ? `${prefix}.${key}` : key;
    return [name, ...keyPaths(child, name)];
  });
}

function checkService(service: Service, doc: Json, root: string): string[] {
  const { kind } = service.description;
  const found: string[] = [];
  for (const need of service.relies) {
    const label = need.method
      ? `${need.method} ${need.path}`
      : (need.path ?? need.what);
    if (kind === "fields") {
      for (const name of need.reads ?? [])
        if (!(name in doc))
          found.push(`no longer lists \`${name}\` (${need.what})`);
      continue;
    }
    const request = findRequest(doc, kind, need.method ?? "", need.path ?? "");
    if (!request) {
      found.push(`no longer lists the request \`${label}\` (${need.what})`);
      continue;
    }
    for (const scope of need.scopes ?? [])
      if (request.scopes && !request.scopes.includes(scope))
        found.push(
          `\`${label}\` no longer accepts the permission \`${scope}\` (${need.what})`,
        );
    for (const name of need.sends ?? [])
      if (!request.sends(name))
        found.push(`\`${label}\` no longer takes \`${name}\` (${need.what})`);
    for (const name of need.reads ?? [])
      if (!request.reads(name))
        found.push(
          `the answer to \`${label}\` no longer has \`${name}\` (${need.what})`,
        );
    for (const status of need.errors ?? [])
      if (request.hasError && !request.hasError(status))
        found.push(
          `the description of \`${label}\` no longer lists the error ${status} (${need.what})`,
        );
    if (need.example) {
      let example: Json = JSON.parse(
        readFileSync(path.join(root, need.example), "utf8"),
      );
      for (const part of need.exampleAt?.split(".").filter(Boolean) ?? [])
        example = example?.[part];
      for (const key of keyPaths(example))
        if (!request.reads(key))
          found.push(
            `the example \`${need.example}\` has \`${key}\`, which the answer to \`${label}\` no longer has`,
          );
    }
  }
  return found;
}

const DAY = 24 * 60 * 60 * 1000;

function addDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);
}

export function check(
  manifest: Manifest,
  options: {
    descriptions: (service: Service) => Json | null;
    root: string;
    today: string;
    existing?: string[];
  },
): Report {
  const report: Report = {
    findings: [],
    rereads: [],
    unreachable: [],
    tickets: [],
  };
  for (const service of manifest.services) {
    const doc = options.descriptions(service);
    if (!doc) {
      report.unreachable.push({ service: service.name, page: service.page });
      continue;
    }
    for (const what of checkService(service, doc, options.root))
      report.findings.push({ service: service.name, page: service.page, what });
  }
  for (const item of manifest.rereads ?? []) {
    const page = path.join(options.root, item.page);
    const text = existsSync(page) ? readFileSync(page, "utf8") : "";
    const last = /\*\*Last checked:\*\*\s*(\d{4}-\d{2}-\d{2})/.exec(text)?.[1];
    const due = last ? addDays(last, item.everyDays) : options.today;
    if (!last || due < options.today)
      report.rereads.push({
        service: item.name,
        page: item.page,
        lastChecked: last ?? null,
        dueSince: due,
      });
  }
  const open = new Set(options.existing ?? []);
  const tickets = [
    ...report.findings.map((f) => ({
      title: `Mock check: ${f.service} ${f.what}`.slice(0, 250),
      body: `The weekly check of our mocks against what ${f.service} publishes found a difference.\n\n- **Service:** ${f.service}\n- **Page:** \`${f.page}\`\n- **What changed:** ${f.service} ${f.what}\n\nChange the mock, its example answers and the page together, then update "Last checked" on the page.`,
    })),
    ...report.rereads.map((r) => ({
      title: `Mock check: reread the ${r.service} pages`,
      body: `${r.service} publishes no machine-readable description, so nothing can be compared by itself. Its page is due for a reread.\n\n- **Service:** ${r.service}\n- **Page:** \`${r.page}\`\n- **Last checked:** ${r.lastChecked ?? "never"}\n- **Due since:** ${r.dueSince}\n\nRead each source on the page again, fix what changed, and update "Last checked".`,
    })),
  ];
  report.tickets = tickets.filter((t) => !open.has(t.title));
  return report;
}

async function fetchOnce(url: string): Promise<Json | null> {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(120_000),
      headers: { "user-agent": "mock-drift-check" },
    });
    if (!response.ok) return null;
    const text = await response.text();
    try {
      return JSON.parse(text);
    } catch {
      return parse(text);
    }
  } catch {
    return null;
  }
}

/** Three tries, since a host that answers 503 once is usually fine a moment later. */
async function fetchDescription(url: string): Promise<Json | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const doc = await fetchOnce(url);
    if (doc && typeof doc === "object") return doc;
    if (attempt < 2)
      await new Promise((done) => setTimeout(done, 5_000 * (attempt + 1)));
  }
  return null;
}

function readDescription(dir: string, name: string): Json | null {
  const file = path.join(dir, `${name}.json`);
  if (!existsSync(file)) return null;
  try {
    const doc = parse(readFileSync(file, "utf8"));
    return doc && typeof doc === "object" ? doc : null;
  } catch {
    return null;
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      manifest: {
        type: "string",
        default: "scripts/mock-drift/relied-on.json",
      },
      descriptions: { type: "string" },
      root: { type: "string", default: "." },
      today: { type: "string" },
      existing: { type: "string" },
      out: { type: "string", default: "mock-drift-report.json" },
    },
  });
  const manifest: Manifest = JSON.parse(readFileSync(values.manifest, "utf8"));
  const loaded = new Map<string, Json | null>();
  for (const service of manifest.services)
    loaded.set(
      service.name,
      values.descriptions
        ? readDescription(values.descriptions, service.name)
        : await fetchDescription(service.description.url),
    );
  const report = check(manifest, {
    descriptions: (service) => loaded.get(service.name) ?? null,
    root: values.root,
    today: values.today ?? new Date().toISOString().slice(0, 10),
    existing: values.existing
      ? JSON.parse(readFileSync(values.existing, "utf8"))
      : [],
  });
  writeFileSync(values.out, `${JSON.stringify(report, null, 2)}\n`);
  for (const f of report.findings) console.log(`${f.service}: ${f.what}`);
  for (const r of report.rereads)
    console.log(`${r.service}: page due for a reread since ${r.dueSince}`);
  for (const u of report.unreachable)
    console.log(`${u.service}: its description couldn't be read`);
  if (!report.findings.length && !report.rereads.length)
    console.log("Nothing the app relies on has changed.");
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
