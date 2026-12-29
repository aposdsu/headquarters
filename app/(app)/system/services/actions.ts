"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { saveServiceAccount } from "@/server/actions/service-accounts";
import type { ActionResult } from "@/server/actions/define";
import { getDb } from "@/server/db";
import { systemAdminVisit } from "@/server/system-admin";

// Saving who signs in to a service. Only the system admin, with two-step
// sign-in done; anyone else is refused before anything is saved.

export async function saveAccount(input: unknown): Promise<ActionResult<void>> {
  const db = getDb();
  const visit = await systemAdminVisit(await headers(), db);
  if (visit.status !== "ready") return { ok: false, error: "not-signed-in" };
  const result = await saveServiceAccount(db, input, { by: visit.name });
  if (result.ok) refresh();
  return result;
}
