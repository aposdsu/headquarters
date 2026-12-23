"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { STEP } from "@/lib/paging";
import { cn } from "@/lib/utils";
import { Pagination, type PageSize } from "./members/pagination";

// The rest of a long list the server reads a part of: "Show 50 more" under
// rows, and pages under a table. Both keep the place in the address, so Back,
// a refresh and a shared link show the same rows.

/** Changes the address's place in the list, leaving its filters alone. */
function usePlace() {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const [busy, start] = useTransition();
  const go = (place: { page?: number; size?: string; show?: number }) => {
    const next = new URLSearchParams(params);
    next.delete("page");
    next.delete("show");
    for (const [k, v] of Object.entries(place)) if (v) next.set(k, String(v));
    start(() => router.replace(`${path}?${next}`, { scroll: false }));
  };
  return { go, busy };
}

type Shown = {
  /** The first row's place in the whole list, from 0, and how many follow. */
  offset: number;
  shown: number;
  total: number;
};

export function ShowMore({
  offset,
  shown,
  total,
  rows,
  className,
}: Shown & {
  /** Finds what takes focus in each row, in order. */
  rows: string;
  className?: string;
}) {
  const { go, busy } = usePlace();
  const [asked, setAsked] = useState<number | null>(null);
  const moved = useRef<number | null>(null);
  const to = offset + shown;
  // The first new row takes focus once it's here.
  useEffect(() => {
    if (asked === null || to <= asked || moved.current === asked) return;
    moved.current = asked;
    document.querySelectorAll<HTMLElement>(rows)[asked]?.focus();
  }, [asked, to, rows]);
  if (total <= STEP) return null;
  const left = total - to;
  return (
    <div className={cn("mt-4 flex flex-col items-center gap-2", className)}>
      {left > 0 ? (
        <>
          <p className={cn("text-fg-muted tabular-nums", TYPE.small)}>
            {to} of {total}
          </p>
          <Button
            busy={busy}
            onClick={() => {
              setAsked(to);
              go({ show: Math.min(total, to + STEP) });
            }}
          >
            {left > STEP ? `Show ${STEP} more` : `Show the last ${left}`}
          </Button>
        </>
      ) : (
        <p className={cn("text-fg-muted", TYPE.small)}>
          That&apos;s all {total}.
        </p>
      )}
      <p aria-live="polite" className="sr-only">
        {asked !== null && to > asked && `Showing ${to} of ${total}.`}
      </p>
    </div>
  );
}

export function TablePages({
  offset,
  shown,
  total,
  size,
  className,
}: Shown & { size: number; className?: string }) {
  const { go } = usePlace();
  if (total <= Math.min(size, STEP)) return null;
  const page = Math.floor(offset / size) + 1;
  const last = Math.ceil(total / size);
  return (
    <div className={className}>
      <Pagination
        // These lists grow every year, so they stop at 100 a page.
        all={false}
        size={String(size) as PageSize}
        onSize={(s) => go({ size: s })}
        from={offset + 1}
        to={offset + shown}
        total={total}
        onPrevious={
          offset > 0 ? () => go({ page: Math.min(page - 1, last) }) : undefined
        }
        onNext={
          offset + shown < total
            ? () => go({ page: Math.floor((offset + shown) / size) + 1 })
            : undefined
        }
      />
    </div>
  );
}
