"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import type { ActionResult } from "@/server/actions/define";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb, type Database } from "@/server/db";
import { systemAdminVisit } from "@/server/system-admin";
import {
  addSystemAdmin,
  removeSystemAdmin,
  resetSystemAdmin,
  type SetupLink,
} from "@/server/system-admins";

// The System admins page's Server Actions. Each checks the visit is a system
// admin's, with two-step sign-in done, and names them as who made the change.

export type ShownLink = { email: string; link: string; until: string };

async function asSystemAdmin<T, R>(
  work: (db: Database, by: string) => Promise<ActionResult<T>>,
  answer: (data: T, timeZone: string) => R,
): Promise<ActionResult<R>> {
  const db = getDb();
  const visit = await systemAdminVisit(await headers(), db);
  if (visit.status !== "ready" || !visit.id) {
    return { ok: false, error: "not-signed-in" };
  }
  // Read first: once the change is saved, a link that failed to show would be
  // lost until someone pressed Reset.
  const { timeZone } = await getChapterSettings(db);
  const result = await work(db, visit.id);
  if (!result.ok) return result;
  refresh();
  return { ok: true, data: answer(result.data, timeZone) };
}

/** The link, with when it stops working in the chapter's time. */
const shown = (made: SetupLink, timeZone: string): ShownLink => ({
  email: made.email,
  link: made.link,
  until: formatChapterTime(made.expiresAt, timeZone, "MMMM d 'at' h:mm a"),
});

export const add = async (input: { email: string }) =>
  asSystemAdmin((db, by) => addSystemAdmin(db, by, input), shown);

export const reset = async (input: { id: string }) =>
  asSystemAdmin((db, by) => resetSystemAdmin(db, by, input), shown);

export const remove = async (input: { id: string }) =>
  asSystemAdmin(
    (db, by) => removeSystemAdmin(db, by, input),
    () => undefined,
  );
