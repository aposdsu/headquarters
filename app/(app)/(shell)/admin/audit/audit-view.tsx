"use client";

import { ChevronRight, Shield, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Page } from "@/app/(app)/_shell/page-frame";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button, buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { useMedia, TABLET_UP } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import { DATE_CHOICES, KINDS } from "@/server/audit-kinds";

// The audit log's screen: filters kept in the address, then a table on tablet
// and desktop or rows on phones. It only reads; a record's link opens the record.

export type Row = {
  id: string;
  when: string;
  /** Null for a change a developer made, shown as "System admin". */
  who: { name: string; initials: string } | null;
  summary: string;
  recordKind: string;
  recordName: string;
  href: string | null;
};

type Filters = {
  person: string;
  kind: string;
  dates: string;
  from: string;
  to: string;
};

const NO_FILTERS: Filters = {
  person: "",
  kind: "",
  dates: "any",
  from: "",
  to: "",
};
const SYSTEM_ADMIN_NAME = "System admin";
const box = "overflow-hidden rounded-md border border-border-default bg-canvas";
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function Who({ who, size }: { who: Row["who"]; size: 24 | 32 }) {
  return who ? (
    <>
      <MemberAvatar initials={who.initials} size={size} />
      {who.name}
    </>
  ) : (
    <>
      <span
        aria-hidden
        className={cn(
          "flex shrink-0 items-center justify-center rounded-md bg-avatar-bg text-fg-muted",
          size === 24 ? "size-6" : "size-8",
        )}
      >
        <Shield className="size-4" />
      </span>
      {SYSTEM_ADMIN_NAME}
    </>
  );
}

