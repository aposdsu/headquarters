import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { parse } from "yaml";

// The weekly check of what HQ relies on against what each service
// publishes. Run offline: descriptions come from a folder, never the network.

const folders: string[] = [];
afterEach(() => {
  for (const f of folders.splice(0))
    rmSync(f, { recursive: true, force: true });
});

type Report = {
  findings: { service: string; page: string; what: string }[];
  rereads: {
    service: string;
    page: string;
    lastChecked: string;
    dueSince: string;
  }[];
  unreachable: { service: string; page: string }[];
  tickets: { title: string; body: string }[];
};

const discovery = {
  resources: {
    users: {
      resources: {
        messages: {
          methods: {
            list: {
              httpMethod: "GET",
              path: "users/{userId}/messages",
              scopes: ["https://mail.example/readonly"],
              parameters: { maxResults: {}, q: {}, userId: {} },
              response: { $ref: "ListResponse" },
            },
            trash: {
              httpMethod: "POST",
              path: "users/{userId}/messages/{id}/trash",
              scopes: ["https://mail.example/modify"],
              parameters: { id: {}, userId: {} },
            },
          },
        },
      },
    },
  },
  schemas: {
    ListResponse: {
      type: "object",
      properties: {
        messages: { type: "array", items: { $ref: "Message" } },
        nextPageToken: { type: "string" },
        extraUnused: { type: "string" },
      },
    },
    Message: { type: "object", properties: { id: {}, threadId: {} } },
  },
};

const openapiYaml = `openapi: 3.0.0
paths:
  /repos/{owner}/{repo}/issues:
    post:
      parameters:
        - name: owner
          in: path
        - name: repo
          in: path
      requestBody:
        content:
          application/json:
            schema:
              type: object
              properties:
                title: {type: string}
                body: {type: string}
                legacyUnused: {type: string}
      responses:
        "201":
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/Issue"
components:
  schemas:
    Issue:
      type: object
      properties:
        number: {type: integer}
        html_url: {type: string}
`;

const gmailRelies = {
  what: "list messages",
  method: "GET",
  path: "users/{userId}/messages",
  scopes: ["https://mail.example/readonly"],
  sends: ["maxResults", "q"],
  reads: ["messages", "nextPageToken"],
};

const githubRelies = {
  what: "open an issue",
  method: "POST",
  path: "/repos/{owner}/{repo}/issues",
  sends: ["title", "body"],
  reads: ["number", "html_url"],
};

function manifestFor(relies: object[], extra: object = {}) {
  return {
    services: [
      {
        name: "gmail",
        page: "docs/services/gmail.md",
        description: { url: "https://example.test/gmail", kind: "discovery" },
        relies: [relies[0]],
      },
      ...(relies[1]
        ? [
            {
              name: "github",
              page: "docs/services/github.md",
              description: { url: "https://example.test/gh", kind: "openapi" },
              relies: [relies[1]],
            },
          ]
        : []),
    ],
    rereads: [],
    ...extra,
  };
}

function run(opts: {
  manifest: unknown;
  descriptions?: Record<string, unknown>; // name -> object (JSON) or string (raw)
  files?: Record<string, string>;
  today?: string;
  existing?: string[];
}) {
  const root = mkdtempSync(join(tmpdir(), "mock-drift-"));
  folders.push(root);
  const write = (p: string, text: string) => {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), text);
  };
  write("docs/services/gmail.md", "# Gmail\n");
  write("docs/services/github.md", "# GitHub\n");
  for (const [p, t] of Object.entries(opts.files ?? {})) write(p, t);
  write(
    "manifest.json",
    typeof opts.manifest === "string"
      ? opts.manifest
      : JSON.stringify(opts.manifest),
  );
  for (const [name, d] of Object.entries(opts.descriptions ?? {}))
    write(
      `descriptions/${name}.json`,
      typeof d === "string" ? d : JSON.stringify(d),
    );
  const args = [
    "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
    join(process.cwd(), "scripts/mock-drift.ts"),
    "--manifest",
    join(root, "manifest.json"),
    "--descriptions",
    join(root, "descriptions"),
    "--root",
    root,
    "--today",
    opts.today ?? "2026-12-24",
    "--out",
    join(root, "report.json"),
  ];
  if (opts.existing) {
    write("existing.json", JSON.stringify(opts.existing));
    args.push("--existing", join(root, "existing.json"));
  }
  const r = spawnSync("node", args, { encoding: "utf8", cwd: root });
  const reportPath = join(root, "report.json");
  const report: Report | null = existsSync(reportPath)
    ? JSON.parse(readFileSync(reportPath, "utf8"))
    : null;
  return { status: r.status, output: r.stdout + r.stderr, report };
}

