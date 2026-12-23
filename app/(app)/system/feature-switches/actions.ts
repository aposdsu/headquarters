"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { saveSwitchFor } from "@/server/actions/feature-switches";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";
import { systemAdminVisit } from "@/server/system-admin";

// Who is saving: the system admin, or a chapter account, whose grant the
// action checks.
export async function save(input: unknown) {
  const db = getDb();
  const visit = await systemAdminVisit(await headers(), db, getAuth());
  const result = await saveSwitchFor(
    db,
    visit.status === "ready" ? "system-admin" : await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}
