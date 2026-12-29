"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { deleteStoredFiles } from "@/server/actions/stored-files";
import { getDb } from "@/server/db";
import { systemAdminVisit } from "@/server/system-admin";
import { saveSystemAdminPreference } from "@/server/system-admin-preferences";

// Stored files' Server Action. The system admin isn't a member, so it checks
// the visit is the system admin's, with two-step sign-in done, first.

/** Deletes stored files, and keys in R2 with no record. */
export async function deleteFiles(input: {
  fileIds: string[];
  keys: string[];
}) {
  const db = getDb();
  const visit = await systemAdminVisit(await headers(), db);
  if (visit.status !== "ready") {
    return { ok: false as const, error: "not-signed-in" as const };
  }
  const result = await deleteStoredFiles(db, input, visit.name);
  if (result.ok) refresh();
  return result;
}

/** Keeps how many rows a page of Stored files shows, for every device they use. */
export async function saveRowsPerPage(rows: unknown) {
  const db = getDb();
  const visit = await systemAdminVisit(await headers(), db);
  if (visit.status !== "ready" || !visit.id) return false;
  return saveSystemAdminPreference(db, visit.id, "stored-files-rows", rows);
}
