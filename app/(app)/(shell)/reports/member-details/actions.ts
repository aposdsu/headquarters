"use server";

import { downloadMemberDetails } from "@/server/actions/reports";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// The Member details report's Server Action: the action holds every rule.
export async function download() {
  return downloadMemberDetails(getDb(), await getRequestActor(), {});
}
