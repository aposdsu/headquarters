"use client";

import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Columns3,
  Ellipsis,
  GraduationCap,
  Pencil,
  Search,
  SlidersHorizontal,
  Upload,
  User,
  UserPlus,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useAddressCheck } from "@/components/address-check";
import { Page } from "@/app/(app)/_shell/page-frame";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button, buttonClass } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldError } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { DESKTOP, TABLET_UP, useMedia } from "@/lib/use-media";
import { cn, within15s } from "@/lib/utils";
import {
  changedCells,
  CONDITIONS,
  matches,
  matchesLink,
  NAME_COLUMN,
  NO_FILTER,
  rawValue,
  rowIsOn,
  shownValue,
  sortMembers,
  STARTING_COLUMNS,
  toRow,
  type Column,
  chosenFrom,
  chosenFromAfter,
  type ChosenFrom,
  type Drafts,
  type Filter,
  type LinkFilter,
  type OfficerTable,
  type TableMember,
} from "@/server/members/table-view";
import { InviteDialog } from "../invitations/invite-dialog";
import { sentOrHeld } from "../invitations-go-out";
import { PAGE_SIZES, Pagination, type PageSize } from "../pagination";
import { saveFilter as saveFilterAction, saveView } from "./actions";
import { saveCheckedRows } from "./save-rows";
import { BulkDialog } from "./bulk-dialog";
import { CellEditor, inputClass } from "./cell-editor";
import { DownloadCsvButton } from "@/components/download-csv-button";
import type { PnmSight } from "@/server/family-sight";
import { ImportMenu } from "../import-menu";
import { downloadList } from "../update/actions";
import { ColumnsPanel } from "./columns-panel";
import { FilterPanel, signedInLabel } from "./filter-panel";
import { GraduateDialog } from "./graduate-dialog";
import { TablePanel } from "./table-panel";

// Read only until "Edit table". Tablet and desktop edit in the cells; phones
// open a member's own Edit details page. Search, filters and sorting read
// the saved values, so a row never moves while it's being edited.

const SHOW_MORE = 50;

type Failure = {
  memberId: string;
  field: string;
  message: string;
  holds?: string[];
};

