"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import {
  addAdminAsSystemAdmin,
  removeAdminAsSystemAdmin,
} from "@/server/actions/admins";
import {
  allowSwitchChangesAsSystemAdmin,
  removeSwitchChangesAsSystemAdmin,
} from "@/server/actions/feature-switches";
import type { ActionResult } from "@/server/actions/define";
import { getAuth } from "@/server/auth";
import { getDb, type Database } from "@/server/db";
import { isOn } from "@/server/features/check";
import { systemAdminVisit } from "@/server/system-admin";

// The system admin's Admins page's Server Actions. The system admin isn't a
// member, so these check the visit is the system admin's, with two-step
// sign-in done, before calling the action.

async function asSystemAdmin<T>(
  action: (db: Database, input: unknown) => Promise<ActionResult<T>>,
  input: unknown,
  { needsRoles = true } = {},
): Promise<ActionResult<T>> {
  const db = getDb();
  const visit = await systemAdminVisit(await headers(), db, getAuth());
  if (visit.status !== "ready") return { ok: false, error: "not-signed-in" };
  if (needsRoles && !(await isOn(db, "roles-and-grants", null))) {
    return { ok: false, error: "not-found" };
  }
  const result = await action(db, input);
  if (result.ok) refresh();
  return result;
}

export const makeAdmin = async (input: { memberId: string }) =>
  asSystemAdmin(addAdminAsSystemAdmin, input);
export const dropAdmin = async (input: { memberId: string }) =>
  asSystemAdmin(removeAdminAsSystemAdmin, input);
// Feature switches aren't behind a switch, so neither is who may change them.
export const allowSwitches = async (input: { memberId: string }) =>
  asSystemAdmin(allowSwitchChangesAsSystemAdmin, input, { needsRoles: false });
export const stopSwitches = async (input: { memberId: string }) =>
  asSystemAdmin(removeSwitchChangesAsSystemAdmin, input, { needsRoles: false });
