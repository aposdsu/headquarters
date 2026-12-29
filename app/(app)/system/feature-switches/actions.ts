"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { saveSwitchesFor } from "@/server/actions/feature-switches";
import { getDb } from "@/server/db";
import { systemAdminVisit } from "@/server/system-admin";

// Only a system admin with two-step sign-in done saves; anyone else is
// refused before anything they sent is read.
export async function save(input: unknown) {
  const db = getDb();
  const visit = await systemAdminVisit(await headers(), db);
  if (visit.status !== "ready")
    return { ok: false as const, error: "not-signed-in" as const };
  const result = await saveSwitchesFor(db, "system-admin", input, visit.name);
  if (result.ok) refresh();
  return result;
}
