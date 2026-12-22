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

/** The signed-in account and whether it has two-step sign-in set up, or null. */
export async function getSignedInTwoStep(
  headers: Headers,
  auth: Pick<ReturnType<typeof getAuth>, "api"> = getAuth(),
  /** Asks the database even when the cookie was checked in the last 5 minutes. */
  live = false,
): Promise<{ id: string; twoFactorEnabled: boolean } | null> {
  const session = await auth.api.getSession({
    headers,
    query: { disableCookieCache: live },
  });
  if (!session) return null;
  const { id, twoFactorEnabled } = session.user;
  return { id, twoFactorEnabled: Boolean(twoFactorEnabled) };
}

/**
 * The same, always from the database: for something that outlasts the session,
 * which a device signed out in the last 5 minutes mustn't still be able to do.
 */
export const getLiveSession = (
  headers: Headers,
  auth?: Pick<ReturnType<typeof getAuth>, "api">,
) => getSignedInTwoStep(headers, auth, true);
