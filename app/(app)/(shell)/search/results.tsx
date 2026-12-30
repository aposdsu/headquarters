"use client";

import { ChevronDown, Search, X } from "lucide-react";
import { Popover } from "radix-ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useOptimistic,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Flash } from "@/components/ui/flash";
import { useLeaving } from "@/lib/use-leaving";
import { DESKTOP } from "@/lib/use-media";
import { tapArea } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { SearchGroup, SearchType, Sort } from "@/server/search";
import { fieldTap } from "@/components/ui/field";
import {
  ResultWords,
  ResultIcon,
  SMALL,
  TYPES,
  TypeChip,
  typeLabel,
  useMedia,
  useSearchTypes,
} from "../../_shell/search";
import { useSearchFilters } from "../../_shell/side-column-room";

// The Search results page's controls and results. Every change goes into the
// address and the server searches again (page.tsx).

type Filters = { status: string; date: string; calendar: string };

const SORT_LABELS: Record<Sort, string> = {
  best: "Best match",
  newest: "Newest",
  oldest: "Oldest",
  az: "A–Z",
};

/** What "Show all" and "Show more" show, for the button's full name. */
const NOUNS: Record<SearchType, string> = {
  members: "members",
  groups: "groups and positions",
  events: "events",
  pages: "pages",
  announcements: "announcements",
  "blog-posts": "blog posts",
};

/** Rows in a box while several types are on, and per step with one. */
const IN_A_BOX = 5;
const STEP = 20;

const CONTROL =
  "flex h-9 items-center gap-1 rounded-md border border-border-default bg-button-default px-3 text-fg-default hover:bg-control-hover md:h-10 lg:h-8";
const FIELD =
  "h-9 w-full rounded-md border border-border-field bg-canvas px-3 text-base leading-6 md:h-10 lg:h-8 lg:text-sm lg:leading-5";

