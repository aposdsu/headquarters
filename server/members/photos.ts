import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { storedFiles } from "../db/schema.ts";
import { signDownload } from "../storage/client.ts";

// A member's profile photo is two stored files, a 512 and a 128 pixel copy of
// the same crop, each belonging to the member. The pair that is confirmed and
// not deleted is their current photo: no other table points at it.

export const PHOTO_SIZES = { large: 512, small: 128 } as const;
export type PhotoSize = keyof typeof PHOTO_SIZES;

/** What a stored file's `belongsToType` is for each copy. */
export const photoOwner = (size: PhotoSize) =>
  `member-photo-${PHOTO_SIZES[size]}`;

/** The live copies of these members' photos, by member. */
export async function loadPhotoFiles(
  db: Database,
  memberIds: string[],
  size: PhotoSize,
) {
  if (memberIds.length === 0) return [];
  return db
    .select()
    .from(storedFiles)
    .where(
      and(
        eq(storedFiles.kind, "profile-photo"),
        eq(storedFiles.belongsToType, photoOwner(size)),
        inArray(storedFiles.belongsToId, memberIds),
        isNotNull(storedFiles.confirmedAt),
        isNull(storedFiles.deletedAt),
      ),
    );
}

/**
 * Links that open these members' photos for an hour, by member id. Members
 * with no photo are left out.
 */
export async function loadPhotoUrls(
  db: Database,
  memberIds: string[],
  size: PhotoSize,
): Promise<Map<string, string>> {
  const files = await loadPhotoFiles(db, memberIds, size);
  const urls = await Promise.all(
    files.map((f) => signDownload(f.bucket, f.key)),
  );
  return new Map(files.map((f, i) => [f.belongsToId, urls[i]!]));
}

/**
 * These rows with their member's photo link (null when there's none), from
 * one query for them all.
 */
export async function withPhotoUrls<T>(
  db: Database,
  rows: T[],
  memberId: (row: T) => string,
  size: PhotoSize = "small",
): Promise<(T & { photoUrl: string | null })[]> {
  const urls = await loadPhotoUrls(db, [...new Set(rows.map(memberId))], size);
  return rows.map((r) => ({ ...r, photoUrl: urls.get(memberId(r)) ?? null }));
}
