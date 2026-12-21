import { eq, like, or } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { sharedFileFolders, sharedFiles } from "../db/schema.ts";

// A shared file's address is /files?file=<slug>: its name in lowercase words
// joined by hyphens, made when it's added and never changed by a later rename,
// so a link someone shared keeps opening the same file. A folder's address is
// /files/<slug>, made the same way; files and folders can share a slug.

const MAX_LENGTH = 60;

/**
 * "Rush week schedule (v2)" becomes "rush-week-schedule-v2". A name with no
 * letters or digits HQ can put in an address becomes "file" or "folder".
 */
export function slugOf(name: string, of: "file" | "folder" = "file"): string {
  const words = name
    .normalize("NFKD")
    // Accents come off their letters: "Café" is "cafe".
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_LENGTH)
    .replace(/-+$/g, "");
  return words || of;
}

/** The page at /files/manage has this address, so no folder can. */
const NOT_FOR_FOLDERS = "manage";

/**
 * A slug no other shared file (or folder) has: the name's own, else with -2,
 * -3 and so on after it. Run inside the transaction that inserts it, after
 * taking the lock below, so two added at once can't pick the same one.
 */
export async function freeSlug(
  db: Database,
  name: string,
  of: "file" | "folder" = "file",
): Promise<string> {
  const table = of === "file" ? sharedFiles : sharedFileFolders;
  const base = slugOf(name, of);
  const taken = new Set(
    (
      await db
        .select({ slug: table.slug })
        .from(table)
        .where(or(eq(table.slug, base), like(table.slug, `${base}-%`)))
    ).map((r) => r.slug),
  );
  if (of === "folder") taken.add(NOT_FOR_FOLDERS);
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
  }
}

/** The advisory lock key adders take before choosing a slug. */
export const SLUG_LOCK = "shared-file-slug";
