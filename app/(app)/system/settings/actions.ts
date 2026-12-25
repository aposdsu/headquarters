"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import {
  saveAdvisorEmail,
  saveAlertSettings,
} from "@/server/actions/alert-settings";
import type { ActionOptions, ActionResult } from "@/server/actions/define";
import { saveMessageSettings } from "@/server/actions/message-settings";
import {
  chooseSharedFileUploadFolder,
  saveUploadSettings,
} from "@/server/actions/upload-settings";
import { getDb, type Database } from "@/server/db";
import { systemAdminVisit } from "@/server/system-admin";

// The system admin's Alerts, Uploads and Messages saves. The system admin isn't a
// member, so these check the visit is the system admin's, with two-step
// sign-in done, before calling the action. Anyone else is refused.

async function asSystemAdmin(
  action: (
    db: Database,
    input: unknown,
    options?: ActionOptions,
  ) => Promise<ActionResult<void>>,
  input: unknown,
): Promise<ActionResult<void>> {
  const db = getDb();
  const visit = await systemAdminVisit(await headers(), db);
  if (visit.status !== "ready") return { ok: false, error: "not-signed-in" };
  const result = await action(db, input, { by: visit.email });
  if (result.ok) refresh();
  return result;
}

export const saveAlert = async (input: unknown) =>
  asSystemAdmin(saveAlertSettings, input);
export const saveAdvisor = async (input: unknown) =>
  asSystemAdmin(saveAdvisorEmail, input);
export const saveUploads = async (input: unknown) =>
  asSystemAdmin(saveUploadSettings, input);
export const saveMessages = async (input: unknown) =>
  asSystemAdmin(saveMessageSettings, input);
export const saveUploadFolder = async (input: unknown) =>
  asSystemAdmin(chooseSharedFileUploadFolder, input);
