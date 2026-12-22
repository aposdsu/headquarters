import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import { members, sharedFileFolders, sharedFiles } from "../db/schema.ts";
import {
  memberInitials,
  memberName,
  memberNameColumns,
  memberNameSql,
} from "../members/name.ts";
import { narrowed, type FilesAddress } from "./address.ts";
import { loadFolderTree, withFoldersInside } from "./folders.ts";
import { isFileKind, type FileKind } from "./kinds.ts";
import { everyoneStar, starredBy, type Starred } from "./starred.ts";

export { folderBySlug, listSharedFolders } from "./folders.ts";

/** One file as the list shows it. Dates are already worded in the chapter's time zone. */
export type SharedFileRow = Starred & {
  id: string;
  /** What the address names it: its slug, or its id for a file with none. */
  slug: string;
  name: string;
  /** What the file called itself when it was added ("Name in Drive"). */
  title: string;
  url: string;
  kind: FileKind;
  site: string;
  addedById: string;
  addedBy: string;
  addedByInitials: string;
  /** "Mar 2" */
  addedOn: string;
  /** A Drive file's last change in Drive, "Mar 10"; null for any other link. */
  updatedOn: string | null;
  /** The daily check found it no longer opens for anyone. */
  unavailable: boolean;
  driveFileId: string | null;
  resourceKey: string | null;
  /** It was uploaded from HQ, so HQ can replace its content in Drive. */
  uploaded: boolean;
  /** HQ made a picture of its first page. */
  hasPicture: boolean;
  /** The folder it's in; null at the top level. */
  folderId: string | null;
  folderName: string | null;
};

export type FilesQuery = Pick<
  FilesAddress,
  "q" | "kind" | "by" | "status" | "sort" | "dir"
> & {
  /**
   * The folder to list, or null for the top level: the files directly in it,
   * or with a search or filter, the matching files in it and in every folder
   * inside it. Left out, every file, whatever folder it's in.
   */
  folderId?: string | null;
  /** Whose own stars to mark; left out, none are. */
  memberId?: string;
};

const starrer = alias(members, "starrer");

const columns = {
  id: sharedFiles.id,
  slug: sharedFiles.slug,
  name: sharedFiles.name,
  title: sharedFiles.title,
  url: sharedFiles.url,
  kind: sharedFiles.kind,
  site: sharedFiles.site,
  addedAt: sharedFiles.addedAt,
  modifiedAt: sharedFiles.fileModifiedAt,
  unavailableAt: sharedFiles.unavailableAt,
  driveFileId: sharedFiles.driveFileId,
  resourceKey: sharedFiles.resourceKey,
  uploaded: sharedFiles.uploaded,
  thumbnailFileId: sharedFiles.thumbnailFileId,
  folderId: sharedFiles.folderId,
  folderName: sharedFileFolders.name,
  addedById: members.id,
  firstName: members.firstName,
  preferredFirstName: members.preferredFirstName,
  lastName: members.lastName,
  everyoneAt: sharedFiles.starredForEveryoneAt,
  starrer: {
    firstName: starrer.firstName,
    preferredFirstName: starrer.preferredFirstName,
    lastName: starrer.lastName,
  },
};

const selectRows = (db: Database, memberId?: string) =>
  db
    .select({
      ...columns,
      starred: starredBy(memberId, { fileId: sharedFiles.id }),
    })
    .from(sharedFiles)
    .innerJoin(members, eq(members.id, sharedFiles.addedByMemberId))
    .leftJoin(sharedFileFolders, eq(sharedFileFolders.id, sharedFiles.folderId))
    .leftJoin(
      starrer,
      eq(starrer.id, sharedFiles.starredForEveryoneByMemberId),
    );
type Row = Awaited<ReturnType<typeof selectRows>>[number];

function toRow(r: Row, timeZone: string): SharedFileRow {
  return {
    id: r.id,
    slug: r.slug ?? r.id,
    name: r.name,
    title: r.title,
    url: r.url,
    kind: isFileKind(r.kind) ? r.kind : "file",
    site: r.site,
    addedById: r.addedById,
    addedBy: memberName(r),
    addedByInitials: memberInitials(r),
    addedOn: formatChapterTime(r.addedAt, timeZone, "MMM d"),
    updatedOn: r.modifiedAt
      ? formatChapterTime(r.modifiedAt, timeZone, "MMM d")
      : null,
    unavailable: r.unavailableAt !== null,
    driveFileId: r.driveFileId,
    resourceKey: r.resourceKey,
    uploaded: r.uploaded,
    hasPicture: r.thumbnailFileId !== null,
    folderId: r.folderId,
    folderName: r.folderName,
    starred: r.starred,
    starredForEveryone: everyoneStar(r),
  };
}

