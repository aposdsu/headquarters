import type { Feature } from "./features/list.ts";
import type { Permission } from "./permissions/list.ts";
import menuEntries from "./menu-entries/index.generated.ts";

// The menu's groups and pages, in the order the shell shows them, each page
// in a file under ./menu-entries/ so adding one edits no shared line. Each
// page shows only with its permission and while its feature is on. Addresses of
// pages not built yet are provisional until the page exists. The chapter
// reorders and hides pages within the first three groups and adds its own
// links (Chapter settings › Menu); this file stays free of the database so
// the shell can use it.

export type MenuIcon =
  | "house"
  | "server"
  | "calendar-days"
  | "list-checks"
  | "wallet"
  | "users"
  | "list-ordered"
  | "folder"
  | "megaphone"
  | "newspaper"
  | "shopping-bag"
  | "inbox"
  | "calendar-clock"
  | "clipboard-list"
  | "banknote"
  | "chart-column"
  | "mail"
  | "square-pen"
  | "folder-cog"
  | "user-plus"
  | "network"
  | "key-round"
  | "scroll-text"
  | "external-link"
  | "gauge"
  | "shield"
  | "toggle-right"
  | "settings"
  | "message-square"
  | "flag";

export type MenuItem = {
  label: string;
  href: string;
  icon: MenuIcon;
  /** A chapter link: opens in a new tab. */
  external?: true;
};
export type MenuGroup = {
  /** No heading for the top group. */
  heading: "Chapter" | "Officer" | "Admin" | "Links" | null;
  items: MenuItem[];
};

/**
 * The system admins' own short navigation: they aren't chapter members, so
 * they have no chapter pages.
 */
export const SYSTEM_MENU: MenuGroup[] = [
  {
    heading: null,
    items: [
      { label: "System", href: "/system", icon: "gauge" },
      { label: "Services", href: "/system/services", icon: "server" },
      { label: "Admins", href: "/system/admins", icon: "shield" },
      // Placeholder name and icon.
      {
        label: "System admins",
        href: "/system/system-admins",
        icon: "key-round",
      },
      {
        label: "Feature switches",
        href: "/system/feature-switches",
        icon: "toggle-right",
      },
      { label: "Settings", href: "/system/settings", icon: "settings" },
    ],
  },
];

/** A link the chapter adds to everyone's menu, under Links. */
export type MenuLink = { id: string; name: string; url: string };

/**
 * What the chapter changed about the menu: the pages' order (by address;
 * only the order within a group counts), the pages it hides, and its links.
 */
export type MenuSettings = {
  order: string[];
  hidden: string[];
  links: MenuLink[];
};

export const NO_MENU_SETTINGS: MenuSettings = {
  order: [],
  hidden: [],
  links: [],
};

/**
 * Pages that can move but never hide: Home (always first, never moves),
 * and Membership and Groups and positions, which are how people get their
 * permissions.
 */
export const ALWAYS_SHOWN: ReadonlySet<string> = new Set([
  "/",
  "/members/manage",
  "/members/invitations",
  "/groups",
]);

type OrWith = { anyOf: readonly Permission[]; feature: Feature };

type Entry = MenuItem & {
  /** Shown when the member has any of these. None: everyone. */
  anyOf?: readonly Permission[];
  /** Also shown for any of these permissions while this other feature is on. */
  orWith?: OrWith | readonly OrWith[];
  /** Also shown to a calendar's editors, who make events on it. */
  orEditor?: true;
  adminOnly?: boolean;
  /** Shown to admins and the executive board: who they are, not a permission. */
  boardOnly?: true;
  /** Shown to an admin the system admin gave "see the System page". */
  systemPage?: true;
  /** Shown to an admin the system admin gave "Change feature switches". */
  switches?: true;
  feature?: Feature;
  /** Also shown to someone who can see a budget, while budgets are on. */
  orBudgets?: true;
  /** Left out while this feature is on: a stand-in for when it's off. */
  unless?: Feature;
};

/** A page's file under ./menu-entries/: each file's default export is a list of these. */
export type MenuEntry = Entry & {
  /** Its group: "Top" is the first one, with no heading. */
  group: "Top" | "Chapter" | "Officer" | "Admin";
  /**
   * Where it sits in its group: lower first, ties by address. Leave gaps so
   * a page can go between two others.
   */
  order: number;
};

