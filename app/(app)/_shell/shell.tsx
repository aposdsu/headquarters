"use client";

import {
  Bell,
  Bug,
  ChevronLeft,
  CircleQuestionMark,
  Ellipsis,
  LogOut,
  MessageSquare,
  PanelLeft,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  User,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { LogoMark } from "@/components/logo-mark";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetTitle,
} from "@/components/ui/sheet";
import { Banner } from "@/components/ui/banner";
import { Toaster } from "@/components/ui/toaster";
import { Tooltip, TooltipProvider } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { parentOf, type MenuItem } from "@/server/menu";
import { useWayBack } from "./way-back";
import { AccountMenu, useSignInPage } from "./account-menu";
import { AnnouncementBanners } from "./announcement-banners";
import { AnnouncementPopups } from "./announcement-popups";
import { BellBadge, BellProvider, bellLabel, useBellCount } from "./bell";
import {
  MessagesBar,
  MessagesBarProvider,
  MessagesBarRoom,
  useMessagesButton,
} from "./messages-bar";
import {
  MessagesCountProvider,
  useMessagesCount,
  withCount,
} from "./messages-count";
import { SignOutForm } from "./sign-out";
import type { Shell } from "./load";
import {
  ICONS,
  navItem,
  NavGroups,
  ShellProvider,
  useCurrentHref,
  useMarkTapped,
  useShell,
} from "./nav";
import { ReportBugProvider, useReportBug } from "./report-bug";
import { SearchProvider, useOpenSearch } from "./search";
import { SideColumnRoom } from "./side-column-room";
import { SIDEBAR_COOKIE } from "./sidebar-cookie";
import { useFocusInSight } from "./use-focus-in-sight";

// The signed-in app shell: an app bar and a
// bottom tab bar on phones, the app bar and a left rail on tablets, and the
// sidebar with no top bar on desktop.

