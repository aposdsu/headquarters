import { and, eq } from "drizzle-orm";
import type { Database } from "./db/index.ts";
import { accounts, members, signInMethods } from "./db/schema.ts";

export type AccountSettings = {
  /** The sign-in email. */
  email: string;
  /** When the password last changed, or null while it's the one set on joining. */
  passwordChangedAt: Date | null;
  /** Whether they have a password, so Google isn't their only way in. */
  hasPassword: boolean;
};

/**
 * What Settings › Account shows a member. Better Auth touches the password row only to change it, so a
 * row updated after it was made means a changed password.
 */
export async function getAccountSettings(
  db: Database,
  memberId: string,
): Promise<AccountSettings | null> {
  const [row] = await db
    .select({
      email: accounts.email,
      createdAt: signInMethods.createdAt,
      updatedAt: signInMethods.updatedAt,
      password: signInMethods.password,
    })
    .from(members)
    .innerJoin(accounts, eq(accounts.id, members.accountId))
    .leftJoin(
      signInMethods,
      and(
        eq(signInMethods.userId, accounts.id),
        eq(signInMethods.providerId, "credential"),
      ),
    )
    .where(eq(members.id, memberId));
  if (!row) return null;
  const changed =
    row.createdAt &&
    row.updatedAt &&
    row.updatedAt.getTime() - row.createdAt.getTime() > 1000;
  return {
    email: row.email,
    passwordChangedAt: changed ? row.updatedAt : null,
    hasPassword: Boolean(row.password),
  };
}