const GROUPS = [
  { group: "Top", heading: null },
  { group: "Chapter", heading: "Chapter" },
  { group: "Officer", heading: "Officer" },
  { group: "Admin", heading: "Admin" },
] as const;

/** The menu's groups and their pages, built from ./menu-entries/. */
export const MENU: readonly {
  heading: MenuGroup["heading"];
  items: Entry[];
}[] = GROUPS.map(({ group, heading }) => ({
  heading,
  items: menuEntries
    .flat()
    .filter((e) => e.group === group)
    .sort((a, b) => a.order - b.order || (a.href < b.href ? -1 : 1))
    .map(({ group: _group, order: _order, ...entry }) => entry),
}));

/** The groups the chapter can reorder and hide pages in: all but Admin. */
const CUSTOMIZABLE = 3;

/** A group's pages in the chapter's order: Home first, unknown pages last. */
function arrange<T extends { href: string }>(
  items: readonly T[],
  order: readonly string[],
): T[] {
  const at = (href: string) => {
    const i = order.indexOf(href);
    return i === -1 ? Infinity : i;
  };
  const home = items.filter((e) => e.href === "/");
  const rest = items.filter((e) => e.href !== "/");
  return [...home, ...rest.sort((a, b) => at(a.href) - at(b.href))];
}

export type MenuAccess = {
  isAdmin: boolean;
  can: (permission: Permission) => boolean;
  isOn: (feature: Feature) => boolean;
  /** They hold a position on the executive board. */
  onExecutiveBoard?: boolean;
  /** An admin the system admin gave "see the System page". */
  canSeeSystemPage?: boolean;
  /** An admin the system admin gave "Change feature switches". */
  canChangeSwitches?: boolean;
  /** Setup isn't finished, so the Setup checklist leads the Admin group. */
  setupPending?: boolean;
  /** They can edit at least one calendar. */
  editsCalendars?: boolean;
  /** There is a budget this member may see. */
  seesBudgets?: boolean;
};

/**
 * The groups and pages this member sees, in the chapter's order and without
 * the pages it hides, then its links under Links. Empty groups are left out.
 */
export function buildMenu(
  access: MenuAccess,
  settings: MenuSettings = NO_MENU_SETTINGS,
): MenuGroup[] {
  const pages: MenuGroup[] = MENU.map(({ heading, items }, i) => ({
    heading,
    items: (i < CUSTOMIZABLE ? arrange(items, settings.order) : items)
      .filter(
        (e) =>
          (i >= CUSTOMIZABLE ||
            ALWAYS_SHOWN.has(e.href) ||
            !settings.hidden.includes(e.href)) &&
          (!e.feature || access.isOn(e.feature)) &&
          (!e.unless || !access.isOn(e.unless)) &&
          (!e.adminOnly || access.isAdmin) &&
          (!e.boardOnly || access.isAdmin || access.onExecutiveBoard) &&
          (!e.systemPage || access.canSeeSystemPage) &&
          (!e.switches || access.canChangeSwitches) &&
          (!e.anyOf ||
            e.anyOf.some(access.can) ||
            (!!e.orEditor && !!access.editsCalendars) ||
            [e.orWith ?? []]
              .flat()
              .some(
                (o) => access.isOn(o.feature) && o.anyOf.some(access.can),
              ) ||
            (!!e.orBudgets && access.isOn("ledger") && !!access.seesBudgets)),
      )
      .map(({ label, href, icon }) => ({ label, href, icon })),
  }));
  if (access.setupPending) {
    for (const g of pages) {
      g.items.sort((a, b) => +(b.href === "/setup") - +(a.href === "/setup"));
    }
  }
  const links: MenuGroup = {
    heading: "Links",
    items: settings.links.map(({ name, url }) => ({
      label: name,
      href: url,
      icon: "external-link",
      external: true,
    })),
  };
  return [...pages, links].filter((g) => g.items.length > 0);
}

