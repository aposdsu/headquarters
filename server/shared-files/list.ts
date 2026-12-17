import { desc, eq } from "drizzle-orm";
import { getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import { members, sharedFiles } from "../db/schema.ts";
import { memberName } from "../members/name.ts";
import { isFileKind, type FileKind } from "./kinds.ts";

/** One file as the list shows it. Dates are already worded in the chapter's time zone. */
export type SharedFileRow = {
  id: string;
  name: string;
  url: string;
  kind: FileKind;
  site: string;
  addedBy: string;
  /** "Mar 2" */
  addedOn: string;
  /** A Drive file's last change in Drive, "Mar 10"; null for any other link. */
  updatedOn: string | null;
};

/** Every shared file, the newest first. */
export async function listSharedFiles(db: Database): Promise<SharedFileRow[]> {
  const { timeZone } = await getChapterSettings(db);
  const rows = await db
    .select({
      id: sharedFiles.id,
      name: sharedFiles.name,
      url: sharedFiles.url,
      kind: sharedFiles.kind,
      site: sharedFiles.site,
      addedAt: sharedFiles.addedAt,
      modifiedAt: sharedFiles.fileModifiedAt,
      firstName: members.firstName,
      preferredFirstName: members.preferredFirstName,
      lastName: members.lastName,
    })
    .from(sharedFiles)
    .innerJoin(members, eq(members.id, sharedFiles.addedByMemberId))
    .orderBy(desc(sharedFiles.addedAt), desc(sharedFiles.id));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    url: r.url,
    kind: isFileKind(r.kind) ? r.kind : "file",
    site: r.site,
    addedBy: memberName(r),
    addedOn: formatChapterTime(r.addedAt, timeZone, "MMM d"),
    updatedOn: r.modifiedAt
      ? formatChapterTime(r.modifiedAt, timeZone, "MMM d")
      : null,
  }));
}
