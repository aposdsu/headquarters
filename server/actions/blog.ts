import { and, desc, eq, gt, inArray, isNotNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import {
  CATEGORY_NAME_MAX,
  COMMENT_MAX,
  NOTE_MAX,
  type BlogFields,
} from "../../lib/blog.ts";
import {
  canDeletePost,
  canEditPost,
  canReadPost,
  isPublisher,
  isWaiting,
} from "../blog/access.ts";
import {
  checkReady,
  fieldsInput,
  publishAtInput,
  publishTime,
  savedFields,
} from "../blog/checks.ts";
import {
  editableFields,
  liveFields,
  sameFields,
  type BlogPost,
} from "../blog/fields.ts";
import {
  applyFields,
  lockPost,
  publicChanged,
  publishNow,
  tellAuthorPublished,
  timePost,
} from "../blog/publish.ts";
import { queueRebuild } from "../blog/rebuild.ts";
import { removePost } from "../blog/remove.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  blogCategories,
  blogCommentLikes,
  blogComments,
  blogLikes,
  blogPostCategories,
  blogPosts,
  blogPostVersions,
  blogPostViews,
  members,
} from "../db/schema.ts";
import { loadMemberNames } from "../members/name.ts";
import {
  sendNotification,
  sendNotificationToMembers,
} from "../notifications/send.ts";
import { withSwitchOn } from "../notifications/switch.ts";
import { loadAccess, type Access } from "../permissions/check.ts";
import { holdersOf } from "../permissions/last-admin.ts";
import {
  Closed,
  defineAction,
  Forbidden,
  InvalidInput,
  NotFound,
  type Actor,
} from "./define.ts";

// Writing, approving, publishing and reading the chapter blog. Any member may
// write and submit a post; publishing one, and what's shown first and how
// posts are sorted into categories, needs "Publish blog posts".

const feature = "blog" as const;
const publisher = {
  feature,
  permission: "publish-blog-posts",
} as const;
const anyMember = { feature, permission: "any-member" } as const;

const postId = z.object({ postId: z.uuid() });
/** What an editor's words were based on. */
const baseInput = z.object({
  /** The last save it knows of; null for a post it hasn't saved. */
  savedAt: z.iso.datetime().nullable(),
  /** The ids of saves it sent and never heard back from. */
  saves: z.array(z.uuid()).max(50),
});
type Base = z.infer<typeof baseInput>;
const written = z.object({
  id: z.uuid(),
  fields: fieldsInput,
  base: baseInput,
  /** The save's own id, the same when it's sent again. */
  saveId: z.uuid().optional(),
});

// Placeholder copy, not yet worded by the designer.
const DRAFT = "A blog draft";

/**
 * What the audit log calls a post: the title members can read. Before a post
 * is published, and for changes to it that aren't live, the title is only for
 * its author and the people who approve posts, and more people read the log.
 */
const nameToLog = (post: Pick<BlogPost, "state" | "title">) =>
  post.state === "published" ? post.title : DRAFT;

const entry = (summary: string, post: { id: string; logName: string }) => ({
  summary,
  recordType: "blog_post",
  recordId: post.id,
  recordName: post.logName,
});

/** The post, locked, when the actor may read it. Any other doesn't exist for them. */
async function readable(tx: Database, actor: Actor, id: string) {
  const access = await loadAccess(tx, actor.memberId);
  const post = await lockPost(tx, id);
  if (!post || !canReadPost(access, post)) throw new NotFound("That post");
  return { post, access };
}

/**
 * The post to write to, locked, made if it's new. While it waits for approval
 * its author can't change it, so what's approved is what was read.
 */
async function writable(
  tx: Database,
  actor: Actor,
  id: string,
  base?: Base,
): Promise<{ post: BlogPost; access: Access; created: boolean }> {
  const [made] = await tx
    .insert(blogPosts)
    .values({ id, authorMemberId: actor.memberId })
    .onConflictDoNothing()
    .returning({ id: blogPosts.id });
  // The editor knows of an earlier save, so the post was deleted since.
  if (made && base?.savedAt) throw new NotFound("That post");
  const { post, access } = await readable(tx, actor, id);
  if (!canEditPost(access, post)) throw new Forbidden();
  if (isWaiting(post) && !isPublisher(access)) throw new Forbidden();
  return { post, access, created: made !== undefined };
}

