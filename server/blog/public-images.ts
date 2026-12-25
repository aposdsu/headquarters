import { randomBytes } from "node:crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { blogPosts, storedFiles } from "../db/schema.ts";
import { getObject, putObject } from "../storage/client.ts";
import { removeStoredFile } from "../storage/files.ts";
import { imageIds } from "./fields.ts";
import { extensionFor, publicImageKey } from "./public-files.ts";
import { mapIn } from "../in-turn.ts";

/** What a post's stored files belong to: its uploads and their public copies. */
export const POST_OWNER = "blog-post";

/** Copies one original to a random public name, and records the copy. */
async function copy(
  tx: Database,
  postId: string,
  original: typeof storedFiles.$inferSelect,
): Promise<[string, string] | null> {
  const extension = extensionFor(original.contentType);
  const bytes = extension && (await getObject(original.bucket, original.key));
  if (!bytes) return null;
  const name = `${randomBytes(16).toString("base64url")}.${extension}`;
  const key = publicImageKey(name);
  const { bucket } = await putObject(key, bytes, original.contentType);
  await tx.insert(storedFiles).values({
    key,
    bucket,
    kind: "blog-public",
    size: bytes.length,
    contentType: original.contentType,
    belongsToType: POST_OWNER,
    belongsToId: postId,
    // Never an upload waiting to finish, which the daily sweep deletes.
    confirmedAt: now(),
  });
  return [original.id, name];
}

/**
 * Makes a post's public copies match it: one for each image of a published
 * public post, and none for any other post. Call it last in the transaction,
 * once nothing can refuse the change: copies that go are gone at once, so no
 * image stays public after its post isn't.
 */
export async function syncPublicImages(
  tx: Database,
  postId: string,
  by: string | null,
): Promise<void> {
  const [post] = await tx
    .select()
    .from(blogPosts)
    .where(eq(blogPosts.id, postId));
  if (!post) return;
  const wanted =
    post.state === "published" && post.readers === "public"
      ? imageIds(post)
      : [];
  const kept = Object.entries(post.publicImages).filter(([id]) =>
    wanted.includes(id),
  );
  const missing = wanted.filter((id) => !post.publicImages[id]);
  const originals = missing.length
    ? await tx
        .select()
        .from(storedFiles)
        .where(
          and(inArray(storedFiles.id, missing), isNull(storedFiles.deletedAt)),
        )
    : [];
  const made = await mapIn(tx, originals, (f) => copy(tx, postId, f));
  const publicImages = Object.fromEntries([
    ...kept,
    ...made.filter((m) => m !== null),
  ]);
  const gone = Object.entries(post.publicImages)
    .filter(([id]) => !publicImages[id])
    .map(([, name]) => publicImageKey(name));
  await tx
    .update(blogPosts)
    .set({ publicImages })
    .where(eq(blogPosts.id, postId));
  await removePublicCopies(tx, gone, by);
}

/** Deletes these public copies now, objects and records. */
export async function removePublicCopies(
  tx: Database,
  keys: string[],
  by: string | null,
): Promise<void> {
  if (!keys.length) return;
  const files = await tx
    .select()
    .from(storedFiles)
    .where(and(inArray(storedFiles.key, keys), isNull(storedFiles.deletedAt)));
  await mapIn(tx, files, (f) =>
    removeStoredFile(tx, f, by, "No longer public"),
  );
}
