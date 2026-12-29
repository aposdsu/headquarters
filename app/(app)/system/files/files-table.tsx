"use client";

import {
  ArrowDown,
  ArrowUp,
  Archive,
  CircleHelp,
  Ellipsis,
  FileText,
  Image as ImageIcon,
  ListFilter,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox, CheckboxRow } from "@/components/ui/checkbox";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/field";
import { Counter } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Select } from "@/components/ui/select";
import { StatusLabel } from "@/components/ui/status-label";
import { Tooltip } from "@/components/ui/tooltip";
import { TYPE } from "@/components/ui/type";
import { SearchField } from "@/components/ui/search-field";
import { fileSize } from "@/lib/file-detail";
import { cn, within15s } from "@/lib/utils";
import type { StoredFileStatus } from "@/server/storage/listing";
import {
  LONG_PAGE_SIZES,
  Pagination,
  type LongPageSize,
} from "../../(shell)/members/pagination";
import { deleteFiles, saveRowsPerPage } from "./actions";

// The Stored files table: every file in R2, sortable, searchable and
// filtered, with the files that can go selectable for deleting. A profile
// photo in use, the logo and backups are never selectable.

export type FileRowView = {
  id: string;
  name: string;
  kind: string;
  kindLabel: string;
  belongsTo: { label: string; href: string | null } | null;
  size: number | null;
  uploadedAt: number | null;
  /** "Mar 2, 2027". */
  uploadedOn: string | null;
  /** "2027-03-02", for "Uploaded before". */
  uploadedDay: string | null;
  uploadedBy: string | null;
  status: StoredFileStatus;
  locked: null | "profile-photo" | "logo" | "blog-public" | "backup";
  /** "Mar 15". */
  deletedOn: string | null;
  deletedBy: string | null;
};

type ByKind = {
  kind: string;
  label: string;
  count: number;
  size: string | null;
};
type Column = "name" | "kind" | "belongs" | "size" | "uploaded" | "status";

const COLUMNS: { key: Column; label: string; right?: true }[] = [
  { key: "name", label: "Name" },
  { key: "kind", label: "Kind" },
  { key: "belongs", label: "Belongs to" },
  { key: "size", label: "Size", right: true },
  { key: "uploaded", label: "Uploaded" },
  { key: "status", label: "Status" },
];

const STATUS: Record<
  StoredFileStatus,
  { label: string; variant: "default" | "attention" | "danger" }
> = {
  "in-use": { label: "In use", variant: "default" },
  "not-in-use": { label: "Not in use", variant: "attention" },
  "no-record": { label: "Leftover", variant: "danger" },
  deleted: { label: "Deleted", variant: "default" },
};

const LOCKED = {
  "profile-photo": "Remove it from the profile.",
  logo: "Change it in Settings.",
  "blog-public":
    "The public blog uses it. The app deletes it once nothing public needs it.",
  backup: "Backups delete themselves after 30 days.",
};

const ICONS: Record<string, LucideIcon> = {
  "profile-photo": ImageIcon,
  "announcement-image": ImageIcon,
  "description-image": ImageIcon,
  "check-in-photo": ImageIcon,
  "store-photo": ImageIcon,
  "blog-image": ImageIcon,
  "blog-public": ImageIcon,
  "link-picture": ImageIcon,
  logo: ImageIcon,
  "event-file": FileText,
  "task-upload": FileText,
  backup: Archive,
};

const value = (r: FileRowView, c: Column): string | number => {
  switch (c) {
    case "name":
      return r.name.toLocaleLowerCase();
    case "kind":
      return r.kindLabel;
    case "belongs":
      return r.belongsTo?.label.toLocaleLowerCase() ?? "";
    case "size":
      return r.size ?? -1;
    case "uploaded":
      return r.uploadedAt ?? 0;
    case "status":
      return STATUS[r.status].label;
  }
};

const freed = (bytes: number) => fileSize(bytes);

/** Rows a phone or tablet shows, and adds with each "Show more". */
const STEP = 50;

