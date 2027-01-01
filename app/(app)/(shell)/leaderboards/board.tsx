"use client";

import { ArrowDown, ArrowUp, Check, SlidersHorizontal } from "lucide-react";
import { format, parseISO } from "date-fns";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useMemo, useState, type ReactNode } from "react";
import { Page } from "@/app/(app)/_shell/page-frame";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button, buttonClass } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { DialogContent } from "@/components/ui/dialog";
import { fieldClass } from "@/components/ui/field";
import { FilterChip } from "@/components/ui/filter-chip";
import { Counter } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { TYPE } from "@/components/ui/type";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import {
  byName,
  groupByClass,
  ordinal,
  rankByCredit,
  rankByDone,
  type BoardMember,
  type TaskBoardMember,
  type ClassRow,
  type Ranked,
} from "@/lib/leaderboard";
import { cn } from "@/lib/utils";
import type { Kind } from "@/server/requirements";
import { amountFigure } from "../requirements/figures";

// A requirement's leaderboard: every member ranked by this term's credit, as a
// sortable table on tablet and desktop and a list in rank order on phones. The
// Filter button narrows it to one PNM class, or groups it by class. The term and
// requirement are in the address; the filters and sort are the page's own.

type SortBy = "member" | "class" | "credit" | "done";

/** A row of a requirement's board, or of a task's (which has a date, not credit). */
type Row = BoardMember & Partial<Pick<TaskBoardMember, "doneDay" | "doneOn">>;
type GroupSortBy = "class" | "members" | "average" | "total";

/** Which column's first press sorts downwards: most, newest, largest first. */
const FIRST_DOWN: Record<SortBy | GroupSortBy, boolean> = {
  member: false,
  class: true,
  credit: true,
  done: false,
  members: true,
  average: true,
  total: true,
};

