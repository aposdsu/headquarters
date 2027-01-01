"use server";

import { refresh, updateTag } from "next/cache";
import { headers } from "next/headers";
import {
  saveAdvisorEmail,
  saveAlertRecipients,
} from "@/server/actions/alert-settings";
import type { ActionOptions, ActionResult } from "@/server/actions/define";
import { saveMessageSettings } from "@/server/actions/message-settings";
import {
  saveNameAndLogo,
  startSystemLogoUpload,
} from "@/server/actions/name-and-logo";
import { APP_LOOK_TAG } from "@/server/app-icons";
import {
  chooseSharedFileUploadFolder,
  saveUploadSettings,
} from "@/server/actions/upload-settings";
import { getDb, type Database } from "@/server/db";
import { systemAdminVisit } from "@/server/system-admin";

// The system admin's Name and logo, Alerts, Uploads and Messages saves. The system admin isn't a
// member, so these check the visit is the system admin's, with two-step
// sign-in done, before calling the action. Anyone else is refused.

async function asSystemAdmin(
  action: (
    db: Database,
    input: unknown,
    options?: ActionOptions,
  ) => Promise<ActionResult<unknown>>,
  input: unknown,
): Promise<ActionResult<void>> {
  const db = getDb();
  const visit = await systemAdminVisit(await headers(), db);
  if (visit.status !== "ready") return { ok: false, error: "not-signed-in" };
  const result = await action(db, input, { by: visit.name });
  if (!result.ok) return result;
  refresh();
  return { ...result, data: undefined };
}

export const saveRecipients = async (input: unknown) =>
  asSystemAdmin(saveAlertRecipients, input);
export const saveAdvisor = async (input: unknown) =>
  asSystemAdmin(saveAdvisorEmail, input);
export const saveUploads = async (input: unknown) =>
  asSystemAdmin(saveUploadSettings, input);
export const saveMessages = async (input: unknown) =>
  asSystemAdmin(saveMessageSettings, input);
export const saveUploadFolder = async (input: unknown) =>
  asSystemAdmin(chooseSharedFileUploadFolder, input);

/** Who is signed in as a system admin, ready to change settings, or null. */
async function readySystemAdmin(db: Database) {
  const visit = await systemAdminVisit(await headers(), db);
  return visit.status === "ready" ? visit : null;
}

export async function startNameAndLogoUpload(size: unknown) {
  const db = getDb();
  const admin = await readySystemAdmin(db);
  if (!admin) return { ok: false, error: "not-signed-in" } as const;
  return startSystemLogoUpload(
    db,
    { size, systemAdminId: admin.id },
    { by: admin.email },
  );
}

/** Saves Name and logo; the icons, manifest and pages made in advance follow. */
export async function saveNameAndLogoSettings(input: unknown) {
  const db = getDb();
  const admin = await readySystemAdmin(db);
  if (!admin) return { ok: false, error: "not-signed-in" } as const;
  const result = await saveNameAndLogo(
    db,
    { ...(input as object), systemAdminId: admin.id },
    { by: admin.email },
  );
  if (result.ok) {
    updateTag(APP_LOOK_TAG);
    refresh();
  }
  return result;
}
