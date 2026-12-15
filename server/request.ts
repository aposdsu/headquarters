import { headers } from "next/headers";
import { cache } from "react";
import { getActor } from "./actions/actor.ts";
import { getDb } from "./db/index.ts";
import { loadAccess } from "./permissions/check.ts";
import { profileViewer } from "./profile-fields.ts";

// Who is asking, read once per page render however many times the page and
// its feature switch check ask (React's per-request cache). An action is its
// own request, so it reads once for itself.

/** The signed-in member for this request, or null. */
export const getRequestActor = cache(async () =>
  getActor(await headers(), getDb()),
);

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
