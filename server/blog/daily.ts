import { and, eq, lt, sql } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import { blogPosts, blogPostVersions } from "../db/schema.ts";

const KEPT_MS = 90 * 24 * 60 * 60 * 1000;

/**
 * Deletes a published post's versions 90 days after it was published, or
 * after a later one was saved.
 */
export async function deleteOldVersions(db: Database): Promise<void> {
  const before = new Date(now().getTime() - KEPT_MS);
  await db.delete(blogPostVersions).where(
    and(
      lt(blogPostVersions.savedAt, before),
      sql`exists (${db
        .select({ one: sql`1` })
        .from(blogPosts)
        .where(
          and(
            eq(blogPosts.id, blogPostVersions.postId),
            eq(blogPosts.state, "published"),
            lt(blogPosts.publishedAt, before),
          ),
        )})`,
    ),
  );
}
