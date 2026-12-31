"use client";

import { timeSentence } from "@/lib/time-zones";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Page } from "@/app/(app)/_shell/page-frame";
import { EntryDetails, EntryPanel } from "@/components/log/entry-panel";
import {
  LogTable,
  type LogColumn,
  type LogGroup,
  type RowHeight,
  type SortDirection,
} from "@/components/log/log-table";
import { PersonPicker } from "@/components/log/person-picker";
import { ViewMenu } from "@/components/log/view-menu";
import { DownloadCsvButton } from "@/components/download-csv-button";
import { Button, buttonClass } from "@/components/ui/button";
import { ByWidth, FIRST_ROWS } from "@/components/ui/by-width";
import { DateFilter } from "@/components/ui/date-filter";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { fieldClass } from "@/components/ui/field";
import { FilterChip } from "@/components/ui/filter-chip";
import { Counter } from "@/components/ui/label";
import { SearchField } from "@/components/ui/search-field";
import { TYPE } from "@/components/ui/type";
import { useHydrated, useMedia, DESKTOP, TABLET_UP } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import {
  AUDIT_COLUMNS,
  DATE_CHOICES,
  FIRST_DIRECTION,
  type AuditColumn,
  type AuditGroup,
  type AuditSort,
} from "@/server/audit-kinds";
import type { AuditWords } from "@/server/audit-rows";
import {
  LONG_PAGE_SIZES,
  Pagination,
  type LongPageSize,
} from "../../members/pagination";
import { downloadAudit, saveAuditRows, saveAuditView } from "./actions";

// The audit log's screen: a dense table on tablet and desktop, rows on
// phones, and one entry at a time beside the list. It only reads.

export type AuditRow = AuditWords & {
  /** The key of the group it's in; blank with no grouping. */
  group: string;
  time: string;
  timeFull: string;
  day: string;
  personFilter: string;
  recordKey: string;
  href: string | null;
  recordGone: boolean;
  /** From before values were kept: it has only its sentence. */
  legacy: boolean;
};

type Filters = {
  search: string;
  person: string;
  action: string;
  type: string;
  dates: string;
  from: string;
  to: string;
  record: string;
};

type Option = { value: string; label: string };

const NO_FILTERS: Filters = {
  search: "",
  person: "",
  action: "",
  type: "",
  dates: "any",
  from: "",
  to: "",
  record: "",
};
const NOT_KEPT = "Not kept, to protect it";
// The most a phone's "Show more" loads; the server stops at the same number.
const MOST_ON_A_PHONE = 500;
const STEP = 50;
/** How long after the last key the search asks for the list. */
const WAIT = 300;

const COLUMN_LABELS: Record<AuditColumn, string> = {
  time: "Time",
  person: "Person",
  role: "Role",
  action: "Action",
  type: "Type",
  record: "Record",
  field: "Field",
  before: "Before",
  after: "After",
};
const SORTS: readonly AuditColumn[] = [
  "time",
  "person",
  "action",
  "type",
  "record",
];
const isSort = (c: string): c is AuditSort =>
  (SORTS as readonly string[]).includes(c);

const COLUMNS: Record<AuditColumn, LogColumn<AuditRow>> = {
  time: {
    id: "time",
    label: "Time",
    sorts: true,
    tabular: true,
    text: (r) => r.time,
  },
  person: { id: "person", label: "Person", sorts: true, text: (r) => r.person },
  role: { id: "role", label: "Role", text: (r) => r.role },
  action: { id: "action", label: "Action", sorts: true, text: (r) => r.action },
  type: { id: "type", label: "Type", sorts: true, text: (r) => r.type },
  record: { id: "record", label: "Record", sorts: true, text: (r) => r.record },
  field: { id: "field", label: "Field", text: (r) => r.field },
  // A value never kept is blank here; the entry says why.
  before: { id: "before", label: "Before", muted: true, text: (r) => r.before },
  after: { id: "after", label: "After", text: (r) => r.after },
};
const ALWAYS: readonly AuditColumn[] = ["time", "action"];
const ON_TABLETS: readonly AuditColumn[] = ["person", "record", "field"];
const GROUPS: readonly { value: AuditGroup; label: string }[] = [
  { value: "none", label: "None" },
  { value: "day", label: "Day" },
  { value: "person", label: "Person" },
  { value: "record", label: "Record" },
];

