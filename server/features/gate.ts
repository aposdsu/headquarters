import { getSessionCookie } from "better-auth/cookies";
import { getDb, type Database } from "../db/index.ts";
import { forcedSwitch, switchState } from "./check.ts";
import { featureForPath, reachedSignedOut } from "./list.ts";

/**
 * Decides in the proxy, before a page renders, whether a path answers 404:
 * - test-only pages, unless the server runs with APP_TEST_PAGES=1;
 * - a feature's pages while its switch is off.
 * Deciding here keeps the status a real 404: once a page starts rendering,
 * Next has already sent 200. A switch on for some people is decided by the
 * page itself (requireFeature), since that needs who's signed in.
 *
 * Switches are read only for signed-in requests, except for a feature whose
 * pages are reached signed out: with no session cookie the request passes, and
 * the page sends the visitor to sign in, or requireFeature shows not found.
 */
export async function featureGate(
  pathname: string,
  headers: Headers,
  database: () => Database = getDb,
): Promise<"pass" | "not-found"> {
  if (pathname.startsWith("/test/") && process.env.APP_TEST_PAGES !== "1") {
    return "not-found";
  }
  const feature = featureForPath(pathname);
  if (!feature) return "pass";
  const forced = forcedSwitch(feature);
  if (forced !== null) return forced ? "pass" : "not-found";
  if (!getSessionCookie(headers) && !reachedSignedOut(feature)) return "pass";
  return (await switchState(database(), feature)) === "off"
    ? "not-found"
    : "pass";
}
