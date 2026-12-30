"use client";

import {
  Check,
  ChevronDown,
  Ellipsis,
  List,
  Maximize,
  Minimize,
  Network,
  PanelRightClose,
  PanelRightOpen,
  Settings,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Page } from "@/app/(app)/_shell/page-frame";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button, buttonClass } from "@/components/ui/button";
import { ByWidth } from "@/components/ui/by-width";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SearchField } from "@/components/ui/search-field";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { IconSegmentedControl } from "@/components/ui/segmented-control";
import { TYPE } from "@/components/ui/type";
import {
  drawTree,
  familyName,
  indexTree,
  lineName,
  type Scope,
  type TreeData,
  type TreeIndex,
} from "@/lib/family-tree";
import { showOption } from "@/lib/show-option";
import { DESKTOP, TABLET_UP, useHydrated, useMedia } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import { CARD_HEIGHT, Diagram, PANEL_WIDTH } from "./diagram";
import { EditLinks } from "./edit-links";
import { NeedsJavaScript } from "./needs-javascript";
import {
  addressOf,
  Families,
  FamilyLines,
  MemberRows,
  Path,
  type Go,
} from "./list-view";
import {
  BigsAndLittles,
  box,
  EditButtons,
  FamilyFacts,
  PersonCard,
} from "./person";
import { VIEW_COOKIE, type TreeViewName } from "./view-cookie";

// The family tree page. Which member or family it's on lives in the address,
// so Back goes back up the tree and a link opens it where it was.

const TITLE = "Family tree";

const VIEWS = [
  { value: "tree", label: "Tree", icon: Network },
  { value: "list", label: "List", icon: List },
] as const;

