import { isNull } from "drizzle-orm";
import { getAccountSettings } from "@/server/account-settings";
import { listAccountTypes } from "@/server/account-types";
import { appName, getChapterSettings } from "@/server/chapter-settings";
import { listCategories } from "@/server/blog/read";
import { getCheckInSettings } from "@/server/check-in";
import { getDb } from "@/server/db";
import { calendars } from "@/server/db/schema";
import { isOn } from "@/server/features/check";
import type { Database } from "@/server/db";
import { listSubscribedCalendars } from "@/server/subscribed-calendars";
import { getCalendarConnection } from "@/server/google/member-calendar";
import { FEATURES, type Feature } from "@/server/features/list";
import { menuPageGroups } from "@/server/menu";
import { getMenuSettings } from "@/server/menu-settings";
import {
  can,
  canEditCalendar,
  editsACalendar,
} from "@/server/permissions/check";
import { memberRecordsVisits } from "@/server/recording";
import { leaders } from "@/server/setup";
import { getRequestAccess } from "@/server/request";
import { loadMemberNames } from "@/server/members/name";
import { loadPushSetup } from "@/server/notifications/push-setup";
import { getVenmoAccount } from "@/server/store";
import { listProfileFields } from "@/server/profile-fields";
import { listTerms } from "@/server/terms";
import { timeZoneSummary } from "@/lib/time-zones";
import { getWaitlistSettings } from "@/server/waitlist";

// Which Settings groups the signed-in member can open, with each one's
// summary line. Groups added later go here, each with its
// permission.

