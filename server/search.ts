import {
  and,
  asc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { listAnnouncements } from "./announcements.ts";
import { findBlogPosts } from "./blog/read.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday, formatChapterTime } from "./chapter-time.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  accountTypes,
  calendars,
  eventChairs,
  eventCredits,
  events,
  eventSignUps,
  groups,
  memberAccountTypes,
  members,
  positions,
  profileAnswers,
  terms,
} from "./db/schema.ts";
import { isOn } from "./features/check.ts";
import {
  eventsWithCalendar,
  loadCalendarAudiences,
  whoCanSeeCalendar,
} from "./calendars.ts";
import { canSeeEvent, suggestionColumns, suggestionOf } from "./events.ts";
import { FEATURES, type Feature } from "./features/list.ts";
import { seesAnyBudget } from "./budgets.ts";
import { buildMenu, type MenuIcon } from "./menu.ts";
import { loadPositionNames } from "./position-names.ts";
import { termForToday } from "./terms.ts";
import {
  memberNameColumns,
  memberNameSql,
  shownFirstNameSql,
  toMemberName,
} from "./members/name.ts";
import { can, editsACalendar, type Access } from "./permissions/check.ts";
import {
  canSee,
  listProfileFields,
  profileViewer,
  type Visibility,
} from "./profile-fields.ts";
import type { Permission } from "./permissions/list.ts";
import { allIn, mapIn } from "./in-turn.ts";
import { loadPhotoUrls } from "./members/photos.ts";

// HQ's Search.
// It reads, so it isn't an action: nothing changes and nothing goes in the
// audit log. Every type reads through the member's Access, so a result, and
// every count, holds only what that member may see. Rows carry only what a
// result shows; never an email, even when the search matched one.

export const SEARCH_TYPES = [
  "members",
  "groups",
  "events",
  "pages",
  "announcements",
  "blog-posts",
] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

/** What Search looks in to start: announcements and blog posts only when asked. */
export const DEFAULT_TYPES: readonly SearchType[] = [
  "members",
  "groups",
  "events",
  "pages",
];

export const SORTS = ["best", "newest", "oldest", "az"] as const;
export type Sort = (typeof SORTS)[number];

/** The menu's icons, plus Settings for the settings pages. */
export type SearchIcon = MenuIcon | "settings";

export type SearchRow = {
  key: string;
  label: string;
  href: string;
  /** The small text at the row's right end: a status, "Group", "Officer". */
  detail: string;
  /** A destination's icon, or the member's avatar: their photo, or null for their initials. */
  icon: SearchIcon | { initials: string; photoUrl: string | null };
};

export type SearchGroup = {
  type: SearchType;
  total: number;
  rows: SearchRow[];
};

export type SearchInput = {
  q: string;
  types: readonly SearchType[];
  sort?: Sort;
  /** An account type's id: only members of that status this term. */
  status?: string;
  /** Events starting in the last 30 days ("30d"), this term ("term") or last term ("last-term"). */
  date?: string;
  /** A chapter calendar's id: only events on that calendar. */
  calendar?: string;
};

type Found = SearchRow & { words: string[]; date?: Date };

/**
 * Every result of each type asked for, in the order the groups are shown, sorted.
 * Callers show the first few; `total` is the full count.
 *
 * ponytail: reads every match and ranks in JavaScript, fine for a chapter of
 * a few hundred members; move ranking and paging into SQL if that grows.
 */
