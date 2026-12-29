import { Briefcase, ChevronRight, Users } from "lucide-react";
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { Counter, StatusLabel } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { namesLine } from "@/lib/names-line";
import { cn } from "@/lib/utils";
import type { GroupRow } from "@/server/groups";
import type { MemberName } from "@/server/members/name";

// Groups and positions drawn as a tree: the executive board, the groups each of
// its positions leads, and the positions in those, then the groups nobody
// leads. Nothing opens or closes, so it's nested lists of links, and every row
// is on the page for the browser's own find.

type Position = GroupRow["positions"][number];
type Names = Map<string, MemberName>;

/** A row's indent: 16px, then 24px for each level. */
const indent = (level: number) => 16 + 24 * level;

export function GroupTree({
  groups,
  names,
}: {
  groups: GroupRow[];
  names: Names;
}) {
  const board = groups.find((g) => g.isExecutiveBoard);
  const boardIds = new Set(board?.positions.map((p) => p.id));
  const others = groups.filter((g) => g !== board);
  const led = (positionId: string) =>
    others.filter((g) => g.ledBy === positionId);
  const unled = others.filter((g) => !g.ledBy || !boardIds.has(g.ledBy));

  return (
    <div className="flex flex-col gap-6">
      {board && (
        <section className={BOX}>
          <h2 className="border-b border-border-default bg-canvas-subtle">
            <Link
              href={`/groups/${board.id}`}
              prefetch={false}
              className="flex min-h-12 items-center gap-2 px-4 py-3 focus-inside hover:bg-control-hover"
            >
              <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                <span className={TYPE.sectionTitle}>{board.name}</span>
                <StatusLabel>Executive board</StatusLabel>
              </span>
              <Chevron />
            </Link>
          </h2>
          <ul>
            {board.positions.length === 0 && (
              <li>
                <NoPositions level={0} />
              </li>
            )}
            {board.positions.map((p) => {
              const leads = led(p.id);
              return (
                <li
                  key={p.id}
                  className="border-t border-border-muted first:border-0"
                >
                  <PositionRow
                    group={board}
                    position={p}
                    names={names}
                    level={0}
                    parent={leads.length > 0}
                  />
                  {leads.length > 0 && (
                    <ul aria-label={`Groups ${p.name} leads`}>
                      {leads.map((g, i) => (
                        <Branch
                          key={g.id}
                          level={1}
                          last={i === leads.length - 1}
                        >
                          <Group
                            group={g}
                            names={names}
                            level={1}
                            second={`led by ${p.name}`}
                          />
                        </Branch>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {unled.length > 0 && (
        <section className={BOX}>
          <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
            <h2 className={TYPE.sectionTitle}>
              {board ? "Groups nobody leads" : "Groups"}
            </h2>
            <Counter>{unled.length}</Counter>
          </div>
          {board && others.every((g) => !g.ledBy) && (
            <p className={cn("px-4 pt-3 text-fg-muted", TYPE.small)}>
              To show who leads a group, open it, choose Edit group, then Led
              by.
            </p>
          )}
          <ul>
            {unled.map((g) => (
              <li
                key={g.id}
                className="border-t border-border-muted first:border-0"
              >
                <Group group={g} names={names} level={0} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

const BOX =
  "@container overflow-hidden rounded-md border border-border-default bg-canvas";

/** A group's row, and its positions under it. */
function Group({
  group,
  names,
  level,
  second,
}: {
  group: GroupRow;
  names: Names;
  level: number;
  /** "led by VP Service". */
  second?: string;
}) {
  return (
    <>
      <Row
        href={`/groups/${group.id}`}
        icon={Users}
        name={group.name}
        title
        second={second}
        level={level}
        parent
      />
      <ul aria-label={`Positions in ${group.name}`}>
        {group.positions.length === 0 ? (
          <Branch level={level + 1} last>
            <NoPositions level={level + 1} />
          </Branch>
        ) : (
          group.positions.map((p, i) => (
            <Branch
              key={p.id}
              level={level + 1}
              last={i === group.positions.length - 1}
            >
              <PositionRow
                group={group}
                position={p}
                names={names}
                level={level + 1}
              />
            </Branch>
          ))
        )}
      </ul>
    </>
  );
}

function PositionRow({
  group,
  position,
  names,
  level,
  parent,
}: {
  group: GroupRow;
  position: Position;
  names: Names;
  level: number;
  parent?: boolean;
}) {
  const holders = position.holderIds
    .flatMap((id) => names.get(id) ?? [])
    .sort(
      (a, b) =>
        a.firstName.localeCompare(b.firstName) || a.name.localeCompare(b.name),
    )
    .map((m) => m.name);
  return (
    <Row
      href={`/groups/${group.id}/positions/${position.id}`}
      icon={Briefcase}
      name={position.name}
      second={namesLine(holders) || "No one this term"}
      level={level}
      parent={parent}
    />
  );
}

/**
 * A row under another, with the lines that tie it there: down from the middle
 * of the parent's icon, with an arm to its own.
 */
function Branch({
  level,
  last,
  children,
}: {
  level: number;
  last: boolean;
  children: ReactNode;
}) {
  const left = indent(level - 1) + 8;
  return (
    <li className={cn("relative", MID)}>
      <span
        aria-hidden
        style={{ left }}
        className={cn(
          "pointer-events-none absolute top-0 w-px bg-border-default",
          last ? "h-(--mid)" : "bottom-0",
        )}
      />
      <span
        aria-hidden
        style={{ left }}
        className="pointer-events-none absolute top-(--mid) h-px w-3 bg-border-default"
      />
      {children}
    </li>
  );
}

/** The middle of a row's first line, from the row's top. */
const MID = "[--mid:1.125rem] md:[--mid:1.375rem] lg:[--mid:1.25rem]";

const ROW =
  "flex min-h-11 items-start gap-2 py-3 pr-4 md:min-h-11 lg:min-h-10 lg:py-2.5";

function Row({
  href,
  icon: Icon,
  name,
  title,
  second,
  level,
  parent,
}: {
  href: string;
  icon: typeof Users;
  name: string;
  /** A group's name is in item title type. */
  title?: boolean;
  second?: string;
  level: number;
  /** Has rows under it, which its line reaches down to. */
  parent?: boolean;
}) {
  return (
    <Link
      href={href}
      prefetch={false}
      style={
        {
          "--indent": `${indent(level)}px`,
          paddingLeft: indent(level),
        } as CSSProperties
      }
      className={cn(
        ROW,
        MID,
        "relative focus-inside hover:bg-control-hover",
        second && "max-md:min-h-14 max-md:py-2",
        second ? "" : "max-md:[--mid:1.375rem]",
      )}
    >
      {parent && (
        <span
          aria-hidden
          style={{ left: indent(level) + 8 }}
          className="pointer-events-none absolute top-[calc(var(--mid)+0.625rem)] bottom-0 w-px bg-border-default"
        />
      )}
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-muted" />
      <span className="flex min-w-0 flex-1 flex-col md:flex-row">
        {/* From tablet width the second part starts at the middle of the box,
            on every row, whatever its level. */}
        <span className="min-w-0 break-words md:w-[calc(50cqw-var(--indent)-1.5rem)] md:shrink-0 md:pr-2">
          <span className={title ? TYPE.itemTitle : undefined}>{name}</span>
          {second && <span className="sr-only">,</span>}
        </span>{" "}
        {second && (
          <span
            className={cn(
              "block min-w-0 break-words text-fg-muted first-letter:uppercase md:flex-1",
              TYPE.small,
            )}
          >
            {second}
          </span>
        )}
      </span>
      <Chevron />
    </Link>
  );
}

function NoPositions({ level }: { level: number }) {
  return (
    <p
      style={{ paddingLeft: indent(level) }}
      className="flex min-h-11 items-center py-2 pr-4 text-fg-muted lg:min-h-10"
    >
      No positions yet.
    </p>
  );
}

const Chevron = () => (
  <ChevronRight aria-hidden className="size-4 shrink-0 text-fg-muted" />
);
