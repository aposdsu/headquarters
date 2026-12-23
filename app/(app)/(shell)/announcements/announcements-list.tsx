"use client";

import { Search } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { fieldClass } from "@/components/ui/field";
import { matches } from "@/lib/announcements";
import { cn } from "@/lib/utils";
import type { AnnouncementView } from "@/server/announcements";
import { AnnouncementRow } from "./announcement-row";

/** The list page pattern: "Search announcements", then the rows in a box. */
export function AnnouncementsList({
  views,
  nowIso,
  timeZone,
  empty,
  windows = false,
  menu,
  below,
}: {
  views: AnnouncementView[];
  nowIso: string;
  timeZone: string;
  /** What an empty list says. */
  empty: string;
  /** Manage announcements: the rows also say what banner or pop-up is running. */
  windows?: boolean;
  menu?: (view: AnnouncementView) => ReactNode;
  below?: (view: AnnouncementView) => ReactNode;
}) {
  const [search, setSearch] = useState("");
  const searchField = useRef<HTMLInputElement>(null);
  const now = new Date(nowIso);
  const found = views.filter((v) => matches(v, search));
  return (
    <div className="flex flex-col gap-4">
      <div className="relative">
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted"
        />
        <input
          ref={searchField}
          type="search"
          aria-label="Search announcements"
          placeholder="Search announcements"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={cn(fieldClass(), "pl-9")}
        />
      </div>
      {found.length === 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border-default bg-canvas px-4 py-3 text-fg-muted">
          {search.trim() ? (
            <>
              No announcements match &quot;{search.trim()}&quot;.
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  searchField.current?.focus();
                }}
                className="text-link"
              >
                Clear search
              </button>
            </>
          ) : (
            empty
          )}
        </div>
      ) : (
        <ul className="overflow-hidden rounded-md border border-border-default bg-canvas">
          {found.map((v) => (
            <AnnouncementRow
              key={v.id}
              view={v}
              now={now}
              timeZone={timeZone}
              windows={windows}
              menu={menu?.(v)}
              below={below?.(v)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
