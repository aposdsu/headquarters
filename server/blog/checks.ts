import { and, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import {
  BODY_MAX,
  CATEGORIES_MAX,
  cleanTag,
  COVER_DESCRIPTION_MAX,
  EXCERPT_MAX,
  META_DESCRIPTION_MAX,
  plainText,
  READERS,
  SLUG,
  SLUG_MAX,
  slugFrom,
  TAG_MAX,
  TAGS_MAX,
  TITLE_MAX,
  type BlogFields,
} from "../../lib/blog.ts";
import { richTextFileIds, sanitizeRichText } from "../../lib/rich-text.ts";
import { InvalidInput } from "../actions/define.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { blogCategories, blogPosts, storedFiles } from "../db/schema.ts";
import { fromWallClock } from "../events.ts";
import { extensionFor } from "./public-files.ts";
import { inOrder, type BlogPost } from "./fields.ts";
import { POST_OWNER } from "./public-images.ts";

// A draft saves whatever has been written so far, so its input only has
// limits. What a post needs is asked when it's published or submitted.

export const fieldsInput = z.object({
  title: z.string().trim().max(TITLE_MAX),
  coverFileId: z.uuid().nullable(),
  coverDescription: z.string().trim().max(COVER_DESCRIPTION_MAX),
  categoryIds: z
    .array(z.uuid())
    .transform((ids) => [...new Set(ids)])
    .pipe(z.array(z.uuid()).max(CATEGORIES_MAX)),
  tags: z
    .array(z.string().max(200))
    .max(50)
    .transform((tags) => [...new Set(tags.map(cleanTag).filter(Boolean))])
    .pipe(z.array(z.string().max(TAG_MAX)).max(TAGS_MAX)),
  body: z.string().max(BODY_MAX).transform(sanitizeRichText),
  excerpt: z.string().trim().max(EXCERPT_MAX),
  readers: z.enum(READERS),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .max(SLUG_MAX)
    .nullable()
    .transform((s) => s || null),
  metaDescription: z
    .string()
    .trim()
    .max(META_DESCRIPTION_MAX)
    .nullable()
    .transform((s) => s || null),
  sharingImageFileId: z.uuid().nullable(),
}) satisfies z.ZodType<BlogFields, unknown>;

/** A wall-clock time in the chapter's time zone, or null for now. */
export const publishAtInput = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
  .nullish();

/** Of these files, the ones uploaded for this post that can still be shown. */
async function postImages(tx: Database, postId: string, ids: string[]) {
  if (!ids.length) return new Set<string>();
  const files = await tx
    .select({ id: storedFiles.id, contentType: storedFiles.contentType })
    .from(storedFiles)
    .where(
      and(
        inArray(storedFiles.id, ids),
        eq(storedFiles.kind, "blog-image"),
        eq(storedFiles.belongsToType, POST_OWNER),
        eq(storedFiles.belongsToId, postId),
        isNotNull(storedFiles.confirmedAt),
        isNull(storedFiles.deletedAt),
      ),
    );
  return new Set(
    files.filter((f) => extensionFor(f.contentType)).map((f) => f.id),
  );
}

export async function existingCategories(tx: Database, ids: string[]) {
  if (!ids.length) return [];
  const rows = await tx
    .select({ id: blogCategories.id })
    .from(blogCategories)
    .where(inArray(blogCategories.id, ids));
  return rows.map((r) => r.id);
}

/**
 * The fields as they're saved: only images uploaded for this post, and only
 * categories that still exist. An image in the words that's gone is left out,
 * so a draft with one can still save.
 */
export async function savedFields(
  tx: Database,
  postId: string,
  input: BlogFields,
): Promise<BlogFields> {
  const inBody = richTextFileIds(input.body);
  const chosen = [input.coverFileId, input.sharingImageFileId].filter(
    (id) => id !== null,
  );
  const usable = await postImages(tx, postId, [...inBody, ...chosen]);
  for (const field of ["coverFileId", "sharingImageFileId"] as const) {
    const id = input[field];
    // Placeholder copy, not yet worded by the designer.
    if (id && !usable.has(id)) {
      throw new InvalidInput(field, "Add the image again.");
    }
  }
  return inOrder({
    ...input,
    body: input.body.replace(
      /<img data-file-id="([0-9a-f-]{36})"[^>]*>/g,
      (tag, id: string) => (usable.has(id) ? tag : ""),
    ),
    categoryIds: await existingCategories(tx, input.categoryIds),
  });
}

/** Whether another published post has this address. */
export async function slugTaken(tx: Database, postId: string, slug: string) {
  return (
    (await tx.$count(
      blogPosts,
      and(
        eq(blogPosts.slug, slug),
        eq(blogPosts.state, "published"),
        ne(blogPosts.id, postId),
      ),
    )) > 0
  );
}

/** Refuses a post that isn't ready to publish, with every field's problem. */
export async function checkReady(
  tx: Database,
  postId: string,
  fields: BlogFields,
): Promise<void> {
  const errors: Record<string, string[]> = {};
  if (!fields.title) errors.title = ["Give the post a title."];
  if (fields.coverFileId && !fields.coverDescription) {
    errors.coverDescription = [
      "Describe the cover for members who use a screen reader.",
    ];
  }
  if (!fields.categoryIds.length && (await tx.$count(blogCategories)) > 0) {
    errors.categoryIds = ["Choose at least one category."];
  }
  if (!plainText(fields.body) && !fields.body.includes("<img ")) {
    errors.body = ["Write the post."];
  }
  if (fields.slug && !SLUG.test(fields.slug)) {
    errors.slug = ["Use letters, numbers and dashes."];
  } else if (fields.slug && (await slugTaken(tx, postId, fields.slug))) {
    // Placeholder copy, not yet worded by the designer.
    errors.slug = ["Another post has this address."];
  }
  const [first] = Object.entries(errors);
  if (first) throw new InvalidInput(first[0], first[1][0]!, errors);
}

/** The address a post gets when it publishes: its own, or one from its title nobody has. */
export async function freeSlug(tx: Database, post: BlogPost): Promise<string> {
  const base = post.slug ?? (slugFrom(post.title) || "post");
  if (!(await slugTaken(tx, post.id, base))) return base;
  for (let n = 2; ; n++) {
    const next = `${base.slice(0, SLUG_MAX - 5)}-${n}`;
    if (!(await slugTaken(tx, post.id, next))) return next;
  }
}

/** When a scheduled post publishes, checked: on a quarter hour that hasn't passed. */
export async function publishTime(
  tx: Database,
  wall: string | null | undefined,
): Promise<Date | null> {
  if (!wall) return null;
  const at = fromWallClock(wall, (await getChapterSettings(tx)).timeZone);
  // Placeholder copy, not yet worded by the designer.
  if (at.getUTCMinutes() % 15 !== 0) {
    throw new InvalidInput("publishAt", "Pick a time on the quarter hour.");
  }
  if (at <= now()) {
    throw new InvalidInput("publishAt", "Pick a time that hasn't passed.");
  }
  return at;
}