export async function search(
  db: Database,
  access: Access,
  { q, types, sort = "best", status, date, calendar }: SearchInput,
): Promise<SearchGroup[]> {
  const text = q.trim().toLowerCase();
  if (!text) return [];
  const finders: Record<SearchType, () => Promise<Found[]>> = {
    // Results open profiles, so they need the Members feature.
    members: async () =>
      (await isOn(db, "roster", access))
        ? findMembers(db, access, text, status)
        : [],
    groups: () => findGroups(db, text),
    events: async () =>
      (await isOn(db, "events", access))
        ? findEvents(db, access, text, date, calendar)
        : [],
    pages: () => findPages(db, access, text),
    announcements: async () =>
      (await isOn(db, "announcements", access))
        ? findAnnouncements(db, access, text)
        : [],
    "blog-posts": async () =>
      (await isOn(db, "blog", access)) ? findPosts(db, access, text) : [],
  };
  return mapIn(
    db,
    SEARCH_TYPES.filter((t) => types.includes(t)),
    async (type) => {
      const found = await finders[type]();
      const rows = order(found, text, sort).map(
        ({ key, label, href, detail, icon }) => ({
          key,
          label,
          href,
          detail,
          icon,
        }),
      );
      return { type, total: rows.length, rows };
    },
  );
}

/** Best match: exact names first, then a word starting with it, then the rest. */
export function rank(words: readonly string[], text: string): number {
  let best = 2;
  for (const word of words) {
    const w = word.toLowerCase();
    if (w === text) return 0;
    if (w.startsWith(text) || w.includes(` ${text}`)) best = 1;
  }
  return best;
}

function order(found: Found[], text: string, sort: Sort): Found[] {
  const az = (a: Found, b: Found) => a.label.localeCompare(b.label);
  // Ties keep the finder's order: names A–Z, pages in menu order.
  const best = (a: Found, b: Found) =>
    rank(a.words, text) - rank(b.words, text);
  const byDate = (dir: 1 | -1) => (a: Found, b: Found) =>
    // Results with no date (groups, pages) go after dated ones.
    a.date && b.date
      ? dir * (a.date.getTime() - b.date.getTime()) || best(a, b)
      : a.date
        ? -1
        : b.date
          ? 1
          : best(a, b);
  const compare = {
    best,
    az,
    newest: byDate(-1),
    oldest: byDate(1),
  }[sort];
  return [...found].sort(compare);
}

/** The announcements this member may read whose text, poster or audience matches. */
async function findAnnouncements(
  db: Database,
  access: Access,
  text: string,
): Promise<Found[]> {
  const [{ timeZone }, found] = await allIn(db, [
    async () => getChapterSettings(db),
    async () => listAnnouncements(db, access.memberId, { search: text }),
  ]);
  return found.map((a) => {
    const postedAt = new Date(a.postedAt!);
    const firstLine = a.text.split("\n")[0]!;
    return {
      key: `announcement:${a.id}`,
      label: firstLine.length > 80 ? `${firstLine.slice(0, 80)}…` : firstLine,
      href: `/announcements#announcement-${a.id}`,
      detail: `${a.poster.name} · ${formatChapterTime(postedAt, timeZone, "EEE, MMM d")}`,
      icon: "megaphone",
      words: [a.text],
      date: postedAt,
    };
  });
}

/** The blog posts this member may read whose title, words or author matches. */
async function findPosts(
  db: Database,
  access: Access,
  text: string,
): Promise<Found[]> {
  const [{ timeZone }, found] = await allIn(db, [
    async () => getChapterSettings(db),
    async () => findBlogPosts(db, access, text),
  ]);
  return found.map((p) => ({
    key: `blog-post:${p.id}`,
    label: p.title || "Untitled post",
    href: `/blog/${p.id}`,
    detail: `${p.author} · ${formatChapterTime(p.date, timeZone, "MMM d")}`,
    icon: "newspaper",
    words: [p.title, p.author],
    date: p.date,
  }));
}

/** Matches the text anywhere, with Postgres's wildcards taken literally. */
const containing = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;

