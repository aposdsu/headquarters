import { and, eq } from "drizzle-orm";
import { queueRebuild } from "../../blog/rebuild.ts";
import type { Database } from "../../db/index.ts";
import { accounts, blogPosts, members } from "../../db/schema.ts";
import { memberName, memberNameColumns } from "../../members/name.ts";

/**
 * What keeps a copy of the name the app shows for a member: their sign-in account,
 * and the blog's public files while they have a public post. Everything else
 * reads it from the member. What was already sent keeps the name of the time.
 */
export async function followNewName(tx: Database, memberId: string) {
  const [member] = await tx
    .select({ ...memberNameColumns, accountId: members.accountId })
    .from(members)
    .where(eq(members.id, memberId));
  if (member?.accountId) {
    await tx
      .update(accounts)
      .set({ name: memberName(member) })
      .where(eq(accounts.id, member.accountId));
  }
  const isPublic = and(
    eq(blogPosts.authorMemberId, memberId),
    eq(blogPosts.state, "published"),
    eq(blogPosts.readers, "public"),
  );
  if (await tx.$count(blogPosts, isPublic)) await queueRebuild(tx);
}
