"use client";

import {
  Bell,
  Briefcase,
  Calendar,
  CalendarCheck,
  CalendarDays,
  CalendarRange,
  ChevronRight,
  Eye,
  IdCard,
  ImageIcon,
  KeyRound,
  Link2,
  Lock,
  MessageSquare,
  Newspaper,
  PanelLeft,
  QrCode,
  Banknote,
  Settings,
  Shield,
  Upload,
  User,
  UserPen,
  Users,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { parentOf } from "@/server/menu";
import { useShell } from "../../_shell/nav";
import { WayBack } from "../../_shell/page-frame";
import type { SettingsGroup } from "./groups";
import { PushSummary } from "./notifications/push-device";

// On phones `/settings` lists the groups and each group is its own page; on
// tablet and desktop the page is "Settings" with the sub-navigation beside
// the group, whose name is an h2, unless larger text leaves the group too
// little room.

const GROUP_ICONS = {
  shield: Shield,
  calendar: Calendar,
  settings: Settings,
  "panel-left": PanelLeft,
  "link-2": Link2,
  upload: Upload,
  users: Users,
  "id-card": IdCard,
  "calendar-range": CalendarRange,
  "calendar-days": CalendarDays,
  "calendar-check": CalendarCheck,
  bell: Bell,
  eye: Eye,
  image: ImageIcon,
  "message-square": MessageSquare,
  "key-round": KeyRound,
  "qr-code": QrCode,
  banknote: Banknote,
  briefcase: Briefcase,
  newspaper: Newspaper,
  user: User,
  "user-pen": UserPen,
};

/**
 * A group in the sub-navigation, under its heading. The system admin's
 * Settings has You and The app instead of You and Chapter.
 */
export type FrameGroup = Pick<
  SettingsGroup,
  "label" | "href" | "summary" | "tone" | "pushEndpoints"
> & {
  slug: string;
  section?: SettingsGroup["section"] | "The app";
  icon: keyof typeof GROUP_ICONS;
};

/**
 * Form pages opened from a group, by address: the group stays current in the
 * sub-navigation and the page's own name is the title.
 */
const FORM_PAGES: Record<string, string> = {
  "/settings/account/password": "Change password",
  "/settings/account/email": "Change email",
  "/settings/account/two-step": "Set up two-step sign-in",
  "/settings/account/two-step/change": "Change authenticator app",
  "/settings/account/two-step/codes": "Save your new backup codes",
  "/system/settings/two-step": "Two-step sign-in",
  "/system/settings/alerts/database-hours": "Database hours",
  "/system/settings/alerts/emails": "Emails sent today",
  "/system/settings/alerts/jobs": "Jobs run today",
  "/system/settings/alerts/storage": "Files stored",
  "/system/settings/alerts/messages": "Messages",
};

/** The groups that are a list or a table. */
const LISTS = [
  "/settings/chapter/terms",
  "/settings/chapter/account-types",
  "/settings/chapter/profile-fields",
  "/settings/chapter/calendars",
];

/** A heading's id: "The app" is `settings-the-app`. */
const sectionId = (section: string) =>
  `settings-${section.toLowerCase().replaceAll(" ", "-")}`;

/** The groups under their headings, You first, leaving out empty ones. */
function bySection(groups: FrameGroup[]) {
  return ([undefined, "You", "Chapter", "The app"] as const)
    .map((section) => ({
      section,
      groups: groups.filter((g) => g.section === section),
    }))
    .filter((s) => s.groups.length > 0);
}

export function SettingsFrame({
  groups,
  children,
}: {
  groups: FrameGroup[];
  children: ReactNode;
}) {
  const pathname = usePathname();
  const onList = pathname === "/settings" || pathname === "/system/settings";
  // Tablet and desktop open the first group beside the list.
  const current = onList
    ? groups[0]
    : groups.find(
        (g) => pathname === g.href || pathname.startsWith(`${g.href}/`),
      );
  const parent = parentOf(pathname, useShell().menu);
  const title = FORM_PAGES[pathname] ?? current?.label;
  // A group that is a list or a table fills the space beside the menu; its
  // forms, at addresses of their own, stay a field's width.
  const fills =
    current !== undefined &&
    LISTS.includes(current.href) &&
    (onList || pathname === current.href);
  return (
    <div className="w-full">
      <header className="flex min-h-12 flex-wrap items-center gap-2 border-b border-border-default py-2 lg:mt-1">
        {parent && <WayBack parent={parent} className="settings-menu:hidden" />}
        <h1
          id="page-title"
          tabIndex={-1}
          className="min-w-0 text-xl leading-7 font-semibold wrap-anywhere lg:text-2xl lg:leading-8"
        >
          <span className="settings-menu:hidden">
            {onList ? "Settings" : (title ?? "Settings")}
          </span>
          <span className="hidden settings-menu:inline">Settings</span>
        </h1>
      </header>
      <div className="max-w-[1280px] pt-4 settings-menu:flex settings-menu:gap-6">
        {groups.length > 0 && (
          <nav
            aria-label="Settings"
            className="hidden shrink-0 md:w-50 lg:w-55 settings-menu:block"
          >
            {bySection(groups).map(({ section, groups }, i) => (
              <div key={section ?? ""} className={cn(i > 0 && "mt-4")}>
                {section && (
                  <h2 className="px-2 pb-1 text-sm leading-5 font-semibold text-fg-muted lg:text-xs lg:leading-4.5">
                    {section}
                  </h2>
                )}
                <ul>
                  {groups.map((g) => {
                    const Icon = GROUP_ICONS[g.icon];
                    const isCurrent = g === current;
                    return (
                      <li key={g.slug}>
                        <Link
                          href={g.href}
                          aria-current={isCurrent ? "page" : undefined}
                          className={cn(
                            "flex min-h-11 items-center gap-2 rounded-md px-2 text-fg-default hover:bg-control-hover focus-visible:-outline-offset-2 lg:min-h-8 lg:text-sm",
                            isCurrent && "bg-control-hover font-semibold",
                          )}
                        >
                          <Icon
                            aria-hidden
                            className="size-4 shrink-0 text-fg-muted"
                          />
                          <span className="min-w-0 wrap-anywhere">
                            {g.label}
                          </span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>
        )}
        <div
          className={cn(
            "min-w-0 flex-1",
            // A list's add button sits on the heading's line (HeadingAction).
            fills ? "relative" : "md:max-w-[640px]",
          )}
        >
          {title && (
            <h2 className="mb-4 hidden border-b border-border-muted pb-2 text-base leading-6 font-semibold settings-menu:block">
              {title}
            </h2>
          )}
          {/* The forms here need JavaScript, so say so
              instead of letting a save do nothing. */}
          <noscript>
            <p className="mb-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
              This page needs JavaScript. Turn it on in your browser.
            </p>
          </noscript>
          {children}
        </div>
      </div>
    </div>
  );
}

/**
 * A list group's button that adds one, at the right end of the group's heading
 * line. Where that line isn't shown, the list has its own under the box.
 */
export function HeadingAction({ children }: { children: ReactNode }) {
  return (
    <div className="absolute -top-0.5 right-0 hidden settings-menu:block">
      {children}
    </div>
  );
}

/** Phones: the groups as link rows under their heading (`/settings`). */
export function SettingsList({ groups: all }: { groups: FrameGroup[] }) {
  return (
    <div className="flex flex-col gap-6 settings-menu:hidden">
      {bySection(all).map(({ section, groups }) => (
        <section
          key={section ?? ""}
          aria-labelledby={section && sectionId(section)}
          aria-label={section ? undefined : "Settings"}
        >
          {section && (
            <h2
              id={sectionId(section)}
              className="mt-2 mb-2 text-[0.8125rem] leading-4.5 font-semibold text-fg-muted"
            >
              {section}
            </h2>
          )}
          <ul className="overflow-hidden rounded-md border border-border-default">
            {groups.map((g) => {
              const Icon = GROUP_ICONS[g.icon];
              return (
                <li
                  key={g.slug}
                  className="border-border-muted not-first:border-t"
                >
                  <Link
                    href={g.href}
                    className="flex min-h-14 items-start gap-[12px] px-[16px] py-3 focus-inside hover:bg-control-hover"
                  >
                    <Icon
                      aria-hidden
                      className="mt-0.5 size-4 shrink-0 text-fg-muted"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[0.9375rem] leading-5 font-semibold wrap-normal">
                        {g.label}
                      </span>
                      <span
                        className={cn(
                          "block text-[0.8125rem] leading-4.5 wrap-anywhere",
                          g.tone === "danger"
                            ? "font-semibold text-danger-fg"
                            : g.tone === "attention"
                              ? "font-semibold text-attention-subtle-fg"
                              : "text-fg-muted",
                        )}
                      >
                        {g.pushEndpoints ? (
                          <PushSummary endpoints={g.pushEndpoints} />
                        ) : (
                          g.summary
                        )}
                      </span>
                    </span>
                    <ChevronRight
                      aria-hidden
                      className="size-4 shrink-0 self-center text-fg-muted"
                    />
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Empty state with a lock icon, for a page the member may not open. */
export function NoPermission() {
  return (
    <div className="flex flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
      <Lock aria-hidden className="size-6 text-fg-muted" />
      <p className="text-base leading-6 font-semibold">
        You don&apos;t have access.
      </p>
      <p className="text-fg-muted">Ask an admin for access.</p>
    </div>
  );
}
