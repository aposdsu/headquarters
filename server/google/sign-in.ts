import { and, eq } from "drizzle-orm";
import { APIError, getOAuthState } from "better-auth/api";
import { z } from "zod";
import type { Database } from "../db/index.ts";
import { accounts, members, signInMethods } from "../db/schema.ts";
import { forcedSwitch, switchState } from "../features/check.ts";
import { googleUrl } from "./urls.ts";
import { EmailVerified } from "./verified.ts";
import { outsideFetch } from "../mocks/outside.ts";

// Signing in with Google: a member connects their own Google account from
// Settings, and Google then signs them in. It goes through the external
// "members" project with Better Auth, which keeps the tokens encrypted
// (server/auth.ts). It never creates an account, and a connected Google
// account always uses the member's sign-in email.

/** Better Auth's provider id for the connection, and the `account` rows' provider_id. */
export const SIGN_IN_PROVIDER = "google";

/** Everything HQ asks Google for: who the person is, and nothing else. */
export const SIGN_IN_SCOPES = ["openid", "email", "profile"];

/** Google's published address for it, in its OpenID configuration. */
export const USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";
const TIMEOUT_MS = 5_000;

/** Better Auth's error code for a Google account with another address. */
export const WRONG_ADDRESS = "email_does_not_match";

const UserInfo = z.object({
  sub: z.string().min(1),
  email: z.string().min(1),
  email_verified: EmailVerified,
  name: z.string().optional(),
  picture: z.string().optional(),
});

/**
 * Who Google says the signed-in person is. The connection is kept under
 * Google's own id for the person (`sub`), which never changes, and refused
 * unless Google vouches for the address.
 *
 * When this is a member connecting Google (not signing in), the address must
 * be their sign-in email: the member goes back to where they came from, told
 * which address Google gave.
 */
export async function googleSignInUser(
  accessToken: string,
  deps: { fetch?: typeof fetch; env?: Record<string, string | undefined> } = {},
) {
  const response = await (deps.fetch ?? outsideFetch)(
    googleUrl(USERINFO_URL, deps.env ?? process.env),
    {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
  );
  if (!response.ok) return null;
  const info = UserInfo.safeParse(await response.json());
  if (!info.success) return null;
  const { sub, email, name, picture } = info.data;

  const state = await getOAuthState();
  if (state?.link && state.link.email.toLowerCase() !== email.toLowerCase()) {
    // Back to the page the member started from (always a path on HQ), told
    // which address Google gave.
    const back = new URL(state.errorURL ?? "/", "http://hq.invalid");
    back.searchParams.set("error", WRONG_ADDRESS);
    back.searchParams.set("google", email);
    throw new APIError("FOUND", undefined, {
      Location: `${back.pathname}${back.search}`,
    });
  }
  return {
    id: sub,
    sub,
    email,
    emailVerified: true,
    name: name ?? email,
    image: picture,
  };
}

/**
 * Whether the sign-in endpoints answer at all: false only while the switch is
 * off. Connecting is also checked per member where it starts (server/auth.ts),
 * so a switch on for some people still only lets those people connect.
 */
export async function signInAvailable(db: Database): Promise<boolean> {
  const forced = forcedSwitch("google-sign-in");
  if (forced !== null) return forced;
  return (await switchState(db, "google-sign-in")) !== "off";
}

/**
 * Deletes an account's Google sign-in connection and the tokens kept with it,
 * and says whether there was one. A Google Calendar connection is separate.
 */
export async function endGoogleSignIn(
  tx: Database,
  accountId: string,
): Promise<boolean> {
  const ended = await tx
    .delete(signInMethods)
    .where(
      and(
        eq(signInMethods.userId, accountId),
        eq(signInMethods.providerId, SIGN_IN_PROVIDER),
      ),
    )
    .returning({ id: signInMethods.id });
  return ended.length > 0;
}

export type GoogleSignIn = {
  /** The address Google signs in as, always the member's sign-in email. */
  email: string;
  connectedAt: Date;
};

/** The member's Google sign-in connection, or null. Calls nothing outside HQ. */
export async function getGoogleSignIn(
  db: Database,
  memberId: string,
): Promise<GoogleSignIn | null> {
  const [row] = await db
    .select({ email: accounts.email, connectedAt: signInMethods.createdAt })
    .from(signInMethods)
    .innerJoin(members, eq(members.accountId, signInMethods.userId))
    .innerJoin(accounts, eq(accounts.id, members.accountId))
    .where(
      and(
        eq(members.id, memberId),
        eq(signInMethods.providerId, SIGN_IN_PROVIDER),
      ),
    );
  return row ?? null;
}