/** A time after the post's last save, so no two saves share one. */
const nextSave = (post: BlogPost) =>
  new Date(Math.max(now().getTime(), post.savedAt.getTime() + 1));

/**
 * Whether an editor's words were based on the post as it is now: its last save
 * is the one the editor knows, or one the editor sent and never heard back from.
 * The post is locked, so nothing else saves between this and the write.
 */
async function isLatest(tx: Database, post: BlogPost, base: Base) {
  if (base.savedAt === post.savedAt.toISOString()) return true;
  if (base.saves.length === 0) return false;
  const [own] = await tx
    .select({ id: blogPostVersions.id })
    .from(blogPostVersions)
    .where(
      and(
        eq(blogPostVersions.postId, post.id),
        eq(blogPostVersions.savedAt, post.savedAt),
        inArray(blogPostVersions.id, base.saves),
      ),
    );
  return own !== undefined;
}

async function sameVersion(tx: Database, post: BlogPost, fields: BlogFields) {
  const [same] = await tx
    .select({ id: blogPostVersions.id })
    .from(blogPostVersions)
    .where(
      and(
        eq(blogPostVersions.postId, post.id),
        sql`${blogPostVersions.fields} = ${JSON.stringify(fields)}::jsonb`,
      ),
    )
    .orderBy(desc(blogPostVersions.savedAt))
    .limit(1);
  return same?.id;
}

/**
 * Whether these words may be saved. When the post was changed somewhere else
 * they aren't, and are kept as a version instead, for the member to restore.
 */
async function mayWrite(
  tx: Database,
  actor: Actor,
  { post, created }: { post: BlogPost; created: boolean },
  fields: BlogFields,
  { base, saveId }: { base: Base; saveId?: string },
): Promise<boolean> {
  if (created || (await isLatest(tx, post, base))) return true;
  if (sameFields(fields, await editableFields(tx, post))) return true;
  if (!(await sameVersion(tx, post, fields))) {
    await tx
      .insert(blogPostVersions)
      .values({
        id: saveId,
        postId: post.id,
        savedByMemberId: actor.memberId,
        fields,
        savedAt: nextSave(post),
      })
      .onConflictDoNothing();
  }
  return false;
}

/** Adds a version, unless the fields are what the post already had. */
async function keepVersion(
  tx: Database,
  actor: Actor,
  post: BlogPost,
  fields: BlogFields,
  saveId?: string,
): Promise<string> {
  if (sameFields(fields, await editableFields(tx, post))) {
    const same = await sameVersion(tx, post, fields);
    if (same) return same;
  }
  // The version and the post share the time, which says which one is current.
  post.savedAt = nextSave(post);
  const version = {
    postId: post.id,
    savedByMemberId: actor.memberId,
    fields,
    savedAt: post.savedAt,
  };
  const add = (id?: string) =>
    tx
      .insert(blogPostVersions)
      .values({ ...version, id })
      .onConflictDoNothing()
      .returning({ id: blogPostVersions.id });
  const [added] = await add(saveId);
  const id = added?.id ?? (await add())[0]!.id;
  await tx
    .update(blogPosts)
    .set({ savedAt: post.savedAt })
    .where(eq(blogPosts.id, post.id));
  return id;
}

/** Saves the fields where they wait: on a draft itself, or beside a post that's approved. */
async function saveFields(
  tx: Database,
  actor: Actor,
  post: BlogPost,
  fields: BlogFields,
  saveId?: string,
): Promise<{ versionId: string; savedAt: string }> {
  const versionId = await keepVersion(tx, actor, post, fields, saveId);
  if (post.state === "scheduled" || post.state === "published") {
    const unchanged = sameFields(fields, await liveFields(tx, post));
    await tx
      .update(blogPosts)
      .set({
        pendingEdit: unchanged ? null : fields,
        ...(unchanged ? { pendingSubmittedAt: null } : {}),
      })
      .where(eq(blogPosts.id, post.id));
  } else {
    await applyFields(tx, post, fields);
  }
  return { versionId, savedAt: post.savedAt.toISOString() };
}