const same = { gmail: discovery, github: openapiYaml };

test("Confirm every request, field and scope HQ relies on is compared with the published description", () => {
  const clean = run({
    manifest: manifestFor([gmailRelies, githubRelies]),
    descriptions: same,
  });
  expect(clean.status, clean.output).toBe(0);
  expect(clean.report?.findings).toEqual([]);
  expect(clean.report?.tickets).toEqual([]);

  const broken = run({
    manifest: manifestFor([
      {
        ...gmailRelies,
        scopes: ["https://mail.example/gone"],
        sends: ["maxResults", "renamedParam"],
        reads: ["messages", "renamedField"],
      },
      { ...githubRelies, path: "/repos/{owner}/{repo}/tickets" },
    ]),
    descriptions: same,
  });
  const what = (s: string) =>
    broken
      .report!.findings.filter((f) => f.service === s)
      .map((f) => f.what)
      .join("\n");
  expect(what("gmail")).toContain("https://mail.example/gone");
  expect(what("gmail")).toContain("renamedParam");
  expect(what("gmail")).toContain("renamedField");
  expect(what("github")).toContain("/repos/{owner}/{repo}/tickets");
});

test("Confirm a field missing from an OpenAPI YAML description and from the other kinds is found", () => {
  const { report } = run({
    manifest: {
      services: [
        {
          name: "github",
          page: "docs/services/github.md",
          description: { url: "https://x.test/a", kind: "openapi" },
          relies: [
            {
              ...githubRelies,
              sends: ["title", "gone_in_yaml"],
              reads: ["number"],
            },
          ],
        },
        {
          name: "r2",
          page: "docs/services/gmail.md",
          description: { url: "https://x.test/b", kind: "botocore" },
          relies: [
            {
              what: "put",
              method: "PUT",
              path: "/{Bucket}/{Key+}",
              sends: ["Bucket", "Key", "NotAMember"],
              reads: ["ETag"],
            },
          ],
        },
        {
          name: "neon",
          page: "docs/services/github.md",
          description: { url: "https://x.test/c", kind: "fields" },
          relies: [{ what: "fields", reads: ["id", "vanished"] }],
        },
      ],
      rereads: [],
    },
    descriptions: {
      github: openapiYaml,
      r2: {
        operations: {
          PutObject: {
            http: { method: "PUT", requestUri: "/{Bucket}/{Key+}" },
            input: { shape: "PutIn" },
            output: { shape: "PutOut" },
          },
        },
        shapes: {
          PutIn: { members: { Bucket: {}, Key: {}, Body: {} } },
          PutOut: { members: { ETag: {} } },
        },
      },
      neon: { id: 1, name: "x" },
    },
  });
  const all = report!.findings.map((f) => `${f.service}: ${f.what}`).join("\n");
  expect(all).toContain("github: ");
  expect(all).toContain("gone_in_yaml");
  expect(all).toContain("NotAMember");
  expect(all).toContain("vanished");
  expect(all).not.toMatch(/title|ETag|number/);
});

test("Confirm an example key that is not in the described response is found, at the path inside the example", () => {
  const { report } = run({
    manifest: manifestFor([
      {
        ...gmailRelies,
        example: "tests/examples/list.json",
        exampleAt: "body",
      },
    ]),
    descriptions: same,
    files: {
      "tests/examples/list.json": JSON.stringify({
        body: { messages: [], nextPageToken: "t", madeUpKey: 1 },
      }),
    },
  });
  expect(report!.findings).toHaveLength(1);
  expect(report!.findings[0].what).toContain("madeUpKey");
});

