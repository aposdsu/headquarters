"use server";

import { downloadProfilesToFix } from "@/server/actions/reports";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// The Profiles tab's Server Action: the action holds every rule.
export async function download() {
  return downloadProfilesToFix(getDb(), await getRequestActor(), {});
}