export function OfficerTableView({
  table,
  self,
  canEdit,
  invitations,
  removed,
  now,
  canUpdate,
  pnmsSee,
  canDownload,
  opensOn,
}: {
  table: OfficerTable;
  /** What it starts narrowed to, from the address. */
  opensOn: { link: LinkFilter; bounces: boolean };
  /** The officer's own member id. */
  self: string;
  /** May change something here: the roster, or members' statuses. */
  canEdit: boolean;
  /** Set for someone who can invite, while invitations are on. */
  invitations: {
    waiting: number;
    statuses: { id: string; name: string }[];
  } | null;
  /** The Removed tab's count, or null for someone who doesn't see it. */
  removed: number | null;
  /** The server's time, for "in the last 30 days". */
  now: number;
  /** What PNMs see of the family tree, for someone who may change it. */
  pnmsSee: PnmSight | null;
  /** Whether "Update members from HQ's list" is offered. */
  canUpdate: boolean;
  canDownload: boolean;
}) {
  const router = useRouter();
  const tablet = useMedia(TABLET_UP);
  const desktop = useMedia(DESKTOP);

  const [search, setSearch] = useState("");
  const searchField = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState<Filter>({
    ...NO_FILTER,
    bounces: opensOn.bounces,
  });
  const [link, setLink] = useState<LinkFilter>(opensOn.link);
  const [sort, setSort] = useState<{ id: string; direction: 1 | -1 }>({
    id: "status",
    direction: 1,
  });
  const [chosen, setChosen] = useState(table.chosen);
  const [size, setSize] = useState<PageSize>(
    () => PAGE_SIZES.find((s) => s === table.rowsPerPage) ?? "50",
  );
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(SHOW_MORE);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [savedFilters, setSavedFilters] = useState(table.filters);
  const [open, setOpen] = useState<"filter" | "columns" | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const [savingFilter, setSavingFilter] = useState(false);
  const [editing, setEditing] = useState(false);
  const [drafts, setDrafts] = useState<Drafts>({});
  const [madeFrom, setMadeFrom] = useState<ChosenFrom>({});
  const [failures, setFailures] = useState<Failure[]>([]);
  /** Whether the save that had those failures saved any other row. */
  const [othersSaved, setOthersSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [bulk, setBulk] = useState(false);
  const [graduating, setGraduating] = useState(false);
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);

  const byId = useMemo(
    () => new Map(table.columns.map((c) => [c.id, c])),
    [table.columns],
  );
  const columns = chosen.flatMap((id) => byId.get(id) ?? []);
  const changes = changedCells(drafts, table.members, table.columns);
  const unsaved = Object.values(changes).reduce(
    (n, cells) => n + Object.keys(cells).length,
    0,
  );
  const changesText = (kind: string) =>
    `${unsaved} ${kind}${unsaved === 1 ? "change" : "changes"}`;

  // Leaving with unsaved changes asks first, for links as well as the tab.
  useEffect(() => {
    if (!unsaved) return;
    const close = (e: BeforeUnloadEvent) => e.preventDefault();
    const follow = (e: MouseEvent) => {
      const link = (e.target as Element).closest?.("a[href]");
      if (!link || e.button || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const href = link.getAttribute("href")!;
      if (link.getAttribute("target") === "_blank" || href.startsWith("#")) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      setLeaveTo(href);
    };
    window.addEventListener("beforeunload", close);
    document.addEventListener("click", follow, true);
    return () => {
      window.removeEventListener("beforeunload", close);
      document.removeEventListener("click", follow, true);
    };
  }, [unsaved]);

  const found = sortMembers(
    table.members.filter(
      (m) =>
        matchesLink(m, link) && matches(m, table.columns, filter, search, now),
    ),
    byId.get(sort.id) ?? NAME_COLUMN,
    sort.direction,
  );
  const perPage = size === "All" ? Math.max(found.length, 1) : Number(size);
  const pages = Math.max(1, Math.ceil(found.length / perPage));
  const at = Math.min(page, pages - 1);
  const paged = tablet && found.length > Number(PAGE_SIZES[0]);
  const shown = tablet
    ? found.slice(at * perPage, (at + 1) * perPage)
    : found.slice(0, more);
  const bulkColumns = table.columns.filter(
    (c) => c.editable && c.type !== "email",
  );
  const selecting = canEdit && !editing;
  const allShown = shown.length > 0 && shown.every((m) => selected.has(m.id));

  function narrow(next: Filter) {
    setFilter(next);
    setPage(0);
  }

  function narrowLink(next: LinkFilter) {
    setLink(next);
    setPage(0);
  }

  // Saved once, as the panel closes: saving each step would queue them up, and
  // leaving straight after would lose the last ones.
  const saved = useRef(table.chosen.join());
  function saveColumns() {
    if (chosen.join() === saved.current) return;
    saved.current = chosen.join();
    const starting = saved.current === STARTING_COLUMNS.join();
    void saveView({ columns: starting ? null : chosen });
  }

  function stopEditing() {
    setEditing(false);
    setDrafts({});
    setMadeFrom({});
    setFailures([]);
  }

  const { ask, question } = useAddressCheck();

  /** Saves rows; null when nothing answered. */
  async function save(rows: ReturnType<typeof toRow>[]) {
    setSaving(true);
    try {
      const result = await saveCheckedRows(rows, ask);
      if (!result || "error" in result) throw new Error("refused");
      setFailures(result.failed);
      setOthersSaved(result.saved.length > 0);
      for (const address of result.invited) {
        toast.success(
          sentOrHeld(result.held?.[address], `Invitation sent to ${address}.`),
        );
      }
      for (const address of result.linked) {
        toast.success(`Link sent to ${address}.`);
      }
      return result;
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't save. Your changes are still here. Try again.");
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function saveTable() {
    const result = await save(
      Object.entries(changes).map(([id, cells]) =>
        toRow(id, cells, table.columns, madeFrom[id]),
      ),
    );
    if (!result) return;
    if (!result.failed.length) {
      stopEditing();
      // A link isn't a saved value, so say so only when something else was.
      if (unsaved > result.linked.length) toast.success("Saved.");
      return;
    }
    setMadeFrom((from) => chosenFromAfter(from, result.failed));
    // Only the rows that failed keep the officer's edits.
    setDrafts((d) =>
      Object.fromEntries(
        result.failed.flatMap((f) =>
          d[f.memberId] ? [[f.memberId, d[f.memberId]!]] : [],
        ),
      ),
    );
  }

  async function saveBulk(rows: ReturnType<typeof toRow>[]) {
    const result = await save(rows);
    // A save that failed keeps the dialog, with what was chosen in it.
    if (!result) return;
    setBulk(false);
    const n = result.saved.length;
    if (n || !result.failed.length) {
      toast.success(`Updated ${n === 1 ? "1 member" : `${n} members`}.`);
      setSelected(new Set());
    }
  }

  async function saveFilter(name: string) {
    if (savingFilter) return;
    setSavingFilter(true);
    try {
      const result = await within15s(
        saveFilterAction({ name: name.trim(), filter }),
      );
      if (!result.ok) throw new Error("refused");
      setNaming(null);
      // Saving under a name already kept replaces that filter, ignoring case.
      const { id, name: saved } = result.data;
      setSavedFilters((all) =>
        [...all.filter((f) => f.id !== id), { id, name: saved, filter }].sort(
          (a, b) =>
            a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
        ),
      );
    } catch {
      // The dialog stays open with the name, so there's something to retry.
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't save the filter. Try again.");
    } finally {
      setSavingFilter(false);
    }
  }

  const filterChips = chipList(filter, byId);
  const chips = [
    ...linkChips(link, table.missingFields?.asked ?? [], byId).map((chip) => ({
      ...chip,
      remove: () => narrowLink(chip.without),
    })),
    ...filterChips.map((chip) => ({
      ...chip,
      remove: () => narrow(chip.without),
    })),
  ];

  const header = (column: Column) => {
    const on = sort.id === column.id;
    const Icon = !on ? ArrowUpDown : sort.direction === 1 ? ArrowUp : ArrowDown;
    return (
      <button
        type="button"
        onClick={() => {
          setSort({
            id: column.id,
            direction: on && sort.direction === 1 ? -1 : 1,
          });
          setPage(0);
        }}
        className={cn(
          "relative flex items-center gap-1 whitespace-nowrap before:absolute before:inset-x-0 before:-inset-y-3 lg:before:hidden",
          on && "text-fg-default",
        )}
      >
        {column.label}
        <Icon aria-hidden className="size-3" />
      </button>
    );
  };
  const ariaSort = (id: string) =>
    sort.id !== id
      ? undefined
      : sort.direction === 1
        ? ("ascending" as const)
        : ("descending" as const);

  const rowMenu = (m: TableMember) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="invisible"
          size="icon"
          aria-label={`More for ${m.name}`}
        >
          <Ellipsis aria-hidden className="text-fg-muted" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        <DropdownMenuItem onSelect={() => router.push(`/members/${m.id}`)}>
          <User aria-hidden />
          View profile
        </DropdownMenuItem>
        {!tablet && canEdit && m.id !== self && (
          <DropdownMenuItem
            onSelect={() => router.push(`/members/manage/${m.id}`)}
          >
            <Pencil aria-hidden />
            Edit details
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const tick = (m: TableMember) => (
    <Checkbox
      label={`Select ${m.name}`}
      checked={selected.has(m.id)}
      onCheckedChange={(on) => {
        const next = new Set(selected);
        if (on) next.add(m.id);
        else next.delete(m.id);
        setSelected(next);
      }}
    />
  );
  const tickAll = (
    <Checkbox
      label="Select all"
      checked={allShown}
      onCheckedChange={(on) =>
        setSelected(on ? new Set(shown.map((m) => m.id)) : new Set())
      }
    />
  );

  const cell = (m: TableMember, column: Column) => {
    const mayEdit = column.id !== "email" || m.emailEditable;
    if (editing && column.editable && mayEdit) {
      const saved = rawValue(m, column.id);
      const failure = failures.find(
        (f) =>
          f.memberId === m.id &&
          (f.field === column.id || f.field === column.fieldId),
      );
      return (
        <>
          <CellEditor
            column={column}
            label={`${column.label} for ${m.name}`}
            value={drafts[m.id]?.[column.id] ?? saved}
            saved={saved}
            error={failure?.message}
            onChange={(value) => {
              setMadeFrom((from) => chosenFrom(from, m, column.id));
              setDrafts((d) => ({
                ...d,
                [m.id]: { ...d[m.id], [column.id]: value },
              }));
            }}
          />
          {failure && (
            <FieldError id={`${m.id}-${column.id}-error`}>
              {failure.message}
            </FieldError>
          )}
        </>
      );
    }
    const value = shownValue(m, column);
    if (!value) return <span className="text-fg-muted">—</span>;
    const bouncing =
      m.bounced && (column.id === "email" || column.id === "email-bounces");
    return (
      <span
        title={column.type === "positions" ? value : undefined}
        className={cn("block max-w-64 truncate", bouncing && "text-danger-fg")}
      >
        {value}
      </span>
    );
  };

  const boxHeader = editing ? (
    <>
      <h2 className={TYPE.sectionTitle}>
        {unsaved ? changesText("unsaved ") : "Editing"}
      </h2>
      <div className="ml-auto flex gap-2">
        {!unsaved && <Button onClick={stopEditing}>Done</Button>}
        {unsaved > 0 && desktop && (
          <>
            <Button disabled={saving} onClick={stopEditing}>
              Discard
            </Button>
            <Button
              variant="primary"
              busy={saving}
              onClick={() => void saveTable()}
            >
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </>
        )}
      </div>
    </>
  ) : selected.size ? (
    <>
      <span className={TYPE.sectionTitle}>{selected.size} selected</span>
      {allShown && found.length > selected.size && (
        <button
          type="button"
          onClick={() => setSelected(new Set(found.map((m) => m.id)))}
          className="min-h-11 text-link lg:min-h-0"
        >
          Select all {found.length}
        </button>
      )}
      <div className="ml-auto flex gap-2">
        {bulkColumns.length > 0 && (
          <Button size="small" onClick={() => setBulk(true)}>
            <Pencil aria-hidden />
            Edit…
          </Button>
        )}
        {table.graduation && (
          <Button size="small" onClick={() => setGraduating(true)}>
            <GraduationCap aria-hidden />
            Graduate…
          </Button>
        )}
      </div>
    </>
  ) : (
    <>
      <h2 className={TYPE.sectionTitle}>
        {found.length === 1 ? "1 member" : `${found.length} members`}
      </h2>
      <div className="ml-auto flex gap-2">
        {canDownload && tablet && (
          <DownloadCsvButton
            download={() =>
              downloadList({
                memberIds: found.map((m) => m.id),
                columns: chosen,
              })
            }
          />
        )}
        {canEdit && tablet && (
          <Button
            onClick={() => {
              setSelected(new Set());
              setEditing(true);
            }}
          >
            <Pencil aria-hidden />
            Edit table
          </Button>
        )}
      </div>
    </>
  );

  const actions = (invitations || canUpdate || pnmsSee) && (
    <>
      <ImportMenu add={!!invitations} update={canUpdate} pnmsSee={pnmsSee} />
      {invitations && (
        <Button
          variant="primary"
          aria-label="Invite someone"
          onClick={() => setInviting(true)}
          className="max-md:size-10 max-md:px-0"
        >
          <UserPlus aria-hidden className="md:hidden" />
          <span className="max-md:hidden">Invite someone</span>
        </Button>
      )}
    </>
  );

  return (
    <Page title="Membership" width="full" actions={actions}>
      {question}
      <UnderlineTabs
        label="Membership"
        tabs={[
          { value: "members", label: "Members", count: table.members.length },
          ...(invitations
            ? [
                {
                  value: "invitations",
                  label: "Invitations",
                  count: invitations.waiting,
                },
              ]
            : []),
          ...(removed === null
            ? []
            : [{ value: "removed", label: "Removed", count: removed }]),
        ]}
        value="members"
        onChange={(tab) => {
          if (tab === "members") return;
          const to = `/members/${tab}`;
          if (unsaved) setLeaveTo(to);
          else router.push(to);
        }}
        className="border-b border-border-default max-md:-mx-4 max-md:px-4"
      />

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <label className="relative block min-w-[min(12rem,100%)] flex-1">
          <span className="sr-only">Search members</span>
          <Search
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted"
          />
          <input
            ref={searchField}
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
            placeholder="Search members"
            className={cn(inputClass(), "h-10 pl-9 lg:h-8 lg:pl-9")}
          />
        </label>
        <TablePanel
          wide={tablet}
          title="Filter"
          open={open === "filter"}
          onOpenChange={(o) => setOpen(o ? "filter" : null)}
          footer={
            <>
              <Button variant="invisible" onClick={() => narrow(NO_FILTER)}>
                Clear all
              </Button>
              <Button variant="primary" onClick={() => setOpen(null)}>
                Show {found.length} {found.length === 1 ? "member" : "members"}
              </Button>
            </>
          }
          button={
            <Button>
              <SlidersHorizontal aria-hidden />
              Filter
              {filterChips.length > 0 && <span>{filterChips.length}</span>}
            </Button>
          }
        >
          <FilterPanel
            columns={table.columns}
            filter={filter}
            onChange={narrow}
            saved={table.canSaveFilters ? savedFilters : null}
            onSave={() => {
              setOpen(null);
              setNaming("");
            }}
          />
        </TablePanel>
        <TablePanel
          wide={tablet}
          title="Columns"
          open={open === "columns"}
          onOpenChange={(o) => {
            setOpen(o ? "columns" : null);
            if (!o) saveColumns();
          }}
          button={
            <Button>
              <Columns3 aria-hidden />
              Columns
            </Button>
          }
        >
          <ColumnsPanel
            columns={table.columns}
            chosen={chosen}
            onChange={setChosen}
          />
        </TablePanel>
      </div>

      {chips.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-3">
          {chips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              aria-label={`${chip.name} ${chip.value}, remove`.trim()}
              onClick={chip.remove}
              className={cn(
                "relative flex h-8 items-center gap-1 rounded-full border border-border-default bg-button-default pr-2.5 pl-3 before:absolute before:inset-x-0 before:-inset-y-1.5 lg:before:hidden",
                TYPE.small,
              )}
            >
              {chip.name && <span className="text-fg-muted">{chip.name}</span>}{" "}
              <span className="font-semibold">{chip.value}</span>
              <X aria-hidden className="size-3" />
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              narrow(NO_FILTER);
              setLink({});
            }}
            className="text-link"
          >
            Clear filters
          </button>
        </div>
      )}

      {failures.length > 0 && (
        <Flash variant="danger" className="mt-4">
          {!othersSaved
            ? "Nothing was saved."
            : failures.length === 1
              ? "1 row wasn't saved. Everything else was."
              : `${failures.length} rows weren't saved. Everything else was.`}
          {failures.map((f) => (
            <a
              key={f.memberId}
              href={`#row-${f.memberId}`}
              onClick={(e) => {
                e.preventDefault();
                document
                  .querySelector<HTMLElement>(
                    `#row-${f.memberId} [aria-invalid]`,
                  )
                  ?.focus();
              }}
              className="block py-1 text-link"
            >
              {table.members.find((m) => m.id === f.memberId)?.name}:{" "}
              {f.message.charAt(0).toLowerCase()}
              {f.message.slice(1)}
            </a>
          ))}
        </Flash>
      )}

      <section
        aria-label="Members"
        className="mt-4 overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <div className="flex min-h-12 flex-wrap items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-2">
          {boxHeader}
        </div>
        {found.length === 0 ? (
          <div className="flex flex-wrap items-center gap-2 px-4 py-3 text-fg-muted">
            {chips.length ? (
              "No members match these filters."
            ) : (
              <>
                No members match &ldquo;{search.trim()}&rdquo;.
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    searchField.current?.focus();
                  }}
                  className="text-link"
                >
                  Clear search
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead className="bg-canvas-subtle">
                <tr
                  className={cn(
                    "border-b border-border-default text-fg-muted",
                    TYPE.label,
                  )}
                >
                  {selecting && tablet && (
                    <th scope="col" className="w-10 px-4">
                      {tickAll}
                    </th>
                  )}
                  <th
                    scope="col"
                    aria-label="Name"
                    aria-sort={ariaSort("name")}
                    className="sticky left-0 z-10 h-9 bg-canvas-subtle px-4 font-semibold"
                  >
                    <span className="flex items-center gap-3">
                      {selecting && !tablet && tickAll}
                      {header(NAME_COLUMN)}
                    </span>
                  </th>
                  {columns.map((c) => (
                    <th
                      key={c.id}
                      scope="col"
                      aria-sort={ariaSort(c.id)}
                      className="h-9 px-3 font-semibold lg:px-4"
                    >
                      {header(c)}
                    </th>
                  ))}
                  {tablet && (
                    <th scope="col" className="w-12 px-2">
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {shown.map((m) => (
                  <tr
                    key={m.id}
                    id={`row-${m.id}`}
                    className="h-11 border-b border-border-muted last:border-b-0"
                  >
                    {selecting && tablet && <td className="px-4">{tick(m)}</td>}
                    <td className="sticky left-0 z-10 bg-canvas px-4 py-1">
                      <span className="flex items-center gap-2 max-md:w-52">
                        {selecting && !tablet && tick(m)}
                        <MemberAvatar
                          initials={m.initials}
                          size={24}
                          photoUrl={m.photoUrl}
                        />
                        <Link
                          href={`/members/${m.id}`}
                          className="flex min-h-11 min-w-0 items-center font-semibold whitespace-nowrap lg:min-h-0"
                        >
                          <span className="truncate">{m.name}</span>
                        </Link>
                        {desktop && m.pronouns && (
                          <span
                            className={cn(
                              "whitespace-nowrap text-fg-muted",
                              TYPE.small,
                            )}
                          >
                            {m.pronouns}
                          </span>
                        )}
                        {!tablet && (
                          <span className="ml-auto">{rowMenu(m)}</span>
                        )}
                      </span>
                    </td>
                    {columns.map((c) => (
                      <td
                        key={c.id}
                        className={cn(
                          "px-3 py-1 lg:px-4",
                          editing && c.editable
                            ? "align-top lg:px-2 lg:py-1.5"
                            : "whitespace-nowrap",
                        )}
                      >
                        {cell(m, c)}
                      </td>
                    ))}
                    {tablet && <td className="px-2">{rowMenu(m)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {paged && (
        <Pagination
          size={size}
          onSize={(next) => {
            setSize(next);
            setPage(0);
            void saveView({ rowsPerPage: next });
          }}
          from={at * perPage + 1}
          to={Math.min((at + 1) * perPage, found.length)}
          total={found.length}
          onPrevious={at > 0 ? () => setPage(at - 1) : undefined}
          onNext={at < pages - 1 ? () => setPage(at + 1) : undefined}
        />
      )}
      {!tablet && found.length > shown.length && (
        <Button
          className="mt-4 w-full"
          onClick={() => setMore(more + SHOW_MORE)}
        >
          Show {Math.min(SHOW_MORE, found.length - shown.length)} more
        </Button>
      )}

      {editing && unsaved > 0 && !desktop && (
        <div
          data-bottom-bar
          className="fixed inset-x-0 bottom-0 z-20 flex min-h-17.25 flex-wrap items-center justify-end gap-2 border-t border-border-default bg-canvas px-6 py-3 md:left-24"
        >
          <Button size="bar" disabled={saving} onClick={stopEditing}>
            Discard
          </Button>
          <Button
            variant="primary"
            size="bar"
            busy={saving}
            onClick={() => void saveTable()}
          >
            {saving ? "Saving…" : `Save ${changesText("")}`}
          </Button>
        </div>
      )}

      {bulk && (
        <BulkDialog
          members={table.members.filter((m) => selected.has(m.id))}
          columns={bulkColumns}
          onClose={() => setBulk(false)}
          onSave={saveBulk}
        />
      )}

      {graduating && table.graduation && (
        <GraduateDialog
          members={table.members.filter((m) => selected.has(m.id))}
          graduation={table.graduation}
          onClose={() => setGraduating(false)}
          onDone={() => {
            setGraduating(false);
            setSelected(new Set());
          }}
        />
      )}

      <Dialog
        open={naming !== null}
        onOpenChange={(o) => !o && setNaming(null)}
      >
        <DialogContent
          title="Save this filter"
          footer={
            <>
              <DialogClose asChild>
                <Button>Cancel</Button>
              </DialogClose>
              <Button
                variant="primary"
                disabled={!naming?.trim() || savingFilter}
                onClick={() => void saveFilter(naming!)}
              >
                Save filter
              </Button>
            </>
          }
        >
          <Field id="filter-name" label="Name">
            {(props) => (
              <input
                {...props}
                value={naming ?? ""}
                maxLength={80}
                onChange={(e) => setNaming(e.target.value)}
                className={inputClass()}
              />
            )}
          </Field>
        </DialogContent>
      </Dialog>

      <Dialog
        open={leaveTo !== null}
        onOpenChange={(o) => !o && setLeaveTo(null)}
      >
        <DialogContent
          title="Leave without saving?"
          description={`${changesText("")} will be lost.`}
          footer={
            <>
              <DialogClose asChild>
                <Button>Stay</Button>
              </DialogClose>
              <Button
                variant="danger"
                onClick={() => {
                  const to = leaveTo!;
                  stopEditing();
                  setLeaveTo(null);
                  router.push(to);
                }}
              >
                Leave
              </Button>
            </>
          }
        />
      </Dialog>

      {inviting && invitations && (
        <InviteDialog
          statuses={invitations.statuses}
          term={table.termName}
          profilesOn
          onClose={() => setInviting(false)}
          onInvited={() => router.push("/members/invitations")}
          onShowInvitation={() => router.push("/members/invitations")}
        />
      )}
    </Page>
  );
}

/** The chips for what a link from Reports narrowed the table to. */
function linkChips(
  link: LinkFilter,
  asked: readonly { id: string; name: string }[],
  columns: ReadonlyMap<string, Column>,
) {
  const chips: {
    key: string;
    name: string;
    value: string;
    without: LinkFilter;
  }[] = [];
  if (link.missing) {
    chips.push({
      key: "missing",
      name: "Missing",
      value: asked.find((f) => f.id === link.missing)?.name ?? "any field",
      without: { ...link, missing: undefined },
    });
  }
  if (link.notStatus) {
    const status = columns
      .get("status")
      ?.options?.find((o) => o.value === link.notStatus);
    chips.push({
      key: "notStatus",
      name: "Status isn't",
      value: status?.label ?? "",
      without: { ...link, notStatus: undefined },
    });
  }
  return chips;
}

/** One chip per filter that's on, with the filter as it is without it. */
function chipList(filter: Filter, columns: ReadonlyMap<string, Column>) {
  const chips: {
    key: string;
    name: string;
    value: string;
    without: Filter;
  }[] = [];
  const label = (column: string, value: string) =>
    columns.get(column)?.options?.find((o) => o.value === value)?.label ??
    value;
  for (const [key, column, name] of [
    ["status", "status", "Status"],
    ["position", "position", "Position"],
    ["pnmClass", "pnm-class", "PNM class"],
  ] as const) {
    if (!filter[key].length) continue;
    chips.push({
      key,
      name,
      value: filter[key].map((v) => label(column, v)).join(", "),
      without: { ...filter, [key]: [] },
    });
  }
  if (filter.signedIn) {
    chips.push({
      key: "signedIn",
      name: "Last signed in",
      value: signedInLabel(filter.signedIn),
      without: { ...filter, signedIn: "" },
    });
  }
  for (const [key, value] of [
    ["bounces", "Email bounces"],
    ["twoStepOff", "Two-step sign-in off"],
  ] as const) {
    if (!filter[key]) continue;
    chips.push({
      key,
      name: "",
      value,
      without: { ...filter, [key]: false },
    });
  }
  filter.rows.forEach((row, at) => {
    if (!rowIsOn(row)) return;
    const name =
      row.column === "name" ? "Name" : columns.get(row.column)?.label;
    const condition = CONDITIONS[row.condition as keyof typeof CONDITIONS];
    chips.push({
      key: `row-${at}`,
      name: `${name ?? "Column"} ${condition}`,
      value: label(row.column, row.value),
      without: { ...filter, rows: filter.rows.filter((_, i) => i !== at) },
    });
  });
  return chips;
}
