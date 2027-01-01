import {
  authorizationCodeRequest,
  getOAuth2Tokens,
  type OAuth2Tokens,
} from "better-auth/oauth2";
import { z } from "zod";
import { TOKEN_URL } from "./member-calendar.ts";
import { googleFetch } from "./client.ts";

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
  const response = await googleFetch({
    url: TOKEN_URL,
    method: "POST",
    headers,
    body,
    // The secret goes to Google's own address and nowhere it might send us on to.
    redirect: "manual",
  });
  if (!response.ok) {
    // Only the code: the description beside it can say anything.
    const refusal = Refusal.safeParse(response.json);
    throw new Error(
      `Google answered ${response.status} (${refusal.data?.error ?? "no code"}).`,
    );
  }
  return getOAuth2Tokens(
    z.record(z.string(), z.unknown()).parse(response.json),
  );
}
