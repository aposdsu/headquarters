"use client";

import {
  LayoutGrid,
  List,
  Mail,
  Network,
  Phone,
  User,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { toast } from "sonner";
import { Page } from "@/app/(app)/_shell/page-frame";
import { MemberAvatar } from "@/components/ui/avatar";
import { ByWidth, FIRST_ROWS } from "@/components/ui/by-width";
import { buttonClass } from "@/components/ui/button";
import { Counter, StatusLabel } from "@/components/ui/label";
import { IconSegmentedControl } from "@/components/ui/segmented-control";
import { TYPE } from "@/components/ui/type";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { SearchField } from "@/components/ui/search-field";
import { mayCorrectAddress, onRestored } from "@/lib/navigation";
import { DESKTOP, TABLET_UP, useHydrated, useMedia } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import type { Roster, RosterMember } from "@/server/members/roster";
import {
  DirectoryChips,
  DirectoryFilterButton,
  directoryFilterCount,
  filterDirectory,
  type DirectoryChoices,
  type DirectoryFilter,
} from "./directory-filter";
import { searchDirectory } from "./directory-search";
import { PAGE_SIZES, Pagination, type PageSize } from "./pagination";
import { VIEW_COOKIE, type MembersView } from "./view-cookie";

// Phones and tablets show rows (or cards) that open the profile; desktop
// shows a table (or cards) where picking a member shows their basics in a
// column beside it. The tab, search and view live in the address, so a
// filtered list can be shared and survives a reload. The lists' photos are
// lazy, so the layout the styles hide never asks for them.

const OFFICERS = "officers";

const VIEWS = [
  { value: "list", label: "List", icon: List },
  { value: "cards", label: "Cards", icon: LayoutGrid },
] as const;

/** What the address asked for: `?tab=`, `?q=`, `?view=` and the filters. */
export type DirectoryAddress = {
  tab?: string;
  q?: string;
  view?: string;
  pnmClass?: string[];
  position?: string[];
  family?: string;
};

export function MembersDirectory({
  roster,
  canAdd,
  familyTree = false,
  remembered,
  address,
  choices,
}: {
  roster: Roster;
  canAdd: boolean;
  /** The family tree is on for the viewer, and they may see it. */
  familyTree?: boolean;
  /** The List or Cards choice kept on this device. */
  remembered: MembersView;
  address: DirectoryAddress;
  /** What the Filter offers; null when member filters are off. */
  choices: DirectoryChoices | null;
}) {
  const desktop = useMedia(DESKTOP);
  const tablet = useMedia(TABLET_UP);

  const tabs = useMemo(() => {
    const counted = roster.statuses.map((s) => ({
      value: s.id,
      label: s.pluralName,
      count: roster.members.filter((m) => m.status?.id === s.id).length,
    }));
    const officers = {
      value: OFFICERS,
      label: "Officers",
      count: roster.members.filter((m) => m.isOfficer).length,
    };
    return [...counted.slice(0, 1), officers, ...counted.slice(1)];
  }, [roster]);

  const [tab, setTab] = useState(
    () => tabs.find((t) => t.value === address.tab)?.value ?? tabs[0].value,
  );
  const [query, setQuery] = useState(address.q ?? "");
  const searchField = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<MembersView>(() =>
    address.view === "cards" || address.view === "list"
      ? address.view
      : remembered,
  );
  const [filter, setFilter] = useState<DirectoryFilter>(() => ({
    pnmClass: (address.pnmClass ?? []).filter((v) =>
      choices?.pnmClasses.includes(v),
    ),
    position: (address.position ?? []).filter((v) =>
      choices?.positions.includes(v),
    ),
    family: choices?.families?.some((f) => f.id === address.family)
      ? address.family!
      : "",
  }));
  const [size, setSize] = useState<PageSize>("50");
  const [page, setPage] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);

  // Keeps the tab, search and view in the address, so back, a refresh and
  // a shared link show the same list.
  useEffect(() => {
    const next = new URLSearchParams();
    if (tab !== tabs[0].value) next.set("tab", tab);
    if (query) next.set("q", query);
    next.set("view", view);
    for (const v of filter.pnmClass) next.append("pnmClass", v);
    for (const v of filter.position) next.append("position", v);
    if (filter.family) next.set("family", filter.family);
    const to = `/members?${next}`;
    const correct = () => {
      if (mayCorrectAddress(to)) window.history.replaceState(null, "", to);
    };
    correct();
    return onRestored(correct);
  }, [tab, query, view, tabs, filter]);

  const inTab = filterDirectory(
    roster.members.filter((m) =>
      tab === OFFICERS ? m.isOfficer : m.status?.id === tab,
    ),
    filter,
    choices?.familyOf ?? {},
  );
  const words = query.trim();
  // The open tab says how many it holds, until a search or filter cuts it down.
  const narrowed = words !== "" || directoryFilterCount(filter) > 0;
  const { here: found, others } = searchDirectory(
    filterDirectory(roster.members, filter, choices?.familyOf ?? {}),
    inTab,
    query,
    tabs.map((t) => t.value),
  );

  const perPage = size === "All" ? found.length : Number(size);
  const pageable = found.length > Number(PAGE_SIZES[0]);
  const pages = Math.max(1, Math.ceil(found.length / Math.max(perPage, 1)));
  const at = Math.min(page, pages - 1);
  // Only desktop turns pages.
  const shownFor = (wide: boolean) =>
    wide && pageable ? found.slice(at * perPage, (at + 1) * perPage) : found;

  const pickedMember = desktop
    ? roster.members.find((m) => m.id === picked)
    : undefined;

  function changeView(next: MembersView) {
    setView(next);
    document.cookie = `${VIEW_COOKIE}=${next}; path=/members; max-age=31536000; samesite=lax`;
  }

  /** On desktop a row or card picks the member; elsewhere its link opens the profile. */
  function open(m: RosterMember, e: MouseEvent) {
    if (!desktop || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) {
      return;
    }
    e.preventDefault();
    setPicked(m.id);
  }

  const tabLabel = tabs.find((t) => t.value === tab)?.label ?? "";
  const empty = words ? (
    <>
      No members match &ldquo;{words}&rdquo;.{" "}
      <button
        type="button"
        onClick={() => {
          setQuery("");
          searchField.current?.focus();
        }}
        className="text-link"
      >
        Clear search
      </button>
    </>
  ) : tab === OFFICERS ? (
    "No officers this term."
  ) : (
    // The designer's wording, e.g. "No associates this term."
    `No ${tabLabel.toLowerCase()} this term.`
  );

  return (
    <Page
      title="Members"
      width="full"
      actions={
        <>
          {familyTree && (
            <Link href="/members/family-tree" className={buttonClass()}>
              <Network aria-hidden />
              Family tree
            </Link>
          )}
          {canAdd && (
            <Link
              href="/members/new"
              className={buttonClass(
                "primary",
                "control",
                "max-md:w-10 max-md:px-0",
              )}
            >
              <UserPlus aria-hidden className="md:hidden" />
              <span className="max-md:sr-only">Add member</span>
            </Link>
          )}
        </>
      }
    >
      <div className="flex gap-6">
        <div className="min-w-0 flex-1">
          <UnderlineTabs
            label="Members by status"
            tabs={tabs}
            value={tab}
            onChange={(v) => {
              setTab(v);
              setPage(0);
              setPicked(null);
            }}
            className="border-b border-border-default max-md:-mx-4 max-md:px-4"
          />
          {/* Search works without JavaScript (the form
              sends ?q=); the tabs and the view switch don't, so say so. */}
          <noscript>
            <p className="mt-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
              Changing tabs and switching between List and Cards need
              JavaScript. Turn it on in your browser.
            </p>
          </noscript>
          <div className="my-4 flex flex-wrap items-center gap-2">
            <form
              action="/members"
              role="search"
              onSubmit={(e) => e.preventDefault()}
              className="max-w-160 min-w-32 flex-1"
            >
              {tab !== tabs[0].value && (
                <input type="hidden" name="tab" value={tab} />
              )}
              <input type="hidden" name="view" value={view} />
              <SearchField
                label="Search members"
                ref={searchField}
                name="q"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(0);
                }}
              />
            </form>
            <div className="flex max-w-full flex-wrap items-center gap-2">
              {choices && (
                <DirectoryFilterButton
                  wide={tablet}
                  choices={choices}
                  filter={filter}
                  count={found.length + others.length}
                  onChange={(next) => {
                    setFilter(next);
                    setPage(0);
                  }}
                />
              )}
              <IconSegmentedControl
                label="View"
                value={view}
                segments={VIEWS}
                onChange={changeView}
              />
            </div>
          </div>

          {choices && (
            <DirectoryChips
              choices={choices}
              filter={filter}
              onChange={(next) => {
                setFilter(next);
                setPage(0);
              }}
            />
          )}

          <ByWidth
            desktop={desktop}
            cut={found.length > FIRST_ROWS}
            // A row is about 65px tall, a card (two or more abreast) 120px each.
            reserve={
              Math.max(0, found.length - FIRST_ROWS) *
              (view === "cards" ? 120 : 70)
            }
          >
            {(wide, first) => {
              const members = first
                ? shownFor(wide).slice(0, FIRST_ROWS)
                : shownFor(wide);
              return (
                <>
                  {/* With nobody in the open tab, only the other tabs'
                    matches show. */}
                  {found.length === 0 && others.length > 0 ? null : view ===
                    "cards" ? (
                    <Cards
                      members={members}
                      total={narrowed ? found.length : null}
                      picked={pickedMember?.id ?? null}
                      onOpen={open}
                      empty={empty}
                    />
                  ) : wide ? (
                    <Table
                      total={narrowed ? found.length : null}
                      members={members}
                      picked={pickedMember?.id ?? null}
                      onOpen={open}
                      onPick={setPicked}
                      empty={empty}
                    />
                  ) : (
                    <Rows
                      total={narrowed ? found.length : null}
                      members={members}
                      empty={empty}
                    />
                  )}

                  {wide && pageable && (
                    <Pagination
                      size={size}
                      onSize={(s) => {
                        setSize(s);
                        setPage(0);
                      }}
                      from={at * perPage + 1}
                      to={Math.min((at + 1) * perPage, found.length)}
                      total={found.length}
                      onPrevious={at > 0 ? () => setPage(at - 1) : undefined}
                      onNext={
                        at < pages - 1 ? () => setPage(at + 1) : undefined
                      }
                    />
                  )}
                </>
              );
            }}
          </ByWidth>

          {others.length > 0 && (
            <OtherTabs
              // Each search starts at the first few again.
              key={`${tab} ${words}`}
              members={others}
              view={view}
              desktop={desktop}
              under={found.length > 0}
              picked={pickedMember?.id ?? null}
              onOpen={open}
              onPick={setPicked}
            />
          )}
        </div>

        {pickedMember && (
          <ChosenMember member={pickedMember} onClose={() => setPicked(null)} />
        )}
      </div>
    </Page>
  );
}

