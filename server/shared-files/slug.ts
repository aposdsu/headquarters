import { eq, like, or } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { sharedFiles } from "../db/schema.ts";

// A shared file's address is /files?file=<slug>: its name in lowercase words
// joined by hyphens, made when it's added and never changed by a later rename,
// so a link someone shared keeps opening the same file.

const MAX_LENGTH = 60;

/** "Rush week schedule (v2)" becomes "rush-week-schedule-v2". */
export function slugOf(name: string): string {
  const words = name
    .normalize("NFKD")
    // Accents come off their letters: "Café" is "cafe".
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_LENGTH)
    .replace(/-+$/g, "");
  return words || "file";
}

/**
 * A slug no other shared file has: the name's own, else with -2, -3 and so on
 * after it. Run inside the transaction that inserts the file, after taking
 * the lock below, so two files added at once can't pick the same one.
 */
export async function freeSlug(db: Database, name: string): Promise<string> {
  const base = slugOf(name);
  const taken = new Set(
    (
      await db
        .select({ slug: sharedFiles.slug })
        .from(sharedFiles)
        .where(
          or(eq(sharedFiles.slug, base), like(sharedFiles.slug, `${base}-%`)),
        )
    ).map((r) => r.slug),
  );
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
  }
}

/** The advisory lock key adders take before choosing a slug. */
export const SLUG_LOCK = "shared-file-slug";
