// Google's addresses, swapped for the fake Google's in end-to-end tests. Only
// a server running test pages (APP_TEST_PAGES=1) reads GOOGLE_TEST_URL, and
// production refuses to start with it set (server/features/startup.ts).

import { mocksAreOn } from "../mocks/on.ts";

type Env = Record<string, string | undefined>;

function fakeGoogle(env: Env): string | null {
  return env.APP_TEST_PAGES === "1" && env.GOOGLE_TEST_URL
    ? env.GOOGLE_TEST_URL.replace(/\/$/, "")
    : null;
}

/** Whether this server talks to a fake Google, which has no limits to keep to. */
export const usesFakeGoogle = (env: Env = process.env) =>
  fakeGoogle(env) !== null;

/** `url` as given, or the same path and query on the fake Google in tests. */
export function googleUrl(url: string, env: Env = process.env): string {
  const fake = fakeGoogle(env);
  if (!fake) return url;
  const { pathname, search } = new URL(url);
  return `${fake}${pathname}${search}`;
}

/**
 * Stops a server running test pages from calling Google itself: what it does
 * is made up, and has to go to the fake one. Where mocks are on they answer
 * every call, and refuse what they have no mock for.
 */
export function refuseRealGoogle(url: string, env: Env = process.env): void {
  if (env.APP_TEST_PAGES !== "1" || mocksAreOn(env)) return;
  const fake = fakeGoogle(env);
  if (fake && url.startsWith(`${fake}/`)) return;
  throw new Error(
    `This server runs test pages, so it doesn't call ${new URL(url).host}. Point GOOGLE_TEST_URL at a fake Google, and make the address with googleUrl.`,
  );
}

/** Whether HQ's own mocks play Google's part, and not Google or the fake one. */
export const mocksPlayGoogle = (env: Env = process.env) =>
  mocksAreOn(env) && !fakeGoogle(env);

/** The mock's own consent page. */
const MOCK_CONSENT = "/test/mocks/google";

/**
 * Google's permission screen, which the browser opens: Google's, the fake's, or
 * where mocks are on a page of HQ's own.
 */
export function googleConsentUrl(env: Env = process.env): string {
  return mocksPlayGoogle(env)
    ? new URL(MOCK_CONSENT, env.BETTER_AUTH_URL).href
    : `${googleConsentOrigin(env)}/o/oauth2/v2/auth`;
}

/** Where that screen is, for the content security policy: Google, or the fake. */
export function googleConsentOrigin(env: Env = process.env): string {
  return fakeGoogle(env) ?? "https://accounts.google.com";
}

/** Where the browser sends a file it uploads to Drive: Google, or the fake. */
export function googleUploads(env: Env = process.env): string {
  return googleUrl("https://www.googleapis.com/upload/drive/", env);
}

/** Where Google's browser scripts for the file picker and its sign-in load from. */
export function googleScriptOrigins(env: Env = process.env): string {
  const fake = fakeGoogle(env);
  return fake
    ? new URL(fake).origin
    : "https://apis.google.com https://accounts.google.com https://www.gstatic.com";
}

/**
 * The frames the file picker opens and the file preview shows (Google's
 * viewer for Drive files and PDFs): Google's, or the fake Google's.
 */
export function googleFrameOrigins(env: Env = process.env): string {
  const fake = fakeGoogle(env);
  return fake
    ? new URL(fake).origin
    : "https://docs.google.com https://drive.google.com https://accounts.google.com";
}
