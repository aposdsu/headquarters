import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { and, asc, desc, eq, gt, isNotNull, isNull, lte } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  loneLinks,
  matches,
  namesLine,
  type AnnouncementAudience,
  type BannerTone,
  type Priority,
} from "../lib/announcements.ts";
import type { Actor } from "./actions/define.ts";
import { reachedMembers, reachesMember } from "./audience.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  accountTypes,
  announcementDismissals,
  announcements,
  groups,
  positions,
  storedFiles,
} from "./db/schema.ts";
import type { LinkPreview } from "./links/preview.ts";
import { keptPreviews } from "./links/previews.ts";
import { loadMemberNames } from "./members/name.ts";
import { loadPhotoUrls } from "./members/photos.ts";
import { loadAccess, type Access } from "./permissions/check.ts";
import { signDownload } from "./storage/client.ts";
import { termIncludingToday } from "./terms.ts";

/** Where an announcement's image is read from, checked for each reader. */
const imagePath = (id: string) => `/announcements/image/${id}`;

// Reading announcements: who each one is for, and which ones a member may
// read. The audience is checked when it's read, never stored as a list of
// people, so a member who joins an account type sees what was posted to it.

/** The members an audience reaches today, each once: who is notified when it posts. */
export async function audienceMembers(
  db: Database,
  audience: AnnouncementAudience,
): Promise<string[]> {
  return reachedMembers(
    db,
    audience,
    (await termIncludingToday(db))?.id ?? null,
  );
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
  /** Its banner as saved; `live` while its window hasn't ended. */
  banner: {
    tone: BannerTone;
    text: string;
    from: string;
    until: string;
    live: boolean;
  } | null;
  /** Its pop-up as saved; `live` while its window hasn't ended. */
  popup: {
    title: string;
    text: string;
    from: string;
    until: string;
    live: boolean;
    /** The preview cards for the lone links in the pop-up's own text. */
    cards: { url: string; preview: LinkPreview }[];
  } | null;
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
  const at = now();
  return rows.map((r) => {
    const poster = people.get(r.postedBy);
    const cardsFor = (text: string) =>
      loneLinks(text)
        .filter((url) => r.cardLinks.includes(url) && previews.has(url))
        .map((url) => ({ url, preview: previews.get(url)! }));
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
      cards: cardsFor(r.text),
      banner: r.bannerText
        ? {
            tone: r.bannerTone as BannerTone,
            text: r.bannerText,
            from: r.bannerFrom!.toISOString(),
            until: r.bannerUntil!.toISOString(),
            live: r.bannerUntil! > at,
          }
        : null,
      popup: r.popupTitle
        ? {
            title: r.popupTitle,
            text: r.popupText!,
            from: r.popupFrom!.toISOString(),
            until: r.popupUntil!.toISOString(),
            live: r.popupUntil! > at,
            cards: cardsFor(r.popupText!),
          }
        : null,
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
  const [access, rows] = await Promise.all([
    loadAccess(db, viewerMemberId),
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
      (withOwn && r.postedBy === viewerMemberId) ||
      reachesMember(access, r.audience),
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
  const [access, rows] = await Promise.all([
    loadAccess(db, actor.memberId),
    db
      .select()
      .from(announcements)
      .where(isNull(announcements.postedAt))
      .orderBy(asc(announcements.postAt), asc(announcements.id)),
  ]);
  return toViews(
    db,
    rows.filter(
      (r) => r.postedBy === actor.memberId || reachesMember(access, r.audience),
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
  /** Its banner and pop-up as saved, for the form's two optional sections. */
  banner: AnnouncementView["banner"];
  popup: AnnouncementView["popup"];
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
  const access = await loadAccess(db, actor.memberId);
  if (row.postedBy !== actor.memberId && !reachesMember(access, row.audience)) {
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
    banner: view!.banner,
    popup: view!.popup,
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
  const access = await loadAccess(db, memberId);
  // As on the Scheduled tab, a scheduled one's image shows to whoever may
  // read it once it posts; its id isn't shown anywhere else before then.
  const readable =
    row.postedBy === memberId || reachesMember(access, row.audience);
  return readable ? signDownload(row.bucket, row.key) : null;
}

// Banners and pop-ups are read where the page is built: the shell asks for
// the member's own when a page loads. Nothing watches their windows on a
// timer, so one past its end is simply not found next time. A window counts
// from when the announcement posts, even if "Show from" is earlier.

/** One banner as the shell shows it. */
export type BannerView = {
  id: string;
  tone: BannerTone;
  text: string;
  /** Who posted it, the lead of the banner. */
  poster: string;
  execBoard: boolean;
};

/**
 * The posted announcements this member's audience includes whose window
 * (its from and until columns) includes now and that they haven't dismissed
 * (the column in announcement_dismissals), latest first.
 */
async function reachedInWindow(
  db: Database,
  access: Access,
  window: { from: AnyPgColumn; until: AnyPgColumn },
  dismissedAt: AnyPgColumn,
): Promise<Row[]> {
  const at = now();
  const rows = await db
    .select({ row: announcements })
    .from(announcements)
    .leftJoin(
      announcementDismissals,
      and(
        eq(announcementDismissals.announcementId, announcements.id),
        eq(announcementDismissals.memberId, access.memberId),
      ),
    )
    .where(
      and(
        isNotNull(announcements.postedAt),
        lte(announcements.postedAt, at),
        lte(window.from, at),
        gt(window.until, at),
        isNull(dismissedAt),
      ),
    )
    .orderBy(desc(announcements.postedAt), desc(announcements.id));
  return rows
    .map((r) => r.row)
    .filter((r) => reachesMember(access, r.audience));
}

/** The banners this member may see right now, latest first: in their audience, in their window, not closed by them. */
export async function liveBanners(
  db: Database,
  access: Access,
): Promise<BannerView[]> {
  const reached = await reachedInWindow(
    db,
    access,
    { from: announcements.bannerFrom, until: announcements.bannerUntil },
    announcementDismissals.bannerClosedAt,
  );
  if (!reached.length) return [];
  const people = await loadMemberNames(
    db,
    reached.map((r) => r.postedBy),
  );
  return reached.map((r) => ({
    id: r.id,
    tone: r.bannerTone as BannerTone,
    text: r.bannerText!,
    poster: people.get(r.postedBy)?.name ?? "",
    execBoard: r.audience.kind === "executive-board",
  }));
}

/** One pop-up as the window shows it. */
export type PopupView = {
  id: string;
  title: string;
  text: string;
  poster: AnnouncementView["poster"];
  /** "Mon, Mar 15": the day it posted, in the chapter's time zone. */
  postedOn: string;
  audienceLine: string;
  execBoard: boolean;
  image: AnnouncementView["image"];
  cards: { url: string; preview: LinkPreview }[];
};

/** The pop-ups this member hasn't seen whose window includes now, latest first. */
export async function unseenPopups(
  db: Database,
  access: Access,
): Promise<PopupView[]> {
  const reached = await reachedInWindow(
    db,
    access,
    { from: announcements.popupFrom, until: announcements.popupUntil },
    announcementDismissals.popupSeenAt,
  );
  if (!reached.length) return [];
  const [views, { timeZone }] = await Promise.all([
    toViews(db, reached),
    getChapterSettings(db),
  ]);
  return views.map((v) => ({
    id: v.id,
    title: v.popup!.title,
    text: v.popup!.text,
    poster: v.poster,
    postedOn: format(new TZDate(v.postedAt!, timeZone), "EEE, MMM d"),
    audienceLine: v.audienceLine,
    execBoard: v.execBoard,
    image: v.image,
    cards: v.popup!.cards,
  }));
}