/** How many people on other tabs show before "Show 24 more". */
const OTHERS_SHOWN = 10;

/** A search's matches on the tabs that aren't open, each with their status. */
function OtherTabs({
  members,
  view,
  desktop,
  under,
  picked,
  onOpen,
  onPick,
}: {
  members: RosterMember[];
  view: MembersView;
  desktop: boolean;
  /** The open tab has matches too, above these. */
  under: boolean;
  picked: string | null;
  onOpen: (m: RosterMember, e: MouseEvent) => void;
  onPick: (id: string) => void;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? members : members.slice(0, OTHERS_SHOWN);
  const cards = view === "cards";
  const more = members.length > shown.length && (
    <button
      type="button"
      onClick={() => setAll(true)}
      aria-label={`Show more members, ${shown.length} of ${members.length} shown`}
      className={cn(
        "flex min-h-11 w-full items-center px-4 py-2 text-left text-link hover:bg-control-hover",
        cards
          ? "mt-3 rounded-md border border-border-default bg-canvas"
          : "rounded-b-md border-t border-border-muted",
      )}
    >
      Show more
    </button>
  );
  const heading = (
    <div
      className={cn(
        "flex items-center gap-2",
        cards
          ? "mb-3"
          : "rounded-t-md border-b border-border-default bg-canvas-subtle px-4 py-3",
      )}
    >
      <h2 id="other-tabs" className={TYPE.sectionTitle}>
        In other tabs
      </h2>
      <Counter>{members.length}</Counter>
    </div>
  );
  return (
    <section
      aria-labelledby="other-tabs"
      className={cn(
        under && "mt-4 lg:mt-6",
        !cards && "rounded-md border border-border-default bg-canvas",
      )}
    >
      {heading}
      {cards ? (
        <CardGrid members={shown} picked={picked} onOpen={onOpen} withStatus />
      ) : (
        <ByWidth desktop={desktop}>
          {(wide) =>
            wide ? (
              <TableRows
                members={shown}
                picked={picked}
                onOpen={onOpen}
                onPick={onPick}
                withStatus
              />
            ) : (
              <RowList members={shown} withStatus />
            )
          }
        </ByWidth>
      )}
      {more}
    </section>
  );
}

/**
 * Pronouns, then " · " and the PNM class: "she/her · Fall 2025". Someone on
 * another tab has their status first.
 */
const metadata = (m: RosterMember, withStatus = false) =>
  [withStatus && m.status?.name, m.pronouns, m.pnmClass]
    .filter(Boolean)
    .join(" · ");

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-border-default bg-canvas px-4 py-3 text-fg-muted">
      {children}
    </div>
  );
}

