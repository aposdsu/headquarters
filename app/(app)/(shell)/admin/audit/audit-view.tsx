"use client";

import {
  ChevronRight,
  Cog,
  Shield,
  SlidersHorizontal,
  UserCog,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { Page } from "@/app/(app)/_shell/page-frame";
import { MemberAvatar } from "@/components/ui/avatar";
import { ByWidth, FIRST_ROWS } from "@/components/ui/by-width";
import { Button, buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { DateFilter } from "@/components/ui/date-filter";
import { fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { useHydrated, useMedia, TABLET_UP } from "@/lib/use-media";
import { bySystemAdmin } from "@/lib/system-admin-name";
import { cn } from "@/lib/utils";
import { DATE_CHOICES, type ActorKind } from "@/server/audit-kinds";

// The audit log's screen: filters kept in the address, then a table on tablet
// and desktop or rows on phones. It only reads; a record's link opens the record.

export type Row = {
  id: string;
  when: string;
  /** The member who made the change, or who did if no member did. */
  who:
    | { kind: "member"; name: string; initials: string }
    /**
     * `name`: which system admin, by their name then (or their email, before
     * they gave one), on entries that say.
     */
    | { kind: Exclude<ActorKind, "member">; name?: string | null };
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
// The most a phone's "Show more" loads; the server stops at the same number.
const MOST_ON_A_PHONE = 500;
// Who made a change when no member did, each with its own square.
const NOT_A_MEMBER: Record<
  Exclude<ActorKind, "member">,
  { name: string; Icon: LucideIcon }
> = {
  "system-admin": { name: "System admin", Icon: Shield },
  developer: { name: "A developer", Icon: UserCog },
  hq: { name: "HQ", Icon: Cog },
};
const box = "overflow-hidden rounded-md border border-border-default bg-canvas";
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
/** A named system admin's phone row starts the sentence its summary ends. */
const continuesSentence = (who: Row["who"]) =>
  who.kind === "system-admin" && Boolean(who.name);

function Who({ who, size }: { who: Row["who"]; size: 24 | 32 }) {
  if (who.kind === "member") {
    return (
      <>
        <MemberAvatar initials={who.initials} size={size} />
        {who.name}
      </>
    );
  }
  const { name: kindName, Icon } = NOT_A_MEMBER[who.kind];
  // A named system admin says what they are: after the name in the table, and
  // on phones as the start of the sentence the next line finishes.
  const name =
    who.kind === "system-admin" && who.name ? (
      size === 24 ? (
        <>
          {who.name}{" "}
          <span className={cn("font-normal text-fg-muted", TYPE.small)}>
            System admin
          </span>
        </>
      ) : (
        `${bySystemAdmin(who.name)}, `
      )
    ) : (
      (who.name ?? kindName)
    );
  return (
    <>
      <span
        aria-hidden
        className={cn(
          "flex shrink-0 items-center justify-center rounded-md bg-avatar-bg text-fg-muted",
          size === 24 ? "size-6" : "size-8",
        )}
      >
        <Icon className="size-4" />
      </span>
      {name}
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
  kinds,
  filters: applied,
}: {
  rows: Row[];
  total: number;
  page: number;
  pageSize: number;
  timeZoneLabel: string;
  people: { value: string; label: string }[];
  kinds: { value: string; label: string }[];
  filters: Filters;
}) {
  const router = useRouter();
  const path = usePathname();
  const wide = useMedia(TABLET_UP);
  const hydrated = useHydrated();
  const [pending, start] = useTransition();
  const [panel, setPanel] = useState(false);
  // Kept here as well as in the address, so two quick changes (a person, then a
  // kind) don't undo each other while the page reloads.
  const [filters, setFilters] = useState(applied);

  const href = (next: Record<string, string>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(next)) if (v) q.set(k, v);
    return q.size ? `${path}?${q}` : path;
  };
  const go = (next: Record<string, string>) =>
    start(() => router.replace(href(next)));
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
      action={path}
      filters={filters}
      people={people}
      kinds={kinds}
      onChange={change}
      stacked={!wide}
    />
  );

  return (
    <Page title="Audit log" width="full">
      <p className={cn("mb-4 text-fg-muted", TYPE.small)}>
        Every change in HQ, newest first. Times are {timeZoneLabel}.
      </p>

      {/* Until the scripts run both are drawn, and the styles show the one
          that fits. A phone without scripts keeps the form. */}
      {(!hydrated || wide) && (
        <div className="mb-4 flex flex-wrap items-center gap-2 max-md:hidden max-md:noscript:flex">
          {controls}
          {active > 0 && (
            <button type="button" onClick={clear} className="text-link">
              Clear filters
            </button>
          )}
        </div>
      )}
      {(!hydrated || !wide) && (
        <div className="mb-4 md:hidden noscript:hidden">
          {/* Not modal: the list behind updates as the filters change, and the Filter button stays reachable. */}
          <Dialog modal={false} open={panel} onOpenChange={setPanel}>
            <button
              type="button"
              onClick={() => setPanel(true)}
              className={buttonClass("default")}
            >
              <SlidersHorizontal aria-hidden />
              Filter
              {active > 0 && <span className="tabular-nums">{active}</span>}
            </button>
            <DialogContent
              title="Filter the audit log"
              // Each choice applies at once, so there's nothing to discard.
              changed={false}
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
        ) : (
          <ByWidth
            desktop={wide}
            at="md"
            cut={rows.length > FIRST_ROWS}
            // An entry on a phone is three to five lines.
            reserve={Math.max(0, rows.length - FIRST_ROWS) * 130}
          >
            {(table, first) =>
              table ? (
                <div
                  role="region"
                  aria-label="Audit log"
                  tabIndex={0}
                  className={cn(box, "overflow-x-auto")}
                >
                  <table className="w-full text-left">
                    <thead
                      className={cn(
                        "bg-canvas-subtle text-fg-muted",
                        TYPE.label,
                      )}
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
                              <Link
                                href={r.href}
                                // A 44px tap area on touch screens, inside its row.
                                className="relative inline-block text-link before:absolute before:top-1/2 before:left-0 before:min-h-11 before:w-full before:min-w-11 before:-translate-y-1/2 lg:before:hidden pointer-coarse:before:block"
                              >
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
                  {(first ? rows.slice(0, FIRST_ROWS) : rows).map((r) => {
                    const body = (
                      <>
                        <span className="flex items-center gap-2 font-semibold">
                          <Who who={r.who} size={32} />
                        </span>
                        <span className="mt-1 block">
                          {continuesSentence(r.who)
                            ? lower(r.summary)
                            : r.summary}{" "}
                          <span className="font-semibold">{r.recordName}</span>
                        </span>
                        <span
                          className={cn("mt-1 block text-fg-muted", TYPE.small)}
                        >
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
                            className="flex min-h-11 items-center justify-between gap-2 px-4 py-3 focus-inside"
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
              )
            }
          </ByWidth>
        )}

        {!empty && (
          <ByWidth desktop={wide} at="md" cut={rows.length > FIRST_ROWS}>
            {(paged) => (
              <div className="mt-4 flex items-center justify-between gap-4">
                <span className={cn("text-fg-muted tabular-nums", TYPE.small)}>
                  {paged
                    ? `${fromRow}–${toRow} of ${total}`
                    : `${shownCount} of ${total}`}
                </span>
                {paged ? (
                  <div className="flex gap-2">
                    <PageLink
                      href={
                        page > 1
                          ? href({ ...filters, page: String(page - 1) })
                          : null
                      }
                    >
                      Previous
                    </PageLink>
                    <PageLink
                      href={
                        toRow < total
                          ? href({ ...filters, page: String(page + 1) })
                          : null
                      }
                    >
                      Next
                    </PageLink>
                  </div>
                ) : (
                  shownCount < total &&
                  shownCount < MOST_ON_A_PHONE && (
                    <PageLink
                      href={href({
                        ...filters,
                        show: String(
                          Math.min(shownCount + pageSize, MOST_ON_A_PHONE),
                        ),
                      })}
                    >
                      Show {Math.min(pageSize, total - shownCount)} more
                    </PageLink>
                  )
                )}
              </div>
            )}
          </ByWidth>
        )}
      </div>
    </Page>
  );
}

/**
 * A paging control: a link until the page's script has loaded (so paging works
 * without it), then a button, with a disabled one when there's nowhere to go.
 */
function PageLink({
  href,
  children,
}: {
  href: string | null;
  children: ReactNode;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  if (href && !hydrated) {
    return (
      <Link href={href} className={buttonClass("default")}>
        {children}
      </Link>
    );
  }
  return (
    <button
      type="button"
      disabled={!href}
      onClick={() => href && router.replace(href)}
      className={buttonClass("default")}
    >
      {children}
    </button>
  );
}

function FilterControls({
  action,
  filters,
  people,
  kinds,
  onChange,
  stacked,
}: {
  action: string;
  filters: Filters;
  people: { value: string; label: string }[];
  kinds: { value: string; label: string }[];
  onChange: (patch: Partial<Filters>) => void;
  stacked: boolean;
}) {
  // Without a script the controls are a plain form that reloads the page.
  const hydrated = useHydrated();
  const label = cn("block font-semibold", TYPE.label);
  return (
    <form
      method="get"
      action={action}
      onSubmit={(e) => e.preventDefault()}
      className={stacked ? "flex flex-col gap-4" : "contents"}
    >
      <PersonPicker
        people={people}
        value={filters.person}
        onChange={(person) => onChange({ person })}
        stacked={stacked}
        hydrated={hydrated}
      />
      <div className={stacked ? "" : "w-[200px]"}>
        {stacked && (
          <label htmlFor="kind" className={label}>
            Kind of change
          </label>
        )}
        <select
          id="kind"
          name="kind"
          aria-label={stacked ? undefined : "Kind of change"}
          value={filters.kind}
          onChange={(e) => onChange({ kind: e.target.value })}
          className={fieldClass()}
        >
          <option value="">All changes</option>
          {kinds.map((k) => (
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
          name="dates"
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
      {/* Without scripts From, To and Apply are needed whatever was chosen; the
          styles keep them out of a page whose scripts are still to run. */}
      {(filters.dates === "custom" || !hydrated) && (
        <div
          className={cn(
            "items-center gap-2",
            filters.dates === "custom" ? "flex" : "hidden noscript:flex",
          )}
        >
          <label className={TYPE.small}>
            From
            <DateFilter
              name="from"
              value={filters.from}
              start=""
              onChange={(from) => onChange({ from: from ?? "" })}
              className={fieldClass()}
            />
          </label>
          <label className={TYPE.small}>
            To
            <DateFilter
              name="to"
              value={filters.to}
              start=""
              onChange={(to) => onChange({ to: to ?? "" })}
              className={fieldClass()}
            />
          </label>
        </div>
      )}
      {!hydrated && (
        <button
          type="submit"
          className={buttonClass(
            "default",
            "control",
            "hidden noscript:inline-flex",
          )}
        >
          Apply
        </button>
      )}
    </form>
  );
}

/**
 * Choose one person: type to narrow the list, then pick with the mouse or the
 * arrow keys and Enter. Without a script it's a plain select.
 */
function PersonPicker({
  people,
  value,
  onChange,
  stacked,
  hydrated,
}: {
  people: { value: string; label: string }[];
  value: string;
  onChange: (person: string) => void;
  stacked: boolean;
  hydrated: boolean;
}) {
  const chosen = people.find((p) => p.value === value)?.label ?? "";
  const [text, setText] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const shown = text ?? chosen;
  const matches = people
    .filter((p) => p.label.toLowerCase().includes((text ?? "").toLowerCase()))
    .slice(0, 8);
  const pick = (person: string) => {
    setText(null);
    onChange(person);
  };
  const heading = stacked && (
    <label htmlFor="person" className={cn("block font-semibold", TYPE.label)}>
      Person
    </label>
  );

  if (!hydrated) {
    return (
      <div className={stacked ? "" : "w-[240px]"}>
        {heading}
        <select
          id="person"
          name="person"
          aria-label={stacked ? undefined : "Person"}
          defaultValue={value}
          className={fieldClass()}
        >
          <option value="">Anyone</option>
          {people.map((p) => (
            <option key={p.value} value={p.value}>
              {p.label}
            </option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <div className={cn("relative", stacked ? "" : "w-[240px]")}>
      {heading}
      <input
        id="person"
        role="combobox"
        aria-label={stacked ? undefined : "Person"}
        aria-expanded={text !== null}
        aria-controls="person-options"
        aria-autocomplete="list"
        aria-activedescendant={
          text !== null && matches[active] ? `person-${active}` : undefined
        }
        autoComplete="off"
        placeholder="Anyone"
        value={shown}
        onFocus={() => setText("")}
        onBlur={() => setTimeout(() => setText(null), 150)}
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
          } else if (e.key === "Escape" && text !== null) {
            e.preventDefault();
            setText(null);
          }
        }}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
          if (!e.target.value && value) onChange("");
        }}
        className={fieldClass()}
      />
      {text !== null && (
        <ul
          id="person-options"
          role="listbox"
          // A list that scrolls is a Tab stop of its own, and this one closes
          // when its field loses focus, which would leave focus nowhere.
          tabIndex={-1}
          aria-label="People"
          className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-md border border-border-default bg-canvas p-1 shadow-overlay"
        >
          {matches.map((p, i) => (
            <li
              key={p.value}
              id={`person-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(p.value);
              }}
              className={cn(
                "cursor-default rounded-md px-3 py-2 hover:bg-control-hover",
                i === active && "bg-control-hover",
              )}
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
