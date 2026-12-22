import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { withFigures } from "../../lib/rich-text.ts";
import { excerptOf, metaDescriptionOf, readMinutes } from "../../lib/blog.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  blogCategories,
  blogPostCategories,
  blogPosts,
  members,
  storedFiles,
} from "../db/schema.ts";
import { appUrl } from "../jobs/qstash.ts";
import { queueSideEffect, type Handler } from "../jobs/outbox.ts";
import { memberName, memberNameColumns } from "../members/name.ts";
import { putObject } from "../storage/client.ts";
import {
  buildFeed,
  FEED_KEY,
  POST_LIST_KEY,
  publicImagePath,
  type PublicPost,
} from "./public-files.ts";

// The RSS feed and the list of public posts that the chapter's website reads,
// written to storage whenever a public post changes, so a visit to the
// website never reads the database.

export const REBUILD_KIND = "blog-rebuild";

/** Shown wherever the author's name goes once their account is deleted. */
export const FORMER_MEMBER = "Former member";

/** Every change queues its own rebuild: a key used once is never queued again. */
export const queueRebuild = (tx: Database) =>
  queueSideEffect(tx, {
    key: `${REBUILD_KIND}:${randomUUID()}`,
    kind: REBUILD_KIND,
    payload: {},
  });

/** Where the chapter's website shows a post, before its slug. */
export const websiteBlog = (domain: string | null) =>
  domain ? `https://${domain}/blog/` : "/blog/";

async function publicPosts(db: Database): Promise<PublicPost[]> {
  const rows = await db
    .select({
      post: blogPosts,
      author: { ...memberNameColumns, deletedAt: members.deletedAt },
    })
    .from(blogPosts)
    .innerJoin(members, eq(members.id, blogPosts.authorMemberId))
    .where(
      and(eq(blogPosts.state, "published"), eq(blogPosts.readers, "public")),
    )
    .orderBy(desc(blogPosts.publishedAt), desc(blogPosts.id));
  if (!rows.length) return [];
  const categories = await db
    .select({ postId: blogPostCategories.postId, name: blogCategories.name })
    .from(blogPostCategories)
    .innerJoin(
      blogCategories,
      eq(blogCategories.id, blogPostCategories.categoryId),
    )
    .where(
      inArray(
        blogPostCategories.postId,
        rows.map((r) => r.post.id),
      ),
    )
    .orderBy(asc(blogCategories.sortOrder), asc(blogCategories.name));
  const website = websiteBlog((await getChapterSettings(db)).workspaceDomain);
  return rows.map(({ post, author }) => {
    const links = new Map(
      Object.entries(post.publicImages).map(([id, name]) => [
        id,
        appUrl(publicImagePath(name)),
      ]),
    );
    const linkOf = (id: string | null) => (id && links.get(id)) || null;
    const coverImage = linkOf(post.coverFileId);
    return {
      id: post.id,
      title: post.title,
      slug: post.slug!,
      link: `${website}${post.slug}`,
      excerpt: excerptOf(post),
      body: withFigures(post.body, links),
      coverImage,
      coverAlt: coverImage ? post.coverDescription : "",
      categories: categories
        .filter((c) => c.postId === post.id)
        .map((c) => c.name),
      tags: post.tags,
      author: author.deletedAt ? FORMER_MEMBER : memberName(author),
      date: post.publishedAt!.toISOString(),
      editedDate: post.editedAt?.toISOString() ?? null,
      readTime: readMinutes(post.body),
      metaDescription: metaDescriptionOf(post),
      socialImage: linkOf(post.sharingImageFileId) ?? coverImage,
    };
  });
}

/** Writes one of the two files over the last one, and its record's size and time. */
async function write(
  tx: Database,
  key: string,
  belongsToId: "feed" | "post-list",
  contentType: string,
  text: string,
): Promise<void> {
  const bytes = new TextEncoder().encode(text);
  const { bucket } = await putObject(key, bytes, contentType);
  const latest = { bucket, size: bytes.length, confirmedAt: now() };
  await tx
    .insert(storedFiles)
    .values({
      ...latest,
      key,
      kind: "blog-public",
      contentType,
      belongsToType: "blog",
      belongsToId,
    })
    .onConflictDoUpdate({ target: storedFiles.key, set: latest });
}

/** Writes both files from the posts that are public now. */
export async function rebuildPublicFiles(db: Database): Promise<void> {
  await db.transaction(async (tx) => {
    // One rebuild at a time, each reading after the last has finished, so an
    // older one can never write over a newer one's files.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${REBUILD_KIND}))`,
    );
    const posts = await publicPosts(tx);
    const settings = await getChapterSettings(tx);
    await write(
      tx,
      FEED_KEY,
      "feed",
      "application/rss+xml; charset=utf-8",
      buildFeed(
        {
          title: settings.name,
          link: new URL(
            websiteBlog(settings.workspaceDomain),
            appUrl("/"),
          ).toString(),
          self: appUrl(`/${FEED_KEY}`),
        },
        posts,
      ),
    );
    await write(
      tx,
      POST_LIST_KEY,
      "post-list",
      "application/json; charset=utf-8",
      JSON.stringify(posts),
    );
  });
}

export const rebuild: Handler = ({ db }) => rebuildPublicFiles(db);
