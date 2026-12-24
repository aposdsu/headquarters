import { z } from "zod";
import { outsideFetch } from "../mocks/outside.ts";
import {
  accountValue,
  GOOGLE_ACCOUNTS,
  sameAddress,
  type GoogleAccount,
} from "./accounts.ts";
import { googleConsentUrl, googleUrl } from "./urls.ts";

// Approving HQ's use of one of its own Google accounts, once, on Google's page.
// Commands do it on a computer (scripts/google-account.ts and
// scripts/invitation-limit.ts), and no part of the app can. Nothing here puts a
// token or Google's answers in a message.

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const TIMEOUT_MS = 10_000;

/**
 * Where Google sends the browser back: the command, on the computer it runs on.
 * The client in the internal project has to list it, exactly.
 */
export const RETURN_ADDRESS = "http://127.0.0.1:4180/approved";

type Env = Record<string, string | undefined>;

type Wanted = {
  account: GoogleAccount;
  /** Who has to approve. */
  address: string;
  clientId: string;
  /** An hour's access with these permissions alone, not all of them for good. */
  onlyNow?: string[];
};

/** Google's page for approving `account`. */
export function approvalUrl(
  { account, address, clientId, onlyNow, state }: Wanted & { state: string },
  env: Env = process.env,
): string {
  const url = new URL(googleConsentUrl(env));
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: RETURN_ADDRESS,
    response_type: "code",
    // Who signed in, and what HQ needs.
    scope: [
      "openid",
      "email",
      ...(onlyNow ?? GOOGLE_ACCOUNTS[account].scopes),
    ].join(" "),
    access_type: onlyNow ? "online" : "offline",
    // Lasting access every time, even if the account approved before.
    prompt: "consent",
    // Google's page starts on the right account.
    login_hint: address,
    state,
  }).toString();
  return url.toString();
}

export type Approved = {
  kind: "approved";
  /** The account's environment variable. */
  setting: string;
  /** What to save in it. Not given with an hour's access. */
  value?: string;
  /** Works for an hour. */
  accessToken: string;
  /** Everything Google granted. */
  scopes: string[];
};
export type NotApproved =
  | { kind: "wrong-account"; signedInAs: string }
  /** The permissions whose boxes were left unticked. */
  | { kind: "missing-permission"; missing: string[] }
  /** Google doesn't take the client's ID or secret. */
  | { kind: "client-refused" }
  | { kind: "failed" };

const Tokens = z.object({
  refresh_token: z.string().min(1).optional(),
  access_token: z.string().min(1),
  id_token: z.string().min(1),
  scope: z.string(),
});
const Refusal = z.object({ error: z.string() });
const CLIENT_REFUSED = [
  "invalid_client",
  "unauthorized_client",
  "deleted_client",
];

/**
 * Trades Google's code for access and checks who approved, and what.
 * Access it doesn't keep is left alone, never given back: Google ends
 * everything an account gave HQ at once, so that would stop one that works.
 */
export async function finishApproval(
  {
    account,
    address,
    onlyNow,
    code,
    clientId,
    clientSecret,
  }: Wanted & { code: string; clientSecret: string },
  {
    fetch: doFetch = outsideFetch,
    env = process.env,
  }: { fetch?: typeof fetch; env?: Env } = {},
): Promise<Approved | NotApproved> {
  try {
    const response = await doFetch(googleUrl(TOKEN_URL, env), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: RETURN_ADDRESS,
        client_id: clientId,
        client_secret: clientSecret,
      }).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const answer: unknown = await response.json();
    if (!response.ok) {
      const refusal = Refusal.safeParse(answer).data?.error ?? "";
      return {
        kind: CLIENT_REFUSED.includes(refusal) ? "client-refused" : "failed",
      };
    }
    const tokens = Tokens.parse(answer);
    const email = signedInEmail(tokens.id_token);
    if (!sameAddress(email, address)) {
      return { kind: "wrong-account", signedInAs: email };
    }
    const given = tokens.scope.split(" ");
    const missing = (onlyNow ?? GOOGLE_ACCOUNTS[account].scopes).filter(
      (scope) => !given.includes(scope),
    );
    if (missing.length > 0) return { kind: "missing-permission", missing };
    const lasting = tokens.refresh_token;
    if (!onlyNow && !lasting) return { kind: "failed" };
    return {
      kind: "approved",
      setting: GOOGLE_ACCOUNTS[account].setting,
      ...(!onlyNow && lasting && { value: accountValue(email, lasting) }),
      accessToken: tokens.access_token,
      scopes: given,
    };
  } catch {
    // Google's answers can quote an address or a token.
    return { kind: "failed" };
  }
}

/**
 * The email in an id token that Google just handed over in answer to our own
 * request over TLS. OpenID Connect lets the client trust it without checking
 * its signature, so it isn't checked here.
 */
function signedInEmail(idToken: string): string {
  const payload = idToken.split(".")[1] ?? "";
  return z
    .object({ email: z.email() })
    .parse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")))
    .email;
}

// What each box on Google's page lets HQ do, by the end of the permission's name.
const LETS_HQ: Record<string, string> = {
  "gmail.send": "send email",
  "gmail.readonly": "read bounces",
  "calendar.app.created": "make and change the chapter's calendars",
  "calendar.acls": "share the calendars",
  "calendar.events.readonly": "read calendars shared with the chapter",
  "drive.file": "upload files",
};

/** What these permissions let HQ do: "send email and read bounces". */
export const letsHQ = (scopes: readonly string[]): string =>
  new Intl.ListFormat("en-US").format(
    scopes.map(
      (scope) => LETS_HQ[scope.slice(scope.lastIndexOf("/") + 1)] ?? scope,
    ),
  );
