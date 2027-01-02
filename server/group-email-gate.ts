import { getSessionCookie } from "better-auth/cookies";
import { eq } from "drizzle-orm";
import { getActor } from "./actions/actor.ts";
import { getDb } from "./db/index.ts";
import { groupEmails } from "./db/schema.ts";
import { can } from "./permissions/check.ts";
import { loadAccessForRender } from "./permissions/render-access.ts";

// An email's page (/group-email/{id}) answers a real 404 to a member who
// can't email a group, as for an email that doesn't exist or an address that
// isn't an email's, since its subject and audience aren't theirs to see.
// Decided in the proxy because once a page starts rendering Next has already
// sent 200. The page checks again.

const EMAIL_PAGE = /^\/group-email\/([^/]+)\/?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function groupEmailGate(
  pathname: string,
  headers: Headers,
): Promise<"pass" | "not-found"> {
  const id = EMAIL_PAGE.exec(pathname)?.[1];
  if (!id || id === "new" || !getSessionCookie(headers)) return "pass";
  if (!UUID.test(id)) return "not-found";
  const db = getDb();
  const actor = await getActor(headers, db);
  // No member behind the cookie: the page sends them to sign in.
  if (!actor) return "pass";
  if (!can(await loadAccessForRender(db, actor.memberId), "email-a-group")) {
    return "not-found";
  }
  const [email] = await db
    .select({ id: groupEmails.id })
    .from(groupEmails)
    .where(eq(groupEmails.id, id));
  return email ? "pass" : "not-found";
}
