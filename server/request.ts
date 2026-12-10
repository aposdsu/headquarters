import { headers } from "next/headers";
import { cache } from "react";
import { getActor } from "./actions/actor.ts";
import { getDb } from "./db/index.ts";
import { loadAccess } from "./permissions/check.ts";

// Who is asking, read once per request however many times a page, its
// feature switch check and its actions ask (React's per-request cache).

/** The signed-in member for this request, or null. */
export const getRequestActor = cache(async () =>
  getActor(await headers(), getDb()),
);

/** The signed-in member's permissions and positions for this request, or null. */
export const getRequestAccess = cache(async () => {
  const actor = await getRequestActor();
  return actor ? loadAccess(getDb(), actor.memberId) : null;
});
