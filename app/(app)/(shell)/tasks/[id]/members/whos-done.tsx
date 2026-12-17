"use client";

import { Search } from "lucide-react";
import { useState } from "react";
import { StatusLabel } from "@/components/ui/status-label";
import { fieldClass } from "@/components/ui/field";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { cn } from "@/lib/utils";

// Who's done: everyone a task is for, filtered by the tabs (All, Not yet due
// or Overdue, Done) and a search by name.

export type WhoRowView = {
  id: string;
  name: string;
  /** Their account type in the task's term. */
  memberStatus: string | null;
  /** "Mar 4", or null while not done. */
  doneOn: string | null;
};

type TabValue = "all" | "waiting" | "done";

const EMPTY: Record<TabValue, string> = {
  // Placeholder copy, not yet worded by the designer.
  all: "No one is covered by this task.",
  waiting: "",
  done: "No one has done it yet.",
};

export function WhosDone({
  rows,
  overdue,
}: {
  rows: WhoRowView[];
  /** The due date has passed, so those not done are overdue. */
  overdue: boolean;
}) {
  const [tab, setTab] = useState<TabValue>("all");
  const [search, setSearch] = useState("");
  const notDone = rows.filter((r) => !r.doneOn);
  const done = rows.filter((r) => r.doneOn);
  const inTab = tab === "all" ? rows : tab === "done" ? done : notDone;
  const needle = search.trim().toLowerCase();
  const shown = inTab.filter((r) => r.name.toLowerCase().includes(needle));
  const empty =
    tab === "waiting"
      ? overdue
        ? "No one is overdue."
        : "Everyone has done it."
      : EMPTY[tab];
  const status = (r: WhoRowView) =>
    r.doneOn ? (
      <StatusLabel variant="done">Done</StatusLabel>
    ) : overdue ? (
      <StatusLabel variant="danger">Overdue</StatusLabel>
    ) : (
      <StatusLabel>Not yet due</StatusLabel>
    );

  return (
    <>
      <UnderlineTabs
        label="Who's done"
        tabs={[
          { value: "all", label: "All", count: rows.length },
          {
            value: "waiting",
            label: overdue ? "Overdue" : "Not yet due",
            count: notDone.length,
          },
          { value: "done", label: "Done", count: done.length },
        ]}
        value={tab}
        onChange={setTab}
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
          onChange={(e) => setSearch(e.target.value)}
          className={cn(fieldClass(), "pl-9")}
        />
      </div>
      {/* It scrolls sideways on phones, so it takes focus for the keyboard. */}
      <div
        role="region"
        aria-label="Who's done"
        tabIndex={0}
        className="overflow-x-auto rounded-md border border-border-default bg-canvas"
      >
        <table className="w-full text-sm leading-5">
          <thead className="bg-canvas-subtle text-xs leading-[18px] font-semibold text-fg-muted">
            <tr className="h-9 text-left">
              <th className="sticky left-0 bg-canvas-subtle px-4 font-semibold">
                Member
              </th>
              <th className="px-4 font-semibold">Status</th>
              <th className="px-4 font-semibold whitespace-nowrap">Done on</th>
              <th className="px-4 font-semibold whitespace-nowrap">
                Member status
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr className="border-t border-border-muted">
                <td colSpan={4} className="px-4 py-3 text-fg-muted">
                  {needle
                    ? // Placeholder copy, not yet worded by the designer.
                      "No one matches this search."
                    : empty}
                </td>
              </tr>
            ) : (
              shown.map((r) => (
                <tr key={r.id} className="h-11 border-t border-border-muted">
                  <td className="sticky left-0 bg-canvas px-4 py-2 whitespace-nowrap">
                    {r.name}
                  </td>
                  <td className="px-4 py-2">{status(r)}</td>
                  <td className="px-4 py-2 tabular-nums">
                    {r.doneOn ?? <span className="text-fg-muted">–</span>}
                  </td>
                  <td className="px-4 py-2">
                    {r.memberStatus ?? <span className="text-fg-muted">–</span>}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
