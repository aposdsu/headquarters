"use server";

import { downloadAttendance } from "@/server/actions/reports";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// The attendance report's Server Action: the action holds every rule.
export async function download(input: {
  from: string;
  to: string;
  requirementId?: string;
}) {
  return downloadAttendance(getDb(), await getRequestActor(), input);
}
