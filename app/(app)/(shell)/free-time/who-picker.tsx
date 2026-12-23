"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { buttonClass } from "@/components/ui/button";
import { useId, useState, useTransition } from "react";
import type { Audience, Choices } from "@/server/free-time";

// "Who" on the Free time page: a search field over account types, groups and
// positions (never single members), and the chosen ones below it. Each change is the page's address,
// so a choice can be shared and survives a reload.

type Kind = "accountTypes" | "groups" | "positions";
type Item = {
  kind: Kind;
  id: string;
  label: string;
  note?: string;
  /** What it reads once chosen, where its note isn't shown. */
  called?: string;
};

const HEADING: Record<Kind, string> = {
  accountTypes: "Account types",
  groups: "Groups",
  positions: "Positions",
};

export function WhoPicker({
  choices,
  audience,
  summary,
  week,
}: {
  choices: Choices;
  audience: Audience;
  /** "70 people", or null while nobody is chosen. */
  summary: string | null;
  /** The week being shown, kept as the choice changes. */
  week: string | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [search, setSearch] = useState("");
  const searchId = useId();

  const items: Item[] = [
    ...choices.accountTypes.map((a) => ({
      kind: "accountTypes" as const,
      id: a.id,
      label: a.name,
    })),
    ...choices.groups.map((g) => ({
      kind: "groups" as const,
      id: g.id,
      label: g.name,
    })),
    ...choices.positions.map((p) => ({
      kind: "positions" as const,
      id: p.id,
      label: p.name,
      note: p.groupName,
      called: p.called,
    })),
  ];
  const chosen: Record<Kind, string[]> = {
    accountTypes: audience.accountTypeIds,
    groups: audience.groupIds,
    positions: audience.positionIds,
  };
  const isChosen = (i: Item) => chosen[i.kind].includes(i.id);

  function toggle(item: Item) {
    const next = new URLSearchParams();
    if (week) next.set("week", week);
    for (const kind of Object.keys(chosen) as Kind[]) {
      for (const id of chosen[kind]) {
        if (kind === item.kind && id === item.id) continue;
        next.append(kind, id);
      }
    }
    if (!isChosen(item)) next.append(item.kind, item.id);
    const query = next.toString();
    start(() => router.replace(query ? `/free-time?${query}` : "/free-time"));
  }

  const needle = search.trim().toLowerCase();
  const shown = items.filter((i) => i.label.toLowerCase().includes(needle));
  const picked = items.filter(isChosen);

  return (
    <form
      method="get"
      action="/free-time"
      aria-busy={pending}
      className="flex max-w-[480px] flex-col gap-3 rounded-md border border-border-default p-4"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-base leading-6 font-semibold">Who</h2>
        {summary && <span className="text-fg-muted">{summary}</span>}
      </div>

      {picked.length > 0 && (
        <ul aria-label="Chosen" className="flex flex-wrap gap-2">
          {picked.map((i) => (
            <li
              key={`${i.kind}:${i.id}`}
              className="flex items-center gap-1 rounded-full border border-border-default bg-canvas-subtle px-3 py-0.5 text-xs leading-[18px] font-semibold"
            >
              {i.called ?? i.label}
            </li>
          ))}
        </ul>
      )}

      {week && <input type="hidden" name="week" value={week} />}
      <div className="relative">
        <Search
          aria-hidden
          className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted"
        />
        <input
          id={searchId}
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search account types, groups and positions"
          placeholder="Search account types, groups and positions"
          className="h-9 w-full rounded-md border border-border-field bg-canvas pr-3 pl-9 md:h-10 lg:h-8"
        />
      </div>

      <div
        className="max-h-64 overflow-y-auto"
        tabIndex={0}
        role="region"
        aria-label="Choices"
      >
        {shown.length === 0 && (
          <p className="py-2 text-fg-muted">Nothing matches your search.</p>
        )}
        {(Object.keys(HEADING) as Kind[]).map((kind) => {
          const rows = shown.filter((i) => i.kind === kind);
          if (!rows.length) return null;
          return (
            <fieldset key={kind} className="flex flex-col pb-2">
              <legend className="py-1 text-xs leading-[18px] font-semibold text-fg-muted">
                {HEADING[kind]}
              </legend>
              {rows.map((i) => (
                <label
                  key={i.id}
                  className="flex min-h-11 items-center gap-2 lg:min-h-8"
                >
                  <input
                    type="checkbox"
                    name={kind}
                    value={i.id}
                    checked={isChosen(i)}
                    onChange={() => toggle(i)}
                    className="size-4 accent-accent-emphasis"
                  />
                  <span>{i.label}</span>
                  {i.note && (
                    <span className="text-xs text-fg-muted">{i.note}</span>
                  )}
                </label>
              ))}
            </fieldset>
          );
        })}
      </div>
      <noscript>
        <button type="submit" className={buttonClass("default", "control")}>
          Show free time
        </button>
      </noscript>
    </form>
  );
}