export function AppShell({
  shell,
  children,
}: {
  shell: Shell;
  children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(shell.collapsed);
  useFocusInSight();
  const toggle = () => {
    const next = !collapsed;
    document.cookie = `${SIDEBAR_COOKIE}=${next ? "collapsed" : "open"}; path=/; max-age=31536000; samesite=lax`;
    setCollapsed(next);
  };
  return (
    <ShellProvider shell={shell}>
      <BellProvider initial={shell.notifications?.count ?? 0}>
        <MessagesBarProvider setup={shell.messagesBar}>
          <MessagesCountProvider
            me={shell.messagesFor ?? null}
            everywhere={shell.messagesBar !== undefined}
          >
            <MaybeSearch on={!shell.systemAdmin}>
              <TooltipProvider>
                <ReportBugProvider>
                  {/* On :root, so menus and drawers portaled to the end of <body> get
            it too. The color is a validated #RRGGBB (server/chapter-settings.ts). */}
                  <style>{`:root{--chapter:${shell.chapterColor};--on-chapter:${shell.onChapterColor}}`}</style>
                  <TabTitle />
                  <SkipLink />
                  <FocusTitleOnNavigate />
                  <SideColumnRoom />
                  <AppBar />
                  <Rail />
                  {collapsed ? (
                    <Strip onExpand={toggle} />
                  ) : (
                    <Sidebar onCollapse={toggle} />
                  )}
                  <main
                    data-collapsed={collapsed || undefined}
                    className={cn(
                      "flex-1 px-4 pb-[calc(3rem+env(safe-area-inset-bottom))] text-[0.9375rem] leading-5.5 min-[30rem]:pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pr-6 md:pb-6 md:pl-30 lg:px-4 lg:pb-4 lg:text-sm lg:leading-5",
                      collapsed
                        ? "lg:pl-18"
                        : "lg:pl-[calc(var(--sidebar-width)+1rem)]",
                    )}
                  >
                    <AnnouncementBanners />
                    <GoogleWarningBanner />
                    {children}
                    <MessagesBarRoom />
                  </main>
                  <MessagesBar />
                  <AnnouncementPopups />
                  <TabBar />
                  <Toaster />
                </ReportBugProvider>
              </TooltipProvider>
            </MaybeSearch>
          </MessagesCountProvider>
        </MessagesBarProvider>
      </BellProvider>
    </ShellProvider>
  );
}

/** Search, for members: the system admin has no chapter records to search. */
function MaybeSearch({ on, children }: { on: boolean; children: ReactNode }) {
  return on ? <SearchProvider>{children}</SearchProvider> : children;
}

/**
 * The browser tab's title. It's here because the shell stays while pages
 * change: Next.js sends a page's own metadata with its content, so a title set
 * there is missing for as long as the page's skeleton shows.
 */
function TabTitle() {
  const { appName } = useShell();
  // Help is the one page here that names itself. Its address on the server
  // can be the one the proxy rewrites to, /help/in-app.
  const help = /^(\/system)?\/help(\/|$)/.test(usePathname());
  return <title>{help ? `Help · ${appName}` : appName}</title>;
}

/** First on every page; moves focus to the page's title so keyboard and screen reader users skip the menus. */
function SkipLink() {
  return (
    <a
      href="#page-title"
      onClick={(e) => {
        e.preventDefault();
        document.getElementById("page-title")?.focus();
      }}
      className="sr-only z-50 rounded-md bg-canvas px-3 py-2 text-link focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
    >
      Skip to content
    </a>
  );
}

/** The page's title. Pages left a moment ago stay in the document, hidden. */
const pageTitle = () =>
  [...document.querySelectorAll<HTMLElement>("h1")].find(
    // Not checkVisibility(), which iPhones before iOS 17.4 don't have.
    (h) => h.getClientRects().length > 0,
  );

/**
 * After a move to another page without a reload, focus goes to its title. A
 * loading screen has no title, or one that goes when the page is ready, so focus
 * follows on to the page's, unless the member has moved it themselves.
 */
function FocusTitleOnNavigate() {
  const pathname = usePathname();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    let reached = false;
    const focusTitle = (options?: FocusOptions) => {
      const title = pageTitle();
      title?.focus(options);
      reached ||= title !== undefined;
    };
    const follow = () => {
      const at = document.activeElement;
      const nowhere = !at || at === document.body;
      // Until there's a title, focus may still be on the menu that led here, or
      // back on its button once it closes.
      const onMenu =
        !reached && !at?.closest("main, [role=dialog], [role=menu]");
      // Without a scroll: they may have started down the page by now.
      if (nowhere || onMenu) focusTitle({ preventScroll: true });
    };
    const changes = new MutationObserver(follow);
    const stop = () => {
      changes.disconnect();
      document.removeEventListener("focusin", moved);
      document.removeEventListener("keydown", pressed);
      document.removeEventListener("pointerdown", stop);
    };
    const moved = ({ target }: FocusEvent) => {
      if (target instanceof HTMLHeadingElement) return;
      if (reached || (target as Element).closest("main")) stop();
      else follow();
    };
    const pressed = ({ key, repeat }: KeyboardEvent) => {
      // The Enter that led here can still be held down.
      if (!repeat && ["Tab", "Enter", " "].includes(key)) stop();
    };
    focusTitle();
    changes.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("focusin", moved);
    document.addEventListener("keydown", pressed);
    document.addEventListener("pointerdown", stop);
    return () => {
      stop();
      // A record that's gone takes the whole shell with it, and the focus. The
      // page that says so is there a moment later.
      setTimeout(() => {
        const at = document.activeElement;
        if (!at || at === document.body)
          pageTitle()?.focus({ preventScroll: true });
      });
    };
  }, [pathname]);
  return null;
}

/** The logo mark linking home, with the app's name beside it or as its label. */
function HomeLink({
  className,
  logo,
  name,
}: {
  className?: string;
  logo: string;
  /** The app's name beside the mark, or none for the mark alone. */
  name?: ReactNode;
}) {
  const { appName, logoUrl, systemAdmin } = useShell();
  return (
    <Link
      href={systemAdmin ? "/system" : "/"}
      aria-label={name ? undefined : `${appName}, home`}
      className={cn("flex min-w-0 items-center gap-2", className)}
    >
      <LogoMark className={logo} name={appName} logoUrl={logoUrl} />
      {name}
    </Link>
  );
}

