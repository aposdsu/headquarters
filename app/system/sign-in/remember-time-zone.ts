"use server";

import { headers } from "next/headers";
import { setDefaultTimeZone } from "@/server/actions/default-time-zone";
import { getDb } from "@/server/db";
import { systemAdminVisit } from "@/server/system-admin";

/**
 * Called as a system admin finishes signing in: a new copy takes this
 * browser's time zone, unless one was already saved. Only a system admin with
 * two-step sign-in done may.
 */
export async function rememberTimeZone(timeZone: string): Promise<void> {
  const db = getDb();
  const visit = await systemAdminVisit(await headers(), db);
  if (visit.status !== "ready") return;
  await setDefaultTimeZone(db, { timeZone }, { by: visit.name });
}
