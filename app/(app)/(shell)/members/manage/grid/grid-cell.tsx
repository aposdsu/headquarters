"use client";

import { ChevronDown, CircleAlert, Clock, Lock } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  valuesShown,
  type Column,
  type TableMember,
} from "@/server/members/table-view";
import { textWidth } from "../column-widths";
import { CHOSEN, SEVERAL, read } from "./grid-cell-state";
import { cellBase, ring } from "./grid-layout";

export function Cell({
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
