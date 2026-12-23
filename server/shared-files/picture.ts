import { eq } from "drizzle-orm";
import type { Actor } from "../actions/define.ts";
import type { Database } from "../db/index.ts";
import { sharedFiles, storedFiles } from "../db/schema.ts";
import { isOn } from "../features/check.ts";
import { linkPicture } from "../links/pictures.ts";
import { previewFor } from "../links/previews.ts";
import { readableUrl } from "../../lib/links/address.ts";
import { readUrl } from "../links/reader.ts";
import { loadAccess } from "../permissions/check.ts";
import { getObject } from "../storage/client.ts";

// A shared file's picture, read by HQ's server and sent on as an image, so a
// member's browser never loads anything from Google or from the link's site
// (HQ's content policy allows images from HQ and its own storage only).
// "thumbnail" is the small picture a row or tile shows; "full" is the whole
// image the preview shows.

export type PictureSize = "thumbnail" | "full";

const DRIVE_WIDTH: Record<PictureSize, number> = {
  thumbnail: 480,
  full: 1600,
};
const MAX_BYTES: Record<PictureSize, number> = {
  thumbnail: 3 * 1024 * 1024,
  full: 10 * 1024 * 1024,
};

export type Picture = { body: Uint8Array; contentType: string };

/**
 * The picture of a shared file for a signed-in member: Google's thumbnail of a
 * Drive file, HQ's picture of a PDF's first page, or an image linked from
 * elsewhere, or a web page's own preview image. Null when there is none, so
 * the page shows the kind's icon.
 */
export async function sharedFilePicture(
  db: Database,
  actor: Actor | null,
  fileId: string,
  size: PictureSize,
): Promise<Picture | null> {
  if (!actor) return null;
  if (!(await isOn(db, "shared-files", await loadAccess(db, actor.memberId)))) {
    return null;
  }
  const [file] = await db
    .select({
      kind: sharedFiles.kind,
      url: sharedFiles.url,
      driveFileId: sharedFiles.driveFileId,
      resourceKey: sharedFiles.resourceKey,
      thumbnailFileId: sharedFiles.thumbnailFileId,
    })
    .from(sharedFiles)
    .where(eq(sharedFiles.id, fileId));
  if (!file) return null;

  if (file.driveFileId) {
    const url = new URL("https://drive.google.com/thumbnail");
    url.searchParams.set("id", file.driveFileId);
    url.searchParams.set("sz", `w${DRIVE_WIDTH[size]}`);
    if (file.resourceKey) url.searchParams.set("resourcekey", file.resourceKey);
    return read(url.href, size);
  }
  if (file.thumbnailFileId && size === "thumbnail") {
    const [stored] = await db
      .select({
        bucket: storedFiles.bucket,
        key: storedFiles.key,
        contentType: storedFiles.contentType,
        deletedAt: storedFiles.deletedAt,
      })
      .from(storedFiles)
      .where(eq(storedFiles.id, file.thumbnailFileId));
    if (!stored || stored.deletedAt) return null;
    const body = await getObject(stored.bucket, stored.key);
    return body ? { body, contentType: stored.contentType } : null;
  }
  if (file.kind === "image") return read(file.url, size);
  if (file.kind === "page") {
    const address = readableUrl(file.url);
    const preview = address
      ? await previewFor(db, actor.memberId, address)
      : null;
    return address && preview?.imageUrl
      ? linkPicture(db, actor.memberId, address.href, preview.imageUrl)
      : null;
  }
  return null;
}

async function read(url: string, size: PictureSize): Promise<Picture | null> {
  const got = await readUrl(url, { want: "image", maxBytes: MAX_BYTES[size] });
  return got.ok ? { body: got.body, contentType: got.contentType } : null;
}
