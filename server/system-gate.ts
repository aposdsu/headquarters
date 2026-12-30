import { getSessionCookie } from "better-auth/cookies";
import { getAuth } from "./auth.ts";
import { getDb } from "./db/index.ts";
import { SYSTEM_COOKIE_PREFIX } from "../lib/sign-in.ts";
import { systemAdminVisit } from "./system-admin.ts";

const isSystemPage = (pathname: string) =>
  (pathname === "/system" || pathname.startsWith("/system/")) &&
  pathname !== "/system/sign-in" &&
  pathname !== "/system/forgot-password" &&
  pathname !== "/system/reset-password" &&
  !pathname.startsWith("/system/set-up/") &&
  !pathname.startsWith("/system/new-email/");

/**
 * Decides in the proxy, before a page renders, where a request for the
 * system admin's pages goes: with neither login's session cookie, to the
 * system admins' sign-in; for a member, admins included, a real 404, since once a page starts
 * rendering Next has already sent 200. The pages' layout checks again.
 */
export async function systemGate(
  pathname: string,
  headers: Headers,
): Promise<"pass" | "sign-in" | "not-found"> {
  if (!isSystemPage(pathname)) return "pass";
  const systemCookie = getSessionCookie(headers, {
    cookiePrefix: SYSTEM_COOKIE_PREFIX,
  });
  if (systemCookie) {
    const { status } = await systemAdminVisit(headers, getDb());
    if (status !== "signed-out") return "pass";
  }
  // A member, an admin included, never sees these pages: only the sign-in
  // tells them apart from addresses that don't exist.
  return getSessionCookie(headers) &&
    (await getAuth().api.getSession({ headers }))
    ? "not-found"
    : "sign-in";
}
