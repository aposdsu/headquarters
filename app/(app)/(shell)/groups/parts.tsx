import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Counter } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

// Pieces the Groups and positions pages share: a box with a header, a row
// that expands to names in a confirmation's "what changes" box, and the
// detail page's two columns.

export const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

export function Box({
  title,
  count,
  aside,
  children,
}: {
  title: string;
  count?: number;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-md border border-border-default bg-canvas">
      <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
        <h2 className={TYPE.sectionTitle}>{title}</h2>
        {count !== undefined && <Counter>{count}</Counter>}
        {aside && (
          <span
            className={cn("ml-auto text-fg-muted tabular-nums", TYPE.small)}
          >
            {aside}
          </span>
        )}
      </div>
      <ul>{children}</ul>
    </section>
  );
}

/** A muted row, for an empty box. */
export function MutedRow({ children }: { children: ReactNode }) {
  return (
    <li className="flex min-h-11 items-center border-border-muted px-4 py-3 text-fg-muted not-first:border-t">
      {children}
    </li>
  );
}

/**
 * A confirmation's "what changes" box: one row each. A row can expand to names
 * or to a line per thing, and can have a line under it that always shows.
 */
export function Affected({
  rows,
}: {
  rows: {
    label: ReactNode;
    key?: string;
    names?: string[];
    lines?: string[];
    note?: ReactNode;
  }[];
}) {
  return (
    <ul className="mt-3 overflow-hidden rounded-md border border-border-default">
      {rows.map((r) => (
        <li
          key={r.key ?? String(r.label)}
          className="border-border-muted px-4 py-2 not-first:border-t"
        >
          {r.names?.length || r.lines?.length ? (
            <details className="group">
              <summary className="flex min-h-7 cursor-pointer list-none items-center gap-2 text-link">
                <ChevronRight
                  aria-hidden
                  className="size-4 transition-transform group-open:rotate-90 motion-reduce:transition-none"
                />
                {r.label}{" "}
              </summary>
              {(r.lines ?? [r.names!.join(", ")]).map((line) => (
                <p
                  key={line}
                  className={cn("mt-1 pl-6 text-fg-muted", TYPE.small)}
                >
                  {line}
                </p>
              ))}
            </details>
          ) : (
            r.label
          )}{" "}
          {r.note && (
            <span
              className={cn(
                "block text-fg-muted",
                (r.names?.length || r.lines?.length) && "pl-6",
                TYPE.small,
              )}
            >
              {r.note}
            </span>
          )}
          {/* So one row's words never run into the next. */}{" "}
        </li>
      ))}
    </ul>
  );
}

/**
 * The detail page as one grid, so each button exists once and moves: phones
 * stack the lines under the title, the side (facts, everyday buttons), the
 * main column, then Delete; tablets put the side in a 256px right column with
 * Delete under the main column; desktop has a 296px right column ending with
 * Delete.
 */
export function DetailGrid({
  head,
  side,
  main,
  remove,
  narrow,
}: {
  /** The labels and lines under the title. */
  head?: ReactNode;
  side: ReactNode;
  main: ReactNode;
  /** The danger outline "Delete…" button. */
  remove?: ReactNode;
  /** In the details panel, one column as on phones at every width. */
  narrow?: boolean;
}) {
  return (
    <div
      className={
        narrow
          ? "grid grid-cols-1 items-start gap-4 [grid-template-areas:'head'_'side'_'main'_'remove']"
          : "grid grid-cols-1 items-start gap-4 pb-24 [grid-template-areas:'head'_'side'_'main'_'remove'] lg:grid-cols-[minmax(0,1fr)_var(--side-column)] lg:grid-rows-[auto_auto_1fr] lg:gap-x-6 lg:pb-0 lg:[grid-template-areas:'head_side'_'main_side'_'main_remove'] tablet-side:grid-cols-[minmax(0,1fr)_256px] tablet-side:gap-x-6 tablet-side:[grid-template-areas:'head_side'_'main_side'_'remove_.']"
      }
    >
      <div className="flex flex-col gap-1 [grid-area:head] empty:hidden">
        {head}
      </div>
      <div className="flex flex-col gap-4 [grid-area:side]">{side}</div>
      <div className="flex min-w-0 flex-col gap-6 [grid-area:main]">{main}</div>
      {remove && (
        <div className="justify-self-start [grid-area:remove] lg:justify-self-stretch lg:[&>*]:w-full">
          {remove}
        </div>
      )}
    </div>
  );
}

/** An everyday secondary action: a default button on phones, invisible and full width beside the main column. */
export const sideButton =
  "md:w-full md:justify-start md:border-transparent md:bg-transparent md:hover:bg-control-hover";

/** Holds the primary action: the sticky action bar on phones and tablets, the top of the right column on desktop. */
export const actionBar =
  "max-lg:fixed max-lg:inset-x-0 max-lg:bottom-[calc(3rem+env(safe-area-inset-bottom))] max-lg:z-20 max-lg:flex max-lg:min-h-17.25 max-lg:flex-wrap max-lg:items-center max-lg:border-t max-lg:border-border-default max-lg:bg-canvas max-lg:px-4 max-lg:py-3 min-[30rem]:max-lg:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:max-lg:bottom-0 md:max-lg:left-24 md:max-lg:px-6";

/** The primary action's button inside `actionBar`. */
export const actionBarButton =
  "max-lg:h-11 md:max-lg:h-11 max-md:h-auto max-md:min-h-11 max-md:shrink max-md:py-1 max-md:whitespace-normal max-lg:flex-1 max-lg:font-semibold md:max-lg:flex-none lg:w-full";

/** The facts box: a list of short facts. */
export function Facts({ facts }: { facts: string[] }) {
  return (
    <ul className="rounded-md border border-border-default bg-canvas">
      {facts.map((f) => (
        <li
          key={f}
          className="border-border-muted px-4 py-2 not-first:border-t"
        >
          {f}
        </li>
      ))}
    </ul>
  );
}
