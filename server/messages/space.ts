import { inArray } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { chapterSettings } from "../db/schema.ts";

/** How many gigabytes photos and files in messages may take, as the system admin set it. */
export const SPACE = "messages:space";
/** How many bytes they took at the last daily check. */
export const FILES_USED = "messages:files-used";
/** The room they may take until the system admin sets it. */
const SPACE_GB = 5;
export const GB = 1e9;

/** What photos and files in messages may take, and took; null before the first check. */
export async function messagesSpace(
  db: Database,
): Promise<{ spaceGb: number; usedBytes: number | null }> {
  const rows = await db
    .select()
    .from(chapterSettings)
    .where(inArray(chapterSettings.name, [SPACE, FILES_USED]));
  const saved = (name: string) => rows.find((row) => row.name === name)?.value;
  const used = saved(FILES_USED);
  return {
    spaceGb: Number(saved(SPACE)) || SPACE_GB,
    usedBytes: used === undefined ? null : Number(used) || 0,
  };
}
