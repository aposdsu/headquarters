import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  like,
  ne,
  sql,
} from "drizzle-orm";
import type { BlogFields } from "../../lib/blog.ts";
import type { Database } from "../db/index.ts";
import {
  blogCommentLikes,
  blogLikes,
  blogPosts,
  blogPostViews,
  notifications,
  storedFiles,
} from "../db/schema.ts";
import { FORMER_MEMBER } from "../members/name.ts";
import { removeStoredFileAfterCommit } from "../storage/files.ts";
import { imageIds, keepImages, type BlogPost } from "./fields.ts";
import { publicImageKey } from "./public-files.ts";
import { POST_OWNER, removePublicCopies } from "./public-images.ts";
import { publicChanged, timePost } from "./publish.ts";
import { queueRebuild } from "./rebuild.ts";

/** Deletes a post for good: its versions, comments, images and notifications go with it. */
export async function removePost(
  tx: Database,
  post: BlogPost,
  by: string | null,
): Promise<void> {
  await timePost(tx, post.id, null);
  await tx
    .delete(notifications)
    .where(
      and(
        eq(notifications.category, "blog"),
        like(notifications.key, `blog-%:${post.id}:%`),
      ),
    );
  await tx.delete(blogPosts).where(eq(blogPosts.id, post.id));
  const uploads = await tx
    .select()
    .from(storedFiles)
    .where(
      and(
        eq(storedFiles.kind, "blog-image"),
        eq(storedFiles.belongsToType, POST_OWNER),
        eq(storedFiles.belongsToId, post.id),
        isNull(storedFiles.deletedAt),
      ),
    );
  for (const file of uploads) {
    await removeStoredFileAfterCommit(tx, file, by, "Its post was deleted");
  }
  if (post.state === "published" && post.readers === "public") {
    await queueRebuild(tx);
  }
  await removePublicCopies(
    tx,
    Object.values(post.publicImages).map(publicImageKey),
    by,
  );
}

/**
 * What deleting a member's account does to the blog: nobody else could finish
 * their drafts and waiting posts, so those go, and so do changes that aren't
 * live, their likes and their views. Published posts and comments stay,
 * without their name, and so do the notifications others got about the posts.
 */
export async function forgetAuthor(
  tx: Database,
  memberId: string,
  by: string | null,
): Promise<void> {
  const theirs = eq(blogPosts.authorMemberId, memberId);
  const unpublished = await tx
    .select()
    .from(blogPosts)
    .where(and(theirs, ne(blogPosts.state, "published")))
    .for("update");
  for (const post of unpublished) await removePost(tx, post, by);
  await tx
    .update(blogPosts)
    .set({ pendingEdit: null, pendingSubmittedAt: null })
    .where(and(theirs, isNotNull(blogPosts.pendingEdit)));
  await tx.delete(blogLikes).where(eq(blogLikes.memberId, memberId));
  await tx
    .delete(blogCommentLikes)
    .where(eq(blogCommentLikes.memberId, memberId));
  await tx.delete(blogPostViews).where(eq(blogPostViews.memberId, memberId));
  // Where each kind of notification says who wrote the post, as it's sent.
  for (const [kind, key, part, words] of [
    ["blog-post-published", "blog-published", 2, ` by ${FORMER_MEMBER}.`],
    ["blog-post-to-approve", "blog-submitted", 0, FORMER_MEMBER],
  ] as const) {
    await tx
      .update(notifications)
      .set({
        parts: sql`jsonb_set(${notifications.parts}, array[${`${part}`}::text, 'text'], to_jsonb(${words}::text))`,
      })
      .where(
        and(
          eq(notifications.kind, kind),
          sql`exists (select 1 from ${blogPosts} where ${theirs} and ${notifications.key} like ${key}::text || ':' || ${blogPosts.id} || ':%')`,
        ),
      );
  }
  if (
    await tx.$count(blogPosts, and(theirs, eq(blogPosts.readers, "public")))
  ) {
    await queueRebuild(tx);
  }
}

type Images = Pick<BlogFields, "body" | "coverFileId" | "sharingImageFileId">;

/**
 * Takes deleted images out of the posts that show them, with their public
 * copies. Call it last in the transaction, once nothing can refuse the change.
 */
export async function forgetImages(
  tx: Database,
  files: { id: string; belongsToType: string; belongsToId: string }[],
): Promise<void> {
  const owned = files.filter((f) => f.belongsToType === POST_OWNER);
  if (!owned.length) return;
  const gone = new Set(owned.map((f) => f.id));
  const without = <T extends Images>(fields: T): T => ({
    ...fields,
    body: keepImages(fields.body, (id) => !gone.has(id)),
    coverFileId: gone.has(fields.coverFileId ?? "") ? null : fields.coverFileId,
    sharingImageFileId: gone.has(fields.sharingImageFileId ?? "")
      ? null
      : fields.sharingImageFileId,
  });
  const posts = await tx
    .select()
    .from(blogPosts)
    .where(inArray(blogPosts.id, [...new Set(owned.map((f) => f.belongsToId))]))
    .for("update");
  for (const post of posts) {
    const { body, coverFileId, sharingImageFileId } = without(post);
    await tx
      .update(blogPosts)
      .set({
        body,
        coverFileId,
        sharingImageFileId,
        pendingEdit: post.pendingEdit && without(post.pendingEdit),
      })
      .where(eq(blogPosts.id, post.id));
    if (imageIds(post).some((id) => gone.has(id))) {
      await publicChanged(
        tx,
        post.id,
        null,
        post.state === "published" && post.readers === "public",
      );
    }
  }
}
