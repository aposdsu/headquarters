"use client";

import { Folder, LayoutGrid, List } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useOptimistic,
  useRef,
  useState,
  useTransition,
} from "react";
import { toast } from "sonner";
import { BreadcrumbPath } from "@/components/ui/breadcrumb-path";
import { ByWidth } from "@/components/ui/by-width";
import { Button } from "@/components/ui/button";
import { IconSegmentedControl } from "@/components/ui/segmented-control";
import { TYPE } from "@/components/ui/type";
import { SearchField } from "@/components/ui/search-field";
import { useLeaving } from "@/lib/use-leaving";
import { DESKTOP, TABLET_UP, useMedia } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import {
  PAGE_SIZES,
  PHONE_MOST,
  PHONE_STEP,
  SORT_WORDS,
  addressHref,
  filtersOn,
  firstDirection,
  narrowed,
  parseAddress,
  type FilesAddress,
  type Sort,
  type View,
} from "@/server/shared-files/address";
import type { FilesScreen } from "@/server/shared-files/screen";
import type { ListItem } from "@/server/shared-files/stars";
import { Pagination, type PageSize } from "../members/pagination";
import { useDragToMove } from "./drag-to-move";
import { FileActionDialog, type FileAction } from "./file-actions";
import {
  Chips,
  DesktopFilters,
  FilterPopover,
  FilterSheet,
  SortMenu,
  type Change,
} from "./file-filters";
import { FilePreview } from "./file-preview";
import { saveStarForEveryone } from "./file-star";
import { Rows, Table, Tiles, type ViewProps } from "./file-views";
import { MoveDialog, moveTo, placesFor } from "./move-dialog";
import { useNewVersion } from "./new-version";
import { useStarFocus } from "./use-star-focus";

// One folder of the shared files, or the top level, the same for everyone;
// Manage shared files draws it too, with the "…" menu on each file and folder
// and, on desktop, a handle to drag it into another folder by. Everything that
// shapes the list is in the address (the search, the filters, the sort, the
// view, the page and the file open in the preview), so the server reads the
// files for it and Back, a refresh and a shared link show the same thing. This
// component only asks for another address.

const SEARCH_WAIT_MS = 250;

/** The list's address, with the view settled: what the member asked for, else what they kept, else List. */
export type ListAddress = Omit<FilesAddress, "view"> & { view: View };

const VIEWS = [
  { value: "list", label: "List", icon: List },
  { value: "icons", label: "Large icons", icon: LayoutGrid },
] as const;

const box = "overflow-hidden rounded-md border border-border-default bg-canvas";

function Empty({ title, text }: { title: string; text?: string }) {
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-2 p-8 text-center",
        TYPE.body,
      )}
    >
      <Folder aria-hidden className="size-6 text-fg-muted" />
      <h2 className={TYPE.sectionTitle}>{title}</h2>
      {text && <p className="text-fg-muted">{text}</p>}
    </div>
  );
}

/** The items as tiles, or as a table on desktop and rows elsewhere. */
function Items({
  view,
  desktop,
  onSort,
  ...props
}: ViewProps & {
  view: View;
  desktop: boolean;
  onSort: ((sort: Sort) => void) | null;
}) {
  if (view === "icons") return <Tiles {...props} />;
  return desktop ? <Table {...props} onSort={onSort} /> : <Rows {...props} />;
}

/** The page a list is on, or its folder's own page. */
const pageOf = (base: string, slug?: string) =>
  slug ? `${base}/${slug}` : base;