export function FilesTable({
  rows,
  byKind,
  today,
  initialStatus,
  rowsPerPage,
}: {
  rows: FileRowView[];
  byKind: ByKind[];
  today: string;
  initialStatus: "" | "no-record";
  /** Their own choice, kept with their account. */
  rowsPerPage: number;
}) {
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState<string>(initialStatus);
  const [before, setBefore] = useState("");
  const [showDeleted, setShowDeleted] = useState(false);
  const [sort, setSort] = useState<{ by: Column; down: boolean }>({
    by: "size",
    down: true,
  });
  const [size, setSize] = useState<LongPageSize>(
    LONG_PAGE_SIZES.find((s) => Number(s) === rowsPerPage) ?? "50",
  );
  const [page, setPage] = useState(0);
  // Phones and tablets list rows and grow the list 50 at a time instead.
  const [more, setMore] = useState(STEP);
  const [said, setSaid] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState<FileRowView[] | null>(null);
  const [deleting, setDeleting] = useState(false);

  const restart = () => {
    setPage(0);
    setMore(STEP);
  };
  const term = search.trim().toLocaleLowerCase();
  const shown = rows
    .filter((r) => showDeleted || r.status !== "deleted")
    .filter(
      (r) =>
        !term ||
        r.name.toLocaleLowerCase().includes(term) ||
        (r.belongsTo?.label.toLocaleLowerCase().includes(term) ?? false),
    )
    .filter((r) => !kind || r.kind === kind)
    .filter((r) => !status || r.status === status)
    .filter(
      (r) => !before || (r.uploadedDay !== null && r.uploadedDay < before),
    )
    .sort((a, b) => {
      const x = value(a, sort.by);
      const y = value(b, sort.by);
      const order = x < y ? -1 : x > y ? 1 : 0;
      return (sort.down ? -order : order) || a.name.localeCompare(b.name);
    });
  const perPage = Number(size);
  const pages = Math.max(1, Math.ceil(shown.length / perPage));
  const at = Math.min(page, pages - 1);
  const visible = shown.slice(at * perPage, (at + 1) * perPage);
  const filters = Number(!!kind) + Number(!!status) + Number(!!before);
  const clear = () => {
    setKind("");
    setStatus("");
    setBefore("");
    setSearch("");
    restart();
  };

  const selectable = (r: FileRowView) => !r.locked && r.status !== "deleted";
  const chosen = rows.filter((r) => selected.has(r.id));
  const toggle = (id: string, on: boolean) =>
    setSelected((all) => {
      const next = new Set(all);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const pageSelectable = visible.filter(selectable);
  const allOnPage =
    pageSelectable.length > 0 &&
    pageSelectable.every((r) => selected.has(r.id));

  async function remove(files: FileRowView[]) {
    setDeleting(true);
    const what =
      files.length === 1 ? files[0]!.name : `the ${files.length} files`;
    const failed = `Couldn't delete ${what}. Try again.`;
    try {
      const result = await within15s(
        deleteFiles({
          fileIds: files.filter((f) => !f.id.includes(":")).map((f) => f.id),
          keys: files
            .filter((f) => f.id.startsWith("unrecorded:"))
            .map((f) => f.id.slice("unrecorded:".length)),
        }),
      );
      if (!result.ok) {
        toast.error(
          result.error === "invalid-input"
            ? (Object.values(result.fieldErrors)[0]?.[0] ?? failed)
            : failed,
        );
        return;
      }
      const one = files.length === 1 ? files[0]! : null;
      toast.success(
        `Deleted ${one ? one.name : `${result.data.count} files`}. ${freed(result.data.bytes)} freed.`,
      );
      setSelected(new Set());
      setConfirming(null);
    } catch {
      toast.error(
        `Couldn't delete ${what}. Check your connection and try again.`,
      );
    } finally {
      setDeleting(false);
    }
  }

  const header = (c: (typeof COLUMNS)[number]) => {
    const on = sort.by === c.key;
    return (
      <th
        key={c.key}
        aria-sort={on ? (sort.down ? "descending" : "ascending") : undefined}
        className={cn(
          "px-4 font-semibold whitespace-nowrap",
          c.right && "text-right",
        )}
      >
        <button
          type="button"
          onClick={() =>
            setSort(
              on ? { by: c.key, down: !sort.down } : { by: c.key, down: false },
            )
          }
          className="inline-flex items-center gap-1 hover:text-fg-default"
        >
          {c.label}
          {on &&
            (sort.down ? (
              <ArrowDown aria-hidden className="size-3" />
            ) : (
              <ArrowUp aria-hidden className="size-3" />
            ))}
        </button>
      </th>
    );
  };

  const box =
    "overflow-hidden rounded-md border border-border-default bg-canvas";
  const boxHeader =
    "flex min-h-12 flex-wrap items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-2";

  return (
    <>
      <section className={box} aria-labelledby="by-kind-heading">
        <div className={boxHeader}>
          <h2 id="by-kind-heading" className={TYPE.sectionTitle}>
            By kind
          </h2>
        </div>
        <ul>
          {byKind.map((k) => (
            <li
              key={k.kind}
              className="not-first:border-t not-first:border-border-muted"
            >
              <button
                type="button"
                onClick={() => {
                  setKind(k.kind);
                  restart();
                }}
                className="flex min-h-11 w-full items-center gap-4 px-4 py-2 text-left tabular-nums focus-inside hover:bg-control-hover"
              >
                <span className="flex-1">{k.label}</span>
                <span className="w-16 text-right text-fg-muted">{k.count}</span>
                <span className="w-20 text-right">
                  {k.size && k.count > 0 ? (
                    k.size
                  ) : (
                    <span className="text-fg-muted">–</span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-2">
          <SearchField
            label="Search files"
            className="min-w-0 flex-1 md:max-w-[320px]"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              restart();
            }}
          />
          <Popover>
            <PopoverTrigger asChild>
              <Button>
                <ListFilter aria-hidden />
                Filter
                {filters > 0 && <Counter>{filters}</Counter>}
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              className="flex w-72 flex-col gap-4 p-4"
            >
              <Field id="files-kind" label="Kind">
                {(props) => (
                  <Select
                    {...props}
                    value={kind || "all"}
                    onChange={(v) => {
                      setKind(v === "all" ? "" : v);
                      restart();
                    }}
                    options={[
                      { value: "all", label: "Any kind" },
                      ...byKind.map((k) => ({ value: k.kind, label: k.label })),
                    ]}
                  />
                )}
              </Field>
              <Field id="files-status" label="Status">
                {(props) => (
                  <Select
                    {...props}
                    value={status || "all"}
                    onChange={(v) => {
                      setStatus(v === "all" ? "" : v);
                      restart();
                    }}
                    options={[
                      { value: "all", label: "Any status" },
                      { value: "in-use", label: "In use" },
                      { value: "not-in-use", label: "Not in use" },
                      { value: "no-record", label: "Leftover" },
                    ]}
                  />
                )}
              </Field>
              <div>
                <p className="mb-2 font-semibold">Uploaded before</p>
                <DatePicker
                  label="Uploaded before"
                  value={before}
                  onChange={(v) => {
                    setBefore(v);
                    restart();
                  }}
                  today={today}
                />
              </div>
            </PopoverContent>
          </Popover>
        </div>

        <section className={box} aria-labelledby="files-heading">
          <div className={boxHeader}>
            <h2
              id="files-heading"
              className={cn(TYPE.sectionTitle, "tabular-nums")}
            >
              {shown.length} {shown.length === 1 ? "file" : "files"}
            </h2>
            <span className="ml-auto">
              <CheckboxRow
                checked={showDeleted}
                onCheckedChange={setShowDeleted}
              >
                Show deleted
              </CheckboxRow>
            </span>
          </div>
          {chosen.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-b border-border-muted bg-accent-muted px-4 py-2">
              <span className="tabular-nums">{chosen.length} selected</span>
              <Button
                variant="danger-outline"
                size="small"
                className="ml-auto"
                onClick={() => setConfirming(chosen)}
              >
                Delete {chosen.length} {chosen.length === 1 ? "file" : "files"}…
              </Button>
            </div>
          )}
          {shown.length === 0 ? (
            <p className="flex min-h-11 flex-wrap items-center gap-2 px-4 py-3 text-fg-muted">
              {filters || term ? (
                <>
                  No files match these filters.
                  <button type="button" onClick={clear} className="text-link">
                    Clear filters
                  </button>
                </>
              ) : (
                "Nothing stored yet."
              )}
            </p>
          ) : (
            <>
              <ul className="lg:hidden" id="stored-files-rows">
                {shown.slice(0, more).map((r) => (
                  <FileListRow
                    key={r.id}
                    row={r}
                    selected={selected.has(r.id)}
                    onSelect={(on) => toggle(r.id, on)}
                    onDelete={() => setConfirming([r])}
                  />
                ))}
              </ul>
              <div className="hidden overflow-x-auto lg:block">
                <table className="w-full text-sm leading-5">
                  <thead className="bg-canvas-subtle text-xs leading-4.5 text-fg-muted">
                    <tr className="h-9 text-left">
                      <th className="w-12 px-4">
                        <Checkbox
                          label="Select every file on this page"
                          checked={allOnPage}
                          disabled={pageSelectable.length === 0}
                          onCheckedChange={(on) =>
                            pageSelectable.forEach((r) => toggle(r.id, on))
                          }
                        />
                      </th>
                      {COLUMNS.map(header)}
                      <th className="w-12 px-4">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((r) => (
                      <FileTableRow
                        key={r.id}
                        row={r}
                        selected={selected.has(r.id)}
                        onSelect={(on) => toggle(r.id, on)}
                        onDelete={() => setConfirming([r])}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
        {shown.length > STEP && (
          <div className="flex flex-col items-center gap-2 lg:hidden">
            <p className={cn("text-fg-muted tabular-nums", TYPE.small)}>
              {Math.min(more, shown.length)} of {shown.length}
            </p>
            {more < shown.length ? (
              <Button
                onClick={() => {
                  const first = more;
                  const next = Math.min(shown.length, more + STEP);
                  setMore(next);
                  setSaid(`Showing ${next} of ${shown.length}.`);
                  // Keyboard focus moves to the first new row.
                  requestAnimationFrame(() =>
                    document
                      .querySelectorAll<HTMLElement>("#stored-files-rows > li")
                      [first]?.focus(),
                  );
                }}
              >
                {shown.length - more > STEP
                  ? `Show ${STEP} more`
                  : `Show the last ${shown.length - more}`}
              </Button>
            ) : (
              <p className={cn("text-fg-muted", TYPE.small)}>
                That&apos;s all {shown.length}.
              </p>
            )}
            <p aria-live="polite" className="sr-only">
              {said}
            </p>
          </div>
        )}
        {shown.length > 0 && (
          <div className="hidden lg:block">
            <Pagination
              // Stored files grows every year, so there's no All.
              sizes={LONG_PAGE_SIZES}
              size={size}
              onSize={(s) => {
                setSize(s);
                restart();
                void saveRowsPerPage(Number(s));
              }}
              from={at * perPage + 1}
              to={Math.min(shown.length, (at + 1) * perPage)}
              total={shown.length}
              onPrevious={at > 0 ? () => setPage(at - 1) : undefined}
              onNext={at < pages - 1 ? () => setPage(at + 1) : undefined}
            />
          </div>
        )}
      </div>

      <ConfirmDelete
        files={confirming}
        deleting={deleting}
        onCancel={() => !deleting && setConfirming(null)}
        onConfirm={(files) => void remove(files)}
      />
    </>
  );
}

type RowProps = {
  row: FileRowView;
  selected: boolean;
  onSelect: (on: boolean) => void;
  onDelete: () => void;
};

/** The row's checkbox; locked rows say why on hover. */
function RowCheckbox({ row: r, selected, onSelect }: RowProps) {
  const lock = r.locked ? LOCKED[r.locked] : null;
  const checkbox = (
    <Checkbox
      label={`Select ${r.name}`}
      checked={selected}
      disabled={!!lock || r.status === "deleted"}
      onCheckedChange={onSelect}
    />
  );
  return lock ? (
    <Tooltip label={lock}>
      <span className="inline-flex">{checkbox}</span>
    </Tooltip>
  ) : (
    checkbox
  );
}

function BelongsTo({ row: r }: { row: FileRowView }) {
  if (!r.belongsTo) return <span className="text-fg-muted">Nothing</span>;
  return r.belongsTo.href ? (
    <Link href={r.belongsTo.href} className="text-link underline">
      {r.belongsTo.label}
    </Link>
  ) : (
    <>{r.belongsTo.label}</>
  );
}

function Status({ row: r }: { row: FileRowView }) {
  if (r.status === "deleted") {
    return (
      <span className="text-fg-muted">
        Deleted {r.deletedOn} by {r.deletedBy}
      </span>
    );
  }
  const status = STATUS[r.status];
  return <StatusLabel variant={status.variant}>{status.label}</StatusLabel>;
}

/** "…": Delete file…, or for a locked file only Open, where it lives. */
function RowMenu({ row: r, onDelete }: RowProps) {
  const lock = r.locked ? LOCKED[r.locked] : null;
  if (r.status === "deleted" || (lock && !r.belongsTo?.href)) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="invisible"
          size="icon"
          aria-label={`More for ${r.name}`}
        >
          <Ellipsis aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {lock ? (
          <DropdownMenuItem asChild>
            <Link href={r.belongsTo!.href!}>Open</Link>
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onSelect={onDelete}>Delete file…</DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const size = (r: FileRowView) =>
  r.size === null ? <span className="text-fg-muted">–</span> : fileSize(r.size);

/** A file in the desktop's table. */
function FileTableRow(props: RowProps) {
  const r = props.row;
  const Icon = ICONS[r.kind] ?? CircleHelp;
  return (
    <tr className="h-11 border-t border-border-muted tabular-nums">
      <td className="px-4 py-2">
        <RowCheckbox {...props} />
      </td>
      <td className="px-4 py-2">
        <span className="flex min-w-40 items-center gap-2">
          <Icon aria-hidden className="size-4 shrink-0 text-fg-muted" />
          <span className="break-all">{r.name}</span>
        </span>
      </td>
      <td className="px-4 py-2 whitespace-nowrap">{r.kindLabel}</td>
      <td className="px-4 py-2">
        <BelongsTo row={r} />
      </td>
      <td className="px-4 py-2 text-right whitespace-nowrap">{size(r)}</td>
      <td className="px-4 py-2 whitespace-nowrap">
        {r.uploadedOn ?? <span className="text-fg-muted">–</span>}
        {r.uploadedBy && (
          <span className={cn("block text-fg-muted", TYPE.small)}>
            {r.uploadedBy}
          </span>
        )}
      </td>
      <td className="px-4 py-2 whitespace-nowrap">
        <Status row={r} />
      </td>
      <td className="px-4 py-2">
        <RowMenu {...props} />
      </td>
    </tr>
  );
}

/** A file on phones and tablets: a row with the table's columns as lines. */
function FileListRow(props: RowProps) {
  const r = props.row;
  const Icon = ICONS[r.kind] ?? CircleHelp;
  return (
    <li
      tabIndex={-1}
      className="flex flex-wrap items-start gap-3 px-4 py-2.5 tabular-nums not-first:border-t not-first:border-border-muted md:py-3"
    >
      <span className="mt-0.5 flex shrink-0">
        <RowCheckbox {...props} />
      </span>
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-muted" />
      <div className="min-w-20 flex-1">
        <p className={cn("break-all", TYPE.itemTitle)}>{r.name}</p>
        <p className={cn("text-fg-muted", TYPE.small)}>
          {r.kindLabel} · {size(r)}
          {r.uploadedOn && ` · ${r.uploadedOn}`}
          {r.uploadedBy && ` · ${r.uploadedBy}`}
        </p>
        <p className={cn("mt-1", TYPE.small)}>
          <BelongsTo row={r} />
        </p>
        <div className="mt-1">
          <Status row={r} />
        </div>
      </div>
      <RowMenu {...props} />
    </li>
  );
}

// The kinds of place a file in use belongs to, told apart by where its link
// goes, as "event" and "events".
const PLACES: { prefix: string; one: string; many: string }[] = [
  { prefix: "/events/", one: "event", many: "events" },
  { prefix: "/announcements/", one: "announcement", many: "announcements" },
  { prefix: "/tasks/", one: "task", many: "tasks" },
  { prefix: "/store/", one: "store item", many: "store items" },
];
const OTHER_PLACE = { prefix: "", one: "place", many: "places" };

/** One line of what deleting changes, with the places' names under it. */
type Change = { line: string; places: string[] };

/** What deleting changes: one line for each kind of place, then the rest. */
function changes(files: FileRowView[]): Change[] {
  const byKind = new Map<(typeof PLACES)[number], FileRowView[]>();
  for (const f of files.filter((f) => f.status === "in-use")) {
    const kind =
      PLACES.find((p) => f.belongsTo?.href?.startsWith(p.prefix)) ??
      OTHER_PLACE;
    byKind.set(kind, [...(byKind.get(kind) ?? []), f]);
  }
  const lines: Change[] = [...byKind].map(([kind, inKind]) => {
    const places = [
      ...new Set(
        inKind.flatMap((f) => (f.belongsTo ? [f.belongsTo.label] : [])),
      ),
    ];
    return {
      line: `${inKind.length} from ${places.length} ${places.length === 1 ? kind.one : kind.many}`,
      places,
    };
  });
  const unused = files.filter((f) => f.status === "not-in-use").length;
  if (unused) lines.push({ line: `${unused} not in use`, places: [] });
  const leftover = files.filter((f) => f.status === "no-record").length;
  if (leftover) lines.push({ line: `${leftover} left over`, places: [] });
  return lines;
}

function ConfirmDelete({
  files,
  deleting,
  onCancel,
  onConfirm,
}: {
  files: FileRowView[] | null;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: (files: FileRowView[]) => void;
}) {
  const one = files?.length === 1 ? files[0]! : null;
  const n = files?.length ?? 0;
  return (
    <Dialog open={files !== null} onOpenChange={(open) => !open && onCancel()}>
      {files && (
        <DialogContent
          title={one ? `Delete ${one.name}?` : `Delete ${n} files?`}
          description={
            one && one.status === "in-use" && one.belongsTo
              ? `It disappears from ${one.belongsTo.label}. This can't be undone.`
              : "This can't be undone."
          }
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={deleting}>Cancel</Button>
              </DialogClose>
              <Button
                variant="danger"
                busy={deleting}
                onClick={() => onConfirm(files)}
              >
                {deleting
                  ? "Deleting…"
                  : one
                    ? "Delete file"
                    : `Delete ${n} files`}
              </Button>
            </>
          }
        >
          {!one && (
            <div className="mt-1">
              <p className="font-semibold">What changes</p>
              <ul className="mt-2 overflow-hidden rounded-md border border-border-default">
                {changes(files).map(({ line, places }) => (
                  <li
                    key={line}
                    className="border-border-muted px-4 py-2 not-first:border-t"
                  >
                    {line}
                    {places.length > 0 && (
                      <span className={cn("block text-fg-muted", TYPE.small)}>
                        {places.join(", ")}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </DialogContent>
      )}
    </Dialog>
  );
}