async function findMembers(
  db: Database,
  access: Access,
  text: string,
  status: string | undefined,
): Promise<Found[]> {
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const termToday = db
    .select({ id: terms.id })
    .from(terms)
    .where(and(lte(terms.startsOn, today), gte(terms.endsOn, today)));
  const rows = await db
    .select({
      ...memberNameColumns,
      createdAt: members.createdAt,
      status: accountTypes.name,
      nameMatches: sql<boolean>`${memberNameSql} ilike ${containing(text)}`,
    })
    .from(members)
    .leftJoin(
      memberAccountTypes,
      and(
        eq(memberAccountTypes.memberId, members.id),
        inArray(memberAccountTypes.termId, termToday),
      ),
    )
    .leftJoin(
      accountTypes,
      eq(accountTypes.id, memberAccountTypes.accountTypeId),
    )
    .where(
      and(
        or(
          // The name as HQ shows it: the full first name is private.
          ilike(memberNameSql, containing(text)),
          ilike(members.email, containing(text)),
        ),
        status ? eq(accountTypes.id, status) : undefined,
        // Members removed from the chapter aren't in the roster to find.
        isNull(members.removedAt),
      ),
    )
    .orderBy(asc(shownFirstNameSql), asc(members.lastName));
  // A match on the email alone counts only where this member may see the
  // email; otherwise a search would tell them a hidden address.
  const seesEmail = await emailVisibility(
    db,
    access,
    rows.filter((r) => !r.nameMatches).map((r) => r.id),
  );
  const found = rows.filter((m) => m.nameMatches || seesEmail(m.id));
  const photos = await loadPhotoUrls(
    db,
    found.map((m) => m.id),
    "small",
  );
  return found.map((m) => {
    const shown = toMemberName(m);
    return {
      key: `member:${m.id}`,
      label: shown.name,
      href: `/members/${m.id}`,
      detail: m.status ?? "",
      icon: {
        initials: shown.initials,
        photoUrl: photos.get(m.id) ?? null,
      },
      words: [shown.name, shown.firstName, shown.lastName],
      date: m.createdAt,
    };
  });
}

/** Whether the searcher may see each of these members' contact email. */
async function emailVisibility(
  db: Database,
  access: Access,
  ids: string[],
): Promise<(id: string) => boolean> {
  if (!ids.length) return () => false;
  const [viewer, fields] = await allIn(db, [
    async () => profileViewer(db, access),
    async () => listProfileFields(db),
  ]);
  const email = fields.find((f) => f.key === "email")!;
  const choices = await db
    .select({
      memberId: profileAnswers.memberId,
      visibility: profileAnswers.visibility,
    })
    .from(profileAnswers)
    .where(
      and(
        eq(profileAnswers.fieldId, email.id),
        inArray(profileAnswers.memberId, ids),
      ),
    );
  const choice = new Map(choices.map((c) => [c.memberId, c.visibility]));
  return (id) =>
    canSee(email, (choice.get(id) ?? null) as Visibility | null, id, viewer);
}

/**
 * Events the member may see whose title matches: upcoming ones soonest first,
 * then past ones most recent first, each with its date. Filtered by when it
 * starts and by its calendar: the one chosen for it, or else its main
 * requirement's.
 */
