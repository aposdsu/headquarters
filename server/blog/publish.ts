import { and, eq, isNotNull, like } from "drizzle-orm";
import { z } from "zod";
import type { BlogFields } from "../../lib/blog.ts";
import { audienceMembers } from "../announcements.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  blogPostCategories,
  blogPosts,
  notifications,
  outbox,
  scheduledJob,
} from "../db/schema.ts";
import type { Handler } from "../jobs/outbox.ts";
import { getQStash } from "../jobs/qstash.ts";
import { timeJob } from "../jobs/schedule.ts";
import { loadMemberNames } from "../members/name.ts";
import {
  sendNotification,
  sendNotificationToMembers,
} from "../notifications/send.ts";
import { withSwitchOn } from "../notifications/switch.ts";
import { existingCategories, freeSlug } from "./checks.ts";
import type { BlogPost } from "./fields.ts";
import { syncPublicImages } from "./public-images.ts";
import { queueRebuild } from "./rebuild.ts";

// Publishing a post: now, or from its scheduled_job row at the time picked.

export const PUBLISH_KIND = "blog-publish";
const jobKey = (postId: string) => `${PUBLISH_KIND}:${postId}`;

/** Writes the fields over the post's own, the ones readers see once it's published. */
export async function applyFields(
  tx: Database,
  post: BlogPost,
  { categoryIds, ...fields }: BlogFields,
): Promise<void> {
  await tx
    .update(blogPosts)
    .set({
      ...fields,
      // A published post keeps its address unless it's given another.
      slug: fields.slug ?? (post.state === "published" ? post.slug : null),
      pendingEdit: null,
      pendingSubmittedAt: null,
    })
    .where(eq(blogPosts.id, post.id));
  await tx
    .delete(blogPostCategories)
    .where(eq(blogPostCategories.postId, post.id));
  // One deleted since the fields were saved is left out.
  const ids = await existingCategories(tx, categoryIds);
  if (ids.length) {
    await tx
      .insert(blogPostCategories)
      .values(ids.map((categoryId) => ({ postId: post.id, categoryId })));
  }
}

/** The post, locked until the transaction ends. */
export async function lockPost(
  tx: Database,
  id: string,
): Promise<BlogPost | null> {
  const [post] = await tx
    .select()
    .from(blogPosts)
    .where(eq(blogPosts.id, id))
    .for("update");
  return post ?? null;
}

/** Times the post's job, or takes it away when `due` is null. */
export async function timePost(
  tx: Database,
  postId: string,
  due: Date | null,
): Promise<void> {
  const key = jobKey(postId);
  // A job that has run would keep its key, and a post that was unpublished
  // could never be scheduled again.
  await tx
    .delete(scheduledJob)
    .where(and(eq(scheduledJob.key, key), isNotNull(scheduledJob.queuedAt)));
  await tx
    .delete(outbox)
    .where(and(eq(outbox.key, `job:${key}`), isNotNull(outbox.doneAt)));
  await timeJob(tx, getQStash(), {
    key,
    kind: PUBLISH_KIND,
    payload: { postId },
    timing: "reminder",
    due,
  });
}

/**
 * Publishes the post as it's saved, and tells the members and, when someone
 * else approved it, its author. The caller holds its lock and has checked it
 * may publish.
 */
export async function publishNow(
  tx: Database,
  postId: string,
  by: string | null,
): Promise<{ told: boolean }> {
  const post = (await lockPost(tx, postId))!;
  await tx
    .update(blogPosts)
    .set({
      state: "published",
      slug: await freeSlug(tx, post),
      publishedAt: now(),
      publishAt: null,
      submittedAt: null,
      editedAt: null,
      sentBackAt: null,
      sentBackByMemberId: null,
      sentBackNote: null,
    })
    .where(eq(blogPosts.id, post.id));
  const told = await tellMembers(tx, post);
  if (by !== post.authorMemberId) await tellAuthorPublished(tx, post);
  await publicChanged(tx, post.id, by, post.readers === "public");
  return { told };
}

/** Once a post that is or was public has changed: its image copies, then the website's files. */
export async function publicChanged(
  tx: Database,
  postId: string,
  by: string | null,
  isPublic: boolean,
): Promise<void> {
  if (!isPublic) return;
  await queueRebuild(tx);
  // Last: it deletes copies at once, which a refusal couldn't undo.
  await syncPublicImages(tx, postId, by);
}

/** Tells every member, the first time a post is published. Answers whether this was it. */
async function tellMembers(tx: Database, post: BlogPost): Promise<boolean> {
  const key = `blog-published:${post.id}`;
  const [before] = await tx
    .select({ id: notifications.id })
    .from(notifications)
    .where(like(notifications.key, `${key}:%`))
    .limit(1);
  const author = (await loadMemberNames(tx, [post.authorMemberId])).get(
    post.authorMemberId,
  );
  const everyone = await audienceMembers(tx, { kind: "everyone" });
  await sendNotificationToMembers(
    tx,
    await withSwitchOn(
      tx,
      "blog",
      everyone.filter((id) => id !== post.authorMemberId),
    ),
    {
      // Once for each post, however often it's unpublished and published.
      key,
      category: "blog",
      kind: "blog-post-published",
      icon: "newspaper",
      text: [
        { text: "New blog post: " },
        { text: post.title, bold: true },
        { text: ` by ${author?.name ?? ""}.` },
      ],
      href: `/blog/${post.id}`,
      email: { subject: `New blog post: ${post.title}` },
    },
  );
  return !before;
}

export async function tellAuthorPublished(
  tx: Database,
  post: Pick<BlogPost, "id" | "authorMemberId" | "title">,
): Promise<void> {
  await sendNotification(tx, {
    key: `blog-own-published:${post.id}:${crypto.randomUUID()}`,
    memberId: post.authorMemberId,
    category: "blog",
    kind: "own-blog-post-published",
    icon: "circle-check",
    text: [
      { text: "Your post " },
      { text: post.title, bold: true },
      { text: " was published." },
    ],
    href: `/blog/${post.id}`,
    email: { subject: `Your post was published: ${post.title}` },
  });
}

// A job may be called a moment before its slot.
const EARLY_MS = 60 * 1000;

/** The job that publishes a scheduled post at its time, if it's still scheduled for it. */
export const publishScheduled: Handler = async ({ payload, db }) => {
  const { postId } = z.object({ postId: z.uuid() }).parse(payload);
  await db.transaction(async (tx) => {
    const post = await lockPost(tx, postId);
    if (
      post?.state === "scheduled" &&
      post.publishAt!.getTime() <= now().getTime() + EARLY_MS
    ) {
      await publishNow(tx, post.id, null);
    }
  });
};
