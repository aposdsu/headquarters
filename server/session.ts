import { getAuth } from "./auth.ts";

export type SignedInAccount = { id: string; email: string; name: string };

/**
 * Which account is signed in, from the request's cookies, or null. Within 5
 * minutes of the last check this reads the signed cookie and makes no
 * database query, so browsing doesn't keep Neon awake. Every action still checks permission itself.
 */
export async function getSignedInAccount(
  headers: Headers,
  auth: Pick<ReturnType<typeof getAuth>, "api"> = getAuth(),
): Promise<SignedInAccount | null> {
  const session = await auth.api.getSession({ headers });
  if (!session) return null;
  const { id, email, name } = session.user;
  return { id, email, name };
}

/**
 * The signed-in account, its session and whether it has two-step sign-in set
 * up, or null. The session may have been ended since the cookie was last
 * checked, so whoever grants access must also look its row up.
 */
export async function getSignedInTwoStep(
  headers: Headers,
  auth: Pick<ReturnType<typeof getAuth>, "api"> = getAuth(),
): Promise<{
  id: string;
  sessionId: string;
  twoFactorEnabled: boolean;
} | null> {
  const session = await auth.api.getSession({ headers });
  if (!session) return null;
  const { id, twoFactorEnabled } = session.user;
  return {
    id,
    sessionId: session.session.id,
    twoFactorEnabled: Boolean(twoFactorEnabled),
  };
}
