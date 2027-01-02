import { UUID_SOURCE } from "../../lib/uuid.ts";
import { eq } from "drizzle-orm";
import { richTextFileIds } from "../../lib/rich-text.ts";
import type { BlogFields } from "../../lib/blog.ts";
import type { Database } from "../db/index.ts";
import { blogPostCategories, type blogPosts } from "../db/schema.ts";

export type BlogPost = typeof blogPosts.$inferSelect;

/** The same fields, in one order, so two sets can be compared as text. */
export const inOrder = (f: BlogFields): BlogFields => ({
  title: f.title,
  coverFileId: f.coverFileId,
  coverDescription: f.coverDescription,
  categoryIds: [...f.categoryIds].sort(),
  tags: f.tags,
  body: f.body,
  excerpt: f.excerpt,
  readers: f.readers,
  slug: f.slug,
  metaDescription: f.metaDescription,
  sharingImageFileId: f.sharingImageFileId,
});

export const sameFields = (a: BlogFields, b: BlogFields) =>
  JSON.stringify(inOrder(a)) === JSON.stringify(inOrder(b));

/** The post's own fields: what's live, for a published one. */
export async function liveFields(
  db: Database,
  post: BlogPost,
): Promise<BlogFields> {
  const categories = await db
    .select({ id: blogPostCategories.categoryId })
    .from(blogPostCategories)
    .where(eq(blogPostCategories.postId, post.id));
  return inOrder({ ...post, categoryIds: categories.map((c) => c.id) });
}

/** What the editor opens with: the changes that aren't live yet, if any. */
export const editableFields = async (db: Database, post: BlogPost) =>
  post.pendingEdit ? inOrder(post.pendingEdit) : await liveFields(db, post);

/** The words without the images that `keep` refuses. */
export const keepImages = (body: string, keep: (id: string) => boolean) =>
  body.replace(
    new RegExp(`<img data-file-id="(${UUID_SOURCE})"[^>]*>`, "g"),
    (tag, id: string) => (keep(id) ? tag : ""),
  );

/** Every stored image the fields show. */
export const imageIds = (
  f: Pick<BlogFields, "body" | "coverFileId" | "sharingImageFileId">,
): string[] => [
  ...new Set(
    [f.coverFileId, f.sharingImageFileId, ...richTextFileIds(f.body)].filter(
      (id): id is string => id !== null,
    ),
  ),
];