export type SettingsGroup = {
  slug:
    | "account"
    | "notifications"
    | "google-calendar"
    | "privacy"
    | "edit-profile"
    | "general"
    | "menu"
    | "terms"
    | "account-types"
    | "profile-fields"
    | "check-in"
    | "money"
    | "calendars"
    | "events"
    | "positions"
    | "blog";
  /** The member's own groups (You) come before the chapter's. */
  section: "You" | "Chapter";
  label: string;
  href: string;
  icon:
    | "shield"
    | "bell"
    | "eye"
    | "calendar"
    | "settings"
    | "panel-left"
    | "calendar-range"
    | "users"
    | "id-card"
    | "qr-code"
    | "banknote"
    | "calendar-days"
    | "calendar-check"
    | "briefcase"
    | "newspaper"
    | "link-2"
    | "upload"
    | "user-pen";
  summary: string;
  /** Notifications: the member's devices with push on. The browser knows if it's one, and then says so in place of the summary. */
  pushEndpoints?: string[];
  /** Set when the group needs attention, as Calendars does when one can't be read. */
  tone?: "danger" | "attention";
};

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export async function loadSettingsGroups(): Promise<SettingsGroup[]> {
  const access = await getRequestAccess();
  if (!access) return [];
  const db = getDb();
  const [settings, menu, account] = await Promise.all([
    getChapterSettings(db),
    getMenuSettings(db),
    getAccountSettings(db, access.memberId),
  ]);
  const groups: SettingsGroup[] = [];
  // Account is always there.
  if (account) {
    groups.push({
      slug: "account",
      section: "You",
      label: "Account",
      href: "/settings/account",
      icon: "shield",
      summary: account.email,
    });
  }
  const on = await featuresOn(access);
  if (on("notifications")) {
    groups.push({
      slug: "notifications",
      section: "You",
      label: "Notifications",
      href: "/settings/notifications",
      icon: "bell",
      summary: "Push is off for this device",
      pushEndpoints: (await loadPushSetup(db, access))?.endpoints,
    });
  }
  // Google Calendar shows only while calendar-reading is on.
  if (on("calendar-reading")) {
    const connection = await getCalendarConnection(db, access.memberId);
    groups.push({
      slug: "google-calendar",
      section: "You",
      label: "Google Calendar",
      href: "/settings/google-calendar",
      icon: "calendar",
      summary: connection
        ? `Connected as ${connection.email}`
        : "Not connected",
    });
  }
  const records = await memberRecordsVisits(db, access.memberId);
  groups.push({
    slug: "privacy",
    section: "You",
    label: "Privacy",
    href: "/settings/privacy",
    icon: "eye",
    summary: `Recording your visits is ${records ? "on" : "off"}`,
  });
  // Not a group: it opens the member's own Edit profile page.
  const me = on("roster")
    ? (await loadMemberNames(db, [access.memberId])).get(access.memberId)
    : undefined;
  if (me) {
    groups.push({
      slug: "edit-profile",
      section: "You",
      label: "Edit profile",
      href: `/members/${access.memberId}/edit`,
      icon: "user-pen",
      summary: me.pronouns ? `${me.name} · ${me.pronouns}` : me.name,
    });
  }
  if (!on("chapter-setup")) return groups;
  if (can(access, "change-chapter-settings")) {
    groups.push({
      slug: "general",
      section: "Chapter",
      label: "General",
      href: "/settings/chapter/general",
      icon: "settings",
      summary: `${appName(settings)} · ${timeZoneSummary(settings.timeZone)}`,
    });
  }
  if (can(access, "change-the-menu")) {
    const pages = menuPageGroups(on, menu).flatMap((g) => g.pages);
    const hidden = pages.filter((p) => !p.shown).length;
    const links = menu.links.length;
    groups.push({
      slug: "menu",
      section: "Chapter",
      label: "Menu",
      href: "/settings/chapter/menu",
      icon: "panel-left",
      summary: [
        hidden
          ? `${pages.length - hidden} pages shown · ${hidden} hidden`
          : plural(pages.length, "page"),
        ...(links ? [plural(links, "link")] : []),
      ].join(" · "),
    });
  }
  if (
    can(access, "change-chapter-settings") ||
    can(access, "change-term-dates")
  ) {
    const current = (await listTerms(db)).find((t) => t.isCurrent);
    groups.push({
      slug: "terms",
      section: "Chapter",
      label: "Terms",
      href: "/settings/chapter/terms",
      icon: "calendar-range",
      summary: current ? `${current.name} is current` : "No current term",
    });
  }
  if (can(access, "change-chapter-settings")) {
    const types = await listAccountTypes(db);
    groups.push({
      slug: "account-types",
      section: "Chapter",
      label: "Account types",
      href: "/settings/chapter/account-types",
      icon: "users",
      summary: types.length
        ? types.map((t) => t.name).join(", ")
        : "No account types yet",
    });
  }
  if (on("roster") && can(access, "change-chapter-settings")) {
    const fields = await listProfileFields(db);
    groups.push({
      slug: "profile-fields",
      section: "Chapter",
      label: "Profile fields",
      href: "/settings/chapter/profile-fields",
      icon: "id-card",
      summary: plural(fields.length, "field"),
    });
  }
  if (on("check-in") && can(access, "change-chapter-settings")) {
    const ways = await getCheckInSettings(db);
    const named = [
      ways.qr && "QR code",
      ways.photo && "photo",
      ways.typed && "typed code",
    ].filter(Boolean) as string[];
    groups.push({
      slug: "check-in",
      section: "Chapter",
      label: "Check-in",
      href: "/settings/chapter/check-in",
      icon: "qr-code",
      summary: named.length
        ? named.join(", ").replace(/^./, (c) => c.toUpperCase())
        : "Turned off",
    });
  }
  if ((on("dues") || on("store")) && can(access, "change-chapter-settings")) {
    const venmo = await getVenmoAccount(db);
    groups.push({
      slug: "money",
      section: "Chapter",
      label: "Money",
      href: "/settings/chapter/money",
      icon: "banknote",
      summary: venmo ? `Venmo ${venmo}` : "No Venmo account",
    });
  }
  // A calendar's editors see the group too, with only their calendars, while
  // events, which editing belongs to, is on.
  if (
    on("month-calendar") &&
    (can(access, "manage-calendars") ||
      (on("events") && editsACalendar(access)))
  ) {
    // An editor counts only the calendars they can edit, never a subscribed
    // one, which nobody edits in HQ.
    const editorSummary = async () => {
      const ids = await db
        .select({ id: calendars.id })
        .from(calendars)
        .where(isNull(calendars.subscribedGoogleId));
      const shown = ids.filter((c) => canEditCalendar(access, c.id));
      return { summary: plural(shown.length, "calendar") };
    };
    groups.push({
      slug: "calendars",
      section: "Chapter",
      label: "Calendars",
      href: "/settings/chapter/calendars",
      icon: "calendar-days",
      ...(can(access, "manage-calendars")
        ? await calendarsSummary(db, on("subscribed-calendars"))
        : await editorSummary()),
    });
  }
  if (on("events") && can(access, "change-chapter-settings")) {
    const { askFirst } = await getWaitlistSettings(db);
    // The settings that are on, by short name, in the page's order, then
    // late cancels.
    const turnedOn = [
      settings.chairsCanEditEvents && "Chairs can edit",
      settings.chairCredit && "Chair credit",
      on("waiting-list") && askFirst && "Ask me first",
      settings.closeNeedsApproval && "Closing needs approval",
      settings.cancelAfterStart && "Late cancels",
      settings.closeTaskTo === "everyone-who-can-close" &&
        "Close task to everyone who can close",
    ].filter(Boolean);
    groups.push({
      slug: "events",
      section: "Chapter",
      label: "Events",
      href: "/settings/chapter/events",
      icon: "calendar-check",
      summary: turnedOn.join(" · ") || "Nothing extra turned on",
    });
  }
  if (can(access, "change-permissions")) {
    const { treasurer, president } = await leaders(db);
    groups.push({
      slug: "positions",
      section: "Chapter",
      label: "Treasurer and President",
      href: "/settings/chapter/positions",
      icon: "briefcase",
      ...(treasurer
        ? {
            summary: `${treasurer.name} · ${president?.name ?? "No President chosen"}`,
          }
        : { summary: "Treasurer not set", tone: "attention" as const }),
    });
  }
  if (on("blog") && can(access, "publish-blog-posts")) {
    const { length } = await listCategories(db);
    groups.push({
      slug: "blog",
      section: "Chapter",
      label: "Blog",
      href: "/settings/chapter/blog",
      icon: "newspaper",
      summary: `${length} ${length === 1 ? "category" : "categories"}`,
    });
  }
  return groups;
}

// "7 calendars · 1 subscribed", or one HQ can't read in attention.
async function calendarsSummary(
  db: Database,
  subscribedOn: boolean,
): Promise<{ summary: string; tone?: "attention" }> {
  const theirs = await listSubscribedCalendars(db);
  const total =
    (await db.$count(calendars)) - (subscribedOn ? 0 : theirs.length);
  if (!subscribedOn || theirs.length === 0) {
    return { summary: plural(total, "calendar") };
  }
  const unread = theirs.find((c) => c.readFailedAt);
  return unread
    ? { summary: `${unread.name} can't be read`, tone: "attention" }
    : {
        summary: `${plural(total, "calendar")} · ${theirs.length} subscribed`,
      };
}

export async function featuresOn(
  access: NonNullable<Awaited<ReturnType<typeof getRequestAccess>>>,
): Promise<(f: Feature) => boolean> {
  const on = new Set<Feature>();
  for (const { name } of FEATURES) {
    if (await isOn(getDb(), name, access)) on.add(name);
  }
  return (f) => on.has(f);
}
