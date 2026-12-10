import { eq } from "drizzle-orm";
import { getDb, type Database } from "../db/index.ts";
import { members } from "../db/schema.ts";
import { getSignedInAccount } from "../session.ts";
import type { Actor } from "./define.ts";

/**
 * The member an action runs for, from the request's session cookie, or null
 * when nobody is signed in or the account belongs to no member. Pages, Server
 * Actions and route handlers pass this straight to an action.
 */
export async function getActor(
  headers: Headers,
  db: Database = getDb(),
  account: (h: Headers) => Promise<{ id: string } | null> = getSignedInAccount,
): Promise<Actor | null> {
  const signedIn = await account(headers);
  if (!signedIn) return null;
  const [member] = await db
    .select({ id: members.id })
    .from(members)
    .where(eq(members.accountId, signedIn.id));
  return member ? { memberId: member.id } : null;
}
