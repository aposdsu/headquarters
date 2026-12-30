import type { Database } from "../db/index.ts";
import type { LinkPreview } from "../links/preview.ts";
import { previewFor } from "../links/previews.ts";
import { readableUrl } from "../../lib/links/address.ts";
import { narrowed, type FilesAddress } from "./address.ts";
import {
  foldersIn,
  foldersInOrder,
  loadFolderTree,
  type FolderChoice,
  type FolderStep,
  type SharedFolderRow,
} from "./folders.ts";
import {
  listSharedFiles,
  sharedFileAdders,
  sharedFileBySlug,
  type SharedFileRow,
} from "./list.ts";
import { pictureSrc } from "./picture-src.ts";
import { viewerUrl } from "./viewer.ts";
import { allIn } from "../in-turn.ts";

// Everything the Shared files and Manage shared files pages need for one
// address: the folders and rows the list holds so far, how many files match,
// who added them, and the file open in the preview with its neighbours.

/** A row with the address its picture comes from (null: show the kind's icon). */
export type ScreenRow = SharedFileRow & { picture: string | null };

/** What the preview shows of the file. */
export type PreviewBody =
  | { type: "frame"; src: string }
  | { type: "image"; src: string }
  | { type: "card"; preview: LinkPreview | null }
  | { type: "none" };

export type Opened = {
  file: SharedFileRow;
  body: PreviewBody;
  /** Where it stands among the files that open ("2 of 8"); null when the list's filters leave it out. */
  position: { at: number; of: number } | null;
  /** The slugs of the nearest files that open on either side, in the list's order. */
  previous: string | null;
  next: string | null;
};

/** The folder a page shows, with the path from the top level down to it. */
export type OpenFolder = FolderStep & { path: FolderStep[] };

export type FilesScreen = {
  /** The folder the page is for; null at the top level. */
  folder: OpenFolder | null;
  /** The folders in it, before the files; none while a search or filter is on. */
  folders: SharedFolderRow[];
  /** Everywhere a file or folder can move to, each folder after the one it sits in. */
  places: FolderChoice[];
  /** How many files match the search and filters. */
  total: number;
  /** The first rows of the list: as many as the address asks to show, up to the page it is on. */
  rows: ScreenRow[];
  adders: { id: string; name: string }[];
  /** The chapter has at least one shared file or folder, whatever the search and filters say. */
  anyFiles: boolean;
  opened: Opened | null;
};

async function bodyOf(
  db: Database,
  memberId: string,
  file: SharedFileRow,
): Promise<PreviewBody> {
  if (file.kind === "image") {
    const src = pictureSrc(file, "full");
    if (src) return { type: "image", src };
  }
  const frame = viewerUrl(file);
  if (frame) return { type: "frame", src: frame };
  if (file.kind === "page") {
    const address = readableUrl(file.url);
    return {
      type: "card",
      preview: address ? await previewFor(db, memberId, address) : null,
    };
  }
  return { type: "none" };
}

async function openedFor(
  db: Database,
  memberId: string,
  all: SharedFileRow[],
  slug: string,
): Promise<Opened | null> {
  const listed = all.find((f) => f.slug === slug);
  const file = listed ?? (await sharedFileBySlug(db, slug));
  // A file that no longer opens opens nothing, and so does one that isn't there.
  if (!file || file.unavailable) return null;
  const openable = all.filter((f) => !f.unavailable);
  const at = openable.findIndex((f) => f.slug === file.slug);
  return {
    file,
    body: await bodyOf(db, memberId, file),
    position: at < 0 ? null : { at: at + 1, of: openable.length },
    previous: at > 0 ? openable[at - 1]!.slug : null,
    next: at >= 0 && at < openable.length - 1 ? openable[at + 1]!.slug : null,
  };
}

export async function loadFilesScreen(
  db: Database,
  memberId: string,
  address: FilesAddress,
  folder: OpenFolder | null = null,
): Promise<FilesScreen> {
  const folderId = folder?.id ?? null;
  const [all, adders, tree] = await allIn(db, [
    async () => listSharedFiles(db, { ...address, folderId, memberId }),
    async () => sharedFileAdders(db),
    async () => loadFolderTree(db, memberId),
  ]);
  const held = Math.max(address.show, address.page * address.size);
  return {
    folder,
    folders: narrowed(address) ? [] : foldersIn(tree, folderId, address),
    places: foldersInOrder(tree),
    total: all.length,
    rows: all
      .slice(0, held)
      .map((f) => ({ ...f, picture: pictureSrc(f, "thumbnail") })),
    adders,
    anyFiles: adders.length > 0 || tree.byId.size > 0,
    opened: address.file
      ? await openedFor(db, memberId, all, address.file)
      : null,
  };
}
