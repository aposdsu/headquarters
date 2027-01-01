import { eq, sql } from "drizzle-orm";
import { getChapterSettings } from "../chapter-settings.ts";
import type { Database } from "../db/index.ts";
import { announcements, storeItems } from "../db/schema.ts";
import type { StoredFile } from "./files.ts";

/**
 * Kinds an upload can be left without a saved record, and so are deleted when
 * nothing uses them. Any kind not listed is never deleted by being unused:
 * profile photos save as soon as they're chosen, and the rest are made or kept
 * by HQ itself.
 */
const KINDS_THAT_CAN_BE_UNUSED = new Set([
  "description-image",
  "announcement-image",
  "blog-image",
  "store-photo",
  "event-file",
  "task-upload",
  "logo",
]);

export const canBeUnused = (kind: string) => KINDS_THAT_CAN_BE_UNUSED.has(kind);

/**
 * The tables whose rows can hold a file's id, by kind. A row counts as using
 * the file when its id appears anywhere in the row, so a new field that holds
 * an image is covered. A new place that keeps what someone saved, such as a
 * saved draft, adds its table here.
 */
export const TABLES_THAT_USE_FILES: Record<string, string[]> = {
  "description-image": ["events", "event_drafts"],
  "event-file": ["event_files", "event_drafts"],
  "blog-image": ["blog_posts", "blog_post_versions"],
  "task-upload": ["task_submissions"],
};

/**
 * Whether a saved record, a saved draft or a setting uses this file. A kind
 * that isn't known counts as in use.
 */
export async function isInUse(
  db: Database,
  file: StoredFile,
): Promise<boolean> {
  const id = file.id.toLowerCase();
  for (const table of TABLES_THAT_USE_FILES[file.kind] ?? []) {
    // A table from a change that hasn't landed yet has nothing to hold.
    const { rows: there } = (await db.execute(
      sql`select to_regclass(${table}) as found`,
    )) as unknown as { rows: { found: string | null }[] };
    if (!there[0]?.found) continue;
    const { rows } = (await db.execute(
      sql`select 1 from ${sql.raw(table)} where ${sql.raw(table)}::text like ${`%${id}%`} limit 1`,
    )) as unknown as { rows: unknown[] };
    if (rows.length) return true;
  }
  switch (file.kind) {
    case "announcement-image": {
      const [row] = await db
        .select({ id: announcements.id })
        .from(announcements)
        .where(eq(announcements.imageFileId, file.id))
        .limit(1);
      return !!row;
    }
    case "store-photo": {
      const [row] = await db
        .select({ id: storeItems.id })
        .from(storeItems)
        .where(eq(storeItems.photoFileId, file.id))
        .limit(1);
      return !!row;
    }
    case "logo":
      return (await getChapterSettings(db)).logoFileKey === file.key;
    case "description-image":
    case "event-file":
    case "blog-image":
    case "task-upload":
      return false;
    default:
      return true;
  }
}
