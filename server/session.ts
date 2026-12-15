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
