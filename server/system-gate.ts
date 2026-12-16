import { getSessionCookie } from "better-auth/cookies";
import { getAuth } from "./auth.ts";
import { getDb } from "./db/index.ts";
import {
  canChangeSwitches,
  canSeeSystemPage,
  isSwitchesPath,
} from "./system-access.ts";
import { systemAdminVisit } from "./system-admin.ts";

const isSystemPage = (pathname: string) =>
  (pathname === "/system" || pathname.startsWith("/system/")) &&
  pathname !== "/system/sign-in";

/**
 * Decides in the proxy, before a page renders, where a request for the
 * system admin's pages goes: with no session cookie, to the system admin's
 * sign-in; for a chapter account, a real 404, since once a page starts
 * rendering Next has already sent 200. The pages' layout checks again.
 */
export async function systemGate(
  pathname: string,
  headers: Headers,
): Promise<"pass" | "sign-in" | "not-found"> {
  if (!isSystemPage(pathname)) return "pass";
  if (!getSessionCookie(headers)) return "sign-in";
  const { status } = await systemAdminVisit(headers, getDb(), getAuth());
  if (status !== "member") return "pass";
  // The System page and Feature switches are also open to admins the system
  // admin gave them.
  const allowed =
    pathname === "/system"
      ? canSeeSystemPage
      : isSwitchesPath(pathname)
        ? canChangeSwitches
        : null;
  if (allowed) {
    const session = await getAuth().api.getSession({ headers });
    if (session && (await allowed(getDb(), session.user.id))) return "pass";
  }
  return "not-found";
}
