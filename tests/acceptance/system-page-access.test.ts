/* eslint-disable @typescript-eslint/no-explicit-any */
// Every /system page checks access itself, not only the system layout.
// Vitest (PGlite) for the rule; a scan of the pages for the guard.
//
// The surface these tests build to, in server/system-page-access.ts:
//
//   requireSystemPage()  async, no argument; a page calls it first, before
//       any read. It calls notFound() unless requestVisit() (systemAdminVisit)
//       is "ready": only a system admin with two-step done opens the area, and
//       members, admins included, never do. The proxy's systemGate decides the
//       same earlier; system-area-access.spec.ts checks the 404s end to end.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const SYSTEM_DIR = join(ROOT, "app", "(app)", "system");

// Every page, and every layout below the top one (which decides between the
// system admin's shell and the chapter's through requireSystemPage itself).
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
  it("Confirm every page and nested layout under /system calls requireSystemPage before anything else", () => {
    const found = pages(SYSTEM_DIR);
    expect(found.length).toBeGreaterThanOrEqual(10);
    const problems: string[] = [];
    for (const file of found) {
      const route = routeOf(file);
      const src = readFileSync(file, "utf8");
      const call = "await requireSystemPage()";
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