export function FilesList({
  path: base,
  manage,
  address,
  screen,
  starred = [],
  canStarForEveryone = false,
  saveView,
}: {
  /** The top level's page: /files or /files/manage. */
  path: string;
  manage: boolean;
  address: ListAddress;
  screen: FilesScreen;
  /** What the Starred box holds; with nothing in it there's no box. */
  starred?: ListItem[];
  canStarForEveryone?: boolean;
  /** Keeps the member's choice of view; null where there's nothing to keep it in. */
  saveView: ((view: View) => Promise<unknown>) | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  // What the member has asked for, shown and built on at once while the
  // server answers, so a second choice made before the first has arrived keeps it.
  const [asked, ask] = useOptimistic(address);
  const latest = useRef(asked);
  useEffect(() => {
    latest.current = asked;
  });
  const desktop = useMedia(DESKTOP, false);
  const tablet = useMedia(TABLET_UP, false);
  const { folder, folders, places, total, rows, adders, anyFiles, opened } =
    screen;
  const path = pageOf(base, folder?.slug);
  // Whether the files shown come from more than the one folder.
  const searching = narrowed(address);
  const listed = folders.length + total;

  const [panel, setPanel] = useState(false);
  const [action, setAction] = useState<FileAction | null>(null);
  const newVersion = useNewVersion();
  function act(next: FileAction) {
    if (next.kind === "new-version") newVersion.choose(next.item);
    else if (next.kind === "star-for-everyone") {
      void saveStarForEveryone(next.item, !next.item.starredForEveryone);
    } else setAction(next);
  }
  // The preview a member just closed hides at once, before the address catches up.
  const [dismissed, setDismissed] = useState("");
  const openedSlug = opened?.file.slug ?? "";
  if (dismissed && dismissed !== openedSlug) setDismissed("");
  const shown = opened && opened.file.slug !== dismissed ? opened : null;
  // Whether the preview was opened from this list, so closing it can go Back,
  // and which file's row or tile gets focus back.
  const openedHere = useRef(false);
  const opener = useRef<{ slug: string; box: Element | null }>({
    slug: "",
    box: null,
  });

  // ---- search: the address follows the field a moment after typing stops ----
  const [query, setQuery] = useState(address.q);
  const typed = query.trim();
  const sent = useRef(new Set<string>());
  const wait = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** The search typed so far goes with any other move, so nothing clicked before the pause is lost. */
  function takeTyped(): string {
    clearTimeout(wait.current);
    if (typed !== address.q) sent.current.add(typed);
    return typed;
  }

  /** Moves to another address; whatever it doesn't name stays as it is, but no file is open. */
  const go = (change: Change, how: "push" | "replace" = "replace") => {
    const q = change.q ?? takeTyped();
    const next = { ...asked, q, file: "", ...change };
    start(() => {
      ask({ ...next, view: next.view || asked.view });
      router[how](addressHref(path, next));
    });
  };
  /** A change to what the list holds starts it over from its first rows. */
  const reshape = (change: Change) =>
    go({ ...change, page: 1, show: PHONE_STEP });

  useEffect(() => {
    // An address the member didn't ask for (Back, Clear search) replaces what's typed.
    if (sent.current.has(address.q)) sent.current.clear();
    else setQuery(address.q);
  }, [address.q]);
  // The pause's timer calls the latest `reshape`, which sees the latest address.
  const search = useRef(reshape);
  useEffect(() => {
    search.current = reshape;
  });
  useEffect(() => {
    if (typed === address.q) return;
    wait.current = setTimeout(() => search.current({}), SEARCH_WAIT_MS);
    return () => clearTimeout(wait.current);
    // Only the typing restarts the pause.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);
  useLeaving(() => clearTimeout(wait.current));

  function sortTo(sort: Sort) {
    reshape({
      sort,
      dir:
        sort === asked.sort
          ? asked.dir === "asc"
            ? "desc"
            : "asc"
          : firstDirection(sort),
    });
  }
  const clearFilters = () => reshape({ kind: "", by: "", status: "" });
  const searchField = useRef<HTMLInputElement>(null);
  function clearSearch() {
    setQuery("");
    reshape({ q: "" });
    searchField.current?.focus();
  }
  function chooseView(view: View) {
    const q = takeTyped();
    start(async () => {
      // Kept first, so leaving the page right after still keeps it.
      await saveView?.(view).catch(() => {});
      // A sort or filter chosen while the choice was being kept goes with it.
      const now = latest.current;
      const next = { ...now, q: now.q === asked.q ? q : now.q, file: "", view };
      router.replace(addressHref(path, next));
    });
  }

  function closePreview() {
    if (!shown) return;
    setDismissed(shown.file.slug);
    if (openedHere.current) {
      openedHere.current = false;
      router.back();
    } else {
      go({});
    }
  }
  /** Focus goes back to the file last shown, else the one that opened the preview. */
  function focusOpener(slug: string) {
    // A starred file is in two boxes: focus stays in the one it was opened from.
    const box = opener.current.box ?? list.current;
    const find = (s: string) => {
      const link = `[data-opener="${CSS.escape(s)}"]`;
      return (
        box?.querySelector<HTMLElement>(link) ??
        document.querySelector<HTMLElement>(link)
      );
    };
    (find(slug) ?? find(opener.current.slug))?.focus();
  }
  function actionDone() {
    if (
      (action?.kind === "remove" || action?.kind === "move") &&
      opened?.file.id === action.item.id
    ) {
      go({});
    }
    setAction(null);
  }

  const drag = useDragToMove({
    parentId: folder?.path.at(-2)?.id ?? null,
    canGo: (item, to) =>
      to !== item.parentId &&
      (to === null || placesFor(places, item).some((p) => p.id === to)),
    onDrop: (item, to) =>
      void moveTo(item, to, places).then((e) => e && toast.error(e)),
  });

  // ---- what's on this page of the list ----
  const lastPage = Math.max(1, Math.ceil(total / address.size));
  const page = Math.min(address.page, lastPage);
  const rowsFor = (wide: boolean) =>
    wide
      ? rows.slice((page - 1) * address.size, page * address.size)
      : rows.slice(0, address.show);
  const visible = rowsFor(desktop);

  // "Show more" moves focus to the first row it adds.
  const list = useRef<HTMLDivElement>(null);
  const focusRow = useRef<number | null>(null);
  useEffect(() => {
    const at = focusRow.current;
    if (at === null || visible.length <= at) return;
    focusRow.current = null;
    const row = list.current?.querySelector<HTMLElement>(
      `[data-index="${at}"]`,
    );
    (row?.querySelector<HTMLElement>("a, button") ?? row)?.focus();
  }, [visible.length]);
  const starredBox = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const starFocus = useStarFocus(starredBox, list, heading);
  function showMore() {
    focusRow.current = visible.length;
    go({ show: Math.min(address.show + PHONE_STEP, PHONE_MOST) });
  }

  if (!anyFiles) {
    return (
      <div className={box}>
        <Empty
          title="No shared files yet"
          text={
            manage
              ? "Add the files the chapter needs, like schedules and handbooks."
              : undefined
          }
        />
      </div>
    );
  }

  const viewPropsFor = (wide: boolean): ViewProps => ({
    items: [
      // Folders come before every file, so they're on the first page only.
      ...(wide && page > 1 ? [] : folders).map((f) => ({
        type: "folder" as const,
        ...f,
      })),
      ...rowsFor(wide).map((f) => ({ type: "file" as const, ...f })),
    ],
    folderHref: (slug: string) =>
      addressHref(pageOf(base, slug), { sort: asked.sort, dir: asked.dir }),
    saysFolder: searching,
    drag: manage && wide ? drag : null,
    path,
    // Opening a file keeps the search as typed, even before its pause is over.
    address: { ...asked, q: typed },
    manage,
    canStarForEveryone,
    onOpen: (slug: string, box: Element | null) => {
      openedHere.current = true;
      opener.current = { slug, box };
      takeTyped();
    },
    onAction: act,
  });
  const searchBox = (
    <form
      role="search"
      onSubmit={(e) => e.preventDefault()}
      className="max-w-160 min-w-32 flex-1"
    >
      <SearchField
        label="Search files"
        ref={searchField}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
    </form>
  );

  return (
    <>
      {folder && folder.path.length > 1 && (
        // 4px under the header, whose content starts 16px below it.
        <div className="-mt-3 mb-4">
          <BreadcrumbPath
            label="Where you are in Shared files"
            shorten={!tablet}
            steps={[
              { label: "Shared files", href: base, dropId: "" },
              ...folder.path.map((step) => ({
                label: step.name,
                href: pageOf(base, step.slug),
                dropId: step.id,
              })),
            ]}
          />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {searchBox}
        <div className="flex max-w-full flex-wrap items-center gap-2">
          <ByWidth desktop={desktop}>
            {(wide) =>
              wide ? (
                <>
                  <DesktopFilters
                    address={asked}
                    adders={adders}
                    onChange={reshape}
                  />
                  <SortMenu address={asked} iconOnly={false} onSort={sortTo} />
                </>
              ) : (
                <>
                  <SortMenu
                    address={asked}
                    iconOnly={!tablet}
                    onSort={sortTo}
                  />
                  {tablet ? (
                    <FilterPopover
                      address={asked}
                      adders={adders}
                      onChange={reshape}
                      onClear={clearFilters}
                    />
                  ) : (
                    <FilterSheet
                      address={asked}
                      adders={adders}
                      total={total}
                      open={panel}
                      onOpen={setPanel}
                      onChange={reshape}
                      onClear={clearFilters}
                    />
                  )}
                </>
              )
            }
          </ByWidth>
        </div>
      </div>
      <Chips
        address={asked}
        adders={adders}
        onChange={reshape}
        onClear={clearFilters}
      />

      {starred.length > 0 && (
        <section
          ref={starredBox}
          {...starFocus}
          aria-labelledby="starred-title"
          className={cn(box, "mt-4 lg:mb-6")}
        >
          <div className="border-b border-border-default px-4 py-3">
            <h2
              id="starred-title"
              className={cn("flex items-center gap-2", TYPE.sectionTitle)}
            >
              Starred
              <span className={cn("font-normal text-fg-muted", TYPE.small)}>
                {starred.length}
              </span>
            </h2>
          </div>
          <ByWidth desktop={desktop}>
            {(wide) => (
              <Items
                {...viewPropsFor(wide)}
                items={starred}
                saysFolder
                everyoneFirst
                view={address.view}
                desktop={wide}
                onSort={null}
              />
            )}
          </ByWidth>
        </section>
      )}

      <div ref={list} aria-busy={pending} className="mt-4">
        <section aria-labelledby="files-title" className={box}>
          <div className="flex items-center justify-between gap-2 border-b border-border-default px-4 py-3">
            <h2
              ref={heading}
              id="files-title"
              tabIndex={-1}
              className={cn("flex items-center gap-2", TYPE.sectionTitle)}
            >
              {folder ? "In this folder" : "Files"}
              <span className={cn("font-normal text-fg-muted", TYPE.small)}>
                {listed}
              </span>
            </h2>
            <div className="flex items-center gap-3">
              <span className={cn("text-fg-muted", TYPE.small)}>
                {SORT_WORDS[address.sort]}
              </span>
              <IconSegmentedControl
                label="View"
                value={address.view}
                segments={VIEWS}
                onChange={chooseView}
              />
            </div>
          </div>
          {listed === 0 && !searching ? (
            <p className="px-4 py-3 text-fg-muted">
              {manage && desktop
                ? "This folder is empty. Add a file, or drag one here."
                : "This folder is empty."}
            </p>
          ) : listed === 0 ? (
            <div className="p-8 text-center">
              <p className="text-fg-muted">
                {filtersOn(address) > 0
                  ? "No results."
                  : `No files match "${address.q}".`}
              </p>
              <Button
                className="mt-3"
                onClick={filtersOn(address) > 0 ? clearFilters : clearSearch}
              >
                {filtersOn(address) > 0 ? "Clear filters" : "Clear search"}
              </Button>
            </div>
          ) : (
            <ByWidth desktop={desktop}>
              {(wide) => (
                <Items
                  {...viewPropsFor(wide)}
                  view={address.view}
                  desktop={wide}
                  onSort={sortTo}
                />
              )}
            </ByWidth>
          )}
        </section>

        {total > 0 && (
          <ByWidth desktop={desktop}>
            {(wide) =>
              wide
                ? total > PAGE_SIZES[0] && (
                    <Pagination
                      all={false}
                      size={String(address.size) as PageSize}
                      onSize={(size) =>
                        go({ size: parseAddress({ size }).size, page: 1 })
                      }
                      from={(page - 1) * address.size + 1}
                      to={Math.min(page * address.size, total)}
                      total={total}
                      onPrevious={
                        page > 1 ? () => go({ page: page - 1 }) : undefined
                      }
                      onNext={
                        page < lastPage
                          ? () => go({ page: page + 1 })
                          : undefined
                      }
                    />
                  )
                : total > PHONE_STEP && (
                    <div className="mt-4 flex flex-col items-center gap-2">
                      {total > rowsFor(false).length && (
                        <>
                          <p
                            className={cn(
                              "text-fg-muted tabular-nums",
                              TYPE.small,
                            )}
                          >
                            {rowsFor(false).length} of {total}
                          </p>
                          <Button
                            onClick={showMore}
                            aria-label={`Show more files, ${rowsFor(false).length} of ${total} shown`}
                          >
                            Show more
                          </Button>
                        </>
                      )}
                      <p aria-live="polite" className="sr-only">
                        Showing {rowsFor(false).length} of {total}.
                      </p>
                    </div>
                  )
            }
          </ByWidth>
        )}
      </div>

      {shown && (
        <FilePreview
          opened={shown}
          manage={manage}
          onMove={(file) => go({ file })}
          onClose={closePreview}
          onClosed={focusOpener}
          onAction={act}
        />
      )}
      {drag.chip}
      {newVersion.dialog}
      <MoveDialog
        item={action?.kind === "move" ? action.item : null}
        places={places}
        onDone={actionDone}
        onClose={() => setAction(null)}
      />
      <FileActionDialog
        action={action}
        onDone={actionDone}
        onClose={() => setAction(null)}
      />
    </>
  );
}
