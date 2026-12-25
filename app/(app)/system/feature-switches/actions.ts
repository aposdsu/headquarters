"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { saveSwitchesFor } from "@/server/actions/feature-switches";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";
import { systemAdminVisit } from "@/server/system-admin";

// Who is saving: the system admin, or a chapter account, whose grant the
// action checks.
export async function save(input: unknown) {
  const db = getDb();
  const visit = await systemAdminVisit(await headers(), db);
  const result = await saveSwitchesFor(
    db,
    visit.status === "ready" ? "system-admin" : await getRequestActor(),
    input,
    visit.email,
  );
  if (result.ok) refresh();
  return result;
}
