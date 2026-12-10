import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { getActor } from "../actions/actor.ts";
import { getDb } from "../db/index.ts";
import { loadAccess } from "../permissions/check.ts";
import { forcedSwitches, isOn } from "./check.ts";
import type { Feature } from "./list.ts";

/**
 * For a page behind a feature switch: answers not found unless the feature is
 * on for whoever is signed in. Call it first in the page, and give the page
 * `export const instant = false`: it reads the request, so the page can't be
 * prerendered, and blocking lets it answer with a real 404.
 */
export async function requireFeature(feature: Feature): Promise<void> {
  const requestHeaders = await headers();
  // In tests every switch can be forced, so no database is needed.
  const forced = forcedSwitches();
  if (forced !== null) {
    if (!forced) notFound();
    return;
  }
  const db = getDb();
  const actor = await getActor(requestHeaders, db);
  const access = actor ? await loadAccess(db, actor.memberId) : null;
  if (!(await isOn(db, feature, access))) notFound();
}
