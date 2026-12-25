import { getSessionCookie } from "better-auth/cookies";
import { getAuth } from "./auth.ts";
import { getDb } from "./db/index.ts";
import {
  canChangeSwitches,
  canSeeSystemPage,
  isSwitchesPath,
} from "./system-access.ts";
import { SYSTEM_COOKIE_PREFIX } from "../lib/sign-in.ts";
import { systemAdminVisit } from "./system-admin.ts";

const isSystemPage = (pathname: string) =>
  (pathname === "/system" || pathname.startsWith("/system/")) &&
  pathname !== "/system/sign-in" &&
  !pathname.startsWith("/system/set-up/");

/**
 * Decides in the proxy, before a page renders, where a request for the
 * system admin's pages goes: with neither login's session cookie, to the
 * system admins' sign-in; for a member, a real 404, since once a page starts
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
  const session = getSessionCookie(headers)
    ? await getAuth().api.getSession({ headers })
    : null;
  if (!session) return "sign-in";
  // The System page and Feature switches are also open to admins the system
  // admin gave them.
  const allowed =
    pathname === "/system"
      ? canSeeSystemPage
      : isSwitchesPath(pathname)
        ? canChangeSwitches
        : null;
  if (allowed && (await allowed(getDb(), session.user.id))) return "pass";
  return "not-found";
}