export const saveBlogDraft = defineAction({
  ...anyMember,
  name: "blog.save-draft",
  input: written,
  run: async ({ tx, actor, input }) => {
    const { post, created } = await writable(tx, actor, input.id, input.base);
    const fields = await savedFields(tx, post.id, input.fields);
    if (!(await mayWrite(tx, actor, { post, created }, fields, input))) {
      return { newer: true as const, id: post.id };
    }
    const { versionId, savedAt } = await saveFields(
      tx,
      actor,
      post,
      fields,
      input.saveId,
    );
    return {
      newer: false as const,
      id: post.id,
      versionId,
      savedAt,
      logName: DRAFT,
      created,
    };
  },
  // The editor saves every few seconds and each save is kept as a version with
  // who made it and when, so only starting the post goes in the audit log.
  audit: (_input, post) =>
    !post.newer && post.created ? entry("Started a blog post", post) : null,
});

const noNote = {
  sentBackAt: null,
  sentBackByMemberId: null,
  sentBackNote: null,
};

/** Makes the fields live on a published or scheduled post. */
async function applyChanges(
  tx: Database,
  post: BlogPost,
  fields: BlogFields,
  by: string,
): Promise<void> {
  const published = post.state === "published";
  const changed = !sameFields(fields, await liveFields(tx, post));
  await applyFields(tx, post, fields);
  await tx
    .update(blogPosts)
    .set({
      ...noNote,
      ...(published && changed ? { editedAt: now() } : {}),
    })
    .where(eq(blogPosts.id, post.id));
  if (published) {
    await publicChanged(
      tx,
      post.id,
      by,
      post.readers === "public" || fields.readers === "public",
    );
  }
}

export const publishBlogPost = defineAction({
  ...publisher,
  name: "blog.publish",
  input: written.extend({ publishAt: publishAtInput }),
  run: async ({ tx, actor, input }) => {
    const { post, created } = await writable(tx, actor, input.id, input.base);
    // It would change right away instead of at the time asked for.
    if (input.publishAt && post.state === "published") {
      throw new NotFound("That draft");
    }
    const fields = await savedFields(tx, post.id, input.fields);
    if (!(await mayWrite(tx, actor, { post, created }, fields, input))) {
      return { state: "newer" as const, id: post.id };
    }
    await checkReady(tx, post.id, fields);
    const at = await publishTime(tx, input.publishAt);
    await keepVersion(tx, actor, post, fields, input.saveId);
    const done = { id: post.id, logName: fields.title };
    if (post.state === "published") {
      await applyChanges(tx, post, fields, actor.memberId);
      return { ...done, state: "changed" as const };
    }
    await applyFields(tx, post, fields);
    if (at) {
      await tx
        .update(blogPosts)
        .set({
          ...noNote,
          state: "scheduled",
          publishAt: at,
          submittedAt: null,
        })
        .where(eq(blogPosts.id, post.id));
      await timePost(tx, post.id, at);
      return { ...done, logName: DRAFT, state: "scheduled" as const };
    }
    await timePost(tx, post.id, null);
    const { told } = await publishNow(tx, post.id, actor.memberId);
    return { ...done, state: "published" as const, told };
  },
  audit: (_input, post) =>
    post.state === "newer"
      ? null
      : entry(
          {
            changed: "Published changes to a blog post",
            scheduled: "Scheduled a blog post",
            published: "Published a blog post",
          }[post.state],
          post,
        ),
});

