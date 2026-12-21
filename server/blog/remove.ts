import { and, eq, isNotNull, isNull, like, ne } from "drizzle-orm";
import type { Database } from "../db/index.ts";
import { blogPosts, notifications, storedFiles } from "../db/schema.ts";
import { removeStoredFileAfterCommit } from "../storage/files.ts";
import type { BlogPost } from "./fields.ts";
import { publicImageKey } from "./public-files.ts";
import { POST_OWNER, removePublicCopies } from "./public-images.ts";
import { timePost } from "./publish.ts";
import { queueRebuild } from "./rebuild.ts";

/** Deletes a post for good: its versions, comments, images and notifications go with it. */
export async function removePost(
  tx: Database,
  post: BlogPost,
  by: string,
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
 * live. Published posts and comments stay, without their name.
 */
export async function forgetAuthor(
  tx: Database,
  memberId: string,
  by: string,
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
  if (
    await tx.$count(blogPosts, and(theirs, eq(blogPosts.readers, "public")))
  ) {
    await queueRebuild(tx);
  }
}
