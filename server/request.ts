import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getActor } from "./actions/actor.ts";
import { getAuth } from "./auth.ts";
import { getDb } from "./db/index.ts";
import { isSignedInPath } from "./menu.ts";
import { PATH_HEADER } from "./path-header.ts";
import { loadAccess } from "./permissions/check.ts";
import { profileViewer } from "./profile-fields.ts";
import { systemAdminVisit } from "./system-admin.ts";

// Who is asking, read once per page render however many times the page and
// its feature switch check ask (React's per-request cache). An action is its
// own request, so it reads once for itself.

/**
 * The signed-in member for this request, or null. A page in the app shell never
 * gets null: it sends the browser to sign in instead. That's done here and not
 * in the shell's layout, which doesn't run again when a link is followed, so a
 * session that ended since would leave the page with nobody to draw.
 */
export const getRequestActor = cache(async () => {
  const requestHeaders = await headers();
  const actor = await getActor(requestHeaders, getDb());
  if (!actor && isShellPage(requestHeaders)) await leaveShell();
  return actor;
});

/**
 * Whether this request draws a page in the app shell. An action posts to its
 * page's address but answers for itself, so the page can ask the member to
 * sign in again and keep what they typed.
 */
function isShellPage(requestHeaders: Headers): boolean {
  if (requestHeaders.has("next-action")) return false;
  const path = requestHeaders.get(PATH_HEADER)?.split("?")[0];
  if (!path) return false;
  return path === "/" || path === "/help" || isSignedInPath(path);
}

/**
 * Sends someone with no member away from the app shell: the system admin to
 * its own pages, anyone else to sign in, then back to the page they opened.
 * The proxy already does this for a visitor with no session cookie; this is
 * for a cookie whose session has ended, which /session-ended clears before
 * sign-in opens (no loop between the two).
 */
export async function leaveShell(): Promise<never> {
  const requestHeaders = await headers();
  const { status } = await systemAdminVisit(requestHeaders, getDb(), getAuth());
  if (status === "ready" || status === "setup") redirect("/system");
  const params = new URLSearchParams({
    next: requestHeaders.get(PATH_HEADER) ?? "/",
  });
  // Only a page the browser itself loads asks for HTML; Next's router doesn't.
  // Such a page is the first in its tab's memory, so there are none to clear.
  if (requestHeaders.get("accept")?.includes("text/html")) {
    params.set("opened", "1");
  }
  redirect(`/session-ended?${params}`);
}

/** The signed-in member's permissions and positions for this request, or null. */
export const getRequestAccess = cache(async () => {
  const actor = await getRequestActor();
  return actor ? loadAccess(getDb(), actor.memberId) : null;
});

/** Who is looking, for the profile fields' who-can-see rules; null when signed out. */
export const getRequestViewer = cache(async () => {
  const access = await getRequestAccess();
  return access ? profileViewer(getDb(), access) : null;
});
