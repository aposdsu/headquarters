"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { StatusLabel } from "@/components/ui/status-label";
import { TableScroll } from "@/components/ui/table-scroll";
import { TextCell } from "@/components/ui/text-cell";
import { fieldClass } from "@/components/ui/field";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { cn } from "@/lib/utils";
import {
  inTab,
  matchesSearch,
  STATE_WORD,
  type WhoState,
  type WhoTab,
} from "@/lib/whos-done";
import { useWhosDoneFilter } from "./whos-done-filter";

// Who's done: everyone a task is for, filtered by the tabs (All, Not yet due
// or Overdue, Waiting for approval for a form task, Done) and a search by
// name.

export type WhoRowView = {
  id: string;
  name: string;
  /** Their account type in the task's term. */
  memberStatus: string | null;
  /** "Mar 4", or null while not done. */
  doneOn: string | null;
  state: WhoState;
  /** Their answers' page, once they sent the form. */
  href: string | null;
};

const VARIANT: Record<WhoState, "done" | "attention" | "danger" | "default"> = {
  done: "done",
  "waiting-for-approval": "attention",
  "sent-back": "danger",
  overdue: "danger",
  "not-yet-due": "default",
};

const EMPTY: Record<WhoTab, string> = {
  // Placeholder copy, not yet worded by the designer.
  all: "No one is covered by this task.",
  "not-yet-due": "Everyone has done it.",
  overdue: "No one is overdue.",
  "waiting-for-approval": "Nothing is waiting for approval.",
  done: "No one has done it yet.",
};

export function WhosDone({
  rows,
  overdue,
  hasForm,
}: {
  rows: WhoRowView[];
  /** The due date has passed, so those not done are overdue. */
  overdue: boolean;
  /** A form task, whose answers wait for approval. */
  hasForm: boolean;
}) {
  const [{ tab, search }, set] = useWhosDoneFilter();
  const pending: WhoTab = overdue ? "overdue" : "not-yet-due";
  const count = (t: WhoTab) => rows.filter((r) => inTab(t, r.state)).length;
  const shown = rows.filter(
    (r) => inTab(tab, r.state) && matchesSearch(r.name, search),
  );

  return (
    <>
      <UnderlineTabs
        label="Who's done"
        tabs={[
          { value: "all", label: "All", count: rows.length },
          {
            value: pending,
            label: overdue ? "Overdue" : "Not yet due",
            count: count(pending),
          },
          ...(hasForm
            ? [
                {
                  value: "waiting-for-approval" as const,
                  label: "Waiting for approval",
                  count: count("waiting-for-approval"),
                },
              ]
            : []),
          { value: "done", label: "Done", count: count("done") },
        ]}
        value={tab}
        onChange={(value) => set({ tab: value })}
        className="mb-4 border-b border-border-default max-md:-mx-4 max-md:px-4"
      />
      <div className="relative mb-4 md:w-[320px]">
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted"
        />
        <input
          type="search"
          aria-label="Search members"
          placeholder="Search members"
          value={search}
          onChange={(e) => set({ search: e.target.value })}
          className={cn(fieldClass(), "pl-9")}
        />
      </div>
      {/* It scrolls sideways on phones, so it takes focus for the keyboard. */}
      <div className="overflow-hidden rounded-md border border-border-default bg-canvas">
        <TableScroll label="Who's done">
          <table className="w-full text-sm leading-5">
            <thead className="bg-canvas-subtle text-xs leading-4.5 font-semibold text-fg-muted">
              <tr className="h-9 text-left">
                <th className="sticky left-0 z-10 bg-canvas-subtle px-4 font-semibold">
                  Member
                </th>
                <th className="px-4 font-semibold">Status</th>
                <th className="px-4 font-semibold whitespace-nowrap">
                  Done on
                </th>
                <th className="px-4 font-semibold whitespace-nowrap">
                  Member status
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 ? (
                <tr className="border-t border-border-muted">
                  <td colSpan={4} className="px-4 py-3 text-fg-muted">
                    {search.trim()
                      ? // Placeholder copy, not yet worded by the designer.
                        "No one matches this search."
                      : EMPTY[tab]}
                  </td>
                </tr>
              ) : (
                shown.map((r) => (
                  <tr
                    key={r.id}
                    className={cn(
                      "group h-11 border-t border-border-muted",
                      r.href && "relative hover:bg-control-hover",
                    )}
                  >
                    <td
                      className={cn(
                        "sticky left-0 z-10 bg-canvas px-4 py-2 max-md:w-32 max-md:min-w-32 max-md:wrap-anywhere md:whitespace-nowrap",
                        r.href && "group-hover:bg-control-hover",
                      )}
                    >
                      {r.href ? (
                        <Link
                          href={r.href}
                          prefetch={false}
                          className="text-link"
                        >
                          {r.name}
                        </Link>
                      ) : (
                        r.name
                      )}
                    </td>
                    <td className="px-4 py-2">
                      <StatusLabel variant={VARIANT[r.state]}>
                        {STATE_WORD[r.state]}
                      </StatusLabel>
                    </td>
                    <td className="px-4 py-2 whitespace-nowrap tabular-nums">
                      {r.doneOn ?? <span className="text-fg-muted">–</span>}
                    </td>
                    <TextCell text={r.memberStatus ?? ""}>
                      {r.memberStatus ?? (
                        <span className="text-fg-muted">–</span>
                      )}
                    </TextCell>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableScroll>
      </div>
    </>
  );
}