export const submitBlogPost = defineAction({
  ...anyMember,
  name: "blog.submit",
  input: written.extend({ publishAt: publishAtInput }),
  run: async ({ tx, actor, input }) => {
    const { post, created } = await writable(tx, actor, input.id, input.base);
    // Submitting is asking for your own post to be published.
    if (post.authorMemberId !== actor.memberId) throw new Forbidden();
    const fields = await savedFields(tx, post.id, input.fields);
    if (!(await mayWrite(tx, actor, { post, created }, fields, input))) {
      return { newer: true as const, id: post.id };
    }
    await checkReady(tx, post.id, fields);
    const at = await publishTime(tx, input.publishAt);
    // Asking for another time asks for the whole post to be approved again,
    // so it doesn't publish at the old one.
    const retimed =
      post.state === "scheduled" && at?.getTime() !== post.publishAt!.getTime();
    if (retimed) await timePost(tx, post.id, null);
    await saveFields(
      tx,
      actor,
      retimed ? { ...post, state: "submitted" } : post,
      fields,
      input.saveId,
    );
    const approved =
      post.state === "published" || (post.state === "scheduled" && !retimed);
    await tx
      .update(blogPosts)
      .set({
        ...noNote,
        ...(approved
          ? { pendingEdit: fields, pendingSubmittedAt: now() }
          : { state: "submitted", submittedAt: now(), publishAt: at }),
      })
      .where(eq(blogPosts.id, post.id));
    await tellPublishers(tx, actor, { id: post.id, title: fields.title });
    return { newer: false as const, id: post.id, logName: nameToLog(post) };
  },
  audit: (_input, post) =>
    post.newer ? null : entry("Submitted a blog post for approval", post),
});

async function tellPublishers(
  tx: Database,
  actor: Actor,
  post: { id: string; title: string },
) {
  const author = (await loadMemberNames(tx, [actor.memberId])).get(
    actor.memberId,
  )!;
  const publishers = await holdersOf(tx, "publish-blog-posts");
  publishers.delete(actor.memberId);
  await sendNotificationToMembers(
    tx,
    await withSwitchOn(tx, feature, [...publishers]),
    {
      key: `blog-submitted:${post.id}:${crypto.randomUUID()}`,
      category: "blog",
      kind: "blog-post-to-approve",
      icon: "newspaper",
      text: [
        { text: author.name, bold: true },
        { text: " submitted " },
        { text: post.title, bold: true },
        { text: " for approval." },
      ],
      href: `/blog/${post.id}`,
      email: { subject: `${post.title} is waiting for approval` },
    },
  );
}

/** The post, locked, when it or its changes wait for approval. */
async function waiting(tx: Database, actor: Actor, id: string) {
  const { post } = await readable(tx, actor, id);
  if (!isWaiting(post)) throw new NotFound("That waiting post");
  return post;
}

export const approveBlogPost = defineAction({
  ...publisher,
  name: "blog.approve",
  input: postId,
  run: async ({ tx, actor, input }) => {
    const post = await waiting(tx, actor, input.postId);
    if (post.state !== "submitted") {
      const changes = post.pendingEdit!;
      await applyChanges(tx, post, changes, actor.memberId);
      if (post.state === "published") {
        await tellAuthorPublished(tx, { ...post, title: changes.title });
      }
      return {
        id: post.id,
        // They're live now, unless the post is still to come.
        logName: nameToLog({ ...post, title: changes.title }),
        state: post.state === "published" ? "changed" : "scheduled",
        publishAt: post.publishAt,
      } as const;
    }
    const at = post.publishAt;
    if (at && at > now()) {
      await tx
        .update(blogPosts)
        .set({ state: "scheduled", submittedAt: null })
        .where(eq(blogPosts.id, post.id));
      await timePost(tx, post.id, at);
      return {
        id: post.id,
        logName: DRAFT,
        state: "scheduled",
        publishAt: at,
      } as const;
    }
    const { told } = await publishNow(tx, post.id, actor.memberId);
    return {
      id: post.id,
      logName: post.title,
      state: "published",
      publishAt: null,
      told,
    } as const;
  },
  audit: (_input, post) => entry("Approved a blog post", post),
});