export function Board({
  period,
  boards,
  tasks,
  firstId,
  firstTaskId,
  viewerId,
}: {
  period: ReactNode;
  boards: {
    id: string;
    name: string;
    kind: Kind;
    members: BoardMember[];
  }[];
  /** This term's tasks that get a board, soonest due first. */
  tasks: {
    id: string;
    title: string;
    dueOn: string;
    members: TaskBoardMember[];
  }[];
  /** The requirement the address asked for, or the first. */
  firstId: string;
  /** The task the address asked for, if any. */
  firstTaskId: string | null;
  viewerId: string | null;
}) {
  // Every board is here already, so a tab switches at once and keeps the
  // filters; the address follows it, for sharing.
  const [requirementId, setRequirementId] = useState(firstId);
  // A chosen task's board replaces the requirement's; the requirement stays
  // chosen underneath, so removing the task goes back to its tab.
  const [taskId, setTaskId] = useState(firstTaskId ?? "");
  const [pnmClass, setPnmClass] = useState("");
  const [grouped, setGrouped] = useState(false);
  const [sort, setSort] = useState<{ by: SortBy; down: boolean }>(
    firstTaskId ? { by: "done", down: false } : { by: "credit", down: true },
  );
  const [groupSort, setGroupSort] = useState<{
    by: GroupSortBy;
    down: boolean;
  }>({ by: "average", down: true });

  const {
    members: requirementMembers,
    kind,
    ...requirement
  } = boards.find((b) => b.id === requirementId)!;
  const task = tasks.find((t) => t.id === taskId);
  const members: Row[] = useMemo(
    () =>
      task
        ? task.members.map((m) => ({ ...m, credit: 0 }))
        : requirementMembers,
    [task, requirementMembers],
  );
  const figure = (credit: number) => amountFigure(kind, credit);
  const setUrl = (change: (params: URLSearchParams) => void) => {
    const url = new URL(window.location.href);
    change(url.searchParams);
    window.history.replaceState(null, "", url);
  };
  const chooseTask = (id: string) => {
    setTaskId(id);
    setGrouped(false);
    setSort({ by: "done", down: false });
    setUrl((p) => (id ? p.set("task", id) : p.delete("task")));
  };
  // Newest class first, as classes are read.
  const classes = useMemo(() => {
    const starts = new Map<string, string>();
    for (const m of members) {
      if (m.pnmClass) starts.set(m.pnmClass, m.classStart);
    }
    return [...starts]
      .sort((a, b) => b[1].localeCompare(a[1]) || a[0].localeCompare(b[0]))
      .map(([name]) => name);
  }, [members]);

  const shown = useMemo(
    () => (pnmClass ? members.filter((m) => m.pnmClass === pnmClass) : members),
    [members, pnmClass],
  );
  // Rank order: most credit first, then by name, so ties and those with
  // none list in name order.
  const ranked = useMemo(
    () =>
      task
        ? rankByDone(shown).sort(
            (a, b) => compareDone(a, b, false) || byName(a, b),
          )
        : rankByCredit(shown).sort(
            (a, b) => b.credit - a.credit || byName(a, b),
          ),
    [shown, task],
  );
  const sorted = useMemo(
    () => [...ranked].sort(compareBy(sort)),
    [ranked, sort],
  );
  const groups = useMemo(() => {
    const rows = groupByClass(members).map((g) => ({
      ...g,
      credit: g.average,
    }));
    return rankByCredit(rows).sort(compareGroups(groupSort));
  }, [members, groupSort]);

  const anyCredit = members.some((m) => m.credit > 0);
  const mine = ranked.find((m) => m.memberId === viewerId);
  const filters =
    Number(Boolean(task)) + Number(Boolean(pnmClass)) + Number(grouped);
  const count = grouped ? groups.length : shown.length;
  const clear = () => {
    if (task) chooseTask("");
    setPnmClass("");
    setGrouped(false);
  };

  const openClass = (name: string) => {
    setPnmClass(name);
    setGrouped(false);
  };

  const panel = (
    <FilterBody
      tasks={tasks}
      taskId={taskId}
      onTask={chooseTask}
      classes={classes}
      pnmClass={pnmClass}
      onClass={setPnmClass}
      grouped={grouped}
      onGrouped={setGrouped}
    />
  );
  const label = (
    <>
      <SlidersHorizontal aria-hidden />
      Filter
      {filters > 0 && <Counter>{filters}</Counter>}
    </>
  );

  const filter = (
    <>
      {/* Tablet and desktop: the popover under the button. */}
      <Popover>
        <PopoverTrigger
          className={buttonClass("default", "small", "max-md:hidden")}
        >
          {label}
        </PopoverTrigger>
        <PopoverContent
          align="end"
          aria-label="Filter the leaderboard"
          // The class list opens on focus, so opening the panel mustn't focus it.
          onOpenAutoFocus={(e) => e.preventDefault()}
          className={cn("w-[360px] max-w-[calc(100vw-32px)]", TYPE.body)}
        >
          {panel}
          <button
            type="button"
            onClick={clear}
            className="relative mt-4 text-link before:absolute before:-inset-x-2 before:-inset-y-3 before:content-['']"
          >
            Clear all
          </button>
        </PopoverContent>
      </Popover>
      {/* Phones: a sheet. */}
      <DialogPrimitive.Root>
        <DialogPrimitive.Trigger
          className={buttonClass("default", "small", "md:hidden")}
        >
          {label}
        </DialogPrimitive.Trigger>
        <DialogContent
          title="Filter the leaderboard"
          // Each choice applies at once, so there's nothing to discard.
          changed={false}
          footer={
            <div className="flex items-center gap-2">
              <Button variant="invisible" className="w-auto!" onClick={clear}>
                Clear all
              </Button>
              <DialogPrimitive.Close
                className={buttonClass("primary", "control", "flex-1")}
              >
                Show {count}{" "}
                {grouped
                  ? count === 1
                    ? "class"
                    : "classes"
                  : count === 1
                    ? "member"
                    : "members"}
              </DialogPrimitive.Close>
            </div>
          }
        >
          {panel}
        </DialogContent>
      </DialogPrimitive.Root>
    </>
  );

  return (
    <Page
      title="Leaderboards"
      width="list"
      period={period}
      tabs={
        <UnderlineTabs
          label="Requirements"
          tabs={boards.map((b) => ({ value: b.id, label: b.name }))}
          value={task ? "" : requirementId}
          onChange={(id) => {
            setRequirementId(id);
            setTaskId("");
            setUrl((p) => {
              p.set("requirement", id);
              p.delete("task");
            });
          }}
          // Pinned under the app bar on phones and tablets, so changing board
          // never means scrolling back up. A short window has no pinned app bar.
          className="sticky top-14 z-10 border-b border-border-default bg-canvas max-md:-mx-4 max-md:px-4 lg:relative lg:top-auto lg:z-auto [@media(max-height:499px)]:top-0"
        />
      }
    >
      {/* What's focused by keyboard stops below the pinned tabs. */}
      <div className="max-lg:**:scroll-mt-12">
        {filters > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-3">
            {task && (
              <FilterChip
                name="Task"
                value={task.title}
                onRemove={() => chooseTask("")}
              />
            )}
            {pnmClass && (
              <FilterChip
                name="PNM class"
                value={pnmClass}
                onRemove={() => setPnmClass("")}
              />
            )}
            {grouped && (
              <FilterChip
                name="Grouped by"
                value="PNM class"
                onRemove={() => setGrouped(false)}
              />
            )}
            <button type="button" onClick={clear} className="text-link">
              Clear filters
            </button>
          </div>
        )}

        <section
          aria-label={task ? task.title : requirement.name}
          className="mt-4 overflow-hidden rounded-md border border-border-default bg-canvas"
        >
          <div className="flex min-h-12 flex-wrap items-center gap-x-2 border-b border-border-default bg-canvas-subtle px-4 py-2">
            <div className="ml-auto flex items-center gap-2">
              <span className={cn("text-fg-muted", TYPE.small)}>
                {grouped
                  ? `${count} PNM ${count === 1 ? "class" : "classes"}`
                  : mine
                    ? `You're ${ordinal(mine.rank)} of ${shown.length}`
                    : `${shown.length} ${shown.length === 1 ? "member" : "members"}`}
              </span>
              {filter}
            </div>
          </div>
          {!task && !anyCredit ? (
            <p className="px-4 py-3 text-fg-muted">
              No {requirement.name} credit yet this term.
            </p>
          ) : grouped ? (
            <GroupedRows
              rows={groups}
              sort={groupSort}
              onSort={(by) => setGroupSort(next(groupSort, by))}
              figure={figure}
              onOpen={openClass}
            />
          ) : (
            <MemberRows
              rows={sorted}
              ranked={ranked}
              sort={sort}
              onSort={(by) => setSort(next(sort, by))}
              byDate={Boolean(task)}
              figure={figure}
              viewerId={viewerId}
            />
          )}
        </section>
      </div>
    </Page>
  );
}

