import { createHash } from "node:crypto";
import { and, eq, isNull, lt, ne, sum } from "drizzle-orm";
import { recordAudit } from "../audit-record.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { storedFiles } from "../db/schema.ts";
import { logError } from "../log.ts";
import { takeTry } from "../rate-limit.ts";
import { getObject, putObject } from "../storage/client.ts";
import { removeStoredFile } from "../storage/files.ts";
import { readUrl } from "./reader.ts";

// The pictures link previews show, which HQ's server reads so that a reader's
// browser never loads anything from the other site. Each is kept in HQ's own
// storage, so everyone who opens a page with the link is given that copy and
// the other site is asked about once a week.

/** Preview images may be bigger than a page's head, but not much. */
export const IMAGE_MAX_BYTES = 2 * 1024 * 1024;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** How long a picture is shown before it's read again. */
export const PICTURE_FRESH_MS = 7 * DAY;
/** A picture nobody has made HQ read for this long is deleted. */
export const PICTURE_KEPT_MS = 30 * DAY;
/** What all of them may take up together, of the 10 GB HQ's files have. */
export const PICTURES_MAX_BYTES = 500 * 1024 * 1024;
/** How often one picture may be read, which is what one that won't load costs. */
export const TRIES_PER_PICTURE = { max: 3, seconds: 60 * 60 };
/** How many pictures one member may make HQ read. */
export const READS_PER_MEMBER = { max: 60, seconds: 10 * 60 };

const KIND = "link-picture";

export type LinkPicture = { body: Uint8Array; contentType: string };

/** The picture at this address: HQ's copy, or read and kept now. Null when it can't be had. */
export async function linkPicture(
  db: Database,
  memberId: string,
  /** The page whose preview it's in. */
  pageUrl: string,
  address: string,
): Promise<LinkPicture | null> {
  const hash = createHash("sha256").update(address).digest("hex");
  const key = `link-pictures/${hash}`;
  const [kept] = await db
    .select()
    .from(storedFiles)
    .where(and(eq(storedFiles.key, key), isNull(storedFiles.deletedAt)));
  const copy = async () => {
    if (!kept) return null;
    try {
      const body = await getObject(kept.bucket, kept.key);
      return body && { body, contentType: kept.contentType };
    } catch (error) {
      logError("Couldn't read a link's picture from storage", error);
      return null;
    }
  };

  const age = now().getTime() - (kept?.confirmedAt?.getTime() ?? 0);
  const fresh = age < PICTURE_FRESH_MS ? await copy() : null;
  if (fresh) return fresh;

  const mayRead =
    (await takeTry(db, `link-picture:${hash}`, TRIES_PER_PICTURE)) &&
    (await takeTry(db, `link-pictures-by:${memberId}`, READS_PER_MEMBER));
  if (!mayRead) return copy();
  const read = await readUrl(address, {
    want: "image",
    maxBytes: IMAGE_MAX_BYTES,
  });
  // The other site is down or has taken it away: the old copy still shows.
  if (!read.ok || read.body.length === 0) return copy();

  const picture = { body: read.body, contentType: read.contentType };
  const others = await bytesKept(db, key);
  if (others + read.body.length > PICTURES_MAX_BYTES) return picture;
  try {
    const { bucket } = await putObject(key, read.body, read.contentType);
    const row = {
      bucket,
      size: read.body.length,
      contentType: read.contentType,
      confirmedAt: now(),
      deletedAt: null,
      deletedBy: null,
      deleteReason: null,
    };
    await db
      .insert(storedFiles)
      .values({
        ...row,
        key,
        kind: KIND,
        belongsToType: "link-preview",
        belongsToId: pageUrl,
      })
      .onConflictDoUpdate({ target: storedFiles.key, set: row });
  } catch (error) {
    logError("Couldn't keep a link's picture", error);
  }
  return picture;
}

/** What the kept pictures take up, leaving out the one at this key. */
async function bytesKept(db: Database, key: string): Promise<number> {
  const [row] = await db
    .select({ bytes: sum(storedFiles.size) })
    .from(storedFiles)
    .where(
      and(
        eq(storedFiles.kind, KIND),
        isNull(storedFiles.deletedAt),
        ne(storedFiles.key, key),
      ),
    );
  return Number(row?.bytes ?? 0);
}

/** Part of the daily sweep: deletes pictures nobody has made HQ read lately. */
export async function sweepLinkPictures(
  db: Database,
): Promise<{ deleted: number }> {
  const old = await db
    .select()
    .from(storedFiles)
    .where(
      and(
        eq(storedFiles.kind, KIND),
        isNull(storedFiles.deletedAt),
        lt(
          storedFiles.confirmedAt,
          new Date(now().getTime() - PICTURE_KEPT_MS),
        ),
      ),
    );
  // One transaction each, so one failure leaves the rest deleted.
  for (const file of old) {
    await db.transaction(async (tx) => {
      await removeStoredFile(tx, file, null, "Not shown for a month");
      await recordAudit(tx, "hq", {
        action: "files.delete",
        summary: "Deleted a link's picture that wasn't shown for a month",
        recordType: "stored_file",
        recordId: file.id,
        recordName: file.kind,
      });
    });
  }
  return { deleted: old.length };
}
