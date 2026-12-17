import { and, asc, desc, eq, gte, isNotNull, isNull, lte } from "drizzle-orm";
import {
  loneLinks,
  matches,
  namesLine,
  type AnnouncementAudience,
  type Priority,
} from "../lib/announcements.ts";
import type { Actor } from "./actions/define.ts";
import type { Database } from "./db/index.ts";
import {
  accountTypes,
  admins,
  announcements,
  groups,
  memberAccountTypes,
  members,
  positionHolders,
  positions,
  storedFiles,
  terms,
} from "./db/schema.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { chapterToday } from "./chapter-time.ts";
import { resolveAudience } from "./free-time.ts";
import type { LinkPreview } from "./links/preview.ts";
import { keptPreviews } from "./links/previews.ts";
import { loadMemberNames } from "./members/name.ts";
import { loadPhotoUrls } from "./members/photos.ts";
import { loadAccess } from "./permissions/check.ts";
import { signDownload } from "./storage/client.ts";

/** Where an announcement's image is read from, checked for each reader. */
export const imagePath = (id: string) => `/announcements/image/${id}`;

// Reading announcements: who each one is for, and which ones a member may
// read. The audience is checked when it's read, never stored as a list of
// people, so a member who joins an account type sees what was posted to it.

/** What a member's reach is checked against: their own id, and their account type, groups and positions this term. */
export type Reader = {
  ids: Set<string>;
  /** On this term's executive board, or an admin. */
  board: boolean;
};

export async function readerOf(
  db: Database,
  memberId: string,
): Promise<Reader> {
  const [access, boardId] = await Promise.all([
    loadAccess(db, memberId),
    executiveBoardId(db),
  ]);
  return {
    ids: new Set(
      [
        memberId,
        access.accountTypeId,
        ...access.groupIds,
        ...access.positionIds,
      ].filter((id): id is string => id !== null),
    ),
    board: access.isAdmin || (!!boardId && access.groupIds.includes(boardId)),
  };
}

async function executiveBoardId(db: Database): Promise<string | null> {
  const [row] = await db
    .select({ id: groups.id })
    .from(groups)
    .where(and(eq(groups.isExecutiveBoard, true), isNull(groups.deletedAt)));
  return row?.id ?? null;
}

export function mayRead(reader: Reader, audience: AnnouncementAudience) {
  switch (audience.kind) {
    case "everyone":
      return true;
    case "executive-board":
      return reader.board;
    case "account-types":
      return audience.accountTypeIds.some((id) => reader.ids.has(id));
    case "custom":
      return [
        ...audience.accountTypeIds,
        ...audience.groupIds,
        ...audience.positionIds,
        ...audience.memberIds,
      ].some((id) => reader.ids.has(id));
  }
}

/** The members an audience reaches today, each once: who is notified when it posts. */
export async function audienceMembers(
  db: Database,
  audience: AnnouncementAudience,
): Promise<string[]> {
  switch (audience.kind) {
    case "everyone": {
      const rows = await db
        .select({ id: members.id })
        .from(members)
        .where(and(isNull(members.removedAt), isNull(members.deletedAt)));
      return rows.map((r) => r.id);
    }
    case "executive-board": {
      const boardId = await executiveBoardId(db);
      const [board, admin] = await Promise.all([
        boardId
          ? resolveAudience(db, {
              accountTypeIds: [],
              groupIds: [boardId],
              positionIds: [],
            })
          : [],
        db.select({ id: admins.memberId }).from(admins),
      ]);
      return [...new Set([...board, ...admin.map((a) => a.id)])];
    }
    case "account-types":
      return resolveAudience(db, {
        accountTypeIds: audience.accountTypeIds,
        groupIds: [],
        positionIds: [],
      });
    case "custom":
      return [
        ...new Set([
          ...(await resolveAudience(db, audience)),
          ...audience.memberIds,
        ]),
      ];
  }
}

/**
 * Who each account type, group and position reaches today, as member ids:
 * the form's counts, each person once however they're reached.
 */