/** A sort after pressing a header: the same column reverses, another starts its way. */
function next<K extends SortBy | GroupSortBy>(
  sort: { by: K; down: boolean },
  by: K,
): { by: K; down: boolean } {
  return sort.by === by
    ? { by, down: !sort.down }
    : { by, down: FIRST_DOWN[by] };
}

/** Rows with no class always come last, whichever way the class column sorts. */
function compareBy({ by, down }: { by: SortBy; down: boolean }) {
  const dir = down ? -1 : 1;
  return (a: Ranked<Row>, b: Ranked<Row>) => {
    if (by === "class" && !a.classStart !== !b.classStart) {
      return a.classStart ? -1 : 1;
    }
    if (by === "done") {
      return compareDone(a, b, down) || byName(a, b);
    }
    const order =
      by === "member"
        ? a.name.localeCompare(b.name)
        : by === "class"
          ? a.classStart.localeCompare(b.classStart)
          : a.credit - b.credit;
    return order * dir || byName(a, b);
  };
}

/** Earliest day first, or latest when `down`; members who haven't done it come last either way. */
function compareDone(
  a: { doneDay?: string | null },
  b: { doneDay?: string | null },
  down: boolean,
) {
  if (!a.doneDay || !b.doneDay) return Number(!a.doneDay) - Number(!b.doneDay);
  return a.doneDay.localeCompare(b.doneDay) * (down ? -1 : 1);
}

