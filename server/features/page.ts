import { connection } from "next/server";
import { notFound } from "next/navigation";
import { getDb } from "../db/index.ts";
import { getRequestAccess } from "../request.ts";
import { forcedSwitches, isOn, switchState } from "./check.ts";
import type { Feature } from "./list.ts";

/**
 * For a page behind a feature switch: shows not found unless the feature is
 * on for whoever is signed in. Call it first in the page, and give the page
 * `export const instant = false`, since it reads the request.
 *
 * A switched-off feature never gets here: the proxy (gate.ts) answers 404
 * first. This decides the "some people" case, which needs who's signed in;
 * by then the page has started, so the status may be 200 with the not-found
 * page and a noindex tag. It reads who's signed in through the request's
 * cache, so the page's own permission check reuses it (docs/adr/0013).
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