async function findEvents(
  db: Database,
  access: Access,
  text: string,
  date: string | undefined,
  calendar: string | undefined,
): Promise<Found[]> {
  const [rows, { timeZone }, window] = await allIn(db, [
    async () =>
      db
        .select({
          id: events.id,
          title: events.title,
          startsAt: events.startsAt,
          allDay: events.allDay,
          whoCanSee: events.whoCanSee,
          organiserId: events.organiserMemberId,
          ...suggestionColumns,
        })
        .from(events)
        .where(
          and(
            ilike(events.title, containing(text)),
            calendar
              ? or(
                  eq(events.calendarId, calendar),
                  and(
                    isNull(events.calendarId),
                    inArray(
                      events.id,
                      db
                        .select({ id: eventCredits.eventId })
                        .from(eventCredits)
                        .innerJoin(
                          calendars,
                          eq(
                            calendars.requirementId,
                            eventCredits.requirementId,
                          ),
                        )
                        .where(
                          and(
                            eq(eventCredits.kind, "attending"),
                            eq(eventCredits.position, 0),
                            eq(calendars.id, calendar),
                          ),
                        ),
                    ),
                  ),
                )
              : undefined,
          ),
        ),
    async () => getChapterSettings(db),
    async () => dateWindow(db, date),
  ]);
  const chairs = rows.length
    ? await db
        .select({
          eventId: eventChairs.eventId,
          memberId: eventChairs.memberId,
        })
        .from(eventChairs)
        .where(
          inArray(
            eventChairs.eventId,
            rows.map((r) => r.id),
          ),
        )
    : [];
  // Each event's calendar decides first who can see it.
  const calendarOf = new Map(
    rows.length
      ? (
          await eventsWithCalendar(db).where(
            inArray(
              events.id,
              rows.map((r) => r.id),
            ),
          )
        ).map((e) => [e.eventId, e.calendarId])
      : [],
  );
  const audiences = await loadCalendarAudiences(db);
  const theirs = new Set(
    rows.length
      ? (
          await db
            .select({ eventId: eventSignUps.eventId })
            .from(eventSignUps)
            .where(
              and(
                eq(eventSignUps.memberId, access.memberId),
                isNull(eventSignUps.cancelledAt),
                inArray(
                  eventSignUps.eventId,
                  rows.map((r) => r.id),
                ),
              ),
            )
        ).map((s) => s.eventId)
      : [],
  );
  const at = now();
  const seen = rows.filter((r) => {
    const day = formatChapterTime(r.startsAt, timeZone, "yyyy-MM-dd");
    const inWindow =
      !window ||
      (window.from <= day &&
        day <= window.to &&
        (window.until === undefined || r.startsAt <= window.until));
    return (
      inWindow &&
      canSeeEvent(access, {
        whoCanSee: r.whoCanSee ?? "everyone",
        calendarId: calendarOf.get(r.id) ?? null,
        calendarWhoCanSee: whoCanSeeCalendar(
          audiences,
          calendarOf.get(r.id) ?? null,
        ),
        signedUpIds: theirs.has(r.id) ? [access.memberId] : [],
        organiserId: r.organiserId,
        suggestion: suggestionOf(r),
        chairIds: chairs
          .filter((c) => c.eventId === r.id)
          .map((c) => c.memberId),
      })
    );
  });
  const upcoming = seen
    .filter((r) => r.startsAt >= at)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const past = seen
    .filter((r) => r.startsAt < at)
    .sort((a, b) => b.startsAt.getTime() - a.startsAt.getTime());
  return [...upcoming, ...past].map((r) => {
    const when = formatChapterTime(
      r.startsAt,
      timeZone,
      r.allDay ? "EEE, MMM d" : "EEE, MMM d · h:mm a",
    );
    return {
      key: `event:${r.id}`,
      label: r.title,
      href: `/events/${r.id}`,
      detail: r.startsAt < at ? `${when} · Past` : when,
      icon: "calendar-days" as const,
      words: [r.title],
      date: r.startsAt,
    };
  });
}

/** The chapter dates a Date filter keeps, from and to, or null for any time. */
async function dateWindow(
  db: Database,
  date: string | undefined,
): Promise<{ from: string; to: string; until?: Date } | null> {
  if (date === "30d") {
    const { timeZone } = await getChapterSettings(db);
    const today = chapterToday(timeZone);
    const from = formatChapterTime(
      new Date(now().getTime() - 30 * 24 * 60 * 60 * 1000),
      timeZone,
      "yyyy-MM-dd",
    );
    // The last 30 days, up to now.
    return { from, to: today, until: now() };
  }
  if (date !== "term" && date !== "last-term") return null;
  const current = await termForToday(db);
  const all = await db
    .select({ id: terms.id, startsOn: terms.startsOn, endsOn: terms.endsOn })
    .from(terms)
    .orderBy(asc(terms.startsOn));
  const i = all.findIndex((t) => t.id === current?.id);
  const term = date === "term" ? all[i] : i > 0 ? all[i - 1] : undefined;
  // No such term: nothing matches.
  if (!term) return { from: "9999-12-31", to: "0000-01-01" };
  return { from: term.startsOn, to: term.endsOn };
}

