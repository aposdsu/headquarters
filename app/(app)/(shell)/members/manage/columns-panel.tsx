"use client";

import { GripVertical } from "lucide-react";
import { useState } from "react";
import { flushSync } from "react-dom";
import { Button, buttonClass } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import type { Column } from "@/server/members/table-view";

// Which columns the table shows, and in what order: drag a handle, or press
// Space on it, move with the arrows and press Space again.

export function ColumnsPanel({
  columns,
  chosen,
  onChange,
  onReset,
}: {
  columns: Column[];
  chosen: string[];
  onChange: (chosen: string[]) => void;
  /** Puts back the columns, their order and their widths. */
  onReset: () => void;
}) {
  const [lifted, setLifted] = useState<string | null>(null);
  const list = [
    ...chosen.flatMap((id) => columns.find((c) => c.id === id) ?? []),
    ...columns.filter((c) => !chosen.includes(c.id)),
  ];

  function move(id: string, to: number) {
    const at = chosen.indexOf(id);
    if (to < 0 || to >= chosen.length || to === at) return;
    const next = chosen.filter((c) => c !== id);
    next.splice(to, 0, id);
    // Moving a row can take the focus off its handle, so give it back before
    // the next key arrives.
    flushSync(() => onChange(next));
    document.getElementById(`reorder-${id}`)?.focus();
  }

  return (
    <div>
      <ul>
        {list.map((c) => {
          const on = chosen.includes(c.id);
          return (
            <li
              key={c.id}
              data-column={c.id}
              className={cn(
                "flex items-center gap-2 rounded-md",
                lifted === c.id && "bg-control-hover",
              )}
            >
              <CheckboxRow
                className="flex-1"
                checked={on}
                onCheckedChange={(show) =>
                  onChange(
                    show
                      ? [...chosen, c.id]
                      : chosen.filter((id) => id !== c.id),
                  )
                }
              >
                {c.label}
              </CheckboxRow>
              {on && (
                <button
                  type="button"
                  id={`reorder-${c.id}`}
                  aria-label={`Reorder ${c.label}`}
                  aria-pressed={lifted === c.id}
                  onClick={() => setLifted(lifted === c.id ? null : c.id)}
                  onBlur={() =>
                    requestAnimationFrame(() => {
                      if (document.activeElement?.id !== `reorder-${c.id}`) {
                        setLifted((l) => (l === c.id ? null : l));
                      }
                    })
                  }
                  onKeyDown={(e) => {
                    if (lifted !== c.id) return;
                    const step =
                      e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
                    if (!step) return;
                    e.preventDefault();
                    move(c.id, chosen.indexOf(c.id) + step);
                  }}
                  onPointerDown={(e) =>
                    e.currentTarget.setPointerCapture(e.pointerId)
                  }
                  onPointerMove={(e) => {
                    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                    const over = document
                      .elementFromPoint(e.clientX, e.clientY)
                      ?.closest<HTMLElement>("[data-column]")?.dataset.column;
                    if (over && chosen.includes(over)) {
                      move(c.id, chosen.indexOf(over));
                    }
                  }}
                  className={buttonClass(
                    "invisible",
                    "icon",
                    "cursor-grab touch-none text-fg-muted",
                  )}
                >
                  <GripVertical aria-hidden className="size-4" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <Button
        variant="invisible"
        className="mt-2"
        aria-label="Reset to the starting columns"
        onClick={onReset}
      >
        Reset
      </Button>
    </div>
  );
}
