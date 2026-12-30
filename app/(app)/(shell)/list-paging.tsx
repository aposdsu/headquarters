"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useTransition,
} from "react";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { STEP } from "@/lib/paging";
import { useHydrated } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import { Pagination, type PageSize } from "./members/pagination";

// The rest of a long list the server reads a part of: "Show more" under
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

/**
 * For a list drawn as rows. Rows only ever start from the first one: at a page
 * further on, from a table's address or a tablet turned on its side, it loads
 * the ones above too. Render it only while the rows are what's on screen.
 */
export function ShowMore({
  offset,
  shown,
  total,
  rows,
  things,
}: Shown & {
  /** What the rows are, for the button's full name. */
  things: string;
  /** Finds what takes focus in each row, in order. */
  rows: string;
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
  const missing = offset > 0;
  // While the page hydrates, the rows may be drawn on a screen that shows a
  // table instead, hidden by the styles: nothing is loaded for them yet.
  const hydrated = useHydrated();
  const fill = useEffectEvent(() =>
    go({ show: Math.min(total, Math.max(to, STEP)) }),
  );
  useEffect(() => {
    if (hydrated && missing) fill();
  }, [hydrated, missing]);
  if (missing || total <= STEP) return null;
  const left = total - to;
  return (
    <div className="mt-4 flex flex-col items-center gap-2">
      {left > 0 && (
        <>
          <p className={cn("text-fg-muted tabular-nums", TYPE.small)}>
            {to} of {total}
          </p>
          <Button
            busy={busy}
            aria-label={`Show more ${things}, ${to} of ${total} shown`}
            onClick={() => {
              setAsked(to);
              moved.current = null;
              go({ show: Math.min(total, to + STEP) });
            }}
          >
            Show more
          </Button>
        </>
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
        onPrevious={offset > 0 ? () => go({ page: page - 1 }) : undefined}
        onNext={
          offset + shown < total
            ? () => go({ page: Math.floor((offset + shown) / size) + 1 })
            : undefined
        }
      />
    </div>
  );
}
