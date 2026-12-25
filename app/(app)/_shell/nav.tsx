"use client";

import {
  Banknote,
  CalendarClock,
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
  KeyRound,
  ListChecks,
  ListOrdered,
  Mail,
  Megaphone,
  MessageSquare,
  Network,
  Newspaper,
  ScrollText,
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
import { createContext, use, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { MenuGroup, MenuIcon, MenuItem } from "@/server/menu";
import { Counter } from "@/components/ui/label";
import { BellBadge } from "./bell";
import type { Shell } from "./load";
import { countWords, useMessagesCount, withCount } from "./messages-count";

// The icon for each destination, the same in the sidebar, the rail and the
// phone drawer.
export const ICONS: Record<MenuIcon, LucideIcon> = {
  house: House,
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

export function ShellProvider({
  shell,
  children,
}: {
  shell: Shell;
  children: ReactNode;
}) {
  return <ShellContext value={shell}>{children}</ShellContext>;
}

export function useShell(): Shell {
  const shell = use(ShellContext);
  if (!shell) throw new Error("useShell is only for pages inside the shell.");
  return shell;
}

/** The current page is the menu page with the longest address that starts it. */
export function useCurrentHref(): string | null {
  const pathname = usePathname();
  const all = useShell()
    .menu.flatMap((g) => g.items)
    .map((i) => i.href);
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
            )}
          >
            {group.heading}
          </h2>
        ))}
      {/* 4px apart, so the current item's background never meets the hovered one's. */}
      <ul className="flex flex-col gap-1">
        {group.items.map((item) => (
          <li key={item.href}>
            <NavLink
              item={item}
              size={size}
              iconsOnly={iconsOnly}
              current={item.href === current}
              onNavigate={onNavigate}
            />
          </li>
        ))}
      </ul>
    </div>
  ));
}

// One line of text sits in the middle of the item's height, and its icon stays
// level with the first line when the name takes more.
const HEIGHT = {
  sidebar: "min-h-8 py-[calc((2rem-1lh)/2)]",
  drawer: "min-h-10 py-[calc((2.5rem-1lh)/2)]",
  more: "min-h-11 py-[calc((2.75rem-1lh)/2)]",
};

/** An icon and a name that wraps rather than being cut short. */
export const navItem = (size: keyof typeof HEIGHT) =>
  cn(
    "flex items-start gap-2 rounded-md px-2 wrap-anywhere hover:bg-control-hover [&>svg]:h-[1lh] [&>svg]:w-4 [&>svg]:shrink-0",
    HEIGHT[size],
  );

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
  const props = {
    onClick: onNavigate,
    "aria-current": current ? ("page" as const) : undefined,
    "aria-label": iconsOnly ? withCount(item.label, unread) : undefined,
    title: iconsOnly ? item.label : undefined,
    className: cn(
      "text-fg-default focus-inside",
      iconsOnly
        ? "relative flex min-h-8 w-10 items-center justify-center rounded-md hover:bg-control-hover"
        : navItem(size),
      current && "bg-control-hover font-semibold",
    ),
  };
  const content = (
    <>
      <Icon aria-hidden className="size-4 shrink-0 text-fg-muted" />
      {!iconsOnly && <span className="min-w-0">{item.label}</span>}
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