test("Confirm one ticket per difference names the service, the page and what changed", () => {
  const { report } = run({
    manifest: manifestFor([
      { ...gmailRelies, reads: ["messages", "renamedField"] },
      githubRelies,
    ]),
    descriptions: same,
  });
  expect(report!.findings).toHaveLength(1);
  expect(report!.tickets).toHaveLength(1);
  const t = report!.tickets[0];
  expect(t.title).toContain("gmail");
  expect(t.title).toContain("renamedField");
  expect(t.body).toContain("gmail");
  expect(t.body).toContain("docs/services/gmail.md");
  expect(t.body).toContain("renamedField");
});

test("Confirm a difference that is already an open ticket opens no second one", () => {
  const manifest = manifestFor([
    { ...gmailRelies, reads: ["messages", "renamedField"] },
  ]);
  const first = run({ manifest, descriptions: same });
  const again = run({
    manifest,
    descriptions: same,
    existing: [first.report!.tickets[0].title],
  });
  expect(again.report!.findings).toHaveLength(1);
  expect(again.report!.tickets).toEqual([]);
});

test("Confirm a difference in something HQ does not use opens nothing", () => {
  const changed = structuredClone(discovery) as typeof discovery;
  delete (changed.schemas.ListResponse.properties as Record<string, unknown>)
    .extraUnused;
  (
    changed.resources.users.resources.messages.methods as Record<
      string,
      unknown
    >
  ).trash = undefined;
  const yaml = openapiYaml.replace(
    "legacyUnused: {type: string}",
    "brandNew: {type: string}",
  );
  const { status, report } = run({
    manifest: manifestFor([gmailRelies, githubRelies]),
    descriptions: { gmail: changed, github: yaml },
  });
  expect(status).toBe(0);
  expect(report!.findings).toEqual([]);
  expect(report!.tickets).toEqual([]);
});

test("Confirm a found difference or a failed fetch still ends the check with success, so no pull request is held up", () => {
  const found = run({
    manifest: manifestFor([{ ...gmailRelies, reads: ["nope"] }]),
    descriptions: same,
  });
  expect(found.status).toBe(0);
  expect(found.report!.findings.length).toBeGreaterThan(0);

  const flaky = run({
    manifest: manifestFor([gmailRelies, githubRelies]),
    descriptions: { gmail: discovery },
  });
  expect(flaky.status).toBe(0);
  expect(flaky.report!.unreachable).toEqual([
    { service: "github", page: "docs/services/github.md" },
  ]);
  expect(flaky.report!.findings).toEqual([]);
  expect(flaky.report!.tickets).toEqual([]);

  const garbage = run({
    manifest: manifestFor([gmailRelies]),
    descriptions: { gmail: "<html>not json" },
  });
  expect(garbage.status).toBe(0);
  expect(garbage.report!.unreachable.map((u) => u.service)).toEqual(["gmail"]);
  expect(garbage.report!.tickets).toEqual([]);

  const unreadable = run({ manifest: "{ not a manifest", descriptions: same });
  expect(unreadable.status).not.toBe(0);
});

test("Confirm the weekly workflow runs only on a schedule or by hand, and never on a pull request", () => {
  const text = readFileSync(".github/workflows/mock-drift.yml", "utf8");
  expect(text).toMatch(/^\s*schedule:/m);
  expect(text.match(/^\s*-\s*cron:/gm)).toHaveLength(1);
  expect(text).toMatch(/^\s*workflow_dispatch:/m);
  for (const trigger of [
    "pull_request",
    "pull_request_target",
    "push",
    "merge_group",
  ])
    expect(text, trigger).not.toMatch(new RegExp(`^\\s*${trigger}\\s*:`, "m"));
  const secrets = [...text.matchAll(/secrets\.(\w+)/g)].map((m) => m[1]);
  expect(secrets.filter((s) => s !== "GITHUB_TOKEN")).toEqual([]);
  expect(text).toMatch(/issues:\s*write/);
  expect(text).toMatch(/contents:\s*read/);
  const perms = [...text.matchAll(/^\s+(\w[\w-]*):\s*(read|write|none)\s*$/gm)]
    .map((m) => `${m[1]}:${m[2]}`)
    .sort();
  expect(perms).toEqual(["contents:read", "issues:write"]);

  const ci = readFileSync(".github/workflows/ci.yml", "utf8");
  expect(ci).not.toMatch(/mock-drift/);
  expect(ci).not.toMatch(/^\s*schedule:/m);
});