export function SearchResults({
  q,
  types,
  sort,
  filters,
  groups,
  statuses,
  calendars,
}: {
  q: string;
  types: SearchType[];
  sort: Sort;
  filters: Filters;
  groups: SearchGroup[];
  statuses: { id: string; name: string }[];
  /** The chapter's calendars. */
  calendars: { id: string; name: string }[];
}) {
  const router = useRouter();
  const offered = useSearchTypes();
  const [pending, startTransition] = useTransition();
  const slow = useAfter(pending, 300);
  // The filters beside the results, or in a popover beside Sort.
  const desktop = useMedia(DESKTOP);
  const room = useSearchFilters();
  const beside = desktop && room;

  // The choices asked for so far, shown and built on at once while the results
  // load, so one made before the last has arrived keeps it.
  const [asked, ask] = useOptimistic({ types, sort, ...filters });

  /** Searches for what's typed, even before its pause is over, with the choices changed. */
  const go = (changes: Partial<typeof asked>) => {
    const next = { ...asked, ...changes };
    const params = new URLSearchParams({ q: text });
    params.set("types", next.types.join(","));
    if (next.sort !== "best") params.set("sort", next.sort);
    for (const key of ["status", "date", "calendar"] as const) {
      if (next[key]) params.set(key, next[key]);
    }
    setSent(text);
    startTransition(() => {
      ask(next);
      router.replace(`/search?${params}`, { scroll: false });
    });
  };

  // The field searches again 300ms after typing stops. A query that arrives
  // from the address (Back) replaces what's typed, unless it's the one sent.
  const [text, setText] = useState(q);
  const [sent, setSent] = useState(q);
  const [seen, setSeen] = useState(q);
  if (q !== seen) {
    setSeen(q);
    if (q !== sent) setText(q);
  }
  useEffect(() => {
    if (text === sent) return;
    const timer = setTimeout(() => go({}), 300);
    return () => clearTimeout(timer);
  });
  // Nothing is left to send once the member goes to another page. Back brings
  // this page up as it was left, so what's typed is searched for then.
  useLeaving(() => setSent(text));
  useEffect(() => setSent(q), [q]);

  const fields = filterFields(statuses, calendars).filter((f) =>
    f.types.some((t) => asked.types.includes(t)),
  );
  const chosen = fields.filter((f) => asked[f.key]);
  const clear = () => go({ status: "", date: "", calendar: "" });

  const on = groups.filter((g) => types.includes(g.type));
  const total = on.reduce((n, g) => n + g.total, 0);
  const withResults = on.filter((g) => g.total > 0);
  const toggle = (type: SearchType) =>
    go({
      types: asked.types.includes(type)
        ? asked.types.filter((t) => t !== type)
        : TYPES.map((t) => t.type).filter(
            (t) => t === type || asked.types.includes(t),
          ),
    });

  let body: ReactNode;
  if (!types.length) {
    body = <Muted>Choose what to search.</Muted>;
  } else if (!q.trim()) {
    body = (
      <div className="flex flex-col items-center gap-2 p-8 text-center text-fg-muted">
        <Search aria-hidden className="size-6" />
        Search members, groups, events and pages.
      </div>
    );
  } else if (slow) {
    body = on.slice(0, types.length > 1 ? on.length : 1).map((g) => (
      <Box key={g.type} title={types.length > 1 ? typeLabel(g.type) : null}>
        <SkeletonRows />
      </Box>
    ));
  } else if (!withResults.length) {
    body = (
      <div className="flex flex-col items-center gap-4 p-8 text-center text-fg-muted">
        <p>No results for &quot;{q}&quot;.</p>
        {chosen.length > 0 && (
          <button type="button" onClick={clear} className={CONTROL}>
            Clear filters
          </button>
        )}
      </div>
    );
  } else if (types.length > 1) {
    body = withResults.map((g) => (
      <GroupBox key={`${q}|${g.type}`} group={g} q={q} />
    ));
  } else {
    body = <FlatBox key={q} group={withResults[0]} q={q} />;
  }

  const filterPanel = (
    <FilterFields fields={fields} filters={asked} onChange={go} />
  );

  return (
    <div aria-busy={pending} className="flex flex-col gap-3">
      {/* Without JavaScript, Enter submits the search as a plain GET. */}
      <form
        role="search"
        action="/search"
        onSubmit={(e) => {
          e.preventDefault();
          go({});
        }}
      >
        <input type="hidden" name="types" value={types.join(",")} />
        {sort !== "best" && <input type="hidden" name="sort" value={sort} />}
        {(["status", "date", "calendar"] as const).map(
          (key) =>
            filters[key] && (
              <input key={key} type="hidden" name={key} value={filters[key]} />
            ),
        )}
        <label
          className={cn(
            fieldTap,
            "flex h-9 items-center gap-2 rounded-md border border-border-field px-3 md:h-10 lg:h-8",
          )}
        >
          <Search aria-hidden className="size-4 shrink-0 text-fg-muted" />
          <input
            type="search"
            name="q"
            aria-label="Search"
            placeholder="Search members, groups, events and pages"
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="min-w-0 flex-1 bg-transparent text-base leading-6 outline-none placeholder:text-fg-muted lg:text-sm lg:leading-5 [&::-webkit-search-cancel-button]:hidden"
          />
          {text && (
            <button
              type="button"
              aria-label="Clear"
              onClick={() => setText("")}
              className={cn(
                "relative -mr-2 flex size-8 items-center justify-center rounded-md text-fg-muted hover:bg-control-hover",
                tapArea,
              )}
            >
              <X aria-hidden className="size-4" />
            </button>
          )}
        </label>
      </form>
      {/* The field searches without JavaScript; the
          choices, Sort and Filter don't, so say so (as Settings does). */}
      <noscript>
        <p className="rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
          Filters and sorting need JavaScript. Turn it on in your browser.
        </p>
      </noscript>
      {q.trim() && types.length > 0 && (
        <p className={cn("text-fg-muted tabular-nums", SMALL)}>
          {total} {total === 1 ? "result" : "results"}
        </p>
      )}
      <div
        role="group"
        aria-label="What to search"
        className="flex flex-wrap gap-2"
      >
        {offered.map(({ type, label }) => (
          <TypeChip
            key={type}
            label={label}
            count={groups.find((g) => g.type === type)?.total ?? 0}
            on={asked.types.includes(type)}
            onToggle={() => toggle(type)}
          />
        ))}
      </div>
      <div className="flex items-center gap-2">
        <SortMenu sort={asked.sort} onChange={(s) => go({ sort: s })} />
        {fields.length > 0 && !beside && (
          <Popover.Root>
            <Popover.Trigger className={CONTROL}>
              Filter
              {chosen.length > 0 && <Counter>{chosen.length}</Counter>}
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content
                align="end"
                sideOffset={4}
                className="z-50 w-[min(360px,calc(100vw-32px))] rounded-lg border border-border-default bg-popover p-4 shadow-overlay"
              >
                {filterPanel}
                {chosen.length > 0 && (
                  <ClearAll onClick={clear} className="mt-4" />
                )}
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        )}
      </div>
      {chosen.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-3">
          {chosen.map((f) => {
            const value = f.options.find(([v]) => v === asked[f.key])?.[1];
            return (
              <button
                key={f.key}
                type="button"
                aria-label={`${f.label} ${value}, remove`}
                onClick={() => go({ [f.key]: "" })}
                className={cn(
                  "relative flex h-8 items-center gap-1 rounded-full border border-border-default bg-button-default pr-2.5 pl-3 before:absolute before:inset-x-0 before:-inset-y-1.5 lg:before:hidden",
                  SMALL,
                )}
              >
                <span className="text-fg-muted">{f.label}</span>{" "}
                <b className="font-semibold text-fg-default">{value}</b>
                <X aria-hidden className="ml-1 size-4 text-fg-muted" />
              </button>
            );
          })}
          <button
            type="button"
            onClick={clear}
            className={cn("min-h-11 text-link lg:min-h-0", SMALL)}
          >
            Clear filters
          </button>
        </div>
      )}
      <div className="mt-1 flex gap-6">
        {fields.length > 0 && beside && (
          <aside className="w-60 shrink-0">
            <h2 className="mb-2 text-base leading-6 font-semibold">Filter</h2>
            {filterPanel}
            {chosen.length > 0 && <ClearAll onClick={clear} className="mt-4" />}
          </aside>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-4 lg:gap-6">
          {body}
        </div>
      </div>
    </div>
  );
}

type Field = {
  key: keyof Filters;
  label: string;
  types: SearchType[];
  options: [value: string, label: string][];
};

/** The Filter panel's fields, each shown while one of its types is on. */
function filterFields(
  statuses: { id: string; name: string }[],
  calendars: { id: string; name: string }[],
): Field[] {
  return [
    {
      key: "date",
      label: "Date",
      types: ["events"],
      options: [
        ["", "Any time"],
        ["30d", "Last 30 days"],
        ["term", "This term"],
        ["last-term", "Last term"],
      ],
    },
    {
      key: "status",
      label: "Member status",
      types: ["members"],
      options: [
        ["", "Any"],
        ...statuses.map((s): [string, string] => [s.id, s.name]),
      ],
    },
    {
      key: "calendar",
      label: "Calendar",
      types: ["events"],
      options: [
        ["", "All calendars"],
        ...calendars.map((c): [string, string] => [c.id, c.name]),
      ],
    },
  ];
}

function FilterFields({
  fields,
  filters,
  onChange,
}: {
  fields: Field[];
  filters: Filters;
  onChange: (change: Partial<Filters>) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      {fields.map((f) => (
        <label key={f.key} className="flex flex-col gap-1">
          <span className="font-semibold">{f.label}</span>
          <select
            value={filters[f.key]}
            onChange={(e) => onChange({ [f.key]: e.target.value })}
            className={FIELD}
          >
            {f.options.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}

function ClearAll({
  onClick,
  className,
}: {
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn("min-h-11 text-link lg:min-h-0", SMALL, className)}
    >
      Clear all
    </button>
  );
}

function SortMenu({
  sort,
  onChange,
}: {
  sort: Sort;
  onChange: (sort: Sort) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={CONTROL}>
        Sort: {SORT_LABELS[sort]}
        <ChevronDown aria-hidden className="size-4 text-fg-muted" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup
          value={sort}
          onValueChange={(v) => onChange(v as Sort)}
        >
          {(Object.keys(SORT_LABELS) as Sort[]).map((s) => (
            <DropdownMenuRadioItem key={s} value={s}>
              {SORT_LABELS[s]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Counter({ children }: { children: ReactNode }) {
  return (
    <span className="ml-2 inline-flex h-5 min-w-5.5 items-center justify-center rounded-full bg-counter-bg px-[7px] text-xs leading-4.5 font-medium text-fg-default tabular-nums md:text-[0.8125rem] md:leading-5 lg:text-xs lg:leading-4.5">
      {children}
    </span>
  );
}

function Box({
  title,
  count,
  children,
}: {
  title: string | null;
  count?: number;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-md border border-border-default bg-canvas">
      {title && (
        <h2 className="flex items-center border-b border-border-default bg-canvas-subtle px-4 py-3 text-base leading-6 font-semibold">
          {title}
          {count !== undefined && <Counter>{count}</Counter>}
        </h2>
      )}
      {children}
    </section>
  );
}

function Rows({
  group,
  count,
  q,
}: {
  group: SearchGroup;
  count: number;
  q: string;
}) {
  return (
    <ul>
      {group.rows.slice(0, count).map((row) => (
        <li
          key={row.key}
          className="border-t border-border-muted first:border-t-0"
        >
          <Link
            href={row.href}
            className="flex min-h-14 items-center gap-2 px-4 py-2.5 focus-inside hover:bg-control-hover lg:min-h-12 lg:py-3"
          >
            <ResultIcon icon={row.icon} />
            <ResultWords row={row} match={q.trim()} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Several types on: a box per type, 5 rows, and "Show all" for the rest in place. */
function GroupBox({ group, q }: { group: SearchGroup; q: string }) {
  const [all, setAll] = useState(false);
  return (
    <Box title={typeLabel(group.type)} count={group.total}>
      <Rows group={group} q={q} count={all ? group.total : IN_A_BOX} />
      {!all && group.total > IN_A_BOX && (
        <button
          type="button"
          onClick={() => setAll(true)}
          aria-label={`Show all ${group.total} ${NOUNS[group.type]}`}
          className="flex min-h-11 w-full items-center border-t border-border-muted px-4 text-link focus-inside hover:bg-control-hover lg:min-h-9"
        >
          Show all
        </button>
      )}
    </Box>
  );
}

/**
 * One type on: one box of 20 rows, then "Show more" (search results never
 * scroll endlessly).
 */
function FlatBox({ group, q }: { group: SearchGroup; q: string }) {
  const [count, setCount] = useState(STEP);
  const list = useRef<HTMLDivElement>(null);
  const firstNew = useRef<number | null>(null);
  useEffect(() => {
    if (firstNew.current === null) return;
    list.current?.querySelectorAll("a")[firstNew.current]?.focus();
    firstNew.current = null;
  }, [count]);
  const shown = Math.min(count, group.total);
  const left = group.total - shown;
  return (
    <div className="flex flex-col items-center gap-2">
      <div ref={list} className="w-full">
        <Box title={null}>
          <Rows group={group} q={q} count={count} />
        </Box>
      </div>
      {group.total > STEP && (
        <>
          <p
            aria-live="polite"
            className={cn("mt-2 text-fg-muted tabular-nums", SMALL)}
          >
            {left ? (
              `${shown} of ${group.total}`
            ) : (
              <span className="sr-only">
                Showing {shown} of {group.total}.
              </span>
            )}
          </p>
          {left > 0 && (
            <button
              type="button"
              onClick={() => {
                firstNew.current = shown;
                setCount(shown + STEP);
              }}
              aria-label={`Show more ${NOUNS[group.type]}, ${shown} of ${group.total} shown`}
              className={CONTROL}
            >
              Show more
            </button>
          )}
        </>
      )}
    </div>
  );
}

function Muted({ children }: { children: ReactNode }) {
  return <p className="p-8 text-center text-fg-muted">{children}</p>;
}

function SkeletonRows() {
  return (
    <div aria-hidden>
      {[60, 45, 70].map((w) => (
        <div
          key={w}
          className="border-t border-border-muted px-4 py-4 first:border-t-0"
        >
          <div
            style={{ width: `${w}%` }}
            className="h-3 animate-pulse rounded-full bg-canvas-subtle motion-reduce:animate-none"
          />
        </div>
      ))}
    </div>
  );
}

/** True once `on` has stayed true for `ms` (a skeleton only after 300ms). */
function useAfter(on: boolean, ms: number): boolean {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => setLate(true), ms);
    return () => {
      clearTimeout(timer);
      setLate(false);
    };
  }, [on, ms]);
  return on && late;
}

/** The page-failed flash, shared with error.tsx. */
export function FailedFlash({ onRetry }: { onRetry: () => void }) {
  return (
    <Flash
      variant="danger"
      action={
        <button type="button" onClick={onRetry} className={CONTROL}>
          Try again
        </button>
      }
    >
      Couldn&rsquo;t load this page. Check your connection and try again.
    </Flash>
  );
}