/**
 * Opens a drawer or sheet; without JavaScript it's a link to the menu page,
 * which lists the same pages ((shell)/menu/page.tsx).
 */
function MenuPageLink({
  onOpen,
  ...props
}: { onOpen: () => void } & Omit<ComponentProps<"a">, "href" | "role">) {
  return (
    <a
      {...props}
      href="/menu"
      role="button"
      aria-haspopup="dialog"
      onClick={(e) => {
        e.preventDefault();
        onOpen();
      }}
      onKeyDown={(e) => {
        // A button opens on Space too; a link only on Enter.
        if (e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
    />
  );
}

const iconButton =
  "flex items-center justify-center rounded-md text-fg-muted hover:bg-control-hover";

/** An invisible icon button with a tooltip naming it (the sidebar's top row). */
function IconButton({
  label,
  href,
  onClick,
  icon: Icon,
  current,
  className,
  side,
  badge,
}: {
  label: string;
  href?: string;
  onClick?: () => void;
  icon: typeof Search;
  current?: boolean;
  className: string;
  side?: "bottom" | "right";
  /** Drawn over the button's top right corner. */
  badge?: ReactNode;
}) {
  const props = {
    "aria-label": label,
    "aria-current": current ? ("page" as const) : undefined,
    className: cn(
      iconButton,
      "relative",
      current && "bg-control-hover",
      className,
    ),
  };
  const icon = (
    <>
      <Icon aria-hidden className="size-4" />
      {badge}
    </>
  );
  return (
    <Tooltip label={label} side={side}>
      {href ? (
        <Link
          href={href}
          aria-haspopup={onClick && "dialog"}
          onClick={
            onClick &&
            ((e) => {
              e.preventDefault();
              onClick();
            })
          }
          {...props}
        >
          {icon}
        </Link>
      ) : (
        <button type="button" onClick={onClick} {...props}>
          {icon}
        </button>
      )}
    </Tooltip>
  );
}

/** Messages in the sidebar's top row and the collapsed strip, on Events only: the closed bar would cover the calendar. */
function MessagesIconButton({
  className,
  side,
}: {
  className: string;
  side?: "bottom" | "right";
}) {
  const messages = useMessagesButton();
  if (!messages) return null;
  return (
    <IconButton
      label={withCount("Messages", messages.count)}
      onClick={messages.open}
      icon={MessageSquare}
      className={className}
      side={side}
      badge={
        messages.count ? (
          <span className="absolute -top-1.5 -right-2.5 size-4">
            <BellBadge count={messages.count} ring="canvas" />
          </span>
        ) : null
      }
    />
  );
}

/** The bell in the sidebar's top row and the collapsed strip; none with the feature off. */
function BellIconButton({
  current,
  className,
  side,
  strip = false,
}: {
  current: boolean;
  className: string;
  side?: "bottom" | "right";
  strip?: boolean;
}) {
  const { notifications } = useShell();
  const { count } = useBellCount();
  if (!notifications) return null;
  return (
    <IconButton
      label={bellLabel(count)}
      href="/notifications"
      icon={Bell}
      current={current}
      className={className}
      side={side}
      badge={<BellBadge count={count} ring="canvas" dot={strip} />}
    />
  );
}

/** The bell in the app bar (phones and tablets): a 32px button in a 44px tap area. */
function AppBarBell({ current }: { current: boolean }) {
  const { notifications } = useShell();
  const { count } = useBellCount();
  if (!notifications) return null;
  return (
    <Link
      href="/notifications"
      aria-label={bellLabel(count)}
      aria-current={current ? "page" : undefined}
      className="flex h-11 w-[min(2.75rem,20vw)] items-center justify-center"
    >
      <span
        className={cn(
          iconButton,
          "relative size-8",
          current && "bg-control-hover",
        )}
      >
        <Bell aria-hidden className="size-4" />
        <BellBadge count={count} ring="canvas-subtle" />
      </span>
    </Link>
  );
}

/**
 * The sidebar's and strip's scrolling list with what's pinned under it. While
 * more of the list is below, a line marks the edge.
 */
function ScrollingList({
  className,
  bottomClassName,
  bottom,
  children,
}: {
  className: string;
  bottomClassName?: string;
  bottom: ReactNode;
  children: ReactNode;
}) {
  const [moreBelow, setMoreBelow] = useState(false);
  const watch = useCallback((list: HTMLDivElement) => {
    const check = () =>
      // More than 1px, since scroll positions can be fractions.
      setMoreBelow(list.scrollHeight - list.clientHeight - list.scrollTop > 1);
    // The window's height changes the list's box; the menu changes its content.
    const sizes = new ResizeObserver(check);
    sizes.observe(list);
    sizes.observe(list.firstElementChild!);
    list.addEventListener("scroll", check, { passive: true });
    return () => {
      sizes.disconnect();
      list.removeEventListener("scroll", check);
    };
  }, []);
  return (
    <>
      <div
        ref={watch}
        className={cn(
          "min-h-0 flex-1 overflow-y-auto short-sidebar:flex-none short-sidebar:overflow-visible",
          className,
        )}
      >
        <div className="pb-2">{children}</div>
      </div>
      <div
        className={cn(
          "border-t",
          moreBelow ? "border-border-muted" : "border-transparent",
          bottomClassName,
        )}
      >
        {bottom}
      </div>
    </>
  );
}

/** Where Help is (the system admin has its own, in its own shell) and whether it's open. */
function useHelp() {
  const { systemAdmin } = useShell();
  const pathname = usePathname();
  return {
    href: systemAdmin ? "/system/help" : "/help",
    current: /^\/(system\/)?help(\/|$)/.test(pathname),
  };
}

function SidebarBottom({ iconsOnly }: { iconsOnly: boolean }) {
  const { bugReports } = useShell();
  const reportBug = useReportBug();
  const help = useHelp();
  return (
    <div className="pb-4">
      <div className={cn("flex flex-col gap-1", iconsOnly && "items-center")}>
        {iconsOnly ? (
          <IconButton
            label="Help"
            href={help.href}
            icon={CircleQuestionMark}
            current={help.current}
            className="h-8 w-10 focus-inside"
            side="right"
          />
        ) : (
          <Link
            href={help.href}
            aria-current={help.current ? "page" : undefined}
            className={cn(
              navItem("sidebar"),
              "focus-inside",
              help.current && "bg-control-hover font-semibold",
            )}
          >
            <CircleQuestionMark aria-hidden className="size-4 text-fg-muted" />
            Help
          </Link>
        )}
        {bugReports &&
          reportBug &&
          (iconsOnly ? (
            <IconButton
              label="Report a bug"
              onClick={reportBug}
              icon={Bug}
              className="h-8 w-10 focus-inside"
              side="right"
            />
          ) : (
            <button
              type="button"
              onClick={reportBug}
              className={cn(
                navItem("sidebar"),
                "w-full text-left focus-inside",
              )}
            >
              <Bug aria-hidden className="size-4 text-fg-muted" />
              Report a bug
            </button>
          ))}
      </div>
      <hr className="my-2 border-border-muted" />
      <AccountMenu variant={iconsOnly ? "strip" : "sidebar"} />
    </div>
  );
}

/** Desktop: the sidebar, 280px at normal text size. */
function Sidebar({ onCollapse }: { onCollapse: () => void }) {
  const { menu, systemAdmin } = useShell();
  const openSearch = useOpenSearch();
  const pathname = usePathname();
  return (
    <nav
      aria-label="Menu"
      className="[container-type:size] fixed inset-y-0 left-0 z-30 hidden w-(--sidebar-width) border-r border-border-default bg-canvas text-sm leading-5 lg:block"
    >
      <div className="flex h-full flex-col short-sidebar:overflow-y-auto">
        {/* With enlarged text the buttons share a second line. */}
        <div className="flex min-h-14 shrink-0 items-center gap-x-2 gap-y-1 py-3 pr-2 pl-4 @max-[13rem]:flex-wrap">
          <HomeLink logo="size-8" />
          <div className="ml-auto flex gap-1 @max-[13rem]:w-full @max-[13rem]:[&>*]:flex-1">
            {!systemAdmin && (
              <IconButton
                label="Search"
                href="/search"
                onClick={openSearch}
                icon={Search}
                className="size-8"
              />
            )}
            <MessagesIconButton className="size-8" />
            <BellIconButton
              current={pathname === "/notifications"}
              className="size-8"
            />
            {!systemAdmin && (
              <IconButton
                label="Settings"
                href="/settings"
                icon={Settings}
                current={
                  pathname === "/settings" || pathname.startsWith("/settings/")
                }
                className="size-8"
              />
            )}
            <IconButton
              label="Collapse sidebar"
              onClick={onCollapse}
              icon={PanelLeftClose}
              className="size-8"
            />
          </div>
        </div>
        <ScrollingList
          className="px-[min(1rem,16px)]"
          bottomClassName="px-[min(1rem,16px)]"
          bottom={<SidebarBottom iconsOnly={false} />}
        >
          <NavGroups groups={menu} size="sidebar" />
        </ScrollingList>
      </div>
    </nav>
  );
}

/**
 * The admins' warning on every page, until it's put right. Not dismissible,
 * and without a link: nobody who sees it can fix it.
 */
function GoogleWarningBanner() {
  const warning = useShell().googleWarning;
  if (!warning) return null;
  return (
    <Banner>
      <strong>{warning.lead}</strong> {warning.text}
    </Banner>
  );
}

/** Desktop, collapsed: the 56px icon strip. */
function Strip({ onExpand }: { onExpand: () => void }) {
  const { menu, systemAdmin } = useShell();
  const openSearch = useOpenSearch();
  const pathname = usePathname();
  const button = "h-8 w-10";
  return (
    <nav
      aria-label="Menu"
      // 8px each side of a 40px item, the border included.
      className="fixed inset-y-0 left-0 z-30 hidden w-14 flex-col items-center border-r border-border-default bg-canvas pr-[7px] pl-2 lg:flex"
    >
      <div className="flex h-14 shrink-0 items-center">
        <HomeLink logo="size-8" />
      </div>
      <div className="flex flex-col gap-1">
        <IconButton
          label="Expand sidebar"
          onClick={onExpand}
          icon={PanelLeftOpen}
          className={button}
          side="right"
        />
        {!systemAdmin && (
          <IconButton
            label="Search"
            href="/search"
            onClick={openSearch}
            icon={Search}
            className={button}
            side="right"
          />
        )}
        <MessagesIconButton className={button} side="right" />
        <BellIconButton
          current={pathname === "/notifications"}
          className={button}
          side="right"
          strip
        />
        {!systemAdmin && (
          <IconButton
            label="Settings"
            href="/settings"
            icon={Settings}
            current={
              pathname === "/settings" || pathname.startsWith("/settings/")
            }
            className={button}
            side="right"
          />
        )}
      </div>
      <ScrollingList
        className="w-full"
        bottomClassName="-mr-[7px] -ml-2 flex flex-col items-center self-stretch"
        bottom={<SidebarBottom iconsOnly />}
      >
        <NavGroups groups={menu} size="sidebar" iconsOnly />
      </ScrollingList>
    </nav>
  );
}

/** A drawer or sheet's open state, closed again by any change of page, Back included. */
function useOpenOnThisPage() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(pathname);
  if (page !== pathname) {
    setPage(pathname);
    setOpen(false);
  }
  return [open, setOpen] as const;
}

/** Phones and tablets: the app bar, or a back button below a top-level page. */
function AppBar() {
  const { appName, menu, systemAdmin } = useShell();
  const pathname = usePathname();
  const back = useWayBack(pathname);
  // A top-level page with something open over its list names its own way back.
  const parent =
    parentOf(pathname, menu) ??
    (back?.href ? { href: back.href, label: back.label } : null);
  const [drawerOpen, setDrawerOpen] = useOpenOnThisPage();
  const openSearch = useOpenSearch();
  return (
    <header
      data-app-bar
      className="sticky top-0 z-30 flex min-h-14 items-center justify-between border-b border-border-default bg-canvas-subtle px-[min(0.75rem,3.75vw)] lg:hidden [@media(max-height:499px)]:static"
    >
      {parent ? (
        <Link
          href={back?.href ?? parent.href}
          // Gives way to the bell and the account button when there's little room.
          className="flex min-h-11 min-w-0 items-center gap-1 text-link"
        >
          <ChevronLeft aria-hidden className="size-5 shrink-0" />
          {/* Two lines, so a long name never takes the screen from the page. The
              link is still announced by all of it. */}
          <span className="line-clamp-2 min-w-0 wrap-anywhere">
            {back?.label ?? parent.label}
          </span>
        </Link>
      ) : (
        <>
          {/* Equal sides keep the logo centered, until enlarged text makes the
              right side need more than half. */}
          <div className="flex flex-1 md:hidden">
            <MenuPageLink
              aria-label="Open menu"
              onOpen={() => setDrawerOpen(true)}
              className={cn(
                iconButton,
                "-ml-1.5 h-11 w-[min(2.75rem,20vw)] text-fg-default",
              )}
            >
              <PanelLeft aria-hidden className="size-5" />
            </MenuPageLink>
          </div>
          <HomeLink className="min-h-11 shrink-0 md:hidden" logo="size-7" />
          <HomeLink
            className="hidden min-h-11 text-base font-semibold md:flex"
            logo="size-7"
            name={<span className="truncate">{appName}</span>}
          />
        </>
      )}
      <div
        className={cn(
          "flex items-center gap-[min(0.5rem,2.5vw)]",
          parent ? "shrink-0" : "max-md:flex-1 max-md:justify-end",
        )}
      >
        {!systemAdmin && (
          <Link
            href="/search"
            onClick={(e) => {
              e.preventDefault();
              openSearch();
            }}
            aria-haspopup="dialog"
            aria-label="Search"
            className="hidden size-11 items-center justify-center md:flex"
          >
            <span className="flex size-8 items-center justify-center rounded-md border border-border-default bg-canvas-subtle text-fg-muted">
              <Search aria-hidden className="size-4" />
            </span>
          </Link>
        )}
        <AppBarBell current={pathname === "/notifications"} />
        <AccountMenu variant="avatar" />
      </div>
      <MenuDrawer open={drawerOpen} onOpenChange={setDrawerOpen} />
    </header>
  );
}

/** The last group of the drawer and More: Settings, Help and Sign out. */
function AccountGroup({
  itemClass,
  withProfile = false,
  onClose,
}: {
  itemClass: string;
  withProfile?: boolean;
  /** Closes the drawer or sheet, so nothing that follows sits behind it. */
  onClose?: () => void;
}) {
  const signInPage = useSignInPage();
  const { profileOn, systemAdmin, bugReports } = useShell();
  const reportBug = useReportBug();
  const help = useHelp();
  const item = cn(
    "flex w-full items-center gap-2 rounded-md px-2 text-left hover:bg-control-hover focus-inside",
    itemClass,
  );
  const icon = "size-4 shrink-0 text-fg-muted";
  return (
    <>
      <hr className="my-2 border-border-muted" />
      <div className="flex flex-col gap-1">
        {withProfile && profileOn && (
          <Link href="/profile" className={item}>
            <User aria-hidden className={icon} />
            Your profile
          </Link>
        )}
        {!systemAdmin && (
          <Link href="/settings" className={item} onClick={onClose}>
            <Settings aria-hidden className={icon} />
            Settings
          </Link>
        )}
        <Link
          href={help.href}
          aria-current={help.current ? "page" : undefined}
          className={cn(item, help.current && "bg-control-hover font-semibold")}
          onClick={onClose}
        >
          <CircleQuestionMark aria-hidden className={icon} />
          Help
        </Link>
        {/* The system admin's own account is a page of their Settings. */}
        {systemAdmin && (
          <Link href="/system/account" className={item} onClick={onClose}>
            <User aria-hidden className={icon} />
            Your account
          </Link>
        )}
        {bugReports && reportBug && (
          <button
            type="button"
            onClick={() => {
              onClose?.();
              reportBug();
            }}
            className={item}
          >
            <Bug aria-hidden className={icon} />
            Report a bug
          </button>
        )}
        <SignOutForm
          to={signInPage}
          onFail={onClose}
          system={systemAdmin}
          className={item}
        >
          <LogOut aria-hidden className={icon} />
          Sign out
        </SignOutForm>
      </div>
    </>
  );
}

/** The menu page (/menu): the drawer's contents, for when JavaScript is off. */
export function MenuPageContent() {
  const { menu } = useShell();
  return (
    <>
      <Link
        href="/search"
        className="mb-2 flex h-10 items-center gap-2 rounded-md border border-border-field px-3 text-fg-muted"
      >
        <Search aria-hidden className="size-4" />
        Search
      </Link>
      <NavGroups groups={menu} size="drawer" />
      <AccountGroup itemClass="min-h-10" withProfile />
    </>
  );
}

/** Phones: the menu drawer, every destination. */
function MenuDrawer({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { appName, menu, systemAdmin } = useShell();
  const close = () => onOpenChange(false);
  const openSearch = useOpenSearch();
  // Going to Search, the drawer leaves focus where Search puts it.
  const toSearch = useRef(false);
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        className="text-[0.9375rem] leading-5.5"
        onCloseAutoFocus={(e) => {
          if (toSearch.current) e.preventDefault();
          toSearch.current = false;
        }}
      >
        <div className="flex min-h-14 shrink-0 items-center justify-between border-b border-border-default pr-2 pl-4">
          <HomeLink
            className="min-h-11 text-base font-semibold"
            logo="size-7"
            name={<SheetTitle className="truncate">{appName}</SheetTitle>}
          />
          <SheetClose
            aria-label="Close menu"
            className={cn(iconButton, "size-11 text-fg-default")}
          >
            <X aria-hidden className="size-5" />
          </SheetClose>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-[16px] pb-4">
          {systemAdmin ? (
            <div className="mt-3" />
          ) : (
            <Link
              href="/search"
              aria-haspopup="dialog"
              onClick={(e) => {
                e.preventDefault();
                toSearch.current = true;
                close();
                openSearch();
              }}
              className="mt-3 mb-2 flex h-10 items-center gap-2 rounded-md border border-border-field px-3 text-fg-muted"
            >
              <Search aria-hidden className="size-4" />
              Search
            </Link>
          )}
          <NavGroups groups={menu} size="drawer" onNavigate={close} />
          <AccountGroup itemClass="min-h-10" onClose={close} />
        </div>
      </SheetContent>
    </Sheet>
  );
}

const railItem =
  "mx-1 flex min-h-16 flex-col items-center justify-center gap-1 rounded-md px-1 text-center text-[0.8125rem] leading-5 font-medium text-fg-muted hover:bg-control-hover focus-inside";

/** Tablets: the 96px rail with the top group and More. */
function Rail() {
  const { menu, systemAdmin } = useShell();
  const unread = useMessagesCount();
  const current = useCurrentHref();
  const top = menu.find((g) => g.heading === null)?.items ?? [];
  const rest = menu.filter((g) => g.heading !== null);
  const [moreOpen, setMoreOpen] = useOpenOnThisPage();
  const pathname = usePathname();
  // Every page not in the top group is reached from More, Settings and Help too.
  const moreCurrent =
    current !== null
      ? !top.some((i) => i.href === current)
      : /^\/(settings|help)(\/|$)/.test(pathname);
  return (
    <nav
      aria-label="Main pages"
      data-rail
      className="fixed top-[max(3.5rem,var(--app-bar))] bottom-0 left-0 z-20 hidden w-24 flex-col gap-1 border-r border-border-default bg-canvas py-1 md:flex lg:hidden"
    >
      {top.map((item) => {
        const Icon = ICONS[item.icon];
        const isCurrent = item.href === current;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-label={
              item.href === "/messages" && unread
                ? withCount(item.label, unread)
                : undefined
            }
            aria-current={isCurrent ? "page" : undefined}
            className={cn(
              railItem,
              isCurrent && "bg-control-hover font-semibold text-fg-default",
            )}
          >
            <span className="relative">
              <Icon aria-hidden className="size-6" />
              <MessagesBadge href={item.href} />
            </span>
            {item.label}
          </Link>
        );
      })}
      {/* The system admin's pages all fit, so it has no More. */}
      {!systemAdmin && (
        <MenuPageLink
          onOpen={() => setMoreOpen(true)}
          className={cn(
            railItem,
            moreCurrent && "bg-control-hover font-semibold text-fg-default",
          )}
        >
          <Ellipsis aria-hidden className="size-6" />
          More
        </MenuPageLink>
      )}
      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent className="text-[0.9375rem] leading-5.5">
          <div className="flex shrink-0 items-center justify-between p-4">
            <SheetTitle className="text-base font-semibold">More</SheetTitle>
            <SheetClose
              aria-label="Close"
              className={cn(iconButton, "size-10 text-fg-default")}
            >
              <X aria-hidden className="size-5" />
            </SheetClose>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-[16px] pb-4">
            <NavGroups
              groups={rest}
              size="more"
              onNavigate={() => setMoreOpen(false)}
            />
            <AccountGroup
              itemClass="min-h-11"
              onClose={() => setMoreOpen(false)}
            />
          </div>
        </SheetContent>
      </Sheet>
    </nav>
  );
}

/** How many chats have something new, at the icon's top right as the bell's is. */
function MessagesBadge({ href }: { href: string }) {
  const count = useMessagesCount();
  if (href !== "/messages" || !count) return null;
  return (
    <span className="absolute -top-1.5 -right-2.5 size-4">
      <BellBadge count={count} ring="canvas" />
    </span>
  );
}

/**
 * Phones: the bottom tab bar, the menu's top group. The system admin's has
 * only its pages marked as tabs; the drawer holds the rest.
 */
function TabBar() {
  const { menu, systemAdmin } = useShell();
  const unread = useMessagesCount();
  const current = useCurrentHref();
  const group = menu.find((g) => g.heading === null)?.items ?? [];
  const top = systemAdmin ? group.filter((i) => i.tab) : group;
  return (
    <nav
      aria-label="Main pages"
      data-bottom-bar
      // Side padding keeps the first and last tabs clear of the screen's
      // rounded corners (and of the notch when turned sideways); the bottom
      // padding keeps the icons above the home indicator.
      className="fixed inset-x-0 bottom-0 z-30 flex border-t border-border-default bg-canvas pr-[max(0.75rem,env(safe-area-inset-right))] pb-[env(safe-area-inset-bottom)] pl-[max(0.75rem,env(safe-area-inset-left))] md:hidden"
    >
      {top.map((item) => (
        <TabLink
          key={item.href}
          item={item}
          isCurrent={item.href === current}
          unread={unread}
        />
      ))}
    </nav>
  );
}

function TabLink({
  item,
  isCurrent,
  unread,
}: {
  item: MenuItem;
  isCurrent: boolean;
  unread: number | null;
}) {
  const markTapped = useMarkTapped(item.href);
  const Icon = ICONS[item.icon];
  return (
    <Link
      href={item.href}
      onClick={markTapped}
      aria-label={
        item.href === "/messages" ? withCount(item.label, unread) : item.label
      }
      aria-current={isCurrent ? "page" : undefined}
      className={cn(
        "relative flex min-h-12 min-w-11 flex-1 flex-col items-center justify-center gap-0.5 rounded-[10px] text-fg-muted min-[30rem]:min-h-14",
        // In far enough to clear the current one's line. Corners tighten on the
        // way in, so 10px here draws 6px.
        "focus-visible:-outline-offset-6",
        isCurrent &&
          "text-fg-default before:absolute before:inset-x-0 before:top-[-1px] before:h-0.5 before:bg-tab-indicator",
      )}
    >
      <span className="relative">
        <Icon aria-hidden className="size-6 min-[30rem]:size-5" />
        <MessagesBadge href={item.href} />
      </span>
      <span
        className={cn(
          "hidden text-xs leading-4.5 font-medium min-[30rem]:block",
          isCurrent && "font-semibold",
        )}
      >
        {item.label}
      </span>
    </Link>
  );
}
