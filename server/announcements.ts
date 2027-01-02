import { createHash } from "node:crypto";
import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  sql,
} from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  loneLinks,
  matches,
  type AnnouncementAudience,
  type BannerTone,
  type Priority,
} from "../lib/announcements.ts";
import { reachedLine, type OfferedType } from "../lib/included-types.ts";
import type { Actor } from "./actions/define.ts";
import {
  audienceReader,
  heldToday,
  reachedMembers,
  reachesMember,
  typesInOrder,
} from "./audience.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import {
  announcementDismissals,
  announcementReached,
  announcements,
  groups,
  storedFiles,
} from "./db/schema.ts";
import { isOn } from "./features/check.ts";
import type { LinkPreview } from "./links/preview.ts";
import { keptPreviews } from "./links/previews.ts";
import { loadMemberNames } from "./members/name.ts";
import { loadPhotoUrls } from "./members/photos.ts";
import { can, type Access } from "./permissions/check.ts";
import { loadAccessForRender } from "./permissions/render-access.ts";
import { loadPositionNames } from "./position-names.ts";
import { signDownload } from "./storage/client.ts";
import { allIn } from "./in-turn.ts";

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
  return reachedMembers(db, audience, ...(await heldToday(db)));
}

/** A banner's tone while its window hasn't ended, else null. */
export const liveTone = (row: Pick<Row, "bannerTone" | "bannerUntil">) =>
  row.bannerUntil && row.bannerUntil > now()
    ? (row.bannerTone as BannerTone)
    : null;

/**
 * Who a posted announcement would reach with this audience, and which of them
 * it would reach for the first time. Someone it was for before, told or not,
 * isn't new: when it posted, after any edit since, or by joining one of its
 * account types later. Nor is whoever posted it.
 */
export async function newlyReached(
  db: Database,
  row: Pick<Row, "id" | "postedBy" | "audience">,
  audience: AnnouncementAudience,
): Promise<{ before: string[]; reached: string[]; added: string[] }> {
  const read = await audienceReader(db, ...(await heldToday(db)));
  const before = read(row.audience);
  const recorded = await db
    .select({ memberId: announcementReached.memberId })
    .from(announcementReached)
    .where(eq(announcementReached.announcementId, row.id));
  const known = new Set([
    row.postedBy,
    ...before,
    ...recorded.map((r) => r.memberId),
  ]);
  const reached = read(audience);
  return { before, reached, added: reached.filter((id) => !known.has(id)) };
}

/** What the officer is shown before an announcement goes to anyone. */
export type AnnouncementReach = {
  /** Everyone it's for. */
  members: number;
  /** It's for the whole chapter. */
  everyone: boolean;
  /** Who is notified: all but the poster, or only the people an edit adds. */
  notified: number;
  audienceLine: string;
  /** The one that goes out as saved, as it is now. */
  saved: { view: AnnouncementView; version: string } | null;
};

/** What an announcement holds, in short, to tell whether it changed since. */
export const announcementVersion = (row: Row) =>
  createHash("sha256").update(JSON.stringify(row)).digest("hex");

/**
 * Who an announcement goes to if it's posted, scheduled or saved now. With
 * `id` it's one already there; `written` is who the form has it for, and
 * without that it goes out as saved. Null when it's gone or hidden from them.
 */
export async function announcementReach(
  db: Database,
  access: Access,
  id: string | null,
  written: AnnouncementAudience | null,
): Promise<AnnouncementReach | null> {
  const [row] = id
    ? await db.select().from(announcements).where(eq(announcements.id, id))
    : [];
  if (id && (!row || !mayManage(access, row))) return null;
  const audience = written ?? row?.audience;
  if (!audience) return null;
  let members: string[];
  let told: string[];
  if (row?.postedAt) {
    const { reached, added } = await newlyReached(db, row, audience);
    members = reached;
    told = added.filter((m) => m !== access.memberId);
  } else {
    members = await audienceMembers(db, audience);
    const poster = row?.postedBy ?? access.memberId;
    told = members.filter((m) => m !== poster);
  }
  const names = await audienceNames(
    db,
    audience.kind === "custom" ? audience.memberIds : [],
  );
  return {
    members: members.length,
    everyone: audience.kind === "everyone",
    notified: told.length,
    audienceLine: audienceLine(audience, names),
    saved:
      row && !written
        ? {
            view: (await toViews(db, [row]))[0]!,
            version: announcementVersion(row),
          }
        : null,
  };
}