export type MenuPage = MenuItem & {
  shown: boolean;
  /** Home: always first, never moved or hidden. */
  first: boolean;
  /** Shown to everyone with its permission; it moves but can't be hidden. */
  alwaysShown: boolean;
  /** One of the pages after Home that are phone tabs: the rest of its group. */
  phoneTab: boolean;
};

export type MenuPageGroup = {
  heading: "Your pages" | "Chapter" | "Officer";
  pages: MenuPage[];
};

/**
 * Every page the chapter can arrange, by group, in its order, for the Menu
 * settings: every page whatever its permission, but only while its feature
 * is on. The Admin group isn't here.
 */
export function menuPageGroups(
  isOn: (feature: Feature) => boolean,
  settings: MenuSettings,
): MenuPageGroup[] {
  const headings = ["Your pages", "Chapter", "Officer"] as const;
  return MENU.slice(0, CUSTOMIZABLE).map(({ items }, i) => {
    return {
      heading: headings[i],
      pages: arrange(items, settings.order)
        .filter(
          (e) =>
            (!e.feature || isOn(e.feature)) && (!e.unless || !isOn(e.unless)),
        )
        .map(({ label, href, icon }) => {
          const shown =
            ALWAYS_SHOWN.has(href) || !settings.hidden.includes(href);
          const phoneTab = i === 0 && href !== "/" && shown;
          return {
            label,
            href,
            icon,
            shown,
            first: href === "/",
            alwaysShown: ALWAYS_SHOWN.has(href),
            phoneTab,
          };
        }),
    };
  });
}

/**
 * The chapter's page order after moving one page a place up or down within
 * its group, past pages listed beside it. Null when it can't move that way:
 * Home, the first page after Home going up, the last going down, an Admin
 * page or an unknown address.
 */
export function movePage(
  settings: MenuSettings,
  href: string,
  direction: "up" | "down",
  isOn: (feature: Feature) => boolean,
): string[] | null {
  const groups = MENU.slice(0, CUSTOMIZABLE).map(({ items }) =>
    arrange(items, settings.order).map((e) => e.href),
  );
  const group = groups.find((g) => g.includes(href));
  if (!group || href === "/") return null;
  const listed = new Set(
    MENU.flatMap((g) => g.items)
      .filter(
        (e) =>
          (!e.feature || isOn(e.feature)) && (!e.unless || !isOn(e.unless)),
      )
      .map((e) => e.href),
  );
  const from = group.indexOf(href);
  const step = direction === "up" ? -1 : 1;
  let to = from + step;
  while (to >= 0 && to < group.length && !listed.has(group[to])) to += step;
  if (to < 0 || to >= group.length || group[to] === "/") return null;
  [group[from], group[to]] = [group[to], group[from]];
  return groups.flat();
}

/** The page at this address if the chapter can move or hide it, or null. */
export function arrangeablePage(href: string): MenuItem | null {
  const page = MENU.slice(0, CUSTOMIZABLE)
    .flatMap((g) => g.items)
    .find((e) => e.href === href);
  return page ? { label: page.label, href: page.href, icon: page.icon } : null;
}

type Page = { label: string; href: string };

/** Pages that are top level without being in the menu (Breadcrumbs and back links). */
const OTHER_TOP_LEVEL: readonly Page[] = [
  { label: "Notifications", href: "/notifications" },
  { label: "Search", href: "/search" },
  { label: "Your profile", href: "/profile" },
  { label: "Settings", href: "/settings" },
  { label: "Menu", href: "/menu" },
  // Membership's tabs, whichever of them its menu entry opens.
  { label: "Membership", href: "/members/manage" },
  { label: "Membership", href: "/members/invitations" },
  { label: "Membership", href: "/members/removed" },
];

/**
 * Form pages opened from a Settings group, whose way back is that group
 * rather than Settings (for example Change password goes back to Account).
 */
const SETTINGS_FORMS: readonly Page[] = [
  { label: "Account", href: "/settings/account" },
  { label: "Account types", href: "/settings/chapter/account-types" },
  { label: "Calendars", href: "/settings/chapter/calendars" },
  // And pages below a page that is itself below Members, longest first.
  { label: "Families", href: "/members/family-tree/families" },
  { label: "Family tree", href: "/members/family-tree" },
  { label: "Alerts", href: "/system/settings/alerts" },
];

