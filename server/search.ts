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
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday, formatChapterTime } from "./chapter-time.ts";
import type { Database } from "./db/index.ts";
import {
  accountTypes,
  groups,
  memberAccountTypes,
  members,
  positions,
  profileAnswers,
  terms,
} from "./db/schema.ts";
import { isOn } from "./features/check.ts";
import { FEATURES, type Feature } from "./features/list.ts";
import { buildMenu, type MenuIcon } from "./menu.ts";
import {
  memberNameColumns,
  memberNameSql,
  shownFirstNameSql,
  toMemberName,
} from "./members/name.ts";
import { can, type Access } from "./permissions/check.ts";
import {
  canSee,
  listProfileFields,
  profileViewer,
  type Visibility,
} from "./profile-fields.ts";
import type { Permission } from "./permissions/list.ts";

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
] as const;
export type SearchType = (typeof SEARCH_TYPES)[number];

/** What Search looks in to start: announcements only when asked. */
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
  /** A destination's icon, or the member's initials for an avatar. */
  icon: SearchIcon | { initials: string };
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
  { q, types, sort = "best", status }: SearchInput,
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
    // Events have no table yet; its finder goes here once they do,
    // reading only the events this member may see.
    events: async () => [],
    pages: () => findPages(db, access, text),
    announcements: async () =>
      (await isOn(db, "announcements", access))
        ? findAnnouncements(db, access, text)
        : [],
  };
  return Promise.all(
    SEARCH_TYPES.filter((t) => types.includes(t)).map(async (type) => {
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
    }),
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
  const [{ timeZone }, found] = await Promise.all([
    getChapterSettings(db),
    listAnnouncements(db, access.memberId, { search: text }),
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
  return rows
    .filter((m) => m.nameMatches || seesEmail(m.id))
    .map((m) => {
      const shown = toMemberName(m);
      return {
        key: `member:${m.id}`,
        label: shown.name,
        href: `/members/${m.id}`,
        detail: m.status ?? "",
        icon: { initials: shown.initials },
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
  const [viewer, fields] = await Promise.all([
    profileViewer(db, access),
    listProfileFields(db),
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

async function findGroups(db: Database, text: string): Promise<Found[]> {
  const [groupRows, positionRows] = await Promise.all([
    db
      .select({ id: groups.id, name: groups.name })
      .from(groups)
      .where(
        and(isNull(groups.deletedAt), ilike(groups.name, containing(text))),
      )
      .orderBy(asc(groups.name)),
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
      label: p.name,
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
    label: "Chapter settings",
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
  "/tasks": ["tasks", "tasks and requirements"],
  "/requirements": ["tasks"],
  "/members/invitations": ["members and invitations", "invitations", "invite"],
  "/settings/account": ["password"],
  "/settings/chapter/general": ["logo"],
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
    can: (p) => can(access, p),
    isOn: (f) => on.has(f),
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
