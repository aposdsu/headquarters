"use client";

import { ChevronRight, Ellipsis, Network } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TYPE } from "@/components/ui/type";
import {
  familyName,
  lineName,
  plural,
  type Scope,
  type TreeIndex,
} from "@/lib/family-tree";
import { cn } from "@/lib/utils";
import { box } from "./person";

// The List view: one member's big and littles at a time, with the path of
// who's above them, or a family's lines, or the families.

export type Go = (to: { member?: string; family?: Scope }) => void;

export const addressOf = (to: { member?: string; family?: Scope }) =>
  `/members/family-tree?${new URLSearchParams(to)}`;

/** A link that moves around the page without loading it again. */
function goTo(go: Go, to: Parameters<Go>[0]) {
  return {
    href: addressOf(to),
    onClick: (e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      go(to);
    },
  };
}

type Step = { label: string; to: Parameters<Go>[0] };

export function Path({
  steps,
  go,
  shorten,
}: {
  steps: Step[];
  go: Go;
  /** Phones hide the middle of a long path behind "…". */
  shorten: boolean;
}) {
  // The first, then "…", then the two above the current one and the current.
  const hidden =
    shorten && steps.length - 4 >= 2 ? steps.slice(1, steps.length - 3) : [];
  const shown = hidden.length
    ? [steps[0], null, ...steps.slice(steps.length - 3)]
    : steps;
  return (
    <nav aria-label="Where you are in the tree">
      <ol className="flex flex-wrap items-center gap-y-0.5 leading-[22px] lg:leading-5">
        {shown.map((step, i) => (
          <li key={step ? addressOf(step.to) : "more"} className="flex">
            {i > 0 && (
              <span aria-hidden className="px-1.5 text-fg-muted">
                /
              </span>
            )}
            {!step ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="small"
                    aria-label={`Show ${hidden.length} more`}
                    className="h-[22px] min-w-7"
                  >
                    <Ellipsis aria-hidden className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  {hidden.map((h) => (
                    <DropdownMenuItem
                      key={addressOf(h.to)}
                      onSelect={() => go(h.to)}
                    >
                      {h.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : i === shown.length - 1 ? (
              <span aria-current="page" className="font-semibold">
                {step.label}
              </span>
            ) : (
              <a {...goTo(go, step.to)} className="text-link">
                {step.label}
              </a>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

function ListBox({
  label,
  aside,
  count,
  children,
}: {
  label: string;
  aside?: string;
  count?: number;
  children: ReactNode;
}) {
  return (
    <section aria-label={label} className={box}>
      <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
        <h2 className={TYPE.sectionTitle}>{label}</h2>
        {count !== undefined && (
          <span className="rounded-full bg-counter-bg px-1.5 text-xs">
            {count}
          </span>
        )}
        {aside && (
          <span className={cn("ml-auto text-fg-muted", TYPE.small)}>
            {aside}
          </span>
        )}
      </div>
      <ul>{children}</ul>
    </section>
  );
}

const muted =
  "border-t border-border-muted px-4 py-3 text-fg-muted first:border-t-0";

type Row = {
  id: string;
  level: number;
  relation: "Big" | "Little" | "Same big" | null;
  /** Its position among the rows of its parent, for the guide lines. */
  path: string[];
};

/** The big, the big's littles with the member among them, and the member's own. */
function rowsAround(index: TreeIndex, id: string, depth: number): Row[] {
  const big = index.primaryBig(id);
  const rows: Row[] = [];
  const under = (
    parent: string,
    level: number,
    path: string[],
    left: number,
  ) => {
    for (const little of index.officialLittlesOf(parent)) {
      rows.push({
        id: little,
        level,
        relation: "Little",
        path: [...path, little],
      });
      if (left > 1) under(little, level + 1, [...path, little], left - 1);
    }
  };
  if (!big) {
    rows.push({ id, level: 0, relation: null, path: [id] });
    under(id, 1, [id], depth);
    return rows;
  }
  rows.push({ id: big, level: 0, relation: "Big", path: [big] });
  for (const little of index.officialLittlesOf(big)) {
    rows.push({
      id: little,
      level: 1,
      relation: little === id ? null : "Same big",
      path: [big, little],
    });
    if (little === id) under(id, 2, [big, id], depth);
  }
  return rows;
}

/** Guide lines, the way a file tree draws them. */
function Guides({ rows, at }: { rows: Row[]; at: number }) {
  const row = rows[at];
  const continues = (level: number) =>
    rows
      .slice(at + 1)
      .some(
        (r) => r.level === level && r.path[level - 1] === row.path[level - 1],
      );
  const x = (level: number) => 32 + 28 * (level - 1);
  const hasChild = rows[at + 1]?.level === row.level + 1;
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0">
      {Array.from({ length: row.level }, (_, i) => i + 1).map((level) => {
        const own = level === row.level;
        const on = continues(level);
        if (!own && !on) return null;
        return (
          <span
            key={level}
            className="absolute top-0 border-l border-border-default"
            style={{ left: x(level), height: on ? "100%" : "50%" }}
          />
        );
      })}
      {row.level > 0 && (
        <span
          className="absolute top-1/2 w-2.5 border-t border-border-default"
          style={{ left: x(row.level) }}
        />
      )}
      {hasChild && (
        <span
          className="absolute bottom-0 border-l border-border-default"
          style={{ left: x(row.level + 1), top: "calc(50% + 16px)" }}
        />
      )}
    </span>
  );
}

export function MemberRows({
  index,
  id,
  viewerId,
  depth,
  go,
}: {
  index: TreeIndex;
  id: string;
  viewerId: string;
  /** Generations of littles under the member. */
  depth: number;
  go: Go;
}) {
  const rows = rowsAround(index, id, depth);
  const root = index.people.get(index.rootOf(id))!;
  const others = index
    .bigsOf(id)
    .filter((l) => l.bigId !== index.primaryBig(id));
  const startsLine = !index.primaryBig(id);
  return (
    <section aria-label="Big and littles" className={box}>
      <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
        <h2 className={TYPE.sectionTitle}>Big and littles</h2>
        <span className={cn("ml-auto text-fg-muted", TYPE.small)}>
          {lineName(root)}
        </span>
      </div>
      <ul>
        {startsLine && <li className={muted}>No big on record.</li>}
        {rows.map((row, i) => {
          const p = index.people.get(row.id)!;
          const current = row.id === id;
          const littles = index.littlesOf(row.id).length;
          const under = [
            row.relation,
            p.pnmClass,
            littles > 0 && plural(littles, "little"),
          ].filter(Boolean);
          const inner = (
            <>
              <MemberAvatar
                initials={p.initials}
                size={32}
                photoUrl={p.photoUrl}
              />
              <span className="min-w-0 flex-1">
                <span className={cn("block", TYPE.itemTitle)}>
                  {p.name}
                  {p.pronouns && (
                    <span
                      className={cn(
                        "ml-1 font-normal text-fg-muted",
                        TYPE.small,
                      )}
                    >
                      {p.pronouns}
                    </span>
                  )}
                </span>
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {under.join(" · ")}
                </span>
              </span>
              {current ? (
                row.id === viewerId && (
                  <span className={cn("text-link", TYPE.small)}>You</span>
                )
              ) : (
                <ChevronRight aria-hidden className="size-4 text-fg-muted" />
              )}
            </>
          );
          const rowClass =
            "relative flex min-h-[60px] items-center gap-3 py-2.5 pr-3 lg:min-h-[52px]";
          const style = { paddingLeft: 16 + 28 * row.level };
          return (
            <li
              key={row.path.join("/")}
              className="border-t border-border-muted first:border-t-0"
            >
              {current ? (
                <div
                  aria-current="true"
                  className={cn(rowClass, "bg-control-hover")}
                  style={style}
                >
                  <Guides rows={rows} at={i} />
                  {inner}
                </div>
              ) : (
                <a
                  {...goTo(go, { member: row.id })}
                  className={cn(
                    rowClass,
                    "hover:bg-control-hover focus-visible:-outline-offset-2",
                  )}
                  style={style}
                >
                  <Guides rows={rows} at={i} />
                  {inner}
                </a>
              )}
            </li>
          );
        })}
        {index.officialLittlesOf(id).length === 0 && (
          <li className={muted} style={{ paddingLeft: startsLine ? 44 : 72 }}>
            No littles yet.
          </li>
        )}
        {others.map((l) => (
          <li key={l.bigId} className={muted}>
            Also {l.official ? "a" : "unofficially a"} little of{" "}
            {index.people.get(l.bigId)!.name} (
            {familyName(index.familyOf(l.bigId))}).
          </li>
        ))}
      </ul>
    </section>
  );
}

export function FamilyLines({
  index,
  scope,
  go,
}: {
  index: TreeIndex;
  scope: string;
  go: Go;
}) {
  const lines = index.linesOf(scope);
  const name = familyName(index.families.get(scope) ?? null);
  return (
    <>
      <ListBox
        label={scope === "none" ? "Lines in No family" : `Lines in the ${name}`}
        count={lines.length}
      >
        {lines.length === 0 && (
          <li className={muted}>
            {scope === "none"
              ? "No lines in No family yet."
              : `No lines in the ${name} yet.`}
          </li>
        )}
        {lines.map((line) => {
          const p = index.people.get(line.rootId)!;
          return (
            <li
              key={line.rootId}
              className="border-t border-border-muted first:border-t-0"
            >
              <a
                {...goTo(go, { member: line.rootId })}
                className="flex min-h-[60px] items-center gap-3 px-4 py-2 hover:bg-control-hover"
              >
                <MemberAvatar
                  initials={p.initials}
                  size={40}
                  photoUrl={p.photoUrl}
                />
                <span className="min-w-0">
                  <span className={cn("block", TYPE.itemTitle)}>
                    {lineName(p)}
                  </span>
                  <span className={cn("block text-fg-muted", TYPE.small)}>
                    Starts with {p.name}
                    {p.pnmClass && `, ${p.pnmClass}`} ·{" "}
                    {plural(line.memberIds.length, "member")}
                  </span>
                </span>
              </a>
            </li>
          );
        })}
      </ListBox>
      <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
        A line is a big, their littles, those littles&rsquo; littles, and so on.
      </p>
    </>
  );
}

export function Families({ index, go }: { index: TreeIndex; go: Go }) {
  const rows = [
    ...index.data.families,
    ...(index.linesOf("none").length ? [null] : []),
  ];
  return (
    <ListBox label="Families" count={rows.length}>
      {rows.length === 0 && <li className={muted}>No families yet.</li>}
      {rows.map((family) => {
        const scope = family?.id ?? "none";
        return (
          <li
            key={scope}
            className="border-t border-border-muted first:border-t-0"
          >
            <a
              {...goTo(go, { family: scope })}
              className="flex min-h-[60px] items-center gap-3 px-4 py-2 hover:bg-control-hover"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-avatar-bg text-fg-muted">
                <Network aria-hidden className="size-4" />
              </span>
              <span>
                <span className={cn("block", TYPE.itemTitle)}>
                  {familyName(family)}
                </span>
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {plural(index.linesOf(scope).length, "line")} ·{" "}
                  {plural(index.membersOf(scope).length, "member")}
                </span>
              </span>
            </a>
          </li>
        );
      })}
    </ListBox>
  );
}