/**
 * Pages whose way back isn't the top-level page their address sits under:
 * importing people goes back to Membership.
 */
const WAY_BACK: readonly {
  from: string | RegExp;
  to: Page;
  /** Goes to this address, not to the menu's entry of that name. */
  own?: true;
}[] = [
  {
    from: /^\/members\/(import|update)$/,
    to: { label: "Membership", href: "/members/manage" },
  },
  // Officers make and follow tasks from Manage requirements, not from the
  // member's Requirements page the addresses sit under.
  {
    from: /^\/tasks\/(new|[^/]+\/(edit|members))$/,
    to: { label: "Manage requirements", href: "/requirements?tab=tasks" },
  },
  // A report being built or a saved one goes back to Custom reports.
  {
    from: /^\/reports\/(new|[0-9a-f-]{36})$/,
    to: { label: "Reports", href: "/reports/custom" },
    own: true,
  },
];

const TAB_ADDRESSES = new Set([
  "/reports/progress",
  "/reports/profiles",
  "/reports/custom",
]);

/**
 * Whether the address is a signed-in page or one below it: every page in
 * the menu, whoever may see it, and the other top-level pages. Home (`/`)
 * isn't, since signed out it's the sign-in screen.
 */
export function isSignedInPath(pathname: string): boolean {
  // The System page and Feature switches are the system admin's too, whose
  // sign-in lives under /system: the system gate decides those requests, not
  // this check.
  const items = MENU.flatMap((g) => g.items).filter(
    (e) => !e.systemPage && !e.switches,
  );
  return [...items, ...OTHER_TOP_LEVEL].some(
    ({ href }) =>
      href !== "/" && (pathname === href || pathname.startsWith(`${href}/`)),
  );
}

/** The name of the top-level page at this address, or null for any other page. */
export const topLevelName = (
  pathname: string,
  menu: readonly MenuGroup[],
): string | null =>
  [...menu.flatMap((g) => g.items), ...OTHER_TOP_LEVEL].find(
    ({ href }) => href === pathname,
  )?.label ?? null;

/**
 * The page this one sits under, for its way back, or null for a top-level
 * page: the deepest top-level page whose address starts this one's.
 */
export function parentOf(
  pathname: string,
  menu: readonly MenuGroup[],
): Page | null {
  const pages: Page[] = [...menu.flatMap((g) => g.items), ...OTHER_TOP_LEVEL];
  if (pages.some((p) => p.href === pathname)) return null;
  // A page's tabs are the page itself, not pages below it.
  if (TAB_ADDRESSES.has(pathname)) return null;
  const form = SETTINGS_FORMS.find((p) => pathname.startsWith(`${p.href}/`));
  if (form) return form;
  const back = WAY_BACK.find((w) =>
    typeof w.from === "string" ? pathname === w.from : w.from.test(pathname),
  );
  // The menu's entry of that name first, so which tab it opens follows the
  // features that are on, unless the way back names its tab itself.
  if (back) {
    return back.own || back.to.href.includes("?")
      ? back.to
      : (pages.find((p) => p.label === back.to.label) ?? back.to);
  }
  // Someone without Groups and positions in their menu reaches a position's
  // page from their own profile.
  if (
    /^\/groups\/[^/]+\/positions\//.test(pathname) &&
    !pages.some((p) => p.href === "/groups")
  )
    return { label: "Your profile", href: "/profile" };
  // An event's check-in screen, carpools and closing go back to the event.
  const checkIn = /^(\/events\/[^/]+)\/(?:check-in|carpools|close)$/.exec(
    pathname,
  );
  if (checkIn) return { label: "Event", href: checkIn[1]! };
  // One member's answers to a task's form go back to the task's table.
  const submission = /^(\/tasks\/[^/]+\/members)\/[^/]+$/.exec(pathname);
  if (submission) return { label: "Who's done", href: submission[1]! };
  const parents = pages.filter(
    (p) => p.href !== "/" && pathname.startsWith(`${p.href}/`),
  );
  return parents.sort((a, b) => b.href.length - a.href.length)[0] ?? null;
}