export const sendBackBlogPost = defineAction({
  ...publisher,
  name: "blog.send-back",
  input: postId.extend({
    note: z
      .string()
      .trim()
      // Placeholder copy: the dialog's own message names the author.
      .min(1, "Write a note so the author knows what to change.")
      .max(NOTE_MAX),
  }),
  run: async ({ tx, actor, input }) => {
    const post = await waiting(tx, actor, input.postId);
    await tx
      .update(blogPosts)
      .set({
        ...(post.state === "submitted"
          ? { state: "draft", submittedAt: null }
          : { pendingSubmittedAt: null }),
        sentBackAt: now(),
        sentBackByMemberId: actor.memberId,
        sentBackNote: input.note,
      })
      .where(eq(blogPosts.id, post.id));
    const title = post.pendingEdit?.title ?? post.title;
    const by = (await loadMemberNames(tx, [actor.memberId])).get(
      actor.memberId,
    )!;
    await sendNotification(tx, {
      key: `blog-sent-back:${post.id}:${crypto.randomUUID()}`,
      memberId: post.authorMemberId,
      category: "blog",
      kind: "own-blog-post-sent-back",
      icon: "circle-alert",
      text: [
        { text: by.name, bold: true },
        { text: " sent back " },
        { text: title, bold: true },
        { text: `: "${input.note}"` },
      ],
      href: `/blog/${post.id}/edit`,
      email: { subject: `Your post was sent back: ${title}` },
    });
    return { id: post.id, logName: nameToLog(post) };
  },
  audit: (_input, post) => entry("Sent back a blog post", post),
});

export const unpublishBlogPost = defineAction({
  ...publisher,
  name: "blog.unpublish",
  input: postId,
  run: async ({ tx, actor, input }) => {
    const { post } = await readable(tx, actor, input.postId);
    if (post.state !== "published") throw new NotFound("That published post");
    const [author] = await tx
      .select({ deletedAt: members.deletedAt })
      .from(members)
      .where(eq(members.id, post.authorMemberId));
    // It would go back to the drafts of someone who has none.
    if (author!.deletedAt) throw new Forbidden();
    // Their latest changes are what they go on writing.
    const latest = await editableFields(tx, post);
    await tx
      .update(blogPosts)
      .set({
        state: "draft",
        publishedAt: null,
        editedAt: null,
        featuredAt: null,
        pendingEdit: null,
        pendingSubmittedAt: null,
      })
      .where(eq(blogPosts.id, post.id));
    await applyFields(tx, { ...post, state: "draft" }, latest);
    await tx
      .update(blogPosts)
      .set({ savedAt: now() })
      .where(eq(blogPosts.id, post.id));
    await publicChanged(tx, post.id, actor.memberId, post.readers === "public");
    return { id: post.id, logName: nameToLog(post) };
  },
  audit: (_input, post) => entry("Unpublished a blog post", post),
});

export const deleteBlogPost = defineAction({
  ...anyMember,
  name: "blog.delete",
  // `draft`: asked for as a draft, so a post published since is left alone.
  input: postId.extend({ draft: z.boolean().optional() }),
  run: async ({ tx, actor, input }) => {
    const { post, access } = await readable(tx, actor, input.postId);
    if (!canDeletePost(access, post)) throw new Forbidden();
    if (input.draft && post.state === "published") {
      throw new NotFound("That draft");
    }
    await removePost(tx, post, actor.memberId);
    return { id: post.id, logName: nameToLog(post) };
  },
  audit: (_input, post) => entry("Deleted a blog post", post),
});

export const featureBlogPost = defineAction({
  ...publisher,
  name: "blog.feature",
  input: postId.extend({ featured: z.boolean() }),
  run: async ({ tx, actor, input }) => {
    const { post } = await readable(tx, actor, input.postId);
    if (post.state !== "published") throw new NotFound("That published post");
    const changed = (post.featuredAt !== null) !== input.featured;
    if (changed && input.featured) {
      // One at a time: it takes the place of the one before.
      await tx
        .update(blogPosts)
        .set({ featuredAt: null })
        .where(isNotNull(blogPosts.featuredAt));
    }
    if (changed) {
      await tx
        .update(blogPosts)
        .set({ featuredAt: input.featured ? now() : null })
        .where(eq(blogPosts.id, post.id));
    }
    return { id: post.id, logName: nameToLog(post), changed };
  },
  audit: (input, post) =>
    post.changed
      ? entry(
          input.featured
            ? "Featured a blog post"
            : "Stopped featuring a blog post",
          post,
        )
      : null,
});

