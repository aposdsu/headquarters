"use client";

import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  CircleAlert,
  Clock,
  Copy,
  Lock,
  Minus,
  MoveHorizontal,
  Plus,
} from "lucide-react";
import Link from "next/link";
import {
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type CSSProperties,
} from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { FIRST_ROWS } from "@/components/ui/by-width";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TYPE } from "@/components/ui/type";
import { readPhone } from "@/lib/phone";
import { cn } from "@/lib/utils";
import {
  NAME_COLUMN,
  problemWith,
  rawValue,
  shownAs,
  valuesShown,
  type Column,
  type TableMember,
} from "@/server/members/table-view";
import {
  columnWidths,
  limit,
  MAX_WIDTH,
  STEP,
  textWidth,
} from "./column-widths";
import {
  BirthdayPopover,
  CellNote,
  ChoiceList,
  DateEditor,
  Floating,
  MultiList,
  TextEditor,
  type Move,
  type Note,
} from "./grid-popups";

// The officer table as a spreadsheet: one cell selected at a time, moved by the
// arrows, read in full when it doesn't fit, edited in place once "Edit table"
// is on, with columns that resize. A draft only marks its cell; nothing is
// saved here.

/** A cell: the header row's `row` is "". */
type At = { row: string; col: string };

export type GridDrafts = Record<string, Record<string, string>>;

const SELECT = "select";
const MENU_COLUMN = "menu";
const PHONE_NAME_WIDTH = 240;
const CHOSEN = new Set(["choice", "positions", "names", "date", "birthday"]);
const SEVERAL = new Set(["positions", "names"]);
const isText = (c: Column) =>
  c.type === "text" || c.type === "email" || c.type === "paragraph";

const key = (at: At) => `${at.row}/${at.col}`;

/** What a cell holds now, and how it stands. */
function read(
  m: TableMember,
  c: Column,
  draft: string | undefined,
  editing: boolean,
  failure: string | undefined,
) {
  const raw = rawValue(m, c.id);
  const value = draft ?? raw;
  const changed = draft !== undefined && draft !== raw;
  const locked = c.id === "email" && c.editable && !m.emailEditable;
  const canChange = editing && c.editable && !locked;
  const error = changed
    ? (problemWith(c, value) ?? failure)
    : (failure ?? undefined);
  const noEmail = !value && !!m.noEmail && c.id === "email";
  const shown = shownAs(m, c, value);
  const waiting = c.id === "email" && !changed && !!m.emailWaiting;
  const lock = editing && !canChange ? (locked ? m.emailLock : c.lock) : "";
  const note: Note | undefined = error
    ? { kind: "error", text: error }
    : changed
      ? {
          kind: "was",
          text: `Previous: ${
            shownAs(m, c, raw) ||
            (c.type === "positions" ? "Not assigned" : "Empty")
          }`,
        }
      : lock
        ? { kind: "lock", text: lock }
        : waiting
          ? { kind: "say", text: "Waiting to confirm" }
          : c.id === "email" && m.bouncedOn
            ? { kind: "say", text: `Bounced ${m.bouncedOn}` }
            : undefined;
  return {
    raw,
    value,
    changed,
    locked,
    canChange,
    error,
    noEmail,
    shown,
    waiting,
    note,
  };
}

type RowProps = {
  m: TableMember;
  columns: Column[];
  widths: Record<string, number>;
  font: string;
  index: number;
  rowIndex: number;
  editing: boolean;
  phone: boolean;
  desktop: boolean;
  unsized: boolean;
  /** Past the rows a phone is given until the scripts run. */
  late: boolean;
  checked: boolean;
  canSelect: boolean;
  /** The selected column, when the selection is in this row. */
  selected?: string;
  /** The column that's the table's one Tab stop, when it's in this row. */
  stop?: string;
  /** The column whose list or field is open. */
  open?: string;
  /** The column the note on screen describes. */
  described?: string;
  noteId: string;
  drafts?: Record<string, string>;
  failures?: Record<string, string>;
  menu: (tabIndex: number) => ReactNode;
};

const ring =
  "outline-2 -outline-offset-2 outline-accent-emphasis outline-solid";
const cellBase =
  "relative h-11 border-r border-b border-border-muted p-0 align-middle outline-none lg:h-9";

/** Leaves the checkbox or "…" column out of a phone's grid without its cells. */
const NOT_ON_PHONES =
  "max-md:invisible max-md:overflow-hidden max-md:border-0!";

