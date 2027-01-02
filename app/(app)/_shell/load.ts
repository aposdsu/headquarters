import { and, eq, isNull } from "drizzle-orm";
import { cookies } from "next/headers";
import { after } from "next/server";
import {
  liveBanners,
  unseenPopups,
  type BannerView,
  type PopupView,
} from "@/server/announcements";
import {
  appName,
  CHAPTER_SETTING_DEFAULTS,
  getChapterSettings,
  onChapterColor,
} from "@/server/chapter-settings";
import { adminsWarning } from "@/server/admins-warning";
import { getDb } from "@/server/db";
import { loadPhotoUrls } from "@/server/members/photos";
import {
  accounts,
  memberPreferences,
  members,
  storedFiles,
} from "@/server/db/schema";
import { isOn, testingFeatures } from "@/server/features/check";
import { refreshBusyTimesIfStale } from "@/server/google/busy-times";
import { FEATURES, type Feature } from "@/server/features/list";
import type { GoogleWarning } from "@/server/google/warning";
import { buildMenu, SYSTEM_MENU, type MenuGroup } from "@/server/menu";
import { seesAnyBudget } from "@/server/budgets";
import {
  memberInitials,
  memberName,
  memberNameColumns,
} from "@/server/members/name";
import { getMenuSettings } from "@/server/menu-settings";
import { messagesService } from "@/server/messages/service";
import { invitationsOpen } from "@/server/onboarding";
import { newCount } from "@/server/notifications/read";
import { can, editsACalendar } from "@/server/permissions/check";
import { preferenceFrom } from "@/server/preferences";
import { setupFinished } from "@/server/setup";
import { perRequest } from "@/server/per-request";
import { getRequestAccess, getRequestActor } from "@/server/request";
import { signDownload } from "@/server/storage/client";
import type { MessagesBarSetup } from "./messages-bar";
import {
  SERVICE_SLUGS,
  serviceFor,
  type ServiceSlug,
} from "@/server/services/list";
import { SERVICES_LIST_COOKIE, SIDEBAR_COOKIE } from "./sidebar-cookie";

export type Shell = {
  /**
   * The system admin login's shell: its own pages, no chapter pages,
   * Search or settings button, and an account menu with only Sign out.
   */
  systemAdmin?: true;
  appName: string;
  chapterColor: string;
  onChapterColor: string;
  /** A link to the chapter's uploaded logo, or null for the placeholder mark. */
  logoUrl: string | null;
  menu: MenuGroup[];
  /** Features on only for some people, which the member is one of: their pages say "Testing". */
  testing: Feature[];
  /** Whether "Your profile" shows: profiles are behind the roster switch. */
  profileOn: boolean;
  /** Whether "Report a bug" shows in the menu. */
  bugReports: boolean;
  /** Whether Search offers announcements. */
  announcements: boolean;
  /** Whether Search offers blog posts. */
  blog: boolean;
  member: {
    name: string;
    initials: string;
    email: string;
    /** A link to their profile photo, or null for their initials. */
    photoUrl: string | null;
  };
  /** The bell: how many notifications are new, or null with the feature off (no bell). */
  notifications: { count: number } | null;
  collapsed: boolean;
  /**
   * The system admin's services, listed under Services in the menu, and
   * whether this browser chose to show or hide the list (none: not chosen).
   */
  services?: {
    list: { slug: ServiceSlug; name: string }[];
    shown: "open" | "closed" | null;
  };
  /** A new member who hasn't finished onboarding, which comes before the app. */
  onboarding?: true;
  /** The admins' warning; null for anyone else and while nothing is broken. */
  googleWarning: GoogleWarning | null;
  /** Announcement banners live for this member now, latest first. */
  banners: BannerView[];
  /** Whose messages are counted, for a member who has Messages. */
  messagesFor?: string;
  /** The Messages bar, for a member who has Messages and hasn't turned it off. */
  messagesBar?: MessagesBarSetup;
  /** Whether Money has its dues tabs for the member, for its loading screen's shape. */
  seesDues?: boolean;
  /** Announcement pop-ups this member hasn't seen whose window includes now, latest first. */
  popups: PopupView[];
};

/** The shell writes it into a <style> tag, so only ever a #RRGGBB color. */
const shellColor = (color: string) =>
  /^#[0-9a-f]{6}$/i.test(color) ? color : CHAPTER_SETTING_DEFAULTS.color;

