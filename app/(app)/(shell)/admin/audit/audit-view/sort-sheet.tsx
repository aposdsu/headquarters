"use client";

import { ArrowDown, ArrowUp, Check } from "lucide-react";
import type { SortDirection } from "@/components/log/log-table";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import type { AuditSort } from "@/server/audit-kinds";
import { COLUMN_LABELS } from "./audit-columns";

/** Phones' Sort: a sheet with a row for each column that sorts. */
export function SortSheet({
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
