/* eslint-disable @typescript-eslint/no-explicit-any */
// Every /system page checks access itself, not only the system layout.
// Vitest (PGlite) for the rule; a scan of the pages for the guard.
//
// The surface these tests build to, in server/system-page-access.ts:
//
//   requireSystemPage(path)  async; a page calls it first, before any read,
//       with its own route path (dynamic segments as in the folder name, e.g.
//       "/system/feature-switches/[name]"). Resolves "system-admin" or
//       "member"; anyone else gets notFound().
//   systemPageAccess(db, path, visit)  the pure decision behind it. `visit` is
//       what systemAdminVisit returns. Resolves "system-admin" | "member" |
//       "not-found". The system admin ("ready") may open every path. A
//       "member" visit is allowed on "/system" with the "see the System page"
//       grant, and on "/system/feature-switches" and
//       "/system/feature-switches/[name]" with the "change feature switches"
//       grant, and only while the member is still an admin. Anything else,
//       including a system admin who hasn't finished two-step ("setup") or is
//       "signed-out", is "not-found".
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";

async function load(specifier: string): Promise<any> {
  const target = "../../" + specifier.slice("@root/".length);
  return import(/* @vite-ignore */ target);
}

const ROOT = join(__dirname, "..", "..");
const SYSTEM_DIR = join(ROOT, "app", "(app)", "system");

// Every page, and every layout below the top one (which decides between the
// system admin's shell and the chapter's through systemPageAccess itself).
function pages(dir: string, top = true): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? pages(join(dir, e.name), false)
      : e.name === "page.tsx" || (e.name === "layout.tsx" && !top)
        ? [join(dir, e.name)]
        : [],
  );
}

const routeOf = (file: string) => {
  const dir = relative(join(ROOT, "app", "(app)"), join(file, ".."));
  return "/" + dir.split(sep).join("/");
};

describe("every /system page checks access itself", () => {
  it("Confirm every page and nested layout under /system calls requireSystemPage with its own path before anything else", () => {
    const found = pages(SYSTEM_DIR);
    expect(found.length).toBeGreaterThanOrEqual(10);
    const problems: string[] = [];
    for (const file of found) {
      const route = routeOf(file);
      const src = readFileSync(file, "utf8");
      const call = `await requireSystemPage("${route}")`;
      // Helpers above the default export may read; the export's own first
      // await is what counts.
      const start = src.search(/export default\b/);
      const body = start < 0 ? "" : src.slice(start);
      const at = body.indexOf(call);
      if (at < 0) {
        problems.push(
          `${route} (${relative(ROOT, file)}) must start with ${call}, imported from "@/server/system-page-access".`,
        );
        continue;
      }
      if (/\bawait\b|getDb\(|getRequestActor\(/.test(body.slice(0, at)))
        problems.push(
          `${route} (${relative(ROOT, file)}) reads something before requireSystemPage; make ${call} the first thing the page does.`,
        );
    }
    expect(problems, problems.join("\n")).toEqual([]);
  });
});

const open: { close: () => Promise<void> }[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

const PATHS = [
  "/system",
  "/system/admins",
  "/system/feature-switches",
  "/system/feature-switches/[name]",
  "/system/settings",
  "/system/settings/alerts",
  "/system/settings/messages",
  "/system/settings/alerts/[meter]",
  "/system/settings/two-step",
  "/system/settings/uploads",
  "/system/files",
];
const SWITCHES = [
  "/system/feature-switches",
  "/system/feature-switches/[name]",
];

async function world() {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const access = await load("@root/server/system-page-access.ts");
  const t = await createTestDb();
  open.push(t);
  const db = t.db;
  let n = 0;
  const member = async (opts: {
    admin?: boolean;
    grants?: string[];
    removedAdmin?: boolean;
  }) => {
    n++;
    const [m] = await db
      .insert(s.members)
      .values({
        firstName: "Pat",
        lastName: `Rivera${n}`,
        email: `person${n}@example.test`,
      })
      .returning();
    if (opts.admin || opts.removedAdmin)
      await db.insert(s.admins).values({ memberId: m.id });
    for (const permission of opts.grants ?? [])
      await db.insert(s.systemGrants).values({ memberId: m.id, permission });
    if (opts.removedAdmin)
      await db.delete(s.admins).where(eq(s.admins.memberId, m.id));
    return { status: "member", memberId: m.id as string };
  };
  return { db, access, member };
}

describe("the decision behind requireSystemPage", () => {
  it("Confirm the system admin with two-step done opens every system page", async () => {
    const { db, access } = await world();
    for (const path of PATHS)
      expect(await access.systemPageAccess(db, path, { status: "ready" })).toBe(
        "system-admin",
      );
  });

  it("Confirm a system admin without two-step done, or signed out, gets not found everywhere", async () => {
    const { db, access } = await world();
    for (const status of ["setup", "signed-out"])
      for (const path of PATHS)
        expect(await access.systemPageAccess(db, path, { status })).toBe(
          "not-found",
        );
  });

  it("Confirm a member with no grant gets not found on every system page", async () => {
    const { db, access, member } = await world();
    const visit = await member({ admin: true });
    for (const path of PATHS)
      expect(await access.systemPageAccess(db, path, visit)).toBe("not-found");
  });

  it("Confirm 'see the System page' opens /system and nothing else", async () => {
    const { db, access, member } = await world();
    const visit = await member({
      admin: true,
      grants: ["see-the-system-page"],
    });
    for (const path of PATHS)
      expect(await access.systemPageAccess(db, path, visit)).toBe(
        path === "/system" ? "member" : "not-found",
      );
  });

  it("Confirm 'change feature switches' opens the two feature switch pages and nothing else", async () => {
    const { db, access, member } = await world();
    const visit = await member({
      admin: true,
      grants: ["change-feature-switches"],
    });
    for (const path of PATHS)
      expect(await access.systemPageAccess(db, path, visit)).toBe(
        SWITCHES.includes(path) ? "member" : "not-found",
      );
  });

  it("Confirm a member whose admin role was taken away gets not found even with grants left", async () => {
    const { db, access, member } = await world();
    const visit = await member({
      removedAdmin: true,
      grants: ["see-the-system-page", "change-feature-switches"],
    });
    for (const path of PATHS)
      expect(await access.systemPageAccess(db, path, visit)).toBe("not-found");
  });
});