export async function audienceReach(
  db: Database,
): Promise<Record<string, string[]>> {
  const today = chapterToday((await getChapterSettings(db)).timeZone);
  const termToday = and(lte(terms.startsOn, today), gte(terms.endsOn, today));
  const [typed, held] = await Promise.all([
    db
      .select({
        memberId: memberAccountTypes.memberId,
        typeId: memberAccountTypes.accountTypeId,
      })
      .from(memberAccountTypes)
      .innerJoin(terms, eq(terms.id, memberAccountTypes.termId))
      .where(termToday),
    db
      .select({
        memberId: positionHolders.memberId,
        positionId: positionHolders.positionId,
        groupId: positions.groupId,
      })
      .from(positionHolders)
      .innerJoin(positions, eq(positions.id, positionHolders.positionId))
      .innerJoin(terms, eq(terms.id, positionHolders.termId))
      .where(and(termToday, isNull(positions.deletedAt))),
  ]);
  const reach: Record<string, string[]> = {};
  const add = (id: string, memberId: string) =>
    (reach[id] ??= []).push(memberId);
  for (const r of typed) add(r.typeId, r.memberId);
  for (const r of held) {
    add(r.positionId, r.memberId);
    add(r.groupId, r.memberId);
  }
  return reach;
}

/** What each audience id is called: account types by their plural name, then groups, positions and members. */
async function audienceNames(
  db: Database,
  memberIds: readonly string[],
): Promise<{ names: Map<string, string>; typeOrder: Map<string, number> }> {
  const [types, allGroups, allPositions, people] = await Promise.all([
    db
      .select({
        id: accountTypes.id,
        name: accountTypes.name,
        pluralName: accountTypes.pluralName,
      })
      .from(accountTypes)
      .orderBy(asc(accountTypes.sortOrder), asc(accountTypes.name)),
    db.select({ id: groups.id, name: groups.name }).from(groups),
    db.select({ id: positions.id, name: positions.name }).from(positions),
    loadMemberNames(db, memberIds),
  ]);
  const names = new Map<string, string>();
  for (const t of types) names.set(t.id, t.pluralName || t.name);
  for (const g of allGroups) names.set(g.id, g.name);
  for (const p of allPositions) names.set(p.id, p.name);
  for (const [id, m] of people) names.set(id, m.name);
  return { names, typeOrder: new Map(types.map((t, i) => [t.id, i])) };
}

/** "Everyone", "Executive board", or the names of what was chosen. */
function audienceLine(
  audience: AnnouncementAudience,
  { names, typeOrder }: Awaited<ReturnType<typeof audienceNames>>,
): string {
  if (audience.kind === "everyone") return "Everyone";
  if (audience.kind === "executive-board") return "Executive board";
  const order = (id: string) => typeOrder.get(id) ?? Infinity;
  const ids =
    audience.kind === "account-types"
      ? audience.accountTypeIds.toSorted((a, b) => order(a) - order(b))
      : [
          ...audience.accountTypeIds,
          ...audience.groupIds,
          ...audience.positionIds,
          ...audience.memberIds,
        ];
  return namesLine(
    ids.map((id) => names.get(id)).filter((n): n is string => !!n),
  );
}

/** One announcement as its row shows it. Dates are ISO strings so they cross to the browser. */
export type AnnouncementView = {
  id: string;
  text: string;
  poster: {
    id: string;
    name: string;
    initials: string;
    photoUrl: string | null;
  };
  postedAt: string | null;
  /** When a scheduled one posts. */
  postAt: string | null;
  edited: boolean;
  priority: Priority;
  execBoard: boolean;
  /** "Actives, PNMs": who it's for. */
  audienceLine: string;
  image: { url: string; description: string } | null;
  /** The preview cards for its lone links, in the text's order. */
  cards: { url: string; preview: LinkPreview }[];
};

type Row = typeof announcements.$inferSelect;

async function toViews(db: Database, rows: Row[]): Promise<AnnouncementView[]> {
  if (!rows.length) return [];
  const posters = rows.map((r) => r.postedBy);
  const audienceMemberIds = rows.flatMap((r) =>
    r.audience.kind === "custom" ? r.audience.memberIds : [],
  );
  const [named, people, photos, previews] = await Promise.all([
    audienceNames(db, audienceMemberIds),
    loadMemberNames(db, posters),
    loadPhotoUrls(db, posters, "small"),
    keptPreviews(
      db,
      rows.flatMap((r) => r.cardLinks),
    ),
  ]);
  return rows.map((r) => {
    const poster = people.get(r.postedBy);
    return {
      id: r.id,
      text: r.text,
      poster: {
        id: r.postedBy,
        name: poster?.name ?? "",
        initials: poster?.initials ?? "",
        photoUrl: photos.get(r.postedBy) ?? null,
      },
      postedAt: r.postedAt?.toISOString() ?? null,
      postAt: r.postAt?.toISOString() ?? null,
      edited: r.editedAt !== null,
      priority: r.priority as Priority,
      execBoard: r.audience.kind === "executive-board",
      audienceLine: audienceLine(r.audience, named),
      image: r.imageFileId
        ? { url: imagePath(r.id), description: r.imageDescription ?? "" }
        : null,
      cards: loneLinks(r.text)
        .filter((url) => r.cardLinks.includes(url) && previews.has(url))
        .map((url) => ({ url, preview: previews.get(url)! })),
    };
  });
}

