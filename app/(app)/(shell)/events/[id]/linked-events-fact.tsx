"use client";

import { ChevronRight, Link2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { LinkedPart } from "@/server/linked-events";

// The event page's facts row for a part of a linked set, opening a sheet
// that lists the parts and which ones the member has attended.

export function LinkedEventsFact({
  eventId,
  parts,
}: {
  eventId: string;
  /** Every part that still counts, in date order. */
  parts: LinkedPart[];
}) {
  const [open, setOpen] = useState(false);
  const at = parts.findIndex((p) => p.id === eventId) + 1;
  const credit = `Credit comes after you attend all ${parts.length}`;
  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="-m-1 flex w-[calc(100%+8px)] items-start gap-3 rounded-md p-1 text-left hover:bg-control-hover"
      >
        <Link2 aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-muted" />
        <span className="min-w-0 flex-1">
          <span className="block">
            Part {at} of {parts.length} linked events
          </span>
          <span className={cn("block text-fg-muted", TYPE.small)}>
            {credit}
          </span>
        </span>
        <ChevronRight
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-fg-muted"
        />
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Linked events" footer={null}>
          <p className={cn("text-fg-muted", TYPE.small)}>{credit}.</p>
          <ul className="mt-2 overflow-hidden rounded-md border border-border-default">
            {parts.map((part) => (
              <li
                key={part.id}
                className="not-first:border-t not-first:border-border-muted"
              >
                <Link
                  href={`/events/${part.id}`}
                  onClick={() => setOpen(false)}
                  className="flex items-center gap-3 px-4 py-2.5 text-fg-default no-underline hover:bg-control-hover md:py-3"
                >
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate", TYPE.itemTitle)}>
                      {part.title}
                    </span>
                    <span className={cn("block text-fg-muted", TYPE.small)}>
                      {part.date}
                    </span>
                  </span>
                  {part.id === eventId && <StatusLabel>This event</StatusLabel>}
                  {part.attended && (
                    <StatusLabel variant="done">Attended</StatusLabel>
                  )}
                  <ChevronRight
                    aria-hidden
                    className="size-4 shrink-0 text-fg-muted"
                  />
                </Link>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </li>
  );
}
