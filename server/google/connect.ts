import { z } from "zod";
import {
  getChapterSettings,
  type ChapterSettings,
} from "../chapter-settings.ts";
import type { Database } from "../db/index.ts";
import { googleConsentOrigin, googleUrl } from "./urls.ts";
import type { GoogleAccount } from "./tokens.ts";
export { GOOGLE_PAGE } from "./warning.ts";

// Connecting one of HQ's own Google accounts: the internal project's sign-in.
// An admin signs in as the account on Google's screen; HQ
// checks who signed in, then keeps the account's refresh token
// (server/actions/google-connection.ts). Tokens never reach a log, an error
// or an address: nothing here puts Google's answers in a message.

const AUTH_URL = "/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const TIMEOUT_MS = 10_000;

type Env = Record<string, string | undefined>;

/**
 * Holds, for a minute, the address that signed in as the wrong account, so the
 * screen can name it without the address ever being in a URL (where it would
 * reach request logs and PostHog).
 */
export const WRONG_ACCOUNT_COOKIE = "hq-google-wrong-account";

/** Holds the sign-in's one-time value and account, so the way back can be checked. */
export const CONNECT_COOKIE = "hq-google-connect";

/** Where Google sends the admin back (and what the internal client lists as its redirect). */
export const CALLBACK_PATH = "/api/google/callback";

/** The account's role in HQ, as the Google connection screen names it. */
export const GOOGLE_ACCOUNTS: Record<
  GoogleAccount,
  {
    label: string;
    /** The permissions HQ asks this account for, plus who signed in. */
    scopes: string[];
  }
> = {
  sending: {
    label: "Sending account",
    scopes: [
      "https://www.googleapis.com/auth/gmail.send",
      "https://www.googleapis.com/auth/gmail.readonly",
    ],
  },
  calendar: {
    label: "Calendar account",
    scopes: [
      "https://www.googleapis.com/auth/calendar.app.created",
      "https://www.googleapis.com/auth/calendar.acls",
      // Reading calendars others share with the chapter.
      "https://www.googleapis.com/auth/calendar.events.readonly",
    ],
  },
  files: {
    label: "Files account",
    // Only files HQ made, and the folder picked for it.
    scopes: ["https://www.googleapis.com/auth/drive.file"],
  },
};

/** What HQ asks Google to tell it about who signed in. */
const IDENTITY_SCOPES = ["openid", "email"];
// Google also answers with these as "userinfo.email" and "userinfo.profile".
const IDENTITY =
  /^(openid|email|profile|https:\/\/www\.googleapis\.com\/auth\/userinfo\.\w+)$/;

/**
 * The address an account must be signed in as: the chapter's setting (the
 * address never comes from the code), or null before the
 * chapter has set it, when the account can't be connected.
 */
export async function expectedAddress(
  db: Database,
  account: GoogleAccount,
): Promise<string | null> {
  return addressIn(await getChapterSettings(db), account);
}

/** The chapter setting that holds each account's address. */
export const ADDRESS_SETTING = {
  sending: "sendingEmail",
  calendar: "calendarEmail",
  files: "filesEmail",
} as const satisfies Record<GoogleAccount, keyof ChapterSettings>;

export function addressIn(
  settings: Pick<ChapterSettings, (typeof ADDRESS_SETTING)[GoogleAccount]>,
  account: GoogleAccount,
): string | null {
  return settings[ADDRESS_SETTING[account]];
}

/** Whether two addresses are the same Google account: letter case doesn't matter. */
export const sameAddress = (a: string, b: string) =>
  a.toLowerCase() === b.toLowerCase();

