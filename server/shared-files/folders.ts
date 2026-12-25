import { asc, count, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import { members, sharedFileFolders, sharedFiles } from "../db/schema.ts";
import { memberInitials, memberName } from "../members/name.ts";
import type { FilesAddress } from "./address.ts";
import { everyoneStar, starredBy, type Starred } from "./starred.ts";
import { allIn } from "../in-turn.ts";

// The folders that group shared files. They're HQ's own: nothing here reads or
// changes Google Drive. A chapter has tens of folders, so a page reads them
// all at once and works out paths, counts and what's inside what from that.

/** One folder as the list shows it. Dates are already worded in the chapter's time zone. */
export type SharedFolderRow = Starred & {
  id: string;
  /** What the address names it: /files/<slug>. */
  slug: string;
  name: string;
  /** The folder it's in; null at the top level. */
  parentId: string | null;
  folderName: string | null;
  /** What's directly in it, as opening it shows. */
  fileCount: number;
  folderCount: number;
  /** Everything in it and in the folders inside it, as removing it takes. */
  allFiles: number;
  allFolders: number;
  /** Null once the member who made it is gone from HQ. */
  addedBy: string | null;
  addedByInitials: string;
  /** "Mar 2" */
  addedOn: string;
  /** The newest change to any file in it or below it, "Mar 14"; null when it holds none. */
  updatedOn: string | null;
};

export type FolderStep = { id: string; slug: string; name: string };

type Node = SharedFolderRow & { createdAt: Date; updatedAt: Date | null };

export type FolderTree = {
  byId: Map<string, Node>;
  children: Map<string | null, Node[]>;
};

const newest = (a: Date | null, b: Date | null) => (!a || (b && b > a) ? b : a);

/** Every folder, with its counts and newest change, and this member's own stars. */
export async function loadFolderTree(
  db: Database,
  memberId?: string,
): Promise<FolderTree> {
  const { timeZone } = await getChapterSettings(db);
  const starrer = alias(members, "starrer");
  const [folders, held] = await allIn(db, [
    async () =>
      db
        .select({
          id: sharedFileFolders.id,
          slug: sharedFileFolders.slug,
          name: sharedFileFolders.name,
          parentId: sharedFileFolders.parentId,
          createdAt: sharedFileFolders.createdAt,
          maker: {
            firstName: members.firstName,
            preferredFirstName: members.preferredFirstName,
            lastName: members.lastName,
          },
          starred: starredBy(memberId, { folderId: sharedFileFolders.id }),
          everyoneAt: sharedFileFolders.starredForEveryoneAt,
          starrer: {
            firstName: starrer.firstName,
            preferredFirstName: starrer.preferredFirstName,
            lastName: starrer.lastName,
          },
        })
        .from(sharedFileFolders)
        .leftJoin(members, eq(members.id, sharedFileFolders.createdByMemberId))
        .leftJoin(
          starrer,
          eq(starrer.id, sharedFileFolders.starredForEveryoneByMemberId),
        )
        .orderBy(
          asc(sql`lower(${sharedFileFolders.name})`),
          asc(sharedFileFolders.id),
        ),
    async () =>
      db
        .select({
          folderId: sharedFiles.folderId,
          files: count(),
          // Being added is a change too, and the only one a link has.
          updatedAt:
            sql`max(greatest(${sharedFiles.addedAt}, ${sharedFiles.fileModifiedAt}))`.mapWith(
              sharedFiles.addedAt,
            ),
        })
        .from(sharedFiles)
        .groupBy(sharedFiles.folderId),
  ]);
  const inFolder = new Map(held.map((h) => [h.folderId, h]));

  const names = new Map(folders.map((f) => [f.id, f.name]));
  const tree: FolderTree = { byId: new Map(), children: new Map() };
  for (const f of folders) {
    const own = inFolder.get(f.id);
    const node: Node = {
      id: f.id,
      slug: f.slug,
      name: f.name,
      parentId: f.parentId,
      folderName: f.parentId ? (names.get(f.parentId) ?? null) : null,
      starred: f.starred,
      starredForEveryone: everyoneStar(f),
      fileCount: own?.files ?? 0,
      folderCount: 0,
      allFiles: own?.files ?? 0,
      allFolders: 0,
      addedBy: f.maker ? memberName(f.maker) : null,
      addedByInitials: f.maker ? memberInitials(f.maker) : "",
      addedOn: formatChapterTime(f.createdAt, timeZone, "MMM d"),
      updatedOn: null,
      createdAt: f.createdAt,
      updatedAt: own?.updatedAt ?? null,
    };
    tree.byId.set(f.id, node);
    tree.children.set(f.parentId, [
      ...(tree.children.get(f.parentId) ?? []),
      node,
    ]);
  }
  const addUp = (node: Node) => {
    for (const child of tree.children.get(node.id) ?? []) {
      addUp(child);
      node.folderCount += 1;
      node.allFolders += 1 + child.allFolders;
      node.allFiles += child.allFiles;
      node.updatedAt = newest(node.updatedAt, child.updatedAt);
    }
    node.updatedOn = node.updatedAt
      ? formatChapterTime(node.updatedAt, timeZone, "MMM d")
      : null;
  };
  for (const top of tree.children.get(null) ?? []) addUp(top);
  return tree;
}

/** The folder and every folder inside it, however deep. */
export function withFoldersInside(
  tree: FolderTree,
  folderId: string,
): string[] {
  const ids = [folderId];
  // The list grows while it's walked, so each folder found is looked into too.
  for (const id of ids) {
    ids.push(...(tree.children.get(id) ?? []).map((f) => f.id));
  }
  return ids;
}

/** From the top level down to the folder itself. */
export function pathTo(tree: FolderTree, folderId: string): FolderStep[] {
  const path: FolderStep[] = [];
  let at = tree.byId.get(folderId);
  while (at) {
    path.unshift({ id: at.id, slug: at.slug, name: at.name });
    at = at.parentId ? tree.byId.get(at.parentId) : undefined;
  }
  return path;
}

/** The folders directly in one place, in the order the files are sorted in. */
export function foldersIn(
  tree: FolderTree,
  parentId: string | null,
  { sort, dir }: Pick<FilesAddress, "sort" | "dir">,
): SharedFolderRow[] {
  // Already by name, which settles ties.
  const here = tree.children.get(parentId) ?? [];
  const way = dir === "asc" ? 1 : -1;
  if (sort === "name") return way === 1 ? here : here.toReversed();
  if (sort === "added") {
    return here.toSorted((a, b) => way * (+a.createdAt - +b.createdAt));
  }
  // A folder with nothing in it has no change: it comes after the rest.
  return here.toSorted((a, b) =>
    a.updatedAt && b.updatedAt
      ? way * (+a.updatedAt - +b.updatedAt)
      : Number(!a.updatedAt) - Number(!b.updatedAt),
  );
}

export type FolderChoice = {
  id: string;
  name: string;
  parentId: string | null;
  /** How many folders it sits in. */
  depth: number;
};

/** Every folder, each right after the one it sits in: the Move to list. */
export function foldersInOrder(
  tree: FolderTree,
  parentId: string | null = null,
  depth = 0,
): FolderChoice[] {
  return (tree.children.get(parentId) ?? []).flatMap((f) => [
    { id: f.id, name: f.name, parentId: f.parentId, depth },
    ...foldersInOrder(tree, f.id, depth + 1),
  ]);
}

/** The folders directly in `folderId` (null: the top level), in the sort's order. */
export async function listSharedFolders(
  db: Database,
  {
    folderId,
    ...sorted
  }: { folderId: string | null } & Pick<FilesAddress, "sort" | "dir">,
): Promise<SharedFolderRow[]> {
  return foldersIn(await loadFolderTree(db), folderId, sorted);
}

/** The folder an address names, with the path from the top level down to it, or null. */
export async function folderBySlug(
  db: Database,
  slug: string,
): Promise<(FolderStep & { path: FolderStep[] }) | null> {
  const [folder] = await db
    .select({
      id: sharedFileFolders.id,
      slug: sharedFileFolders.slug,
      name: sharedFileFolders.name,
    })
    .from(sharedFileFolders)
    .where(eq(sharedFileFolders.slug, slug));
  if (!folder) return null;
  return { ...folder, path: pathTo(await loadFolderTree(db), folder.id) };
}
