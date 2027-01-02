"use client";

import { ArrowDown, ArrowUp, CircleAlert, Folder } from "lucide-react";
import Link from "next/link";
import {
  Fragment,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { MemberAvatar } from "@/components/ui/avatar";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { useHydrated } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import {
  addressHref,
  type FilesAddress,
  type Sort,
} from "@/server/shared-files/address";
import type { SharedFolderRow } from "@/server/shared-files/folders";
import { KIND_WORDS } from "@/server/shared-files/kinds";
import type { ScreenRow } from "@/server/shared-files/screen";
import type { ListItem } from "@/server/shared-files/stars";
import { DragHandle, DROP_TARGET } from "./drag-to-move";
import {
  FileMenu,
  managed,
  managedFolder,
  type FileAction,
  type ManagedItem,
} from "./file-actions";
import { FilePicture } from "./file-picture";
import {
  EveryoneStar,
  ForEveryone,
  StarButton,
  type StarredItem,
} from "./file-star";
import { KindIcon } from "./kind-icon";

// The three ways the list shows its folders and files: rows on phones and
// tablets, a table on desktop, and tiles (Large icons) at every width. Folders
// always come first. Opening a file is a link to the same page with the file's
// address, so it works as any link does and Back closes the preview; a folder
// has a page of its own.

/** Dragging a row by its handle; null where there's none (members, phones, tablets). */
export type Dragging = {
  start: (e: PointerEvent, item: ManagedItem) => void;
  draggedId: string | null;
} | null;

export type ViewProps = {
  /** In the order they're shown; tiles put each group's folders first. */
  items: ListItem[];
  /** A folder's own page. */
  folderHref: (slug: string) => string;
  /** The list looks inside folders, so each item says which one it's in. */
  saysFolder: boolean;
  drag: Dragging;
  path: string;
  address: FilesAddress;
  manage: boolean;
  /** Pressing a star asks whether it's for the member or for everyone. */
  canStarForEveryone: boolean;
  /** Tiles show what's starred for everyone as a group of its own, first. */
  everyoneFirst?: boolean;
  /** A file's preview was opened, from the file with this slug in this box. */
  onOpen: (slug: string, box: Element | null) => void;
  onAction: (action: FileAction) => void;
};

/** "Google Doc · Updated Mar 10", or "Web page · canva.com" for a link with no date of its own. */
function details(file: ScreenRow) {
  return file.updatedOn
    ? `${KIND_WORDS[file.kind]} · Updated ${file.updatedOn}`
    : `${KIND_WORDS[file.kind]} · ${file.site}`;
}

const foldersOf = (items: ListItem[]) =>
  items.filter((item) => item.type === "folder");
const filesOf = (items: ListItem[]) =>
  items.filter((item) => item.type === "file");

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "1 folder, 6 files · Updated Mar 14", or "Empty". */
function contents(folder: SharedFolderRow) {
  const held = [
    folder.folderCount ? count(folder.folderCount, "folder") : "",
    folder.fileCount ? count(folder.fileCount, "file") : "",
  ].filter(Boolean);
  if (!held.length) return "Empty";
  return (
    held.join(", ") + (folder.updatedOn ? ` · Updated ${folder.updatedOn}` : "")
  );
}

/** Which folder an item is in, where the list holds more than one folder's. */
function InFolder({
  item,
  saysFolder,
}: {
  item: { folderName: string | null };
  saysFolder: boolean;
}) {
  if (!saysFolder || !item.folderName) return null;
  return (
    <span className={cn("block text-fg-muted", TYPE.small)}>
      In {item.folderName}
    </span>
  );
}

/** What follows the name of something starred for everyone. */
function EveryoneMark({
  item,
  manage,
}: {
  item: StarredItem;
  manage: boolean;
}) {
  if (!item.starredForEveryone) return null;
  return (
    <>
      {/* Elsewhere the star is at the item's end. */}
      {manage && <EveryoneStar by={item.starredForEveryone.by} />}
      <ForEveryone />
    </>
  );
}

/** What a folder's row or tile carries, so a dragged row can be dropped on it. */
const dropOn = (folder: SharedFolderRow, drag: Dragging) =>
  drag ? { "data-drop": folder.id } : {};
const faded = (id: string, drag: Dragging) =>
  drag?.draggedId === id && "opacity-40";

const NO_LONGER = "No longer available";

/** What Manage shared files says under a file that no longer opens. */
const ADVICE = {
  drive:
    "Google can't open it anymore. Fix its sharing in Drive, or remove it.",
  link: "The link doesn't open anymore. Ask its owner to share it again, or remove it.",
};
const adviceFor = (file: ScreenRow) =>
  file.driveFileId ? ADVICE.drive : ADVICE.link;

/**
 * The link that opens a file's preview. A screen reader hears what the link
 * shows, then what pressing it does (and the kind, where the link doesn't show it).
 */
function OpenLink({
  file,
  path,
  address,
  onOpen,
  className,
  saysKind = false,
  children,
}: Pick<ViewProps, "path" | "address" | "onOpen"> & {
  file: ScreenRow;
  className?: string;
  saysKind?: boolean;
  children: ReactNode;
}) {
  return (
    <Link
      href={addressHref(path, { ...address, file: file.slug })}
      scroll={false}
      // A long list would ask for a page of every link in it.
      prefetch={false}
      data-opener={file.slug}
      onClick={(e: MouseEvent) => {
        // A new tab or window opens nothing in this one.
        if (!(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button)) {
          onOpen(file.slug, e.currentTarget.closest("section"));
        }
      }}
      className={className}
    >
      {children}
      <span className="sr-only">
        {saysKind ? `, ${KIND_WORDS[file.kind]}` : ""}, opens a preview
      </span>
    </Link>
  );
}

function Menu({
  item,
  onAction,
  className,
}: {
  item: ManagedItem;
  onAction: (action: FileAction) => void;
  className?: string;
}) {
  return <FileMenu item={item} onChoose={onAction} className={className} />;
}

// ---- rows: phones and tablets ---------------------------------------------------------

export function Rows(props: ViewProps) {
  const { items, folderHref, manage } = props;
  const row = "flex items-start gap-3 py-3 pr-14 pl-4";
  // The button's middle is level with the middle of the name's first line.
  const endAt = "absolute top-[3px] right-2";
  // The server draws rows before it knows the screen is a desktop's, which
  // shows a table with no pictures: its page would ask for every thumbnail.
  const hydrated = useHydrated();
  const folderRow = (folder: ListItem & { type: "folder" }) => (
    <li
      key={folder.id}
      className="relative border-t border-border-muted first:border-t-0"
    >
      <Link
        href={folderHref(folder.slug)}
        prefetch={false}
        className={cn(row, "focus-inside hover:bg-control-hover")}
      >
        <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-canvas-subtle outline outline-1 -outline-offset-1 outline-border-muted">
          <Folder aria-hidden className="size-4 text-fg-muted" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span
              className={cn(
                "line-clamp-2 break-words text-fg-default",
                TYPE.itemTitle,
              )}
            >
              {folder.name}
            </span>
            <EveryoneMark item={folder} manage={manage} />
          </span>
          <span className={cn("block text-fg-muted", TYPE.small)}>
            {contents(folder)}
          </span>
          <InFolder item={folder} saysFolder={props.saysFolder} />
        </span>
      </Link>
      {manage ? (
        <Menu
          item={managedFolder(folder)}
          onAction={props.onAction}
          className={endAt}
        />
      ) : (
        <StarButton
          item={folder}
          canStarForEveryone={props.canStarForEveryone}
          className={endAt}
        />
      )}
    </li>
  );
  const fileRow = (file: ListItem & { type: "file" }, i: number) => {
    const body = (
      <>
        <FilePicture
          src={hydrated ? file.picture : null}
          kind={file.kind}
          unavailable={file.unavailable}
        />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span
              className={cn(
                "line-clamp-2 break-words text-fg-default",
                TYPE.itemTitle,
              )}
            >
              {file.name}
            </span>
            <EveryoneMark item={file} manage={manage} />
          </span>
          {file.unavailable ? (
            <span
              className={cn(
                "mt-0.5 flex flex-wrap items-center gap-x-2 text-fg-muted",
                TYPE.small,
              )}
            >
              <StatusLabel variant="danger">{NO_LONGER}</StatusLabel>
              Added by {file.addedBy}, {file.addedOn}
            </span>
          ) : (
            <>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {details(file)}
              </span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                Added by {file.addedBy}, {file.addedOn}
              </span>
            </>
          )}
          {manage && file.unavailable && (
            <span className={cn("mt-1 block text-fg-muted", TYPE.small)}>
              {adviceFor(file)}
            </span>
          )}
          <InFolder item={file} saysFolder={props.saysFolder} />
        </span>
      </>
    );
    return (
      <li
        key={file.id}
        data-index={i}
        className="relative border-t border-border-muted first:border-t-0"
      >
        {file.unavailable ? (
          <div className={row}>{body}</div>
        ) : (
          <OpenLink
            {...props}
            file={file}
            className={cn(row, "focus-inside hover:bg-control-hover")}
          >
            {body}
          </OpenLink>
        )}
        {manage ? (
          <Menu
            item={managed(file)}
            onAction={props.onAction}
            className={endAt}
          />
        ) : (
          <StarButton
            item={file}
            canStarForEveryone={props.canStarForEveryone}
            className={endAt}
          />
        )}
      </li>
    );
  };
  const folderCount = foldersOf(items).length;
  return (
    <ul>
      {items.map((item, i) =>
        item.type === "folder"
          ? folderRow(item)
          : fileRow(item, i - folderCount),
      )}
    </ul>
  );
}

// ---- table: desktop ----------------------------------------------------------------------

const head = cn("h-9 px-4 text-left font-semibold text-fg-muted", TYPE.label);

function SortHeader({
  sort,
  address,
  onSort,
  children,
}: {
  sort: Sort;
  address: FilesAddress;
  onSort: ((sort: Sort) => void) | null;
  children: ReactNode;
}) {
  if (!onSort) {
    return (
      <th scope="col" className={cn(head, "whitespace-nowrap")}>
        {children}
      </th>
    );
  }
  const on = address.sort === sort;
  return (
    <th
      scope="col"
      aria-sort={
        on ? (address.dir === "asc" ? "ascending" : "descending") : "none"
      }
      className={head}
    >
      <button
        type="button"
        onClick={() => onSort(sort)}
        className="inline-flex items-center gap-1 whitespace-nowrap hover:text-fg-default"
      >
        {children}
        {on &&
          (address.dir === "asc" ? (
            <ArrowUp aria-hidden className="size-3" />
          ) : (
            <ArrowDown aria-hidden className="size-3" />
          ))}
      </button>
    </th>
  );
}

function NotKnown() {
  return (
    <>
      <span aria-hidden className="text-fg-muted">
        –
      </span>
      <span className="sr-only">Not known</span>
    </>
  );
}

export function Table({
  onSort,
  ...props
}: ViewProps & {
  /** Null where the list has an order of its own. */
  onSort: ((sort: Sort) => void) | null;
}) {
  const { items, folderHref, address, manage, drag } = props;
  const handle = (item: ManagedItem) =>
    drag && (
      <td className="p-0">
        <DragHandle item={item} onStart={drag.start} className="h-11 w-8" />
      </td>
    );
  const folderRow = (folder: ListItem & { type: "folder" }) => (
    <tr
      key={folder.id}
      {...dropOn(folder, drag)}
      className={cn(
        "h-11 border-b border-border-muted last:border-b-0",
        DROP_TARGET,
        faded(folder.id, drag),
      )}
    >
      {handle(managedFolder(folder))}
      <td className="px-4 py-2">
        <span className="flex items-center gap-2">
          <Folder aria-hidden className="size-4 shrink-0 text-fg-muted" />
          <Link
            href={folderHref(folder.slug)}
            prefetch={false}
            className={cn("text-link", TYPE.itemTitle)}
          >
            {folder.name}
          </Link>
          <EveryoneMark item={folder} manage={manage} />
        </span>
        <span className="block pl-6">
          <InFolder item={folder} saysFolder={props.saysFolder} />
        </span>
      </td>
      <td className="px-4 py-2 whitespace-nowrap">Folder</td>
      <td className="px-4 py-2 whitespace-nowrap">
        {folder.addedBy ? (
          <span className="flex items-center gap-2">
            <MemberAvatar initials={folder.addedByInitials} size={24} />
            {folder.addedBy}
          </span>
        ) : (
          <NotKnown />
        )}
      </td>
      <td className="px-4 py-2 whitespace-nowrap">{folder.addedOn}</td>
      <td className="px-4 py-2 whitespace-nowrap">
        {folder.updatedOn ?? <NotKnown />}
      </td>
      <td className="px-2">
        {manage ? (
          <Menu item={managedFolder(folder)} onAction={props.onAction} />
        ) : (
          <StarButton
            item={folder}
            canStarForEveryone={props.canStarForEveryone}
          />
        )}
      </td>
    </tr>
  );
  const fileRow = (file: ListItem & { type: "file" }, i: number) => (
    <tr
      key={file.id}
      data-index={i}
      className={cn(
        "h-11 border-b border-border-muted last:border-b-0",
        faded(file.id, drag),
      )}
    >
      {handle(managed(file))}
      <td className="px-4 py-2">
        <span className="flex items-center gap-2">
          {file.unavailable ? (
            <>
              <CircleAlert
                aria-hidden
                className="size-4 shrink-0 text-danger-fg"
              />
              <span className={TYPE.itemTitle}>{file.name}</span>
            </>
          ) : (
            <>
              <KindIcon kind={file.kind} className="size-4 shrink-0" />
              <OpenLink
                {...props}
                file={file}
                saysKind
                className={cn("text-link", TYPE.itemTitle)}
              >
                {file.name}
              </OpenLink>
            </>
          )}
          <EveryoneMark item={file} manage={manage} />
        </span>
        <span className="block pl-6">
          <InFolder item={file} saysFolder={props.saysFolder} />
        </span>
      </td>
      <td className="px-4 py-2 whitespace-nowrap">{KIND_WORDS[file.kind]}</td>
      <td className="px-4 py-2 whitespace-nowrap">
        <span className="flex items-center gap-2">
          <MemberAvatar initials={file.addedByInitials} size={24} />
          {file.addedBy}
        </span>
      </td>
      <td className="px-4 py-2 whitespace-nowrap">{file.addedOn}</td>
      <td className="px-4 py-2 whitespace-nowrap">
        {file.unavailable ? (
          <StatusLabel variant="danger">{NO_LONGER}</StatusLabel>
        ) : (
          (file.updatedOn ?? <NotKnown />)
        )}
        {manage && file.unavailable && (
          <span className={cn("mt-1 block text-fg-muted", TYPE.small)}>
            {adviceFor(file)}
          </span>
        )}
      </td>
      <td className="px-2">
        {manage ? (
          <Menu item={managed(file)} onAction={props.onAction} />
        ) : (
          <StarButton
            item={file}
            canStarForEveryone={props.canStarForEveryone}
          />
        )}
      </td>
    </tr>
  );
  const folderCount = foldersOf(items).length;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead className="bg-canvas-subtle">
          <tr className="border-b border-border-default">
            {drag && <td className="w-8" />}
            <SortHeader sort="name" address={address} onSort={onSort}>
              Name
            </SortHeader>
            <th scope="col" className={head}>
              Kind
            </th>
            <th scope="col" className={head}>
              Added by
            </th>
            <SortHeader sort="added" address={address} onSort={onSort}>
              Added
            </SortHeader>
            <SortHeader sort="updated" address={address} onSort={onSort}>
              Last updated
            </SortHeader>
            <th scope="col" className="w-12">
              <span className="sr-only">{manage ? "Actions" : "Star"}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, i) =>
            item.type === "folder"
              ? folderRow(item)
              : fileRow(item, i - folderCount),
          )}
        </tbody>
      </table>
    </div>
  );
}

