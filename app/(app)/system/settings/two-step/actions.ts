"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import type { ActionResult } from "@/server/actions/define";
import { saveTwoStepSettingsAsSystemAdmin } from "@/server/actions/two-step";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { systemAdminVisit } from "@/server/system-admin";

/**
 * Saves the two-step sign-in rules, for the system admin with its own
 * two-step sign-in done. Anyone else is refused, and so is everyone while the
 * `two-step-sign-in` switch is off.
 */
export async function saveTwoStep(input: unknown): Promise<ActionResult<void>> {
  const db = getDb();
  const visit = await systemAdminVisit(await headers(), db, getAuth());
  if (visit.status !== "ready") return { ok: false, error: "not-signed-in" };
  if (!(await isOn(db, "two-step-sign-in", null))) {
    return { ok: false, error: "not-found" };
  }
  const result = await saveTwoStepSettingsAsSystemAdmin(db, input);
  if (result.ok) refresh();
  return result;
}