export const setBlogComments = defineAction({
  ...anyMember,
  name: "blog.set-comments",
  input: postId.extend({ off: z.boolean() }),
  run: async ({ tx, actor, input }) => {
    const { post, access } = await readable(tx, actor, input.postId);
    if (!canDeletePost(access, post)) throw new Forbidden();
    await tx
      .update(blogPosts)
      .set({ commentsOff: input.off })
      .where(eq(blogPosts.id, post.id));
    return { id: post.id, logName: nameToLog(post) };
  },
  audit: (input, post) =>
    entry(
      input.off
        ? "Turned off comments on a blog post"
        : "Turned on comments on a blog post",
      post,
    ),
});

export const restoreBlogVersion = defineAction({
  ...anyMember,
  name: "blog.restore-version",
  input: postId.extend({ versionId: z.uuid(), base: baseInput }),
  run: async ({ tx, actor, input }) => {
    // Read first: writing to a post that isn't there would make one.
    await readable(tx, actor, input.postId);
    const { post } = await writable(tx, actor, input.postId);
    const [version] = await tx
      .select()
      .from(blogPostVersions)
      .where(
        and(
          eq(blogPostVersions.id, input.versionId),
          eq(blogPostVersions.postId, post.id),
        ),
      );
    if (!version) throw new NotFound("That version");
    if (!(await isLatest(tx, post, input.base))) {
      return { newer: true as const, id: post.id };
    }
    // What the post has now, to go back to with Undo.
    const previousVersionId = await keepVersion(
      tx,
      actor,
      post,
      await editableFields(tx, post),
    );
    // An image deleted since the version was saved can't come back with it.
    const { coverFileId, sharingImageFileId } = version.fields;
    const usable = async (id: string | null, field: "cover" | "sharing") =>
      id &&
      (await savedFields(tx, post.id, {
        ...version.fields,
        coverFileId: field === "cover" ? id : null,
        sharingImageFileId: field === "sharing" ? id : null,
      }).then(
        () => id,
        (error) => {
          if (error instanceof InvalidInput) return null;
          throw error;
        },
      ));
    const fields = await savedFields(tx, post.id, {
      ...version.fields,
      coverFileId: await usable(coverFileId, "cover"),
      sharingImageFileId: await usable(sharingImageFileId, "sharing"),
    });
    const { versionId, savedAt } = await saveFields(tx, actor, post, fields);
    return {
      newer: false as const,
      id: post.id,
      logName: nameToLog(post),
      versionId,
      previousVersionId,
      savedAt,
    };
  },
  audit: (_input, post) =>
    post.newer ? null : entry("Restored a version of a blog post", post),
});

/** A published post the actor is reading. */
async function published(tx: Database, actor: Actor, id: string) {
  const read = await readable(tx, actor, id);
  if (read.post.state !== "published") throw new NotFound("That post");
  return read;
}

export const likeBlogPost = defineAction({
  ...anyMember,
  name: "blog.like",
  input: postId.extend({ liked: z.boolean() }),
  run: async ({ tx, actor, input }) => {
    const { post } = await published(tx, actor, input.postId);
    const like = { postId: post.id, memberId: actor.memberId };
    const changed = input.liked
      ? await tx
          .insert(blogLikes)
          .values(like)
          .onConflictDoNothing()
          .returning()
      : await tx
          .delete(blogLikes)
          .where(
            and(
              eq(blogLikes.postId, like.postId),
              eq(blogLikes.memberId, like.memberId),
            ),
          )
          .returning();
    return {
      id: post.id,
      logName: nameToLog(post),
      changed: changed.length > 0,
      likes: await tx.$count(blogLikes, eq(blogLikes.postId, post.id)),
    };
  },
  audit: (input, post) =>
    post.changed
      ? entry(input.liked ? "Liked a blog post" : "Unliked a blog post", post)
      : null,
});

/** A comment on a published post, with the post. */
async function readableComment(tx: Database, actor: Actor, id: string) {
  const [comment] = await tx
    .select()
    .from(blogComments)
    .where(eq(blogComments.id, id));
  if (!comment) throw new NotFound("That comment");
  return { comment, ...(await published(tx, actor, comment.postId)) };
}

