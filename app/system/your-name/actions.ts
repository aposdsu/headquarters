"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import type { ActionResult } from "@/server/actions/define";
import { getDb } from "@/server/db";
import { systemAdminVisit } from "@/server/system-admin";
import { saveSystemAdminName } from "@/server/system-admins";

/**
 * Saves the signed-in system admin's own name, from "What's your name?" or
 * Settings › Your account. Only a system admin with two-step sign-in done
 * may.
 */
export async function saveYourName(
  input: unknown,
): Promise<ActionResult<{ name: string }>> {
  const db = getDb();
  const visit = await systemAdminVisit(await headers(), db);
  if (visit.status !== "ready" || !visit.id) {
    return { ok: false, error: "not-signed-in" };
  }
  const result = await saveSystemAdminName(db, visit.id, input);
  if (result.ok) refresh();
  return result;
}