/** Google's permission screen for `account`, asking for its permissions and a refresh token. */
export function consentUrl(
  {
    state,
    redirectUri,
    account,
    address,
  }: {
    state: string;
    redirectUri: string;
    account: GoogleAccount;
    address: string;
  },
  env: Env = process.env,
): string {
  const url = new URL(AUTH_URL, googleConsentOrigin(env));
  url.search = new URLSearchParams({
    client_id: env.GOOGLE_INTERNAL_CLIENT_ID ?? "",
    redirect_uri: redirectUri,
    response_type: "code",
    scope: [...IDENTITY_SCOPES, ...GOOGLE_ACCOUNTS[account].scopes].join(" "),
    // A refresh token every time, even if the account signed in before.
    access_type: "offline",
    prompt: "consent",
    // Google's screen starts on the account HQ expects.
    login_hint: address,
    state,
  }).toString();
  return url.toString();
}

export type ConnectResult =
  | {
      kind: "connected";
      email: string;
      refreshToken: string;
      scopes: string[];
    }
  | { kind: "wrong-account"; signedInAs: string }
  | { kind: "failed" };

export type ConnectDeps = {
  fetch?: typeof fetch;
  env?: Env;
};

const TokenAnswer = z.object({
  refresh_token: z.string().min(1).optional(),
  access_token: z.string().min(1).optional(),
  id_token: z.string().min(1),
  scope: z.string(),
});
const IdentityClaims = z.object({ email: z.email() });

/**
 * Trades Google's code for the account's tokens and checks who signed in. A
 * different account than `address` is refused, and the token Google just gave
 * for it is revoked, so HQ keeps nothing of it. Anything unexpected is
 * `failed`, with nothing to say why: Google's answers can quote an address.
 */
export async function finishConnect(
  {
    code,
    redirectUri,
    account,
    address,
  }: {
    code: string;
    redirectUri: string;
    account: GoogleAccount;
    address: string;
  },
  deps: ConnectDeps = {},
): Promise<ConnectResult> {
  const env = deps.env ?? process.env;
  const doFetch = deps.fetch ?? fetch;
  try {
    const response = await doFetch(googleUrl(TOKEN_URL, env), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: env.GOOGLE_INTERNAL_CLIENT_ID ?? "",
        client_secret: env.GOOGLE_INTERNAL_CLIENT_SECRET ?? "",
      }).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return { kind: "failed" };
    const tokens = TokenAnswer.parse(await response.json());
    const email = signedInEmail(tokens.id_token);
    if (!email) return { kind: "failed" };

    if (!sameAddress(email, address)) {
      await revoke(tokens.refresh_token ?? tokens.access_token, doFetch, env);
      return { kind: "wrong-account", signedInAs: email };
    }
    const scopes = tokens.scope.split(" ").filter(Boolean);
    const missing = GOOGLE_ACCOUNTS[account].scopes.some(
      (scope) => !scopes.includes(scope),
    );
    // Without a refresh token or every permission, the account would break
    // the first time HQ used it.
    if (!tokens.refresh_token || missing) {
      await revoke(tokens.refresh_token ?? tokens.access_token, doFetch, env);
      return { kind: "failed" };
    }
    return {
      kind: "connected",
      email,
      refreshToken: tokens.refresh_token,
      // What HQ can do as the account; who it signed in as isn't a permission.
      scopes: scopes.filter((scope) => !IDENTITY.test(scope)),
    };
  } catch {
    return { kind: "failed" };
  }
}

/**
 * The email in an id token Google just handed over in answer to our own
 * request over TLS. OpenID Connect lets the client trust it without checking
 * its signature, so it isn't checked here.
 */
function signedInEmail(idToken: string): string | null {
  try {
    const payload = idToken.split(".")[1];
    const claims = IdentityClaims.safeParse(
      JSON.parse(Buffer.from(payload, "base64url").toString("utf8")),
    );
    return claims.success ? claims.data.email : null;
  } catch {
    return null;
  }
}

/** Best effort: a token HQ won't keep shouldn't stay valid at Google. */
export async function revoke(
  token: string | undefined,
  doFetch: typeof fetch = fetch,
  env: Env = process.env,
): Promise<void> {
  if (!token) return;
  try {
    await doFetch(googleUrl(REVOKE_URL, env), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    // Nothing more HQ can do; the token was never saved.
  }
}