export function FamilyTreeScreen({
  data,
  viewerId,
  canEdit,
  canManage,
  remembered,
}: {
  data: TreeData;
  viewerId: string;
  canEdit: boolean;
  canManage: boolean;
  remembered: TreeViewName;
}) {
  const index = useMemo(() => indexTree(data), [data]);
  const params = useSearchParams();
  const desktop = useMedia(DESKTOP);
  const tablet = useMedia(TABLET_UP);
  // Until the scripts run the width isn't known, so what differs by width is
  // drawn for both, and the styles show what fits.
  const hydrated = useHydrated();

  const asked = params.get("member");
  const askedMember = asked && index.people.has(asked) ? asked : null;
  const askedFamily = params.get("family");
  const inALine = (id: string) =>
    index.lines.some((l) => l.memberIds.includes(id));

  // Opened plainly: on whoever is looking, in their family.
  const focus =
    askedMember ??
    (askedFamily === null && inALine(viewerId) ? viewerId : null);
  // Without families every line is in none, so that's the whole tree.
  const linesOnly = !!data.linesOnly;
  const scope: Scope = linesOnly
    ? "none"
    : askedFamily &&
        (askedFamily === "all" ||
          askedFamily === "none" ||
          index.families.has(askedFamily))
      ? askedFamily
      : focus
        ? (index.familyOf(focus)?.id ?? "none")
        : "all";

  const [view, setView] = useState<TreeViewName>(remembered);
  const [chosen, setChosen] = useState<{ key: string; id: string } | null>(
    null,
  );
  const [panelHidden, setPanelHidden] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState<{
    id: string;
    side: "bigs" | "littles";
  } | null>(null);
  const [familySheet, setFamilySheet] = useState(false);
  const expandButton = useRef<HTMLButtonElement>(null);
  const exitButton = useRef<HTMLButtonElement>(null);

  const go: Go = (to) => {
    setChosen(null);
    window.history.pushState(null, "", addressOf(to));
  };

  function changeView(next: TreeViewName) {
    setView(next);
    document.cookie = `${VIEW_COOKIE}=${next}; path=/members/family-tree; max-age=31536000; samesite=lax`;
  }

  const cardHeight = desktop ? CARD_HEIGHT.desktop : CARD_HEIGHT.touch;
  const drawing = useMemo(
    () => drawTree(index, scope, cardHeight, focus),
    [index, scope, cardHeight, focus],
  );

  // The chosen person, while they're still in what's drawn.
  const node = chosen
    ? (drawing.nodes.find((n) => n.key === chosen.key) ??
      drawing.nodes.find((n) => n.id === chosen.id))
    : undefined;
  const panel = tablet && !!node && !panelHidden;

  function leaveExpanded() {
    setExpanded(false);
    requestAnimationFrame(() => expandButton.current?.focus());
  }

  useEffect(() => {
    if (!expanded) return;
    exitButton.current?.focus();
    // A dialog or sheet over the tree takes Escape first.
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) leaveExpanded();
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [expanded]);

  const scopeName = linesOnly
    ? TITLE
    : scope === "all"
      ? "All families"
      : familyName(index.families.get(scope) ?? null);

  const empty = data.links.length === 0 && !askedMember;

  const picker = !linesOnly && (
    <FamilyPicker
      index={index}
      scope={scope}
      canManage={canManage}
      phone={!tablet}
      onPick={(family) => go({ family })}
    />
  );
  const search = (
    <FindMember
      index={index}
      scope={linesOnly ? "all" : scope}
      onFind={(member) => {
        const here = scope !== "all" && index.membersOf(scope).includes(member);
        go({
          member,
          family: here ? scope : (index.familyOf(member)?.id ?? "none"),
        });
        setPanelHidden(false);
        setChosen({ key: "", id: member });
      }}
    />
  );
  const segmented = (
    <IconSegmentedControl
      label="View"
      value={view}
      segments={VIEWS}
      onChange={changeView}
    />
  );

  const toolbar = (
    <div className="flex flex-wrap items-center gap-2">
      {picker}
      {/* The family button grows only once it has a line to itself. */}
      <div className="flex grow-9999 basis-0 items-center gap-2">
        <div className="min-w-32 flex-1 lg:max-w-80">{search}</div>
        {(!hydrated || tablet) && (
          <div className="contents max-md:hidden">{segmented}</div>
        )}
        {view === "tree" && !empty && (
          <Button
            ref={expandButton}
            aria-label="Expand"
            onClick={() => setExpanded(true)}
            className="ml-auto max-md:size-9 max-md:p-0"
          >
            <Maximize aria-hidden />
            <span className="max-md:hidden">Expand</span>
          </Button>
        )}
      </div>
    </div>
  );

  const manage = canManage && (
    <Link
      href="/members/family-tree/families"
      aria-label="Manage families"
      className={buttonClass("default", "control", "max-md:w-10 max-md:px-0")}
    >
      <Settings aria-hidden />
      <span className="max-md:sr-only">Manage families</span>
    </Link>
  );

  const edit = (side: "bigs" | "littles", id: string) =>
    setEditing({ id, side });

  /** The person card, their bigs and littles, and Edit. */
  const person = (id: string, stacked: boolean) => (
    <>
      <PersonCard index={index} id={id} viewerId={viewerId} />
      <BigsAndLittles index={index} id={id} />
      {canEdit && (
        <EditButtons
          index={index}
          id={id}
          stacked={stacked}
          onEdit={(side) => edit(side, id)}
        />
      )}
    </>
  );

  /** A family's facts, for the line someone is drawn in. */
  const familyOfNode = (rootId: string) => (
    <FamilyFacts
      index={index}
      rootId={rootId}
      familyId={index.familyIdOfLine(rootId)}
      onAllLines={(family) => {
        changeView("list");
        setExpanded(false);
        go({ family });
      }}
    />
  );

  const emptyState = (
    <div
      className={cn(
        box,
        "flex flex-col items-center gap-1 px-4 py-8 text-center",
      )}
    >
      <Network aria-hidden className="size-6 text-fg-muted" />
      <p className={TYPE.sectionTitle}>No family tree yet</p>
      <p className="text-fg-muted">
        {canEdit
          ? "Find a member above, then add their big. Bigs can also be added from a member's profile."
          : "Officers haven't added any bigs yet."}
      </p>
    </div>
  );

  const diagram = (className: string, style?: CSSProperties) => (
    <div className={cn("relative", className)} style={style}>
      {/* Desktop's cards are shorter. */}
      <ByWidth desktop={desktop}>
        {(wide) => {
          const height = wide ? CARD_HEIGHT.desktop : CARD_HEIGHT.touch;
          return (
            <Diagram
              index={index}
              drawing={
                height === cardHeight
                  ? drawing
                  : drawTree(index, scope, height, focus)
              }
              cardHeight={height}
              viewerId={viewerId}
              chosen={node?.key ?? null}
              onChoose={(n) => {
                setPanelHidden(false);
                setChosen({ key: n.key, id: n.id });
              }}
              focusId={focus}
              inset={panel ? PANEL_WIDTH : 0}
              className="h-full"
            />
          );
        }}
      </ByWidth>
      {tablet && node && panelHidden && (
        <Button
          className="absolute top-3 right-3"
          onClick={() => setPanelHidden(false)}
        >
          <PanelRightOpen aria-hidden />
          Show details
        </Button>
      )}
      {panel && (
        <aside
          aria-label="Details"
          className="absolute inset-y-0 right-0 flex flex-col border-l border-border-default bg-canvas"
          style={{ width: PANEL_WIDTH }}
        >
          <div className="flex h-14 shrink-0 items-center justify-between border-b border-border-default px-4 lg:h-12">
            <p className={cn("font-semibold text-fg-muted", TYPE.small)}>
              Details
            </p>
            <Button onClick={() => setPanelHidden(true)}>
              <PanelRightClose aria-hidden />
              Hide details
            </Button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4 *:shrink-0">
            {person(node!.id, true)}
            <div className="mt-3">{familyOfNode(node!.rootId)}</div>
          </div>
        </aside>
      )}
    </div>
  );

  function list() {
    // Phones hide a long path's middle: by the styles until the width is known.
    const shorten = hydrated ? !tablet : "phones";
    const member = askedMember ?? (askedFamily === null ? focus : null);
    if (!member) {
      const steps = [{ label: scopeName, to: { family: scope } }];
      return (
        <div className="flex max-w-[960px] flex-col gap-3">
          {!linesOnly && <Path steps={steps} go={go} shorten={shorten} />}
          {scope === "all" ? (
            <Families index={index} go={go} />
          ) : (
            <FamilyLines index={index} scope={scope} go={go} />
          )}
        </div>
      );
    }
    const familyId = index.familyOf(member)?.id ?? null;
    const steps = [
      ...(linesOnly
        ? []
        : [
            {
              label: familyName(index.families.get(familyId ?? "") ?? null),
              to: { family: familyId ?? "none" },
            },
          ]),
      ...index.pathTo(member).map((id) => ({
        label: index.people.get(id)!.name,
        to: { member: id },
      })),
    ];
    return (
      <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1fr)_var(--side-column)] lg:gap-x-6 tablet-side:grid tablet-side:grid-cols-[minmax(0,1fr)_256px] tablet-side:gap-x-6">
        <div className="flex min-w-0 flex-col gap-3">
          <Path steps={steps} go={go} shorten={shorten} />
          {/* Desktop shows the littles' littles too. */}
          <ByWidth desktop={desktop}>
            {(wide) => (
              <MemberRows
                index={index}
                id={member}
                viewerId={viewerId}
                depth={wide ? 2 : 1}
                go={go}
              />
            )}
          </ByWidth>
        </div>
        <div className="flex flex-col gap-3">
          {person(member, false)}
          <div className="mt-1 md:mt-3">
            {familyOfNode(index.rootOf(member))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <Page
      title={TITLE}
      width={view === "tree" ? "full" : "list"}
      actions={
        <>
          {(!hydrated || !tablet) && (
            <div className="contents md:hidden">{segmented}</div>
          )}
          {manage}
        </>
      }
    >
      <NeedsJavaScript />
      <div className="flex flex-col gap-3">
        {toolbar}
        {empty ? (
          emptyState
        ) : view === "list" ? (
          list()
        ) : !expanded ? (
          <FillScreen>
            {(height) =>
              diagram(
                // Phones and tablets: edge to edge, with no box.
                "max-lg:-mx-4 md:max-lg:-mx-6 md:max-lg:-mb-6 lg:overflow-hidden lg:rounded-md lg:border lg:border-border-default",
                { height },
              )
            }
          </FillScreen>
        ) : null}
      </div>

      {expanded && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${scopeName}, expanded`}
          className="fixed inset-0 z-40 flex flex-col bg-canvas"
        >
          <div className="flex h-14 shrink-0 items-center gap-3 border-b border-border-default bg-canvas-subtle px-4 lg:h-12">
            <h2 className={cn(TYPE.sectionTitle, "min-w-0 truncate")}>
              {scopeName}
            </h2>
            <span className="ml-auto flex items-center gap-3">
              <span
                className={cn("hidden text-fg-muted lg:inline", TYPE.small)}
              >
                Esc to exit
              </span>
              <Button ref={exitButton} onClick={leaveExpanded}>
                <Minimize aria-hidden />
                Exit
              </Button>
            </span>
          </div>
          {diagram("min-h-0 flex-1")}
        </div>
      )}

      {/* Phones: choosing a person opens a sheet. */}
      {!tablet && node && view === "tree" && !editing && !familySheet && (
        <Dialog open onOpenChange={(open) => !open && setChosen(null)}>
          <DialogContent
            title={index.people.get(node.id)!.name}
            hideX
            footer={<Button onClick={() => setChosen(null)}>Close</Button>}
          >
            <div className="flex flex-col gap-3">
              {!linesOnly && (
                <div className="flex justify-end">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="icon" aria-label="More">
                        <Ellipsis aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => setFamilySheet(true)}>
                        Family
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              )}
              {person(node.id, false)}
            </div>
          </DialogContent>
        </Dialog>
      )}
      {familySheet && node && (
        <Dialog open onOpenChange={(open) => !open && setFamilySheet(false)}>
          <DialogContent
            title={familyName(
              index.families.get(index.familyIdOfLine(node.rootId) ?? "") ??
                null,
            )}
            hideX
            footer={
              <Button onClick={() => setFamilySheet(false)}>Close</Button>
            }
          >
            {familyOfNode(node.rootId)}
          </DialogContent>
        </Dialog>
      )}
      {editing && (
        <EditLinks
          index={index}
          id={editing.id}
          side={editing.side}
          canManage={canManage}
          onClose={() => setEditing(null)}
        />
      )}
    </Page>
  );
}

/**
 * Gives its child the height left on screen under it: down to the tab bar on
 * phones, the bottom on tablets, and 16px from it on desktop.
 */
function FillScreen({ children }: { children: (height: string) => ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState("60dvh");
  useLayoutEffect(() => {
    const measure = () => {
      const el = ref.current!;
      const desktop = window.matchMedia(DESKTOP).matches;
      const tablet = window.matchMedia(TABLET_UP).matches;
      const main = el.closest("main");
      // Under it on desktop, the room the Messages bar takes.
      const bar = document.querySelector<HTMLElement>(
        "[data-messages-bar-room]",
      );
      const below = desktop
        ? 16 + (bar?.offsetHeight ?? 0)
        : tablet || !main
          ? 0
          : parseFloat(getComputedStyle(main).paddingBottom);
      const top = el.getBoundingClientRect().top + window.scrollY;
      setHeight(
        `max(${desktop ? 480 : 320}px, calc(100dvh - ${Math.ceil(top + below)}px))`,
      );
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
    // After every render: what's above it changes once the screen's width is
    // known, and the same height again changes nothing.
  });
  return <div ref={ref}>{children(height)}</div>;
}

/** "Family: Phoenix" and its menu: a popover, or a sheet on phones. */
function FamilyPicker({
  index,
  scope,
  canManage,
  phone,
  onPick,
}: {
  index: TreeIndex;
  scope: Scope;
  canManage: boolean;
  phone: boolean;
  onPick: (scope: Scope) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const value =
    scope === "all"
      ? "All families"
      : scope === "none"
        ? "No family"
        : index.families.get(scope)!.name;
  const everyone = index.count(index.data.people.map((p) => p.id));
  const rows = [
    { scope: "all", name: "All families", count: everyone },
    ...index.data.families.map((f) => ({
      scope: f.id,
      name: familyName(f),
      count: index.count(index.membersOf(f.id)),
    })),
    {
      scope: "none",
      name: "No family",
      count: index.count(index.membersOf("none")),
    },
  ].filter((r) => r.name.toLowerCase().includes(search.trim().toLowerCase()));

  const button = (props: object) => (
    <Button
      aria-label={`Family: ${value}`}
      className="h-auto max-w-full px-3 max-lg:min-h-9 max-lg:grow max-lg:py-1 max-lg:whitespace-normal md:h-auto md:max-lg:min-h-10 lg:max-w-70"
      {...props}
    >
      <span className="font-normal text-fg-muted">Family:</span>
      <span className="min-w-0 text-left font-semibold max-lg:wrap-anywhere lg:truncate">
        {value}
      </span>
      <ChevronDown aria-hidden />
    </Button>
  );

  const menu: ReactNode = (
    <div>
      {index.data.families.length > 6 && (
        <SearchField
          label="Find a family"
          className="mb-2"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      )}
      <ul>
        {rows.map((r) => (
          <li key={r.scope}>
            <button
              type="button"
              aria-pressed={r.scope === scope}
              onClick={() => {
                setOpen(false);
                onPick(r.scope);
              }}
              className="flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left hover:bg-control-hover md:max-lg:min-h-11 lg:min-h-8"
            >
              <span className="size-4">
                {r.scope === scope && <Check aria-hidden className="size-4" />}
              </span>
              <span className="min-w-0 flex-1 truncate">{r.name}</span>
              <span className="rounded-full bg-counter-bg px-1.5 text-xs">
                {r.count}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {canManage && (
        <Link
          href="/members/family-tree/families"
          className="mt-1 flex min-h-10 items-center gap-2 border-t border-border-muted px-2 lg:min-h-8"
        >
          <Settings aria-hidden className="size-4 text-fg-muted" />
          Manage families
        </Link>
      )}
    </div>
  );

  if (phone) {
    return (
      <>
        {button({ onClick: () => setOpen(true) })}
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent
            title="Choose a family"
            hideX
            footer={<Button onClick={() => setOpen(false)}>Close</Button>}
          >
            {menu}
          </DialogContent>
        </Dialog>
      </>
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{button({})}</PopoverTrigger>
      <PopoverContent align="start" className="w-[296px] p-2">
        {menu}
      </PopoverContent>
    </Popover>
  );
}

const MAX_FOUND = 20;

/** "Find a member" in the chosen family. */
function FindMember({
  index,
  scope,
  onFind,
}: {
  index: TreeIndex;
  scope: Scope;
  onFind: (id: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [active, setActive] = useState(0);
  const needle = search.trim().toLocaleLowerCase();
  const inScope = scope === "all" ? null : new Set(index.membersOf(scope));
  const found = needle
    ? index.data.people.filter(
        (p) =>
          !p.gone &&
          (!inScope || inScope.has(p.id)) &&
          (p.name.toLocaleLowerCase().startsWith(needle) ||
            p.name
              .toLocaleLowerCase()
              .split(/\s+/)
              .some((w) => w.startsWith(needle))),
      )
    : [];
  const shown = found.slice(0, MAX_FOUND);

  function choose(id: string) {
    setSearch("");
    setActive(0);
    onFind(id);
  }

  function key(e: KeyboardEvent) {
    if (e.key === "Escape") setSearch("");
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const to = active + (e.key === "ArrowDown" ? 1 : -1);
      const next = Math.max(0, Math.min(to, shown.length - 1));
      setActive(next);
      if (shown[next]) showOption(`found-${shown[next].id}`);
    } else if (e.key === "Enter" && shown[active]) {
      e.preventDefault();
      choose(shown[active].id);
    }
  }

  return (
    <div className="relative max-w-160">
      <SearchField
        label="Find a member"
        type="text"
        role="combobox"
        aria-expanded={!!needle}
        aria-controls="found-members"
        aria-autocomplete="list"
        aria-activedescendant={
          shown[active] ? `found-${shown[active].id}` : undefined
        }
        autoComplete="off"
        value={search}
        onChange={(e) => {
          setSearch(e.target.value);
          setActive(0);
        }}
        onKeyDown={key}
      />
      {needle && (
        <div className="absolute top-full right-0 z-30 mt-1 max-h-[360px] w-max max-w-[80vw] min-w-full overflow-y-auto rounded-md border border-border-default bg-canvas shadow-overlay">
          <ul id="found-members" role="listbox" aria-label="Members found">
            {shown.map((p, i) => (
              <li
                key={p.id}
                id={`found-${p.id}`}
                role="option"
                aria-selected={i === active}
                onClick={() => choose(p.id)}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center gap-2 px-3 py-1",
                  i === active && "bg-control-hover",
                )}
              >
                <MemberAvatar
                  initials={p.initials}
                  size={24}
                  photoUrl={p.photoUrl}
                />
                <span className="min-w-0">
                  <span className="block truncate">{p.name}</span>
                  <span className={cn("block text-fg-muted", TYPE.small)}>
                    {[
                      p.pnmClass,
                      lineName(index.people.get(index.rootOf(p.id))!),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          {found.length === 0 && (
            <p className="px-3 py-2">
              No members match &quot;{search.trim()}&quot;.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
