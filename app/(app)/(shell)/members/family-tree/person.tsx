"use client";

import { Network, Pencil, User, Users } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { FormerMemberAvatar, MemberAvatar } from "@/components/ui/avatar";
import { Button, buttonClass } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import {
  classLabel,
  familyName,
  lineName,
  NOT_IN_CHAPTER,
  type TreeIndex,
  type TreePerson,
} from "@/lib/family-tree";
import { plural } from "@/lib/counted-words";
import { cn } from "@/lib/utils";

// What HQ says about the chosen person: their card with View profile inside
// it, their bigs and littles, and their family.

export const box =
  "overflow-hidden rounded-md border border-border-default bg-canvas";
const factRow =
  "flex min-h-11 items-center gap-3 border-border-muted px-4 py-2 not-first:border-t [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-fg-muted";

/** Their photo or initials, or a person icon for a deleted account. */
export function TreeAvatar({
  person: p,
  size,
}: {
  person: TreePerson;
  size: 24 | 32 | 40;
}) {
  return p.gone?.deleted ? (
    <FormerMemberAvatar size={size} />
  ) : (
    <MemberAvatar initials={p.initials} size={size} photoUrl={p.photoUrl} />
  );
}

export function PersonCard({
  index,
  id,
  viewerId,
}: {
  index: TreeIndex;
  id: string;
  viewerId: string;
}) {
  const p = index.people.get(id)!;
  return (
    <section aria-label={p.name} className={cn(box, "p-3")}>
      <div className="flex items-center gap-3">
        <TreeAvatar person={p} size={40} />
        <div className="min-w-0">
          <p
            className={cn(
              TYPE.itemTitle,
              "break-words",
              p.gone && "text-fg-muted",
            )}
          >
            {p.name}
            {p.pronouns && (
              <span
                className={cn("ml-1 font-normal text-fg-muted", TYPE.small)}
              >
                {p.pronouns}
              </span>
            )}
            {id === viewerId && (
              <span className={cn("ml-1 text-link", TYPE.small)}>You</span>
            )}
          </p>
          <p className={cn("text-fg-muted", TYPE.small)}>
            {p.gone
              ? NOT_IN_CHAPTER
              : [p.status, classLabel(p)].filter(Boolean).join(" · ")}
          </p>
        </div>
      </div>
      {(!p.gone || p.gone.profile) && (
        <Link
          href={`/members/${id}`}
          className={buttonClass("default", "control", "mt-3 w-full")}
        >
          <User aria-hidden />
          View profile
        </Link>
      )}
    </section>
  );
}