const Row = memo(
  function Row(p: RowProps) {
    const { m } = p;
    const stop = (col: string) => (p.stop === col ? 0 : -1);
    const tone = p.editing ? "bg-canvas-subtle" : "bg-canvas";
    const cellProps = (col: string) => ({
      "data-cell": true,
      "data-row": m.id,
      "data-col": col,
    });
    return (
      <tr
        id={`row-${m.id}`}
        aria-rowindex={p.rowIndex}
        className={cn(
          "group/row",
          p.late && "max-md:hidden max-md:noscript:table-row",
        )}
      >
        {!p.phone && (
          <td
            role="gridcell"
            {...cellProps(SELECT)}
            className={cn(
              cellBase,
              "sticky left-0 z-10 text-center",
              tone,
              p.selected === SELECT && ring,
              p.unsized && NOT_ON_PHONES,
            )}
          >
            {p.canSelect && !p.editing ? (
              <span data-control-box className="flex justify-center">
                <Checkbox
                  label={`Select ${m.name}`}
                  checked={p.checked}
                  tabIndex={stop(SELECT)}
                  onCheckedChange={() => {}}
                />
              </span>
            ) : (
              <span
                tabIndex={stop(SELECT)}
                data-control
                className={cn("block text-fg-muted outline-none!", TYPE.small)}
              >
                {p.editing ? p.index + 1 : ""}
              </span>
            )}
          </td>
        )}
        <th
          scope="row"
          role="rowheader"
          aria-label={m.name}
          aria-readonly={p.editing || undefined}
          {...cellProps("name")}
          style={{ left: p.phone ? 0 : p.widths[SELECT] }}
          className={cn(
            cellBase,
            "sticky z-10 px-3 text-left font-normal",
            tone,
            p.selected === "name" && ring,
            p.unsized && "max-md:left-0!",
          )}
        >
          <span className="flex min-w-0 items-center gap-2">
            {(p.phone || p.unsized) && !p.late && p.canSelect && (
              <span
                data-control-box
                className={cn("flex", p.unsized && "md:hidden noscript:hidden")}
              >
                <Checkbox
                  label={`Select ${m.name}`}
                  checked={p.checked}
                  onCheckedChange={() => {}}
                />
              </span>
            )}
            <MemberAvatar
              initials={m.initials}
              size={24}
              photoUrl={m.photoUrl}
            />
            <Link
              href={`/members/${m.id}`}
              tabIndex={stop("name")}
              data-control
              data-value
              // The cell's ring shows the focus; a second one round the name
              // would read as two.
              className="block min-w-0 truncate leading-9 font-semibold focus-visible:outline-none!"
            >
              {m.name}
            </Link>
            {p.desktop && m.pronouns && (
              <span
                className={cn(
                  "whitespace-nowrap text-fg-muted",
                  TYPE.small,
                  p.unsized && "max-lg:hidden",
                )}
              >
                {m.pronouns}
              </span>
            )}
            {/* Narrow windows have no arrow-key way to it. */}
            {(p.phone || p.unsized) && !p.late && (
              <span
                className={cn(
                  "ml-auto",
                  p.unsized && "md:hidden noscript:hidden",
                )}
              >
                {p.menu(0)}
              </span>
            )}
          </span>
        </th>
        {p.columns.map((c) => (
          <Cell
            key={c.id}
            m={m}
            c={c}
            width={p.widths[c.id]!}
            font={p.font}
            editing={p.editing}
            draft={p.drafts?.[c.id]}
            failure={p.failures?.[c.id]}
            selected={p.selected === c.id}
            stop={p.stop === c.id}
            open={p.open === c.id}
            describedBy={p.described === c.id ? p.noteId : undefined}
          />
        ))}
        <td aria-hidden className="border-b border-border-muted p-0" />
        {!p.phone && (
          <td
            role="gridcell"
            {...cellProps(MENU_COLUMN)}
            className={cn(
              "sticky right-0 z-10 border-b border-l border-border-default border-b-border-muted p-0 text-center",
              tone,
              p.selected === MENU_COLUMN && ring,
              p.unsized && NOT_ON_PHONES,
            )}
          >
            {p.menu(stop(MENU_COLUMN))}
          </td>
        )}
      </tr>
    );
  },
  // The menu is drawn from the member and its drafts, which are compared.
  (a, b) =>
    (Object.keys(b) as (keyof RowProps)[]).every(
      (k) => k === "menu" || same(a[k], b[k]),
    ),
);

/** Whether two props hold the same things, one level down. */
function same(a: unknown, b: unknown) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (k) =>
        (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k],
    )
  );
}

function Cell({
  m,
  c,
  width,
  font,
  editing,
  draft,
  failure,
  selected,
  stop,
  open,
  describedBy,
}: {
  m: TableMember;
  c: Column;
  width: number;
  font: string;
  editing: boolean;
  draft?: string;
  failure?: string;
  selected: boolean;
  stop: boolean;
  open: boolean;
  describedBy?: string;
}) {
  const s = read(m, c, draft, editing, failure);
  const chosen = CHOSEN.has(c.type);
  const several = SEVERAL.has(c.type) ? valuesShown(c, s.value) : [];
  // Several that don't fit show the first and how many more there are.
  const room = width - 25 - (chosen ? 20 : 0);
  const more =
    several.length > 1 && font && textWidth(several.join(", "), font) > room
      ? several.length - 1
      : 0;
  const empty = s.noEmail ? "No email" : "Empty";
  const bouncing =
    m.bounced && (c.id === "email" || c.id === "email-bounces") && !s.changed;
  const muted = !s.shown || (c.id === "email-bounces" && s.value === "no");
  const lockedHere = editing && s.locked;
  const popup = c.type === "choice" ? "listbox" : "dialog";
  return (
    <td
      role="gridcell"
      data-cell
      data-row={m.id}
      data-col={c.id}
      tabIndex={stop ? 0 : -1}
      aria-label={`${s.shown || empty}${s.changed ? ", changed" : ""}${s.waiting ? ", Waiting to confirm" : ""}`}
      aria-readonly={editing && !s.canChange ? true : undefined}
      aria-invalid={s.error ? true : undefined}
      aria-haspopup={s.canChange && chosen ? popup : undefined}
      aria-expanded={s.canChange && chosen ? open : undefined}
      aria-describedby={describedBy}
      aria-description={describedBy ? undefined : s.note?.text}
      className={cn(
        cellBase,
        "px-3 whitespace-nowrap",
        chosen && "pr-8",
        s.changed
          ? "bg-attention-muted"
          : editing && !s.canChange
            ? "bg-canvas-subtle"
            : "bg-canvas",
        s.error && "shadow-[inset_0_0_0_1px_var(--danger-fg)]",
        selected && ring,
      )}
    >
      <span className="flex min-w-0 items-center gap-1">
        <span
          data-value
          data-more={more || undefined}
          className={cn(
            "block min-w-0 truncate leading-5",
            muted && "text-fg-muted",
            bouncing && "text-danger-fg",
          )}
        >
          {s.noEmail ? "No email" : more ? several[0] : s.shown || "—"}
        </span>
        {more > 0 && (
          // Drawn by CSS: the cell's name already holds every value, and what
          // a label shows has to be part of its name.
          <span
            aria-hidden
            data-label={`+${more}`}
            className="shrink-0 rounded-full border border-border-default px-1.5 text-xs leading-4.5 text-fg-muted after:content-[attr(data-label)]"
          />
        )}
      </span>
      {s.changed && (
        <span
          aria-hidden
          className="absolute top-0 left-0 size-0 border-t-8 border-r-8 border-t-attention-fg border-r-transparent"
        />
      )}
      {s.error ? (
        <CircleAlert
          aria-hidden
          className="absolute top-1/2 right-2 size-4 -translate-y-1/2 text-danger-fg"
        />
      ) : s.waiting ? (
        <Clock
          aria-hidden
          className="absolute top-1/2 right-2 size-3 -translate-y-1/2 text-fg-muted"
        />
      ) : lockedHere ? (
        <Lock
          aria-hidden
          className="absolute top-1/2 right-2 size-3 -translate-y-1/2 text-fg-muted"
        />
      ) : (
        s.canChange &&
        chosen && (
          <ChevronDown
            aria-hidden
            className="absolute top-1/2 right-2 size-4 -translate-y-1/2 text-fg-muted"
          />
        )
      )}
    </td>
  );
}

