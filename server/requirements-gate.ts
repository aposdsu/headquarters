import { getSessionCookie } from "better-auth/cookies";
import { getActor } from "./actions/actor.ts";
import { getDb } from "./db/index.ts";
import { can, loadAccess } from "./permissions/check.ts";

// A requirement's pages (/requirements/{id} and everything under it) are for
// officers who can set requirements: they show why one member's amount was
// changed. Anyone else gets a real 404, decided in the proxy because once a
// page starts rendering Next has already sent 200. The pages check again.

const REQUIREMENT_PAGE = /^\/requirements\/[0-9a-f-]{36}(\/|$)/i;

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
  return can(await loadAccess(db, actor.memberId), "set-requirements")
    ? "pass"
    : "not-found";
}
