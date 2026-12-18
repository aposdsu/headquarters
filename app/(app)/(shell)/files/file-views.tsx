"use client";

import { ArrowDown, ArrowUp, CircleAlert } from "lucide-react";
import Link from "next/link";
import type { MouseEvent, ReactNode } from "react";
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
import { KIND_WORDS } from "@/server/shared-files/kinds";
import type { ScreenRow } from "@/server/shared-files/screen";
import { FileMenu, managed, type FileAction } from "./file-actions";
import { FilePicture } from "./file-picture";
import { KindIcon } from "./kind-icon";

// The three ways the list shows its files: rows on phones and tablets, a table
// on desktop, and tiles (Large icons) at every width. Opening a file is a
// link to the same page with the file's address, so it works as any link does
// and Back closes the preview.

export type ViewProps = {
  files: ScreenRow[];
  path: string;
  address: FilesAddress;
  manage: boolean;
  /** A file's preview was opened from this list, from the file with this slug. */
  onOpen: (slug: string) => void;
  onAction: (action: FileAction) => void;
};

/** "Google Doc · Updated Mar 10", or "Web page · canva.com" for a link with no date of its own. */
function details(file: ScreenRow) {
  return file.updatedOn
    ? `${KIND_WORDS[file.kind]} · Updated ${file.updatedOn}`
    : `${KIND_WORDS[file.kind]} · ${file.site}`;
}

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
          onOpen(file.slug);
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
  file,
  onAction,
  className,
}: {
  file: ScreenRow;
  onAction: (action: FileAction) => void;
  className?: string;
}) {
  return (
    <FileMenu file={managed(file)} onChoose={onAction} className={className} />
  );
}

// ---- rows: phones and tablets ---------------------------------------------------------

export function Rows(props: ViewProps) {
  const { files, manage } = props;
  // The server draws rows before it knows the screen is a desktop's, which
  // shows a table with no pictures: its page would ask for every thumbnail.
  const hydrated = useHydrated();
  return (
    <ul>
      {files.map((file, i) => {
        const body = (
          <>
            <FilePicture
              src={hydrated ? file.picture : null}
              kind={file.kind}
              unavailable={file.unavailable}
            />
            <span className="min-w-0 flex-1">
              <span
                className={cn(
                  "line-clamp-2 break-words text-fg-default",
                  TYPE.itemTitle,
                )}
              >
                {file.name}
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
            </span>
          </>
        );
        const row = cn("flex items-start gap-3 px-4 py-3", manage && "pr-14");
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
                className={cn(row, "hover:bg-control-hover")}
              >
                {body}
              </OpenLink>
            )}
            {manage && (
              <Menu
                file={file}
                onAction={props.onAction}
                className="absolute top-1/2 right-2 -translate-y-1/2"
              />
            )}
          </li>
        );
      })}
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
  onSort: (sort: Sort) => void;
  children: ReactNode;
}) {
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

export function Table({
  onSort,
  ...props
}: ViewProps & { onSort: (sort: Sort) => void }) {
  const { files, address, manage } = props;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead className="bg-canvas-subtle">
          <tr className="border-b border-border-default">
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
            {manage && (
              <th scope="col" className="w-12">
                <span className="sr-only">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {files.map((file, i) => (
            <tr
              key={file.id}
              data-index={i}
              className="h-11 border-b border-border-muted last:border-b-0"
            >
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
                </span>
              </td>
              <td className="px-4 py-2 whitespace-nowrap">
                {KIND_WORDS[file.kind]}
              </td>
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
                  (file.updatedOn ?? (
                    <>
                      <span aria-hidden className="text-fg-muted">
                        –
                      </span>
                      <span className="sr-only">Not known</span>
                    </>
                  ))
                )}
                {manage && file.unavailable && (
                  <span className={cn("mt-1 block text-fg-muted", TYPE.small)}>
                    {adviceFor(file)}
                  </span>
                )}
              </td>
              {manage && (
                <td className="px-2">
                  <Menu file={file} onAction={props.onAction} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---- tiles: Large icons ------------------------------------------------------------------

export function Tiles(props: ViewProps) {
  const { files, manage } = props;
  return (
    <ul className="grid grid-cols-2 gap-3 p-3 md:grid-cols-3 lg:grid-cols-4">
      {files.map((file, i) => {
        const picture = (
          <FilePicture
            src={file.picture}
            kind={file.kind}
            unavailable={file.unavailable}
            iconClass="size-8"
            className="aspect-[4/3] w-full rounded-none border-b border-border-muted outline-none"
          />
        );
        const text = (
          <span
            className={cn(
              "block px-3 py-2",
              manage && "pr-11",
              !file.unavailable && "group-hover:bg-control-hover",
            )}
          >
            <span
              className={cn(
                "line-clamp-2 break-words text-fg-default",
                TYPE.small,
                "font-semibold",
              )}
            >
              {file.name}
            </span>
            <span className={cn("block text-fg-muted", TYPE.small)}>
              {file.unavailable ? (
                <StatusLabel variant="danger">{NO_LONGER}</StatusLabel>
              ) : file.updatedOn ? (
                `Updated ${file.updatedOn}`
              ) : (
                `${KIND_WORDS[file.kind]} · ${file.site}`
              )}
            </span>
          </span>
        );
        return (
          <li
            key={file.id}
            data-index={i}
            className="relative overflow-hidden rounded-md border border-border-muted"
          >
            {file.unavailable ? (
              <div>
                {picture}
                {text}
              </div>
            ) : (
              <OpenLink {...props} file={file} saysKind className="group block">
                {picture}
                {text}
              </OpenLink>
            )}
            {manage && (
              <Menu
                file={file}
                onAction={props.onAction}
                className="absolute right-1 bottom-1"
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
