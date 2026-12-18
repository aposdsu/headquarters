import { and, count, eq, inArray, lte, sql } from "drizzle-orm";
import { z } from "zod";
import type { Actor, ActionResult } from "../actions/define.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { linkPreviews, linkReads } from "../db/schema.ts";
import { isOn } from "../features/check.ts";
import { loadAccess } from "../permissions/check.ts";
import { previewImageSrc } from "../../lib/link-preview-image.ts";
import {
  checkLinkOpens,
  checkLinkedFile,
  whyNotOpening,
  type LinkOpens,
} from "./check.ts";
import { readLinkPreview, type LinkPreview } from "./preview.ts";
import { readUrl, readableUrl } from "./reader.ts";

// What members' pastes and file links ask HQ to read. Reading a link changes
// nothing a member owns, so these aren't audited actions, but they check who's
// asking and their input the same way. Each link's preview is kept for a
// while, so a link shown again isn't read again, and each member may make
// HQ read only so many links in a short time.

/** How long a preview is kept before the link is read again. */
export const PREVIEW_KEPT_MS = 7 * 24 * 60 * 60 * 1000;
/** How long a link with nothing to show waits before it's tried again. */
export const NOTHING_KEPT_MS = 60 * 60 * 1000;
/** Each member may make HQ read this many links in the window below. */
export const READS_PER_WINDOW = 20;
export const READ_WINDOW_MS = 10 * 60 * 1000;

const input = z.object({ url: z.string().trim().min(1).max(2048) });

type Checked =
  | { ok: true; memberId: string; url: URL | null }
  | Exclude<ActionResult<never>, { ok: true }>;

async function check(
  db: Database,
  actor: Actor | null,
  raw: unknown,
): Promise<Checked> {
  if (!actor) return { ok: false, error: "not-signed-in" };
  // The rich-text editor is the only place previews show while events are
  // being built.
  if (!(await isOn(db, "events", await loadAccess(db, actor.memberId)))) {
    return { ok: false, error: "not-found" };
  }
  const parsed = input.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      error: "invalid-input",
      fieldErrors: z.flattenError(parsed.error).fieldErrors as Record<
        string,
        string[]
      >,
    };
  }
  return {
    ok: true,
    memberId: actor.memberId,
    url: readableUrl(parsed.data.url),
  };
}

/**
 * Counts one read against the member's limit, or answers false when they've
 * reached it. One member's reads are counted one at a time, so two pastes at
 * once can't both take the last one.
 */