export function AuditView({
  rows,
  total,
  page,
  pageSize,
  timeZoneLabel,
  people,
  filters: applied,
}: {
  rows: Row[];
  total: number;
  page: number;
  pageSize: number;
  timeZoneLabel: string;
  people: { value: string; label: string }[];
  filters: Filters;
}) {
  const router = useRouter();
  const path = usePathname();
  const wide = useMedia(TABLET_UP);
  const [pending, start] = useTransition();
  const [panel, setPanel] = useState(false);
  // Kept here as well as in the address, so two quick changes (a person, then a
  // kind) don't undo each other while the page reloads.
  const [filters, setFilters] = useState(applied);

  const go = (next: Record<string, string>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(next)) if (v) q.set(k, v);
    start(() => router.replace(q.size ? `${path}?${q}` : path));
  };
  const change = (patch: Partial<Filters>) => {
    const next = { ...filters, ...patch };
    // "Choose dates" is the only choice that uses From and To.
    if (next.dates !== "custom") Object.assign(next, { from: "", to: "" });
    setFilters(next);
    go(next);
  };
  const clear = () => {
    setFilters(NO_FILTERS);
    go({});
  };
  const active = [
    filters.person && "person",
    filters.kind && "kind",
    filters.dates !== "any" && "dates",
  ].filter(Boolean).length;
  const shownCount = rows.length;
  // On phones "Show more" asks for the first entries so far plus another page.
  const [fromRow, toRow] = [
    (page - 1) * pageSize + 1,
    (page - 1) * pageSize + shownCount,
  ];
  const empty = total === 0;

  const controls = (
    <FilterControls
      filters={filters}
      people={people}
      onChange={change}
      stacked={!wide}
    />
  );

  return (
    <Page title="Audit log" width="full">
      <p className={cn("mb-4 text-fg-muted", TYPE.small)}>
        Every change in HQ, newest first. Times are {timeZoneLabel}.
      </p>

      {wide ? (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          {controls}
          {active > 0 && (
            <button type="button" onClick={clear} className="text-link">
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <div className="mb-4">
          {/* Not modal: the list behind updates as the filters change, and the Filter button stays reachable. */}
          <Dialog modal={false} open={panel} onOpenChange={setPanel}>
            <button
              type="button"
              onClick={() => setPanel(true)}
              className={buttonClass("default", "control", "h-10")}
            >
              <SlidersHorizontal aria-hidden />
              Filter
              {active > 0 && <span className="tabular-nums">{active}</span>}
            </button>
            <DialogContent
              title="Filter the audit log"
              onInteractOutside={(e) => e.preventDefault()}
              footer={
                <div className="flex items-center gap-2">
                  <Button
                    variant="invisible"
                    className="w-auto!"
                    onClick={clear}
                  >
                    Clear all
                  </Button>
                  <Button
                    variant="primary"
                    className="flex-1"
                    onClick={() => setPanel(false)}
                  >
                    Show {total} {total === 1 ? "change" : "changes"}
                  </Button>
                </div>
              }
            >
              {controls}
            </DialogContent>
          </Dialog>
        </div>
      )}

      <div aria-busy={pending}>
        {empty ? (
          <div className={cn(box, "p-8 text-center text-fg-muted")}>
            <p>
              {active > 0 || filters.dates !== "any"
                ? "Nothing matches these filters."
                : "Nothing has been recorded yet."}
            </p>
            {active > 0 && (
              <button type="button" onClick={clear} className="mt-2 text-link">
                Clear filters
              </button>
            )}
          </div>
        ) : wide ? (
          <div className={box}>
            <table className="w-full text-left">
              <thead
                className={cn("bg-canvas-subtle text-fg-muted", TYPE.label)}
              >
                <tr>
                  <th className="px-4 py-2 font-medium">When</th>
                  <th className="px-4 py-2 font-medium">Who</th>
                  <th className="px-4 py-2 font-medium">What</th>
                  <th className="px-4 py-2 font-medium">Record</th>
                </tr>
              </thead>
              <tbody className={TYPE.body}>
                {rows.map((r) => (
                  <tr
                    key={r.id}
                    className="border-t border-border-default align-top"
                  >
                    <td className="px-4 py-3 whitespace-nowrap tabular-nums">
                      {r.when}
                    </td>
                    <td className="px-4 py-3">
                      <span className="flex items-center gap-2">
                        <Who who={r.who} size={24} />
                      </span>
                    </td>
                    <td className="px-4 py-3">{r.summary}</td>
                    <td className="px-4 py-3">
                      {r.href ? (
                        <Link href={r.href} className="text-link">
                          {r.recordName}
                        </Link>
                      ) : (
                        r.recordName
                      )}
                      <div className={cn("text-fg-muted", TYPE.small)}>
                        {cap(r.recordKind)}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <ul className={box}>
            {rows.map((r) => {
              const body = (
                <>
                  <span className="flex items-center gap-2 font-semibold">
                    <Who who={r.who} size={32} />
                  </span>
                  <span className="mt-1 block">
                    {r.summary}{" "}
                    <span className="font-semibold">{r.recordName}</span>
                  </span>
                  <span className={cn("mt-1 block text-fg-muted", TYPE.small)}>
                    {r.when} · {cap(r.recordKind)}
                  </span>
                </>
              );
              return (
                <li
                  key={r.id}
                  className="border-t border-border-default first:border-t-0"
                >
                  {r.href ? (
                    <Link
                      href={r.href}
                      className="flex min-h-11 items-center justify-between gap-2 px-4 py-3"
                    >
                      <span className="min-w-0">{body}</span>
                      <ChevronRight
                        aria-hidden
                        className="size-4 shrink-0 text-fg-muted"
                      />
                    </Link>
                  ) : (
                    <div className="px-4 py-3">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {!empty && (
          <div className="mt-4 flex items-center justify-between gap-4">
            <span className={cn("text-fg-muted tabular-nums", TYPE.small)}>
              {wide
                ? `${fromRow}–${toRow} of ${total}`
                : `${shownCount} of ${total}`}
            </span>
            {wide ? (
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => go({ ...filters, page: String(page - 1) })}
                  className={buttonClass("default")}
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={toRow >= total}
                  onClick={() => go({ ...filters, page: String(page + 1) })}
                  className={buttonClass("default")}
                >
                  Next
                </button>
              </div>
            ) : (
              shownCount < total && (
                <button
                  type="button"
                  onClick={() =>
                    go({ ...filters, show: String(shownCount + pageSize) })
                  }
                  className={buttonClass("default")}
                >
                  Show {Math.min(pageSize, total - shownCount)} more
                </button>
              )
            )}
          </div>
        )}
      </div>
    </Page>
  );
}

function FilterControls({
  filters,
  people,
  onChange,
  stacked,
}: {
  filters: Filters;
  people: { value: string; label: string }[];
  onChange: (patch: Partial<Filters>) => void;
  stacked: boolean;
}) {
  const label = cn("block font-semibold", TYPE.label);
  const wrap = stacked ? "flex flex-col gap-4" : "contents";
  return (
    <div className={wrap}>
      <PersonPicker
        people={people}
        value={filters.person}
        onChange={(person) => onChange({ person })}
        stacked={stacked}
      />
      <div className={stacked ? "" : "w-[200px]"}>
        {stacked && (
          <label htmlFor="kind" className={label}>
            Kind of change
          </label>
        )}
        <select
          id="kind"
          aria-label={stacked ? undefined : "Kind of change"}
          value={filters.kind}
          onChange={(e) => onChange({ kind: e.target.value })}
          className={fieldClass()}
        >
          <option value="">All changes</option>
          {KINDS.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </select>
      </div>
      <div className={stacked ? "" : "w-[160px]"}>
        {stacked && (
          <label htmlFor="dates" className={label}>
            Dates
          </label>
        )}
        <select
          id="dates"
          aria-label={stacked ? undefined : "Dates"}
          value={filters.dates}
          onChange={(e) => onChange({ dates: e.target.value })}
          className={fieldClass()}
        >
          {DATE_CHOICES.map((d) => (
            <option key={d.value} value={d.value}>
              {d.label}
            </option>
          ))}
        </select>
      </div>
      {filters.dates === "custom" && (
        <div className="flex items-center gap-2">
          <label className={TYPE.small}>
            From
            <input
              type="date"
              value={filters.from}
              onChange={(e) => onChange({ from: e.target.value })}
              className={fieldClass()}
            />
          </label>
          <label className={TYPE.small}>
            To
            <input
              type="date"
              value={filters.to}
              onChange={(e) => onChange({ to: e.target.value })}
              className={fieldClass()}
            />
          </label>
        </div>
      )}
    </div>
  );
}

/** Choose one person: type to narrow the list, then pick. */
function PersonPicker({
  people,
  value,
  onChange,
  stacked,
}: {
  people: { value: string; label: string }[];
  value: string;
  onChange: (person: string) => void;
  stacked: boolean;
}) {
  const chosen = people.find((p) => p.value === value)?.label ?? "";
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? chosen;
  const matches = people
    .filter((p) => p.label.toLowerCase().includes((text ?? "").toLowerCase()))
    .slice(0, 8);
  return (
    <div className={cn("relative", stacked ? "" : "w-[240px]")}>
      {stacked && (
        <label
          htmlFor="person"
          className={cn("block font-semibold", TYPE.label)}
        >
          Person
        </label>
      )}
      <input
        id="person"
        role="combobox"
        aria-label={stacked ? undefined : "Person"}
        aria-expanded={text !== null}
        aria-controls="person-options"
        aria-autocomplete="list"
        autoComplete="off"
        placeholder="Anyone"
        value={shown}
        onFocus={() => setText("")}
        onBlur={() => setTimeout(() => setText(null), 150)}
        onChange={(e) => {
          setText(e.target.value);
          if (!e.target.value && value) onChange("");
        }}
        className={fieldClass()}
      />
      {text !== null && (
        <ul
          id="person-options"
          role="listbox"
          aria-label="People"
          className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-md border border-border-default bg-canvas p-1 shadow-overlay"
        >
          {matches.map((p) => (
            <li
              key={p.value}
              role="option"
              aria-selected={p.value === value}
              onMouseDown={(e) => {
                e.preventDefault();
                setText(null);
                onChange(p.value);
              }}
              className="cursor-default rounded-md px-3 py-2 hover:bg-control-hover"
            >
              {p.label}
            </li>
          ))}
          {matches.length === 0 && (
            <li className="px-3 py-2 text-fg-muted">No one matches.</li>
          )}
        </ul>
      )}
    </div>
  );
}
