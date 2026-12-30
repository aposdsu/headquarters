"use client";

import { Columns3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { RowHeight } from "./log-table";

// "View": how a log's table is laid out, not what's in it. A menu that stays
// open while things are chosen; the page keeps each choice for the person.

export type LogViewChoice<G extends string, C extends string> = {
  rowHeight: RowHeight;
  group: G;
  columns: readonly C[];
};

const keepOpen = (e: Event) => e.preventDefault();

export function ViewMenu<G extends string, C extends string>({
  view,
  groups,
  columns,
  showRowHeight,
  onChange,
}: {
  view: LogViewChoice<G, C>;
  groups: readonly { value: G; label: string }[];
  /** The columns someone can show or hide, in the table's order. */
  columns: readonly { value: C; label: string }[];
  /** Row height is for desktop only. */
  showRowHeight: boolean;
  onChange: (view: LogViewChoice<G, C>) => void;
}) {
  const shown = new Set<string>(view.columns);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button>
          <Columns3 aria-hidden />
          View
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        {showRowHeight && (
          <>
            <DropdownMenuGroup label="Row height">
              <DropdownMenuRadioGroup
                value={view.rowHeight}
                onValueChange={(rowHeight) =>
                  onChange({
                    ...view,
                    rowHeight:
                      rowHeight === "comfortable" ? "comfortable" : "compact",
                  })
                }
              >
                <DropdownMenuRadioItem value="compact" onSelect={keepOpen}>
                  Compact
                </DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="comfortable" onSelect={keepOpen}>
                  Comfortable
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuGroup label="Group by">
          <DropdownMenuRadioGroup
            value={view.group}
            onValueChange={(value) => {
              const group = groups.find((g) => g.value === value);
              if (group) onChange({ ...view, group: group.value });
            }}
          >
            {groups.map((g) => (
              <DropdownMenuRadioItem
                key={g.value}
                value={g.value}
                onSelect={keepOpen}
              >
                {g.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup label="Columns">
          {columns.map((c) => (
            <DropdownMenuCheckboxItem
              key={c.value}
              checked={shown.has(c.value)}
              onSelect={keepOpen}
              onCheckedChange={(on) =>
                onChange({
                  ...view,
                  columns: on
                    ? [...view.columns, c.value]
                    : view.columns.filter((v) => v !== c.value),
                })
              }
            >
              {c.label}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