/** What an entry's title says: "Changed Uploads: Document size", or its sentence. */
const titleOf = (r: AuditRow) =>
  r.legacy || !r.action
    ? r.summary.replace(/\.$/, "")
    : `${r.action} ${r.record}${r.field ? `: ${r.field}` : ""}`;

export function AuditView({
  rows,
  total,
  groups,
  page,
  rowsPerPage,
  view: savedView,
  sort,
  timeZoneLabel,
  people,
  actions,
  types,
  filters: applied,
  opened,
  openId,
  range,
  showing,
}: {
  rows: AuditRow[];
  total: number;
  groups: LogGroup[];
  page: number;
  rowsPerPage: number;
  view: {
    rowHeight: RowHeight;
    group: AuditGroup;
    columns: readonly AuditColumn[];
  };
  sort: { by: AuditSort; dir: SortDirection };
  timeZoneLabel: string;
  people: Option[];
  actions: Option[];
  types: Option[];
  filters: Filters;
  opened: { entry: AuditRow; others: AuditRow[] } | null;
  openId: string | null;
  /** The days the Dates filter covers, for the download. */
  range: { from?: string; to?: string };
  /** How many rows a phone asked for with "Show more"; 0 for the first 50. */
  showing: number;
}) {
  const router = useRouter();
  const path = usePathname();
  const wide = useMedia(TABLET_UP);
  const desktop = useMedia(DESKTOP);
  // Until the scripts run the width isn't known: what each width has is drawn,
  // and the styles show what fits.
  const hydrated = useHydrated();
  const [pending, start] = useTransition();
  const [panel, setPanel] = useState(false);
  const [sorting, setSorting] = useState(false);
  // Kept here as well as in the address, so two quick changes (a person, then
  // a type) don't undo each other while the page reloads.
  const [filters, setFilters] = useState(applied);
  const [search, setSearch] = useState(applied.search);
  const [view, setView] = useState(savedView);
  const [open, setOpen] = useState(openId);
  const [size, setSize] = useState<LongPageSize>(
    LONG_PAGE_SIZES.find((s) => Number(s) === rowsPerPage) ?? "50",
  );

  const address = (next: Address) => {
    const all: Address = {
      ...inAddress(filters),
      sort: sort.by === "time" ? "" : sort.by,
      dir: sort.dir === FIRST_DIRECTION[sort.by] ? "" : sort.dir,
      group: view.group === savedView.group ? "" : view.group,
      entry: open ?? "",
      ...next,
    };
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(all)) if (v) q.set(k, v);
    return q.size ? `${path}?${q}` : path;
  };
  const go = (next: Address) =>
    start(() => router.replace(address(next), { scroll: false }));

  const change = (patch: Partial<Filters>) => {
    const next = { ...filters, ...patch };
    // "Choose dates" is the only choice that uses From and To.
    if (next.dates !== "custom") Object.assign(next, { from: "", to: "" });
    setFilters(next);
    go({ ...inAddress(next), page: "", show: "" });
  };
  const clear = () => {
    setFilters(NO_FILTERS);
    setSearch("");
    go({ ...inAddress(NO_FILTERS), page: "", show: "" });
  };

  // The search asks a moment after the last key, so typing stays quick.
  useEffect(() => {
    if (search === filters.search) return;
    const timer = setTimeout(() => change({ search }), WAIT);
    return () => clearTimeout(timer);
  });

  const onSort = (column: string) => {
    if (!isSort(column)) return;
    const dir =
      sort.by === column
        ? sort.dir === "asc"
          ? "desc"
          : "asc"
        : FIRST_DIRECTION[column];
    go({
      sort: column === "time" ? "" : column,
      dir: dir === FIRST_DIRECTION[column] ? "" : dir,
      page: "",
    });
  };

  // One save at a time, in the order chosen, so the last choice is the one kept.
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const changeView = (next: typeof view) => {
    setView(next);
    saving.current = saving.current.then(() =>
      saveAuditView({
        rowHeight: next.rowHeight,
        group: next.group,
        columns: next.columns,
      }),
    );
    if (next.group !== view.group) go({ group: next.group, page: "" });
  };

  const openRow = (row: AuditRow | null) => {
    setOpen(row?.id ?? null);
    go({ entry: row?.id ?? "" });
  };

  const narrowed = Boolean(
    filters.search ||
    filters.person ||
    filters.action ||
    filters.type ||
    filters.record ||
    filters.dates !== "any",
  );
  const active = [
    filters.person,
    filters.action,
    filters.type,
    filters.record,
    filters.dates !== "any" && filters.dates,
  ].filter(Boolean).length;
  const empty = total === 0;
  const orderedColumns = AUDIT_COLUMNS.filter(
    (c) =>
      ALWAYS.includes(c) ||
      (view.columns.includes(c) && (desktop || ON_TABLETS.includes(c))),
  )
    // The column it's grouped by goes: the header row says it.
    .filter((c) => !(view.group === c && (c === "person" || c === "record")))
    .map((c) =>
      hydrated || ALWAYS.includes(c) || ON_TABLETS.includes(c)
        ? COLUMNS[c]
        : // Not one of a tablet's columns.
          {
            ...COLUMNS[c],
            className: "max-lg:hidden max-lg:noscript:table-cell",
          },
    );

  // Phones show 50 at first, then 50 more at a time.
  const phoneRows = rows.slice(0, showing || STEP);
  const at = open ? rows.findIndex((r) => r.id === open) : -1;
  const openEntry =
    at >= 0
      ? rows[at]!
      : opened && opened.entry.id === open
        ? opened.entry
        : null;
  const others = opened && opened.entry.id === open ? opened.others : null;
  const offset = (page - 1) * rowsPerPage;

  const chosen = (list: Option[], value: string) =>
    list.find((o) => o.value === value)?.label ?? value;
  type Chip = { name: string; value: string; clear: Partial<Filters> };
  const candidates: (Chip | false | "")[] = [
    filters.person && {
      name: "Person",
      value: chosen(people, filters.person),
      clear: { person: "" },
    },
    filters.action && {
      name: "Action",
      value: chosen(actions, filters.action),
      clear: { action: "" },
    },
    filters.type && {
      name: "Type",
      value: chosen(types, filters.type),
      clear: { type: "" },
    },
    filters.record && {
      name: "Record",
      value:
        rows.find((r) => r.recordKey === filters.record)?.record ??
        opened?.entry.record ??
        "",
      clear: { record: "" },
    },
    filters.dates !== "any" && {
      name: "Dates",
      value:
        filters.dates === "custom"
          ? [filters.from, filters.to].filter(Boolean).join(" to ")
          : chosen([...DATE_CHOICES], filters.dates),
      clear: { dates: "any" },
    },
  ];
  const chips = candidates.filter((c): c is Chip => Boolean(c));

  const controls = (
    <FilterControls
      action={path}
      filters={filters}
      people={people}
      actions={actions}
      types={types}
      onChange={change}
      stacked={!desktop}
    />
  );

  return (
    <Page
      title="Audit log"
      width="full"
      sub={`Every change in the app. ${timeSentence(timeZoneLabel)}`}
      actions={
        <DownloadCsvButton
          download={() =>
            downloadAudit({
              search: filters.search || undefined,
              personId: filters.person || undefined,
              verb: filters.action || undefined,
              type: filters.type || undefined,
              record: filters.record || undefined,
              ...range,
              sort: sort.by,
              dir: sort.dir,
            })
          }
        />
      }
    >
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <SearchField
          label="Search changes"
          placeholder={desktop ? "Search" : "Search changes"}
          className="min-w-0 flex-1 lg:max-w-[280px] lg:flex-none"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {desktop && (
          <>
            {/* Without scripts every screen keeps these: they're a plain form. */}
            <div className="hidden lg:contents noscript:contents">
              {controls}
            </div>
            <span className="hidden flex-1 lg:block noscript:block" />
          </>
        )}
        {(!hydrated || !wide) && (
          <button
            type="button"
            aria-label="Sort"
            onClick={() => setSorting(true)}
            className={cn(
              buttonClass("default"),
              "size-11 p-0 md:hidden noscript:hidden",
            )}
          >
            <ArrowUpDown aria-hidden />
          </button>
        )}
        {wide && (
          <div className="contents max-md:hidden max-md:noscript:contents">
            <ViewMenu
              view={view}
              groups={GROUPS}
              columns={(desktop
                ? AUDIT_COLUMNS.filter((c) => !ALWAYS.includes(c))
                : ON_TABLETS
              ).map((c) => ({ value: c, label: COLUMN_LABELS[c] }))}
              showRowHeight={desktop}
              onChange={changeView}
            />
          </div>
        )}
        {(!hydrated || !desktop) && (
          // Not modal: the list behind updates as the filters change.
          <Dialog modal={false} open={panel} onOpenChange={setPanel}>
            <button
              type="button"
              onClick={() => setPanel(true)}
              className={cn(
                buttonClass("default"),
                "lg:hidden noscript:hidden",
              )}
            >
              <SlidersHorizontal aria-hidden />
              Filter
              {active > 0 && <Counter>{active}</Counter>}
            </button>
            <DialogContent
              title="Filter the audit log"
              // Each choice applies at once, so there's nothing to discard.
              changed={false}
              onInteractOutside={(e) => e.preventDefault()}
              footer={
                <div className="flex items-center gap-2">
                  <Button
                    variant="invisible"
                    className="w-auto!"
                    onClick={clear}
                  >
                    Clear all
                  </Button>
                  <Button
                    variant="primary"
                    className="flex-1"
                    onClick={() => setPanel(false)}
                  >
                    Show {total} {total === 1 ? "change" : "changes"}
                  </Button>
                </div>
              }
            >
              {controls}
            </DialogContent>
          </Dialog>
        )}
      </div>

      {(!hydrated || !desktop) && chips.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-2 lg:hidden noscript:hidden">
          {chips.map((c) => (
            <FilterChip
              key={c.name}
              name={c.name}
              value={c.value}
              onRemove={() => change(c.clear)}
            />
          ))}
        </div>
      )}

      <div
        aria-busy={pending}
        // The open entry stands beside the list, which stays usable.
        className={cn(openEntry && wide && "md:mr-[480px]")}
      >
        {!empty && (
          <p className={cn("mb-2 text-fg-muted tabular-nums", TYPE.small)}>
            {narrowed ? (
              <>
                {total} {total === 1 ? "change matches" : "changes match"} ·{" "}
                <button type="button" onClick={clear} className="text-link">
                  Clear filters
                </button>
              </>
            ) : (
              `${total} ${total === 1 ? "change" : "changes"}`
            )}
          </p>
        )}

        {empty ? (
          narrowed ? (
            <div className="flex flex-col items-center gap-2 rounded-md border border-border-default bg-canvas p-8 text-center">
              <Search aria-hidden className="size-6 text-fg-muted" />
              <p className="font-semibold">No changes match</p>
              <p className="text-fg-muted">
                Try another word, or fewer filters.
              </p>
              <Button onClick={clear}>Clear filters</Button>
            </div>
          ) : (
            <p className="rounded-md border border-border-default bg-canvas p-8 text-center text-fg-muted">
              Nothing has been recorded yet.
            </p>
          )
        ) : (
          <ByWidth
            desktop={wide}
            at="md"
            // Always: without scripts every screen then keeps the table, which
            // has more of each entry than a phone's rows.
            cut
            // A phone's row is about 93px tall, more when its words wrap.
            reserve={Math.max(0, phoneRows.length - FIRST_ROWS) * 115}
          >
            {(table, first) =>
              table ? (
                <>
                  <LogTable
                    label="Audit log"
                    columns={orderedColumns}
                    rows={rows}
                    rowKey={(r) => r.id}
                    sort={sort}
                    onSort={onSort}
                    rowHeight={view.rowHeight}
                    groups={view.group === "none" ? undefined : groups}
                    groupOf={(r) => r.group}
                    openKey={open}
                    onOpen={openRow}
                  />
                  {total > Number(LONG_PAGE_SIZES[0]) && (
                    <Pagination
                      sizes={LONG_PAGE_SIZES}
                      size={size}
                      onSize={(s) => {
                        setSize(s);
                        start(async () => {
                          await saveAuditRows(Number(s));
                          router.replace(address({ page: "" }), {
                            scroll: false,
                          });
                          router.refresh();
                        });
                      }}
                      from={offset + 1}
                      to={offset + rows.length}
                      total={total}
                      onPrevious={
                        page > 1
                          ? () => go({ page: String(page - 1) })
                          : undefined
                      }
                      onNext={
                        offset + rows.length < total
                          ? () => go({ page: String(page + 1) })
                          : undefined
                      }
                    />
                  )}
                </>
              ) : (
                <>
                  <PhoneRows
                    rows={first ? phoneRows.slice(0, FIRST_ROWS) : phoneRows}
                    onOpen={openRow}
                  />
                  {!first && (
                    <ShowMore
                      shown={phoneRows.length}
                      total={total}
                      onMore={() =>
                        go({
                          show: String(
                            Math.min(phoneRows.length + STEP, MOST_ON_A_PHONE),
                          ),
                        })
                      }
                    />
                  )}
                </>
              )
            }
          </ByWidth>
        )}
      </div>

      {openEntry && (
        <EntryPanel
          title={titleOf(openEntry)}
          position={at >= 0 ? `${offset + at + 1} of ${total}` : null}
          onPrevious={at > 0 ? () => openRow(rows[at - 1]!) : undefined}
          onNext={
            at >= 0 && at < rows.length - 1
              ? () => openRow(rows[at + 1]!)
              : undefined
          }
          onClose={() => openRow(null)}
          sheet={!wide}
          footer={
            <>
              <Button
                disabled={!openEntry.personFilter}
                onClick={() => {
                  setOpen(null);
                  const next = { ...filters, person: openEntry.personFilter };
                  setFilters(next);
                  go({ ...inAddress(next), entry: "", page: "", show: "" });
                }}
              >
                Filter by person
              </Button>
              <Button
                onClick={() => {
                  setOpen(null);
                  const next = { ...filters, record: openEntry.recordKey };
                  setFilters(next);
                  go({ ...inAddress(next), entry: "", page: "", show: "" });
                }}
              >
                Filter by record
              </Button>
            </>
          }
        >
          <EntryBody
            entry={openEntry}
            others={others}
            onOpen={(id) => {
              const row =
                rows.find((r) => r.id === id) ??
                others?.find((r) => r.id === id) ??
                null;
              openRow(row);
            }}
          />
        </EntryPanel>
      )}

      {!wide && (
        <SortSheet
          open={sorting}
          onOpenChange={setSorting}
          sort={sort}
          onSort={(c) => {
            setSorting(false);
            onSort(c);
          }}
        />
      )}
    </Page>
  );
}