function compareGroups({ by, down }: { by: GroupSortBy; down: boolean }) {
  const dir = down ? -1 : 1;
  type Row = Ranked<ClassRow & { credit: number }>;
  return (a: Row, b: Row) => {
    if (by === "class" && !a.classStart !== !b.classStart) {
      return a.classStart ? -1 : 1;
    }
    const order =
      by === "class"
        ? a.classStart.localeCompare(b.classStart)
        : by === "members"
          ? a.members - b.members
          : by === "average"
            ? a.average - b.average
            : a.total - b.total;
    return order * dir || (a.pnmClass ?? "").localeCompare(b.pnmClass ?? "");
  };
}

function Header({
  label,
  sortKey,
  sort,
  onSort,
  right = false,
}: {
  label: string;
  sortKey?: string;
  sort?: { by: string; down: boolean };
  onSort?: (by: never) => void;
  right?: boolean;
}) {
  const on = sort && sortKey === sort.by;
  return (
    <th
      scope="col"
      aria-sort={on ? (sort.down ? "descending" : "ascending") : undefined}
      className={cn(
        "h-9 px-4 font-semibold whitespace-nowrap text-fg-muted",
        TYPE.label,
        right ? "text-right" : "text-left",
      )}
    >
      {sortKey && onSort ? (
        <button
          type="button"
          onClick={() => onSort(sortKey as never)}
          className={cn(
            "inline-flex items-center gap-1 hover:text-fg-default",
            on && "text-fg-default",
          )}
        >
          {label}
          {on &&
            (sort.down ? (
              <ArrowDown aria-hidden className="size-3" />
            ) : (
              <ArrowUp aria-hidden className="size-3" />
            ))}
        </button>
      ) : (
        label
      )}
    </th>
  );
}

function Credit({ children, none }: { children: ReactNode; none: boolean }) {
  return (
    <span
      className={cn("tabular-nums", none ? "text-fg-muted" : "font-semibold")}
    >
      {children}
    </span>
  );
}