/** How many a search or filter found, or null while neither is on. */
type Found = number | null;

const foundWords = (total: number) =>
  total === 1 ? "1 member" : `${total} members`;

/** The list's box. It has a header only to say how many were found. */
function ListBox({
  total,
  children,
}: {
  total: Found;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-label="Members"
      className="rounded-md border border-border-default bg-canvas"
    >
      {total !== null && (
        <div className="rounded-t-md border-b border-border-default bg-canvas-subtle px-4 py-3">
          <h2 className={TYPE.sectionTitle}>{foundWords(total)}</h2>
        </div>
      )}
      {children}
    </section>
  );
}

/** Phones and tablets: one box of rows, each opening the profile. */
export function Rows({
  total = null,
  members,
  empty,
}: {
  total?: Found;
  members: RosterMember[];
  empty: React.ReactNode;
}) {
  if (members.length === 0) return <Empty>{empty}</Empty>;
  return (
    <ListBox total={total}>
      <RowList members={members} />
    </ListBox>
  );
}

function RowList({
  members,
  withStatus,
}: {
  members: RosterMember[];
  withStatus?: boolean;
}) {
  return (
    <ul className="divide-y divide-border-muted">
      {members.map((m) => (
        <li key={m.id}>
          <Link
            href={`/members/${m.id}`}
            className="flex min-h-14 items-center gap-3 px-4 py-3 focus-inside hover:bg-control-hover"
          >
            <MemberAvatar
              initials={m.initials}
              size={40}
              photoUrl={m.photoUrl}
              lazyPhoto
            />
            <span className="min-w-0 flex-1">
              <span className={cn("block truncate", TYPE.itemTitle)}>
                {m.name}
              </span>
              {metadata(m, withStatus) && (
                <span
                  className={cn("block truncate text-fg-muted", TYPE.small)}
                >
                  {metadata(m, withStatus)}
                </span>
              )}
            </span>
            <Positions positions={m.positions} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** The first position, and "+2" for the rest. */
function Positions({ positions }: { positions: string[] }) {
  if (positions.length === 0) return null;
  return (
    <span className="flex shrink-0 items-center gap-2">
      <StatusLabel>{positions[0]}</StatusLabel>
      {positions.length > 1 && (
        <span title={positions.join(", ")}>
          <StatusLabel>+{positions.length - 1}</StatusLabel>
        </span>
      )}
    </span>
  );
}

function copy(value: string) {
  void navigator.clipboard.writeText(value).then(
    () => toast.success("Copied."),
    () => toast.error("Couldn't copy. Select the text instead."),
  );
}

function CopyValue({ value, label }: { value: string | null; label: string }) {
  // Copying needs JavaScript; without it the value is plain text to select.
  const hydrated = useHydrated();
  if (!value) return null;
  if (!hydrated) return <span className="block truncate">{value}</span>;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        copy(value);
      }}
      aria-label={`Copy ${label} ${value}`}
      className="max-w-full truncate rounded-sm text-left hover:underline"
    >
      {value}
    </button>
  );
}

/** Desktop: a table in a box; a row picks the member. */
function Table({
  total,
  members,
  picked,
  onOpen,
  onPick,
  empty,
}: {
  total: Found;
  members: RosterMember[];
  picked: string | null;
  onOpen: (m: RosterMember, e: MouseEvent) => void;
  onPick: (id: string) => void;
  empty: React.ReactNode;
}) {
  return (
    <ListBox total={members.length > 0 ? total : null}>
      <TableRows
        members={members}
        picked={picked}
        onOpen={onOpen}
        onPick={onPick}
        empty={empty}
      />
    </ListBox>
  );
}

function TableRows({
  members,
  picked,
  onOpen,
  onPick,
  empty,
  withStatus,
}: {
  members: RosterMember[];
  picked: string | null;
  onOpen: (m: RosterMember, e: MouseEvent) => void;
  onPick: (id: string) => void;
  empty?: React.ReactNode;
  /** A Status column after Name. */
  withStatus?: boolean;
}) {
  const head = cn("h-9 px-4 text-left font-semibold text-fg-muted", TYPE.label);
  return (
    <div className="overflow-x-auto rounded-md">
      <table className="w-full border-collapse">
        <thead className="bg-canvas-subtle">
          <tr className="border-b border-border-default">
            <th scope="col" className={head}>
              Name
            </th>
            {withStatus && (
              <th scope="col" className={head}>
                Status
              </th>
            )}
            <th scope="col" className={head}>
              Position
            </th>
            <th scope="col" className={head}>
              PNM class
            </th>
            <th scope="col" className={head}>
              Phone
            </th>
            <th scope="col" className={head}>
              Email
            </th>
          </tr>
        </thead>
        <tbody>
          {members.length === 0 && (
            <tr>
              <td colSpan={5} className="px-4 py-3 text-fg-muted">
                {empty}
              </td>
            </tr>
          )}
          {members.map((m) => {
            const current = m.id === picked;
            return (
              <tr
                key={m.id}
                data-state={current ? "selected" : undefined}
                onClick={() => onPick(m.id)}
                className={cn(
                  "h-11 cursor-pointer border-b border-border-muted last:border-b-0 hover:bg-control-hover",
                  current && "bg-control-hover",
                )}
              >
                <td className="px-4 py-2">
                  <Link
                    href={`/members/${m.id}`}
                    aria-current={current || undefined}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpen(m, e);
                    }}
                    className="flex items-center gap-2"
                  >
                    <MemberAvatar
                      initials={m.initials}
                      size={24}
                      photoUrl={m.photoUrl}
                      lazyPhoto
                    />
                    <span className="font-semibold whitespace-nowrap">
                      {m.name}
                    </span>
                    {m.pronouns && (
                      <span className={cn("text-fg-muted", TYPE.small)}>
                        {m.pronouns}
                      </span>
                    )}
                  </Link>
                </td>
                {withStatus && (
                  <td className="px-4 py-2 whitespace-nowrap">
                    {m.status?.name}
                  </td>
                )}
                <td className="px-4 py-2">
                  <Positions positions={m.positions} />
                </td>
                <td className="px-4 py-2 whitespace-nowrap">{m.pnmClass}</td>
                <td className="px-4 py-2 whitespace-nowrap tabular-nums">
                  <CopyValue value={m.phone} label="phone" />
                </td>
                <td className="max-w-64 px-4 py-2">
                  <CopyValue value={m.email} label="email" />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Face-first grid for putting names to faces: the whole card links to the member. */
export function Cards({
  members,
  total,
  picked,
  onOpen,
  empty,
}: {
  members: RosterMember[];
  total: Found;
  picked: string | null;
  onOpen: (m: RosterMember, e: MouseEvent) => void;
  empty: React.ReactNode;
}) {
  if (members.length === 0) return <Empty>{empty}</Empty>;
  return (
    <section aria-label="Members">
      {total !== null && (
        <h2 className={cn("mb-3", TYPE.sectionTitle)}>{foundWords(total)}</h2>
      )}
      <CardGrid members={members} picked={picked} onOpen={onOpen} />
    </section>
  );
}

function CardGrid({
  members,
  picked,
  onOpen,
  withStatus,
}: {
  members: RosterMember[];
  picked: string | null;
  onOpen: (m: RosterMember, e: MouseEvent) => void;
  withStatus?: boolean;
}) {
  return (
    <ul className="grid grid-cols-2 gap-3 md:grid-cols-[repeat(auto-fill,minmax(184px,1fr))] md:gap-4">
      {members.map((m) => (
        <li key={m.id} className="flex">
          <Link
            href={`/members/${m.id}`}
            aria-current={m.id === picked || undefined}
            onClick={(e) => onOpen(m, e)}
            className={cn(
              "flex w-full flex-col items-center rounded-md border border-border-default bg-canvas px-2 pt-4 pb-3 text-center hover:bg-control-hover md:px-3 md:pt-5 md:pb-4",
              m.id === picked && "bg-control-hover",
            )}
          >
            <MemberAvatar
              initials={m.initials}
              size={96}
              photoUrl={m.photoUrl}
              lazyPhoto
            />
            <span className="mt-3 font-semibold break-words">{m.name}</span>
            {withStatus && m.status && (
              <span className={cn("w-full truncate text-fg-muted", TYPE.small)}>
                {m.status.name}
              </span>
            )}
            {m.pronouns && (
              <span className={cn("w-full truncate text-fg-muted", TYPE.small)}>
                {m.pronouns}
              </span>
            )}
            {m.pnmClass && (
              <span className={cn("w-full truncate text-fg-muted", TYPE.small)}>
                {m.pnmClass} PNM class
              </span>
            )}
            {m.positions[0] && (
              <span className="mt-2">
                <StatusLabel>{m.positions[0]}</StatusLabel>
              </span>
            )}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Desktop: the chosen member's basics beside the list. */
function ChosenMember({
  member: m,
  onClose,
}: {
  member: RosterMember;
  onClose: () => void;
}) {
  return (
    <aside aria-label="Chosen member" className="w-(--side-column) shrink-0">
      <div className="relative rounded-md border border-border-default bg-canvas p-4">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className={buttonClass("invisible", "icon", "absolute top-2 right-2")}
        >
          <X aria-hidden />
        </button>
        <div className="flex flex-col items-center text-center">
          <MemberAvatar initials={m.initials} size={96} photoUrl={m.photoUrl} />
          <p className="mt-3 text-base leading-6 font-semibold">{m.name}</p>
          {m.pronouns && (
            <p className={cn("text-fg-muted", TYPE.small)}>{m.pronouns}</p>
          )}
          {(m.status || m.positions.length > 0) && (
            <p className="mt-2 flex flex-wrap justify-center gap-2">
              {m.status && <StatusLabel>{m.status.name}</StatusLabel>}
              {m.positions.map((p) => (
                <StatusLabel key={p}>{p}</StatusLabel>
              ))}
            </p>
          )}
        </div>
        <ul className="mt-4 flex flex-col gap-2">
          {m.pnmClass && <Fact icon={Users}>{m.pnmClass} PNM class</Fact>}
          {m.phone && (
            <Fact icon={Phone}>
              <CopyValue value={m.phone} label="phone" />
            </Fact>
          )}
          {m.email && (
            <Fact icon={Mail}>
              <CopyValue value={m.email} label="email" />
            </Fact>
          )}
        </ul>
        <Link
          href={`/members/${m.id}`}
          className={buttonClass("default", "control", "mt-4 w-full")}
        >
          <User aria-hidden />
          View profile
        </Link>
      </div>
    </aside>
  );
}

function Fact({
  icon: Icon,
  children,
}: {
  icon: typeof Users;
  children: React.ReactNode;
}) {
  return (
    <li className="flex min-w-0 items-center gap-3">
      <Icon aria-hidden className="size-4 shrink-0 text-fg-muted" />
      <span className="min-w-0 truncate">{children}</span>
    </li>
  );
}
