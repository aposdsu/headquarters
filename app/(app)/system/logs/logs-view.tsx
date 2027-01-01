"use client";

import { timeSentence } from "@/lib/time-zones";
import { Search } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Fragment,
  useEffect,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { Page } from "@/app/(app)/_shell/page-frame";
import { DownloadCsvButton } from "@/components/download-csv-button";
import { EntryDetails, EntryPanel } from "@/components/log/entry-panel";
import {
  LogTable,
  type LogColumn as TableColumn,
} from "@/components/log/log-table";
import { ViewMenu } from "@/components/log/view-menu";
import { Button, buttonClass } from "@/components/ui/button";
import { ByWidth, FIRST_ROWS } from "@/components/ui/by-width";
import { DateFilter } from "@/components/ui/date-filter";
import { fieldClass } from "@/components/ui/field";
import { SearchField } from "@/components/ui/search-field";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import {
  EMPTY_WORDS,
  LOG_COLUMNS,
  LOG_TABS,
  STATUS_CHOICES,
  STATUS_WORDS,
  TAB_LINES,
  type LogRow,
  type LogTab,
} from "@/lib/log-columns";
import { useMedia, TABLET_UP } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import type { LogQuery, OpenedEntry } from "@/server/logs/read";
import { Pagination } from "../../(shell)/members/pagination";
import { downloadLogs, markErrorFixed } from "./actions";

// The system admin's Logs: a table on tablets and computers, rows on phones.
// The tab, search, filters, page and open entry are in the address.

/** How long after the last key the search asks for the list. */
const WAIT = 300;

