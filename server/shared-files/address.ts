import { isUuid } from "../../lib/uuid.ts";
import { isFileKind, type FileKind } from "./kinds.ts";

// What the Shared files page's address says about the list: the search, the
// filters, the sort, the view, the page and the file open in the preview.
// Everything that shapes the list is in the address, so Back, a refresh and a
// shared link show the same rows. Nothing here reads the database or the
// request, so the browser can import it.

export const SORTS = ["added", "name", "updated"] as const;
export type Sort = (typeof SORTS)[number];

/** The sort's words, in the Sort menu and the box header. */
export const SORT_WORDS: Record<Sort, string> = {
  added: "Date added",
  name: "Name",
  updated: "Last updated",
};

export const STATUSES = ["opens", "gone"] as const;
export type Status = (typeof STATUSES)[number];

export const VIEWS = ["list", "icons"] as const;
export type View = (typeof VIEWS)[number];

export const PAGE_SIZES = [25, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZES)[number];

/** Rows a phone shows to begin with, and adds with each "Show more". */
export const PHONE_STEP = 50;
/** The most rows a phone's "Show more" can reach in one address. */
export const PHONE_MOST = 1000;

export type Direction = "asc" | "desc";

/** The way each sort runs first: names A to Z, dates newest first. */
export const firstDirection = (sort: Sort): Direction =>
  sort === "name" ? "asc" : "desc";

export type FilesAddress = {
  /** What the member typed in "Search files". */
  q: string;
  kind: FileKind | "";
  /** The id of the member who added the files. */
  by: string;
  status: Status | "";
  sort: Sort;
  dir: Direction;
  /** Empty when the address doesn't say: the member's kept choice, else list. */
  view: View | "";
  /** Desktop's page, from 1, and how many rows it holds. */
  page: number;
  size: PageSize;
  /** Phones' rows so far. */
  show: number;
  /** The slug of the file open in the preview. */
  file: string;
};

type Params = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined) =>
  typeof v === "string" ? v : "";
const choice = <T extends string>(
  list: readonly T[],
  v: string,
): T | undefined => list.find((x) => x === v);

export function parseAddress(params: Params): FilesAddress {
  const sort = choice(SORTS, one(params.sort)) ?? "added";
  const size = PAGE_SIZES.find((s) => String(s) === one(params.size)) ?? 50;
  const kind = one(params.kind);
  return {
    q: one(params.q).trim().slice(0, 200),
    kind: isFileKind(kind) ? kind : "",
    by: isUuid(one(params.by)) ? one(params.by) : "",
    status: choice(STATUSES, one(params.status)) ?? "",
    sort,
    dir:
      choice(["asc", "desc"] as const, one(params.dir)) ?? firstDirection(sort),
    view: choice(VIEWS, one(params.view)) ?? "",
    page: Math.max(1, Math.floor(Number(one(params.page))) || 1),
    size,
    show: Math.min(
      PHONE_MOST,
      Math.max(PHONE_STEP, Math.floor(Number(one(params.show))) || PHONE_STEP),
    ),
    file: one(params.file).slice(0, 100),
  };
}

/** The page's address for a list: only what differs from the start is written. */
export function addressHref(
  path: string,
  address: Partial<FilesAddress>,
): string {
  const a = { ...parseAddress({}), ...address };
  // A sort named without a direction runs the way it runs first.
  if (!address.dir) a.dir = firstDirection(a.sort);
  const q = new URLSearchParams();
  if (a.q) q.set("q", a.q);
  if (a.kind) q.set("kind", a.kind);
  if (a.by) q.set("by", a.by);
  if (a.status) q.set("status", a.status);
  if (a.sort !== "added") q.set("sort", a.sort);
  if (a.dir !== firstDirection(a.sort)) q.set("dir", a.dir);
  if (a.view) q.set("view", a.view);
  if (a.page > 1) q.set("page", String(a.page));
  if (a.size !== 50) q.set("size", String(a.size));
  if (a.show > PHONE_STEP) q.set("show", String(a.show));
  if (a.file) q.set("file", a.file);
  return q.size ? `${path}?${q}` : path;
}

/** A search or a filter is on, so the list looks inside folders and shows files only. */
export const narrowed = (
  a: Pick<FilesAddress, "q" | "kind" | "by" | "status">,
) => a.q !== "" || filtersOn(a) > 0;

/** How many of the list's filters are on, for the Filter button's counter. */
export function filtersOn(a: Pick<FilesAddress, "kind" | "by" | "status">) {
  return Number(!!a.kind) + Number(!!a.by) + Number(!!a.status);
}