export const likeBlogComment = defineAction({
  ...anyMember,
  name: "blog.like-comment",
  input: z.object({ commentId: z.uuid(), liked: z.boolean() }),
  run: async ({ tx, actor, input }) => {
    const { comment, post } = await readableComment(tx, actor, input.commentId);
    const changed = input.liked
      ? await tx
          .insert(blogCommentLikes)
          .values({ commentId: comment.id, memberId: actor.memberId })
          .onConflictDoNothing()
          .returning()
      : await tx
          .delete(blogCommentLikes)
          .where(
            and(
              eq(blogCommentLikes.commentId, comment.id),
              eq(blogCommentLikes.memberId, actor.memberId),
            ),
          )
          .returning();
    return {
      id: post.id,
      logName: nameToLog(post),
      changed: changed.length > 0,
      likes: await tx.$count(
        blogCommentLikes,
        eq(blogCommentLikes.commentId, comment.id),
      ),
    };
  },
  audit: (input, post) =>
    post.changed
      ? entry(
          input.liked
            ? "Liked a comment on a blog post"
            : "Unliked a comment on a blog post",
          post,
        )
      : null,
});

export const addBlogComment = defineAction({
  ...anyMember,
  name: "blog.add-comment",
  input: z.object({
    // The form's id: sending it twice makes one comment.
    id: z.uuid(),
    postId: z.uuid(),
    parentId: z.uuid().nullish(),
    text: z.string().trim().min(1).max(COMMENT_MAX),
  }),
  once: (input) => input,
  run: async ({ tx, actor, input }) => {
    const { post } = await published(tx, actor, input.postId);
    if (post.commentsOff) throw new Closed("That post's comments");
    let parentId: string | null = null;
    if (input.parentId) {
      const [parent] = await tx
        .select({ id: blogComments.id, parentId: blogComments.parentId })
        .from(blogComments)
        .where(
          and(
            eq(blogComments.id, input.parentId),
            eq(blogComments.postId, post.id),
          ),
        );
      if (!parent) throw new NotFound("That comment");
      // Replies are one level deep: one to a reply goes under its comment.
      parentId = parent.parentId ?? parent.id;
    }
    const added = await tx
      .insert(blogComments)
      .values({
        id: input.id,
        postId: post.id,
        parentId,
        authorMemberId: actor.memberId,
        text: input.text,
      })
      .onConflictDoNothing()
      .returning({ id: blogComments.id });
    return { id: post.id, logName: nameToLog(post), added: added.length > 0 };
  },
  audit: (_input, post) =>
    post.added ? entry("Commented on a blog post", post) : null,
});

export const deleteBlogComment = defineAction({
  ...anyMember,
  name: "blog.delete-comment",
  input: z.object({ commentId: z.uuid() }),
  run: async ({ tx, actor, input }) => {
    const { comment, post, access } = await readableComment(
      tx,
      actor,
      input.commentId,
    );
    if (
      comment.authorMemberId !== actor.memberId &&
      !canDeletePost(access, post)
    ) {
      throw new Forbidden();
    }
    // Its replies go with it.
    await tx.delete(blogComments).where(eq(blogComments.id, comment.id));
    return { id: post.id, logName: nameToLog(post) };
  },
  audit: (_input, post) => entry("Deleted a comment on a blog post", post),
});

export const viewBlogPost = defineAction({
  ...anyMember,
  name: "blog.view",
  input: postId,
  run: async ({ tx, actor, input }) => {
    const { post } = await published(tx, actor, input.postId);
    const first = await tx
      .insert(blogPostViews)
      .values({ postId: post.id, memberId: actor.memberId })
      .onConflictDoNothing()
      .returning({ postId: blogPostViews.postId });
    return { id: post.id, logName: nameToLog(post), first: first.length > 0 };
  },
  audit: (_input, post) =>
    post.first ? entry("Opened a blog post", post) : null,
});

const categoryName = z
  .string()
  .trim()
  .min(1, "Give the category a name.")
  .max(
    CATEGORY_NAME_MAX,
    `Keep it to ${CATEGORY_NAME_MAX} characters or fewer.`,
  );
const categoryId = z.object({ categoryId: z.uuid() });

const categoryEntry = (
  summary: string,
  category: { id: string; name: string },
) => ({
  summary,
  recordType: "blog_category",
  recordId: category.id,
  recordName: category.name,
});

