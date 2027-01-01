"use client";

import Link from "next/link";
import { memo, type ReactNode } from "react";
import { MemberAvatar } from "@/components/ui/avatar";
import { Checkbox } from "@/components/ui/checkbox";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { Column, TableMember } from "@/server/members/table-view";
import { Cell } from "./grid-cell";
import {
  MENU_COLUMN,
  NOT_ON_PHONES,
  SELECT,
  cellBase,
  ring,
} from "./grid-layout";
import { key, read } from "./grid-cell-state";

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

export const Row = memo(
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
export function same(a: unknown, b: unknown) {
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
