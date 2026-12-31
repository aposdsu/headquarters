"use client";

import { Table } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";

// Tables in the rich-text editor: where the cursor is in one, and the
// changes its menu makes. They work on the text area's own elements, and the
// editor saves what's left.

/** The table cell the selection starts in, inside `area`. */
export function cellAtSelection(
  area: HTMLElement,
): HTMLTableCellElement | null {
  const node = window.getSelection()?.anchorNode;
  if (!node || !area.contains(node)) return null;
  const at = node instanceof Element ? node : node.parentElement;
  const cell = at?.closest<HTMLTableCellElement>("td, th");
  return cell && area.contains(cell) ? cell : null;
}

const rowsOf = (table: HTMLTableElement) => [...table.rows];

function emptyCell(like: HTMLTableCellElement) {
  const cell = document.createElement(like.tagName.toLowerCase());
  cell.append(document.createElement("br"));
  return cell;
}

/** Whether the cell is the last one of its table. */
export function isLastCell(cell: HTMLTableCellElement) {
  const table = cell.closest("table")!;
  const last = rowsOf(table).at(-1);
  return !!last && last.cells[last.cells.length - 1] === cell;
}

/** A new row under the cell's, with a cell for each column. Gives its first cell. */
export function addRow(cell: HTMLTableCellElement) {
  const row = cell.parentElement as HTMLTableRowElement;
  const next = document.createElement("tr");
  for (let i = 0; i < row.cells.length; i++) {
    next.append(emptyCell(document.createElement("td")));
  }
  const section = row.parentElement as HTMLTableSectionElement;
  if (section.tagName === "THEAD") {
    // The header's row is followed by the body's first.
    const table = section.parentElement as HTMLTableElement;
    const body =
      table.tBodies[0] ?? table.appendChild(document.createElement("tbody"));
    body.prepend(next);
  } else {
    row.after(next);
  }
  return next.cells[0];
}

/** A new column after the cell's. Gives the new cell in the cell's row. */
export function addColumn(cell: HTMLTableCellElement) {
  const at = cell.cellIndex;
  const table = cell.closest("table")!;
  let added = cell;
  for (const row of rowsOf(table)) {
    const like = row.cells[at];
    if (!like) continue;
    const next = emptyCell(like);
    like.after(next);
    if (row === cell.parentElement) added = next as HTMLTableCellElement;
  }
  return added;
}

/** Takes the cell's row away, and the table with its last row. Gives a cell to put the cursor in, if one is left. */
export function deleteRow(cell: HTMLTableCellElement) {
  const row = cell.parentElement as HTMLTableRowElement;
  const table = row.closest("table")!;
  const rows = rowsOf(table);
  const near = rows[rows.indexOf(row) + 1] ?? rows[rows.indexOf(row) - 1];
  const section = row.parentElement!;
  row.remove();
  if (!section.children.length) section.remove();
  if (!near) {
    table.remove();
    return null;
  }
  return near.cells[Math.min(cell.cellIndex, near.cells.length - 1)];
}

/** Takes the cell's column away, and the table with its last column. */
export function deleteColumn(cell: HTMLTableCellElement) {
  const at = cell.cellIndex;
  const table = cell.closest("table")!;
  const here = cell.parentElement as HTMLTableRowElement;
  for (const row of rowsOf(table)) row.cells[at]?.remove();
  if (!here.cells.length) {
    table.remove();
    return null;
  }
  return here.cells[Math.min(at, here.cells.length - 1)];
}

export function deleteTable(cell: HTMLTableCellElement) {
  cell.closest("table")!.remove();
  return null;
}

/**
 * Whether the cursor is in a table of `area`, as it moves, and what the
 * table menu calls as it opens and closes: while it's open, the cursor moving
 * into it isn't leaving the table, and the answer is read again as it closes.
 */
export function useInTable(area: RefObject<HTMLDivElement | null>) {
  const [inTable, setInTable] = useState(false);
  const menuOpen = useRef(false);
  const check = useCallback(() => {
    if (menuOpen.current) return;
    setInTable(!!area.current && !!cellAtSelection(area.current));
  }, [area]);
  useEffect(() => {
    document.addEventListener("selectionchange", check);
    return () => document.removeEventListener("selectionchange", check);
  }, [check]);
  const holding = useCallback(
    (open: boolean) => {
      menuOpen.current = open;
      check();
    },
    [check],
  );
  return [inTable, holding] as const;
}

/** The Table button while the cursor is in a table: it opens what to change instead of adding another. */
export function TableMenu({
  area,
  onChange,
  onOpenChange,
}: {
  area: RefObject<HTMLDivElement | null>;
  onChange: () => void;
  onOpenChange: (open: boolean) => void;
}) {
  const cell = useRef<HTMLTableCellElement | null>(null);
  const apply = (
    change: (c: HTMLTableCellElement) => Element | null | undefined,
  ) => {
    const from = cell.current;
    if (!from?.isConnected) return;
    const to = change(from);
    // The cursor goes on in the table, or on below it.
    area.current?.focus();
    const range = document.createRange();
    if (to) range.selectNodeContents(to);
    else range.selectNodeContents(area.current!);
    range.collapse(!!to);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    onChange();
  };
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open && area.current) cell.current = cellAtSelection(area.current);
        onOpenChange(open);
      }}
    >
      <Tooltip label="Table">
        <DropdownMenuTrigger asChild>
          <Button
            variant="invisible"
            size="icon"
            aria-label="Table"
            tabIndex={-1}
            // Keeps the text area's selection.
            onMouseDown={(e) => e.preventDefault()}
          >
            <Table aria-hidden />
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent
        align="start"
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <DropdownMenuItem onSelect={() => apply(addRow)}>
          Add row
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => apply(addColumn)}>
          Add column
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => apply(deleteRow)}>
          Delete row
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => apply(deleteColumn)}>
          Delete column
        </DropdownMenuItem>
        <DropdownMenuItem
          className="text-danger-fg"
          onSelect={() => apply(deleteTable)}
        >
          Delete table
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
