import { getSessionCookie } from "better-auth/cookies";
import { getDb, type Database } from "../db/index.ts";
import { mocksAreOn } from "../mocks/on.ts";
import { forcedSwitch, isOn, isOnForAnyone, switchState } from "./check.ts";
import { featureForPath, reachedSignedOut } from "./list.ts";

/**
 * Decides in the proxy, before a page renders, whether a path answers 404:
 * - test-only pages, unless the server runs with APP_TEST_PAGES=1, and the
 *   mocks' page, unless mocks are on;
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
  if (pathname.startsWith("/test/")) {
    const isShown = /^\/test\/mocks(\/|$)/.test(pathname)
      ? mocksAreOn()
      : process.env.APP_TEST_PAGES === "1";
    if (!isShown) return "not-found";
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

// These two pages are for anyone, so they don't wait long on the database.
const READING_WAIT_MS = 2_000;

/**
 * Whether the static /privacy or /help a visitor gets has the text about
 * Messages. The notice covers anyone who uses it, so "some people" counts;
 * the signed-out help shows it only once it's on for everyone. With the
 * database unreachable or slow to answer these pages still load, without
 * that text.
 */
export async function readsAboutMessages(
  page: "/privacy" | "/help",
  database: () => Database = getDb,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      page === "/privacy"
        ? isOnForAnyone(database(), "messages")
        : isOn(database(), "messages", null),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(resolve, READING_WAIT_MS, false);
      }),
    ]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