/** Refuses a name another category has, whatever its letter case. */
async function checkName(tx: Database, name: string, except?: string) {
  const [taken] = await tx
    .select()
    .from(blogCategories)
    .where(sql`lower(${blogCategories.name}) = lower(${name})`);
  if (taken && taken.id !== except) {
    throw new InvalidInput(
      "name",
      `There's already a category called ${taken.name}.`,
    );
  }
}

async function category(tx: Database, id: string) {
  const [found] = await tx
    .select()
    .from(blogCategories)
    .where(eq(blogCategories.id, id))
    .for("update");
  if (!found) throw new NotFound("That category");
  return found;
}

/** Rebuilds the website's files when a public post is in this category. */
async function categoryChanged(tx: Database, id: string) {
  const [used] = await tx
    .select({ id: blogPosts.id })
    .from(blogPosts)
    .innerJoin(blogPostCategories, eq(blogPostCategories.postId, blogPosts.id))
    .where(
      and(
        eq(blogPostCategories.categoryId, id),
        eq(blogPosts.state, "published"),
        eq(blogPosts.readers, "public"),
      ),
    )
    .limit(1);
  if (used) await queueRebuild(tx);
}

export const addBlogCategory = defineAction({
  ...publisher,
  name: "blog.add-category",
  input: z.object({
    name: categoryName,
    /** Where one just deleted was, to put it back there. */
    sortOrder: z.int().min(0).max(1_000_000).optional(),
  }),
  run: async ({ tx, input }) => {
    await checkName(tx, input.name);
    const [last] = await tx
      .select({ sortOrder: blogCategories.sortOrder })
      .from(blogCategories)
      .orderBy(desc(blogCategories.sortOrder))
      .limit(1);
    const [added] = await tx
      .insert(blogCategories)
      .values({
        name: input.name,
        sortOrder: input.sortOrder ?? (last?.sortOrder ?? 0) + 1,
      })
      .returning();
    return added!;
  },
  audit: (_input, added) => categoryEntry("Added a blog category", added),
});

export const renameBlogCategory = defineAction({
  ...publisher,
  name: "blog.rename-category",
  input: categoryId.extend({ name: categoryName }),
  run: async ({ tx, input }) => {
    const found = await category(tx, input.categoryId);
    await checkName(tx, input.name, found.id);
    await tx
      .update(blogCategories)
      .set({ name: input.name })
      .where(eq(blogCategories.id, found.id));
    await categoryChanged(tx, found.id);
    return { id: found.id, name: input.name };
  },
  audit: (_input, renamed) => categoryEntry("Renamed a blog category", renamed),
});

export const moveBlogCategory = defineAction({
  ...publisher,
  name: "blog.move-category",
  input: categoryId.extend({ direction: z.enum(["up", "down"]) }),
  run: async ({ tx, input }) => {
    const found = await category(tx, input.categoryId);
    const up = input.direction === "up";
    const [beside] = await tx
      .select()
      .from(blogCategories)
      .where((up ? lt : gt)(blogCategories.sortOrder, found.sortOrder))
      .orderBy(up ? desc(blogCategories.sortOrder) : blogCategories.sortOrder)
      .limit(1);
    // Already at that end, moved there in another tab.
    if (!beside) return { ...found, moved: false };
    for (const [id, sortOrder] of [
      [found.id, beside.sortOrder],
      [beside.id, found.sortOrder],
    ] as const) {
      await tx
        .update(blogCategories)
        .set({ sortOrder })
        .where(eq(blogCategories.id, id));
    }
    return { ...found, moved: true };
  },
  audit: (_input, moved) =>
    moved.moved ? categoryEntry("Moved a blog category", moved) : null,
});

export const deleteBlogCategory = defineAction({
  ...publisher,
  name: "blog.delete-category",
  input: categoryId,
  run: async ({ tx, input }) => {
    const found = await category(tx, input.categoryId);
    await categoryChanged(tx, found.id);
    await tx.delete(blogCategories).where(eq(blogCategories.id, found.id));
    return found;
  },
  audit: (_input, gone) => categoryEntry("Deleted a blog category", gone),
});
