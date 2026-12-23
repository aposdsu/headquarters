"use client";

import { Newspaper, Search } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { Button, buttonClass } from "@/components/ui/button";
import { Counter } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import {
  feedQuery,
  filtersOn,
  parseFeed,
  type FeedFilters,
} from "@/lib/blog-feed";
import { cn } from "@/lib/utils";
import type { FeedBatch, FeedChoices } from "@/server/blog/feed";
import { EmptyBox } from "./empty-box";
import { Chips, CLEAR, FilterButton, SortButton } from "./feed-controls";
import { PostList } from "./post-list";
import { useEndlessPosts } from "./use-endless-posts";
import { monthName } from "./when";

const SEARCH_WAIT = 300;

/** The Feed tab. The address holds the search, the filters and the order. */
export function FeedView({
  first,
  firstQuery,
  choices,
  nowIso,
}: {
  first: FeedBatch;
  /** The address's query that `first` answers. */
  firstQuery: string;
  choices: FeedChoices;
  nowIso: string;
}) {
  const filters = parseFeed(Object.fromEntries(useSearchParams()));
  const query = feedQuery(filters);
  const list = useEndlessPosts(first, firstQuery, query);
  const count = filtersOn(filters);
  const search = useRef<HTMLInputElement>(null);
  const waiting = useRef<number>(undefined);

  const change = (next: Partial<FeedFilters>) => {
    const now = parseFeed(
      Object.fromEntries(new URLSearchParams(window.location.search)),
    );
    // Words typed a moment ago go with any other change.
    window.clearTimeout(waiting.current);
    const q = search.current?.value.trim() ?? now.q;
    const to = feedQuery({ ...now, q, ...next });
    window.history.replaceState(null, "", to ? `/blog?${to}` : "/blog");
  };
  const searchSoon = () => {
    window.clearTimeout(waiting.current);
    waiting.current = window.setTimeout(() => change({}), SEARCH_WAIT);
  };
  const clearSearch = () => {
    if (search.current) search.current.value = "";
    change({ q: "" });
    search.current?.focus();
  };

  // Words typed before the page's script ran, or an address that changed
  // while the field was elsewhere (the way back).
  const { q } = filters;
  const started = useRef(false);
  useEffect(() => {
    const field = search.current;
    if (!field) return;
    if (!started.current) {
      started.current = true;
      if (field.value.trim() !== q) searchSoon();
    } else if (field !== document.activeElement && field.value.trim() !== q) {
      field.value = q;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the address's search changes
  }, [q]);
  // Changing the address calls off a page that's still opening, so following a
  // link right after typing calls off the search instead.
  useEffect(() => {
    const follow = (e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = (e.target as Element).closest("a[href]");
      // These stay on the page, open the menu or open another tab.
      const stays = "[href^='#'], [role='button'], [target='_blank']";
      if (!link || link.matches(stays)) return;
      window.clearTimeout(waiting.current);
    };
    document.addEventListener("click", follow, true);
    return () => {
      document.removeEventListener("click", follow, true);
      window.clearTimeout(waiting.current);
    };
  }, []);

  const empty = q ? (
    <EmptyBox icon={Search} title={`No posts match "${q}".`}>
      <Button onClick={clearSearch}>Clear search</Button>
    </EmptyBox>
  ) : count ? (
    <EmptyBox icon={Search} title="Nothing matches these filters.">
      <Button onClick={() => change(CLEAR)}>Clear filters</Button>
    </EmptyBox>
  ) : (
    <EmptyBox
      icon={Newspaper}
      title="No posts yet"
      text="Recaps, spotlights and stories from the chapter show up here."
    >
      <Link href="/blog/new" className={buttonClass()}>
        Write a post
      </Link>
    </EmptyBox>
  );

  return (
    <>
      {/* The search box always has room to type in: when it wouldn't, Filter
          and Sort go under it together. */}
      <div className="flex flex-wrap items-center gap-2">
        <form
          role="search"
          onSubmit={(e) => e.preventDefault()}
          className="min-w-32 flex-1"
        >
          <label className="relative block">
            <span className="sr-only">Search posts</span>
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted"
            />
            <input
              ref={search}
              type="search"
              defaultValue={q}
              onChange={searchSoon}
              maxLength={200}
              placeholder="Search posts"
              className="h-11 w-full rounded-md border border-border-field bg-canvas pr-3 pl-9 text-base leading-6 md:h-10 lg:h-8 lg:text-sm lg:leading-5"
            />
          </label>
        </form>
        <div className="flex max-w-full flex-wrap items-center gap-2">
          <FilterButton
            filters={filters}
            choices={choices}
            total={list.total}
            onChange={change}
          />
          <SortButton sort={filters.sort} onSort={(sort) => change({ sort })} />
        </div>
      </div>
      <Chips filters={filters} choices={choices} onChange={change} />
      <div
        className={cn(
          "mt-4",
          choices.months.length > 0 &&
            "lg:grid lg:grid-cols-[minmax(0,800px)_256px] lg:items-start lg:gap-6",
        )}
      >
        <PostList
          list={list}
          timeZone={choices.timeZone}
          nowIso={nowIso}
          empty={empty}
          pinFeatured={query === ""}
          onCategory={(category) => {
            change({ category });
            window.scrollTo({ top: 0 });
          }}
        />
        {choices.months.length > 0 && (
          <Archive
            months={choices.months}
            current={filters.month}
            onChoose={(month) => {
              change({ month });
              window.scrollTo({ top: 0 });
            }}
          />
        )}
      </div>
    </>
  );
}

/** Desktop: each month with posts, beside the feed. */
function Archive({
  months,
  current,
  onChoose,
}: {
  months: FeedChoices["months"];
  current: string;
  onChoose: (month: string) => void;
}) {
  return (
    <aside className="sticky top-4 max-h-[calc(100vh-32px)] overflow-y-auto rounded-md border border-border-default bg-canvas max-lg:hidden">
      <h2
        className={cn(
          "border-b border-border-default bg-canvas-subtle px-4 py-3",
          TYPE.sectionTitle,
        )}
      >
        Archive
      </h2>
      <ul>
        {months.map(({ month, count }) => {
          const on = month === current;
          return (
            <li key={month} className="border-border-muted not-first:border-t">
              <Link
                href={`/blog?month=${month}`}
                aria-current={on || undefined}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                  e.preventDefault();
                  onChoose(on ? "" : month);
                }}
                className={cn(
                  "flex min-h-11 items-center justify-between gap-2 px-4 focus-inside hover:bg-control-hover",
                  on && "bg-control-hover",
                )}
              >
                <span className={TYPE.itemTitle}>{monthName(month)}</span>{" "}
                <Counter>{count}</Counter>
              </Link>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
