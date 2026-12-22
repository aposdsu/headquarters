"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { DownloadCsvButton } from "@/components/download-csv-button";
import type { WhoTab } from "@/lib/whos-done";
import { downloadSubmissions, downloadWhosDone } from "../../actions";

// The table's tab and search live above the page's header, so "Download CSV"
// up there gets what the table shows below.

type Filter = { tab: WhoTab; search: string };

const FilterContext = createContext<
  [Filter, (patch: Partial<Filter>) => void] | null
>(null);

export function WhosDoneFilter({ children }: { children: ReactNode }) {
  const [filter, setFilter] = useState<Filter>({ tab: "all", search: "" });
  return (
    <FilterContext
      value={[filter, (patch) => setFilter((f) => ({ ...f, ...patch }))]}
    >
      {children}
    </FilterContext>
  );
}

export function useWhosDoneFilter() {
  const filter = useContext(FilterContext);
  if (!filter) throw new Error("Put this inside WhosDoneFilter.");
  return filter;
}

export function DownloadWhosDone({
  taskId,
  withAnswers,
}: {
  taskId: string;
  /** A column per question of the task's form, too. */
  withAnswers: boolean;
}) {
  const download = withAnswers ? downloadSubmissions : downloadWhosDone;
  const [{ tab, search }] = useWhosDoneFilter();
  return (
    <DownloadCsvButton
      label="Download CSV"
      className="md:h-10 lg:h-10"
      download={() => download({ taskId, filter: { tab, search } })}
    />
  );
}
