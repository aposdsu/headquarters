import { eq } from "drizzle-orm";
import * as s from "../../server/db/schema.ts";

// HQ sends notices by email and push only to someone who has accepted their
// invitation, which is when their member gets an account.

/** Gives the member an account, as accepting their invitation does. */
export async function acceptInvitation<T extends object>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  member: T,
): Promise<T> {
  const { id: memberId } = member as { id: string };
  const id = `account-${memberId}`;
  await db.insert(s.accounts).values({
    id,
    name: "Test Member",
    email: `${memberId}@accounts.example.test`,
  });
  await db
    .update(s.members)
    .set({ accountId: id })
    .where(eq(s.members.id, memberId));
  return { ...member, accountId: id };
}
