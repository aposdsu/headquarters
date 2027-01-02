"use client";

import {
  ChevronRight,
  CircleCheck,
  FileText,
  ListChecks,
  Zap,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { DetailsPanel, PanelLink } from "@/components/ui/details-panel";
import { withUndo } from "@/components/ui/undo";
import { Checkbox } from "@/components/ui/checkbox";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { useAddressTab } from "@/lib/use-address-tab";
import { cn, within15s, couldnt } from "@/lib/utils";
import type { TaskState } from "@/server/tasks";
import { tick, untick } from "./actions";
import { ANSWERS_LABEL, STATE_LABEL } from "./state-label";
import { CLOSED } from "./words";

// The Tasks section of Requirements: To do, Done and Closed, each a box of
// task rows. A row's checkbox ticks the task off at once, with Undo; the rest
// of the row opens the task: its page on phones, and on tablet and desktop the
// details panel beside the list. The dues task ticks itself off, and a
// hand-over and a form are done on their own page, so none of them has a
// checkbox.

export type TaskRowView = {
  id: string;
  title: string;
  /** "Due Fri, Mar 19". */
  meta: string;
  state: TaskState;
  /** Ticks itself off, so its row has no checkbox. */
  auto?: boolean;
  /** A position's hand-over, done on its page, so its row has no checkbox. */
  handOver?: boolean;
  /** Done by a form, so its row has no checkbox. */
  form?: boolean;
  /** Where the form's answers stand once they're sent. */
  answers?: "submitted" | "sent-back";
  /** Where the row goes when that isn't the task's own page. */
  href?: string;
};

type TabValue = "todo" | "done" | "closed";

const EMPTY: Record<TabValue, string> = {
  todo: "No tasks.",
  done: "No completed tasks this term.",
  closed: "No closed tasks.",
};

function what(done: boolean) {
  return done ? "mark the task done" : "mark the task not done";
}

/** Where Tasks is, and the same with one task open in the panel. */
const LIST = "/tasks";
const TABS = ["todo", "done", "closed"] as const;
const listOf = (tab: TabValue) =>
  tab === "todo" ? LIST : `${LIST}?tab=${tab}`;
const openIn = (id: string, tab: TabValue = "todo") =>
  `${LIST}?task=${id}${tab === "todo" ? "" : `&tab=${tab}`}`;

/** Opens in the panel: a row that goes to the task's own page. */
const panelRows = (rows: TaskRowView[]) => rows.filter((t) => !t.href);

export function TaskTabs({
  tasks,
  panel,
}: {
  tasks: Record<TabValue, TaskRowView[]>;
  /** The task open in the panel, from the address. */
  panel?: { id: string; title: string; body: ReactNode } | null;
}) {
  // With no tab in the address, a shared link opens the tab its task is in.
  const [tab, setTab] = useAddressTab(
    TABS,
    "todo",
    TABS.find((t) => panel && tasks[t].some((r) => r.id === panel.id)) ??
      "todo",
  );
  const rows = panelRows(tasks[tab]);
  const at = panel ? rows.findIndex((r) => r.id === panel.id) : -1;
  return (
    <>
      <UnderlineTabs
        label="Tasks"
        tabs={[
          { value: "todo", label: "To do", count: tasks.todo.length },
          { value: "done", label: "Done", count: tasks.done.length },
          { value: "closed", label: "Closed", count: tasks.closed.length },
        ]}
        value={tab}
        onChange={setTab}
        className="mb-4 border-b border-border-default"
      />
      <ul className="overflow-hidden rounded-md border border-border-default bg-canvas">
        <TaskItems
          rows={tasks[tab]}
          empty={EMPTY[tab]}
          openId={panel?.id}
          inPanel
        />
      </ul>
      {panel && (
        <DetailsPanel
          row={panel.id}
          title={panel.title}
          fullPage={`/tasks/${panel.id}`}
          position={at < 0 ? "" : `${at + 1} of ${rows.length}`}
          previous={at > 0 ? openIn(rows[at - 1]!.id, tab) : null}
          next={
            at >= 0 && at < rows.length - 1
              ? openIn(rows[at + 1]!.id, tab)
              : null
          }
          close={listOf(tab)}
        >
          {panel.body}
        </DetailsPanel>
      )}
    </>
  );
}

/**
 * A list's task rows, or its one empty row. A row's checkbox ticks the task
 * off or reopens it.
 */
export function TaskItems({
  rows,
  empty = EMPTY.todo,
  halfWidth,
  openId,
  inPanel,
}: {
  rows: TaskRowView[];
  empty?: string;
  /** In one of two columns, where a tablet's is as narrow as a phone. */
  halfWidth?: boolean;
  /** The task open in the details panel. */
  openId?: string;
  /** Rows open in the details panel on tablet and desktop. */
  inPanel?: boolean;
}) {
  // A tick shows at once; the page's fresh lists replace it once it's saved.
  const [ticked, setTicked] = useState<Record<string, boolean>>({});

  async function change(task: TaskRowView, done: boolean, undo = false) {
    setTicked((t) => ({ ...t, [task.id]: done }));
    try {
      const result = await within15s((done ? tick : untick)({ id: task.id }));
      if (!result.ok) {
        toast.error(
          result.error === "closed" ? CLOSED : couldnt(what(done), null),
        );
      } else if (done && !undo) {
        toast.success(
          "Marked done.",
          withUndo(() => void change(task, false, true)),
        );
      }
    } catch (error) {
      toast.error(couldnt(what(done), error));
    }
    setTicked((t) => {
      const rest = { ...t };
      delete rest[task.id];
      return rest;
    });
  }

  if (rows.length === 0) {
    return (
      <li className="flex min-h-11 items-center px-4 py-3 text-fg-muted">
        {empty}
      </li>
    );
  }
  return rows.map((t) => (
    <TaskRow
      key={t.id}
      task={t}
      href={t.href}
      panelHref={inPanel && !t.href ? openIn(t.id) : undefined}
      open={t.id === openId}
      halfWidth={halfWidth}
      lead={
        t.auto ? (
          <AutoLead done={t.state === "done"} />
        ) : t.handOver ? (
          <PageLead icon={ListChecks} done={t.state === "done"} />
        ) : t.form ? (
          <PageLead icon={FileText} done={t.state === "done"} />
        ) : (
          <Checkbox
            label={t.title}
            checked={ticked[t.id] ?? t.state === "done"}
            onCheckedChange={(done) => void change(t, done)}
            disabled={t.state === "closed"}
          />
        )
      }
    />
  ));
}

/** A task done automatically: its mark, or a check once it's done. */
function AutoLead({ done }: { done: boolean }) {
  return done ? (
    <CircleCheck role="img" aria-label="Done" className="size-4 text-done-fg" />
  ) : (
    <Zap
      role="img"
      aria-label="Done automatically"
      className="size-4 text-fg-muted"
    />
  );
}

/**
 * A hand-over or a form, done on its page: its mark, or a check once it's
 * done. It's decorative, since the rest of the row says where it stands.
 */
function PageLead({ icon: Icon, done }: { icon: LucideIcon; done: boolean }) {
  return done ? (
    <CircleCheck aria-hidden className="size-4 text-done-fg" />
  ) : (
    <Icon aria-hidden className="size-4 text-fg-muted" />
  );
}

/** One task row: its lead, then a link to the task with the title, metadata and status. */
export function TaskRow({
  task,
  lead,
  href = `/tasks/${task.id}`,
  panelHref,
  open,
  halfWidth,
}: {
  task: TaskRowView;
  lead: React.ReactNode;
  href?: string;
  /** Tasks' address with this task open in the details panel. */
  panelHref?: string;
  /** Its details panel is open. */
  open?: boolean;
  /** In one of two columns, where a tablet's is as narrow as a phone. */
  halfWidth?: boolean;
}) {
  const label =
    task.answers && task.state !== "done" && task.state !== "closed"
      ? ANSWERS_LABEL[task.answers]
      : STATE_LABEL[task.state];
  const leadBox = (
    <span className="flex h-11 w-5 shrink-0 items-center justify-center lg:h-12">
      {lead}
    </span>
  );
  const grid = cn(
    "grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 py-3 pr-4",
    halfWidth
      ? "lg:grid-cols-[minmax(0,1fr)_auto_auto]"
      : "md:grid-cols-[minmax(0,1fr)_auto_auto]",
  );
  // One status label: on its own line under the metadata where the row is
  // narrow, otherwise on the right.
  const body = (
    <>
      <span className="col-start-1 row-start-1 min-w-0">
        <span className={cn("block wrap-anywhere", TYPE.itemTitle)}>
          {task.title}
        </span>
        <span className={cn("block text-fg-muted", TYPE.small)}>
          {task.meta}
        </span>
      </span>
      {label && (
        <StatusLabel
          variant={label.variant}
          className={cn(
            "col-start-1 row-start-2 mt-2 justify-self-start",
            halfWidth
              ? "lg:col-start-2 lg:row-start-1 lg:mt-0"
              : "md:col-start-2 md:row-start-1 md:mt-0",
          )}
        >
          {label.text}
        </StatusLabel>
      )}
      <ChevronRight
        aria-hidden
        className={cn(
          "col-start-2 row-span-2 row-start-1 size-4 text-fg-muted",
          halfWidth
            ? "lg:col-start-3 lg:row-span-1"
            : "md:col-start-3 md:row-span-1",
        )}
      />
    </>
  );
  const link = (className: string, children: ReactNode) =>
    panelHref ? (
      <PanelLink
        row={task.id}
        href={href}
        panelHref={panelHref}
        open={open}
        className={className}
      >
        {children}
      </PanelLink>
    ) : (
      <Link href={href} prefetch={false} className={className}>
        {children}
      </Link>
    );
  // With nothing to tick, the whole row is one link.
  if (task.handOver || task.form) {
    return (
      <li className="border-border-muted not-first:border-t">
        {link(
          "flex items-start gap-3 pl-4 focus-inside hover:bg-control-hover",
          <>
            {leadBox}
            <span className={grid}>{body}</span>
          </>,
        )}
      </li>
    );
  }
  return (
    <li className="flex items-start gap-3 border-border-muted pl-4 not-first:border-t">
      {leadBox}
      {link(cn(grid, "focus-inside hover:bg-control-hover"), body)}
    </li>
  );
}
