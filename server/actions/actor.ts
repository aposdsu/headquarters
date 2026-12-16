import { and, eq, isNull } from "drizzle-orm";
import { getDb, type Database } from "../db/index.ts";
import { members } from "../db/schema.ts";
import { getSignedInTwoStep } from "../session.ts";
import { mustSetUpTwoStep } from "../two-step.ts";
import type { Actor } from "./define.ts";

/**
 * The member an action runs for, from the request's session cookie, or null
 * when nobody is signed in, the account belongs to no member or one removed
 * from the chapter, or it must set up two-step sign-in before it can do
 * anything. Removal counts at once, before a cached session cookie runs out.
 * Pages, Server Actions and route handlers pass this straight to an action.
 */
export async function getActor(
  headers: Headers,
  db: Database = getDb(),
  account: (h: Headers) => Promise<{
    id: string;
    twoFactorEnabled?: boolean;
  } | null> = getSignedInTwoStep,
): Promise<Actor | null> {
  const signedIn = await account(headers);
  if (!signedIn || (await mustSetUpTwoStep(db, signedIn))) return null;
  const [member] = await db
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.accountId, signedIn.id), isNull(members.removedAt)));
  return member ? { memberId: member.id } : null;
}
