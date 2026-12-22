import { sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { sharedFileStars } from "../db/schema.ts";
import { memberName } from "../members/name.ts";

/** How a file or folder is starred. */
export type Starred = {
  /** The member looking starred it for themself. */
  starred: boolean;
  /** An officer starred it for every member; `by` is null once they're gone from HQ. */
  starredForEveryone: { by: string | null } | null;
};

/** Whether this member starred the row's file or folder; never, with no member. */
export function starredBy(
  memberId: string | undefined,
  item: { fileId: PgColumn } | { folderId: PgColumn },
): SQL<boolean> {
  if (!memberId) return sql<boolean>`false`;
  const same =
    "fileId" in item
      ? sql`${sharedFileStars.fileId} = ${item.fileId}`
      : sql`${sharedFileStars.folderId} = ${item.folderId}`;
  return sql<boolean>`exists (select 1 from ${sharedFileStars} where ${sharedFileStars.memberId} = ${memberId} and ${same})`;
}

export const everyoneStar = (row: {
  everyoneAt: Date | null;
  starrer: Parameters<typeof memberName>[0] | null;
}): Starred["starredForEveryone"] =>
  row.everyoneAt && { by: row.starrer && memberName(row.starrer) };