function MemberRows({
  rows,
  ranked,
  sort,
  onSort,
  byDate,
  figure,
  viewerId,
}: {
  rows: Ranked<Row>[];
  /** In rank order, which is how phones list them. */
  ranked: Ranked<Row>[];
  sort: { by: SortBy; down: boolean };
  onSort: (by: SortBy) => void;
  /** A task's board: the last column is when each did it, not credit. */
  byDate: boolean;
  figure: (credit: number) => string;
  viewerId: string | null;
}) {
  const last = (m: Row) =>
    byDate ? (
      <span className={cn("tabular-nums", !m.doneOn && "text-fg-muted")}>
        {m.doneOn ?? "Not yet"}
      </span>
    ) : (
      <Credit none={m.credit === 0}>{figure(m.credit)}</Credit>
    );
  return (
    <>
      <ul className="md:hidden">
        {ranked.map((m) => (
          <li
            key={m.memberId}
            className="flex min-h-14 items-center gap-3 border-t border-border-muted px-4 py-2 first:border-0"
          >
            <span className="w-8 shrink-0 text-right font-semibold text-fg-muted tabular-nums">
              {m.rank}
            </span>
            <MemberAvatar
              initials={m.initials}
              photoUrl={m.photoUrl}
              size={32}
            />
            <span className="min-w-0 flex-1">
              <span className={cn("block truncate", TYPE.itemTitle)}>
                {m.name}
                {m.memberId === viewerId && <You />}
              </span>
              {m.pnmClass && (
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {m.pnmClass}
                </span>
              )}
            </span>
            {last(m)}
          </li>
        ))}
      </ul>
      <div className="overflow-x-auto max-md:hidden">
        <table className="w-full border-collapse">
          <thead className="bg-canvas-subtle">
            <tr className="border-b border-border-default">
              <Header label="Rank" right />
              <Header
                label="Member"
                sortKey="member"
                sort={sort}
                onSort={onSort}
              />
              <Header
                label="PNM class"
                sortKey="class"
                sort={sort}
                onSort={onSort}
              />
              <Header
                label={byDate ? "Done on" : "Credit"}
                sortKey={byDate ? "done" : "credit"}
                sort={sort}
                onSort={onSort}
                right
              />
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr
                key={m.memberId}
                className="h-11 border-b border-border-muted last:border-b-0"
              >
                <td className="w-16 px-4 py-2 text-right font-semibold text-fg-muted tabular-nums">
                  {m.rank}
                </td>
                <td className="px-4 py-2">
                  <span className="flex items-center gap-2">
                    <MemberAvatar
                      initials={m.initials}
                      photoUrl={m.photoUrl}
                      size={24}
                    />
                    <span className="min-w-0">{m.name}</span>
                    {m.memberId === viewerId && <You />}
                  </span>
                </td>
                <td className="px-4 py-2 whitespace-nowrap">{m.pnmClass}</td>
                <td className="px-4 py-2 text-right whitespace-nowrap">
                  {last(m)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function GroupedRows({
  rows,
  sort,
  onSort,
  figure,
  onOpen,
}: {
  rows: Ranked<ClassRow>[];
  sort: { by: GroupSortBy; down: boolean };
  onSort: (by: GroupSortBy) => void;
  figure: (credit: number) => string;
  onOpen: (pnmClass: string) => void;
}) {
  const name = (g: ClassRow) =>
    g.pnmClass ? `${g.pnmClass} PNM class` : "No PNM class";
  // A class with a name opens its list; the members with none can't be filtered to.
  const open = (g: ClassRow, text: string) =>
    g.pnmClass ? (
      <button
        type="button"
        onClick={() => onOpen(g.pnmClass!)}
        className="text-left after:absolute after:inset-0"
      >
        {text}
      </button>
    ) : (
      text
    );
  return (
    <>
      <ul className="md:hidden">
        {rows.map((g) => (
          <li
            key={g.pnmClass ?? ""}
            className="relative flex min-h-14 items-center gap-3 border-t border-border-muted px-4 py-2 first:border-0"
          >
            <span className="w-8 shrink-0 text-right font-semibold text-fg-muted tabular-nums">
              {g.rank}
            </span>
            <span className="min-w-0 flex-1">
              <span className={cn("block", TYPE.itemTitle)}>
                {open(g, name(g))}
              </span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                Average {figure(g.average)} · {g.members}{" "}
                {g.members === 1 ? "member" : "members"}
              </span>
            </span>
            <Credit none={g.total === 0}>{figure(g.total)}</Credit>
          </li>
        ))}
      </ul>
      <div className="overflow-x-auto max-md:hidden">
        <table className="w-full border-collapse">
          <thead className="bg-canvas-subtle">
            <tr className="border-b border-border-default">
              <Header label="Rank" right />
              <Header
                label="PNM class"
                sortKey="class"
                sort={sort}
                onSort={onSort}
              />
              <Header
                label="Members"
                sortKey="members"
                sort={sort}
                onSort={onSort}
                right
              />
              <Header
                label="Average"
                sortKey="average"
                sort={sort}
                onSort={onSort}
                right
              />
              <Header
                label="Total"
                sortKey="total"
                sort={sort}
                onSort={onSort}
                right
              />
            </tr>
          </thead>
          <tbody>
            {rows.map((g) => (
              <tr
                key={g.pnmClass ?? ""}
                className="relative h-11 border-b border-border-muted last:border-b-0 hover:bg-control-hover"
              >
                <td className="w-16 px-4 py-2 text-right font-semibold text-fg-muted tabular-nums">
                  {g.rank}
                </td>
                <td className="px-4 py-2 whitespace-nowrap">
                  {open(g, name(g))}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {g.members}
                </td>
                <td className="px-4 py-2 text-right whitespace-nowrap tabular-nums">
                  {figure(g.average)}
                </td>
                <td className="px-4 py-2 text-right whitespace-nowrap">
                  <Credit none={g.total === 0}>{figure(g.total)}</Credit>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** The accent "You" after the member's own name. */
function You() {
  return <span className="ml-2 font-semibold text-link">You</span>;
}

function FilterBody({
  tasks,
  taskId,
  onTask,
  classes,
  pnmClass,
  onClass,
  grouped,
  onGrouped,
}: {
  tasks: { id: string; title: string; dueOn: string }[];
  taskId: string;
  onTask: (value: string) => void;
  classes: string[];
  pnmClass: string;
  onClass: (value: string) => void;
  grouped: boolean;
  onGrouped: (grouped: boolean) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div>
        <label htmlFor="leaderboard-task" className="mb-1 block font-semibold">
          Task
        </label>
        <FilterCombobox
          id="leaderboard-task"
          none="No task"
          listLabel="Tasks"
          noMatch="No task matches."
          options={tasks.map((t) => ({
            value: t.id,
            label: t.title,
            detail: `Due ${format(parseISO(t.dueOn), "MMM d")}`,
          }))}
          value={taskId}
          onChange={onTask}
        />
      </div>
      <div>
        <label htmlFor="leaderboard-class" className="mb-1 block font-semibold">
          PNM class
        </label>
        <FilterCombobox
          id="leaderboard-class"
          none="Any PNM class"
          listLabel="PNM classes"
          noMatch="No class matches."
          options={classes.map((c) => ({ value: c, label: c }))}
          value={pnmClass}
          onChange={onClass}
          disabled={grouped}
        />
        {grouped && (
          <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
            Grouped by PNM class shows every class.
          </p>
        )}
      </div>
      <CheckboxRow
        checked={grouped}
        onCheckedChange={onGrouped}
        disabled={Boolean(taskId)}
        detail={
          taskId
            ? "Grouping compares requirement credit, not tasks."
            : "One row per class, ranked by its members' average."
        }
      >
        Group by PNM class
      </CheckboxRow>
    </div>
  );
}

/**
 * A text field that searches its options as you type and opens them under
 * itself, written to the WAI-ARIA combobox pattern. The "none" option clears it.
 */
function FilterCombobox({
  id,
  none,
  listLabel,
  noMatch,
  options,
  value,
  onChange,
  disabled = false,
}: {
  id: string;
  none: string;
  listLabel: string;
  noMatch: string;
  options: { value: string; label: string; detail?: string }[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  // The search typed while the list is open; null while it's closed.
  const [text, setText] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const needle = (text ?? "").trim().toLocaleLowerCase();
  const matches = [
    ...(needle ? [] : [{ value: "", label: none, detail: undefined }]),
    ...options.filter((o) => o.label.toLocaleLowerCase().includes(needle)),
  ];
  const pick = (picked: string) => {
    onChange(picked);
    setText(null);
  };
  return (
    <div>
      <input
        id={id}
        role="combobox"
        aria-expanded={text !== null}
        aria-controls={`${id}-options`}
        aria-autocomplete="list"
        aria-activedescendant={
          text !== null && matches[active] ? `${id}-${active}` : undefined
        }
        autoComplete="off"
        disabled={disabled}
        placeholder={none}
        value={text ?? options.find((o) => o.value === value)?.label ?? ""}
        onFocus={() => setText("")}
        onClick={() => setText((t) => t ?? "")}
        onBlur={() => setText(null)}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            if (text === null) setText("");
            else setActive((a) => Math.min(a + 1, matches.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Enter" && text !== null && matches[active]) {
            e.preventDefault();
            pick(matches[active].value);
          }
        }}
        className={cn(fieldClass(), "disabled:opacity-50")}
      />
      {text !== null && (
        <ul
          id={`${id}-options`}
          role="listbox"
          // A list that scrolls is a Tab stop of its own, and this one closes
          // when its field loses focus, which would leave focus nowhere.
          tabIndex={-1}
          aria-label={listLabel}
          className="mt-1 max-h-48 overflow-auto rounded-md border border-border-default bg-canvas p-1"
        >
          {matches.map((c, i) => (
            <li
              key={c.value}
              id={`${id}-${i}`}
              role="option"
              aria-selected={c.value === value}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(c.value);
              }}
              className={cn(
                "flex cursor-default items-center gap-2 rounded-md py-2 pr-3 pl-3 hover:bg-control-hover",
                i === active && "bg-control-hover",
              )}
            >
              <span className="min-w-0 flex-1">
                {c.label}
                {c.detail && (
                  <span className={cn("block text-fg-muted", TYPE.small)}>
                    {c.detail}
                  </span>
                )}
              </span>
              {c.value === value && <Check aria-hidden className="size-4" />}
            </li>
          ))}
          {matches.length === 0 && (
            <li className="px-3 py-2 text-fg-muted">{noMatch}</li>
          )}
        </ul>
      )}
    </div>
  );
}