// ---- tiles: Large icons ------------------------------------------------------------------

const GRID = "grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4";
/** A tile's handle shows while the pointer or the keyboard is on the tile. */
const TILE_HANDLE =
  "size-6 rounded-md bg-canvas opacity-0 group-focus-within/tile:opacity-100 group-hover/tile:opacity-100";

export function Tiles(props: ViewProps) {
  const { items, everyoneFirst } = props;
  const groups = everyoneFirst
    ? [
        items.filter((item) => item.starredForEveryone),
        items.filter((item) => !item.starredForEveryone),
      ]
    : [items];
  return (
    <div className="flex flex-col gap-3 p-3">
      {groups.map((group, i) => (
        <Fragment key={i}>
          {foldersOf(group).length > 0 && (
            <FolderTiles {...props} items={group} />
          )}
          {filesOf(group).length > 0 && <FileTiles {...props} items={group} />}
        </Fragment>
      ))}
    </div>
  );
}

function FolderTiles({
  items,
  folderHref,
  saysFolder,
  manage,
  canStarForEveryone,
  drag,
  onAction,
}: ViewProps) {
  return (
    <ul className={GRID}>
      {foldersOf(items).map((folder) => (
        <li
          key={folder.id}
          {...dropOn(folder, drag)}
          className={cn(
            "group/tile relative overflow-hidden rounded-md border border-border-muted",
            DROP_TARGET,
            faded(folder.id, drag),
          )}
        >
          <Link
            href={folderHref(folder.slug)}
            prefetch={false}
            className="flex h-full flex-col px-3 pb-2 focus-inside hover:bg-control-hover"
          >
            {/* With only the name, the tile is 48px tall. */}
            <span className="-mb-2 flex h-[46px] items-center gap-2 pr-8">
              <Folder
                aria-hidden
                className={cn(
                  "size-5 shrink-0 text-fg-muted",
                  drag &&
                    "group-focus-within/tile:opacity-0 group-hover/tile:opacity-0",
                )}
              />
              <span
                className={cn(
                  "truncate text-fg-default",
                  TYPE.small,
                  "font-semibold",
                )}
              >
                {folder.name}
              </span>
              {manage && folder.starredForEveryone && (
                <EveryoneStar by={folder.starredForEveryone.by} />
              )}
            </span>
            {folder.starredForEveryone && (
              <ForEveryone className="self-start" />
            )}
            <InFolder item={folder} saysFolder={saysFolder} />
          </Link>
          {drag && (
            <DragHandle
              item={managedFolder(folder)}
              onStart={drag.start}
              // In the folder icon's place, which hides meanwhile.
              className={cn(
                TILE_HANDLE,
                "absolute top-[13px] left-3 size-5 bg-transparent",
              )}
            />
          )}
          <span className="absolute top-0 right-1 flex h-[46px] items-center">
            {manage ? (
              <Menu item={managedFolder(folder)} onAction={onAction} />
            ) : (
              <StarButton
                item={folder}
                canStarForEveryone={canStarForEveryone}
              />
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

function FileTiles(props: ViewProps) {
  const { items, manage, drag } = props;
  return (
    <ul className={GRID}>
      {filesOf(items).map((file, i) => {
        const picture = (
          <FilePicture
            src={file.picture}
            kind={file.kind}
            unavailable={file.unavailable}
            iconClass="size-8"
            // Beneath the link's focus ring, which goes round the whole tile.
            className="-z-1 aspect-[4/3] w-full rounded-none border-b border-border-muted outline-none"
          />
        );
        const text = (
          <span
            className={cn(
              "block flex-1 py-2 pr-11 pl-3",
              !file.unavailable && "group-hover:bg-control-hover",
            )}
          >
            <span className="flex items-start gap-1">
              <span
                className={cn(
                  "line-clamp-2 min-w-0 break-words text-fg-default",
                  TYPE.small,
                  "font-semibold",
                )}
              >
                {file.name}
              </span>
              {manage && file.starredForEveryone && (
                <EveryoneStar
                  by={file.starredForEveryone.by}
                  className="mt-0.5"
                />
              )}
            </span>
            <span className={cn("block text-fg-muted", TYPE.small)}>
              {file.unavailable || file.starredForEveryone ? (
                <span className="flex flex-wrap gap-1">
                  {file.unavailable && (
                    <StatusLabel variant="danger">{NO_LONGER}</StatusLabel>
                  )}
                  {file.starredForEveryone && <ForEveryone />}
                </span>
              ) : file.updatedOn ? (
                `Updated ${file.updatedOn}`
              ) : (
                `${KIND_WORDS[file.kind]} · ${file.site}`
              )}
            </span>
            <InFolder item={file} saysFolder={props.saysFolder} />
          </span>
        );
        return (
          <li
            key={file.id}
            data-index={i}
            className={cn(
              "group/tile relative isolate overflow-hidden rounded-md border border-border-muted",
              faded(file.id, drag),
            )}
          >
            {file.unavailable ? (
              <div>
                {picture}
                {text}
              </div>
            ) : (
              <OpenLink
                {...props}
                file={file}
                saysKind
                className="group flex h-full flex-col focus-inside"
              >
                {picture}
                {text}
              </OpenLink>
            )}
            {drag && (
              <DragHandle
                item={managed(file)}
                onStart={drag.start}
                className={cn(TILE_HANDLE, "absolute top-1 left-1")}
              />
            )}
            {manage ? (
              <Menu
                item={managed(file)}
                onAction={props.onAction}
                className="absolute right-1 bottom-1"
              />
            ) : (
              <StarButton
                item={file}
                canStarForEveryone={props.canStarForEveryone}
                className="absolute right-1 bottom-1"
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
