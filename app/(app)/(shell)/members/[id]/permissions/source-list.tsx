"use client";

import {
  Briefcase,
  IdCard,
  Search,
  Shield,
  SlidersHorizontal,
  User,
  Users,
} from "lucide-react";
import { useRef, useState } from "react";
import { fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { Box } from "../../../groups/parts";

const ICONS = {
  group: Users,
  position: Briefcase,
  "account-type": IdCard,
  member: User,
  override: SlidersHorizontal,
  admin: Shield,
};

export type Line = { icon: keyof typeof ICONS; text: string };
export type Row = { label: string; heading: string; lines: Line[] };

/** The search field, then one box per heading that has a matching permission. */
export function SourceList({ rows }: { rows: Row[] }) {
  const [search, setSearch] = useState("");
  const searchField = useRef<HTMLInputElement>(null);
  const needle = search.trim().toLocaleLowerCase();
  const found = rows.filter((r) =>
    r.label.toLocaleLowerCase().includes(needle),
  );
  // The rows arrive in HQ's order, so the headings do too.
  const boxes = Map.groupBy(found, (r) => r.heading);
  return (
    <div className="mt-4 flex flex-col gap-4">
      <div className="relative">
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted"
        />
        <input
          ref={searchField}
          type="search"
          aria-label="Search permissions"
          placeholder="Search permissions"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={cn(fieldClass(), "pl-9")}
        />
      </div>
      {found.length === 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border-default bg-canvas px-4 py-3 text-fg-muted">
          No permissions match &ldquo;{search.trim()}&rdquo;.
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
        </div>
      )}
      {[...boxes].map(([heading, inBox]) => (
        <Box key={heading} title={heading}>
          {inBox.map((r) => (
            <li
              key={r.label}
              className="border-border-muted px-4 py-2 not-first:border-t"
            >
              <span className={cn("block", TYPE.itemTitle)}>{r.label}</span>
              {r.lines.map((l, i) => {
                const Icon = ICONS[l.icon];
                return (
                  <span
                    key={i}
                    className={cn("flex gap-2 text-fg-muted", TYPE.small)}
                  >
                    <Icon aria-hidden className="mt-px size-4 shrink-0" />
                    <span className="min-w-0 break-words">{l.text}</span>
                  </span>
                );
              })}
            </li>
          ))}
        </Box>
      ))}
    </div>
  );
}