export function BigsAndLittles({
  index,
  id,
}: {
  index: TreeIndex;
  id: string;
}) {
  const bigs = index.bigsOf(id);
  const littles = index.littlesOf(id);
  const rows = [
    {
      icon: <User aria-hidden />,
      label: bigs.length > 1 ? `${bigs.length} bigs` : "Big",
      none: "No big on record",
      people: bigs.map((l) => ({ id: l.bigId, official: l.official })),
    },
    {
      icon: <Users aria-hidden />,
      label: plural(littles.length, "little"),
      none: "No littles yet",
      people: littles.map((l) => ({ id: l.littleId, official: l.official })),
    },
  ];
  return (
    <ul aria-label="Bigs and littles" className={box}>
      {rows.map((r) => (
        <li key={r.none} className={factRow}>
          {r.icon}
          {r.people.length === 0 ? (
            <span className="text-fg-muted">{r.none}</span>
          ) : (
            <div className="min-w-0">
              <p className={cn("text-fg-muted", TYPE.small)}>{r.label}</p>
              {r.people.map((person) => (
                <p key={person.id} className="break-words">
                  {index.people.get(person.id)!.name}
                  {!person.official && (
                    <span className="text-fg-muted"> · Unofficial</span>
                  )}
                </p>
              ))}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

export function EditButtons({
  index,
  id,
  stacked,
  onEdit,
}: {
  index: TreeIndex;
  id: string;
  /** Invisible and one over the other, in the details panel. */
  stacked?: boolean;
  onEdit: (side: "bigs" | "littles") => void;
}) {
  return (
    <div className={cn("flex gap-2", stacked && "flex-col")}>
      {(["bigs", "littles"] as const).map((side) => (
        <Button
          key={side}
          variant={stacked ? "invisible" : "default"}
          className={stacked ? "w-full justify-start" : "min-w-0 flex-1"}
          onClick={() => onEdit(side)}
        >
          <Pencil aria-hidden />
          {side === "littles"
            ? "Edit littles"
            : index.primaryBig(id)
              ? "Edit bigs"
              : "Edit bigs and family"}
        </Button>
      ))}
    </div>
  );
}

/** "29 alumni, 7 actives, 2 PNMs", in this term's account types. */
function byStatus(index: TreeIndex, ids: string[]) {
  const counts = new Map<string, number>();
  for (const id of ids) {
    const status = index.people.get(id)!.status;
    if (status) counts.set(status, (counts.get(status) ?? 0) + 1);
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([status, n]) => {
      // "PNM" stays in capitals; "Active" reads as a word.
      const word = /^.[A-Z]/.test(status) ? status : status.toLowerCase();
      return plural(n, word, /(s|alumni)$/i.test(word) ? word : `${word}s`);
    })
    .join(", ");
}

/**
 * A family's facts, with the line someone is in. `familyId` is null for No
 * family. Only the line's when the tree has no families in it.
 */
export function FamilyFacts({
  index,
  rootId,
  familyId,
  onAllLines,
}: {
  index: TreeIndex;
  rootId: string;
  familyId: string | null;
  onAllLines: (scope: string) => void;
}) {
  const { linesOnly } = index.data;
  const family = familyId ? (index.families.get(familyId) ?? null) : null;
  const line = index.line(rootId);
  const root = index.people.get(rootId)!;
  const scope = familyId ?? "none";
  const lines = index.linesOf(scope);
  const members = index.membersOf(scope);
  const statuses = byStatus(index, members);
  const under = (text: string): ReactNode => (
    <span className={cn("block text-fg-muted", TYPE.small)}>{text}</span>
  );
  return (
    <section
      aria-label={linesOnly ? lineName(root) : familyName(family)}
      className={box}
    >
      {!linesOnly && (
        <h2
          className={cn(
            "border-b border-border-default bg-canvas-subtle px-4 py-3",
            TYPE.sectionTitle,
          )}
        >
          {familyName(family)}
        </h2>
      )}
      <ul>
        <li className={factRow}>
          <Network aria-hidden />
          <span>
            {lineName(root)}
            {under(
              [
                plural(index.count(line.memberIds), "member"),
                root.pnmClass && `started ${root.pnmClass}`,
                plural(line.generations, "generation"),
              ]
                .filter(Boolean)
                .join(" · "),
            )}
          </span>
        </li>
        {family ? (
          <>
            <li className={factRow}>
              <Users aria-hidden />
              <span>
                {plural(lines.length, "line")} ·{" "}
                {plural(index.count(members), "member")}
                {statuses && under(statuses)}
              </span>
            </li>
            <li className="border-t border-border-muted">
              <button
                type="button"
                onClick={() => onAllLines(scope)}
                className="flex min-h-11 w-full items-center px-4 py-2 text-left text-link focus-inside"
              >
                All lines in the {familyName(family)}
              </button>
            </li>
            <li className="border-t border-border-muted">
              <Link
                href={`/members/family-tree/everyone/${family.id}`}
                className="flex min-h-11 items-center gap-3 px-4 py-2 text-link focus-inside"
              >
                <Users aria-hidden className="size-4" />
                Everyone in the {familyName(family)}
              </Link>
            </li>
          </>
        ) : (
          !linesOnly && (
            <li className={cn(factRow, "text-fg-muted")}>
              Put this line in a family with Edit bigs and family, or in Manage
              families.
            </li>
          )
        )}
      </ul>
    </section>
  );
}