export async function takeRead(
  db: Database,
  memberId: string,
): Promise<boolean> {
  const at = now();
  const since = new Date(at.getTime() - READ_WINDOW_MS);
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`link-reads:${memberId}`}))`,
    );
    await tx
      .delete(linkReads)
      .where(
        and(eq(linkReads.memberId, memberId), lte(linkReads.readAt, since)),
      );
    // Only the window's reads are left.
    const [reads] = await tx
      .select({ n: count() })
      .from(linkReads)
      .where(eq(linkReads.memberId, memberId));
    if ((reads?.n ?? 0) >= READS_PER_WINDOW) return false;
    await tx.insert(linkReads).values({ memberId, readAt: at });
    return true;
  });
}

/** The kept preview for a link, read now when there's none or it's old. */
export async function previewFor(
  db: Database,
  memberId: string,
  url: URL,
): Promise<LinkPreview | null> {
  const [kept] = await db
    .select()
    .from(linkPreviews)
    .where(eq(linkPreviews.url, url.href));
  if (kept) {
    const age = now().getTime() - kept.readAt.getTime();
    if (age < (kept.preview ? PREVIEW_KEPT_MS : NOTHING_KEPT_MS)) {
      return kept.preview;
    }
  }
  if (!(await takeRead(db, memberId))) return kept?.preview ?? null;
  const preview = await readLinkPreview(url.href);
  const row = { url: url.href, preview, readAt: now() };
  await db
    .insert(linkPreviews)
    .values(row)
    .onConflictDoUpdate({
      target: linkPreviews.url,
      set: { preview, readAt: row.readAt },
    });
  return preview;
}

/**
 * A pasted link's preview, or null when it has none, can't be read, or the
 * member has made HQ read too many links just now. A failure shows the bare
 * link, so it never answers with an error for the link itself.
 */
export async function previewLink(
  db: Database,
  actor: Actor | null,
  raw: unknown,
): Promise<ActionResult<LinkPreview | null>> {
  const checked = await check(db, actor, raw);
  if (!checked.ok) return checked;
  if (!checked.url) return { ok: true, data: null };
  return {
    ok: true,
    data: await previewFor(db, checked.memberId, checked.url),
  };
}

/**
 * Whether a file's link opens for anyone, for the Add file dialog. Counts
 * against the same limit as previews; past it, the link is unreachable for now.
 */
export async function checkFileLink(
  db: Database,
  actor: Actor | null,
  raw: unknown,
): Promise<ActionResult<LinkOpens>> {
  const checked = await check(db, actor, raw);
  if (!checked.ok) return checked;
  if (!checked.url) return { ok: true, data: "unreachable" };
  if (!(await takeRead(db, checked.memberId))) {
    return { ok: true, data: "unreachable" };
  }
  return { ok: true, data: await checkLinkOpens(checked.url.href) };
}

/**
 * The kept previews for these links, by the link as given, for pages that
 * show them to readers. Reading a page never reads a link.
 */
export async function keptPreviews(
  db: Database,
  urls: readonly string[],
): Promise<Map<string, LinkPreview>> {
  const keys = new Map<string, string>();
  for (const url of urls) {
    const readable = readableUrl(url);
    if (readable) keys.set(url, readable.href);
  }
  if (!keys.size) return new Map();
  const rows = await db
    .select()
    .from(linkPreviews)
    .where(inArray(linkPreviews.url, [...new Set(keys.values())]));
  const found = new Map(rows.map((r) => [r.url, r.preview]));
  const out = new Map<string, LinkPreview>();
  for (const [url, key] of keys) {
    const preview = found.get(key);
    if (preview) out.set(url, preview);
  }
  return out;
}

/** Preview images may be bigger than a page's head, but not much. */
export const IMAGE_MAX_BYTES = 2 * 1024 * 1024;

/**
 * A kept preview's image or site icon, read through the safe reader, so a
 * reader's browser never loads anything from the other site. Only for links
 * HQ has a preview of: it reads no other address.
 */
export async function previewImage(
  db: Database,
  pageUrl: string,
  part: "image" | "icon",
): Promise<{ body: Buffer; contentType: string } | null> {
  const preview = (await keptPreviews(db, [pageUrl])).get(pageUrl);
  const address = part === "image" ? preview?.imageUrl : preview?.iconUrl;
  if (!address) return null;
  const read = await readUrl(address, {
    want: "image",
    maxBytes: IMAGE_MAX_BYTES,
  });
  return read.ok ? { body: read.body, contentType: read.contentType } : null;
}

/** How long a link's passed check lets it be added without checking again. */
export const LINK_CHECK_KEPT_MS = 60 * 60 * 1000;

/**
 * Checks a link opens for anyone, with the link check every linked file uses,
 * and when it does, keeps its preview and marks it as opening, so it can be
 * added within the hour. Counts against the member's limit; past it, the link
 * counts as unreachable for now.
 */
async function checkAndMark(
  db: Database,
  memberId: string,
  url: URL,
): Promise<{ opens: LinkToAdd["opens"]; preview: LinkPreview | null }> {
  if (!(await takeRead(db, memberId))) {
    return { opens: "unreachable", preview: null };
  }
  const checked = await checkLinkedFile(db, url.href, { preview: true });
  if (checked.opens !== "yes") {
    return { opens: whyNotOpening(checked), preview: null };
  }
  const { preview } = checked;
  const at = now();
  await db
    .insert(linkPreviews)
    .values({ url: url.href, preview, readAt: at, opensCheckedAt: at })
    .onConflictDoUpdate({
      target: linkPreviews.url,
      set: { preview, readAt: at, opensCheckedAt: at },
    });
  return { opens: "public", preview };
}

/**
 * Checks a link about to be added again, unless it passed within the hour,
 * so the change that adds it reads only what's stored and never waits on
 * another site inside its transaction.
 */
export async function recheckLinkToAdd(
  db: Database,
  memberId: string,
  raw: string,
): Promise<void> {
  const url = readableUrl(raw);
  if (!url) return;
  const [row] = await db
    .select({ at: linkPreviews.opensCheckedAt })
    .from(linkPreviews)
    .where(eq(linkPreviews.url, url.href));
  if (row?.at && now().getTime() - row.at.getTime() < LINK_CHECK_KEPT_MS) {
    return;
  }
  await checkAndMark(db, memberId, url);
}

/** What checking a link before it's added finds. */
export type LinkToAdd = {
  opens: LinkOpens | "not-a-link";
  /** The page's title, else its address's host; null unless it opens. */
  name: string | null;
  /** The address's host, as a file row names it ("canva.com"). */
  site: string | null;
  /** The preview's image, through HQ; null when it has none. */
  thumbnail: string | null;
};

/**
 * Checks a link a member wants to add as a file: whether it opens for anyone,
 * and what HQ reads about it. A link that opens is marked so, for adding it
 * within the hour without reading it again.
 */
export async function checkLinkToAdd(
  db: Database,
  actor: Actor | null,
  raw: unknown,
): Promise<ActionResult<LinkToAdd>> {
  const checked = await check(db, actor, raw);
  if (!checked.ok) return checked;
  const nothing = { name: null, site: null, thumbnail: null };
  const { url, memberId } = checked;
  if (!url) return { ok: true, data: { opens: "not-a-link", ...nothing } };
  const { opens, preview } = await checkAndMark(db, memberId, url);
  if (opens !== "public") return { ok: true, data: { opens, ...nothing } };
  const host = url.hostname.replace(/^www\./, "");
  return {
    ok: true,
    data: {
      opens,
      name: preview?.title ?? host,
      site: host,
      thumbnail: preview?.imageUrl ? previewImageSrc(url.href, "image") : null,
    },
  };
}
