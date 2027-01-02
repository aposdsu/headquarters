import { UUID_SOURCE } from "../lib/uuid.ts";
import { getSessionCookie } from "better-auth/cookies";
import { getActor } from "./actions/actor.ts";
import { getDb } from "./db/index.ts";
import { canSeeEvent, getEvent } from "./events.ts";
import { loadAccessForRender } from "./permissions/render-access.ts";

// An event's pages (/events/{id} and everything under it) answer a real 404
// to a member who may not see the event, as for one that doesn't exist.
// Decided in the proxy because once a page starts rendering Next has already
// sent 200. Only for loading a page: a Server Action posts to the page's own
// address, and the actions refuse such an event themselves. The pages check
// again.

const EVENT_PAGE = new RegExp(`^/events/(${UUID_SOURCE})(/|$)`, "i");

export async function eventsGate(
  method: string,
  pathname: string,
  headers: Headers,
): Promise<"pass" | "not-found"> {
  const id = EVENT_PAGE.exec(pathname)?.[1];
  if (!id || (method !== "GET" && method !== "HEAD")) return "pass";
  if (!getSessionCookie(headers)) return "pass";
  const db = getDb();
  const actor = await getActor(headers, db);
  // No member behind the cookie: the page sends them to sign in.
  if (!actor) return "pass";
  const event = await getEvent(db, id);
  if (!event) return "not-found";
  return canSeeEvent(await loadAccessForRender(db, actor.memberId), event)
    ? "pass"
    : "not-found";
}
