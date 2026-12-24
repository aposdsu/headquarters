import { reportSignedOut } from "./signed-out.ts";

// Helpers for the sign-in, forgot-password and reset-password screens, which
// run in the browser and talk to Better Auth's own endpoints, so its rate
// limits apply.

const ORIGIN = "https://hq.invalid";

/**
 * Change password's "Forgot password?" leaves the member's email here for the
 * forgot-password page to fill in, so it never goes in an address.
 */
export const FORGOT_EMAIL_KEY = "hq:forgot-password-email";

/**
 * The sign-in form leaves the email of an account an officer reset here for
 * the page that asks for a new password, so it never goes in an address.
 */
export const RESET_REQUIRED_EMAIL_KEY = "hq:reset-required-email";

/** What Better Auth answers for the old password of an account an officer reset. */
export const RESET_REQUIRED = "PASSWORD_RESET_REQUIRED";

/** What Better Auth answers for the right password of a member removed from the chapter. */
export const MEMBER_REMOVED = "MEMBER_REMOVED";

/** The answer once an address has been sent as many reset links as a day allows. */
export const TOO_MANY_TODAY = "TOO_MANY_TODAY";

/** What asking for a reset link, or a link to a new email, too often is told, on every screen that asks. */
export const tooManyResets = (code?: string) =>
  code === TOO_MANY_TODAY
    ? "Too many tries today. Try again tomorrow, or ask an officer for help."
    : "Too many tries. Wait 15 minutes and try again.";

/**
 * The page to open after signing in: `next` when it's a page on this site,
 * otherwise home. Sign-in links can be shared, so `next` never leaves HQ.
 */
export function localPath(next: string | null): string {
  if (!next || !next.startsWith("/") || next.includes("\\")) return "/";
  let url: URL;
  try {
    // Not URL.parse(), which iPhones before iOS 18 don't have.
    url = new URL(next, ORIGIN);
  } catch {
    return "/";
  }
  // Checked after parsing too: "/.//x" parses to "//x", another site's address.
  if (url.origin !== ORIGIN || url.pathname.startsWith("//")) return "/";
  return url.pathname + url.search;
}

/** An address as these screens show it: "j•••••@example.edu". */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  return `${email.slice(0, 1)}•••••${email.slice(at)}`;
}

/** A loose check before sending: Better Auth checks the address itself. */
export const looksLikeEmail = (email: string) =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

/** Where members' Better Auth answers. */
export const MEMBER_AUTH_PATH = "/api/auth";
/**
 * Where the system admins' own Better Auth answers, apart from members', with
 * its own cookies, named with this prefix.
 */
export const SYSTEM_AUTH_PATH = "/api/system-auth";
export const SYSTEM_COOKIE_PREFIX = "hq-system";

export type AuthAnswer =
  | { ok: true; data: unknown }
  | {
      ok: false;
      /** 0 when the request never got an answer. */
      status: number;
      code?: string;
    };

/** POSTs to one of Better Auth's endpoints from the browser. */
export async function postAuth(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
  base: string = MEMBER_AUTH_PATH,
): Promise<AuthAnswer> {
  try {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify(body),
      // engineering-principles.md › Failure in the UI.
      signal: AbortSignal.timeout(15_000),
    });
    const data: unknown = await res.json().catch(() => null);
    if (res.ok) return { ok: true, data };
    const code =
      data && typeof data === "object" && "code" in data
        ? String(data.code)
        : undefined;
    // Better Auth's answer when the session has ended; a wrong password or
    // code has its own.
    if (res.status === 401 && code === "UNAUTHORIZED") reportSignedOut();
    return { ok: false, status: res.status, code };
  } catch {
    return { ok: false, status: 0 };
  }
}