const DATES = [
  { value: "any", label: "Any time" },
  { value: "today", label: "Today" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
  { value: "custom", label: "Choose dates…" },
] as const;

type Address = Partial<Record<string, string>>;

/** A status in its label: red or attention for a problem, plain words for what went well. */
function Status({ row }: { row: LogRow }) {
  if (!row.problem) return <>{row.statusText}</>;
  return (
    <StatusLabel variant={row.problem === "waiting" ? "attention" : "danger"}>
      {STATUS_WORDS[row.problem]}
    </StatusLabel>
  );
}

function tableColumns(
  tab: LogTab,
  hidden: readonly string[],
): TableColumn<LogRow>[] {
  return LOG_COLUMNS[tab]
    .filter((c, i) => i < 2 || !hidden.includes(c.id))
    .map((c) => ({
      ...c,
      render: c.id === "status" ? (r: LogRow) => <Status row={r} /> : undefined,
    }));
}

export function LogsView({
  tab,
  rows,
  total,
  page,
  pageSize,
  query,
  people,
  timeZoneLabel,
  openKey,
  opened,
  trackerAddress,
}: {
  tab: LogTab;
  rows: LogRow[];
  total: number;
  page: number;
  pageSize: number;
  query: LogQuery;
  people: { value: string; label: string }[];
  timeZoneLabel: string;
  openKey: string | null;
  opened: OpenedEntry | null;
  trackerAddress: string | null;
}) {
  const router = useRouter();
  const path = usePathname();
  // Until the scripts run this says wide, so the View menu and the table are
  // drawn, and the styles leave them out on phones.
  const wide = useMedia(TABLET_UP);
  const [pending, start] = useTransition();
  const [search, setSearch] = useState(query.search);
  const [view, setView] = useState<{
    rowHeight: "compact" | "comfortable";
    group: "none" | "day";
    columns: readonly string[];
  }>({
    rowHeight: "compact",
    group: "none",
    columns: LOG_COLUMNS[tab].map((c) => c.id),
  });
  const [seen, setSeen] = useState(tab);
  if (seen !== tab) {
    setSeen(tab);
    setView((v) => ({ ...v, columns: LOG_COLUMNS[tab].map((c) => c.id) }));
  }

  const address = (next: Address) => {
    const all: Address = {
      tab: tab === "all" ? "" : tab,
      q: query.search,
      status: query.status,
      person: query.person,
      dates: query.dates === "any" ? "" : query.dates,
      from: query.from,
      to: query.to,
      dir: query.dir === "desc" ? "" : query.dir,
      page: page > 1 ? String(page) : "",
      entry: openKey ?? "",
      ...next,
    };
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(all)) if (v) q.set(k, v);
    return q.size ? `${path}?${q}` : path;
  };
  const go = (next: Address) =>
    start(() => router.replace(address(next), { scroll: false }));
  const filter = (next: Address) => go({ ...next, page: "", entry: "" });

  // The search asks a moment after the last key, so typing stays quick.
  useEffect(() => {
    if (search === query.search) return;
    const timer = setTimeout(() => filter({ q: search }), WAIT);
    return () => clearTimeout(timer);
  });

  const narrowed = Boolean(
    query.search || query.status || query.person || query.dates !== "any",
  );
  const clear = () => {
    setSearch("");
    go({
      q: "",
      status: "",
      person: "",
      dates: "",
      from: "",
      to: "",
      page: "",
      entry: "",
    });
  };
  const empty = total === 0;
  const hasPerson = tab === "all" || tab === "sign-ins";
  const open = rows.find((r) => r.key === openKey) ?? opened?.row ?? null;
  const at = open ? rows.findIndex((r) => r.key === open.key) : -1;
  const offset = (page - 1) * pageSize;
  const openRow = (row: LogRow | null) => go({ entry: row?.key ?? "" });
  const columns = tableColumns(
    tab,
    LOG_COLUMNS[tab]
      .map((c) => c.id)
      .filter((id) => !view.columns.includes(id)),
  );
  const groups =
    view.group === "day"
      ? [...new Set(rows.map((r) => r.day))].map((day) => ({
          key: day,
          label: day,
          count: rows.filter((r) => r.day === day).length,
        }))
      : undefined;

  return (
    <Page
      title="Logs"
      width="full"
      sub={`${TAB_LINES[tab]} ${timeSentence(timeZoneLabel)}`}
      actions={
        <DownloadCsvButton
          download={() =>
            downloadLogs({
              tab,
              search: query.search,
              status: query.status,
              person: query.person,
              dates: query.dates,
              from: query.from,
              to: query.to,
              dir: query.dir,
            })
          }
        />
      }
    >
      <UnderlineTabs
        label="Logs"
        tabs={LOG_TABS}
        value={tab}
        onChange={(next) =>
          start(() =>
            router.replace(
              `${path}?${new URLSearchParams(
                query.search ? { tab: next, q: query.search } : { tab: next },
              )}`,
              { scroll: false },
            ),
          )
        }
        className="mb-2"
      />
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <SearchField
          label="Search"
          className="min-w-0 flex-1 lg:max-w-[280px] lg:flex-none"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          aria-label="Status"
          value={query.status}
          onChange={(e) => filter({ status: e.target.value })}
          className={cn(fieldClass(), "w-40")}
        >
          <option value="">Any status</option>
          {STATUS_CHOICES.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        {hasPerson && (
          <select
            aria-label="Person"
            value={query.person}
            onChange={(e) => filter({ person: e.target.value })}
            className={cn(fieldClass(), "w-48")}
          >
            <option value="">Any person</option>
            {people.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        )}
        <select
          aria-label="Dates"
          value={query.dates}
          onChange={(e) => filter({ dates: e.target.value, from: "", to: "" })}
          className={cn(fieldClass(), "w-40")}
        >
          {DATES.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        {query.dates === "custom" && (
          <div className="flex items-center gap-2">
            <label className={TYPE.small}>
              From
              <DateFilter
                value={query.from}
                start=""
                onChange={(from) => filter({ from: from ?? "" })}
                className={fieldClass()}
              />
            </label>
            <label className={TYPE.small}>
              To
              <DateFilter
                value={query.to}
                start=""
                onChange={(to) => filter({ to: to ?? "" })}
                className={fieldClass()}
              />
            </label>
          </div>
        )}
        <span className="flex-1" />
        {wide && (
          <div className="contents max-md:hidden max-md:noscript:contents">
            <ViewMenu
              view={view}
              groups={[
                { value: "none", label: "None" },
                { value: "day", label: "Day" },
              ]}
              columns={LOG_COLUMNS[tab]
                .slice(2)
                .map((c) => ({ value: c.id, label: c.label }))}
              showRowHeight
              onChange={setView}
            />
          </div>
        )}
      </div>

      <div aria-busy={pending} className={cn(open && wide && "md:mr-[480px]")}>
        {!empty && (
          <p className={cn("mb-2 text-fg-muted tabular-nums", TYPE.small)}>
            {total.toLocaleString("en-US")}{" "}
            {narrowed ? (
              <>
                {total === 1 ? "entry matches" : "entries match"} ·{" "}
                <button type="button" onClick={clear} className="text-link">
                  Clear filters
                </button>
              </>
            ) : total === 1 ? (
              "entry"
            ) : (
              "entries"
            )}
          </p>
        )}
        {empty ? (
          narrowed ? (
            <div className="flex flex-col items-center gap-2 rounded-md border border-border-default bg-canvas p-8 text-center">
              <Search aria-hidden className="size-6 text-fg-muted" />
              <p className="font-semibold">{EMPTY_WORDS[tab]}</p>
              <p className="text-fg-muted">
                Try another word, or fewer filters.
              </p>
              <Button onClick={clear}>Clear filters</Button>
            </div>
          ) : (
            <p className="rounded-md border border-border-default bg-canvas p-8 text-center text-fg-muted">
              Nothing has been recorded yet.
            </p>
          )
        ) : (
          <ByWidth
            desktop={wide}
            at="md"
            // Always: without scripts every screen then keeps the table, which
            // has more of each entry than a phone's rows.
            cut
            // A phone's row is about 82px tall, more when its words wrap.
            reserve={Math.max(0, rows.length - FIRST_ROWS) * 90}
          >
            {(table, first) =>
              table ? (
                <LogTable
                  label="Logs"
                  columns={columns}
                  rows={rows}
                  rowKey={(r) => r.key}
                  sort={{ by: "time", dir: query.dir }}
                  onSort={() =>
                    filter({ dir: query.dir === "desc" ? "asc" : "" })
                  }
                  rowHeight={view.rowHeight}
                  groups={groups}
                  groupOf={(r) => r.day}
                  openKey={openKey}
                  onOpen={openRow}
                />
              ) : (
                <PhoneRows
                  rows={first ? rows.slice(0, FIRST_ROWS) : rows}
                  onOpen={openRow}
                />
              )
            }
          </ByWidth>
        )}
        {!empty && total > pageSize && (
          <Pagination
            sizes={["50"]}
            size="50"
            onSize={() => {}}
            from={offset + 1}
            to={offset + rows.length}
            total={total}
            onPrevious={
              page > 1 ? () => go({ page: String(page - 1) }) : undefined
            }
            onNext={
              offset + rows.length < total
                ? () => go({ page: String(page + 1) })
                : undefined
            }
          />
        )}
      </div>

      {open && (
        <EntryPanel
          title={open.record || open.error || open.action}
          position={at >= 0 ? `${offset + at + 1} of ${total}` : null}
          onPrevious={at > 0 ? () => openRow(rows[at - 1]!) : undefined}
          onNext={
            at >= 0 && at < rows.length - 1
              ? () => openRow(rows[at + 1]!)
              : undefined
          }
          onClose={() => openRow(null)}
          sheet={!wide}
          footer={
            opened?.trackerSearch || opened?.fixable ? (
              <>
                {opened.fixable && (
                  <Button
                    onClick={() =>
                      start(async () => {
                        await markErrorFixed(opened.fixable!);
                        router.refresh();
                      })
                    }
                  >
                    Mark as fixed
                  </Button>
                )}
                {trackerAddress && (
                  <Link
                    href={trackerAddress}
                    target="_blank"
                    rel="noreferrer"
                    className={buttonClass("default")}
                  >
                    Open in PostHog
                  </Link>
                )}
              </>
            ) : null
          }
        >
          {opened && opened.row.key === open.key ? (
            <div className="flex flex-col gap-4">
              <EntryDetails rows={opened.facts} />
              {opened.retry !== null && (
                <p>
                  {opened.retry
                    ? "It will be tried again."
                    : "It won't be tried again."}
                </p>
              )}
              {opened.before && (
                <section>
                  <h3 className={cn("mb-2 font-semibold", TYPE.itemTitle)}>
                    Changes before it started
                  </h3>
                  {opened.before.length === 0 ? (
                    <p className="text-fg-muted">Nothing changed before it.</p>
                  ) : (
                    <ul className="divide-y divide-border-muted rounded-md border border-border-default">
                      {opened.before.map((c) => (
                        <li key={c.key} className="flex flex-col px-4 py-2">
                          <span>{c.words}</span>
                          <span className={cn("text-fg-muted", TYPE.small)}>
                            {c.time}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
            </div>
          ) : null}
        </EntryPanel>
      )}
    </Page>
  );
}

/** What a phone row is about: its record, else who did it, else what was done. */
const title = (r: LogRow) => r.record || r.person || r.action;

/** The parts that aren't empty, each after the last with a "·" between. */
function joined(parts: ReactNode[]) {
  return parts
    .filter((part) => part !== null && part !== "")
    .map((part, i) => (
      <Fragment key={i}>
        {i > 0 && <span aria-hidden> · </span>}
        {i > 0 && <span className="sr-only">, </span>}
        {part}
      </Fragment>
    ));
}

/** Phones: a row each, its subject, then its status and detail, who and when. */
function PhoneRows({
  rows,
  onOpen,
}: {
  rows: LogRow[];
  onOpen: (row: LogRow) => void;
}) {
  return (
    <ul className="divide-y divide-border-muted rounded-md border border-border-default bg-canvas">
      {rows.map((r) => (
        <li key={r.key}>
          <button
            type="button"
            onClick={() => onOpen(r)}
            className="flex w-full flex-col gap-1 px-4 py-3 text-left focus-inside"
          >
            <span className={TYPE.itemTitle}>{title(r)}</span>
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {joined([
                r.problem || r.statusText ? (
                  <Status key="status" row={r} />
                ) : null,
                // Said once: a sign-in's status and action can be the same words.
                title(r) === r.action || r.statusText === r.action
                  ? null
                  : r.action,
                r.detail,
              ])}
            </span>
            <span className={cn("text-fg-muted", TYPE.small)}>
              {[r.person, r.time].filter(Boolean).join(" · ")}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
