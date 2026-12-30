"use client";

import { ChevronDown, ChevronRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { useMedia } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import { plural } from "./parts";
import { listed } from "./words";
import type { Disabled, ListData, ListGroup } from "./types";

export type Chosen = {
  kind: "group" | "position";
  id: string;
  /** Chosen by the address, not only shown because nothing is. */
  explicit: boolean;
};

export const DESKTOP = "(min-width: 64rem)";
export const onDesktop = () => window.matchMedia(DESKTOP).matches;

// Kept while the app is open, so coming back finds the list as it was left.
// Only effects write these: they never run on the server, where one copy of
// this file answers everyone.
const opened = new Set<string>();
let started = false;
let lastRow: string | null = null;

/** The address of the list with this chosen. */
export const address = (
  chosen: { kind: "group" | "position"; id: string } | null,
  assigning: string | null,
) => {
  const query = new URLSearchParams();
  if (assigning) query.set("assign", assigning);
  if (chosen) query.set(chosen.kind, chosen.id);
  const text = query.toString();
  return text ? `/groups?${text}` : "/groups";
};

// Only where the details show beside the list: narrower, nothing is open there.
// A pointed-at row keeps its hover background.
const mark =
  "relative lg:not-hover:bg-accent-muted lg:before:absolute lg:before:inset-y-0 lg:before:left-0 lg:before:w-[3px] lg:before:bg-accent-emphasis";

export function GroupList({
  data,
  chosen,
}: {
  data: ListData;
  chosen: Chosen | null;
}) {
  const router = useRouter();
  const holding = chosen
    ? data.groups.find((g) =>
        chosen.kind === "group"
          ? g.id === chosen.id
          : [...g.positions, ...g.disabled].some((p) => p.id === chosen.id),
      )
    : undefined;
  const [open, setOpen] = useState(() => {
    const first = new Set(
      started
        ? opened
        : data.groups.filter((g) => g.executive).map((g) => g.id),
    );
    if (holding && chosen?.explicit) first.add(holding.id);
    return first;
  });
  useEffect(() => {
    started = true;
    opened.clear();
    open.forEach((id) => opened.add(id));
  }, [open]);
  const root = useRef<HTMLElement>(null);

  // Something chosen from outside the list opens its group and comes into view.
  const explicit = chosen?.explicit ? chosen.id : null;
  const [seen, setSeen] = useState(explicit);
  if (seen !== explicit) {
    setSeen(explicit);
    if (explicit && holding && !open.has(holding.id)) {
      setOpen(new Set(open).add(holding.id));
    }
  }
  const before = useRef<string | null>(null);
  useEffect(() => {
    const row = (id: string) =>
      root.current?.querySelector<HTMLElement>(`[data-row="${id}"]`);
    if (explicit) {
      lastRow = explicit;
      row(explicit)?.scrollIntoView({ block: "nearest" });
    } else if (lastRow && !onDesktop()) {
      // Back from the details, on the row they came from.
      row(lastRow)?.focus();
    }
    before.current = explicit;
  }, [explicit]);

  const assigning = data.assigning ? data.term!.id : null;
  const choose = (kind: "group" | "position", id: string) =>
    router.push(address({ kind, id }, assigning), { scroll: false });
  // The row shown by default is open only where its details are beside the list.
  const beside = useMedia(DESKTOP);
  const current = (id: string) =>
    chosen?.id === id && (chosen.explicit || beside)
      ? ("true" as const)
      : undefined;
  const on = (id: string) => chosen?.id === id && mark;

  const toggle = (id: string) => {
    const next = new Set(open);
    if (!next.delete(id)) next.add(id);
    setOpen(next);
  };
  const press = (g: ListGroup) => {
    if (!onDesktop()) return toggle(g.id);
    if (open.has(g.id) && chosen?.id === g.id) return toggle(g.id);
    if (!open.has(g.id)) toggle(g.id);
    choose("group", g.id);
  };
  const allOpen = data.groups.every(
    (g) => open.has(g.id) || (!g.positions.length && !g.disabled.length),
  );

  return (
    <section
      ref={root}
      aria-label="Groups"
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <div className="flex min-h-12 flex-wrap items-center gap-x-2 border-b border-border-default px-4 py-2">
        {data.term && (
          <h2 className={TYPE.itemTitle} data-term>
            {data.term.name}
          </h2>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-1">
          {data.assigning ? (
            <Button
              variant="invisible"
              size="small"
              onClick={() => router.push("/groups", { scroll: false })}
            >
              Done
            </Button>
          ) : (
            data.next && (
              <Button
                variant="invisible"
                size="small"
                className="max-md:hidden"
                onClick={() =>
                  router.push(address(null, data.next!.id), { scroll: false })
                }
              >
                Assign {data.next.name}
              </Button>
            )
          )}
          <Button
            variant="invisible"
            size="small"
            onClick={() =>
              setOpen(new Set(allOpen ? [] : data.groups.map((g) => g.id)))
            }
          >
            {allOpen ? "Collapse all" : "Expand all"}
          </Button>
        </div>
      </div>
      <ul>
        {data.groups.map((g) => {
          const isOpen = open.has(g.id);
          const empty = data.term
            ? g.positions.filter((p) => !p.holders.length).length
            : 0;
          // An open group's rows show how many positions it has and which
          // have nobody, so only a closed one says so.
          const sub = [
            isOpen ? "" : plural(g.positions.length, "position"),
            g.ledBy ? `Led by ${g.ledBy}` : "",
          ]
            .filter(Boolean)
            .join(" · ");
          const Chevron = isOpen ? ChevronDown : ChevronRight;
          return (
            <li
              key={g.id}
              className="border-t border-border-default first:border-0"
            >
              <button
                type="button"
                data-row={g.id}
                aria-expanded={isOpen}
                aria-current={current(g.id)}
                onClick={() => press(g)}
                className={cn(
                  "flex min-h-14 w-full items-center gap-2 bg-canvas-subtle px-4 py-2 text-left focus-inside hover:bg-control-hover",
                  on(g.id),
                )}
              >
                <Chevron
                  aria-hidden
                  className="size-4 shrink-0 text-fg-muted"
                />
                <span className="min-w-0 flex-1 wrap-anywhere">
                  <span className={cn(TYPE.itemTitle, "block")}>
                    {g.name}{" "}
                    {g.executive && !/executive\s+board/i.test(g.name) && (
                      <StatusLabel>Executive board</StatusLabel>
                    )}
                  </span>
                  {sub && (
                    <span className={cn("block text-fg-muted", TYPE.small)}>
                      {sub}
                    </span>
                  )}
                </span>
                {empty > 0 && !isOpen && (
                  // Its own background: the pointed-at and the chosen row's are too
                  // dark for this text.
                  <StatusLabel variant="attention" className="bg-canvas">
                    {empty} not assigned
                  </StatusLabel>
                )}
              </button>
              {isOpen && (
                <ul>
                  {g.positions.map((p) => {
                    const who = data.term ? listed(p.holders) : "";
                    const none = data.term && !p.holders.length;
                    return (
                      <li key={p.id} className="border-t border-border-muted">
                        <button
                          type="button"
                          data-row={p.id}
                          aria-current={current(p.id)}
                          onClick={() => choose("position", p.id)}
                          className={cn(
                            "flex min-h-12 w-full flex-col justify-center py-1.5 pr-4 pl-10 text-left wrap-anywhere focus-inside hover:bg-canvas-subtle md:min-h-11 md:flex-row md:items-center md:justify-start md:gap-4 lg:min-h-10",
                            on(p.id),
                          )}
                        >
                          <span className="min-w-0 md:flex-1">
                            {p.name}
                            {/* Read as "Name, Holder", taking no room. */}
                            {/* A line height too, or it pushes the name up. */}
                            {data.term && (
                              <span className="text-[0px] leading-0">,</span>
                            )}
                          </span>{" "}
                          <span
                            className={cn(
                              "min-w-0 md:flex-1",
                              // The chosen row's tint takes the color's
                              // contrast away.
                              none
                                ? cn(
                                    "text-attention-fg",
                                    chosen?.id === p.id && "lg:text-inherit",
                                  )
                                : "max-md:text-fg-muted",
                            )}
                          >
                            {none ? "Not assigned" : who}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                  {g.disabled.length > 0 && (
                    <DisabledRows
                      label={`${g.disabled.length} disabled`}
                      positions={g.disabled}
                      chosen={chosen}
                      onChoose={(id) => choose("position", id)}
                    />
                  )}
                  <li className="border-t border-border-muted lg:hidden">
                    <button
                      type="button"
                      onClick={() => choose("group", g.id)}
                      className="flex min-h-12 w-full items-center gap-2 pr-4 pl-10 text-left focus-inside hover:bg-control-hover"
                    >
                      <span className="flex-1">Group details</span>
                      <ChevronRight
                        aria-hidden
                        className="size-4 text-fg-muted"
                      />
                    </button>
                  </li>
                </ul>
              )}
            </li>
          );
        })}
        {data.gone.length > 0 && (
          <li className="border-t border-border-default">
            <ul>
              <DisabledRows
                label={`${data.gone.length} disabled in deleted groups`}
                positions={data.gone}
                chosen={chosen}
                onChoose={(id) => choose("position", id)}
                flush
              />
            </ul>
          </li>
        )}
      </ul>
    </section>
  );
}

/** The disabled positions, closed until asked for. */
function DisabledRows({
  label,
  positions,
  chosen,
  onChoose,
  flush = false,
}: {
  label: string;
  positions: Disabled[];
  chosen: Chosen | null;
  onChoose: (id: string) => void;
  flush?: boolean;
}) {
  const [open, setOpen] = useState(() =>
    positions.some((p) => p.id === chosen?.id),
  );
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <li className={cn(!flush && "border-t border-border-muted")}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={cn(
          "flex min-h-11 w-full items-center gap-2 pr-4 text-left text-fg-muted focus-inside hover:bg-control-hover lg:min-h-10",
          flush ? "pl-4" : "pl-10",
          TYPE.small,
        )}
      >
        <Chevron aria-hidden className="size-4 shrink-0" />
        {label}
      </button>
      {open && (
        <ul>
          {positions.map((p) => (
            <li key={p.id} className="border-t border-border-muted">
              <button
                type="button"
                data-row={p.id}
                aria-current={chosen?.id === p.id ? "true" : undefined}
                onClick={() => onChoose(p.id)}
                className={cn(
                  "flex min-h-12 w-full flex-col justify-center py-1.5 pr-4 pl-14 text-left wrap-anywhere text-fg-muted focus-inside hover:bg-control-hover md:min-h-11 md:flex-row md:items-center md:justify-start md:gap-4 lg:min-h-10",
                  chosen?.id === p.id && mark,
                )}
              >
                <span className="min-w-0 md:flex-1">{p.name}</span>{" "}
                <span className={cn("min-w-0 md:flex-1", TYPE.small)}>
                  {p.lastHeld && `Last held ${p.lastHeld}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