test("Confirm the weekly workflow file is valid YAML and every step's run is a string", () => {
  const doc = parse(
    readFileSync(".github/workflows/mock-drift.yml", "utf8"),
  ) as { jobs: Record<string, { steps: { run?: unknown }[] }> };
  const steps = Object.values(doc.jobs).flatMap((j) => j.steps);
  expect(steps.length).toBeGreaterThan(0);
  for (const step of steps)
    if ("run" in step) expect(typeof step.run).toBe("string");
});

test("Confirm the real list of what HQ relies on names every service and points at pages and examples that exist", () => {
  const manifest = JSON.parse(
    readFileSync("scripts/mock-drift/relied-on.json", "utf8"),
  );
  const names = manifest.services.map((s: { name: string }) => s.name);
  for (const n of [
    "gmail",
    "calendar",
    "drive",
    "github",
    "neon",
    "qstash",
    "r2",
  ])
    expect(names).toContain(n);
  for (const s of manifest.services) {
    expect(s.description.url, s.name).toMatch(/^https:\/\//);
    expect(existsSync(s.page), s.page).toBe(true);
    for (const r of s.relies)
      if (r.example) expect(existsSync(r.example), r.example).toBe(true);
  }
  for (const r of manifest.rereads ?? [])
    expect(existsSync(r.page), r.page).toBe(true);
});

const reread = (lastChecked: string, everyDays: number, today: string) =>
  run({
    manifest: {
      services: [],
      rereads: [{ name: "helper", page: "docs/services/helper.md", everyDays }],
    },
    files: {
      "docs/services/helper.md": `# Helper\n\n- **Last checked:** ${lastChecked}, by hand\n`,
    },
    today,
  });

test("Confirm a service with no description is due for a reread after its set time, and the check says so", () => {
  const due = reread("2026-09-01", 90, "2026-12-24");
  expect(due.status).toBe(0);
  expect(due.report!.rereads).toEqual([
    {
      service: "helper",
      page: "docs/services/helper.md",
      lastChecked: "2026-09-01",
      dueSince: "2026-11-30",
    },
  ]);
  expect(due.report!.tickets).toHaveLength(1);
  expect(due.report!.tickets[0].body).toContain("docs/services/helper.md");
  expect(due.report!.tickets[0].title).toContain("helper");

  const notYet = reread("2026-12-01", 90, "2026-12-24");
  expect(notYet.report!.rereads).toEqual([]);
  expect(notYet.report!.tickets).toEqual([]);
});

test("Confirm an error status HQ handles is found missing from an OpenAPI description, and kinds that list no errors ignore it", () => {
  const ok = run({
    manifest: manifestFor([gmailRelies, { ...githubRelies, errors: ["201"] }]),
    descriptions: same,
  });
  expect(ok.report!.findings).toEqual([]);

  const missing = run({
    manifest: manifestFor([
      gmailRelies,
      { ...githubRelies, errors: ["201", "422"] },
    ]),
    descriptions: same,
  });
  expect(missing.report!.findings).toHaveLength(1);
  expect(missing.report!.findings[0].service).toBe("github");
  expect(missing.report!.findings[0].what).toContain("422");
  expect(missing.report!.findings[0].what).toContain(
    "/repos/{owner}/{repo}/issues",
  );

  const discoveryWithErrors = run({
    manifest: manifestFor([{ ...gmailRelies, errors: ["404", "429"] }]),
    descriptions: same,
  });
  expect(discoveryWithErrors.report!.findings).toEqual([]);
});

test("Confirm a page with no Last checked line is due for a reread today", () => {
  const { report } = run({
    manifest: {
      services: [],
      rereads: [
        { name: "helper", page: "docs/services/helper.md", everyDays: 90 },
      ],
    },
    files: { "docs/services/helper.md": "# Helper\n\nNo date here.\n" },
    today: "2026-12-24",
  });
  expect(report!.rereads).toHaveLength(1);
  expect(report!.rereads[0].service).toBe("helper");
  expect(report!.rereads[0].dueSince).toBe("2026-12-24");
});

test("Confirm a named error HQ handles is found missing from a botocore description, and a listed one is not", () => {
  const manifest = (errors: string[]) => ({
    services: [
      {
        name: "r2",
        page: "docs/services/gmail.md",
        description: { url: "https://x.test/b", kind: "botocore" },
        relies: [
          {
            what: "get",
            method: "GET",
            path: "/{Bucket}/{Key+}",
            errors,
          },
        ],
      },
    ],
    rereads: [],
  });
  const descriptions = {
    r2: {
      operations: {
        GetObject: {
          http: { method: "GET", requestUri: "/{Bucket}/{Key+}" },
          errors: [{ shape: "NoSuchKey" }],
        },
      },
      shapes: {},
    },
  };

  const listed = run({ manifest: manifest(["NoSuchKey"]), descriptions });
  expect(listed.report!.findings).toEqual([]);

  const missing = run({
    manifest: manifest(["NoSuchKey", "NoSuchBucket"]),
    descriptions,
  });
  expect(missing.report!.findings).toHaveLength(1);
  expect(missing.report!.findings[0].service).toBe("r2");
  expect(missing.report!.findings[0].what).toContain("NoSuchBucket");
  expect(missing.report!.findings[0].what).toContain("GET /{Bucket}/{Key+}");
});

test("Confirm an example key one level down, inside an object and inside an object in a list, is found when the description lacks it", () => {
  const nested = structuredClone(discovery) as typeof discovery;
  (nested.schemas.ListResponse.properties as Record<string, unknown>).meta = {
    type: "object",
    properties: { total: { type: "integer" } },
  };
  const manifest = () =>
    manifestFor([
      {
        ...gmailRelies,
        reads: ["messages", "nextPageToken", "meta"],
        example: "tests/examples/list.json",
        exampleAt: "body",
      },
    ]);
  const files = (body: object) => ({
    "tests/examples/list.json": JSON.stringify({ body }),
  });

  const clean = run({
    manifest: manifest(),
    descriptions: { gmail: nested },
    files: files({
      messages: [{ id: "1", threadId: "t" }],
      meta: { total: 1 },
    }),
  });
  expect(clean.report!.findings).toEqual([]);

  const { report } = run({
    manifest: manifest(),
    descriptions: { gmail: nested },
    files: files({
      messages: [{ id: "1", madeUpInList: true }],
      meta: { total: 1, madeUpInObject: true },
    }),
  });
  const all = report!.findings.map((f) => f.what).join("\n");
  expect(all).toContain("madeUpInObject");
  expect(all).toContain("madeUpInList");
});

test("Confirm an example key one level down in a botocore answer, inside a structure and inside a structure in a list, is found when the description lacks it", () => {
  const description = {
    operations: {
      ListThings: {
        http: { method: "GET", requestUri: "/{Bucket}" },
        output: { shape: "ListThingsOutput" },
        errors: [],
      },
    },
    shapes: {
      ListThingsOutput: {
        type: "structure",
        members: {
          Owner: { shape: "Owner" },
          Contents: { shape: "ContentList" },
        },
      },
      Owner: { type: "structure", members: { Name: { shape: "Str" } } },
      ContentList: { type: "list", member: { shape: "Content" } },
      Content: { type: "structure", members: { Key: { shape: "Str" } } },
      Str: { type: "string" },
    },
  };
  const manifest = {
    services: [
      {
        name: "r2",
        page: "docs/services/gmail.md",
        description: { url: "https://x.test/b", kind: "botocore" },
        relies: [
          {
            what: "list things",
            method: "GET",
            path: "/{Bucket}",
            reads: ["Owner", "Contents"],
            example: "tests/examples/list.json",
            exampleAt: "body",
          },
        ],
      },
    ],
    rereads: [],
  };
  const files = (body: object) => ({
    "tests/examples/list.json": JSON.stringify({ body }),
  });

  const clean = run({
    manifest,
    descriptions: { r2: description },
    files: files({ Owner: { Name: "a" }, Contents: [{ Key: "k" }] }),
  });
  expect(clean.report!.findings).toEqual([]);

  const { report } = run({
    manifest,
    descriptions: { r2: description },
    files: files({
      Owner: { Name: "a", MadeUpInObject: 1 },
      Contents: [{ Key: "k", MadeUpInList: 1 }],
    }),
  });
  const all = report!.findings.map((f) => f.what).join("\n");
  expect(all).toContain("MadeUpInObject");
  expect(all).toContain("MadeUpInList");
});
