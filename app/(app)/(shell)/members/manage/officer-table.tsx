"use client";

import {
  Columns3,
  Ellipsis,
  MailCheck,
  Pencil,
  SlidersHorizontal,
  Undo2,
  User,
  UserPlus,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { SearchField } from "@/components/ui/search-field";
import { openPage } from "@/lib/leaving-page";
import { useAddressCheck } from "@/components/address-check";
import { Page } from "@/app/(app)/_shell/page-frame";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuItemText,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { DESKTOP, TABLET_UP, useHydrated, useMedia } from "@/lib/use-media";
import { cn, within15s, failedText } from "@/lib/utils";
import {
  changedCells,
  CONDITIONS,
  matches,
  matchesLink,
  NAME_COLUMN,
  NO_FILTER,
  rawValue,
  rowIsOn,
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
import { sentOrWaits } from "../invitations-go-out";
import { useMarkEmailWorking } from "../mark-email-working";
import { PAGE_SIZES, Pagination, type PageSize } from "../pagination";
import { saveFilter as saveFilterAction, saveView } from "./actions";
import { saveCheckedRows } from "./save-rows";
import { BulkDialog } from "./bulk-dialog";
import { inputClass } from "./cell-editor";
import { DownloadCsvButton } from "@/components/download-csv-button";
import type { PnmSight } from "@/server/family-sight";
import { ImportMenu } from "../import-menu";
import { downloadList } from "../update/actions";
import { ColumnsPanel } from "./columns-panel";
import { FilterPanel, signedInLabel } from "./filter-panel";
import { MembersGrid } from "./grid";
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
  /** What was sent, so the message goes once the cell changes. */
  sent?: string;
};

/** One change to a cell, for Ctrl+Z: what its draft was before. */
type Change = { memberId: string; column: string; before?: string };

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
  const { markEmailWorking } = useMarkEmailWorking();
  const tablet = useMedia(TABLET_UP);
  const desktop = useMedia(DESKTOP);
  // Until the scripts run the width isn't known: what only tablets and
  // desktops have is drawn, and the styles leave it out on phones.
  const hydrated = useHydrated();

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
  const history = useRef<Change[]>([]);
  /** Each jump is its own, the same cell twice included. */
  const jumps = useRef(0);
  const [widths, setWidths] = useState(table.widths);
  const [jump, setJump] = useState<{
    row: string;
    col: string;
    time: number;
  } | null>(null);
  /** Whether the save that had those failures saved any other row. */
  const [othersSaved, setOthersSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [bulk, setBulk] = useState(false);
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

  const { go, question: leave } = useAskBeforeLeaving({
    changed: unsaved > 0,
    saving,
    loss: `${changesText("")} will be lost.`,
    onLeave: stopEditing,
  });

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
    (c) => c.editable && c.type !== "email" && c.type !== "names",
  );
  const allShown = shown.length > 0 && shown.every((m) => selected.has(m.id));
  // The selection outlasts a search, a filter or another page.
  const hidden = selected.size - shown.filter((m) => selected.has(m.id)).length;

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

  function resetColumns() {
    setChosen(STARTING_COLUMNS);
    setWidths(null);
    saved.current = STARTING_COLUMNS.join();
    void saveView({ columns: null, widths: null });
  }

  /** Marks a cell changed, or unmarks it when it's back to what's saved. */
  function draft(memberId: string, column: string, value?: string) {
    setDrafts((d) => {
      const row = { ...d[memberId] };
      if (value === undefined) delete row[column];
      else row[column] = value;
      return { ...d, [memberId]: row };
    });
  }

  function change(m: TableMember, column: string, value: string) {
    history.current.push({
      memberId: m.id,
      column,
      before: drafts[m.id]?.[column],
    });
    setMadeFrom((from) => chosenFrom(from, m, column));
    draft(m.id, column, value === rawValue(m, column) ? undefined : value);
  }

  function undo() {
    const last = history.current.pop();
    if (!last) return false;
    draft(last.memberId, last.column, last.before);
    return true;
  }

  function undoRow(memberId: string) {
    for (const [column, before] of Object.entries(drafts[memberId] ?? {})) {
      history.current.push({ memberId, column, before });
      draft(memberId, column);
    }
  }

  function stopEditing() {
    history.current = [];
    setJump(null);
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
      const nameOf = (address: string) => {
        const id = rows.find((row) => row.email === address)?.memberId;
        return table.members.find((row) => row.id === id)?.name ?? address;
      };
      for (const address of result.invited) {
        toast.success(
          sentOrWaits(
            { name: nameOf(address), heldUntil: result.held?.[address] },
            result.email,
            `Invitation sent to ${address}.`,
          ),
        );
      }
      for (const address of result.linked) {
        toast.success(`Link sent to ${address}.`);
      }
      return result;
    } catch (error) {
      toast.error(failedText(error, "Couldn't save the changes."));
      return null;
    } finally {
      setSaving(false);
    }
  }

  const columnOf = (field: string) =>
    table.columns.find((c) => c.id === field || c.fieldId === field);

  async function saveTable() {
    const sent = changes;
    const result = await save(
      Object.entries(sent).map(([id, cells]) =>
        toRow(
          id,
          cells,
          table.columns,
          madeFrom[id],
          table.members.find((m) => m.id === id),
        ),
      ),
    );
    if (!result) return;
    history.current = [];
    if (!result.failed.length) {
      stopEditing();
      // A link isn't a saved value, so say so only when something else was.
      if (unsaved > result.linked.length) toast.success("Saved.");
      return;
    }
    setMadeFrom((from) => chosenFromAfter(from, result.failed));
    setFailures(
      result.failed.map((f) => ({
        ...f,
        sent: sent[f.memberId]?.[columnOf(f.field)?.id ?? f.field],
      })),
    );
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
    } catch (error) {
      // The dialog stays open with the name, so there's something to retry.
      toast.error(failedText(error, "Couldn't save the filter."));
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

  // A refusal stays on its cell until that cell changes.
  const refused: Record<string, Record<string, string>> = {};
  for (const f of failures) {
    const column = columnOf(f.field)?.id ?? f.field;
    if (drafts[f.memberId]?.[column] !== f.sent) continue;
    (refused[f.memberId] ??= {})[column] = f.message;
  }
  const inTableOrder = [...failures].sort(
    (a, b) =>
      found.findIndex((m) => m.id === a.memberId) -
      found.findIndex((m) => m.id === b.memberId),
  );

  /** Turns to a failed row's page and selects its first wrong cell. */
  function toFailure(f: Failure) {
    const at = found.findIndex((m) => m.id === f.memberId);
    if (at < 0) return;
    if (tablet) setPage(Math.floor(at / perPage));
    else setMore(Math.max(more, at + 1));
    const column =
      columns.find((c) => refused[f.memberId]?.[c.id])?.id ??
      columnOf(f.field)?.id ??
      "name";
    jumps.current += 1;
    setJump({ row: f.memberId, col: column, time: jumps.current });
  }

  const rowMenu = (m: TableMember, tabIndex: number) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="invisible"
          size="icon"
          tabIndex={tabIndex}
          data-control
          aria-label={`More for ${m.name}`}
        >
          <Ellipsis aria-hidden className="text-fg-muted" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        {tablet && Object.keys(drafts[m.id] ?? {}).length > 0 && (
          <DropdownMenuItem onSelect={() => undoRow(m.id)}>
            <Undo2 aria-hidden />
            Undo row changes
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          onSelect={() => openPage(() => router.push(`/members/${m.id}`))}
        >
          <User aria-hidden />
          View profile
        </DropdownMenuItem>
        {!tablet && canEdit && m.id !== self && (
          <DropdownMenuItem
            onSelect={() =>
              openPage(() => router.push(`/members/manage/${m.id}`))
            }
          >
            <Pencil aria-hidden />
            Edit details
          </DropdownMenuItem>
        )}
        {m.bouncedOn && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => void markEmailWorking(m.id)}>
              <MailCheck aria-hidden />
              <DropdownMenuItemText reason={`Bounced ${m.bouncedOn}`}>
                Mark email as working
              </DropdownMenuItemText>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const narrowed = chips.length > 0 || !!search.trim();
  // Phones have no buttons there, so it's gone when there's nothing to count.
  const headerOnPhones = editing || selected.size > 0 || narrowed;
  const hasBoxHeader = tablet || headerOnPhones;
  const boxHeader = editing ? (
    <>
      <h2 className={TYPE.sectionTitle}>
        {unsaved ? changesText("unsaved ") : "Editing"}
      </h2>
      <div className="ml-auto flex gap-2">
        {!unsaved && (
          <Button data-grid-after onClick={stopEditing}>
            Done
          </Button>
        )}
        {unsaved > 0 && desktop && (
          <>
            <Button disabled={saving} onClick={stopEditing}>
              Discard
            </Button>
            <Button
              data-grid-after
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
      {hidden > 0 && (
        <span className={cn("text-fg-muted", TYPE.small)}>
          {hidden} not shown
        </span>
      )}
      {allShown && found.length > selected.size && (
        <button
          type="button"
          onClick={() => setSelected(new Set(found.map((m) => m.id)))}
          className="min-h-11 text-link lg:min-h-0"
        >
          Select all {found.length}
        </button>
      )}
      <button
        type="button"
        onClick={() => setSelected(new Set())}
        className="min-h-11 text-link lg:min-h-0"
      >
        Clear
      </button>
      <div className="ml-auto flex gap-2">
        {bulkColumns.length > 0 && (
          <Button size="small" onClick={() => setBulk(true)}>
            <Pencil aria-hidden />
            Edit…
          </Button>
        )}
      </div>
    </>
  ) : (
    <>
      {/* The tab counts everyone, so this counts only a narrowed list. */}
      {narrowed && (
        <h2 className={TYPE.sectionTitle}>
          {found.length === 1 ? "1 member" : `${found.length} members`}
        </h2>
      )}
      <div className="ml-auto flex gap-2">
        {canDownload && (!hydrated || tablet) && (
          <DownloadCsvButton
            className="max-md:hidden"
            download={() =>
              downloadList({
                memberIds: found.map((m) => m.id),
                columns: chosen,
              })
            }
          />
        )}
        {canEdit && (!hydrated || tablet) && (
          <Button
            className="max-md:hidden"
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
          className="max-md:size-9 max-md:px-0"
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
          go(`/members/${tab}`);
        }}
        className="border-b border-border-default max-md:-mx-4 max-md:px-4"
      />

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <SearchField
          label="Search members"
          className="max-w-160 min-w-[min(12rem,100%)] flex-1"
          ref={searchField}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(0);
          }}
        />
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
            offersNoEmail={table.canAddEmails}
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
            <Button data-grid-before>
              <Columns3 aria-hidden />
              Columns
            </Button>
          }
        >
          <ColumnsPanel
            columns={table.columns}
            chosen={chosen}
            onChange={setChosen}
            onReset={resetColumns}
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
          <span className="block">
            {!othersSaved
              ? "Nothing was saved."
              : failures.length === 1
                ? "1 row wasn't saved."
                : `${failures.length} rows weren't saved.`}
          </span>
          {inTableOrder.map((f) => (
            <a
              key={f.memberId}
              href={`#row-${f.memberId}`}
              onClick={(e) => {
                e.preventDefault();
                toFailure(f);
              }}
              className="block py-1 text-link"
            >
              {table.members.find((m) => m.id === f.memberId)?.name}:{" "}
              {f.message}
            </a>
          ))}
        </Flash>
      )}

      <section
        aria-label="Members"
        className="mt-4 overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        {hasBoxHeader && (
          <div
            className={cn(
              "flex min-h-12 flex-wrap items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-2",
              !headerOnPhones && "max-md:hidden",
            )}
          >
            {boxHeader}
          </div>
        )}
        {found.length === 0 ? (
          <div className="flex flex-wrap items-center gap-2 px-4 py-3 text-fg-muted">
            No members found.
            {!chips.length && search.trim() && (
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
            )}
          </div>
        ) : (
          <MembersGrid
            columns={columns}
            members={shown}
            offset={tablet ? at * perPage : 0}
            total={found.length}
            editing={editing}
            phone={!tablet}
            desktop={desktop}
            unsized={!hydrated}
            sort={sort}
            onSort={(id) => {
              setSort({
                id,
                direction: sort.id === id && sort.direction === 1 ? -1 : 1,
              });
              setPage(0);
            }}
            canSelect={canEdit}
            selected={selected}
            onTick={(id) =>
              setSelected((was) => {
                const next = new Set(was);
                if (!next.delete(id)) next.add(id);
                return next;
              })
            }
            onTickAll={(on) =>
              setSelected(on ? new Set(shown.map((m) => m.id)) : new Set())
            }
            drafts={drafts}
            failures={refused}
            onChange={change}
            onUndo={undo}
            widths={widths}
            onWidths={setWidths}
            onSaveWidths={(next) => void saveView({ widths: next })}
            rowMenu={rowMenu}
            unsaved={editing && unsaved ? changesText("unsaved ") : ""}
            jump={jump}
          />
        )}
      </section>

      {paged && (
        <div className="max-md:hidden">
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
        </div>
      )}
      {(!hydrated || !tablet) &&
        found.length > (hydrated ? shown.length : more) && (
          <Button
            className="mt-4 w-full md:hidden noscript:hidden"
            onClick={() => setMore(more + SHOW_MORE)}
          >
            Show more
          </Button>
        )}
      {/* Without scripts a phone has no pages and no "Show more", so say how
          much of the list this is. */}
      {!hydrated && found.length > shown.length && (
        <p
          className={cn(
            "mt-4 hidden text-center text-fg-muted tabular-nums max-md:noscript:block",
            TYPE.small,
          )}
        >
          {shown.length} of {found.length}
        </p>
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
            data-grid-after
            variant="primary"
            size="bar"
            busy={saving}
            onClick={() => void saveTable()}
          >
            {saving ? "Saving…" : "Save changes"}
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

      {leave}

      {inviting && invitations && (
        <InviteDialog
          statuses={invitations.statuses}
          term={table.termName}
          profilesOn
          onClose={() => setInviting(false)}
          onInvited={() => go("/members/invitations")}
          onShowInvitation={() => go("/members/invitations")}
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
    ["noEmail", "No email"],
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
      name: `${name ?? "Removed field"} ${condition}`,
      value: label(row.column, row.value),
      without: { ...filter, rows: filter.rows.filter((_, i) => i !== at) },
    });
  });
  return chips;
}
