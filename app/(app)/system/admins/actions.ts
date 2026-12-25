"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import {
  addAdminAsSystemAdmin,
  removeAdminAsSystemAdmin,
} from "@/server/actions/admins";
import {
  allowSwitchChangesAsSystemAdmin,
  allowSystemPageAsSystemAdmin,
  removeSwitchChangesAsSystemAdmin,
  removeSystemPageAsSystemAdmin,
} from "@/server/actions/system-grants";
import type { ActionOptions, ActionResult } from "@/server/actions/define";
import { forceAdminPasswordResetAsSystemAdmin } from "@/server/actions/members";
import { resetAdminTwoStepAsSystemAdmin } from "@/server/actions/two-step";
import { getDb, type Database } from "@/server/db";
import { isOn } from "@/server/features/check";
import { askAbout, type CheckedAddress } from "@/server/members/address-check";
import type { Feature } from "@/server/features/list";
import { systemAdminVisit } from "@/server/system-admin";

// The system admin's Admins page's Server Actions. The system admin isn't a
// member, so these check the visit is the system admin's, with two-step
// sign-in done, before calling the action.

async function asSystemAdmin<T>(
  action: (
    db: Database,
    input: unknown,
    options?: ActionOptions,
  ) => Promise<ActionResult<T>>,
  input: unknown,
  feature: Feature | null = "roles-and-grants",
  options?: ActionOptions,
): Promise<ActionResult<T>> {
  const db = getDb();
  const visit = await systemAdminVisit(await headers(), db);
  if (visit.status !== "ready") return { ok: false, error: "not-signed-in" };
  if (feature && !(await isOn(db, feature, null))) {
    return { ok: false, error: "not-found" };
  }
  const result = await action(db, input, { ...options, by: visit.name });
  if (result.ok) refresh();
  return result;
}

export const makeAdmin = async (
  input: { memberId: string },
  checked: CheckedAddress[] = [],
) => asSystemAdmin(addAdminAsSystemAdmin, input, undefined, askAbout(checked));
export const dropAdmin = async (input: { memberId: string }) =>
  asSystemAdmin(removeAdminAsSystemAdmin, input);
// Feature switches aren't behind a switch, so neither is who may change them.
export const allowSwitches = async (input: { memberId: string }) =>
  asSystemAdmin(allowSwitchChangesAsSystemAdmin, input, null);
export const stopSwitches = async (input: { memberId: string }) =>
  asSystemAdmin(removeSwitchChangesAsSystemAdmin, input, null);
// The System page isn't behind a switch either.
export const allowSystemPage = async (input: { memberId: string }) =>
  asSystemAdmin(allowSystemPageAsSystemAdmin, input, null);
export const stopSystemPage = async (input: { memberId: string }) =>
  asSystemAdmin(removeSystemPageAsSystemAdmin, input, null);
export const resetTwoStep = async (input: { memberId: string }) =>
  asSystemAdmin(resetAdminTwoStepAsSystemAdmin, input, "force-password-reset");
export const forceReset = async (input: { memberId: string }) =>
  asSystemAdmin(
    forceAdminPasswordResetAsSystemAdmin,
    input,
    "force-password-reset",
  );
