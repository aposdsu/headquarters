import type { Feature } from "./features/list.ts";
import type { Permission } from "./permissions/list.ts";

// The menu's groups and pages, in DESIGN.md's order (Layout › The shell ›
// The menu's groups), with the 2026-12-09 names. Each page shows only with
// its permission and while its feature is on (docs/adr/0013). Addresses of
// pages not built yet follow DESIGN.md where it gives one; the rest are
// provisional until their page's ticket.

export type MenuIcon =
  | "house"
  | "calendar-days"
  | "list-checks"
  | "wallet"
  | "users"
  | "list-ordered"
  | "folder"
  | "megaphone"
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
  | "scroll-text";

export type MenuItem = { label: string; href: string; icon: MenuIcon };
export type MenuGroup = {
  /** No heading for the top group. */
  heading: "Chapter" | "Officer" | "Admin" | null;
  items: MenuItem[];
};

type Entry = MenuItem & {
  /** Shown when the member has any of these. None: everyone. */
  anyOf?: readonly Permission[];
  adminOnly?: boolean;
  feature?: Feature;
};

const MENU: readonly { heading: MenuGroup["heading"]; items: Entry[] }[] = [
  {
    heading: null,
    items: [
      { label: "Home", href: "/", icon: "house" },
      { label: "Events", href: "/events", icon: "calendar-days" },
      { label: "Requirements", href: "/tasks", icon: "list-checks" },
      { label: "What I owe", href: "/owe", icon: "wallet" },
    ],
  },
  {
    heading: "Chapter",
    items: [
      { label: "Members", href: "/members", icon: "users" },
      { label: "Leaderboards", href: "/leaderboards", icon: "list-ordered" },
      { label: "Shared files", href: "/files", icon: "folder" },
      { label: "Announcements", href: "/announcements", icon: "megaphone" },
      { label: "Store", href: "/store", icon: "shopping-bag" },
    ],
  },
  {
    heading: "Officer",
    items: [
      {
        label: "Closing queue",
        href: "/closing-queue",
        icon: "inbox",
        anyOf: ["close-events", "create-events"],
      },
      {
        label: "Free time",
        href: "/free-time",
        icon: "calendar-clock",
        anyOf: ["create-events"],
        feature: "calendar-reading",
      },
      {
        label: "Manage requirements",
        href: "/requirements",
        icon: "clipboard-list",
        anyOf: ["set-requirements", "create-tasks", "approve-form-answers"],
      },
      {
        label: "Money",
        href: "/money",
        icon: "banknote",
        anyOf: ["manage-dues-and-fees", "manage-the-ledger"],
      },
      {
        label: "Reports",
        href: "/reports",
        icon: "chart-column",
        anyOf: ["view-reports"],
      },
      {
        label: "Group email",
        href: "/group-email",
        icon: "mail",
        anyOf: ["email-a-group"],
      },
      {
        label: "Manage announcements",
        href: "/announcements/manage",
        icon: "square-pen",
        anyOf: ["post-announcements"],
      },
      {
        label: "Manage shared files",
        href: "/files/manage",
        icon: "folder-cog",
        anyOf: ["manage-shared-files"],
      },
      {
        label: "Membership",
        href: "/membership",
        icon: "user-plus",
        anyOf: [
          "invite-and-import-members",
          "edit-member-details",
          "change-a-members-status",
          "remove-members",
          "delete-an-account",
        ],
      },
      {
        label: "Groups and positions",
        href: "/groups",
        icon: "network",
        anyOf: ["manage-groups-and-positions"],
      },
    ],
  },
  {
    // System joins this group once "see the System page" is stored (its ticket).
    heading: "Admin",
    items: [
      {
        label: "Permissions",
        href: "/permissions",
        icon: "key-round",
        anyOf: ["change-permissions"],
      },
      {
        label: "Audit log",
        href: "/admin/audit",
        icon: "scroll-text",
        anyOf: ["see-the-audit-log"],
      },
      {
        label: "Setup checklist",
        href: "/setup",
        icon: "list-checks",
        adminOnly: true,
      },
    ],
  },
  // Links (the chapter's own links) joins once chapter settings hold them.
];

export type MenuAccess = {
  isAdmin: boolean;
  can: (permission: Permission) => boolean;
  isOn: (feature: Feature) => boolean;
};

/** The groups and pages this member sees, leaving out empty groups. */
export function buildMenu(access: MenuAccess): MenuGroup[] {
  return MENU.map(({ heading, items }) => ({
    heading,
    items: items
      .filter(
        (e) =>
          (!e.feature || access.isOn(e.feature)) &&
          (!e.adminOnly || access.isAdmin) &&
          (!e.anyOf || e.anyOf.some(access.can)),
      )
      .map(({ label, href, icon }) => ({ label, href, icon })),
  })).filter((g) => g.items.length > 0);
}

type Page = { label: string; href: string };

/** Pages that are top level without being in the menu (Breadcrumbs and back links). */
const OTHER_TOP_LEVEL: readonly Page[] = [
  { label: "Notifications", href: "/notifications" },
  { label: "Search", href: "/search" },
  { label: "Your profile", href: "/profile" },
  { label: "Settings", href: "/settings" },
  { label: "Menu", href: "/menu" },
];

/**
 * Whether the address is a signed-in page or one below it: every page in
 * the menu, whoever may see it, and the other top-level pages. Home (`/`)
 * isn't, since signed out it's the sign-in screen.
 */
export function isSignedInPath(pathname: string): boolean {
  return [...MENU.flatMap((g) => g.items), ...OTHER_TOP_LEVEL].some(
    ({ href }) =>
      href !== "/" && (pathname === href || pathname.startsWith(`${href}/`)),
  );
}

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
  const parents = pages.filter(
    (p) => p.href !== "/" && pathname.startsWith(`${p.href}/`),
  );
  return parents.sort((a, b) => b.href.length - a.href.length)[0] ?? null;
}
