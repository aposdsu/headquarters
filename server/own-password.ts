import { and, eq } from "drizzle-orm";
import { createAuth } from "./auth.ts";
import type { Database } from "./db/index.ts";
import { signInMethods } from "./db/schema.ts";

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