/**
 * The posted announcements this member may read, newest first, narrowed by
 * a search of their text, poster and audience. `limit` keeps only the newest;
 * `withOwn` adds the member's own, for Manage announcements.
 */
export async function listAnnouncements(
  db: Database,
  viewerMemberId: string,
  {
    search = "",
    limit,
    withOwn = false,
  }: { search?: string; limit?: number; withOwn?: boolean },
): Promise<AnnouncementView[]> {
  const [reader, rows] = await Promise.all([
    readerOf(db, viewerMemberId),
    // ponytail: every posted announcement is read and checked here; a
    // chapter posts a few hundred a year. Filter in SQL if that grows.
    db
      .select()
      .from(announcements)
      .where(isNotNull(announcements.postedAt))
      .orderBy(desc(announcements.postedAt), desc(announcements.id)),
  ]);
  const readable = rows.filter(
    (r) =>
      (withOwn && r.postedBy === viewerMemberId) || mayRead(reader, r.audience),
  );
  // Searching needs the names, so only the newest are turned into rows when
  // there's no search.
  const views = await toViews(
    db,
    search.trim() ? readable : readable.slice(0, limit),
  );
  return views.filter((v) => matches(v, search)).slice(0, limit);
}

/**
 * Announcements waiting for their time, soonest first, for Manage
 * announcements: those the actor may read, and their own.
 */
export async function listScheduledAnnouncements(
  db: Database,
  actor: Actor,
): Promise<AnnouncementView[]> {
  const [reader, rows] = await Promise.all([
    readerOf(db, actor.memberId),
    db
      .select()
      .from(announcements)
      .where(isNull(announcements.postedAt))
      .orderBy(asc(announcements.postAt), asc(announcements.id)),
  ]);
  return toViews(
    db,
    rows.filter(
      (r) => r.postedBy === actor.memberId || mayRead(reader, r.audience),
    ),
  );
}

/** What the form shows when editing: the announcement as saved. */
export type AnnouncementDraft = {
  id: string;
  text: string;
  audience: AnnouncementAudience;
  priority: Priority;
  /** ISO, for a scheduled one. */
  postAt: string | null;
  posted: boolean;
  image: {
    fileId: string;
    name: string;
    url: string;
    description: string;
  } | null;
  cards: { url: string; preview: LinkPreview }[];
};

/** One announcement for its edit form, or null when it's gone or hidden from the actor. */
export async function announcementForEditing(
  db: Database,
  actor: Actor,
  id: string,
): Promise<AnnouncementDraft | null> {
  const [row] = await db
    .select()
    .from(announcements)
    .where(eq(announcements.id, id));
  if (!row) return null;
  const reader = await readerOf(db, actor.memberId);
  if (row.postedBy !== actor.memberId && !mayRead(reader, row.audience)) {
    return null;
  }
  const [view] = await toViews(db, [row]);
  return {
    id: row.id,
    text: row.text,
    audience: row.audience,
    priority: row.priority as Priority,
    postAt: row.postAt?.toISOString() ?? null,
    posted: row.postedAt !== null,
    image:
      row.imageFileId && view!.image
        ? {
            fileId: row.imageFileId,
            name: row.imageDescription || "Image",
            url: view!.image.url,
            description: row.imageDescription ?? "",
          }
        : null,
    cards: view!.cards,
  };
}

/** A signed link to an announcement's image, when this member may read the announcement. */
export async function announcementImageUrl(
  db: Database,
  memberId: string,
  id: string,
): Promise<string | null> {
  const [row] = await db
    .select({
      postedBy: announcements.postedBy,
      audience: announcements.audience,
      bucket: storedFiles.bucket,
      key: storedFiles.key,
    })
    .from(announcements)
    .innerJoin(storedFiles, eq(storedFiles.id, announcements.imageFileId))
    .where(and(eq(announcements.id, id), isNull(storedFiles.deletedAt)));
  if (!row) return null;
  const reader = await readerOf(db, memberId);
  // As on the Scheduled tab, a scheduled one's image shows to whoever may
  // read it once it posts; its id isn't shown anywhere else before then.
  const readable = row.postedBy === memberId || mayRead(reader, row.audience);
  return readable ? signDownload(row.bucket, row.key) : null;
}
