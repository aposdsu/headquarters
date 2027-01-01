import { and, inArray, isNull } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { storedFiles } from "../db/schema.ts";

/**
 * Holds the files a save is about to use, so the daily clean-up can't delete
 * one between the save checking it and committing: the clean-up locks a file's
 * record before it looks for a user, so it either waits for the save or finds
 * what the save wrote. Returns the ids that are still there. Run inside the
 * saving transaction.
 */
export async function holdFiles(
  tx: Database,
  ids: string[],
): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await tx
    .select({ id: storedFiles.id })
    .from(storedFiles)
    .where(and(inArray(storedFiles.id, ids), isNull(storedFiles.deletedAt)))
    .for("share");
  return new Set(rows.map((r) => r.id));
}
