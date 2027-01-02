"use client";

import {
  Banknote,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  CalendarDays,
  ChartColumn,
  ClipboardList,
  ExternalLink,
  Flag,
  Folder,
  FolderCog,
  Gauge,
  House,
  Inbox,
  BadgeCheck,
  KeyRound,
  ListChecks,
  ListOrdered,
  Mail,
  Megaphone,
  MessageSquare,
  Network,
  Newspaper,
  ScrollText,
  Server,
  Settings,
  Shield,
  ShoppingBag,
  SquarePen,
  ToggleRight,
  UserPlus,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  createContext,
  use,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { ServiceLogo } from "@/components/service-logo";
import { cn } from "@/lib/utils";
import type { MenuGroup, MenuIcon, MenuItem } from "@/server/menu";
import { Counter } from "@/components/ui/label";
import { BellBadge } from "./bell";
import type { Shell } from "./load";
import { SERVICES_LIST_COOKIE } from "./sidebar-cookie";
import { countWords, useMessagesCount, withCount } from "./messages-count";

// The icon for each destination, the same in the sidebar, the rail and the
// phone drawer.
export const ICONS: Record<MenuIcon, LucideIcon> = {
  house: House,
  server: Server,
  "calendar-days": CalendarDays,
  "list-checks": ListChecks,
  wallet: Wallet,
  users: Users,
  "list-ordered": ListOrdered,
  folder: Folder,
  megaphone: Megaphone,
  newspaper: Newspaper,
  "shopping-bag": ShoppingBag,
  inbox: Inbox,
  "calendar-clock": CalendarClock,
  "clipboard-list": ClipboardList,
  banknote: Banknote,
  "chart-column": ChartColumn,
  mail: Mail,
  "square-pen": SquarePen,
  "folder-cog": FolderCog,
  "user-plus": UserPlus,
  network: Network,
  "key-round": KeyRound,
  "badge-check": BadgeCheck,
  "scroll-text": ScrollText,
  "external-link": ExternalLink,
  gauge: Gauge,
  shield: Shield,
  "toggle-right": ToggleRight,
  settings: Settings,
  "message-square": MessageSquare,
  flag: Flag,
};

const ShellContext = createContext<Shell | null>(null);

/** A page just tapped, and the page it was tapped from. */
type Tapped = { href: string; from: string };
const TappedContext = createContext<{
  tapped: Tapped | null;
  setTapped: (t: Tapped) => void;
}>({ tapped: null, setTapped: () => {} });

export function ShellProvider({
  shell,
  children,
}: {
  shell: Shell;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [tapped, setTapped] = useState<Tapped | null>(null);
  const [seen, setSeen] = useState(pathname);
  // Any change of address ends the mark, so going Back never revives it.
  if (seen !== pathname) {
    setSeen(pathname);
    setTapped(null);
  }
  return (
    <ShellContext value={shell}>
      <TappedContext value={{ tapped, setTapped }}>{children}</TappedContext>
    </ShellContext>
  );
}

/**
 * A nav item's onClick that marks its page as current at once, without waiting
 * for the new page to render on the server. The mark ends when the address
 * changes.
 */
export function useMarkTapped(href: string) {
  const pathname = usePathname();
  const { setTapped } = use(TappedContext);
  return (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    setTapped({ href, from: pathname });
  };
}

export function useShell(): Shell {
  const shell = use(ShellContext);
  if (!shell) throw new Error("useShell is only for pages inside the shell.");
  return shell;
}

/** The current page is the menu page with the longest address that starts it. */
export function useCurrentHref(): string | null {
  const pathname = usePathname();
  const { tapped } = use(TappedContext);
  const all = useShell()
    .menu.flatMap((g) => g.items)
    .map((i) => i.href);
  // A tapped page is current as soon as it's tapped, until the address moves.
  if (tapped && tapped.from === pathname && all.includes(tapped.href)) {
    return tapped.href;
  }
  // The system admin's Help is below System's address but isn't System.
  if (pathname === "/system/help") return null;
  // Membership's other pages aren't below its address, but they are part of
  // it, not of Members.
  const path =
    all.includes("/members/manage") &&
    /^\/members\/(invitations|removed|import|update)(\/|$)/.test(pathname)
      ? "/members/manage"
      : pathname;
  const hrefs = all.filter(
    (h) => h === path || (h !== "/" && path.startsWith(`${h}/`)),
  );
  return hrefs.sort((a, b) => b.length - a.length)[0] ?? null;
}

/**
 * The menu as a list of nav items under group headings: the desktop sidebar,
 * the phone drawer and the tablet's More.
 */
export function NavGroups({
  groups,
  size,
  iconsOnly = false,
  onNavigate,
}: {
  groups: MenuGroup[];
  /** Nav item height: 32px in the sidebar, 40px in the drawer, 44px in More. */
  size: "sidebar" | "drawer" | "more";
  iconsOnly?: boolean;
  onNavigate?: () => void;
}) {
  const current = useCurrentHref();
  return groups.map((group, i) => (
    <div key={group.heading ?? "top"}>
      {group.heading &&
        (iconsOnly ? (
          <hr className="my-2 border-border-muted" />
        ) : (
          <h2
            className={cn(
              "px-2 pb-1 text-xs leading-4.5 font-semibold text-fg-muted md:text-sm md:leading-5 lg:text-xs lg:leading-4.5",
              i > 0 && "pt-4",
              // Lined up with the icons under it.
              size === "sidebar" && "px-[min(0.5rem,8px)]",
            )}
          >
            {group.heading}
          </h2>
        ))}
      {/* 4px apart, so the current item's background never meets the hovered one's. */}
      <ul className="flex flex-col gap-1">
        {group.items.map((item) => (
          <li key={item.href}>
            {item.href === SERVICES_HREF && !iconsOnly && size !== "more" ? (
              <ServicesNavItem
                item={item}
                size={size}
                current={item.href === current}
                onNavigate={onNavigate}
              />
            ) : (
              <NavLink
                item={item}
                size={size}
                iconsOnly={iconsOnly}
                current={item.href === current}
                onNavigate={onNavigate}
              />
            )}
          </li>
        ))}
      </ul>
    </div>
  ));
}

// One line of text sits in the middle of the item's height, and its icon stays
// level with the first line when the name takes more.
const HEIGHT = {
  // The sidebar is narrow, so with larger text its gaps stay as they are and
  // leave the room to the names.
  sidebar:
    "min-h-8 gap-[min(0.5rem,8px)] px-[min(0.5rem,8px)] py-[calc((2rem-1lh)/2)]",
  drawer: "min-h-10 py-[calc((2.5rem-1lh)/2)]",
  more: "min-h-11 py-[calc((2.75rem-1lh)/2)]",
};

/** An icon and a name that wraps rather than being cut short. */
export const navItem = (size: keyof typeof HEIGHT) =>
  cn(
    "flex items-start gap-2 rounded-md px-2 wrap-anywhere hover:bg-control-hover [&>svg]:h-[1lh] [&>svg]:w-4 [&>svg]:shrink-0",
    HEIGHT[size],
  );

const SERVICES_HREF = "/system/services";

/**
 * Services, which opens to list every service under it, so each is a press
 * away from any page. The name opens the Services page and the arrow shows or
 * hides the list, so looking at the list never leaves the page. The list
 * starts open on Services and a service's page; once the arrow is pressed,
 * this browser keeps that choice.
 */
function ServicesNavItem({
  item,
  size,
  current,
  onNavigate,
}: {
  item: MenuItem;
  size: "sidebar" | "drawer";
  current: boolean;
  onNavigate?: () => void;
}) {
  const { services } = useShell();
  const pathname = usePathname();
  const onServices =
    pathname === SERVICES_HREF || pathname.startsWith(`${SERVICES_HREF}/`);
  const [chosen, setChosen] = useState(services?.shown ?? null);
  const open = chosen ? chosen === "open" : onServices;
  const currentService = open
    ? services?.list.find((s) => pathname === `${SERVICES_HREF}/${s.slug}`)
    : undefined;
  const toggle = () => {
    const next = open ? "closed" : "open";
    setChosen(next);
    document.cookie = `${SERVICES_LIST_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
  };
  return (
    <>
      <div className="flex items-start">
        <div className="min-w-0 flex-1">
          <NavLink
            item={item}
            size={size}
            iconsOnly={false}
            current={current && !currentService}
            onNavigate={onNavigate}
          />
        </div>
        <button
          type="button"
          aria-expanded={open}
          aria-label={
            open ? "Hide each of the services" : "Show each of the services"
          }
          onClick={toggle}
          className={cn(
            "flex shrink-0 items-center justify-center rounded-md text-fg-muted focus-inside hover:bg-control-hover",
            size === "sidebar" ? "size-8" : "size-11",
          )}
        >
          {open ? (
            <ChevronDown aria-hidden className="size-4" />
          ) : (
            <ChevronRight aria-hidden className="size-4" />
          )}
        </button>
      </div>
      {open && services && (
        <ul className="pl-6">
          {services.list.map((s) => {
            const here = s.slug === currentService?.slug;
            return (
              <li key={s.slug}>
                <Link
                  href={`${SERVICES_HREF}/${s.slug}`}
                  onClick={onNavigate}
                  aria-current={here ? "page" : undefined}
                  className={cn(
                    "text-fg-default focus-inside",
                    navItem(size),
                    here && "bg-control-hover font-semibold",
                  )}
                >
                  <ServiceLogo
                    service={s.slug}
                    className={here ? "text-fg-default" : "text-fg-muted"}
                  />
                  <span className="min-w-0 truncate">{s.name}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function NavLink({
  item,
  size,
  iconsOnly,
  current,
  onNavigate,
}: {
  item: MenuItem;
  size: keyof typeof HEIGHT;
  iconsOnly: boolean;
  current: boolean;
  onNavigate?: () => void;
}) {
  const Icon = ICONS[item.icon];
  const count = useMessagesCount();
  const unread = item.href === "/messages" && count ? count : null;
  const markTapped = useMarkTapped(item.href);
  const props = {
    onClick: (e: MouseEvent<HTMLAnchorElement>) => {
      if (!item.external) markTapped(e);
      onNavigate?.();
    },
    "aria-current": current ? ("page" as const) : undefined,
    "aria-label": iconsOnly ? withCount(item.label, unread) : undefined,
    title: iconsOnly ? item.label : undefined,
    className: cn(
      "text-fg-default focus-inside",
      iconsOnly
        ? "relative flex min-h-8 w-10 items-center justify-center rounded-md hover:bg-control-hover"
        : // A word still too long to fit beside the icon goes under it.
          cn(navItem(size), "flex-wrap gap-y-0"),
      current && "bg-control-hover font-semibold",
    ),
  };
  const content = (
    <>
      <Icon aria-hidden className="size-4 shrink-0 text-fg-muted" />
      {!iconsOnly && (
        <span className="min-w-0 grow basis-[min-content] break-words">
          {item.label}
        </span>
      )}
      {unread !== null &&
        (iconsOnly ? (
          <BellBadge count={unread} ring="canvas" dot />
        ) : (
          <span className="ml-auto flex h-[1lh] items-center">
            <Counter>{countWords(unread)}</Counter>
            <span className="sr-only"> unread</span>
          </span>
        ))}
    </>
  );
  // The chapter's links open in a new tab.
  return item.external ? (
    <a href={item.href} target="_blank" rel="noopener noreferrer" {...props}>
      {content}
    </a>
  ) : (
    <Link href={item.href} {...props}>
      {content}
    </Link>
  );
}