/** What each group, position and member is called, and the account types in their order. */
async function audienceNames(
  db: Database,
  memberIds: readonly string[],
): Promise<{ names: Map<string, string>; types: OfferedType[] }> {
  const [types, allGroups, allPositions, people] = await allIn(db, [
    async () => typesInOrder(db),
    async () => db.select({ id: groups.id, name: groups.name }).from(groups),
    async () => loadPositionNames(db),
    async () => loadMemberNames(db, memberIds),
  ]);
  const names = new Map(allPositions);
  for (const g of allGroups) names.set(g.id, g.name);
  for (const [id, m] of people) names.set(id, m.name);
  return { names, types };
}

/**
 * "Everyone", "Executive board", or who it reaches by name: what was chosen,
 * then the account types a chosen one brings with it, so an Active reading
 * one for PNMs sees that Actives got it too.
 */
function audienceLine(
  audience: AnnouncementAudience,
  { names, types }: Awaited<ReturnType<typeof audienceNames>>,
): string {
  if (audience.kind === "everyone") return "Everyone";
  if (audience.kind === "executive-board") return "Executive board";
  const others =
    audience.kind === "custom"
      ? [...audience.groupIds, ...audience.positionIds, ...audience.memberIds]
      : [];
  return reachedLine(
    types,
    audience.accountTypeIds,
    others.flatMap((id) => names.get(id) ?? []),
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
  /** Shown first, up to 3 at once. */
  pinned: boolean;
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
  const [named, people, photos, previews] = await allIn(db, [
    async () => audienceNames(db, audienceMemberIds),
    async () => loadMemberNames(db, posters),
    async () => loadPhotoUrls(db, posters, "small"),
    async () =>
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
      pinned: r.pinnedAt !== null,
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
 * Whether someone with "Post announcements" may edit, end or delete one.
 * Every one, whoever it's for: a banner to Alumni from an officer who has left
 * still needs someone to end it. Only the executive board's stays hidden from
 * people who can't read it.
 */
export function mayManage(
  access: Access,
  row: Pick<Row, "postedBy" | "audience">,
): boolean {
  return (
    row.postedBy === access.memberId ||
    row.audience.kind !== "executive-board" ||
    reachesMember(access, row.audience)
  );
}

/**
 * The posted announcements this member may read, pinned first and then newest first, narrowed by
 * a search of their text, poster and audience. `limit` keeps only the newest;
 * `managing` lists every one they may manage instead, for Manage
 * announcements, which checks they may post.
 */
export async function listAnnouncements(
  db: Database,
  viewerMemberId: string,
  {
    search = "",
    limit,
    managing = false,
  }: { search?: string; limit?: number; managing?: boolean },
): Promise<AnnouncementView[]> {
  const access = await loadAccessForRender(db, viewerMemberId);
  const mayRead = (r: Pick<Row, "postedBy" | "audience">) =>
    managing ? mayManage(access, r) : reachesMember(access, r.audience);
  // Home shows the newest few on every visit, so only those are read whole.
  // Searching needs the names, so it reads them all.
  if (limit !== undefined && !search.trim()) {
    return toViews(db, shownPinned(await newestPosted(db, mayRead, limit)));
  }
  // ponytail: every posted announcement is read and checked here; a
  // chapter posts a few hundred a year. Filter in SQL if that grows.
  const rows = await db
    .select()
    .from(announcements)
    .where(isNotNull(announcements.postedAt))
    .orderBy(...PINNED_FIRST);
  const views = await toViews(db, shownPinned(rows.filter(mayRead)));
  return views.filter((v) => matches(v, search)).slice(0, limit);
}

/** Pinned ones first, the most recently pinned first, then the rest, each newest first. */
const PINNED_FIRST = [
  sql`${announcements.pinnedAt} desc nulls last`,
  desc(announcements.postedAt),
  desc(announcements.id),
];

/** How many pinned ones any reader sees. */
const SHOWN_PINNED = 3;

/**
 * Pinned ones first, as many as a reader may see: the most recently pinned
 * keep their pin, and the rest sit where their posting date puts them. Who
 * can read a pinned one is hidden from those who can't, so this is what keeps
 * the limit the same for every reader.
 */
function shownPinned(rows: Row[]): Row[] {
  const byPin = rows
    .filter((r) => r.pinnedAt)
    .toSorted((a, b) => b.pinnedAt!.getTime() - a.pinnedAt!.getTime());
  const kept = new Set(byPin.slice(0, SHOWN_PINNED).map((r) => r.id));
  const plain = rows
    .filter((r) => !kept.has(r.id))
    .map((r) => ({ ...r, pinnedAt: null }))
    .toSorted(
      (a, b) =>
        (b.postedAt?.getTime() ?? 0) - (a.postedAt?.getTime() ?? 0) ||
        (a.id < b.id ? 1 : -1),
    );
  return [...byPin.slice(0, SHOWN_PINNED), ...plain];
}

/**
 * The newest posted announcements that pass `mayRead`. Who each is for is read
 * a few at a time until enough are found, then those ones whole.
 */
async function newestPosted(
  db: Database,
  mayRead: (r: Pick<Row, "postedBy" | "audience">) => boolean,
  limit: number,
): Promise<Row[]> {
  const batch = Math.max(10, limit);
  const ids: string[] = [];
  for (let offset = 0; ids.length < limit; offset += batch) {
    const rows = await db
      .select({
        id: announcements.id,
        postedBy: announcements.postedBy,
        audience: announcements.audience,
      })
      .from(announcements)
      .where(isNotNull(announcements.postedAt))
      .orderBy(...PINNED_FIRST)
      .limit(batch)
      .offset(offset);
    ids.push(...rows.filter(mayRead).map((r) => r.id));
    if (rows.length < batch) break;
  }
  if (ids.length === 0) return [];
  return db
    .select()
    .from(announcements)
    .where(inArray(announcements.id, ids.slice(0, limit)))
    .orderBy(...PINNED_FIRST);
}

/**
 * Announcements waiting for their time, soonest first, for Manage
 * announcements: every one the actor may manage.
 */
export async function listScheduledAnnouncements(
  db: Database,
  actor: Actor,
): Promise<AnnouncementView[]> {
  const [access, rows] = await allIn(db, [
    async () => loadAccessForRender(db, actor.memberId),
    async () =>
      db
        .select()
        .from(announcements)
        .where(isNull(announcements.postedAt))
        .orderBy(asc(announcements.postAt), asc(announcements.id)),
  ]);
  return toViews(
    db,
    rows.filter((r) => mayManage(access, r)),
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
  /** ISO, once it has posted. */
  postedAt: string | null;
  /** Who posted it, who may not be the one editing. */
  poster: AnnouncementView["poster"];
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
  const access = await loadAccessForRender(db, actor.memberId);
  if (!mayManage(access, row)) return null;
  const [view] = await toViews(db, [row]);
  return {
    id: row.id,
    text: row.text,
    audience: row.audience,
    priority: row.priority as Priority,
    postAt: row.postAt?.toISOString() ?? null,
    posted: row.postedAt !== null,
    postedAt: view!.postedAt,
    poster: view!.poster,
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

/** A signed link to an announcement's image, when this member may read or manage the announcement. */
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
  const access = await loadAccessForRender(db, memberId);
  if (!(await isOn(db, "announcements", access))) return null;
  // As on the Scheduled tab, a scheduled one's image shows to whoever may
  // read it once it posts; its id isn't shown anywhere else before then.
  const readable =
    row.postedBy === memberId ||
    reachesMember(access, row.audience) ||
    (can(access, "post-announcements") && mayManage(access, row));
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
  const [views, { timeZone }] = await allIn(db, [
    async () => toViews(db, reached),
    async () => getChapterSettings(db),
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
