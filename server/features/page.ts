import { connection } from "next/server";
import { notFound } from "next/navigation";
import { getDb } from "../db/index.ts";
import { getRequestAccess } from "../request.ts";
import { forcedSwitches, isOn, switchState } from "./check.ts";
import type { Feature } from "./list.ts";

/**
 * For a page behind a feature switch: answers not found unless the feature is
 * on for whoever is signed in. Call it first in the page, and give the page
 * `export const instant = false`: it reads the request, so the page can't be
 * prerendered, and blocking lets it answer with a real 404.
 *
 * It reads who's signed in only when the switch is on for some people, and
 * then through the request's cache, so the page's own permission check reuses
 * it (docs/adr/0013: switches add no database read per page).
 */
export async function requireFeature(feature: Feature): Promise<void> {
  await connection();
  // In tests every switch can be forced, so no database is needed.
  const forced = forcedSwitches();
  if (forced !== null) {
    if (!forced) notFound();
    return;
  }
  const db = getDb();
  const state = await switchState(db, feature);
  if (state === "everyone") return;
  if (state === "off") notFound();
  if (!(await isOn(db, feature, await getRequestAccess()))) notFound();
}
