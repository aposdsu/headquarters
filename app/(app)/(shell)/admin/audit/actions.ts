"use server";

import { downloadAuditLog } from "@/server/actions/audit-download";
import { savePreference } from "@/server/actions/preferences";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// The audit log's Server Actions. Each checks who is asking on the server.

/** The CSV of every entry matching the page's search and filters. */
export async function downloadAudit(input: unknown) {
  return downloadAuditLog(getDb(), await getRequestActor(), input);
}

/** Keeps how the member lays the log out, for every device they use. */
export async function saveAuditView(value: unknown) {
  return savePreference(getDb(), await getRequestActor(), {
    name: "audit-log-view",
    value,
  });
}

/** Keeps how many rows a page of the log shows for them. */
export async function saveAuditRows(value: unknown) {
  return savePreference(getDb(), await getRequestActor(), {
    name: "audit-log-rows",
    value,
  });
}