async function findGroups(db: Database, text: string): Promise<Found[]> {
  const [groupRows, positionRows, called] = await allIn(db, [
    async () =>
      db
        .select({ id: groups.id, name: groups.name })
        .from(groups)
        .where(
          and(isNull(groups.deletedAt), ilike(groups.name, containing(text))),
        )
        .orderBy(asc(groups.name)),
    async () =>
      db
        .select({
          id: positions.id,
          name: positions.name,
          groupId: positions.groupId,
        })
        .from(positions)
        .where(
          and(
            isNull(positions.deletedAt),
            ilike(positions.name, containing(text)),
          ),
        )
        .orderBy(asc(positions.name)),
    async () => loadPositionNames(db, { deleted: false }),
  ]);
  return [
    ...groupRows.map((g) => ({
      key: `group:${g.id}`,
      label: g.name,
      href: `/groups/${g.id}`,
      detail: "Group",
      icon: "network" as const,
      words: [g.name],
    })),
    ...positionRows.map((p) => ({
      key: `position:${p.id}`,
      label: called.get(p.id) ?? p.name,
      href: `/groups/${p.groupId}/positions/${p.id}`,
      detail: "Position",
      icon: "network" as const,
      words: [p.name],
    })),
  ];
}

type ExtraPage = {
  label: string;
  href: string;
  icon: SearchIcon;
  where: string;
  anyOf?: readonly Permission[];
};

/** Pages outside the menu that Search finds. */
const SETTINGS_PAGES: readonly ExtraPage[] = [
  {
    label: "General",
    href: "/settings/chapter/general",
    icon: "settings",
    where: "Settings › Chapter",
    anyOf: ["change-chapter-settings"],
  },
  {
    label: "Change password",
    href: "/settings/account",
    icon: "settings",
    where: "Settings › You",
  },
];

/** Everyday words a page also answers to, by address. */
const ALSO: Readonly<Record<string, readonly string[]>> = {
  "/owe": ["dues", "pay"],
  "/blog": ["posts", "news", "recap", "stories"],
  "/tasks": ["tasks", "tasks and requirements"],
  "/requirements": ["tasks"],
  "/members/invitations": ["members and invitations", "invitations", "invite"],
  "/settings/account": ["password"],
  "/settings/chapter/general": ["logo", "chapter settings"],
};

async function findPages(
  db: Database,
  access: Access,
  text: string,
): Promise<Found[]> {
  const on = new Set<Feature>();
  for (const { name } of FEATURES) {
    if (await isOn(db, name, access)) on.add(name);
  }
  const menu = buildMenu({
    isAdmin: access.isAdmin,
    onExecutiveBoard: access.onExecutiveBoard,
    can: (p) => can(access, p),
    isOn: (f) => on.has(f),
    editsCalendars: on.has("events") && editsACalendar(access),
    seesBudgets: on.has("ledger") && (await seesAnyBudget(db, access)),
  });
  const pages = [
    ...menu.flatMap((g) =>
      g.items.map((item) => ({ ...item, where: g.heading ?? "" })),
    ),
    ...SETTINGS_PAGES.filter(
      (p) => !p.anyOf || p.anyOf.some((x) => can(access, x)),
    ),
  ];
  return pages
    .map(({ label, href, icon, where }) => ({
      key: `page:${href}`,
      label,
      href,
      detail: where,
      icon,
      words: [label, ...(ALSO[href] ?? [])],
    }))
    .filter((p) => p.words.some((w) => w.toLowerCase().includes(text)));
}
