// Acceptance tests for the table of who may do what. There is no screen, so
// these are Vitest tests.
//
// Public surface these tests build to (nothing else is assumed):
//
//   scripts/who-may.ts  `node scripts/who-may.ts` writes
//     tests/who-may/who-may-do-what.md, a table with one row per action and
//     route: `| <file>.<name> | <who> |` or `| GET /path | <who> |`.
//     `--check` writes nothing and exits 1, naming each on stderr, when that
//     file is out of date or an action or route has no line. `--root <dir>`
//     works on another copy of the tree.
//   tests/who-may/areas/<area>.ts  default export from a key to { who }, for
//     what the code can't say. "everyone" is everyone signed in, "no sign-in"
//     is anyone at all.
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const TABLE = "tests/who-may/who-may-do-what.md";

function whoMay(rootDir: string, ...flags: string[]) {
  return spawnSync(
    process.execPath,
    [
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      "scripts/who-may.ts",
      ...flags,
      "--root",
      rootDir,
    ],
    { cwd: root, encoding: "utf8" },
  );
}

/** The table's rows as key to who, however the columns are padded. */
function rows(rootDir: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const line of readFileSync(join(rootDir, TABLE), "utf8").split("\n")) {
    const cells = line
      .replaceAll("\\", "")
      .split("|")
      .map((c) => c.trim());
    if (cells.length >= 4) found.set(cells[1]!, cells[2]!);
  }
  return found;
}

/** Every file under a folder, as paths from the repo's root with "/". */
function filesUnder(folder: string): string[] {
  return readdirSync(join(root, folder), {
    recursive: true,
    withFileTypes: true,
  })
    .filter((e) => e.isFile() && e.name.endsWith(".ts"))
    .map((e) =>
      relative(root, join(e.parentPath, e.name)).replaceAll("\\", "/"),
    );
}

const read = (file: string) => readFileSync(join(root, file), "utf8");

const scratch: string[] = [];
afterAll(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

function write(dir: string, file: string, text: string) {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
}

function action(name: string, permission: string, more = ""): string {
  return `export const ${name} = defineAction({
  name: "things.${name}",
  input: z.object({ memberId: z.uuid() }).strict(),
  permission: ${permission},
${more}  run: async () => {},
});
`;
}

/** A small tree: the real permissions, one actions file and any other files. */
function tree(
  actions: string,
  others: Record<string, string> = {},
): { dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "hq-who-may-"));
  scratch.push(dir);
  mkdirSync(join(dir, "server/permissions"), { recursive: true });
  cpSync(
    join(root, "server/permissions/list.ts"),
    join(dir, "server/permissions/list.ts"),
  );
  write(
    dir,
    "server/actions/things.ts",
    `import { z } from "zod";
import { defineAction, defineRead, defineSystemAction } from "./define";

${actions}`,
  );
  mkdirSync(join(dir, "app"), { recursive: true });
  for (const [file, text] of Object.entries(others)) write(dir, file, text);
  return { dir };
}

describe("The table of who may do what covers the app", () => {
  it("Confirm the committed table is up to date and nothing is missing a line", () => {
    const run = whoMay(root, "--check");
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    // A check that reads nothing would pass too.
    expect(rows(root).size).toBeGreaterThan(50);
  });

  it("Confirm every server action and route has a row", () => {
    const table = rows(root);
    const actions = filesUnder("server/actions").flatMap((file) =>
      [...read(file).matchAll(/export const (\w+) = defineAction\(/g)].map(
        (m) =>
          `${(/^server\/actions\/[^/]+\//.test(file) ? file.replace(/\/[^/]+$/, "") : file).replace(/^.*\//, "").replace(/\.ts$/, "")}.${m[1]}`,
      ),
    );
    expect(actions.length).toBeGreaterThan(50);
    expect(actions.filter((key) => !table.has(key))).toEqual([]);

    const routes = filesUnder("app").filter((f) => f.endsWith("/route.ts"));
    expect(routes.length).toBeGreaterThan(5);
    const missing = routes.flatMap((file) => {
      const path = file
        .replace(/^app/, "")
        .replace(/\/route\.ts$/, "")
        .replace(/\/\([^/]+\)/g, "");
      const methods = [
        ...read(file).matchAll(
          /export (?:async )?(?:function|const) (GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\b/g,
        ),
      ].map((m) => m[1]!);
      if (methods.length === 0)
        return [...table.keys()].some((key) => key.endsWith(` ${path}`))
          ? []
          : [path];
      return methods
        .map((method) => `${method} ${path}`)
        .filter((key) => !table.has(key));
    });
    expect(missing).toEqual([]);
  });
});

describe("Each row says who may", () => {
  it("Confirm an action with a permission shows the permission's label and needs no line", () => {
    const { dir } = tree(
      `const PERMISSION = "manage-groups-and-positions";\n\n` +
        action("rename", "PERMISSION"),
    );
    const run = whoMay(dir);
    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    expect(rows(dir).get("things.rename")).toBe("Manage groups and positions");
  });

  it("Confirm an action a member may do to their own record says the member themself", () => {
    const { dir } = tree(
      action(
        "editProfile",
        `"edit-member-details"`,
        "  orOwnRecord: (input) => input.memberId,\n",
      ),
    );
    const run = whoMay(dir);
    expect(run.status, run.stderr).toBe(0);
    expect(rows(dir).get("things.editProfile")).toBe(
      "The member themself, or Edit member details",
    );
  });

  it("Confirm lines and system actions show everyone signed in, no sign-in, their own words and System admin", () => {
    const { dir } = tree(
      action("readOwn", `"any-member"`) +
        action("join", `"any-member"`) +
        action("leave", `"any-member"`) +
        `export const sweep = defineSystemAction({
  name: "things.sweep",
  input: z.object({}).strict(),
  run: async () => {},
});
`,
      {
        "app/(app)/api/ping/route.ts": `export function GET() {
  return new Response("ok");
}
`,
        "tests/who-may/areas/things.ts": `export default {
  "things.readOwn": { who: "everyone" },
  "things.join": { who: "no sign-in" },
  "things.leave": { who: "The group's own members" },
  "GET /api/ping": { who: "no sign-in" },
};
`,
      },
    );
    const run = whoMay(dir);
    expect(run.status, run.stderr).toBe(0);
    expect(Object.fromEntries(rows(dir))).toMatchObject({
      "things.readOwn": "Everyone signed in",
      "things.join": "No sign-in",
      "things.leave": "The group's own members",
      "things.sweep": "System admin",
      "GET /api/ping": "No sign-in",
    });
  });
});

describe("Something with no line fails and is named", () => {
  it("Confirm an action open to any member with no line is named", () => {
    const { dir } = tree(action("forgotten", `"any-member"`));
    const run = whoMay(dir);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("things.forgotten");
  });

  it("Confirm a route with no line is named", () => {
    const { dir } = tree(action("rename", `"change-term-dates"`), {
      "app/(app)/reports/export/route.ts": `export async function POST() {
  return new Response("ok");
}
`,
    });
    const run = whoMay(dir, "--check");
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("POST /reports/export");
  });

  it("Confirm an action added after the table was written fails the check by name", () => {
    const { dir } = tree(action("rename", `"change-term-dates"`));
    const written = whoMay(dir);
    expect(written.status, written.stderr).toBe(0);
    const file = join(dir, "server/actions/things.ts");
    writeFileSync(
      file,
      readFileSync(file, "utf8") + action("addedLater", `"change-the-menu"`),
    );
    const run = whoMay(dir, "--check");
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("things.addedLater");
    expect(rows(dir).has("things.addedLater")).toBe(false);
  });
});