/** The words as a pattern that matches them anywhere, with no wildcard of their own. */
const containing = (text: string) =>
  `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

function order(query: Pick<FilesQuery, "sort" | "dir">): SQL[] {
  const way = query.dir === "asc" ? asc : desc;
  const byName = sql`lower(${sharedFiles.name})`;
  const tail = [asc(byName), asc(sharedFiles.id)];
  switch (query.sort) {
    case "name":
      return [way(byName), asc(sharedFiles.id)];
    case "updated":
      // A link has no date of its own: it comes after every file with one.
      return [
        sql`${sharedFiles.fileModifiedAt} ${sql.raw(query.dir)} nulls last`,
        ...tail,
      ];
    default:
      return [way(sharedFiles.addedAt), ...tail];
  }
}

/** Which folders a list's files may be in. */
async function inPlace(
  db: Database,
  query: FilesQuery,
): Promise<SQL | undefined> {
  const { folderId } = query;
  if (folderId === undefined) return undefined;
  if (!narrowed(query)) {
    return folderId === null
      ? isNull(sharedFiles.folderId)
      : eq(sharedFiles.folderId, folderId);
  }
  if (folderId === null) return undefined;
  return inArray(
    sharedFiles.folderId,
    withFoldersInside(await loadFolderTree(db), folderId),
  );
}

/**
 * The shared files in the query's place that match its search and filters, in
 * the sort's order: all of them, or the first `limit`.
 */
export async function listSharedFiles(
  db: Database,
  query: FilesQuery,
  limit?: number,
): Promise<SharedFileRow[]> {
  const { timeZone } = await getChapterSettings(db);
  const where: (SQL | undefined)[] = [
    await inPlace(db, query),
    query.q
      ? or(
          ilike(sharedFiles.name, containing(query.q)),
          ilike(sharedFiles.title, containing(query.q)),
          ilike(sharedFiles.site, containing(query.q)),
        )
      : undefined,
    query.kind ? eq(sharedFiles.kind, query.kind) : undefined,
    query.by ? eq(sharedFiles.addedByMemberId, query.by) : undefined,
    query.status === "opens" ? isNull(sharedFiles.unavailableAt) : undefined,
    query.status === "gone" ? isNotNull(sharedFiles.unavailableAt) : undefined,
  ];
  const matching = selectRows(db, query.memberId)
    .where(and(...where))
    .orderBy(...order(query));
  const rows = await (limit === undefined ? matching : matching.limit(limit));
  return rows.map((r) => toRow(r, timeZone));
}

/** The files starred for everyone or by this member. */
export async function starredFiles(
  db: Database,
  memberId: string,
): Promise<SharedFileRow[]> {
  const { timeZone } = await getChapterSettings(db);
  const rows = await selectRows(db, memberId).where(
    or(
      isNotNull(sharedFiles.starredForEveryoneAt),
      starredBy(memberId, { fileId: sharedFiles.id }),
    ),
  );
  return rows.map((r) => toRow(r, timeZone));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The file an address names, by its slug (or its id, for a file with no slug). */
export async function sharedFileBySlug(
  db: Database,
  slug: string,
): Promise<SharedFileRow | null> {
  const { timeZone } = await getChapterSettings(db);
  const [row] = await selectRows(db).where(
    UUID.test(slug)
      ? or(eq(sharedFiles.slug, slug), eq(sharedFiles.id, slug))
      : eq(sharedFiles.slug, slug),
  );
  return row ? toRow(row, timeZone) : null;
}

/** The members who added files, for the "Added by" filter, by name. */
export async function sharedFileAdders(
  db: Database,
): Promise<{ id: string; name: string }[]> {
  const rows = await db
    .select(memberNameColumns)
    .from(members)
    .where(
      inArray(
        members.id,
        db.select({ id: sharedFiles.addedByMemberId }).from(sharedFiles),
      ),
    )
    .orderBy(asc(memberNameSql));
  return rows.map((r) => ({ id: r.id, name: memberName(r) }));
}
