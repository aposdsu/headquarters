import { and, asc, eq, gte, isNull } from "drizzle-orm";
import { z } from "zod";
import { linkDetail, uploadDetail } from "../lib/file-detail.ts";
import { previewImageSrc } from "../lib/link-preview-image.ts";
import { isImageType } from "../lib/uploads.ts";
import { InvalidInput, type Actor } from "./actions/define.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { formatChapterTime } from "./chapter-time.ts";
import { now } from "./clock.ts";
import type { Database } from "./db/index.ts";
import { eventFiles, linkPreviews, storedFiles } from "./db/schema.ts";
import { LINK_CHECK_KEPT_MS } from "./links/previews.ts";
import { readableUrl } from "./links/reader.ts";

// Files on an event: uploads in HQ's own storage, opened through a link that
// lasts an hour, and links HQ checked anyone can open. Photos are images added
// from the event page once the event has started; every other image is a
// flyer, listed with the files.

/** One file as its row shows it. */
export type EventFile = {
  id: string;
  type: "upload" | "link";
  name: string;
  /** "PNG · 820 KB", or "Web page · canva.com". */
  detail: string;
  /** Where the row goes: the hour-long link's route for an upload, or the link. */
  href: string;
  /** An image's own picture, or a link's preview image; null for an icon. */
  thumbnail: string | null;
  /**
   * When the system admin deleted the upload to save space ("Mar 15", in the
   * chapter's time zone): the row says so in place of the file. Null while
   * the file is there.
   */
  removedOn: string | null;
};

/** One file being added: an upload the member just made, or a link. */
export const newEventFile = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("upload"),
    fileId: z.uuid(),
    name: z.string().trim().min(1).max(200),
  }),
  z.object({
    type: z.literal("link"),
    url: z.string().trim().min(1).max(2048),
  }),
]);
export const newEventFiles = z.array(newEventFile).max(20);
export type NewEventFile = z.output<typeof newEventFile>;

export const eventFileHref = (eventId: string, id: string) =>
  `/events/${eventId}/files/${id}`;

/** The event's files and photos, oldest first. */
export async function listEventFiles(
  db: Database,
  eventId: string,
): Promise<{ files: EventFile[]; photos: EventFile[] }> {
  const rows = await db
    .select({
      id: eventFiles.id,
      name: eventFiles.name,
      url: eventFiles.url,
      site: eventFiles.site,
      photo: eventFiles.photo,
      contentType: storedFiles.contentType,
      size: storedFiles.size,
      deletedAt: storedFiles.deletedAt,
      preview: linkPreviews.preview,
    })
    .from(eventFiles)
    .leftJoin(storedFiles, eq(storedFiles.id, eventFiles.storedFileId))
    .leftJoin(linkPreviews, eq(linkPreviews.url, eventFiles.url))
    .where(eq(eventFiles.eventId, eventId))
    .orderBy(asc(eventFiles.createdAt), asc(eventFiles.id));
  const { timeZone } = await getChapterSettings(db);
  const files: EventFile[] = [];
  const photos: EventFile[] = [];
  for (const r of rows) {
    if (r.url) {
      files.push({
        id: r.id,
        type: "link",
        name: r.name,
        detail: linkDetail(r.site ?? new URL(r.url).hostname),
        href: r.url,
        thumbnail: r.preview?.imageUrl ? previewImageSrc(r.url, "image") : null,
        removedOn: null,
      });
      continue;
    }
    if (r.deletedAt) {
      files.push({
        id: r.id,
        type: "upload",
        name: r.name,
        detail: "",
        href: "",
        thumbnail: null,
        removedOn: formatChapterTime(r.deletedAt, timeZone, "MMM d"),
      });
      continue;
    }
    const href = eventFileHref(eventId, r.id);
    const file: EventFile = {
      id: r.id,
      type: "upload",
      name: r.name,
      detail: uploadDetail(r.contentType!, r.size!),
      href,
      thumbnail: isImageType(r.contentType!) ? href : null,
      removedOn: null,
    };
    (r.photo ? photos : files).push(file);
  }
  return { files, photos };
}

/**
 * Adds files to an event inside the caller's transaction. An upload must be
 * the member's own finished upload for this event; a link must have passed
 * its check within the hour, and keeps only what HQ read. A file already on
 * the event isn't added twice, so a double submit adds each once.
 */
export async function attachEventFiles(
  tx: Database,
  actor: Actor,
  eventId: string,
  files: readonly NewEventFile[],
  // From the event page, images added once the event started are photos;
  // null from the event form, where every image is a flyer.
  photosFrom: Date | null,
): Promise<{ id: string; name: string }[]> {
  const added: { id: string; name: string }[] = [];
  const at = now();
  for (const file of files) {
    if (file.type === "upload") {
      const [stored] = await tx
        .select()
        .from(storedFiles)
        .where(
          and(
            eq(storedFiles.id, file.fileId),
            eq(storedFiles.uploadedBy, actor.memberId),
            eq(storedFiles.kind, "event-file"),
            eq(storedFiles.belongsToType, "event"),
            eq(storedFiles.belongsToId, eventId),
            isNull(storedFiles.deletedAt),
          ),
        );
      // Placeholder copy, not yet worded by the designer.
      if (!stored?.confirmedAt) {
        throw new InvalidInput(
          "files",
          "That upload isn't finished. Try again.",
        );
      }
      const [already] = await tx
        .select({ id: eventFiles.id })
        .from(eventFiles)
        .where(eq(eventFiles.storedFileId, stored.id));
      if (already) continue;
      const [row] = await tx
        .insert(eventFiles)
        .values({
          eventId: eventId,
          storedFileId: stored.id,
          name: file.name,
          photo:
            photosFrom !== null &&
            isImageType(stored.contentType) &&
            at >= photosFrom,
          addedBy: actor.memberId,
          createdAt: at,
        })
        .returning({ id: eventFiles.id, name: eventFiles.name });
      added.push(row!);
      continue;
    }

    const url = readableUrl(file.url);
    const [checked] = url
      ? await tx
          .select()
          .from(linkPreviews)
          .where(
            and(
              eq(linkPreviews.url, url.href),
              gte(
                linkPreviews.opensCheckedAt,
                new Date(at.getTime() - LINK_CHECK_KEPT_MS),
              ),
            ),
          )
      : [];
    // Placeholder copy, not yet worded by the designer.
    if (!url || !checked) {
      throw new InvalidInput("files", "Check the link again, then add it.");
    }
    const [already] = await tx
      .select({ id: eventFiles.id })
      .from(eventFiles)
      .where(
        and(eq(eventFiles.eventId, eventId), eq(eventFiles.url, url.href)),
      );
    if (already) continue;
    const host = url.hostname.replace(/^www\./, "");
    const [row] = await tx
      .insert(eventFiles)
      .values({
        eventId: eventId,
        url: url.href,
        name: checked.preview?.title ?? host,
        site: host,
        addedBy: actor.memberId,
        createdAt: at,
      })
      .returning({ id: eventFiles.id, name: eventFiles.name });
    added.push(row!);
  }
  return added;
}

/** The uploaded event file's stored record, for opening it, or null. */
export async function storedEventFile(
  db: Database,
  eventId: string,
  id: string,
) {
  const [row] = await db
    .select({ bucket: storedFiles.bucket, key: storedFiles.key })
    .from(eventFiles)
    .innerJoin(storedFiles, eq(storedFiles.id, eventFiles.storedFileId))
    .where(
      and(
        eq(eventFiles.id, id),
        eq(eventFiles.eventId, eventId),
        isNull(storedFiles.deletedAt),
      ),
    );
  return row ?? null;
}
