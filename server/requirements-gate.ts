import { UUID_SOURCE } from "../lib/uuid.ts";
import { getSessionCookie } from "better-auth/cookies";
import { getActor } from "./actions/actor.ts";
import { getDb } from "./db/index.ts";
import { can } from "./permissions/check.ts";
import { loadAccessForRender } from "./permissions/render-access.ts";

// A requirement's pages are for officers: its own page (/requirements/{id})
// for those who can set requirements or add credit by hand, and everything
// under it (editing it, one member's adjustment) only for the first, since
// those show why one member's amount was changed. Anyone else gets a real
// 404, decided in the proxy because once a page starts rendering Next has
// already sent 200. The pages check again.

const REQUIREMENT_PAGE = new RegExp(`^/requirements/${UUID_SOURCE}(/|$)`, "i");

export async function requirementsGate(
  pathname: string,
  headers: Headers,
): Promise<"pass" | "not-found"> {
  if (!REQUIREMENT_PAGE.test(pathname) || !getSessionCookie(headers)) {
    return "pass";
  }
  const db = getDb();
  const actor = await getActor(headers, db);
  // No member behind the cookie: the page sends them to sign in.
  if (!actor) return "pass";
  const access = await loadAccessForRender(db, actor.memberId);
  const below = /^\/requirements\/[^/]+\/./.test(pathname);
  const allowed =
    can(access, "set-requirements") ||
    (!below && can(access, "add-credit-by-hand"));
  return allowed ? "pass" : "not-found";
}
