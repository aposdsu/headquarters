import { getSessionCookie } from "better-auth/cookies";
import { getAuth } from "./auth.ts";
import { getDb } from "./db/index.ts";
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
  return status === "member" ? "not-found" : "pass";
}