type Address = Partial<
  Record<
    | "q"
    | "person"
    | "action"
    | "type"
    | "dates"
    | "from"
    | "to"
    | "record"
    | "sort"
    | "dir"
    | "group"
    | "page"
    | "show"
    | "entry",
    string
  >
>;

/** The filters as the address holds them. */
function inAddress(f: Filters): Address {
  return {
    q: f.search,
    person: f.person,
    action: f.action,
    type: f.type,
    dates: f.dates === "any" ? "" : f.dates,
    from: f.from,
    to: f.to,
    record: f.record,
  };
}

/** All of one entry: what it changed, then the other changes to its record. */
function EntryBody({
  entry,
  others,
  onOpen,
}: {
  entry: AuditRow;
  others: AuditRow[] | null;
  onOpen: (id: string) => void;
}) {
  const fact = (label: string, value: string | null, mono = false) =>
    value ? [{ label, value, mono }] : [];
  return (
    <div className="flex flex-col gap-6">
      <EntryDetails
        rows={[
          ...fact("Time", entry.timeFull),
          ...fact("Person", entry.person),
          ...fact("Role", entry.role),
          ...fact("Action", entry.action),
          ...fact("Type", entry.type),
          {
            label: "Record",
            value: entry.href ? (
              <Link href={entry.href} className="text-link">
                {entry.record}
              </Link>
            ) : entry.recordGone ? (
              `${entry.record} (deleted)`
            ) : (
              entry.record
            ),
          },
          ...fact("Field", entry.field),
          ...fact("Before", entry.withheld ? NOT_KEPT : entry.before),
          ...fact("After", entry.withheld ? NOT_KEPT : entry.after),
          ...fact("Entry ID", entry.id, true),
        ]}
      />
      <section>
        <h3 className={cn("mb-2", TYPE.itemTitle)}>
          Other changes to {entry.record}
        </h3>
        {others === null ? null : others.length === 0 ? (
          <p className="text-fg-muted">None.</p>
        ) : (
          <ul className="divide-y divide-border-muted rounded-md border border-border-default">
            {others.map((o) => (
              <li key={o.id}>
                <button
                  type="button"
                  onClick={() => onOpen(o.id)}
                  className="flex min-h-11 w-full flex-col px-4 py-2 text-left focus-inside hover:bg-control-hover"
                >
                  <span>
                    {o.legacy || !o.action
                      ? o.summary.replace(/\.$/, "")
                      : `${o.action}${o.field ? `: ${o.field}` : ""}`}
                  </span>
                  <span
                    className={cn("text-fg-muted tabular-nums", TYPE.small)}
                  >
                    {o.time}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** Phones: a row each, the record and field, the change, then who and when. */
function PhoneRows({
  rows,
  onOpen,
}: {
  rows: AuditRow[];
  onOpen: (row: AuditRow) => void;
}) {
  return (
    <ul className="divide-y divide-border-muted rounded-md border border-border-default bg-canvas">
      {rows.map((r) => (
        <li key={r.id}>
          <button
            type="button"
            onClick={() => onOpen(r)}
            className="flex w-full flex-col gap-1 px-4 py-3 text-left focus-inside"
          >
            <span className={TYPE.itemTitle}>
              {r.field ? `${r.record}: ${r.field}` : r.record}
            </span>
            <span>
              {r.legacy || !r.action ? (
                r.summary.replace(/\.$/, "")
              ) : r.before && r.after ? (
                <>
                  {r.action}: {r.before} →{" "}
                  <span className="font-semibold">{r.after}</span>
                </>
              ) : r.after ? (
                <>
                  {r.action}: <span className="font-semibold">{r.after}</span>
                </>
              ) : r.before ? (
                `${r.action}: ${r.before}`
              ) : (
                r.action
              )}
            </span>
            <span className={cn("text-fg-muted", TYPE.small)}>
              {r.person} · {r.time}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function ShowMore({
  shown,
  total,
  onMore,
}: {
  shown: number;
  total: number;
  onMore: () => void;
}) {
  if (shown >= total) return null;
  return (
    <div className="mt-4 flex flex-col items-center gap-2">
      <p className={cn("text-fg-muted tabular-nums", TYPE.small)}>
        {shown} of {total}
      </p>
      {shown < MOST_ON_A_PHONE && (
        <Button onClick={onMore}>
          {total - shown > STEP
            ? `Show ${STEP} more`
            : `Show the last ${total - shown}`}
        </Button>
      )}
    </div>
  );
}

/** Phones' Sort: a sheet with a row for each column that sorts. */
function SortSheet({
  open,
  onOpenChange,
  sort,
  onSort,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sort: { by: AuditSort; dir: SortDirection };
  onSort: (column: AuditSort) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Sort" changed={false} footer={null}>
        <div role="radiogroup" aria-label="Sort" className="flex flex-col">
          {(["time", "person", "action", "type", "record"] as const).map(
            (c) => {
              const on = sort.by === c;
              return (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => onSort(c)}
                  className="flex min-h-11 items-center gap-2 px-2 text-left focus-inside"
                >
                  <span className="flex size-4 shrink-0">
                    {on && <Check aria-hidden />}
                  </span>
                  {COLUMN_LABELS[c]}
                  {on &&
                    (sort.dir === "asc" ? (
                      <ArrowUp aria-hidden className="size-4" />
                    ) : (
                      <ArrowDown aria-hidden className="size-4" />
                    ))}
                </button>
              );
            },
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function FilterControls({
  action,
  filters,
  people,
  actions,
  types,
  onChange,
  stacked,
}: {
  action: string;
  filters: Filters;
  people: Option[];
  actions: Option[];
  types: Option[];
  onChange: (patch: Partial<Filters>) => void;
  stacked: boolean;
}) {
  // Without a script the controls are a plain form that reloads the page.
  const hydrated = useHydrated();
  const label = cn("block font-semibold", TYPE.label);
  const select = (
    id: "action" | "type" | "dates",
    name: string,
    first: Option | null,
    options: readonly Option[],
    width: string,
  ) => (
    <div className={stacked ? "" : width}>
      {stacked && (
        <label htmlFor={id} className={label}>
          {name}
        </label>
      )}
      <select
        id={id}
        name={id}
        aria-label={stacked ? undefined : name}
        value={filters[id]}
        onChange={(e) => onChange({ [id]: e.target.value })}
        className={fieldClass()}
      >
        {first && <option value={first.value}>{first.label}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
  return (
    <form
      method="get"
      action={action}
      onSubmit={(e) => e.preventDefault()}
      className={stacked ? "flex flex-col gap-4" : "contents"}
    >
      <PersonPicker
        people={people}
        value={filters.person}
        onChange={(person) => onChange({ person })}
        stacked={stacked}
        hydrated={hydrated}
      />
      {select(
        "action",
        "Action",
        { value: "", label: "All actions" },
        actions,
        "w-[160px]",
      )}
      {select(
        "type",
        "Type",
        { value: "", label: "All types" },
        types,
        "w-[180px]",
      )}
      {select("dates", "Dates", null, DATE_CHOICES, "w-[160px]")}
      {(filters.dates === "custom" || !hydrated) && (
        <div
          className={cn(
            "items-center gap-2",
            // Before the scripts run only a custom range has them; without
            // scripts they're how a range is asked for.
            filters.dates === "custom" ? "flex" : "hidden noscript:flex",
          )}
        >
          <label className={TYPE.small}>
            From
            <DateFilter
              name="from"
              value={filters.from}
              start=""
              onChange={(from) => onChange({ from: from ?? "" })}
              className={fieldClass()}
            />
          </label>
          <label className={TYPE.small}>
            To
            <DateFilter
              name="to"
              value={filters.to}
              start=""
              onChange={(to) => onChange({ to: to ?? "" })}
              className={fieldClass()}
            />
          </label>
        </div>
      )}
      {!hydrated && (
        <button
          type="submit"
          className={cn(buttonClass("default"), "hidden noscript:inline-flex")}
        >
          Apply
        </button>
      )}
    </form>
  );
}