/** What the shell shows the signed-in member, or null when nobody is. */
export const loadShell = perRequest(async (): Promise<Shell | null> => {
  const actor = await getRequestActor();
  if (!actor) return null;
  const db = getDb();
  const [access, settings, menuSettings, [member], cookieStore] =
    await Promise.all([
      getRequestAccess(),
      getChapterSettings(db),
      getMenuSettings(db),
      db
        .select({
          ...memberNameColumns,
          email: accounts.email,
          onboardingStep: members.onboardingStep,
          messages: memberPreferences.value,
        })
        .from(members)
        .innerJoin(accounts, eq(accounts.id, members.accountId))
        // With the member, so the Messages bar costs no page a query.
        .leftJoin(
          memberPreferences,
          and(
            eq(memberPreferences.memberId, members.id),
            eq(memberPreferences.name, "messages"),
          ),
        )
        .where(eq(members.id, actor.memberId)),
      cookies(),
    ]);
  if (!access) return null;
  const on = new Set<Feature>();
  for (const { name } of FEATURES) {
    if (await isOn(db, name, access)) on.add(name);
  }
  // Using HQ refreshes the busy times behind the free-time heat map, after the
  // page is sent and at most once an hour.
  if (on.has("calendar-reading")) {
    after(() => refreshBusyTimesIfStale(db, actor.memberId));
  }
  // Read as the page loads: nothing checks a window on a timer.
  const [banners, popups] = on.has("announcements")
    ? await Promise.all([liveBanners(db, access), unseenPopups(db, access)])
    : [[], []];
  const color = shellColor(settings.color);
  return {
    appName: appName(settings),
    chapterColor: color,
    onChapterColor: onChapterColor(color),
    logoUrl: await chapterLogoUrl(settings.logoFileKey),
    messagesFor:
      on.has("messages") && messagesService() ? actor.memberId : undefined,
    messagesBar:
      on.has("messages") && preferenceFrom("messages", member.messages).showBar
        ? {
            me: actor.memberId,
            live: messagesService() !== null,
            managesChats: can(access, "manage-chapter-chats"),
            events: on.has("events"),
            timeZone: settings.timeZone,
          }
        : undefined,
    seesDues: on.has("dues") && can(access, "manage-dues-and-fees"),
    menu: buildMenu(
      {
        isAdmin: access.isAdmin,
        onExecutiveBoard: access.onExecutiveBoard,
        can: (p) => can(access, p),
        isOn: (f) => on.has(f),
        editsCalendars: on.has("events") && editsACalendar(access),
        setupPending:
          access.isAdmin &&
          on.has("chapter-setup") &&
          !(await setupFinished(db)),
        seesBudgets: on.has("ledger") && (await seesAnyBudget(db, access)),
      },
      menuSettings,
    ),
    testing: await testingFeatures(db, access),
    profileOn: on.has("roster"),
    bugReports: on.has("bug-reports"),
    announcements: on.has("announcements"),
    blog: on.has("blog"),
    member: {
      name: memberName(member),
      initials: memberInitials(member),
      email: member.email,
      photoUrl:
        (await loadPhotoUrls(db, [actor.memberId], "small")).get(
          actor.memberId,
        ) ?? null,
    },
    notifications: on.has("notifications")
      ? { count: await newCount(db, actor.memberId) }
      : null,
    collapsed: cookieStore.get(SIDEBAR_COOKIE)?.value === "collapsed",
    ...(member.onboardingStep &&
      (await invitationsOpen(db)) && { onboarding: true as const }),
    googleWarning: access.isAdmin
      ? await adminsWarning(db, { push: on.has("push-notifications") })
      : null,
    banners,
    popups,
  };
});

/** The system admin's shell, for its pages under /system. */
export async function loadSystemShell(who: {
  name: string;
  initials: string;
  email: string;
}): Promise<Shell> {
  const [settings, cookieStore] = await Promise.all([
    getChapterSettings(getDb()),
    cookies(),
  ]);
  const color = shellColor(settings.color);
  return {
    systemAdmin: true,
    appName: appName(settings),
    chapterColor: color,
    onChapterColor: onChapterColor(color),
    logoUrl: await chapterLogoUrl(settings.logoFileKey),
    menu: SYSTEM_MENU,
    testing: [],
    profileOn: false,
    bugReports: false,
    announcements: false,
    blog: false,
    member: {
      name: who.name,
      initials: who.initials,
      email: who.email,
      photoUrl: null,
    },
    notifications: null,
    collapsed: cookieStore.get(SIDEBAR_COOKIE)?.value === "collapsed",
    services: {
      list: SERVICE_SLUGS.map((slug) => ({
        slug,
        name: serviceFor(slug).name,
      })),
      shown: shownList(cookieStore.get(SERVICES_LIST_COOKIE)?.value),
    },
    googleWarning: null,
    banners: [],
    popups: [],
  };
}

const shownList = (value: string | undefined) =>
  value === "open" || value === "closed" ? value : null;

/** A link that opens the chapter's logo for an hour, or null with none. */
export async function chapterLogoUrl(
  key: string | null,
): Promise<string | null> {
  if (!key) return null;
  const [file] = await getDb()
    .select({ bucket: storedFiles.bucket })
    .from(storedFiles)
    .where(and(eq(storedFiles.key, key), isNull(storedFiles.deletedAt)));
  return file ? signDownload(file.bucket, key) : null;
}