export function MembersGrid({
  columns,
  members,
  offset,
  total,
  editing,
  phone,
  desktop,
  unsized = false,
  sort,
  onSort,
  canSelect,
  selected,
  onTick,
  onTickAll,
  drafts,
  failures,
  onChange,
  onUndo,
  widths: saved,
  onWidths,
  onSaveWidths,
  rowMenu,
  unsaved,
  jump,
}: {
  /** The columns after Name, in order. */
  columns: Column[];
  /** The rows on this page. */
  members: TableMember[];
  /** How many come before them, and how many there are in all. */
  offset: number;
  total: number;
  editing: boolean;
  phone: boolean;
  desktop: boolean;
  /**
   * The width isn't known yet: a tablet's or desktop's grid is drawn, and the
   * styles give a phone its own.
   */
  unsized?: boolean;
  sort: { id: string; direction: 1 | -1 };
  onSort: (column: string) => void;
  canSelect: boolean;
  selected: ReadonlySet<string>;
  onTick: (memberId: string) => void;
  onTickAll: (on: boolean) => void;
  drafts: GridDrafts;
  /** Why the server refused a cell, by member and then column. */
  failures: Record<string, Record<string, string>>;
  onChange: (member: TableMember, column: string, value: string) => void;
  onUndo: () => boolean;
  widths: Record<string, number> | null;
  onWidths: (widths: Record<string, number> | null) => void;
  onSaveWidths: (widths: Record<string, number>) => void;
  rowMenu: (member: TableMember, tabIndex: number) => ReactNode;
  /** Said when it changes: "2 unsaved changes". */
  unsaved: string;
  /** A cell to move to, from the list of rows that weren't saved. */
  jump: (At & { time: number }) | null;
}) {
  const id = useId();
  const noteId = `${id}-note`;
  const box = useRef<HTMLDivElement>(null);
  const [sel, setSel] = useState<At | null>(null);
  const [open, setOpen] = useState<
    (At & { typed?: string; pressed?: boolean }) | null
  >(null);
  const [sheet, setSheet] = useState<At | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [dragging, setDragging] = useState<{ col: string; x: number } | null>(
    null,
  );
  const [full, setFull] = useState<{ at: string; lines: string[] } | null>(
    null,
  );
  const [dismissed, setDismissed] = useState("");
  const [room, setRoom] = useState(0);
  const [font, setFont] = useState("");
  const [fade, setFade] = useState(false);
  const [said, setSaid] = useState("");

  const selectWidth = desktop ? 40 : 44;
  const menuWidth = 44;
  const starts = [NAME_COLUMN, ...columns].map((c) => ({
    id: c.id,
    width: phone && c.id === "name" ? PHONE_NAME_WIDTH : (c.width ?? 160),
  }));
  const edges = phone ? 0 : selectWidth + menuWidth;
  const widths: Record<string, number> = {
    ...columnWidths(starts, phone ? null : saved, room ? room - edges : 0),
    [SELECT]: selectWidth,
  };
  // The first column never takes more than half the box, however wide it was
  // left.
  if (!phone && room) widths.name = Math.min(widths.name!, room / 2);
  const tableWidth = starts.reduce((n, c) => n + widths[c.id]!, 0) + edges;

  // While the width isn't known, a phone's widths go along for the styles.
  const phoneWidth = (c: (typeof starts)[number]) =>
    c.id === "name" ? PHONE_NAME_WIDTH : c.width;
  const sized = (width: number, onPhones: number) => ({
    style: {
      width,
      ...(unsized && { "--on-phones": `${onPhones}px` }),
    } as CSSProperties,
    className: unsized ? "max-md:w-(--on-phones)!" : undefined,
  });

  const order = [
    ...(phone ? [] : [SELECT]),
    "name",
    ...columns.map((c) => c.id),
    ...(phone ? [] : [MENU_COLUMN]),
  ];
  const rows = ["", ...members.map((m) => m.id)];
  const column = (col: string) => columns.find((c) => c.id === col);
  const member = (row: string) => members.find((m) => m.id === row);
  const stateOf = (at: At) => {
    const m = member(at.row);
    const c = column(at.col);
    return m && c
      ? {
          m,
          c,
          ...read(m, c, drafts[m.id]?.[c.id], editing, failures[m.id]?.[c.id]),
        }
      : null;
  };
  const here =
    sel && rows.includes(sel.row) && order.includes(sel.col) ? sel : null;
  const stop = here ?? { row: members[0]?.id ?? "", col: "name" };

  const element = (at: At) =>
    box.current?.querySelector<HTMLElement>(
      `[data-cell][data-row="${at.row}"][data-col="${at.col}"]`,
    ) ?? null;

  /** Brings a cell out from under the sticky columns. */
  function reveal(cell: HTMLElement) {
    const scroller = box.current;
    const col = cell.dataset.col!;
    if (!scroller || col === "name" || col === SELECT || col === MENU_COLUMN) {
      return;
    }
    const outer = scroller.getBoundingClientRect();
    const r = cell.getBoundingClientRect();
    const left = outer.left + (phone ? 0 : selectWidth) + widths.name!;
    const right = outer.right - (phone ? 0 : menuWidth);
    if (r.right > right) {
      scroller.scrollLeft += Math.min(r.right - right, r.left - left);
    } else if (r.left < left) scroller.scrollLeft -= left - r.left;
  }

  function focus(at: At) {
    const cell = element(at);
    if (!cell) return;
    const control =
      cell.querySelector<HTMLElement>("[data-control]") ??
      cell.querySelector<HTMLElement>("button");
    (control ?? cell).focus({ preventScroll: true });
    cell.scrollIntoView({ block: "nearest", inline: "nearest" });
    reveal(cell);
  }

  function go(at: At) {
    flushSync(() => {
      setSel(at);
      setDismissed("");
    });
    focus(at);
  }

  function activate(
    at: At,
    { typed, pressed }: { typed?: string; pressed?: boolean } = {},
  ) {
    const s = stateOf(at);
    if (!s?.canChange) return;
    flushSync(() => {
      setSel(at);
      setOpen({ ...at, typed, pressed });
    });
  }

  /** The next cell that can change, row after row, or null past the end. */
  function nextEditable(from: At, step: 1 | -1): At | null {
    const all = members.flatMap((m) =>
      order.map((col) => ({ row: m.id, col })),
    );
    const at = all.findIndex((c) => key(c) === key(from));
    const start = at < 0 ? (step === 1 ? -1 : 0) : at;
    for (let i = start + step; i >= 0 && i < all.length; i += step) {
      if (stateOf(all[i]!)?.canChange) return all[i]!;
    }
    return null;
  }

  const outside = (which: "before" | "after") =>
    document.querySelector<HTMLElement>(`[data-grid-${which}]`)?.focus();

  function move(from: At, to: Move) {
    if (to === "next" || to === "previous") {
      const next = nextEditable(from, to === "next" ? 1 : -1);
      if (next) go(next);
      else outside(to === "next" ? "after" : "before");
    } else if (to === "down" || to === "up") {
      const at = rows.indexOf(from.row) + (to === "down" ? 1 : -1);
      go({
        row: rows[Math.max(1, Math.min(rows.length - 1, at))]!,
        col: from.col,
      });
    } else if (to === "stay") go(from);
  }

  function finish(at: At, value: string | null, to: Move) {
    const s = stateOf(at);
    flushSync(() => {
      if (value !== null && s && value !== s.value) {
        onChange(s.m, s.c.id, s.c.type === "email" ? value.trim() : value);
      }
      setOpen(null);
    });
    // A wrong value left by Enter keeps the selection, with its message.
    const wrong =
      value !== null && s && value !== s.raw && !!problemWith(s.c, value);
    move(at, wrong && (to === "down" || to === "up") ? "stay" : to);
  }

  function copy(text: string) {
    void navigator.clipboard.writeText(text).then(
      () => toast.success("Copied."),
      () => toast.error("Couldn't copy."),
    );
  }

  function fullText(at: At) {
    const m = member(at.row);
    if (!m) return "";
    if (at.col === "name") return m.name;
    return stateOf(at)?.shown ?? "";
  }

  // Columns.

  const liveWidths = () =>
    Object.fromEntries(
      starts.map((c) => [c.id, limit(widths[c.id]!, desktop)]),
    );
  const most = (col: string) =>
    col === "name" ? Math.min(MAX_WIDTH, room / 2) : MAX_WIDTH;

  /** Every column keeps its width from the first resize on. */
  const resized = (col: string, width: number) => ({
    ...saved,
    ...liveWidths(),
    [col]: limit(width, desktop, most(col)),
  });

  const label = (col: string) =>
    col === "name" ? "Name" : (column(col)?.label ?? "");

  const announce = (col: string, width: number) =>
    setSaid(`${label(col)} column, ${width} pixels wide`);

  function setWidth(col: string, width: number, save: boolean) {
    const next = resized(col, width);
    onWidths(next);
    announce(col, next[col]!);
    if (save) onSaveWidths(next);
    else dirty.current = next;
  }

  /** The longest value on this page, or the header, whichever is longer. */
  function fitted(col: string) {
    const grid = box.current!.querySelector("table")!;
    const style = getComputedStyle(grid);
    const c = column(col);
    if (col === "name") {
      const links = [
        ...grid.querySelectorAll<HTMLElement>('[data-col="name"] a'),
      ];
      const range = document.createRange();
      return Math.max(
        ...links.map((a) => {
          range.selectNodeContents(a);
          const extra = [...a.parentElement!.children]
            .filter((x) => x !== a)
            .reduce((n, x) => n + x.getBoundingClientRect().width + 8, 0);
          return Math.ceil(range.getBoundingClientRect().width + extra) + 27;
        }),
      );
    }
    if (!c) return widths[col]!;
    const body = `${style.fontSize} ${style.fontFamily}`;
    const values = members.map((m) => {
      const s = read(m, c, drafts[m.id]?.[c.id], editing, undefined);
      return textWidth(s.noEmail ? "No email" : s.shown, body);
    });
    const header = textWidth(c.label, `600 12px ${style.fontFamily}`) + 18;
    return Math.ceil(
      Math.max(
        header + 24,
        ...values.map((v) => v + 26 + (CHOSEN.has(c.type) ? 20 : 0)),
      ),
    );
  }

  const fit = (col: string) => setWidth(col, fitted(col), true);

  /** A width set from the keyboard, kept once the header is left. */
  const dirty = useRef<Record<string, number> | null>(null);
  const drag = useRef<{
    col: string;
    x: number;
    width: number;
    before: Record<string, number> | null;
    next: Record<string, number> | null;
  } | null>(null);
  const click = useRef<ReturnType<typeof setTimeout>>(undefined);

  const edgeX = (e: { clientX: number }) =>
    e.clientX + (box.current?.scrollLeft ?? 0);

  function press(col: string, e: PointerEvent<HTMLElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      col,
      x: edgeX(e),
      width: widths[col]!,
      before: saved,
      next: null,
    };
  }

  function pull(e: PointerEvent<HTMLElement>) {
    const d = drag.current;
    if (!d) return;
    const by = edgeX(e) - d.x;
    if (!d.next && Math.abs(by) < 3) return;
    const was = d.next?.[d.col] ?? d.width;
    d.next = resized(d.col, d.width + by);
    onWidths(d.next);
    const outer = box.current!.getBoundingClientRect();
    // Past the box's edge the table scrolls along. Only past it: a drag that
    // ends near the edge widens by what was dragged and no more. A column at its
    // widest or narrowest has nothing further to follow.
    if (e.clientX > outer.right && d.next[d.col] !== was)
      box.current!.scrollLeft += 16;
    const cell = element({ row: "", col: d.col })!;
    setDragging({
      col: d.col,
      x: cell.getBoundingClientRect().right - outer.left,
    });
  }

  function release() {
    const d = drag.current;
    drag.current = null;
    setDragging(null);
    if (!d) return;
    if (d.next) {
      announce(d.col, d.next[d.col]!);
      onSaveWidths(d.next);
      return;
    }
    // A press without a drag opens the menu, unless a second one follows.
    clearTimeout(click.current);
    click.current = setTimeout(() => setMenu(d.col), 250);
  }

  useEffect(() => {
    if (!dragging) return;
    const stop = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || !drag.current) return;
      e.preventDefault();
      onWidths(drag.current.before);
      drag.current = null;
      setDragging(null);
    };
    window.addEventListener("keydown", stop, true);
    return () => window.removeEventListener("keydown", stop, true);
  }, [dragging, onWidths]);

  // Keys.

  function keyDown(e: KeyboardEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    if (!box.current?.contains(target)) return;
    const cell = target.closest<HTMLElement>("[data-cell]");
    if (!cell) return;
    const at = { row: cell.dataset.row!, col: cell.dataset.col! };
    const header = at.row === "";
    const s = stateOf(at);
    const row = rows.indexOf(at.row);
    const col = order.indexOf(at.col);
    const command = e.ctrlKey || e.metaKey;
    const to = (r: number, c: number) =>
      go({
        row: rows[Math.max(0, Math.min(rows.length - 1, r))]!,
        col: order[Math.max(0, Math.min(order.length - 1, c))]!,
      });
    const stopHere = () => {
      e.preventDefault();
      e.stopPropagation();
    };

    if (header && e.shiftKey && !phone && column(at.col)?.label !== undefined) {
      const step = { ArrowRight: STEP, ArrowLeft: -STEP }[e.key];
      if (step) {
        stopHere();
        return setWidth(at.col, widths[at.col]! + step, false);
      }
      if (e.key === "Enter") {
        stopHere();
        return setWidth(at.col, fitted(at.col), false);
      }
    }
    if (header && at.col === "name" && e.shiftKey && !phone) {
      const step = { ArrowRight: STEP, ArrowLeft: -STEP }[e.key];
      if (step || e.key === "Enter") {
        stopHere();
        return setWidth(
          "name",
          step ? widths.name! + step : fitted("name"),
          false,
        );
      }
    }
    if (e.altKey && e.key === "ArrowDown") {
      stopHere();
      return activate(at);
    }
    if (e.altKey) return;
    switch (e.key) {
      case "ArrowUp":
      case "ArrowDown":
        stopHere();
        return to(row + (e.key === "ArrowUp" ? -1 : 1), col);
      case "ArrowLeft":
      case "ArrowRight":
        stopHere();
        return to(row, col + (e.key === "ArrowLeft" ? -1 : 1));
      case "Home":
        stopHere();
        return to(command ? 0 : row, 0);
      case "End":
        stopHere();
        return to(command ? rows.length - 1 : row, order.length - 1);
      case "PageUp":
      case "PageDown":
        stopHere();
        return to(Math.max(1, row + (e.key === "PageUp" ? -10 : 10)), col);
      case "Tab": {
        if (!editing) return;
        stopHere();
        return move(
          header ? { row: "", col: "" } : at,
          e.shiftKey ? "previous" : "next",
        );
      }
      case "Enter":
      case "F2":
        if (s?.canChange) {
          stopHere();
          activate(at);
        }
        return;
      case " ": {
        if (header || at.col === SELECT || at.col === MENU_COLUMN) return;
        e.preventDefault();
        if (!editing) {
          if (canSelect) onTick(at.row);
        } else if (s?.canChange && CHOSEN.has(s.c.type)) activate(at);
        return;
      }
      case "Escape":
        if (full && !dismissed) {
          stopHere();
          return setDismissed(full.at);
        }
        if (!editing) return;
        stopHere();
        if (s?.changed) return onChange(s.m, s.c.id, s.raw);
        return outside("after");
      case "Delete":
      case "Backspace":
        if (!s?.canChange) return;
        e.preventDefault();
        if (SEVERAL.has(s.c.type) || s.c.id === "status") return;
        return onChange(s.m, s.c.id, "");
    }
    if (command && e.key.toLowerCase() === "z") {
      if (!editing) return;
      stopHere();
      if (onUndo()) setSaid("Undone");
      return;
    }
    if (command && e.key.toLowerCase() === "c") {
      const text = fullText(at);
      if (window.getSelection()?.toString() || !text) return;
      e.preventDefault();
      return copy(text);
    }
    if (
      !command &&
      e.key.length === 1 &&
      s?.canChange &&
      s.c.type !== "date" &&
      s.c.type !== "birthday"
    ) {
      stopHere();
      activate(at, { typed: e.key });
    }
  }

  function paste(e: ClipboardEvent<HTMLDivElement>) {
    const cell = (e.target as HTMLElement).closest<HTMLElement>("[data-cell]");
    if (!cell || !box.current?.contains(cell)) return;
    const s = stateOf({ row: cell.dataset.row!, col: cell.dataset.col! });
    if (!s?.canChange || !isText(s.c)) return;
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain").trim();
    if (
      text.includes("\t") ||
      (s.c.type !== "paragraph" && /[\r\n]/.test(text))
    ) {
      toast.error("Paste one cell at a time.");
      return;
    }
    const value = s.c.id === "phone" ? (readPhone(text) ?? text) : text;
    if (value !== s.value) onChange(s.m, s.c.id, value);
  }

  // Pointers.

  const wasSelected = useRef(false);
  const cellOf = (e: MouseEvent) => {
    const cell = (e.target as HTMLElement).closest<HTMLElement>("[data-cell]");
    return cell && box.current?.contains(cell) ? cell : null;
  };

  function mouseDown(e: MouseEvent<HTMLDivElement>) {
    const cell = cellOf(e);
    wasSelected.current = !!cell?.contains(document.activeElement);
  }

  function clicked(e: MouseEvent<HTMLDivElement>) {
    const cell = cellOf(e);
    if (!cell) return;
    const target = e.target as HTMLElement;
    const at = { row: cell.dataset.row!, col: cell.dataset.col! };
    if (at.row === "") {
      if (target.closest("[data-control-box] button")) onTickAll(!allChecked);
      return;
    }
    if (target.closest("[data-control-box]")) {
      setSel({ row: at.row, col: phone ? "name" : SELECT });
      if (target.closest("button")) onTick(at.row);
      return;
    }
    if (target.closest("a, button")) return setSel(at);
    go(at);
    const s = stateOf(at);
    if (phone) {
      const value = cell.querySelector<HTMLElement>("[data-value]");
      if (s && value && cut(value)) setSheet(at);
      return;
    }
    if (!s?.canChange) return;
    if (CHOSEN.has(s.c.type) || wasSelected.current)
      activate(at, { pressed: true });
  }

  // What's drawn around the cells.

  useLayoutEffect(() => {
    const el = box.current!;
    const look = () => {
      setRoom(el.clientWidth);
      setFade(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
      const style = getComputedStyle(el.querySelector("table")!);
      setFont(`${style.fontSize} ${style.fontFamily}`);
    };
    look();
    const resize = new ResizeObserver(look);
    resize.observe(el);
    resize.observe(el.querySelector("table")!);
    el.addEventListener("scroll", look, { passive: true });
    return () => {
      resize.disconnect();
      el.removeEventListener("scroll", look);
    };
  }, []);

  // The value in full over a selected cell that cuts it off. It's measured
  // from what's drawn, so it's set in the frame after.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const at = here;
      let next: typeof full = null;
      if (at && at.row && !phone) {
        const value = element(at)?.querySelector<HTMLElement>("[data-value]");
        if (value && cut(value)) {
          const s = stateOf(at);
          next = {
            at: key(at),
            lines:
              s && SEVERAL.has(s.c.type)
                ? valuesShown(s.c, s.value)
                : [fullText(at)],
          };
        }
      }
      setFull((was) =>
        was?.at === next?.at && was?.lines.join() === next?.lines.join()
          ? was
          : next,
      );
    });
    return () => cancelAnimationFrame(frame);
  });

  // The value in full lets the pointer through, so the wheel and a finger drag
  // over it are read here to scroll one that's taller than it shows.
  useEffect(() => {
    if (!full) return;
    const tallAt = ({
      clientX,
      clientY,
    }: {
      clientX: number;
      clientY: number;
    }) => {
      const el = overlay.current;
      if (!el || el.scrollHeight <= el.clientHeight) return null;
      const r = el.getBoundingClientRect();
      if (clientX < r.left || clientX > r.right) return null;
      return clientY < r.top || clientY > r.bottom ? null : el;
    };
    const wheel = (e: WheelEvent) => {
      const el = tallAt(e);
      if (!el) return;
      e.preventDefault();
      // Some browsers count the wheel in lines or pages, not pixels.
      el.scrollTop += e.deltaY * [1, 16, el.clientHeight][e.deltaMode];
    };
    let finger: {
      el: HTMLDivElement;
      x: number;
      y: number;
      down?: boolean;
    } | null = null;
    const touch = (e: TouchEvent) => {
      const [at] = e.touches;
      const el = e.touches.length === 1 ? tallAt(at) : null;
      finger = el && { el, x: at.clientX, y: at.clientY };
    };
    const drag = (e: TouchEvent) => {
      if (!finger) return;
      const [{ clientX: x, clientY: y }] = e.touches;
      // Which way it goes is settled by the first move and holds until the
      // finger lifts: a sideways swipe is the table's.
      finger.down ??= Math.abs(y - finger.y) >= Math.abs(x - finger.x);
      if (!finger.down || !e.cancelable) return;
      e.preventDefault();
      finger.el.scrollTop += finger.y - y;
      finger.y = y;
    };
    window.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("touchstart", touch, { passive: true });
    window.addEventListener("touchmove", drag, { passive: false });
    return () => {
      window.removeEventListener("wheel", wheel);
      window.removeEventListener("touchstart", touch);
      window.removeEventListener("touchmove", drag);
    };
  }, [full]);

  // Editing starts on the first member's first cell that can change.
  const wasEditing = useRef(editing);
  useEffect(() => {
    if (wasEditing.current === editing) return;
    wasEditing.current = editing;
    if (!editing) return;
    const first = nextEditable({ row: "", col: "" }, 1);
    if (first) requestAnimationFrame(() => go(first));
  });

  const jumped = useRef(0);
  useEffect(() => {
    if (!jump || jumped.current === jump.time) return;
    if (!member(jump.row)) return;
    jumped.current = jump.time;
    requestAnimationFrame(() => go({ row: jump.row, col: jump.col }));
  });

  const allChecked =
    members.length > 0 && members.every((m) => selected.has(m.id));
  const overlay = useRef<HTMLDivElement>(null);
  const current = here && here.row ? stateOf(here) : null;
  const note =
    !open && !sheet && !dragging && !phone ? current?.note : undefined;
  const showsFull =
    full && here && full.at === key(here) && dismissed !== full.at && !open;
  const opened = open ? stateOf(open) : null;
  const openState = opened?.canChange ? opened : null;
  const editorLabel = openState
    ? `${openState.c.label} for ${openState.m.name}`
    : "";
  const sheetState = sheet ? stateOf(sheet) : null;
  const sheetMember = sheet ? member(sheet.row) : undefined;

  const describedBy = `${id}-help`;
  const tickAll = (tab: number) => (
    <Checkbox
      label="Select all"
      checked={allChecked}
      tabIndex={tab}
      onCheckedChange={() => {}}
    />
  );
  const stopAt = (col: string) =>
    stop.row === "" && stop.col === col ? 0 : -1;

  const edge = (col: string) =>
    !phone && (
      <span
        aria-hidden
        onPointerDown={(e) => press(col, e)}
        onPointerMove={pull}
        onPointerUp={release}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => {
          e.stopPropagation();
          clearTimeout(click.current);
          setMenu(null);
          fit(col);
        }}
        className={cn(
          "group/edge absolute top-0 z-10 flex h-full cursor-col-resize touch-none justify-center",
          desktop ? "-right-[5px] w-[10px]" : "-right-[22px] w-11",
        )}
      >
        <span
          className={cn(
            "h-4 w-0.5 self-center bg-border-field group-hover/edge:h-full group-hover/edge:bg-accent-emphasis",
            desktop &&
              "opacity-0 group-focus-within/head:opacity-100 group-hover/head:opacity-100",
            (dragging?.col === col || (stop.row === "" && here?.col === col)) &&
              "h-full bg-accent-emphasis opacity-100",
          )}
        />
      </span>
    );

  const head = (c: Column) => {
    const on = sort.id === c.id;
    const Icon = !on ? ArrowUpDown : sort.direction === 1 ? ArrowUp : ArrowDown;
    return (
      <>
        <button
          type="button"
          tabIndex={stopAt(c.id)}
          data-control
          onClick={() => onSort(c.id)}
          className={cn(
            "flex h-full w-full items-center gap-1 overflow-hidden px-3 text-left whitespace-nowrap",
            on && "text-fg-default",
          )}
        >
          <span className="truncate">{c.label}</span>
          <Icon aria-hidden className="size-3 shrink-0" />
        </button>
        {edge(c.id)}
        {menu === c.id && (
          <DropdownMenu
            open
            modal={false}
            onOpenChange={(o) => !o && setMenu(null)}
          >
            <DropdownMenuTrigger asChild>
              <span
                aria-hidden
                tabIndex={-1}
                className="absolute right-0 bottom-0 size-0"
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              onCloseAutoFocus={(e) => e.preventDefault()}
            >
              <DropdownMenuItem
                onSelect={(e) => {
                  e.preventDefault();
                  setWidth(c.id, widths[c.id]! + STEP, true);
                }}
              >
                <Plus aria-hidden />
                Wider
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={(e) => {
                  e.preventDefault();
                  setWidth(c.id, widths[c.id]! - STEP, true);
                }}
              >
                <Minus aria-hidden />
                Narrower
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => fit(c.id)}>
                <MoveHorizontal aria-hidden />
                Fit
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </>
    );
  };

  const headClass = cn(
    "relative h-11 border-r border-b border-border-muted border-b-border-default bg-canvas-subtle p-0 text-left font-semibold lg:h-9",
  );
  const ariaSort = (col: string) =>
    sort.id !== col
      ? ("none" as const)
      : sort.direction === 1
        ? ("ascending" as const)
        : ("descending" as const);
  const headProps = (col: string) => ({
    scope: "col" as const,
    "data-cell": true,
    "data-row": "",
    "data-col": col,
  });
  const headRing = (col: string) =>
    here?.row === "" && here.col === col && ring;

  return (
    <div
      className="relative"
      onKeyDownCapture={keyDown}
      onPaste={paste}
      onMouseDown={mouseDown}
      onClick={clicked}
    >
      <div
        ref={box}
        className="overflow-x-auto"
        onFocus={(e) => {
          const cell = (e.target as HTMLElement).closest<HTMLElement>(
            "[data-cell]",
          );
          if (!cell) return;
          const at = { row: cell.dataset.row!, col: cell.dataset.col! };
          if (!sel || key(sel) !== key(at)) {
            setSel(at);
            setDismissed("");
          }
        }}
        onBlur={(e) => {
          const from = (e.target as HTMLElement).closest("th[data-row='']");
          if (!dirty.current || from?.contains(e.relatedTarget)) return;
          onSaveWidths(dirty.current);
          dirty.current = null;
        }}
      >
        <table
          role="grid"
          aria-label="Members"
          aria-describedby={describedBy}
          aria-readonly={!editing || undefined}
          aria-rowcount={total + 1}
          aria-colcount={order.length}
          {...sized(
            tableWidth,
            starts.reduce((n, c) => n + phoneWidth(c), 0),
          )}
          className={cn(
            "min-w-full table-fixed border-separate border-spacing-0 text-left",
            TYPE.body,
            unsized && "max-md:w-(--on-phones)!",
          )}
        >
          <colgroup>
            {!phone && <col {...sized(selectWidth, 0)} />}
            {starts.map((c) => (
              <col key={c.id} {...sized(widths[c.id]!, phoneWidth(c))} />
            ))}
            <col />
            {!phone && <col {...sized(menuWidth, 0)} />}
          </colgroup>
          <thead>
            <tr
              aria-rowindex={1}
              className={cn("group/head text-fg-muted", TYPE.label)}
            >
              {!phone && (
                <th
                  {...headProps(SELECT)}
                  className={cn(
                    headClass,
                    "sticky left-0 z-20 text-center",
                    headRing(SELECT),
                    unsized && NOT_ON_PHONES,
                  )}
                >
                  {canSelect && !editing ? (
                    <span data-control-box className="flex justify-center">
                      {tickAll(stopAt(SELECT))}
                    </span>
                  ) : (
                    <span tabIndex={stopAt(SELECT)} data-control>
                      <span className="sr-only">Row</span>
                    </span>
                  )}
                </th>
              )}
              <th
                {...headProps("name")}
                aria-label="Name"
                aria-sort={ariaSort("name")}
                style={{ left: phone ? 0 : selectWidth }}
                className={cn(
                  headClass,
                  "sticky z-20",
                  headRing("name"),
                  unsized && "max-md:left-0!",
                )}
              >
                <span className="flex h-full items-center">
                  {(phone || unsized) && canSelect && (
                    <span
                      data-control-box
                      className={cn(
                        "flex pl-3",
                        unsized && "md:hidden noscript:hidden",
                      )}
                    >
                      {tickAll(-1)}
                    </span>
                  )}
                  {head(NAME_COLUMN)}
                </span>
              </th>
              {columns.map((c) => (
                <th
                  key={c.id}
                  {...headProps(c.id)}
                  aria-label={c.label}
                  aria-sort={ariaSort(c.id)}
                  className={cn(headClass, headRing(c.id))}
                >
                  {head(c)}
                </th>
              ))}
              <th
                aria-hidden
                className="border-b border-border-default bg-canvas-subtle p-0"
              />
              {!phone && (
                <th
                  {...headProps(MENU_COLUMN)}
                  className={cn(
                    "sticky right-0 z-20 border-b border-l border-border-default bg-canvas-subtle p-0",
                    headRing(MENU_COLUMN),
                    unsized && NOT_ON_PHONES,
                  )}
                >
                  <span tabIndex={stopAt(MENU_COLUMN)} data-control>
                    <span className="sr-only">Actions</span>
                  </span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {members.map((m, i) => (
              <Row
                key={m.id}
                m={m}
                columns={columns}
                widths={widths}
                font={font}
                index={offset + i}
                rowIndex={offset + i + 2}
                editing={editing}
                phone={phone}
                desktop={desktop}
                unsized={unsized}
                late={unsized && i >= FIRST_ROWS}
                checked={selected.has(m.id)}
                canSelect={canSelect}
                selected={here?.row === m.id ? here.col : undefined}
                stop={stop.row === m.id ? stop.col : undefined}
                open={open?.row === m.id ? open.col : undefined}
                described={note && here?.row === m.id ? here.col : undefined}
                noteId={noteId}
                drafts={drafts[m.id]}
                failures={failures[m.id]}
                menu={(tabIndex) => rowMenu(m, tabIndex)}
              />
            ))}
          </tbody>
        </table>
      </div>
      {fade && (
        <div
          aria-hidden
          style={{ right: phone ? 0 : menuWidth }}
          className="pointer-events-none absolute inset-y-0 z-20 w-6 bg-linear-to-l from-(--scroll-fade) to-transparent"
        />
      )}
      {dragging && (
        <div
          aria-hidden
          style={{ left: dragging.x - 2 }}
          className="pointer-events-none absolute inset-y-0 z-30 w-0.5 bg-accent-emphasis"
        />
      )}
      <p id={describedBy} hidden>
        {editing
          ? "Arrow keys move between cells. Enter changes a cell. Escape goes to Done."
          : "Arrow keys move between cells."}
      </p>
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
      <p aria-live="polite" className="sr-only">
        {unsaved}
      </p>

      {showsFull && (
        <Floating
          ref={overlay}
          anchor={() => element(here)}
          place="over"
          minWidth={0}
          maxWidth={360}
          className={cn(
            // A click goes to whatever cell is under it, as in a spreadsheet.
            "pointer-events-none max-h-60 w-max overflow-y-auto bg-canvas px-3 py-2 break-words whitespace-pre-wrap shadow-overlay",
            "text-[0.9375rem] leading-5.5 lg:py-2 lg:text-sm lg:leading-5",
            ring,
          )}
        >
          {full.lines.map((line, at) => (
            <div key={at}>{line}</div>
          ))}
        </Floating>
      )}
      {note && here && (
        <CellNote
          // Under the value shown in full, when that's taller than the cell.
          anchor={() => overlay.current ?? element(here)}
          note={note}
          id={noteId}
        />
      )}
      {open && openState && isText(openState.c) && (
        <TextEditor
          key={key(open)}
          anchor={() => element(open)}
          column={openState.c}
          label={editorLabel}
          value={openState.value}
          typed={open.typed}
          invalid={!!openState.error}
          onDone={(value, to) => finish(open, value, to)}
        />
      )}
      {open && openState?.c.type === "date" && (
        <DateEditor
          key={key(open)}
          anchor={() => element(open)}
          label={editorLabel}
          value={openState.value}
          calendar={!!open.pressed}
          onDone={(value, to) => finish(open, value, to)}
        />
      )}
      {open && openState?.c.type === "choice" && (
        <ChoiceList
          key={key(open)}
          anchor={() => element(open)}
          column={openState.c}
          label={editorLabel}
          value={openState.value}
          saved={openState.raw}
          typed={open.typed}
          onDone={(value, to) => finish(open, value, to)}
          onDismiss={() => finish(open, null, null)}
        />
      )}
      {open && openState && SEVERAL.has(openState.c.type) && (
        <MultiList
          key={key(open)}
          anchor={() => element(open)}
          column={openState.c}
          label={editorLabel}
          self={openState.m.id}
          value={openState.value}
          saved={openState.raw}
          typed={open.typed}
          onDone={(value, to) => finish(open, value, to)}
          onDismiss={(value) => finish(open, value, null)}
        />
      )}
      {open && openState?.c.type === "birthday" && (
        <BirthdayPopover
          key={key(open)}
          anchor={() => element(open)}
          label={editorLabel}
          value={openState.value}
          onDone={(value, to) => finish(open, value, to)}
          onDismiss={(value) => finish(open, value, null)}
        />
      )}
      <Dialog open={!!sheet} onOpenChange={(o) => !o && setSheet(null)}>
        <DialogContent
          title={sheet ? label(sheet.col) : ""}
          description={
            <span className={cn("text-fg-muted", TYPE.small)}>
              {sheetMember?.name}
            </span>
          }
          changed={false}
          footer={
            <Button
              className="w-full"
              onClick={() => sheet && copy(fullText(sheet))}
            >
              <Copy aria-hidden />
              Copy
            </Button>
          }
        >
          {(sheetState && SEVERAL.has(sheetState.c.type)
            ? valuesShown(sheetState.c, sheetState.value)
            : sheet
              ? [fullText(sheet)]
              : []
          ).map((line, at) => (
            // Two values can read the same, as two positions of one name do.
            <p key={at} className="break-words whitespace-pre-wrap">
              {line}
            </p>
          ))}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Whether a cell's value is cut off, or stands for more than it shows. */
function cut(value: HTMLElement) {
  return value.scrollWidth > value.clientWidth || !!value.dataset.more;
}
