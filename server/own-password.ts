import { and, eq } from "drizzle-orm";
import { createAuth } from "./auth.ts";
import type { Database } from "./db/index.ts";
import { signInMethods } from "./db/schema.ts";
import { giveTryBack, takeTry } from "./rate-limit.ts";
import { ownPassword } from "./sign-in-limits.ts";

/** Whether this is the password an account signs in with. */
export async function isOwnPassword(
  db: Database,
  accountId: string,
  typed: string,
): Promise<boolean> {
  const [credential] = await db
    .select({ hash: signInMethods.password })
    .from(signInMethods)
    .where(
      and(
        eq(signInMethods.userId, accountId),
        eq(signInMethods.providerId, "credential"),
      ),
    );
  if (!credential?.hash) return false;
  const { password } = await createAuth(db).$context;
  return password.verify({ hash: credential.hash, password: typed });
}

/**
 * The same, with the limit on wrong passwords every screen asking shares. It's
 * counted before the password is checked, and given back when it was right.
 */
export async function tryOwnPassword(
  db: Database,
  accountId: string,
  typed: string,
): Promise<"right" | "wrong" | "too-many"> {
  const limit = ownPassword(accountId);
  if (!(await takeTry(db, limit.key, limit))) return "too-many";
  if (!(await isOwnPassword(db, accountId, typed))) return "wrong";
  await giveTryBack(db, limit.key);
  return "right";
}
