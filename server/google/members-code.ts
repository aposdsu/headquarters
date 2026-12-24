import {
  authorizationCodeRequest,
  getOAuth2Tokens,
  type OAuth2Tokens,
} from "better-auth/oauth2";
import { z } from "zod";
import { outsideFetch } from "../mocks/outside.ts";
import { TOKEN_URL } from "./member-calendar.ts";
import { googleUrl } from "./urls.ts";

const TIMEOUT_MS = 10_000;

/** Google's own code for a refusal, such as invalid_grant. */
const Refusal = z.object({ error: z.string().regex(/^\w+$/) });

/**
 * Trades the code a member came back from Google with for their tokens. Better
 * Auth writes the request and reads the answer; HQ makes the call itself, so it
 * goes where every call to Google goes, and stops waiting in the end. It throws
 * for a refusal, which Better Auth turns into its own error.
 */
export async function tradeMembersCode({
  code,
  redirectURI,
  codeVerifier,
}: {
  code: string;
  redirectURI: string;
  codeVerifier?: string;
}): Promise<OAuth2Tokens> {
  const { body, headers } = await authorizationCodeRequest({
    code,
    redirectURI,
    codeVerifier,
    options: {
      clientId: process.env.GOOGLE_MEMBERS_CLIENT_ID ?? "",
      clientSecret: process.env.GOOGLE_MEMBERS_CLIENT_SECRET ?? "",
    },
    tokenEndpoint: TOKEN_URL,
  });
  const response = await outsideFetch(googleUrl(TOKEN_URL), {
    method: "POST",
    headers,
    body,
    // The secret goes to Google's own address and nowhere it might send us on to.
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    // Only the code: the description beside it can say anything.
    const refusal = Refusal.safeParse(
      await response.json().catch(() => undefined),
    );
    throw new Error(
      `Google answered ${response.status} (${refusal.data?.error ?? "no code"}).`,
    );
  }
  return getOAuth2Tokens(await response.json());
}
